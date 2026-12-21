// Green selections tracker: renders site/data/data.json.
// Three views on one page: home (#/), a seat (#/seat/peckham) and a suggestion form (#/suggest/peckham).
const CONFIG = {
  // Google Form the suggestion form posts to (answers land in Joe's Google account).
  formAction: "https://docs.google.com/forms/d/e/1FAIpQLSdn7-lSdZ2cYkL5gXbe51pSIrzwHip1F1RpgJAZ106i8pGReQ/formResponse",
  formFields: { seat: "entry.454403350", details: "entry.1912394778", links: "entry.1991194296" },
  upcomingDays: 30,
  pageSize: 15,
  changesShown: 8,
};

const DATE_LABELS = {
  nomOpen: "Nominations open",
  nomClose: "Nominations close",
  hustings: "Hustings",
  ballotOpen: "Ballot opens",
  ballotClose: "Ballot closes",
  result: "Result announced",
};
// The same dates, as they read after a seat's name ("Peckham nominations close").
const DATE_VERBS = {
  nomOpen: ["nominations open", "Nominations open in"],
  nomClose: ["nominations close", "Nominations close in"],
  hustings: ["hustings", "Hustings in"],
  ballotOpen: ["ballot opens", "Ballots open in"],
  ballotClose: ["ballot closes", "Ballots close in"],
  result: ["result due", "Results due in"],
};
const HUB = "members25.greenparty.org.uk";

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = new Date().toISOString().slice(0, 10);
const asDate = (d) => new Date(d + "T12:00:00");
const fmtLong = (d) => d ? asDate(d).toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(d.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" }) }) : "";
const fmtShort = (d) => asDate(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" }) });
const fmtDay = (d) => asDate(d).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
const safeUrl = (u) => /^https?:\/\//.test(u || "") ? u : "";
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const listWords = (a) => a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1];
const slugOf = (name) => name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

let DATA, HEX, bySeat, bySlug, candBySeat;
const state = { status: "", showAll: false, shown: CONFIG.pageSize, changesShown: CONFIG.changesShown, sel: null, mapSize: "equal" };

async function load() {
  const [data, hex] = await Promise.all([
    fetch("data/data.json", { cache: "no-cache" }).then((r) => r.json()),
    fetch("data/hexes.json").then((r) => r.json()),
  ]);
  DATA = data; HEX = hex.hexes;
  DATA.changes ||= [];
  applyDeadlines();
  bySeat = new Map(DATA.seats.map((s) => [s.code, s]));
  bySlug = new Map(DATA.seats.map((s) => [slugOf(s.name), s]));
  candBySeat = new Map();
  for (const c of DATA.candidates) {
    if (!candBySeat.has(c.code)) candBySeat.set(c.code, []);
    candBySeat.get(c.code).push(c);
  }
  const dl = $("#seat-names");
  for (const s of [...DATA.seats].sort((a, b) => a.name.localeCompare(b.name))) dl.append(new Option(s.name));
  state.sel = defaultSeat()?.code || null;
  renderHome();
  route();
}

// ---------- Deadlines (UK time) ----------
// Close a selection on the site the moment its deadline passes, rather than waiting for
// the next data update. No time given = end of that day.
function londonTime(dateStr, timeStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = (timeStr || "23:59").split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm, timeStr ? 0 : 59);
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(guess)).map((p) => [p.type, p.value]));
  const asLondon = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return new Date(guess - (asLondon - guess));
}
let deadlineTimer;
function applyDeadlines() {
  const now = Date.now();
  let next = Infinity;
  for (const s of DATA.seats) {
    if (s.status === "Timetable announced" && s.dates.nomOpen) {
      const o = londonTime(s.dates.nomOpen, s.nomOpenTime || "00:00").getTime();
      if (o <= now) s.status = "Nominations open"; else next = Math.min(next, o);
    }
    if (s.status !== "Nominations open" || !s.dates.nomClose) continue;
    const t = londonTime(s.dates.nomClose, s.nomCloseTime).getTime();
    if (t <= now) s.status = "Nominations closed";
    else next = Math.min(next, t);
  }
  clearTimeout(deadlineTimer);
  if (next - now < 864e5) deadlineTimer = setTimeout(() => { applyDeadlines(); renderHome(); route(); }, next - now + 1000);
}
function closesIn(s) {
  if (s.status !== "Nominations open" || !s.dates.nomClose) return "";
  const ms = londonTime(s.dates.nomClose, s.nomCloseTime).getTime() - Date.now();
  if (ms <= 0 || ms > 2 * 864e5) return "";
  const mins = Math.round(ms / 6e4), hrs = Math.round(ms / 36e5);
  return ` <span class="countdown">in ${mins < 60 ? plural(mins, "minute") : plural(hrs, "hour")}</span>`;
}
const fmtTime = (t) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""}${h < 12 ? "am" : "pm"}`;
};

// ---------- Helpers ----------
const hasNews = (s) => s.status !== "No news yet" || candBySeat.has(s.code);
const stage = (st) => `<span class="stage" data-s="${esc(st)}"><span class="sw"></span>${esc(st === "No news yet" ? "No news" : st)}</span>`;
const seatLink = (s, cls = "seatname") => `<a class="${cls}" href="#/seat/${slugOf(s.name)}">${esc(s.name)}</a>`;
const greenVote = (s) => s.green2024 == null ? "" : `${s.green2024.toFixed(1)}%`;
const seatSub = (s) => `${esc(s.region)}. ${s.green2024 == null ? "No Green result here in 2024." : `Greens won ${greenVote(s)} here in 2024.`}`;
const sourceLink = (u) => !safeUrl(u) ? "" : u.includes(HUB) ? `<a href="${esc(u)}" target="_blank" rel="noopener">Party candidate hub</a> (members)` : `<a href="${esc(u)}" target="_blank" rel="noopener">Source</a>`;

function nextDate(seat) {
  const upcoming = Object.entries(seat.dates).filter(([, d]) => d && d >= today).sort((a, b) => a[1].localeCompare(b[1]));
  return upcoming[0] ? { key: upcoming[0][0], date: upcoming[0][1] } : null;
}
function upcomingEvents() {
  const until = new Date(Date.now() + CONFIG.upcomingDays * 864e5).toISOString().slice(0, 10);
  const ev = [];
  for (const s of DATA.seats) for (const [k, d] of Object.entries(s.dates)) if (d && d >= today && d <= until) ev.push({ seat: s, key: k, date: d });
  return ev.sort((a, b) => a.date.localeCompare(b.date) || a.seat.name.localeCompare(b.seat.name));
}
// The seat shown in the panel before anyone picks one: the next deadline, else the latest change.
function defaultSeat() {
  const ev = upcomingEvents().find((e) => e.key === "nomClose") || upcomingEvents()[0];
  if (ev) return ev.seat;
  const ch = DATA.changes[0];
  return ch ? bySeat.get(ch.code) : null;
}
function statusCounts() {
  const counts = new Map(DATA.seatStatuses.map((s) => [s, 0]));
  for (const s of DATA.seats) counts.set(s.status, (counts.get(s.status) || 0) + 1);
  return [...counts].filter(([, n]) => n > 0);
}
// Candidates, one per line. Each name opens the seat page and shows a card of past contests on hover or focus.
// With `fold`, only the first three show, with a button for the rest.
function candidateNames(s, { fold = false } = {}) {
  const c = candBySeat.get(s.code) || [];
  const chosen = s.selected && c.find((x) => x.name === s.selected);
  const list = s.selected ? [chosen || { name: s.selected }] : c;
  if (!list.length) return `<span class="none">None yet</span>`;
  const shown = fold && list.length > 3 ? 3 : list.length;
  const item = (x, i) => `<li${i >= shown ? " hidden" : ""}><a class="cand-name${s.selected ? " won" : ""}" href="#/seat/${slugOf(s.name)}" data-cand="${esc(x.name)}">${esc(x.name)}</a></li>`;
  const more = list.length - shown;
  return `<ul class="cand-list">${list.map(item).join("")}${more ? `<li><button type="button" class="more-cands" aria-expanded="false">… ${more} more</button></li>` : ""}</ul>`;
}

// ---------- Past contests (Democracy Club) ----------
const PARTY_COLOURS = [["reform", "#12B6CF"], ["liberal democrat", "#FAA61A"], ["labour", "#E4003B"], ["conservative", "#0087DC"],
  ["green", "#02A95B"], ["plaid", "#005B54"], ["scottish national", "#FDF38E"]];
const partyColour = (p) => (PARTY_COLOURS.find(([k]) => p.toLowerCase().includes(k)) || [, "#5C6678"])[1];
const partyShort = (p) => p.replace(/ and Unionist Party| Party$|Party of Britain$/g, "").replace("Liberal Democrats", "Lib Dem").replace(/^Labour and Co-operative$/, "Labour Co-op").replace(" - The Party of Wales", "").trim();
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th");
const fmtNum = (n) => n.toLocaleString("en-GB");
const shareBar = (v, cls = "") => `<span class="bar-track${cls}"><span class="bar-fill" style="width:${Math.min(v, 100)}%"></span></span>`;
const pill = (t) => `<span class="pill">${esc(t)}</span>`;
function contestPills(x) {
  if (x.date > today) return pill("Standing");
  if (x.votes == null) return "";
  return (x.elected ? pill("Elected") : x.place ? pill(ordinal(x.place)) : "") + (x.seats > 1 ? " " + pill(`${x.seats} seats`) : "");
}
function recordSummary(r) {
  const past = r.contests.filter((x) => x.date <= today);
  const won = past.filter((x) => x.elected).length;
  if (!past.length) return "No past contests on record";
  return `Stood ${past.length === 1 ? "once" : past.length === 2 ? "twice" : past.length + " times"} · Elected ${won === 0 ? "never" : won === 1 ? "once" : won === 2 ? "twice" : won + " times"}`;
}
const candByName = (name) => DATA.candidates.find((x) => x.name === name);
function recordCard(name) {
  const c = candByName(name);
  const r = c && c.record;
  if (!r) return `<div class="card-title">${esc(name)}</div><div class="card-meta">No Democracy Club record found</div>`;
  const rows = r.contests.slice(0, 6).map((x) => `<li>
      <span><strong>${esc(x.election)}</strong><br><span class="muted">${esc(x.area)} · ${fmtShort(x.date)}</span></span>
      <span class="pills">${contestPills(x)}</span>
      ${x.votes != null ? `<span class="card-bar">${shareBar(x.share || 0)}<strong>${x.share != null ? x.share + "%" : ""}</strong><span class="muted">${fmtNum(x.votes)} votes</span></span>` : ""}
    </li>`).join("");
  const extra = r.contests.length > 6 ? `<div class="muted">And ${r.contests.length - 6} more on the seat page</div>` : "";
  return `<div class="card-title">${esc(name)}</div><div class="card-meta">${recordSummary(r)}</div><ul>${rows}</ul>${extra}<div class="muted card-foot">From Democracy Club</div>`;
}
function recordTable(r) {
  if (!r || !r.contests.length) return "";
  const rows = r.contests.map((x) => `<tr${x.elected ? ` class="won"` : ""}>
      <td><strong>${esc(x.election)}</strong><br><span class="muted">${esc(x.area)} · ${fmtShort(x.date)}</span></td>
      <td class="num">${x.votes != null ? fmtNum(x.votes) : ""}</td>
      <td class="share">${x.share != null ? shareBar(x.share) + `<strong>${x.share}%</strong>` : ""}</td>
      <td class="pills">${contestPills(x)}</td></tr>`).join("");
  return `<details class="record"${r.contests.length <= 4 ? " open" : ""}><summary>${recordSummary(r)}</summary>
    <table class="results"><thead><tr><th scope="col">Election</th><th scope="col" class="num">Votes</th><th scope="col">Share</th><th scope="col"><span class="visually-hidden">Result</span></th></tr></thead><tbody>${rows}</tbody></table>
    <p class="small"><a href="${esc(r.url)}" target="_blank" rel="noopener">Democracy Club record</a></p></details>`;
}
// Green vote in 2024, on a tint that darkens in steps. The number is always written.
function voteChip(s) {
  if (s.green2024 == null) return `<span class="none">None</span>`;
  const v = s.green2024, step = v < 5 ? 1 : v < 10 ? 2 : v < 20 ? 3 : v < 40 ? 4 : 5;
  return `<span class="vote" data-step="${step}">${v.toFixed(1)}%</span>`;
}

// ---------- Home ----------
function renderHome() {
  const started = DATA.seats.filter(hasNews).length;
  $("#headline").textContent = `${started} of ${DATA.seats.length} constituencies have started choosing a Green candidate`;
  $("#updated").textContent = `Updated ${new Date(DATA.updated).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`;
  $("#total-seats").textContent = DATA.seats.length;
  renderMap(); renderKey(); renderPanel(); renderDeadlines(); renderTable(); renderChanges();
}

function renderKey() {
  $("#key").innerHTML = statusCounts().map(([s, n]) =>
    `<li><button type="button" data-filter="${esc(s)}" aria-pressed="${state.status === s}"><span class="stage" data-s="${esc(s)}"><span class="sw"></span>${esc(s === "No news yet" ? "No news" : s)} ${n}</span></button></li>`).join("");
}
$("#key").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-filter]"); if (!b) return;
  state.status = state.status === b.dataset.filter ? "" : b.dataset.filter;
  state.shown = CONFIG.pageSize;
  renderKey(); renderTable(); highlightMap();
});

function renderPanel() {
  const s = bySeat.get(state.sel);
  if (!s) { $("#panel").innerHTML = `<p class="empty">Select a seat on the map, or search by postcode.</p>`; return; }
  const nd = s.status === "Nominations open" && s.dates.nomClose;
  const camp = { allowed: "Allowed", "not allowed": "Not allowed" }[s.campaigning];
  const changed = DATA.changes.find((c) => c.code === s.code);
  $("#panel").innerHTML = `<h2>${esc(s.name)}</h2>
    <p class="sub">${seatSub(s)}</p>
    <dl class="facts">
      <dt>Stage</dt><dd class="strong">${esc(s.status === "No news yet" ? "No news yet" : s.status)}</dd>
      ${nd ? `<dt>Nominations close</dt><dd class="strong">${fmtLong(s.dates.nomClose)}${s.nomCloseTime ? ", " + fmtTime(s.nomCloseTime) : ""}</dd>` : ""}
      ${!nd && nextDate(s) ? `<dt>${DATE_LABELS[nextDate(s).key]}</dt><dd class="strong">${fmtLong(nextDate(s).date)}</dd>` : ""}
      <dt>Candidates</dt><dd>${candidateNames(s)}</dd>
      ${camp && s.status !== "Selected" ? `<dt>Campaigning</dt><dd>${camp}</dd>` : ""}
    </dl>
    <div class="actions">
      <a class="btn big" href="#/seat/${slugOf(s.name)}">Open seat page</a>
      <a class="btn line big" href="#/suggest/${slugOf(s.name)}">Suggest an edit</a>
    </div>
    ${changed ? `<p class="small" style="margin:16px 0 0">Last updated ${fmtLong(changed.date)}</p>` : ""}`;
}
function selectSeat(code, { scroll = false } = {}) {
  state.sel = code;
  renderPanel();
  document.querySelectorAll("#map .cell.sel").forEach((g) => g.classList.remove("sel"));
  document.querySelector(`#map .cell[data-code="${code}"]`)?.classList.add("sel");
  if (scroll && matchMedia("(max-width: 900px)").matches) $("#panel").scrollIntoView({ behavior: "smooth", block: "start" });
}

