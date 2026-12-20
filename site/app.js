// Green selections tracker: renders site/data/data.json.
const CONFIG = {
  // Where the "send a correction" link points (a form, an email, or GitHub issues).
  correctionsUrl: "#suggest",
  // Google Form the suggestion form posts to (answers land in Joe's Google account).
  formAction: "https://docs.google.com/forms/d/e/1FAIpQLSdn7-lSdZ2cYkL5gXbe51pSIrzwHip1F1RpgJAZ106i8pGReQ/formResponse",
  formFields: { seat: "entry.454403350", details: "entry.1912394778", links: "entry.1991194296" },
  upcomingDays: 30,
  pageSize: 50,
};

const DATE_LABELS = {
  nomOpen: "Nominations open",
  nomClose: "Nominations close",
  hustings: "Hustings",
  ballotOpen: "Ballot opens",
  ballotClose: "Ballot closes",
  result: "Result announced",
};
const IN_PROGRESS = ["Nominations open", "Nominations closed", "Hustings", "Ballot open"];
const HAS_CANDIDATE = ["Selected"];

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = new Date().toISOString().slice(0, 10);
const fmt = (d) => d ? new Date(d + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";
const fmtShort = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.slice(0, 4) !== today.slice(0, 4) && { year: "numeric" }) });
const safeUrl = (u) => /^https?:\/\//.test(u || "") ? u : "";

let DATA, HEX, bySeat, bySlug, candBySeat;
const state = { q: "", status: "", region: "", news: true, shown: CONFIG.pageSize, open: new Set(), mapSize: "vote" };

async function load() {
  const [data, hex] = await Promise.all([
    fetch("data/data.json", { cache: "no-cache" }).then((r) => r.json()),
    fetch("data/hexes.json").then((r) => r.json()),
  ]);
  DATA = data; HEX = hex.hexes;
  applyDeadlines();
  bySeat = new Map(DATA.seats.map((s) => [s.code, s]));
  bySlug = new Map(DATA.seats.map((s) => [slugOf(s.name), s]));
  candBySeat = new Map();
  for (const c of DATA.candidates) {
    if (!candBySeat.has(c.code)) candBySeat.set(c.code, []);
    candBySeat.get(c.code).push(c);
  }
  render();
  openFromHash();
}

// Close a selection on the site the moment its deadline passes (UK time), rather than
// waiting for the next morning's hub check. No time given = end of that day.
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
    // A published timetable opens on its own at the stated time.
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
  // If the page is left open, flip the next one when it opens or closes (timers cap at ~24 days).
  if (next - now < 864e5) deadlineTimer = setTimeout(() => { applyDeadlines(); render(); }, next - now + 1000);
}
const slugOf = (name) => name.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
// "closes in 6 hours" for selections still taking applications
function closesIn(s) {
  if (s.status !== "Nominations open" || !s.dates.nomClose) return "";
  const ms = londonTime(s.dates.nomClose, s.nomCloseTime).getTime() - Date.now();
  if (ms <= 0) return "";
  const mins = Math.round(ms / 6e4), hrs = Math.round(ms / 36e5), days = Math.round(ms / 864e5);
  const txt = mins < 60 ? `${mins} min` : hrs < 48 ? `${hrs} hour${hrs === 1 ? "" : "s"}` : `${days} days`;
  return `<span class="countdown${ms < 864e5 ? " soon" : ""}">closes in ${txt}</span>`;
}
const fmtTime = (t) => {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  return `, ${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""}${h < 12 ? "am" : "pm"}`;
};

const TICK = `<svg class="pill-tick" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>`;
const statusLabel = (st) => st === "Selected" ? "Candidate selected" : st;
const statusPill = (st) => `<span class="pill${st === "Selected" ? " done" : ""}" data-s="${esc(st)}">${st === "Selected" ? TICK : ""}${esc(statusLabel(st))}</span>`;

function nextDate(seat) {
  const upcoming = Object.entries(seat.dates).filter(([, d]) => d && d >= today).sort((a, b) => a[1].localeCompare(b[1]));
  return upcoming[0] ? { key: upcoming[0][0], date: upcoming[0][1] } : null;
}
const hasNews = (s) => s.status !== "No news yet" || candBySeat.has(s.code);

