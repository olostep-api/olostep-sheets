/**
 * Olostep for Google Sheets.
 *
 * Formulas that pull live web data into a sheet:
 *   =OLOSTEP_SCRAPE(url)              a page as markdown
 *   =OLOSTEP_SEARCH(query, [limit])   search results: title, URL, description
 *   =OLOSTEP_ANSWER(question, [fields])  an answer from the live web
 *   =OLOSTEP_MAP(url, [topic], [limit])  a site's URLs, ranked by topic
 *
 * The API key is saved once from Extensions → Olostep → Set API key. Custom
 * functions can only read the spreadsheet owner's user properties, so every
 * formula in the sheet uses the owner's key.
 */

var API_BASE = 'https://api.olostep.com/v1';
var KEY_PROPERTY = 'OLOSTEP_API_KEY';
// Sheets refuses cell values longer than 50,000 characters.
var MAX_CELL_CHARS = 49000;
// Cached results let Sheets recalculate (on open, on edit) without spending credits again.
var CACHE_SECONDS = 6 * 60 * 60;
// CacheService stores at most 100 KB per key.
var MAX_CACHE_BYTES = 95000;

/* ----------------------------------------------------------------------------
 * Menu and API key
 * ------------------------------------------------------------------------- */

function onInstall(e) {
  onOpen(e);
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createAddonMenu()
    .addItem('Set API key', 'promptForApiKey')
    .addItem('Remove API key', 'removeApiKey')
    .addSeparator()
    .addItem('Help', 'showHelp')
    .addToUi();
}

function promptForApiKey() {
  var ui = SpreadsheetApp.getUi();
  var response = ui.prompt(
    'Olostep API key',
    'Paste your Olostep API key. Get one free at olostep.com/auth (500 free credits).',
    ui.ButtonSet.OK_CANCEL
  );
  if (response.getSelectedButton() !== ui.Button.OK) return;
  var key = response.getResponseText().trim();
  if (!key) {
    ui.alert('No key entered. Nothing was saved.');
    return;
  }
  PropertiesService.getUserProperties().setProperty(KEY_PROPERTY, key);
  ui.alert('Saved. Olostep formulas in this spreadsheet now use this key.');
}

function removeApiKey() {
  PropertiesService.getUserProperties().deleteProperty(KEY_PROPERTY);
  SpreadsheetApp.getUi().alert('API key removed.');
}

function showHelp() {
  SpreadsheetApp.getUi().alert(
    'Olostep formulas',
    '=OLOSTEP_SCRAPE(url)\n' +
      '=OLOSTEP_SEARCH(query, [limit])\n' +
      '=OLOSTEP_ANSWER(question, [fields])\n' +
      '=OLOSTEP_MAP(url, [topic], [limit])\n\n' +
      'Docs: docs.olostep.com',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}

/* ----------------------------------------------------------------------------
 * Custom functions
 * ------------------------------------------------------------------------- */

/**
 * Scrapes a web page and returns its content as markdown (or text).
 *
 * @param {string} url The page to scrape, e.g. "https://stripe.com".
 * @param {string} [format] "markdown" (default) or "text".
 * @return The page content.
 * @customfunction
 */
function OLOSTEP_SCRAPE(url, format) {
  url = requireText_(url, 'url');
  format = format ? String(format).toLowerCase() : 'markdown';
  if (format !== 'markdown' && format !== 'text') {
    throw new Error('format must be "markdown" or "text".');
  }
  var data = cached_('scrape', [url, format], function () {
    return callOlostep_('/scrapes', {
      url_to_scrape: url,
      formats: [format],
      remove_css_selectors: 'default',
    });
  });
  var result = data.result || {};
  var content = format === 'text' ? result.text_content : result.markdown_content;
  if (!content) throw new Error('No content returned for ' + url + '.');
  return truncate_(content);
}

/**
 * Searches the live web. Returns one row per result: title, URL, description.
 *
 * @param {string} query What to search for.
 * @param {number} [limit] Number of results, 1 to 25 (default 5).
 * @return Rows of title, URL and description.
 * @customfunction
 */
function OLOSTEP_SEARCH(query, limit) {
  query = requireText_(query, 'query');
  limit = clampInt_(limit, 5, 1, 25, 'limit');
  var data = cached_('search', [query, limit], function () {
    return callOlostep_('/searches', { query: query, limit: limit });
  });
  var links = (data.result && data.result.links) || [];
  if (!links.length) return [['No results', '', '']];
  return links.map(function (link) {
    return [link.title || '', link.url || '', oneLine_(link.description || '', 300)];
  });
}

/**
 * Answers a question from the live web. Without fields, returns the answer as
 * text. With fields (e.g. "ceo, founded"), returns one cell per field.
 *
 * @param {string} question The question, e.g. "Who is the CEO of Stripe?".
 * @param {string} [fields] Comma-separated fields to return, e.g. "ceo, founded".
 * @return The answer, or one value per field.
 * @customfunction
 */
function OLOSTEP_ANSWER(question, fields) {
  question = requireText_(question, 'question');
  var names = fields
    ? String(fields)
        .split(',')
        .map(function (s) { return s.trim(); })
        .filter(Boolean)
    : [];
  var body = { task: question };
  if (names.length) {
    // Each value describes the field. Empty values would be dropped by some
    // clients, and a description also steers the format of the answer.
    var jsonFormat = {};
    names.forEach(function (name) { jsonFormat[name] = name; });
    body.json_format = jsonFormat;
  }
  var data = cached_('answer', [question, names.join('|')], function () {
    return callOlostep_('/answers', body);
  });
  var parsed = parseJson_(data.result && data.result.json_content);
  if (!names.length) {
    if (parsed && typeof parsed.result !== 'undefined') return truncate_(String(parsed.result));
    return truncate_(String((data.result && data.result.json_content) || 'No answer found.'));
  }
  parsed = parsed || {};
  return [
    names.map(function (name) {
      var value = parsed[name];
      if (value === undefined || value === null) return '';
      return truncate_(typeof value === 'object' ? JSON.stringify(value) : String(value), 5000);
    }),
  ];
}

/**
 * Lists a website's URLs, most relevant to a topic first. Returns one URL per row.
 *
 * @param {string} url The site, e.g. "https://stripe.com".
 * @param {string} [topic] Rank URLs by this topic, e.g. "pricing".
 * @param {number} [limit] Number of URLs, 1 to 1000 (default 10).
 * @return One URL per row.
 * @customfunction
 */
function OLOSTEP_MAP(url, topic, limit) {
  url = requireText_(url, 'url');
  limit = clampInt_(limit, 10, 1, 1000, 'limit');
  var body = { url: url, top_n: limit };
  if (topic) body.search_query = String(topic);
  var data = cached_('map', [url, topic || '', limit], function () {
    return callOlostep_('/maps', body);
  });
  var urls = data.urls || [];
  if (!urls.length) return [['No URLs found']];
  return urls.slice(0, limit).map(function (u) { return [u]; });
}

/* ----------------------------------------------------------------------------
 * Helpers
 * ------------------------------------------------------------------------- */

function getApiKey_() {
  var key = PropertiesService.getUserProperties().getProperty(KEY_PROPERTY);
  if (!key) {
    throw new Error('No Olostep API key. Set it in Extensions → Olostep → Set API key.');
  }
  return key;
}

function callOlostep_(path, body) {
  var response = UrlFetchApp.fetch(API_BASE + path, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + getApiKey_() },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
  });
  var status = response.getResponseCode();
  var text = response.getContentText();
  if (status >= 200 && status < 300) return JSON.parse(text);
  throw new Error(errorMessage_(status, text));
}

