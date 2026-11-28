# Olostep for Google Sheets

Pull live web data into Google Sheets with formulas. Scrape any page, search the web, list a site's URLs and get answers with structured fields, right in your spreadsheet.

Built on the [Olostep](https://www.olostep.com) web data API.

![Enriching a list of companies with =OLOSTEP_ANSWER](assets/screenshot-1-enrich.png)

## Formulas

| Formula | Returns |
|---|---|
| `=OLOSTEP_SCRAPE(url, [format])` | The page content as markdown (default) or `"text"` |
| `=OLOSTEP_SEARCH(query, [limit])` | One row per result: title, URL, description. `limit` 1–25, default 5 |
| `=OLOSTEP_ANSWER(question, [fields])` | The answer as text, or one cell per field, e.g. `"ceo, founded"` |
| `=OLOSTEP_MAP(url, [topic], [limit])` | A site's URLs, one per row, most relevant to `topic` first. `limit` 1–1,000 per formula, default 10 |

Examples:

```
=OLOSTEP_SCRAPE("https://example.com")
=OLOSTEP_SEARCH("Stripe pricing plans", 5)
=OLOSTEP_ANSWER("Who is the current CEO of "&A2&" and what year was it founded?", "ceo, founded")
=OLOSTEP_MAP("https://docs.olostep.com", "pricing", 10)
```

Fill a formula down a column to enrich a whole list of companies, URLs or questions. Results are cached for 6 hours per spreadsheet, so reopening or editing the sheet doesn't spend credits again.

![Live search results with =OLOSTEP_SEARCH](assets/screenshot-2-search.png)

## Get started

1. Create a free account at [olostep.com](https://www.olostep.com/auth). Your first 500 credits are included.
2. Copy your API key from the [Olostep dashboard](https://www.olostep.com/dashboard).
3. Install the add-on (see below), then open **Extensions → Olostep: Web Scraping & Search → Set API key** and paste the key.
4. Type a formula in any cell.

### Install

The add-on is in review for the Google Workspace Marketplace. Until it's listed, you can run it from this repo:

1. Open a Google Sheet, then **Extensions → Apps Script**.
2. Replace the contents of `Code.gs` with [`src/Code.js`](src/Code.js).
3. Open **Project Settings** (gear icon), tick **Show "appsscript.json" manifest file in editor**, then replace `appsscript.json` with [`src/appsscript.json`](src/appsscript.json).
4. Save and reload the sheet. Open **Extensions → (project name) → Set API key** and paste your key. Google asks you to authorize the script the first time.

## How it works

- The add-on calls only `https://api.olostep.com/`, which the manifest's `urlFetchWhitelist` enforces. It sends only the arguments you type into a formula.
- Your API key is stored in your own Google account's user properties. Custom functions can only read the spreadsheet owner's settings, so everyone editing a sheet uses the owner's key.
- It doesn't read other cells or other files, and stores no Google user data.

## Limits

- Google gives each custom function 30 seconds. `OLOSTEP_ANSWER` usually takes a few seconds; long research questions can time out.
- A cell holds up to 50,000 characters. Longer pages are cut and end with `…`.
- Google limits URL fetches to 20,000 a day on personal accounts and 100,000 on Workspace accounts.
- `OLOSTEP_MAP` returns up to 1,000 URLs per formula. For larger sites or bulk scraping, use the [Olostep API](https://docs.olostep.com) directly: batches take up to 100k URLs each.

## Why Olostep

Olostep is web data infrastructure for AI agents and enterprise AI workflows. Its APIs provide live web search, scraping, and crawling to extract, clean, and structure data from the web.

From extracting data from a handful of URLs to crawling hundreds of millions of pages, Olostep gives developers, AI companies and enterprises reliable and highly cost-effective access to clean, structured web data at scale.

Built for performance, high concurrency (100k in a single batch) and affordability, Olostep helps businesses power AI agents, knowledge bases, and data-intensive workflows without the high costs of traditional web data infrastructure. It's already trusted by some of the fastest-growing AI businesses and largest enterprises in the world.

[Website](https://www.olostep.com) · [Docs](https://docs.olostep.com) · [Pricing](https://www.olostep.com/pricing) · [Support](https://www.olostep.com/support)

## Development

`test/run.mjs` runs `src/Code.js` in Node with stand-ins for the Apps Script services. HTTP calls go to the real Olostep API and spend a few credits.

```bash
OLOSTEP_API_KEY=your_key node test/run.mjs
```

## License

[MIT](LICENSE)
