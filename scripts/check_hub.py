"""Daily check of the Green Party members' candidate hub.

Signs in with the account in GP_EMAIL / GP_PASSWORD, reads the MP selections
list, and sends a seat-level summary to the tracker sheet's web app, which adds
anything new or changed to the Inbox tab for a person to approve.

What is sent per selection: constituency, open/closed, deadline date and time,
and whether candidates may campaign. Returning officers' names and emails are
never read into the output.

The repo is public, so its Actions logs are public: this script prints counts
and status only, never page text.

Environment:
  GP_EMAIL, GP_PASSWORD   members' site login (GitHub secrets)
  INBOX_WEBHOOK_URL       the sheet's Apps Script web app URL (secret)
  INBOX_TOKEN             shared token the web app checks (secret)
  DRY_RUN=1               parse only; print the parsed seats instead of sending
"""
import json
import os
import re
import sys
import urllib.request

from playwright.sync_api import TimeoutError as PWTimeout
from playwright.sync_api import sync_playwright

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


def sign_in_and_read(email, password):
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page()
        page.goto(HUB, wait_until="domcontentloaded", timeout=60000)

        if "members25.greenparty.org.uk/candidates" not in page.url:
            try:
                page.get_by_label("Email address").fill(email, timeout=20000)
                page.get_by_role("button", name="Continue", exact=True).click()
                page.get_by_label("Password").fill(password, timeout=20000)
                page.get_by_role("button", name=re.compile(r"^(Continue|Log in)$")).click()
                page.wait_for_url(re.compile(r"members25\.greenparty\.org\.uk/candidates"), timeout=45000)
            except PWTimeout:
                text = page.locator("body").inner_text(timeout=5000).lower()
                if any(w in text for w in ("captcha", "verification code", "one-time", "passkey", "authenticator")):
                    fail("the login asked for a code, passkey or CAPTCHA. Sign-in can't be completed automatically.")
                if "wrong" in text or "incorrect" in text:
                    fail("the members' site rejected the email or password. Update the GP_EMAIL / GP_PASSWORD secrets.")
                fail("couldn't get past the login page (the page may have changed).")

        page.wait_for_selector("text=/Showing \\d+ of \\d+ selections/", timeout=30000)
        text = page.locator("body").inner_text()
        browser.close()
        return text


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


def send(entries, url, token):
    body = json.dumps({"token": token, "entries": entries}).encode()
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        reply = r.read().decode("utf-8", "replace")
    try:
        result = json.loads(reply)
    except ValueError:
        fail("the sheet's web app didn't reply with JSON. Check INBOX_WEBHOOK_URL and that the web app is deployed for 'Anyone'.")
    if not result.get("ok"):
        fail(f"the sheet's web app refused the update: {result.get('error', 'unknown error')}")
    return result


def main():
    email, password = os.environ.get("GP_EMAIL"), os.environ.get("GP_PASSWORD")
    if not email or not password:
        fail("GP_EMAIL and GP_PASSWORD secrets are not set.")
    entries = parse(sign_in_and_read(email, password))
    print(f"Read {len(entries)} MP selections from the hub "
          f"({sum(e['state'] == 'open' for e in entries)} open, {sum(e['state'] == 'closed' for e in entries)} closed).")
    if os.environ.get("DRY_RUN"):
        for e in entries:
            print(" ", e)
        return
    url, token = os.environ.get("INBOX_WEBHOOK_URL"), os.environ.get("INBOX_TOKEN")
    if not url or not token:
        fail("INBOX_WEBHOOK_URL and INBOX_TOKEN secrets are not set.")
    result = send(entries, url, token)
    print(f"Sheet updated: {result.get('added', 0)} new Inbox item(s), {result.get('unmatched', 0)} unmatched seat name(s).")


if __name__ == "__main__":
    main()