function render() {
  const u = new Date(DATA.updated);
  $("#updated").textContent = `Last updated ${u.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}`;
  const contact = $("#contact");
  if (contact) {
    if (CONFIG.correctionsUrl) contact.href = CONFIG.correctionsUrl;
    else contact.replaceWith(document.createTextNode("A corrections form is coming soon."));
  }

  setupSuggest();
  renderStats(); renderProgress(); renderMap(); renderUpcoming(); renderLatest(); setupFilters(); renderTable();
}

function renderStats() {
  const seats = DATA.seats;
  const selected = seats.filter((s) => HAS_CANDIDATE.includes(s.status)).length;
  const progress = seats.filter((s) => IN_PROGRESS.includes(s.status)).length;
  const announced = DATA.candidates.length;
  const soon = upcomingEvents().length;
  const tiles = [
    [selected, `of ${seats.length}`, "seats have chosen their Green candidate"],
    [progress, "", "selections under way now"],
    [announced, "", "people announced as seeking or winning selection"],
    [soon, "", `selection dates in the next ${CONFIG.upcomingDays} days`],
  ];
  $("#stats").innerHTML = tiles.map(([n, sub, label]) =>
    `<div class="stat"><div class="num">${n}${sub ? ` <small>${sub}</small>` : ""}</div><div class="label">${label}</div></div>`).join("");
}

function statusCounts() {
  const counts = new Map(DATA.seatStatuses.map((s) => [s, 0]));
  for (const s of DATA.seats) counts.set(s.status, (counts.get(s.status) || 0) + 1);
  return [...counts].filter(([, n]) => n > 0);
}

function renderProgress() {
  const counts = statusCounts();
  const total = DATA.seats.length;
  $("#progress").innerHTML = counts.map(([s, n]) =>
    `<div class="seg" data-s="${esc(s)}" style="flex:${n}" data-tip="<strong>${esc(statusLabel(s))}</strong>${n} seat${n === 1 ? "" : "s"} (${Math.round(n / total * 100)}%)"></div>`).join("");
  $("#progress").setAttribute("role", "img");
  $("#progress").setAttribute("aria-label", counts.map(([s, n]) => `${s}: ${n}`).join(", "));
  $("#legend").innerHTML = counts.map(([s, n]) =>
    `<li><button type="button" data-filter="${esc(s)}"><span class="swatch" data-s="${esc(s)}"></span>${esc(statusLabel(s))} <span class="n">${n}</span></button></li>`).join("");
  $("#legend").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-filter]");
    if (!b) return;
    state.status = b.dataset.filter; $("#f-status").value = state.status; state.shown = CONFIG.pageSize;
    renderTable(); highlightMap(); $("#seats").scrollIntoView({ behavior: "smooth" });
  });
}