function renderDeadlines() {
  // Group the same date and kind across seats ("Nominations open in A, B and C").
  const groups = [];
  for (const e of upcomingEvents()) {
    const g = groups.find((x) => x.date === e.date && x.key === e.key);
    g ? g.seats.push(e.seat) : groups.push({ date: e.date, key: e.key, seats: [e.seat] });
  }
  $("#deadlines").innerHTML = groups.slice(0, 5).map((g) => {
    const [verb, lead] = DATE_VERBS[g.key];
    const what = g.seats.length === 1
      ? `${seatLink(g.seats[0])} ${verb}${g.key === "nomClose" ? closesIn(g.seats[0]) : ""}`
      : `${lead} ${listWords(g.seats.map((s) => seatLink(s)))}`;
    return `<li><span class="when">${g.date === today ? `<span class="today">Today</span>` : fmtShort(g.date)}</span><span>${what}</span></li>`;
  }).join("") || `<li><span></span><span class="empty">No dates announced for the next ${CONFIG.upcomingDays} days.</span></li>`;
  const quiet = DATA.seats.filter((s) => s.status === "Nominations closed" && !candBySeat.has(s.code) && !s.selected).length;
  $("#quiet").innerHTML = quiet ? `${plural(quiet, "seat")} closed nominations with no candidates listed. <a href="#/suggest">Suggest an edit</a>` : "";
}

