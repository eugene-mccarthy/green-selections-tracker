"""Daily check of the Green Party members' candidate hub.

Signs in with the account in GP_EMAIL / GP_PASSWORD, reads the MP selections
list and updates content/selections/*.json: status (open or closed),
nominations deadline and whether candidates may campaign. The workflow then
opens a pull request so a person approves each change before it goes live.

Returning officers' names and emails are never written anywhere. The repo is
public, so its Actions logs are public: this prints counts, seat names and
page addresses only, never page text.

Environment:
  GP_EMAIL, GP_PASSWORD   members' site login (GitHub secrets)
  HUB_TEXT_FILE           read the hub page text from this file instead of signing
                          in (the hub sits behind a Cloudflare bot check, so the
                          daily run on Joe's computer saves the text from its
                          signed-in browser and passes it here)
  DRY_RUN=1               parse only; print the parsed seats, change no files
  SUMMARY_FILE            where to write the pull request description
"""
import glob
import json
import os
import re
import sys

try:  # only needed when signing in; not for HUB_TEXT_FILE runs
    from playwright.sync_api import TimeoutError as PWTimeout
    from playwright.sync_api import sync_playwright
except ImportError:
    PWTimeout = sync_playwright = None

HUB = "https://members25.greenparty.org.uk/candidates/"
MONTHS = {m: i for i, m in enumerate(
    ["january", "february", "march", "april", "may", "june", "july",
     "august", "september", "october", "november", "december"], start=1)}
ENTRY = re.compile(
    r"\n([^\n]+?)\s*\n\s*\n?\s*(Applications close|Deadline was)\s+(?:\w+day\s+)?"
    r"(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:\s+at\s+([0-9:]+\s*[ap]m))?",
    re.I,
)


def fail(msg):
    print(f"FAILED: {msg}")
    sys.exit(1)


def diagnose(page, stage):
    """Print where the browser ended up, without any page content."""
    from urllib.parse import urlparse
    u = urlparse(page.url)
    try:
        buttons = page.get_by_role("button").all_inner_texts()[:8]
        inputs = [i.get_attribute("name") or i.get_attribute("type") for i in page.locator("input:visible").all()][:8]
    except Exception:
        buttons, inputs = [], []
    host_is_hub = u.netloc.startswith("members25.")
    print(f"  stage: {stage}")
    print(f"  at: {u.netloc}{u.path}  title: {page.title()!r}")
    if not host_is_hub:  # login page controls are safe to show; hub controls may not be
        print(f"  buttons: {[b.strip()[:40] for b in buttons]}  inputs: {inputs}")


def hub_ready(page, timeout):
    try:
        page.wait_for_selector("text=/Showing \\d+ of \\d+ selections/", timeout=timeout)
        return True
    except PWTimeout:
        return False


def sign_in_and_read(email, password):
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.goto(HUB, wait_until="networkidle", timeout=60000)

        if not hub_ready(page, 8000):
            # Not signed in: the hub may show its own login link before Auth0.
            if page.url.startswith("https://members25."):
                link = page.get_by_role("link", name=re.compile(r"log ?in|sign ?in", re.I)).or_(
                    page.get_by_role("button", name=re.compile(r"log ?in|sign ?in", re.I)))
                if link.count():
                    link.first.click()
                    page.wait_for_load_state("networkidle", timeout=30000)
            try:
                email_box = page.locator("input[type=email], input[name=username], input[name=email]").first
                email_box.fill(email, timeout=20000)
                pw_box = page.locator("input[type=password]").first
                if not pw_box.is_visible():
                    page.get_by_role("button", name=re.compile(r"^continue$", re.I)).first.click()
                pw_box.fill(password, timeout=20000)
                page.get_by_role("button", name=re.compile(r"^(continue|log ?in|sign ?in)$", re.I)).first.click()
                page.wait_for_load_state("networkidle", timeout=45000)
            except PWTimeout:
                diagnose(page, "login form")
                fail("couldn't complete the login form (see where it stopped above).")
            if not page.url.startswith(HUB):
                page.goto(HUB, wait_until="networkidle", timeout=60000)
            if not hub_ready(page, 30000):
                diagnose(page, "after login")
                text = page.locator("body").inner_text(timeout=5000).lower()
                if any(w in text for w in ("captcha", "verification code", "one-time", "passkey", "authenticator")):
                    fail("the login asked for a code, passkey or CAPTCHA, so it can't run automatically.")
                if "wrong" in text or "incorrect" in text:
                    fail("the members' site rejected the email or password. Update the GP_EMAIL / GP_PASSWORD secrets.")
                fail("signed in, but the selections list didn't appear (see where it stopped above).")

        text = page.locator("body").inner_text()
        browser.close()
        return text


def to_24h(t):
    """'11:59pm' / '8pm' / '' -> '23:59' / '20:00' / ''."""
    m = re.fullmatch(r"(\d{1,2})(?::(\d{2}))?(am|pm)", t or "")
    if not m:
        return ""
    h, mins, ap = int(m.group(1)) % 12, m.group(2) or "00", m.group(3)
    return f"{h + (12 if ap == 'pm' else 0):02d}:{mins}"