// Hex map: "odd-r" layout, pointy-top hexagons; r grows northward.
// Hex area is proportional to the 2024 Green vote share; a floor keeps tiny shares visible.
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
const fmtPct = (v) => v == null ? "no result" : `${v.toFixed(1)}%`;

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
    const r = byVote ? size * voteScale(s.green2024) : size;
    return `<g class="cell" data-code="${p.code}" data-s="${esc(s.status)}" tabindex="0" role="button" aria-label="${esc(s.name)}: ${esc(statusLabel(s.status))}, 2024 Green vote ${fmtPct(s.green2024)}">
      ${byVote ? `<path class="ghost" d="${hexPath(p.x, p.y, size - 0.6)}"></path>` : ""}<path class="fill" d="${hexPath(p.x, p.y, r)}"></path></g>`;
  }).join("");
  const full = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
  if (!VIEW.cur) VIEW.cur = { ...full };
  $("#map").innerHTML = `<div class="zoom-ctl" role="group" aria-label="Map zoom">
      <button type="button" data-zoom="in" aria-label="Zoom in">+</button>
      <button type="button" data-zoom="out" aria-label="Zoom out">&minus;</button>
      <button type="button" data-zoom="reset" aria-label="Show the whole map">Reset</button>
    </div><svg viewBox="${VIEW.cur.x} ${VIEW.cur.y} ${VIEW.cur.w} ${VIEW.cur.h}" role="group" aria-label="Hex map of England and Wales constituencies coloured by selection status${byVote ? ", each hexagon sized by the Green vote share in 2024" : ""}. The seat list below has the same information.">${cells}</svg>`;
  $("#size-key").innerHTML = byVote ? `<span>2024 Green vote</span>${[5, 20, 50].map((v) => `<svg viewBox="-11 -11 22 22" width="22" height="22"><path d="${hexPath(0, 0, 10 * voteScale(v))}"></path></svg>${v}%`).join("")}` : "";
  document.querySelectorAll(".seg-toggle button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.size === state.mapSize));
  const svg = $("#map svg");
  setupZoom(svg, full);
  svg.addEventListener("click", (e) => {
    if (VIEW.dragged) { VIEW.dragged = false; return; } // a pan or pinch, not a click
    const g = e.target.closest(".cell"); if (g) openSeat(g.dataset.code);
  });
  svg.addEventListener("keydown", (e) => {
    const g = e.target.closest(".cell");
    if (g && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openSeat(g.dataset.code); }
  });
  svg.addEventListener("mouseover", (e) => {
    const g = e.target.closest(".cell"); if (!g) return;
    const s = bySeat.get(g.dataset.code);
    const c = candBySeat.get(s.code) || [];
    g.dataset.tip = `<strong>${esc(s.name)}</strong>${esc(statusLabel(s.status))}${s.selected ? ": " + esc(s.selected) : ""}${!s.selected && c.length ? `<br>${c.length} candidate${c.length === 1 ? "" : "s"}` : ""}<br>2024 Green vote: ${fmtPct(s.green2024)}`;
  });
  highlightMap();
}
// Zoom and pan: + / − buttons, double-click, pinch (touch or trackpad), Ctrl + scroll, drag to move.
const VIEW = { cur: null, dragged: false, full: null, apply: null };
const CENTRES = new Map();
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

document.addEventListener("click", (e) => {
  const b = e.target.closest(".seg-toggle button"); if (!b) return;
  state.mapSize = b.dataset.size; renderMap();
});
function highlightMap() {
  // The default "only seats with news" filter shortens the table but doesn't dim the map.
  const match = new Set(filtered({ ignoreNews: true }).map((s) => s.code));
  const any = state.q || state.status || state.region;
  document.querySelectorAll("#map .cell").forEach((p) => p.classList.toggle("dim", !!any && !match.has(p.dataset.code)));
}

function upcomingEvents() {
  const until = new Date(Date.now() + CONFIG.upcomingDays * 864e5).toISOString().slice(0, 10);
  const ev = [];
  for (const s of DATA.seats) for (const [k, d] of Object.entries(s.dates)) if (d && d >= today && d <= until) ev.push({ seat: s, key: k, date: d });
  return ev.sort((a, b) => a.date.localeCompare(b.date));
}

function renderUpcoming() {
  const ev = upcomingEvents().slice(0, 8);
  $("#upcoming").innerHTML = ev.length
    ? ev.map((e) => `<li><span class="when">${fmtShort(e.date)}</span><span class="what">${DATE_LABELS[e.key]}: <button type="button" data-code="${e.seat.code}">${esc(e.seat.name)}</button>${e.key === "nomClose" ? " " + closesIn(e.seat) : ""}</span></li>`).join("")
    : `<p class="empty">No selection dates have been announced for the next ${CONFIG.upcomingDays} days.</p>`;
}

function renderLatest() {
  const list = [...DATA.candidates].filter((c) => c.added).sort((a, b) => b.added.localeCompare(a.added) || a.name.localeCompare(b.name)).slice(0, 8);
  $("#latest").innerHTML = list.length
    ? list.map((c) => `<li><span class="when">${fmtShort(c.added)}</span><span class="what">${esc(c.name)}, ${esc(c.status.toLowerCase())}: <button type="button" data-code="${c.code}">${esc(bySeat.get(c.code).name)}</button></span></li>`).join("")
    : `<p class="empty">No candidates added yet.</p>`;
}