function filtered() {
  return DATA.seats.filter((s) => {
    if (state.status) return s.status === state.status;
    return state.showAll || hasNews(s);
  }).sort((a, b) => {
    const na = nextDate(a)?.date || "9999", nb = nextDate(b)?.date || "9999";
    return (hasNews(b) - hasNews(a)) || na.localeCompare(nb) || a.name.localeCompare(b.name);
  });
}
function renderTable() {
  const rows = filtered();
  $("#h-seats").textContent = state.status ? (state.status === "No news yet" ? "Seats with no news" : `Seats at ${state.status.toLowerCase()}`) : state.showAll ? "All seats" : "Seats with news";
  const note = $("#filter-note");
  note.hidden = !state.status;
  note.innerHTML = state.status ? `${plural(rows.length, "seat")}. <button type="button" class="linkish" id="clear-filter">Show seats with news</button>` : "";
  $("#rows").innerHTML = rows.slice(0, state.shown).map((s) => {
    const nd = nextDate(s);
    const when = nd ? `${nd.key === "nomClose" && nd.date === today ? "<strong>Closes today</strong>" : `${DATE_LABELS[nd.key]} ${fmtShort(nd.date)}`}` : "";
    return `<tr>
      <th scope="row">${seatLink(s, "")}</th>
      <td class="stage-cell">${stage(s.status)}</td>
      <td data-label="Next date">${when || `<span class="none">None announced</span>`}</td>
      <td data-label="Candidates">${candidateNames(s, { fold: true })}</td>
      <td data-label="Green vote 2024" class="num">${voteChip(s)}</td></tr>`;
  }).join("") || `<tr><td colspan="5" class="empty">No seats at this stage.</td></tr>`;
  const left = rows.length - state.shown;
  $("#more").innerHTML = left > 0 ? `<button type="button" class="btn line" id="show-more">Show ${Math.min(CONFIG.pageSize, left)} more</button>` : "";
}
$("#show-all").addEventListener("change", (e) => { state.showAll = e.target.checked; state.status = ""; state.shown = CONFIG.pageSize; renderKey(); renderTable(); highlightMap(); });
document.addEventListener("click", (e) => {
  if (e.target.id === "show-more") { state.shown += CONFIG.pageSize; renderTable(); }
  const more = e.target.closest(".more-cands");
  if (more) {
    const list = more.closest(".cand-list");
    list.querySelectorAll("li[hidden]").forEach((li) => (li.hidden = false));
    more.parentElement.remove();
    list.querySelector("li:nth-child(4) a")?.focus();
  }
  if (e.target.id === "clear-filter") { state.status = ""; renderKey(); renderTable(); highlightMap(); }
  if (e.target.id === "more-changes-btn") { state.changesShown += 12; renderChanges(); }
});

