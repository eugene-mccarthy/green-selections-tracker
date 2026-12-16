"""Build site/data/data.json from the tracker Google Sheet.

The tracker covers selections for the next general election only.

Reads the Seats and Candidates tabs as CSV. Set these environment variables:
  SEATS_CSV_URL       CSV link for the Seats tab
  CANDIDATES_CSV_URL  CSV link for the Candidates tab

Either use File > Share > Publish to web (pick the tab, CSV) or, if the sheet is
shared "anyone with the link can view", use
  https://docs.google.com/spreadsheets/d/<ID>/gviz/tq?tqx=out:csv&sheet=Seats

With no URLs set, it falls back to data/seats-seed.csv so the site still builds.
Standard library only.
"""
import csv
import io
import json
import os
import re
import sys
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "site", "data", "data.json")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

SEAT_STATUSES = [
    "No news yet", "Nominations open", "Nominations closed", "Hustings",
    "Ballot open", "Selected", "Paused", "Not standing",
]
CAND_STATUSES = [
    "Declared", "Shortlisted", "Selected", "Not selected", "Withdrawn",
]
DATE_FIELDS = {
    "Nominations open": "nomOpen",
    "Nominations close": "nomClose",
    "Hustings": "hustings",
    "Ballot opens": "ballotOpen",
    "Ballot closes": "ballotClose",
    "Result announced": "result",
}

warnings = []


def fetch_csv(url):
    req = urllib.request.Request(url, headers={"User-Agent": "green-selections-tracker"})
    with urllib.request.urlopen(req, timeout=60) as r:
        text = r.read().decode("utf-8-sig")
    if text.lstrip().startswith("<"):
        raise SystemExit(f"Got HTML instead of CSV from {url}. Is the sheet published or link-shared?")
    return list(csv.DictReader(io.StringIO(text)))


def read_local(path):
    with open(path, encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def clean(v):
    return (v or "").strip()


def date(v, where):
    v = clean(v)
    if not v:
        return ""
    if DATE_RE.match(v):
        return v
    # Accept DD/MM/YYYY, which a UK-locale sheet may export.
    m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{4})$", v)
    if m:
        return f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"
    warnings.append(f"{where}: date '{v}' is not YYYY-MM-DD, left out")
    return ""


def url(v, where):
    v = clean(v)
    if v and not v.startswith(("http://", "https://")):
        warnings.append(f"{where}: source '{v}' is not a link, left out")
        return ""
    return v


def main():
    hex_doc = json.load(open(os.path.join(ROOT, "data", "hexes.json"), encoding="utf-8"))
    hexes = hex_doc["hexes"]
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(os.path.join(os.path.dirname(OUT), "hexes.json"), "w", encoding="utf-8") as f:
        json.dump(hex_doc, f, separators=(",", ":"))

    seats_url = os.environ.get("SEATS_CSV_URL")
    cands_url = os.environ.get("CANDIDATES_CSV_URL")
    if seats_url and cands_url:
        seat_rows, cand_rows = fetch_csv(seats_url), fetch_csv(cands_url)
    else:
        print("No sheet URLs set, using data/seats-seed.csv and data/candidates-seed.csv", file=sys.stderr)
        seat_rows = read_local(os.path.join(ROOT, "data", "seats-seed.csv"))
        cand_rows = read_local(os.path.join(ROOT, "data", "candidates-seed.csv"))

    seats = []
    for row in seat_rows:
        code = clean(row.get("Code"))
        if not code:
            continue
        if code not in hexes:
            warnings.append(f"Seats: unknown code {code}")
            continue
        status = clean(row.get("Status")) or "No news yet"
        if status not in SEAT_STATUSES:
            warnings.append(f"Seats {code}: unknown status '{status}', shown as No news yet")
            status = "No news yet"
        seats.append({
            "code": code,
            "name": clean(row.get("Constituency")),
            "nation": clean(row.get("Nation")),
            "region": hexes[code]["region"],
            "status": status,
            "selected": clean(row.get("Selected candidate")),
            "dates": {k: date(row.get(col), f"Seats {code} {col}") for col, k in DATE_FIELDS.items()},
            "method": clean(row.get("Selection method")),
            "source": url(row.get("Source"), f"Seats {code}"),
            "notes": clean(row.get("Notes")),
            "lastChecked": date(row.get("Last checked"), f"Seats {code} Last checked"),
        })

    codes = {s["code"] for s in seats}
    candidates = []
    for i, row in enumerate(cand_rows, start=2):
        code, name = clean(row.get("Seat code")), clean(row.get("Candidate"))
        if not code and not name:
            continue
        if code not in codes:
            warnings.append(f"Candidates row {i}: unknown seat code '{code}', left out")
            continue
        status = clean(row.get("Status"))
        if status not in CAND_STATUSES:
            warnings.append(f"Candidates row {i}: unknown status '{status}', shown as Declared")
            status = "Declared"
        candidates.append({
            "code": code,
            "name": name,
            "status": status,
            "announced": date(row.get("Announced"), f"Candidates row {i}"),
            "source": url(row.get("Source"), f"Candidates row {i}"),
            "notes": clean(row.get("Notes")),
        })

    data = {
        "updated": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "seatStatuses": SEAT_STATUSES,
        "seats": seats,
        "candidates": candidates,
    }
    for w in warnings:
        print("WARNING:", w, file=sys.stderr)
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    # Only rewrite when content changed, so scheduled runs don't make empty commits.
    body = {k: v for k, v in data.items() if k != "updated"}
    if os.path.exists(OUT):
        old = json.load(open(OUT, encoding="utf-8"))
        if {k: v for k, v in old.items() if k != "updated"} == body:
            print("No changes.")
            return
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    print(f"Wrote {len(seats)} seats, {len(candidates)} candidates.")


if __name__ == "__main__":
    main()