function setupFilters() {
  const sSel = $("#f-status");
  for (const [s] of statusCounts()) sSel.add(new Option(statusLabel(s), s));
  const regions = [...new Set(DATA.seats.map((s) => s.region))].sort();
  for (const r of regions) $("#f-region").add(new Option(r, r));
  const on = (sel, ev, fn) => $(sel).addEventListener(ev, () => { fn(); state.shown = CONFIG.pageSize; renderTable(); highlightMap(); });
  on("#q", "input", () => (state.q = $("#q").value.trim().toLowerCase()));
  on("#f-status", "change", () => (state.status = sSel.value));
  on("#f-region", "change", () => (state.region = $("#f-region").value));
  on("#f-news", "change", () => (state.news = $("#f-news").checked));
  let t;
  const follow = () => { clearTimeout(t); t = setTimeout(() => {
    if (!state.q && !state.region) return fitMap(null);
    const codes = filtered({ ignoreNews: true }).map((s) => s.code);
    if (codes.length) fitMap(codes);
  }, 250); };
  $("#q").addEventListener("input", follow);
  $("#f-region").addEventListener("change", follow);
}

function filtered({ ignoreNews = false } = {}) {
  return DATA.seats.filter((s) => {
    if (state.status && s.status !== state.status) return false;
    if (state.region && s.region !== state.region) return false;
    if (state.news && !ignoreNews && !hasNews(s)) return false;
    if (state.q) {
      const names = (candBySeat.get(s.code) || []).map((c) => c.name).join(" ");
      if (!`${s.name} ${s.selected} ${names}`.toLowerCase().includes(state.q)) return false;
    }
    return true;
  }).sort((a, b) => (hasNews(b) - hasNews(a)) || a.name.localeCompare(b.name));
}

function renderTable() {
  const rows = filtered();
  $("#count").textContent = `${rows.length} of ${DATA.seats.length} seats`;
  const html = rows.slice(0, state.shown).map((s) => {
    const c = candBySeat.get(s.code) || [];
    const cands = s.selected ? esc(s.selected) : c.length ? `${c.length} candidate${c.length === 1 ? "" : "s"}` : `<span class="small">None yet</span>`;
    const nd = nextDate(s);
    const open = state.open.has(s.code);
    return `<tr class="seat-row${open ? " is-open" : ""}" data-toggle="${s.code}">
      <th scope="row"><button type="button" aria-expanded="${open}" aria-controls="d-${s.code}" data-toggle="${s.code}"><span class="chev" aria-hidden="true"></span>${esc(s.name)}</button></th>
      <td data-label="Status"><span class="v">${statusPill(s.status)}</span></td>
      <td class="camp-cell" data-label="Campaigning allowed?"><span class="v">${s.status !== "Selected" ? campaignMark(s.campaigning) : ""}</span></td>
      <td data-label="Candidates"><span class="v">${cands}</span></td>
      <td data-label="Next date"><span class="v">${nd ? `${DATE_LABELS[nd.key]}, ${fmtShort(nd.date)}${nd.key === "nomClose" ? " " + closesIn(s) : ""}` : ""}</span></td>
      <td data-label="Region"><span class="v">${esc(s.region)}</span></td></tr>
    <tr class="seat-detail" id="d-${s.code}"${open ? "" : " hidden"}><td colspan="6">${open ? seatDetail(s, { heading: false }) : ""}</td></tr>`;
  }).join("");
  $("#rows").innerHTML = html || `<tr><td colspan="6" class="empty">No seats match.</td></tr>`;
  const old = document.querySelector(".more"); if (old) old.remove();
  if (rows.length > state.shown) {
    const more = document.createElement("div");
    more.className = "more";
    more.innerHTML = `<button type="button">Show ${Math.min(CONFIG.pageSize, rows.length - state.shown)} more</button>`;
    more.querySelector("button").onclick = () => { state.shown += CONFIG.pageSize; renderTable(); };
    $(".table-wrap").after(more);
  }
}

const link = (u, t = "Source") => safeUrl(u) ? `<a href="${esc(u)}" target="_blank" rel="noopener">${t}</a>` : "";

