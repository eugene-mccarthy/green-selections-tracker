# Green selections tracker

A public dashboard of Green Party of England and Wales candidate selections for the next general election: every seat, who has been announced, who has won, and the nomination, hustings and ballot dates where they're public. Unofficial.

## How it fits together

```
Feeds (party site, Google News, local party RSS)
   │  Apps Script in the sheet, every 6 hours
   ▼
Google Sheet ── Inbox tab: possible news, checked by a person
   │            Seats + Candidates tabs: the published record
   │  GitHub Action, hourly: scripts/build_data.py
   ▼
site/data/data.json  (committed, so every change has a history)
   │
   ▼
GitHub Pages: site/index.html
```

- **Sheet:** `JB_Green Selections Tracker_Data_2026-12-16_v1` in Joe's Google Drive. The tabs are Read me, Seats (575 rows, ONS July 2024 constituencies), Candidates, Inbox, Sources and Lists.
- **Scraper:** `apps-script/Code.gs`. Paste it into the sheet (Extensions > Apps Script) and use the Tracker menu.
- **Build:** `python scripts/build_data.py`. It reads `SEATS_CSV_URL` and `CANDIDATES_CSV_URL`. With neither set, it builds from `data/*-seed.csv`.
- **Site:** static HTML, CSS and JS in `site/`. Preview it with `python -m http.server 8737 --directory site`.

## Setup

1. In the sheet, go to File > Share > Publish to web. Publish the **Seats** tab as CSV, then the **Candidates** tab as CSV. Only publish those two tabs.
2. In the GitHub repo, go to Settings > Secrets and variables > Actions > Variables. Add `SEATS_CSV_URL` and `CANDIDATES_CSV_URL`.
3. Go to Settings > Pages and set Source to "GitHub Actions".
4. Set `correctionsUrl` at the top of `site/app.js` (a Google Form, an email link or GitHub issues).

## Data rules

- Only add what has been announced publicly, with a link in Source.
- Dates are YYYY-MM-DD.
- Selections for the next general election only. Past results and sitting MPs are not recorded.
- Seat status and candidate status come from the dropdowns. The build script warns about anything it doesn't recognise.

## Credits

- Constituencies: ONS, Westminster Parliamentary Constituencies (July 2024) Names and Codes in the UK (V2).
- Hex layout: [Open Innovations hexmaps](https://github.com/odileeds/hexmaps) (MIT).
