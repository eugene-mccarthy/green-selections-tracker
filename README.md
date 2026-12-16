# Green selections tracker

Unofficial public tracker of Green Party of England and Wales MP candidate selections for the next general election.

## How it works

- **Data lives in this repo.** `data/seats.json` lists all 575 England and Wales seats. Each seat with selection news has a file in `content/selections/`, and each publicly announced candidate has one in `content/candidates/`.
- **Edit it at `/admin/`** (https://jbrindle18.github.io/green-selections-tracker/admin/). It's Sveltia CMS: choose "Sign In Using Access Token" and paste a fine-grained GitHub token with Contents read/write on this repo only. Saving commits to `main`, and the site republishes in about a minute.
- **Daily candidate hub check** runs on Joe's computer (a Claude scheduled task), because the hub sits behind a Cloudflare bot check that blocks cloud runners. It reads the hub in the signed-in browser pane, saves the text, runs `HUB_TEXT_FILE=... python scripts/check_hub.py` to update `content/selections/`, and opens a "Candidate hub changes" pull request. Merging it publishes. It never records returning officers' names or emails.
- **Publish** (`.github/workflows/update.yml`) runs on every push to `main`: `scripts/build_data.py` builds `site/data/data.json`, and GitHub Pages serves `site/`.
- `scripts/make_cms_config.py` regenerates `site/admin/config.yml` (the seat picker) if `data/seats.json` changes.

## Data rules

- Next general election selections only: no sitting MPs, past results or by-elections.
- Seat status, deadlines and campaigning rules may come from the members' hub. Candidate names appear only once announced publicly, and winners only once the local party has announced them. Every entry links to its source.
- Never publish returning officers' names or contact details.

## Credits

- Constituencies: ONS, Westminster Parliamentary Constituencies (July 2024) Names and Codes in the UK (V2).
- Hex layout: [Open Innovations hexmaps](https://github.com/odileeds/hexmaps) (MIT).