function socialLabel(u) {
  try {
    const url = new URL(u);
    const host = url.hostname.replace(/^www\./, "");
    const site = { "instagram.com": "Instagram", "x.com": "X", "twitter.com": "X", "bsky.app": "Bluesky",
      "facebook.com": "Facebook", "tiktok.com": "TikTok", "threads.net": "Threads", "linkedin.com": "LinkedIn" }[host];
    const handle = url.pathname.split("/").filter(Boolean).pop();
    return site ? (handle && host !== "linkedin.com" ? `@${handle.replace(/^@/, "")} on ${site}` : site) : host;
  } catch { return "Profile"; }
}

function candidateItem(x) {
  const go = x.greensOrganise
    ? `<span class="go yes">Endorsed by Greens Organise</span>${x.greensOrganiseSource ? " " + link(x.greensOrganiseSource) : ""}`
    : "";
  const initials = x.name.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const pic = x.photo
    ? `<img class="avatar" src="${esc(x.photo)}" alt="" width="48" height="48" loading="lazy">`
    : `<span class="avatar initials" aria-hidden="true">${esc(initials)}</span>`;
  return `<li class="cand">${pic}<div class="cand-body">
    <div class="cand-head"><strong>${esc(x.name)}</strong> <span class="small">${esc(x.status)}${x.announced ? `, announced ${fmt(x.announced)}` : ""}</span></div>
    <div class="cand-links">${x.social ? link(x.social, esc(socialLabel(x.social))) : ""}${x.source && x.source !== x.social ? ` · ${link(x.source, "Announcement")}` : ""}</div>
    ${go ? `<div class="cand-go">${go}</div>` : ""}
    ${x.notes ? `<p class="small">${esc(x.notes)}</p>` : ""}
  </div></li>`;
}

function campaignMark(c) {
  if (c === "allowed") return `<span class="camp-mark yes" title="Campaigning allowed"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>Yes</span>`;
  if (c === "not allowed") return `<span class="camp-mark no" title="No campaigning"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>No</span>`;
  return "";
}
function campaignBadge(c) {
  if (c === "allowed") return `<span class="camp yes"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12.5l5 5L20 6.5"/></svg>Campaigning allowed</span>`;
  if (c === "not allowed") return `<span class="camp no" title="Candidates can only use the official hustings and statements"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>No campaigning</span>`;
  return "";
}

function seatDetail(s, { heading = true } = {}) {
  const c = candBySeat.get(s.code) || [];
  const dates = Object.entries(DATE_LABELS).filter(([k]) => s.dates[k]).map(([k, l]) => `<dt>${l}</dt><dd>${fmt(s.dates[k])}${k === "nomClose" ? fmtTime(s.nomCloseTime) : k === "nomOpen" ? fmtTime(s.nomOpenTime) : ""}</dd>`).join("");
  const camp = campaignBadge(s.campaigning);
  return `<div class="detail">
    ${heading ? `<h3 id="d-title">${esc(s.name)}</h3>
    <p class="meta">${esc(s.region)} · ${statusPill(s.status)}</p>` : ""}
    ${s.selected ? `<h4>Selected candidate</h4><p>${esc(s.selected)}</p>` : ""}
    <h4>Candidates</h4>
    ${c.length ? `<ul class="cands">${c.map(candidateItem).join("")}</ul>` : `<p class="empty">No candidates listed. Are we missing something? ${CONFIG.correctionsUrl ? `<a href="${esc(CONFIG.correctionsUrl)}">Fill out the form here</a>.` : ""}</p>`}
    <div class="detail-grid">
      <div><h4>Timeline</h4>${dates ? `<dl>${dates}</dl>` : `<p class="empty">No dates announced.</p>`}</div>
      ${camp ? `<div><h4>Campaigning</h4><p>${camp}</p></div>` : ""}
    </div>
    ${s.notes ? `<h4>Notes</h4><p>${esc(s.notes)}</p>` : ""}
    <p class="share"><button type="button" class="copy-link" data-slug="${slugOf(s.name)}">Copy link to this seat</button></p>
    ${s.source ? `<p class="small">Source: ${s.source.includes("members25.greenparty.org.uk") ? "Green Party candidate hub (members only)" : link(s.source)}</p>` : ""}
  </div>`;
}