function changeRow(c, { seat = true } = {}) {
  const s = bySeat.get(c.code);
  return `<li><span class="when">${fmtShort(c.date)}</span><span>${seat ? seatLink(s) + " " : ""}${esc(seat ? c.text.charAt(0).toLowerCase() + c.text.slice(1) : c.text)}${c.source ? " " + sourceLink(c.source) : ""}</span></li>`;
}
function renderChanges() {
  const list = DATA.changes.slice(0, state.changesShown);
  $("#change-list").innerHTML = list.map((c) => changeRow(c)).join("") || `<li><span></span><span class="empty">No changes recorded yet.</span></li>`;
  $("#more-changes").innerHTML = DATA.changes.length > state.changesShown ? `<button type="button" class="btn line" id="more-changes-btn">Show more changes</button>` : "";
}

// ---------- Map ----------
// Hex map: "odd-r" layout, pointy-top hexagons; r grows northward.
// When sized by vote, hex area is proportional to the 2024 Green vote share; a floor keeps tiny shares visible.
const VOTE_CAP = 60, MIN_SCALE = 0.2;
const voteScale = (share) => Math.max(MIN_SCALE, Math.sqrt(Math.min(share ?? 0, VOTE_CAP) / VOTE_CAP));
const hexPath = (cx, cy, r) => {
  let d = "";
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 180 * (60 * i - 30);
    d += (i ? "L" : "M") + (cx + r * Math.cos(a)).toFixed(2) + " " + (cy + r * Math.sin(a)).toFixed(2);
  }
  return d + "Z";
};
const VIEW = { cur: null, dragged: false, full: null, apply: null };
const CENTRES = new Map();

function renderMap() {
  const size = 10, w = Math.sqrt(3) * size, h = 2 * size;
  const pts = [];
  for (const [code, hx] of Object.entries(HEX)) {
    const odd = ((hx.r % 2) + 2) % 2;
    pts.push({ code, x: hx.q * w + (odd ? w / 2 : 0), y: -hx.r * h * 0.75 });
  }
  const minX = Math.min(...pts.map((p) => p.x)) - w, maxX = Math.max(...pts.map((p) => p.x)) + w;
  const minY = Math.min(...pts.map((p) => p.y)) - h, maxY = Math.max(...pts.map((p) => p.y)) + h;
  const byVote = state.mapSize === "vote";
  for (const p of pts) CENTRES.set(p.code, p);
  const cells = pts.map((p) => {
    const s = bySeat.get(p.code);
    if (!s) return "";
    const r = byVote ? size * voteScale(s.green2024) : size - 0.4;
    return `<g class="cell${s.code === state.sel ? " sel" : ""}" data-code="${p.code}" data-s="${esc(s.status)}" tabindex="0" role="button" aria-label="${esc(s.name)}: ${esc(s.status)}">
      ${byVote ? `<path class="ghost" d="${hexPath(p.x, p.y, size - 0.6)}"></path>` : ""}<path class="fill" d="${hexPath(p.x, p.y, r)}"></path></g>`;
  }).join("");
  const full = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  if (!VIEW.cur) VIEW.cur = { ...full };
  $("#map").innerHTML = `<div class="zoom-ctl" role="group" aria-label="Map zoom">
      <button type="button" data-zoom="in" aria-label="Zoom in">+</button>
      <button type="button" data-zoom="out" aria-label="Zoom out">&minus;</button>
      <button type="button" data-zoom="reset" aria-label="Show the whole map">All</button>
    </div><svg viewBox="${VIEW.cur.x} ${VIEW.cur.y} ${VIEW.cur.w} ${VIEW.cur.h}" role="group" aria-label="Hex map of England and Wales constituencies coloured by selection stage${byVote ? ", each hexagon sized by the Green vote share in 2024" : ""}. The seat list below has the same information.">${cells}</svg>`;
  const svg = $("#map svg");
  setupZoom(svg, full);
  svg.addEventListener("click", (e) => {
    if (VIEW.dragged) { VIEW.dragged = false; return; } // a pan or pinch, not a click
    const g = e.target.closest(".cell"); if (g) selectSeat(g.dataset.code, { scroll: true });
  });
  svg.addEventListener("keydown", (e) => {
    const g = e.target.closest(".cell");
    if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); selectSeat(g.dataset.code, { scroll: true }); }
  });
  svg.addEventListener("mouseover", (e) => {
    const g = e.target.closest(".cell"); if (!g) return;
    const s = bySeat.get(g.dataset.code);
    const c = candBySeat.get(s.code) || [];
    g.dataset.tip = `<strong>${esc(s.name)}</strong>${esc(s.status)}${s.selected ? ": " + esc(s.selected) : c.length ? `, ${plural(c.length, "candidate")}` : ""}`;
  });
  highlightMap();
}
$("#size-vote").addEventListener("change", (e) => { state.mapSize = e.target.checked ? "vote" : "equal"; renderMap(); });
function highlightMap() {
  document.querySelectorAll("#map .cell").forEach((p) => p.classList.toggle("dim", !!state.status && bySeat.get(p.dataset.code).status !== state.status));
}
// Zoom the map to fit some seats (null = the whole map).
function fitMap(codes) {
  if (!VIEW.apply) return;
  const f = VIEW.full;
  if (!codes) { VIEW.cur = { ...f }; return VIEW.apply(); }
  const ps = codes.map((c) => CENTRES.get(c)).filter(Boolean); if (!ps.length) return;
  const pad = 40;
  const x0 = Math.min(...ps.map((p) => p.x)) - pad, x1 = Math.max(...ps.map((p) => p.x)) + pad;
  const y0 = Math.min(...ps.map((p) => p.y)) - pad, y1 = Math.max(...ps.map((p) => p.y)) + pad;
  const w = Math.max(x1 - x0, (y1 - y0) * f.w / f.h, f.w / 4); // keep some surroundings for context
  VIEW.cur = { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - (w * f.h / f.w) / 2, w };
  VIEW.apply();
}
// Zoom and pan: + / − buttons, double-click, pinch (touch or trackpad), Ctrl + scroll, drag to move.
function setupZoom(svg, full) {
  const MAX = 8;
  const zoomed = () => VIEW.cur.w < full.w - 0.01;
  const apply = () => {
    const c = VIEW.cur;
    c.w = Math.min(full.w, Math.max(full.w / MAX, c.w)); c.h = c.w * full.h / full.w;
    c.x = Math.min(full.x + full.w - c.w, Math.max(full.x, c.x));
    c.y = Math.min(full.y + full.h - c.h, Math.max(full.y, c.y));
    svg.setAttribute("viewBox", `${c.x} ${c.y} ${c.w} ${c.h}`);
    svg.classList.toggle("zoomed", zoomed());
    $("#map [data-zoom=reset]").hidden = !zoomed();
    $("#map [data-zoom=out]").disabled = !zoomed();
    $("#map [data-zoom=in]").disabled = c.w <= full.w / MAX + 0.01;
  };
  const toSvg = (cx, cy) => {
    const p = svg.createSVGPoint(); p.x = cx; p.y = cy;
    return p.matrixTransform(svg.getScreenCTM().inverse());
  };
  const zoomAt = (k, pt) => {
    const c = VIEW.cur;
    pt = pt || { x: c.x + c.w / 2, y: c.y + c.h / 2 };
    c.x = pt.x - (pt.x - c.x) / k; c.y = pt.y - (pt.y - c.y) / k; c.w /= k;
    apply();
  };
  VIEW.full = full; VIEW.apply = apply;
  apply();
  $("#map .zoom-ctl").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.zoom === "in") zoomAt(1.6);
    if (b.dataset.zoom === "out") zoomAt(1 / 1.6);
    if (b.dataset.zoom === "reset") { VIEW.cur = { ...full }; apply(); }
  });
  svg.addEventListener("dblclick", (e) => { e.preventDefault(); zoomAt(2, toSvg(e.clientX, e.clientY)); });
  svg.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return; // plain scrolling still scrolls the page
    e.preventDefault();
    zoomAt(Math.exp(-e.deltaY * 0.01), toSvg(e.clientX, e.clientY));
  }, { passive: false });
  const pts = new Map();
  let last = null;
  const snapshot = () => {
    const a = [...pts.values()];
    if (a.length === 1) return { x: a[0].x, y: a[0].y, d: 0 };
    return { x: (a[0].x + a[1].x) / 2, y: (a[0].y + a[1].y) / 2, d: Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) };
  };
  svg.addEventListener("pointerdown", (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    last = snapshot(); VIEW.dragged = false;
  });
  svg.addEventListener("pointermove", (e) => {
    const p = pts.get(e.pointerId); if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (Math.hypot(p.x - p.x0, p.y - p.y0) > 5) VIEW.dragged = true;
    if (!VIEW.dragged) return;
    if (pts.size === 1 && !zoomed()) return; // nothing to pan at full size
    svg.setPointerCapture?.(e.pointerId);
    const now = snapshot();
    const scale = svg.getScreenCTM().a;
    if (pts.size >= 2 && last.d && now.d) zoomAt(now.d / last.d, toSvg(now.x, now.y));
    VIEW.cur.x -= (now.x - last.x) / scale; VIEW.cur.y -= (now.y - last.y) / scale;
    apply();
    last = now;
  });
  const up = (e) => { pts.delete(e.pointerId); last = pts.size ? snapshot() : null; };
  svg.addEventListener("pointerup", up);
  svg.addEventListener("pointercancel", up);
}

