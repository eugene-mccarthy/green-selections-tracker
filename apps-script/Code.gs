/**
 * Green selections tracker: feed checker.
 *
 * Paste into the tracker sheet via Extensions > Apps Script, save, reload the
 * sheet, then use the "Tracker" menu: "Check feeds now" once, then
 * "Check feeds every 6 hours".
 *
 * It reads every active feed on the Sources tab, keeps items that look like
 * selection news, matches them to a constituency on the Seats tab, and adds
 * them to the Inbox tab with Decision = New. It never edits Seats or
 * Candidates: a person checks each Inbox item first.
 */

const KEYWORDS = /\b(select(ed|ion|ions)?|candidate|hustings|nominations?|shortlist(ed)?|prospective parliamentary|PPC|stand(ing)? for (parliament|mp)|general election|westminster)\b/i;
const GREEN = /\bgreens?\b/i;
// Items older than this are skipped. Long enough to backfill on the first run.
const MAX_AGE_DAYS = 180;
// Other countries' Green parties turn up in news searches.
const OVERSEAS = /\b(new zealand|aotearoa|australia|canada|ireland|irish|scottish greens|scotland|holyrood|northern ireland|cyprus|germany|nsw|victoria)\b/i;

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Tracker')
    .addItem('Check feeds now', 'checkFeeds')
    .addItem('Check feeds every 6 hours', 'installTrigger')
    .addItem('Stop automatic checks', 'removeTriggers')
    .addSeparator()
    .addItem('Set hub check token', 'setHubToken')
    .addToUi();
}

function installTrigger() {
  removeTriggers();
  ScriptApp.newTrigger('checkFeeds').timeBased().everyHours(6).create();
  SpreadsheetApp.getActive().toast('Feeds will be checked every 6 hours.');
}

function removeTriggers() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'checkFeeds')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

function checkFeeds() {
  const ss = SpreadsheetApp.getActive();
  const inbox = ss.getSheetByName('Inbox');
  const seats = seatMatchers_(ss.getSheetByName('Seats'));
  const seen = new Set(inbox.getRange(2, 4, Math.max(inbox.getLastRow() - 1, 1), 1).getValues().flat().filter(String).map(normaliseLink_));
  const sources = ss.getSheetByName('Sources').getDataRange().getValues().slice(1)
    .filter(r => r[1] && String(r[3]).toLowerCase() === 'yes');

  const cutoff = Date.now() - MAX_AGE_DAYS * 864e5;
  const rows = [];
  const errors = [];

  for (const [name, url] of sources) {
    let items;
    try {
      items = parseFeed_(UrlFetchApp.fetch(url, { muteHttpExceptions: false, followRedirects: true }).getContentText());
    } catch (e) {
      errors.push(name + ': ' + e.message);
      continue;
    }
    for (const it of items) {
      const link = normaliseLink_(it.link);
      if (!link || seen.has(link)) continue;
      if (it.date && it.date.getTime() < cutoff) continue;
      const text = it.title + ' ' + it.summary;
      if (!KEYWORDS.test(text)) continue;
      // National news searches catch other parties; require a Green mention.
      if (!GREEN.test(text) && !/green/i.test(name)) continue;
      if (OVERSEAS.test(text)) continue;
      const seat = matchSeat_(text, seats);
      seen.add(link);
      rows.push([new Date(), name, it.title, it.link, seat ? seat.name : '', seat ? seat.code : '', 'New']);
    }
  }

  if (rows.length) {
    inbox.getRange(inbox.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
  }
  const msg = rows.length + ' new item(s) added to Inbox.' + (errors.length ? ' Feeds that failed: ' + errors.join('; ') : '');
  console.log(msg);
  try { ss.toast(msg, 'Tracker', 10); } catch (e) { /* no UI when run by trigger */ }
}

function seatMatchers_(sheet) {
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues()
    .filter(r => r[0])
    .map(([code, name]) => ({
      code, name,
      // Whole-name match, case-insensitive; "and" may be written "&".
      re: new RegExp('\\b' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ and /g, ' (and|&) ') + '\\b', 'i'),
    }))
    // Longest names first, so "Bristol Central" wins over "Bristol".
    .sort((a, b) => b.name.length - a.name.length);
}

function matchSeat_(text, seats) {
  for (const s of seats) if (s.re.test(text)) return s;
  return null;
}