function openSeat(code) {
  const s = bySeat.get(code); if (!s) return;
  $("#d-body").innerHTML = seatDetail(s);
  $("#detail").showModal();
  setHash(s);
}
function setHash(s) { history.replaceState(null, "", s ? "#" + slugOf(s.name) : location.pathname + location.search); }
$("#detail").addEventListener("close", () => { if (bySlug.get(location.hash.slice(1))) setHash(null); });
// Open a seat from a shared link (…/#peckham): in the table if it's listed there, otherwise in the pop-up.
function openFromHash() {
  const s = bySlug.get(decodeURIComponent(location.hash.slice(1))); if (!s) return;
  if (!filtered().includes(s)) { state.q = ""; state.status = ""; state.region = ""; state.news = false;
    $("#q").value = ""; $("#f-status").value = ""; $("#f-region").value = ""; $("#f-news").checked = false; renderTable(); highlightMap(); }
  const idx = filtered().indexOf(s);
  if (idx >= state.shown) { state.shown = idx + 1; renderTable(); }
  if (!state.open.has(s.code)) toggleSeat(s.code);
  document.querySelector(`tr[data-toggle="${s.code}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  fitMap([s.code]);
}
addEventListener("hashchange", openFromHash);
setInterval(() => { if (DATA) { renderUpcoming(); renderTable(); } }, 6e4); // keep countdowns current

function toggleSeat(code) {
  const open = !state.open.has(code);
  open ? state.open.add(code) : state.open.delete(code);
  const row = document.querySelector(`tr[data-toggle="${code}"]`);
  const det = document.getElementById("d-" + code);
  if (!row || !det) return;
  row.classList.toggle("is-open", open);
  row.querySelector("button").setAttribute("aria-expanded", open);
  det.hidden = !open;
  det.firstElementChild.innerHTML = open ? seatDetail(bySeat.get(code), { heading: false }) : "";
  if (open) setHash(bySeat.get(code));
  else if (bySlug.get(location.hash.slice(1))?.code === code) setHash(null);
}

function setupSuggest() {
  const form = $("#suggest-form"); if (!form) return;
  const dl = $("#seat-names");
  for (const s of [...DATA.seats].sort((a, b) => a.name.localeCompare(b.name))) dl.append(new Option(s.name));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (form.website.value) return; // bots fill the hidden field
    const msg = $("#suggest-msg"), btn = form.querySelector("button[type=submit]");
    const body = new URLSearchParams();
    for (const [k, name] of Object.entries(CONFIG.formFields)) body.append(name, form[k].value.trim());
    btn.disabled = true; msg.textContent = "Sending…";
    try {
      await fetch(CONFIG.formAction, { method: "POST", mode: "no-cors", body });
      form.reset();
      msg.textContent = "Thanks! We'll check it and add it if we can confirm it.";
    } catch {
      msg.textContent = "Sorry, that didn't send. Please try again, or email joe@joebrindle.uk.";
    } finally { btn.disabled = false; }
  });
}

// Shared: open seat from any button with data-code; tooltips from data-tip.
document.addEventListener("click", (e) => {
  const cp = e.target.closest(".copy-link");
  if (cp) {
    const url = location.origin + location.pathname + "#" + cp.dataset.slug;
    navigator.clipboard?.writeText(url).then(() => { cp.textContent = "Link copied"; setTimeout(() => (cp.textContent = "Copy link to this seat"), 2000); },
      () => prompt("Copy this link:", url));
    return;
  }
  if (e.target.closest(".seat-detail a")) return;
  const t = e.target.closest("[data-toggle]");
  if (t) { toggleSeat(t.dataset.toggle); return; }
  const b = e.target.closest("button[data-code]");
  if (b) { e.stopPropagation(); openSeat(b.dataset.code); }
});
const tip = $("#tip");
document.addEventListener("pointermove", (e) => {
  const t = e.target.closest("[data-tip]");
  if (!t) { tip.hidden = true; return; }
  tip.innerHTML = t.dataset.tip; tip.hidden = false;
  const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8);
  const y = e.clientY + 18 + tip.offsetHeight > innerHeight ? e.clientY - tip.offsetHeight - 10 : e.clientY + 18;
  tip.style.left = x + "px"; tip.style.top = y + "px";
});

load().catch((err) => {
  $("#updated").textContent = "Couldn't load the data. Try refreshing.";
  console.error(err);
});