// ---------- Search: postcode or constituency name ----------
const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}$/i;
$("#find").addEventListener("submit", async (e) => {
  e.preventDefault();
  const q = $("#find-q").value.trim(), msg = $("#find-msg");
  msg.textContent = "";
  if (!q) return;
  let seat = null;
  if (POSTCODE.test(q)) {
    msg.textContent = "Looking up…";
    try {
      const r = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(q.replace(/\s+/g, ""))}`);
      const j = await r.json();
      seat = bySeat.get(j.result?.codes?.parliamentary_constituency_2024) || null;
      msg.textContent = seat ? "" : j.result ? "That postcode isn't in England or Wales." : "We couldn't find that postcode.";
    } catch { msg.textContent = "Postcode lookup isn't working. Try the constituency name."; }
  } else {
    const ql = q.toLowerCase();
    seat = DATA.seats.find((s) => s.name.toLowerCase() === ql) || DATA.seats.find((s) => s.name.toLowerCase().startsWith(ql)) || DATA.seats.find((s) => s.name.toLowerCase().includes(ql));
    if (!seat) msg.textContent = "No constituency matches that.";
  }
  if (!seat) return;
  $("#find-q").value = "";
  if (location.hash.startsWith("#/seat/") || location.hash.startsWith("#/suggest")) location.hash = `#/seat/${slugOf(seat.name)}`;
  else { selectSeat(seat.code); fitMap([seat.code]); $(".home-grid").scrollIntoView({ behavior: "smooth", block: "start" }); }
});

// ---------- Seat page ----------
function candidateItem(x) {
  const initials = x.name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const pic = x.photo
    ? `<img class="avatar" src="${esc(x.photo)}" alt="" width="64" height="64" loading="lazy">`
    : `<span class="avatar initials" aria-hidden="true">${esc(initials)}</span>`;
  const links = [
    safeUrl(x.social) ? `<a href="${esc(x.social)}" target="_blank" rel="noopener">${esc(socialLabel(x.social))}</a>` : "",
    safeUrl(x.source) && x.source !== x.social ? `<a href="${esc(x.source)}" target="_blank" rel="noopener">Announcement</a>` : "",
    x.greensOrganise ? (safeUrl(x.greensOrganiseSource) ? `<a href="${esc(x.greensOrganiseSource)}" target="_blank" rel="noopener">Endorsed by Greens Organise</a>` : "Endorsed by Greens Organise") : "",
  ].filter(Boolean).join(" · ");
  return `<li class="cand">${pic}<div>
    <strong>${esc(x.name)}</strong> <span class="small">${esc(x.status)}${x.announced ? `, announced ${fmtLong(x.announced)}` : ""}</span>
    ${links ? `<div class="cand-links">${links}</div>` : ""}
    ${x.notes ? `<div class="small">${esc(x.notes)}</div>` : ""}
    ${recordTable(x.record)}
  </div></li>`;
}
function socialLabel(u) {
  try {
    const url = new URL(u);
    const host = url.hostname.replace(/^www\./, "");
    return { "instagram.com": "Instagram", "x.com": "X", "twitter.com": "X", "bsky.app": "Bluesky", "facebook.com": "Facebook",
      "tiktok.com": "TikTok", "threads.net": "Threads", "linkedin.com": "LinkedIn" }[host] || host;
  } catch { return "Profile"; }
}

function steps(s) {
  const order = ["Timetable announced", "Nominations open", "Nominations closed", "Hustings", "Ballot open", "Selected"];
  if (!order.includes(s.status)) return "";
  const list = order.filter((st) => st !== "Hustings" || s.status === "Hustings" || s.dates.hustings);
  const at = list.indexOf(s.status);
  const d = s.dates;
  const range = (a, b) => a && b ? `${fmtShort(a)} to ${fmtShort(b)}` : a ? `From ${fmtShort(a)}` : b ? `Until ${fmtShort(b)}` : "";
  const dateFor = {
    "Timetable announced": "",
    "Nominations open": range(d.nomOpen, d.nomClose),
    "Nominations closed": d.nomClose ? fmtShort(d.nomClose) : "",
    "Hustings": d.hustings ? fmtShort(d.hustings) : "",
    "Ballot open": range(d.ballotOpen, d.ballotClose),
    "Selected": d.result ? fmtShort(d.result) : "",
  };
  const names = { "Ballot open": "Ballot" };
  return `<ol class="steps" aria-label="Selection stages" style="--n:${list.length}" data-s="${esc(s.status)}">${list.map((st, i) =>
    `<li class="${i < at ? "done" : i === at ? "now" : "todo"}"${i === at ? ` aria-current="step"` : ""}><div class="bar"></div><div class="label">${esc(names[st] || st)}</div>${dateFor[st] ? `<div class="date">${dateFor[st]}</div>` : ""}</li>`).join("")}</ol>`;
}

function renderSeat(s) {
  const c = candBySeat.get(s.code) || [];
  const slug = slugOf(s.name);
  const camp = { allowed: "Allowed", "not allowed": "Not allowed" }[s.campaigning] || "Not known";
  const openClose = s.status === "Nominations open" && s.dates.nomClose;
  const history = DATA.changes.filter((x) => x.code === s.code);
  document.title = `${s.name}: Green selections tracker`;
  $("#view-seat").innerHTML = `
    <section class="seat-hero">
      <div class="wrap">
        <a class="back" href="#/">All seats</a>
        <div class="row">
          <div><h1>${esc(s.name)}</h1><p>${seatSub(s)}</p></div>
          <div class="actions">
            <a class="btn bright" href="#/suggest/${slug}">Suggest an edit</a>
            <button type="button" class="btn line-light" id="copy-link">Copy link</button>
          </div>
        </div>
      </div>
      <svg class="wave" viewBox="0 0 1440 24" preserveAspectRatio="none" aria-hidden="true"><path d="M0,0H1440V4C1200,4 1000,10 760,16S300,24 0,22Z"/></svg>
    </section>
    <main class="wrap seat-body">
      ${openClose ? `<p class="urgent">Nominations close on ${fmtDay(s.dates.nomClose)}${s.nomCloseTime ? " at " + fmtTime(s.nomCloseTime) : ""}.</p>` : ""}
      ${steps(s) || `<p class="status-line">${esc(s.status === "No news yet" ? "No selection news yet." : s.status + ".")}</p>`}
      <div class="seat-grid">
        <section>
          <h2>Candidates</h2>
          ${s.selected ? `<p class="chosen">Selected: <strong>${esc(s.selected)}</strong></p>` : ""}
          ${c.length ? `<ul class="cands">${c.map(candidateItem).join("")}</ul>` : `<p class="empty">No candidates listed yet.</p>`}
          <p style="margin:16px 0 0;font-size:15px"><a href="#/suggest/${slug}">Suggest a candidate</a></p>
        </section>
        <aside class="rules">
          <h2>Selection rules</h2>
          ${s.method ? `<p>${esc(s.method)}</p>` : ""}
          <dl>
            ${s.status !== "Selected" ? `<dt>Campaigning</dt><dd><strong>${camp}</strong></dd>` : ""}
            ${s.source ? `<dt>Source</dt><dd>${sourceLink(s.source)}</dd>` : ""}
            ${s.lastChecked ? `<dt>Checked</dt><dd>${fmtLong(s.lastChecked)}</dd>` : ""}
            ${s.notes ? `<dt>Notes</dt><dd>${esc(s.notes)}</dd>` : ""}
          </dl>
        </aside>
      </div>
      <section class="results-2024" id="results-2024" hidden></section>
      <section class="history">
        <h2>History</h2>
        ${history.length ? `<ol class="rows changes">${history.map((x) => changeRow(x, { seat: false })).join("")}</ol>` : `<p class="empty">No changes recorded yet.</p>`}
      </section>
    </main>`;
  renderResults2024(s);
  $("#copy-link").addEventListener("click", (e) => {
    const url = location.origin + location.pathname + "#/seat/" + slug;
    navigator.clipboard?.writeText(url).then(() => { e.target.textContent = "Link copied"; setTimeout(() => (e.target.textContent = "Copy link"), 2000); },
      () => prompt("Copy this link:", url));
  });
}

// The 2024 general election in this seat, from Democracy Club. Loaded only when a seat page opens.
let RESULTS;
async function renderResults2024(s) {
  try { RESULTS ||= await fetch("data/results-2024.json").then((r) => r.json()); } catch { return; }
  const el = $("#results-2024");
  const rows = el && RESULTS[s.code];
  if (!rows || !rows.length) return;
  // Parties below 2% go into Others so the chart stays readable.
  const total = rows.reduce((a, r) => a + r[2], 0);
  const pct = (v) => Math.round(1000 * v / total) / 10;
  const big = rows.filter((r) => pct(r[2]) >= 2), small = rows.filter((r) => pct(r[2]) < 2);
  const cols = big.map((r) => ({ label: partyShort(r[0]), colour: partyColour(r[0]), v: pct(r[2]) }));
  if (small.length) cols.push({ label: "Others", colour: "#5C6678", v: pct(small.reduce((a, r) => a + r[2], 0)) });
  const max = Math.max(...cols.map((c) => c.v));
  const winner = rows.find((r) => r[3]) || rows[0];
  const green = rows.findIndex((r) => /green/i.test(r[0]));
  const line = `${fmtNum(total)} valid votes. ${partyShort(winner[0])} won the seat.${green >= 0 ? ` Greens came ${ordinal(green + 1)}.` : ""}`;
  el.innerHTML = `<h2>General election, July 2024</h2><p class="muted">${line}</p>
    <div class="cols" role="img" aria-label="Vote share: ${cols.map((c) => `${c.label} ${c.v}%`).join(", ")}">
      ${cols.map((c) => `<div class="col"><span class="col-v">${c.v.toFixed(1)}%</span><span class="col-bar" style="height:${Math.max(2, 170 * c.v / max)}px;background:${c.colour}"></span></div>`).join("")}
    </div>
    <div class="col-labels" aria-hidden="true">${cols.map((c) => `<span>${esc(c.label)}</span>`).join("")}</div>
    <table class="results"><thead><tr><th scope="col">Party</th><th scope="col">Candidate</th><th scope="col" class="num">Votes</th><th scope="col" class="num">Share</th></tr></thead>
    <tbody>${rows.map((r) => `<tr${r[3] ? ` class="won"` : ""}><td><span class="party"><span class="dot" style="background:${partyColour(r[0])}"></span>${esc(partyShort(r[0]))}</span></td><td>${esc(r[1])}${r[3] ? " " + pill("Elected") : ""}</td><td class="num">${fmtNum(r[2])}</td><td class="num">${pct(r[2]).toFixed(1)}%</td></tr>`).join("")}</tbody>
    <tfoot><tr><td colspan="2">Majority</td><td class="num">${fmtNum(rows[0][2] - (rows[1]?.[2] || 0))}</td><td></td></tr></tfoot></table>
    <p class="small muted">Results from <a href="https://candidates.democracyclub.org.uk/elections/parl.2024-07-04/" target="_blank" rel="noopener">Democracy Club</a>. Shares are of valid votes.</p>`;
  el.hidden = false;
}

// ---------- Suggest an edit ----------
// The form shows a seat's current details. On sending, only what changed is written as plain
// lines into the existing Google Form's "details" field, so the daily submissions check reads it as before.
function renderSuggest(s) {
  document.title = `Suggest an edit${s ? " to " + s.name : ""}: Green selections tracker`;
  const v = $("#view-suggest");
  if (!s) {
    v.innerHTML = `<main class="wrap suggest-body">
      <a href="#/" style="font-weight:700;font-size:15px">All seats</a>
      <h1>Suggest an edit</h1>
      <p class="intro">Choose the constituency first.</p>
      <form class="form" id="pick-seat" style="max-width:520px">
        <label>Constituency<input name="seat" list="seat-names" required autocomplete="off"></label>
        <p class="error" id="pick-msg" role="status"></p>
        <div><button class="btn big" type="submit">Continue</button></div>
      </form></main>`;
    $("#pick-seat").addEventListener("submit", (e) => {
      e.preventDefault();
      const q = e.target.seat.value.trim().toLowerCase();
      const m = DATA.seats.find((x) => x.name.toLowerCase() === q) || DATA.seats.find((x) => x.name.toLowerCase().startsWith(q));
      if (m) location.hash = `#/suggest/${slugOf(m.name)}`; else $("#pick-msg").textContent = "No constituency matches that.";
    });
    return;
  }
  const slug = slugOf(s.name);
  const cands = candBySeat.get(s.code) || [];
  const statuses = DATA.seatStatuses;
  const d = s.dates;
  const row = (c = {}) => `<div class="cand-row"${c.name ? ` data-orig="${esc(c.name)}" data-link="${esc(c.social || c.source || "")}"` : ""}>
      <input aria-label="Candidate name" name="cname" value="${esc(c.name || "")}" placeholder="Name">
      <input aria-label="Link to their announcement" name="clink" value="${esc(c.social || c.source || "")}" placeholder="Link to their announcement">
      <button type="button" class="remove">Remove</button></div>`;
  v.innerHTML = `<main class="wrap suggest-body">
    <a href="#/seat/${slug}" style="font-weight:700;font-size:15px">Back to ${esc(s.name)}</a>
    <h1>Suggest an edit to ${esc(s.name)}</h1>
    <p class="intro">Change anything that's out of date.</p>
    <div class="suggest-grid">
      <form class="form" id="suggest-form" novalidate>
        <div class="pair">
          <label>Stage
            <select name="status">${statuses.map((x) => `<option${x === s.status ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>
          </label>
          <label>Campaigning
            <select name="campaigning">${["allowed", "not allowed", "not known"].map((x) => `<option value="${x}"${x === s.campaigning ? " selected" : ""}>${x.charAt(0).toUpperCase() + x.slice(1)}</option>`).join("")}</select>
          </label>
        </div>
        <div class="pair">
          <label>Nominations open<input type="date" name="nomOpen" value="${esc(d.nomOpen)}"></label>
          <label>Nominations close<input type="date" name="nomClose" value="${esc(d.nomClose)}"></label>
        </div>
        <div class="pair">
          <label>Ballot opens<input type="date" name="ballotOpen" value="${esc(d.ballotOpen)}"></label>
          <label>Ballot closes<input type="date" name="ballotClose" value="${esc(d.ballotClose)}"></label>
        </div>
        <label>Selected candidate<input name="selected" value="${esc(s.selected)}"></label>
        <fieldset>
          <legend>Candidates</legend>
          <div class="cand-rows" id="cand-rows">${cands.map(row).join("")}</div>
          <button type="button" class="btn line" id="add-cand" style="margin-top:10px">Add a candidate</button>
        </fieldset>
        <div class="source-box">
          <label>Where was this announced?
            <span class="hint">Links to posts, news stories or party pages, one per line.</span>
            <textarea name="links" rows="2" placeholder="https://"></textarea>
          </label>
          <label>Anything else<textarea name="other" rows="2"></textarea></label>
        </div>
        <label class="hp" aria-hidden="true">Leave this empty <input name="website" tabindex="-1" autocomplete="off"></label>
        <div id="suggest-msg" role="status"></div>
        <div class="actions">
          <button type="submit" class="btn big">Send suggestion</button>
          <a class="btn line big" href="#/seat/${slug}">Cancel</a>
        </div>
      </form>
      <aside class="suggest-side">
        <section>
          <h2>What happens next</h2>
          <p>Suggestions are checked by hand before they go on the site, so it may take a day or two.</p>
          <p>Only send what has been announced in public. Never include a returning officer's name or contact details.</p>
        </section>
      </aside>
    </div></main>`;
  const form = $("#suggest-form");
  $("#add-cand").addEventListener("click", () => { $("#cand-rows").insertAdjacentHTML("beforeend", row()); $("#cand-rows .cand-row:last-child input").focus(); });
  $("#cand-rows").addEventListener("click", (e) => { if (e.target.closest(".remove")) e.target.closest(".cand-row").remove(); });

  const describe = () => {
    const lines = [];
    const f = form.elements;
    if (f.status.value !== s.status) lines.push(`Stage: ${f.status.value}`);
    if (f.campaigning.value !== s.campaigning) lines.push(`Campaigning: ${f.campaigning.value}`);
    for (const k of ["nomOpen", "nomClose", "ballotOpen", "ballotClose"]) if (f[k].value !== (d[k] || "")) lines.push(`${DATE_LABELS[k]}: ${f[k].value ? fmtLong(f[k].value) : "(remove date)"}`);
    if (f.selected.value.trim() !== s.selected) lines.push(`Selected candidate: ${f.selected.value.trim() || "(none)"}`);
    const rows = [...form.querySelectorAll(".cand-row")];
    const kept = new Set();
    for (const r of rows) {
      const name = r.querySelector("[name=cname]").value.trim(), link = r.querySelector("[name=clink]").value.trim();
      const orig = r.dataset.orig;
      if (orig) kept.add(orig);
      if (!name) { if (orig) kept.delete(orig); continue; }
      if (!orig) lines.push(`Add candidate: ${name}${link ? ", " + link : ""}`);
      else if (name !== orig) lines.push(`Rename candidate: ${orig} to ${name}`);
      else if (link !== (r.dataset.link || "")) lines.push(`Link for ${name}: ${link || "(remove)"}`);
    }
    for (const c of cands) if (!kept.has(c.name)) lines.push(`Remove candidate: ${c.name}`);
    if (f.other.value.trim()) lines.push(f.other.value.trim());
    return lines;
  };

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("#suggest-msg");
    if (form.elements.website.value) return; // bots fill the hidden field
    const lines = describe();
    const links = form.elements.links.value.trim();
    if (!lines.length) { msg.innerHTML = `<p class="error">Change something, or write in "Anything else", before sending.</p>`; return; }
    if (!links) { msg.innerHTML = `<p class="error">Add a link to where it was announced.</p>`; form.elements.links.focus(); return; }
    const body = new URLSearchParams();
    body.append(CONFIG.formFields.seat, s.name);
    body.append(CONFIG.formFields.details, lines.join("\n"));
    body.append(CONFIG.formFields.links, links);
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true; msg.innerHTML = `<p>Sending…</p>`;
    try {
      await fetch(CONFIG.formAction, { method: "POST", mode: "no-cors", body });
      renderSuggest(s);
      $("#suggest-msg").innerHTML = `<p class="sent">Thanks, your suggestion has been sent.</p>`;
      $("#suggest-msg").scrollIntoView({ block: "center" });
    } catch {
      msg.innerHTML = `<p class="error">That didn't send. Please try again, or email joe@joebrindle.uk.</p>`;
      btn.disabled = false;
    }
  });
}