function normaliseLink_(link) {
  return String(link || '').trim().replace(/[?#].*$/, '').replace(/\/$/, '');
}

function parseFeed_(xml) {
  const doc = XmlService.parse(xml);
  const root = doc.getRootElement();
  const atom = XmlService.getNamespace('http://www.w3.org/2005/Atom');
  const strip = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const out = [];
  if (root.getName() === 'rss') {
    for (const item of root.getChild('channel').getChildren('item')) {
      out.push({
        title: strip(item.getChildText('title')),
        link: item.getChildText('link'),
        summary: strip(item.getChildText('description')),
        date: item.getChildText('pubDate') ? new Date(item.getChildText('pubDate')) : null,
      });
    }
  } else if (root.getName() === 'feed') {
    for (const entry of root.getChildren('entry', atom)) {
      const linkEl = entry.getChildren('link', atom).find(l => !l.getAttribute('rel') || l.getAttribute('rel').getValue() === 'alternate');
      const updated = entry.getChildText('published', atom) || entry.getChildText('updated', atom);
      out.push({
        title: strip(entry.getChildText('title', atom)),
        link: linkEl ? linkEl.getAttribute('href').getValue() : '',
        summary: strip(entry.getChildText('summary', atom) || entry.getChildText('content', atom)),
        date: updated ? new Date(updated) : null,
      });
    }
  }
  return out;
}

/* ------------------------------------------------------------------
 * Members' candidate hub: receiver for the daily GitHub Actions check.
 *
 * Deploy this script as a web app (Deploy > New deployment > Web app,
 * Execute as: Me, Who has access: Anyone). The GitHub job posts the hub's
 * seat list here with a shared token; anything new or changed goes into
 * the Inbox for a person to approve. Seats and Candidates are never edited.
 * ------------------------------------------------------------------ */

const HUB_URL = 'https://members25.greenparty.org.uk/candidates/';

function setHubToken() {
  const ui = SpreadsheetApp.getUi();
  const r = ui.prompt('Hub check token', 'Paste the token Claude gave you (it is also stored in GitHub as INBOX_TOKEN).', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  PropertiesService.getScriptProperties().setProperty('INBOX_TOKEN', r.getResponseText().trim());
  ss_().toast('Token saved.');
}

function ss_() { return SpreadsheetApp.getActive() || SpreadsheetApp.openById('1bRSqtap60n12CmMHDF4ut0fgW32q42yzgRcUii9ekGg'); }

function doPost(e) {
  const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'bad JSON' }); }
  const token = PropertiesService.getScriptProperties().getProperty('INBOX_TOKEN');
  if (!token || body.token !== token) return out({ ok: false, error: 'bad token' });
  if (!Array.isArray(body.entries) || body.entries.length > 1000) return out({ ok: false, error: 'bad entries' });

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return out(Object.assign({ ok: true }, applyHubEntries_(body.entries)));
  } finally {
    lock.releaseLock();
  }
}

function applyHubEntries_(entries) {
  const ss = ss_();
  const seatsSheet = ss.getSheetByName('Seats');
  const seats = seatsSheet.getRange(2, 1, seatsSheet.getLastRow() - 1, 16).getValues();
  const norm = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/\s+/g, ' ').trim();
  const byName = new Map(seats.map(r => [norm(r[1]), r]));
  const tz = ss.getSpreadsheetTimeZone();
  const ymd = v => v instanceof Date ? Utilities.formatDate(v, tz, 'yyyy-MM-dd') : String(v || '');

  const inbox = ss.getSheetByName('Inbox');
  const existing = new Set(inbox.getRange(2, 3, Math.max(inbox.getLastRow() - 1, 1), 1).getValues().flat().map(String));
  const today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  const rows = [];
  let unmatched = 0;
  const listed = new Set();

  for (const e of entries) {
    const name = String(e.name || '').slice(0, 120);
    const row = byName.get(norm(name));
    if (!row) unmatched++;
    listed.add(norm(name));
    const status = row ? row[3] : '';
    const close = row ? ymd(row[7]) : '';
    const open = e.state === 'open';
    const changed = !row || status === 'No news yet' ||
      (open && status !== 'Nominations open') ||
      (!open && (status === 'No news yet' || status === 'Nominations open')) ||
      close !== e.date;
    if (!changed) continue;
    const headline = 'Hub: ' + (row ? row[1] : name) + ': ' +
      (open ? 'applications close ' : 'nominations closed ') + e.date + (e.time ? ' ' + e.time : '') + ', ' +
      (e.campaigning ? 'campaigning allowed' : 'no campaigning');
    if (existing.has(headline)) continue;
    existing.add(headline);
    rows.push([today, "Members' candidate hub", headline, HUB_URL, row ? row[1] : name, row ? row[0] : '', 'New']);
  }

  // Seats sourced from the hub that have dropped off it: the selection may have moved on.
  for (const r of seats) {
    if (r[13] === HUB_URL && (r[3] === 'Nominations open' || r[3] === 'Nominations closed') && !listed.has(norm(r[1]))) {
      const headline = 'Hub: ' + r[1] + ': no longer listed on the hub';
      if (existing.has(headline)) continue;
      existing.add(headline);
      rows.push([today, "Members' candidate hub", headline, HUB_URL, r[1], r[0], 'New']);
    }
  }

  if (rows.length) inbox.getRange(inbox.getLastRow() + 1, 1, rows.length, 7).setValues(rows);
  return { added: rows.length, unmatched: unmatched };
}