function errorMessage_(status, text) {
  if (status === 401 || status === 403) {
    return 'Olostep rejected the API key. Set it again in Extensions → Olostep → Set API key.';
  }
  if (status === 402) return 'Out of Olostep credits. Top up at olostep.com/dashboard.';
  if (status === 429) return 'Too many requests at once. Wait a moment and recalculate.';
  var detail = '';
  var parsed = parseJson_(text);
  if (parsed) detail = parsed.message || parsed.detail || parsed.error || '';
  if (typeof detail !== 'string') detail = JSON.stringify(detail);
  return 'Olostep error ' + status + (detail ? ': ' + detail.slice(0, 200) : '.');
}

/** Returns the cached response for these arguments, or calls fetch and caches it. */
function cached_(kind, args, fetch) {
  var cache = CacheService.getDocumentCache() || CacheService.getScriptCache();
  var key = kind + ':' + hash_(JSON.stringify(args));
  var hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  var data = fetch();
  var serialized = JSON.stringify(data);
  if (serialized.length <= MAX_CACHE_BYTES) cache.put(key, serialized, CACHE_SECONDS);
  return data;
}

function hash_(text) {
  var digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);
  return digest
    .map(function (b) { return ((b + 256) % 256).toString(16).padStart(2, '0'); })
    .join('');
}

function requireText_(value, name) {
  if (value === undefined || value === null || String(value).trim() === '') {
    throw new Error(name + ' is empty.');
  }
  return String(value).trim();
}

function clampInt_(value, fallback, min, max, name) {
  if (value === undefined || value === null || value === '') return fallback;
  var n = Number(value);
  if (!isFinite(n) || Math.floor(n) !== n || n < min || n > max) {
    throw new Error(name + ' must be a whole number from ' + min + ' to ' + max + '.');
  }
  return n;
}

/** Collapses markdown excerpts to one short line that fits a spreadsheet row. */
function oneLine_(text, max) {
  var clean = String(text)
    .replace(/[#>*_`]+/g, ' ')
    .replace(/\[(card)\]/gi, ' ')
    .replace(/\s*\.\.\.\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? clean.slice(0, max).replace(/\s+\S*$/, '') + '…' : clean;
}

function truncate_(text, max) {
  max = max || MAX_CELL_CHARS;
  text = String(text);
  return text.length > max ? text.slice(0, max) + '…' : text;
}

function parseJson_(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    return null;
  }
}