// ---------- Routing ----------
function show(view) {
  for (const id of ["home", "seat", "suggest"]) $(`#view-${id}`).hidden = id !== view;
  document.body.dataset.view = view;
}
function route() {
  if (!DATA) return;
  const h = decodeURIComponent(location.hash.slice(1));
  // Old shared links were #peckham: send them to the seat page.
  if (h && !h.startsWith("/") && bySlug.get(h)) { location.replace(`#/seat/${h}`); return; }
  const [, kind, slug] = h.split("/");
  if (kind === "seat" && bySlug.get(slug)) { show("seat"); renderSeat(bySlug.get(slug)); scrollTo(0, 0); return; }
  if (kind === "suggest") { show("suggest"); renderSuggest(bySlug.get(slug) || null); scrollTo(0, 0); return; }
  document.title = "Green selections tracker: candidates for the next general election in England and Wales";
  const wasHidden = $("#view-home").hidden;
  show("home");
  if (kind === "changes") $("#changes").scrollIntoView();
  else if (wasHidden) scrollTo(0, 0);
}
addEventListener("hashchange", route);
setInterval(() => { if (DATA && !$("#view-home").hidden) renderDeadlines(); }, 6e4); // keep countdowns current

// Hover or focus a candidate's name to see their past contests.
const card = $("#cand-card");
function showCard(a) {
  card.innerHTML = recordCard(a.dataset.cand);
  card.hidden = false;
  const r = a.getBoundingClientRect();
  const left = Math.max(8, Math.min(r.left, innerWidth - card.offsetWidth - 8));
  const below = r.bottom + 8 + card.offsetHeight <= innerHeight;
  card.style.left = left + scrollX + "px";
  card.style.top = (below ? r.bottom + 8 : r.top - card.offsetHeight - 8) + scrollY + "px";
}
const hideCard = () => { card.hidden = true; };
document.addEventListener("pointerover", (e) => {
  const a = e.target.closest(".cand-name");
  if (a && e.pointerType !== "touch") showCard(a);
});
document.addEventListener("pointerout", (e) => { if (e.target.closest(".cand-name")) hideCard(); });
document.addEventListener("focusin", (e) => { const a = e.target.closest(".cand-name"); a ? showCard(a) : hideCard(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") hideCard(); });
addEventListener("hashchange", hideCard);

const tip = $("#tip");
document.addEventListener("pointermove", (e) => {
  const t = e.target.closest("[data-tip]");
  if (!t || e.pointerType === "touch") { tip.hidden = true; return; }
  tip.innerHTML = t.dataset.tip; tip.hidden = false;
  const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8);
  const y = e.clientY + 18 + tip.offsetHeight > innerHeight ? e.clientY - tip.offsetHeight - 10 : e.clientY + 18;
  tip.style.left = x + "px"; tip.style.top = y + "px";
});

load().catch((err) => {
  $("#updated").textContent = "Couldn't load the data. Try refreshing.";
  console.error(err);
});
