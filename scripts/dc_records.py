"""Past election records for candidates, from Democracy Club's open data.

Called by build_data.py. Finds each candidate's Democracy Club person ID (from
`democracyClubId` in their content file, or by a unique first and last name
match among Green Party candidacies) and lists the contests they have stood in,
with votes, share of the vote and where they came.

Past results don't change, so ballot totals and election names are cached in
data/democracyclub-cache.json and only new ballots are downloaded. If Democracy
Club can't be reached, the previous records are kept.
"""
import csv
import io
import json
import os
import re
import sys
import urllib.request
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "data", "democracyclub-cache.json")
EXPORT = "https://candidates.democracyclub.org.uk/data/export_csv/?format=csv&extra_fields=votes_cast&extra_fields=elected&"
ELECTIONS = "https://elections.democracyclub.org.uk/api/elections/"
PERSON = "https://candidates.democracyclub.org.uk/person/"
GREEN = "PP63"


def fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "green-selections-tracker"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read().decode("utf-8")


def rows(query):
    return list(csv.DictReader(io.StringIO(fetch(EXPORT + query))))


def name_key(name):
    words = re.sub(r"[^a-z ]", "", name.lower().replace("-", " ")).split()
    return (words[0], words[-1]) if words else None


def party_key(p):
    return "Labour" if p.startswith("Labour") else p


def ballot_summary(ballot_rows):
    """Total valid votes, each candidate's place, and how many were elected."""
    # In wards electing several councillors, count each party once (its top candidate) for the total.
    best = defaultdict(int)
    for r in ballot_rows:
        best[party_key(r["party_name"])] = max(best[party_key(r["party_name"])], int(r["votes_cast"] or 0))
    ranked = sorted(ballot_rows, key=lambda r: -int(r["votes_cast"] or 0))
    return {
        "total": sum(best.values()),
        "seats": sum(1 for r in ballot_rows if r["elected"] == "t") or 1,
        "places": {r["person_id"]: i + 1 for i, r in enumerate(ranked)},
    }


def election_name(election_id, cache):
    names = cache.setdefault("elections", {})
    if election_id not in names:
        kind = election_id.split(".")[0]
        if kind == "parl" and election_id.count(".") == 1:
            names[election_id] = "General election"
        else:
            try:
                d = json.loads(fetch(ELECTIONS + election_id + "/"))
                org = (d.get("organisation") or {}).get("official_name")
                title = d.get("election_title") or election_id
                names[election_id] = org if kind == "local" and org else title
            except Exception:
                return election_id
    return names[election_id]


def add_records(candidates, sources, previous):
    """Set candidate["record"] for each candidate. sources maps a candidate name to its democracyClubId field."""
    cache = json.load(open(CACHE, encoding="utf-8")) if os.path.exists(CACHE) else {}
    try:
        green = rows(f"party_id={GREEN}")
    except Exception as e:
        print(f"WARNING: Democracy Club unreachable ({e}), keeping previous records", file=sys.stderr)
        for c in candidates:
            if previous.get(c["name"]):
                c["record"] = previous[c["name"]]
        return

    by_name, by_person = defaultdict(set), defaultdict(list)
    for r in green:
        by_name[name_key(r["person_name"])].add(r["person_id"])
        by_person[r["person_id"]].append(r)

    ballots = cache.setdefault("ballots", {})
    wanted = {}
    for c in candidates:
        given = str(sources.get(c["name"]) or "").strip()
        m = re.search(r"(\d+)", given)
        if given.lower() == "none":
            continue
        if m:
            pid = m.group(1)
        else:
            ids = by_name.get(name_key(c["name"]), set())
            if len(ids) != 1:
                if len(ids) > 1:
                    print(f"WARNING: {c['name']} matches {len(ids)} Democracy Club people, set democracyClubId", file=sys.stderr)
                continue
            pid = next(iter(ids))
        wanted[c["name"]] = pid

    # Download full results for any ballot these candidates stood in that isn't cached yet.
    missing = {r["election_id"] for pid in wanted.values() for r in by_person.get(pid, [])
               if r["votes_cast"] and r["ballot_paper_id"] not in ballots}
    for election_id in sorted(missing):
        try:
            grouped = defaultdict(list)
            for r in rows(f"election_id={election_id}"):
                grouped[r["ballot_paper_id"]].append(r)
            for b, rs in grouped.items():
                if any(r["votes_cast"] for r in rs):
                    ballots[b] = ballot_summary(rs)
        except Exception as e:
            print(f"WARNING: couldn't fetch {election_id} ({e})", file=sys.stderr)

    for c in candidates:
        pid = wanted.get(c["name"])
        if not pid:
            continue
        contests = []
        for r in sorted(by_person.get(pid, []), key=lambda r: r["election_date"], reverse=True):
            if r["cancelled_poll"] == "t":
                continue
            b = ballots.get(r["ballot_paper_id"], {})
            votes = int(r["votes_cast"]) if r["votes_cast"] else None
            share = round(100 * votes / b["total"], 1) if votes is not None and b.get("total") else None
            contests.append({
                "date": r["election_date"],
                "election": election_name(r["election_id"], cache),
                "area": r["post_label"],
                "votes": votes,
                "share": share if b.get("seats", 1) == 1 else None,
                "place": b.get("places", {}).get(pid),
                "seats": b.get("seats", 1),
                "elected": r["elected"] == "t",
            })
        c["record"] = {"url": PERSON + pid, "contests": contests}

    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    with open(CACHE, "w", encoding="utf-8") as f:
        json.dump(cache, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def general_election_2024(out_path):
    """Every candidate's votes at the 2024 general election, by constituency GSS code.
    A finished result never changes, so the file is downloaded once and then kept."""
    if os.path.exists(out_path):
        return
    try:
        data = rows("election_id=parl.2024-07-04&extra_fields=gss")
    except Exception as e:
        print(f"WARNING: couldn't fetch 2024 results ({e})", file=sys.stderr)
        return
    seats = defaultdict(list)
    for r in data:
        if r.get("gss") and r["votes_cast"]:
            seats[r["gss"]].append([r["party_name"], r["person_name"], int(r["votes_cast"]), r["elected"] == "t"])
    for v in seats.values():
        v.sort(key=lambda c: -c[2])
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(seats, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