def parse(text):
    start = text.find("MP SELECTIONS\n")
    shown = re.search(r"Showing (\d+) of (\d+) selections", text)
    if start < 0 or not shown:
        fail("couldn't find the MP selections list on the hub (the page may have changed).")
    block = text[start:shown.end()]
    matches = list(ENTRY.finditer(block))
    out = []
    for i, m in enumerate(matches):
        name, kind, day, month, year, time = m.groups()
        month_n = MONTHS.get(month.lower())
        if not month_n:
            continue
        nxt = matches[i + 1].start() if i + 1 < len(matches) else len(block)
        after = block[m.end():nxt].upper()
        out.append({
            "name": name.strip(),
            "state": "closed" if kind.lower().startswith("deadline") or "NOMINATIONS CLOSED" in after else "open",
            "date": f"{year}-{month_n:02d}-{int(day):02d}",
            "time": (time or "").replace(" ", "").lower(),
            "campaigning": "NO CAMPAIGNING" not in after,
        })
    total = int(shown.group(2))
    if len(out) != total:
        fail(f"the hub says it lists {total} selections but {len(out)} were read (the page layout may have changed).")
    return out


def norm(s):
    return re.sub(r"\s+", " ", s.lower().replace("&", "and")).strip()


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


NEW_METHOD = ("Local members' ballot after nominations (each applicant needs two local nominators), "
              "party due diligence and an interview.")


def apply(entries, today):
    from datetime import date as _d
    seats = json.load(open("data/seats.json", encoding="utf-8"))
    by_name = {norm(b["name"]): b["name"] for b in seats}
    changes, unmatched = [], []
    listed = set()
    for e in entries:
        name = by_name.get(norm(e["name"]))
        if not name:
            unmatched.append(e["name"])
            continue
        listed.add(name)
        path = f"content/selections/{slug(name)}.json"
        try:
            d = json.load(open(path, encoding="utf-8"))
            old = dict(d)
        except FileNotFoundError:
            d = {"seat": name, "status": "No news yet", "selected": "", "nomOpen": "", "nomClose": "", "nomCloseTime": "",
                 "hustings": "", "ballotOpen": "", "ballotClose": "", "result": "", "campaigning": "not known",
                 "method": NEW_METHOD, "source": HUB,
                 "notes": "",
                 "lastChecked": ""}
            old = {}
        st = d.get("status") or "No news yet"
        if e["state"] == "open" and st in ("No news yet", "Timetable announced", "Nominations closed", "Paused"):
            d["status"] = "Nominations open"
        if e["state"] == "closed" and st in ("No news yet", "Timetable announced", "Nominations open"):
            d["status"] = "Nominations closed"
        d["nomClose"] = e["date"]
        d["nomCloseTime"] = to_24h(e["time"])
        d["campaigning"] = "allowed" if e["campaigning"] else "not allowed"
        if not d.get("source"):
            d["source"] = HUB
        diff = [k for k in ("status", "nomClose", "nomCloseTime", "campaigning") if old.get(k) != d.get(k)]
        if diff:
            d["lastChecked"] = today
            with open(path, "w", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(d, ensure_ascii=False, indent=1))
            if not old:
                changes.append(f"- **{name}**: new, {d['status'].lower()}, deadline {d['nomClose']}"
                               f"{' ' + e['time'] if e['time'] else ''}, campaigning {d['campaigning']}")
            else:
                changes.append(f"- **{name}**: " + ", ".join(f"{k} {old.get(k) or '(blank)'} → {d[k]}" for k in diff))
    gone = []
    for path in sorted(glob.glob("content/selections/*.json")):
        d = json.load(open(path, encoding="utf-8"))
        if d.get("source") == HUB and d.get("status") in ("Nominations open", "Nominations closed") and d["seat"] not in listed:
            gone.append(d["seat"])
    return changes, unmatched, gone


def main():
    if os.environ.get("HUB_TEXT_FILE"):
        text = open(os.environ["HUB_TEXT_FILE"], encoding="utf-8").read()
    else:
        email, password = os.environ.get("GP_EMAIL"), os.environ.get("GP_PASSWORD")
        if not email or not password:
            fail("GP_EMAIL and GP_PASSWORD secrets are not set.")
        text = sign_in_and_read(email, password)
    entries = parse(text)
    print(f"Read {len(entries)} MP selections from the hub "
          f"({sum(e['state'] == 'open' for e in entries)} open, {sum(e['state'] == 'closed' for e in entries)} closed).")
    if os.environ.get("DRY_RUN"):
        for e in entries:
            print(" ", e)
        return
    from datetime import date as _d
    changes, unmatched, gone = apply(entries, _d.today().isoformat())
    print(f"{len(changes)} seat(s) changed, {len(unmatched)} unmatched, {len(gone)} no longer listed.")
    body = ["Changes found on the members' candidate hub. Check them, then merge to publish.", ""]
    body += changes or ["No file changes."]
    if unmatched:
        body += ["", "Not matched to a seat (add these by hand on /admin/): " + ", ".join(unmatched)]
    if gone:
        body += ["", "No longer listed on the hub (the selection may have moved on to hustings or a ballot): " + ", ".join(gone)]
    if os.environ.get("SUMMARY_FILE"):
        open(os.environ["SUMMARY_FILE"], "w", encoding="utf-8").write("\n".join(body) + "\n")

if __name__ == "__main__":
    main()
