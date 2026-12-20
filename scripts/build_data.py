"""Build site/data/data.json from the tracker's files in this repo.

The tracker covers selections for the next general election only.

  data/seats.json              every England and Wales seat (code, name, nation)
  content/selections/*.json    one file per seat with selection news
  content/candidates/*.json    one file per publicly announced candidate

The selections and candidates files are edited on the site's /admin/ page
(Sveltia CMS) or by the daily candidate hub check's pull requests.
Standard library only.
"""
import glob
import json
import os
import re
import sys
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "site", "data", "data.json")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")

SEAT_STATUSES = [
    "No news yet", "Timetable announced", "Nominations open", "Nominations closed", "Hustings",
    "Ballot open", "Selected", "Paused", "Not standing",
]
CAND_STATUSES = [
    "Declared", "Shortlisted", "Selected", "Not selected", "Withdrawn",
]
def photo(v, where, warnings):
    """A photo path inside site/ (e.g. photos/name.jpg); blank if the file isn't there."""
    v = (v or "").strip().lstrip("/")
    if v.startswith("site/"):
        v = v[5:]
    if v and not os.path.isfile(os.path.join(ROOT, "site", v)):
        warnings.append(f"{where}: photo '{v}' not found, left out")
        return ""
    return v


def close_time(v, where):
    v = (v or "").strip()
    if v and not re.fullmatch(r"([01]\d|2[0-3]):[0-5]\d", v):
        print(f"Warning: {where}: closing time '{v}' isn't HH:MM (24-hour); ignored.")
        return ""
    return v


DATE_KEYS = ["nomOpen", "nomClose", "hustings", "ballotOpen", "ballotClose", "result"]
CAMPAIGNING = ["allowed", "not allowed", "not known"]

warnings = []


def read_folder(name):
    out = []
    for path in sorted(glob.glob(os.path.join(ROOT, "content", name, "*.json"))):
        try:
            d = json.load(open(path, encoding="utf-8"))
        except ValueError as e:
            warnings.append(f"{name}/{os.path.basename(path)}: not valid JSON ({e}), left out")
            continue
        d["_file"] = f"{name}/{os.path.basename(path)}"
        out.append(d)
    return out


def clean(v):
    return (v or "").strip()


def date(v, where):
    v = clean(str(v or ""))[:10]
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

    base = json.load(open(os.path.join(ROOT, "data", "seats.json"), encoding="utf-8"))
    green24 = json.load(open(os.path.join(ROOT, "data", "green-2024.json"), encoding="utf-8"))["share"]
    by_name = {b["name"].lower(): b for b in base}
    news = {}
    for d in read_folder("selections"):
        where = d["_file"]
        seat = by_name.get(clean(d.get("seat")).lower())
        if not seat:
            warnings.append(f"{where}: unknown seat '{d.get('seat')}', left out")
            continue
        if seat["code"] in news:
            warnings.append(f"{where}: second file for {seat['name']}, left out")
            continue
        news[seat["code"]] = d

    seats = []
    for b in base:
        code = b["code"]
        if code not in hexes:
            warnings.append(f"seats.json: unknown code {code}")
            continue
        d = news.get(code, {})
        where = d.get("_file", code)
        status = clean(d.get("status")) or "No news yet"
        if status not in SEAT_STATUSES:
            warnings.append(f"{where}: unknown status '{status}', shown as No news yet")
            status = "No news yet"
        camp = clean(d.get("campaigning")) or "not known"
        if camp not in CAMPAIGNING:
            camp = "not known"
        seats.append({
            "code": code,
            "name": b["name"],
            "nation": b["nation"],
            "region": hexes[code]["region"],
            "green2024": green24.get(code),
            "status": status,
            "selected": clean(d.get("selected")),
            "dates": {k: date(d.get(k), f"{where} {k}") for k in DATE_KEYS},
            "nomCloseTime": close_time(d.get("nomCloseTime"), where),
            "nomOpenTime": close_time(d.get("nomOpenTime"), where),
            "campaigning": camp,
            "method": clean(d.get("method")),
            "source": url(d.get("source"), where),
            "notes": clean(d.get("notes")),
            "lastChecked": date(d.get("lastChecked"), f"{where} lastChecked"),
        })

    code_by_name = {b["name"].lower(): b["code"] for b in base}
    candidates = []
    for d in read_folder("candidates"):
        where = d["_file"]
        name = clean(d.get("name"))
        code = code_by_name.get(clean(d.get("seat")).lower())
        if not code or not name:
            warnings.append(f"{where}: missing name or unknown seat '{d.get('seat')}', left out")
            continue
        status = clean(d.get("status"))
        if status not in CAND_STATUSES:
            warnings.append(f"{where}: unknown status '{status}', shown as Declared")
            status = "Declared"
        candidates.append({
            "code": code,
            "name": name,
            "status": status,
            "announced": date(d.get("announced"), where),
            "added": date(d.get("added"), where) or date(d.get("announced"), where),
            "source": url(d.get("source"), where),
            "social": url(d.get("social"), where),
            "photo": photo(d.get("photo"), where, warnings),
            "greensOrganise": bool(d.get("greensOrganise")),
            "greensOrganiseSource": url(d.get("greensOrganiseSource"), where),
            "notes": clean(d.get("notes")),
        })
    candidates.sort(key=lambda c: (c["announced"], c["name"]))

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
