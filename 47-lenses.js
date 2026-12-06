// Lens dock: a quick row (Terrain + the 3 most recent lenses), a grouped lens picker, and a rich legend with a
// histogram of hex values whose ramp can be hovered or dragged to highlight a band of values on the map.
//
// lenses.json (docs/contracts/lenses.md): every lens arrives expanded (main.js, world.js expandLens) with per-cell
// `values`; its formats are int, float, pct, signed (growth), sgd (S$), m (metres), years and category. A lens's
// `estimated` (["data"]) marks every value ≈, `lower_bound` lists the values that are "at least" (paths like
// "data.TN"), `level` says what one value describes (subzone, town, hex), `note` is the caveat the legend always
// shows and `vintage` its date.
import { compact, esc, int, metres, pct, sgd, sgdShort, signed, signedInt, signedCompact, isEstimated, isLowerBound, NO_DATA } from "../format.js";
import { lensScale, NEW_ESTATE, NEW_ESTATE_COLOR } from "../world.js";
import { rampColor, parseHex } from "../color.js";
import { icon, glyph } from "./icon.js";
import { namesOnly } from "../app/government.js";

export { glyph };

// Whole numbers read as integers, but a real fractional value under 10 keeps 1–2 significant digits so a sparse
// cell (0.4 people/km²) never shows as "0".
const intish = (v) =>
  Number.isInteger(v) || Math.abs(v) >= 10 ? compact(v) : Math.abs(v) < 1 ? String(+v.toPrecision(1)) : v.toFixed(1);

// The short unit a value carries in a tooltip, read from the lens's unit phrase: "S$6,269 per m²".
function moneyUnit(lens) {
  const u = String(lens.unit || "");
  if (/per m²/.test(u)) return " per m²";
  if (/per ft²/.test(u)) return " per ft²";
  if (/monthly|a month/.test(u)) return " a month";
  return "";
}
const isDensity = (lens) => String(lens.unit || "").startsWith("people") || lens?.id === "density";

/** A lens value for tooltips and the legend's band hint: "S$5,610 a month", "450 m", "+13.9%", "26.9%"; null → "no data". */
// A lens's unit phrase (lenses.json, plural) for a count of exactly one: "metres above sea level" → "metre above sea
// level", "PUB flood-prone areas and hotspots within 300 m" → "PUB flood-prone area or hotspot within 300 m".
const singular = (unit) => {
  const pair = String(unit).replace(/\b(\w+?)s and (\w+?)s\b/, "$1 or $2");
  return pair !== unit ? pair : String(unit).replace(/\b(\w+?)s\b/, "$1");
};

export function formatLensValue(lens, v) {
  if (v == null || !Number.isFinite(v)) return "no data";
  switch (lens.format) {
    case "category": return lens.categories?.[Math.round(v)]?.name ?? "no data";
    case "sgd": return sgd(v) + moneyUnit(lens);
    case "pct": return pct(v, 1);
    case "signed": return signed(v);
    case "signed_int":
      return `${signedInt(v)}${lens.unit ? ` ${Math.abs(Math.round(v)) === 1 ? singular(lens.unit) : lens.unit}` : ""}`;
    case "m": return metres(v);
    case "years": return Number.isInteger(v) ? `${v} year${v === 1 ? "" : "s"}` : `${v.toFixed(1)} years`;
    case "minutes": return `${v.toFixed(0)} min`;
    case "float": return (Math.abs(v) < 10 ? v.toFixed(2) : compact(v)) + (lens.unit ? ` ${lens.unit}` : "");
    case "int":
      if (isDensity(lens)) {
        if (v === 0) return "0 / km² (no residents)";
        return `${Math.abs(v) >= 10 ? int(v) : intish(v)} per km²`;
      }
      return `${Math.abs(v) >= 10 ? int(v) : intish(v)}${lens.unit ? ` ${v === 1 ? singular(lens.unit) : lens.unit}` : ""}`;
  }
  return Math.abs(v) < 10 ? v.toFixed(1) : compact(v);
}

// A legend tick: the number alone (the unit is printed once under the scale), short ("S$9.2K", "1.5 km", "+25%"),
// "0" rather than "≤ 0" when the scale starts at zero, and ≤ / ≥ on the ends because the ramp clamps values beyond
// its domain. k is the tick's index and n the number of ticks (5 by default).
function tickText(lens, v) {
  if (!Number.isFinite(v)) return NO_DATA;
  const [d0, d1] = lens.domain;
  const span = Math.abs(d1 - d0);
  switch (lens.format) {
    case "sgd": return sgdShort(v);
    case "pct": return (v * 100).toFixed(Math.abs(v) < 0.1 && v !== 0 ? 1 : 0) + "%";
    case "signed": return signed(v, 0);
    case "signed_int": return signedCompact(Math.round(v));
    case "m": {
      const r = Math.round(v);
      return Math.abs(r) < 1000 ? `${r} m` : `${(r / 1000).toFixed(1).replace(/\.0$/, "")} km`;
    }
    case "years": return v.toFixed(span >= 5 ? 0 : 1);
    case "float": return Math.abs(v) < 10 ? v.toFixed(span >= 5 ? 0 : 1) : compact(v);
    case "int": return intish(lens.scale === "log" ? v : Math.round(v));
  }
  return Math.abs(v) < 10 ? v.toFixed(1) : compact(v);
}

export function formatLensTick(lens, t, k = -1, n = 5) {
  const v = lensValueAt(lens, t);
  let s = tickText(lens, v);
  const zero = Number.isFinite(v) && Math.abs(v) < 1e-9;
  if (k === 0 && !zero) s = "≤ " + s;
  else if (k === n - 1) s = "≥ " + s;
  return s;
}

// Where the legend's ticks go: five across the ramp, or one per whole number for a count with a short range (the
// flood lens spans 0–2, so five evenly spaced ticks would read "0, 1, 1, 2, 2").
function tickPositions(lens) {
  const [d0, d1] = lens.domain;
  const span = d1 - d0;
  if (lens.format === "int" && lens.scale !== "log" && Number.isInteger(d0) && Number.isInteger(d1) && span > 0 && span < 4) {
    return Array.from({ length: span + 1 }, (_, k) => k / span);
  }
  return [0, 0.25, 0.5, 0.75, 1];
}

// Value at position t (0..1) along the lens ramp: the inverse of world.js lensScale().
export function lensValueAt(lens, t) {
  const [d0, d1] = lens.domain;
  if (lens.scale === "log") return Math.exp(Math.log(d0) + t * (Math.log(d1) - Math.log(d0)));
  return d0 + t * (d1 - d0);
}

// What one value of the lens describes (lenses.json `level`), for the legend and the Almanac.
export const LEVEL_TEXT = {
  subzone: "One value per subzone",
  town: "One value per town",
  region: "One value per region",
  hex: "One value per hex",
};

/** The dotted path of cell i's value in its lens record ("data.TN", "data.AMSZ01", "data.812"), for ≈ / ≥ marks. */
export function lensPath(lens, w, i) {
  const raw = w.raw;
  const c = raw.county?.[i] >= 0 ? raw.counties?.[raw.county[i]] : null;
  if (lens.by === "town") return c ? `data.${c.pa}` : "data";
  if (lens.by === "county") return c ? `data.${c.geoid}` : "data";
  if (lens.by === "state") {
    const o = raw.owner?.[i];
    const st = o >= 0 ? raw.states?.[o] : null;
    return o >= 0 ? `data.${st?.abbr ?? st?.fips ?? o}` : "data";
  }
  if (lens.by === "land" && w.landIndex) return `data.${w.landIndex[i]}`;
  return "data";
}

/** A cell's lens value with its mark: "≈ S$5,610 a month", "≥ S$20,000 a month", "no data". */
export function markedLensValue(lens, w, i) {
  const raw = w.raw;
  const c = raw.county?.[i] >= 0 ? raw.counties?.[raw.county[i]] : null;
  const ne = c && lens?.new_estates?.[c.geoid];
  if (Array.isArray(ne) && ne.length >= 2 && Number.isFinite(ne[0]) && Number.isFinite(ne[1])) {
    return `Growth from a small base: ${signedInt(ne[1] - ne[0])} residents (${int(ne[0])} → ${int(ne[1])})`;
  }
  const v = lens.values?.[i];
  const text = formatLensValue(lens, v);
  if (v == null) return text;
  const path = lensPath(lens, w, i);
  const lb = isLowerBound(lens, path);
  // A blanket "data" estimate describes interpolated records, not an explicit open-ended lower-bound record (e.g. Tanglin).
  const est = isEstimated(lens, path) && !(lb && !(Array.isArray(lens.estimated) && lens.estimated.includes(path)));
  const m = est && lb ? "≈ ≥" : lb ? "≥" : est ? "≈" : "";
  return m ? `${m} ${text}` : text;
}

const TERRAIN = { id: null, icon: "terrain", emoji: "🗺️", name: "Terrain" };
const RECENT_KEY = "sg4x.recentLenses";
const DEFAULT_RECENT = ["density", "income", "degrees"];
const BINS = 40;
const HOVER_HALF = 0.08; // half-width of the hover band, in ramp units
const QUANT = 80; // band edges snap to 1/80 of the ramp so tiny mouse moves don't re-render the map

const loadRecent = () => {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "null");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : null;
  } catch {
    return null;
  }
};
const saveRecent = (ids) => {
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(ids)); } catch { /* private mode: fine */ }
};

/**
 * opts: {lenses (lenses.json), sources (sources.json list), w (prepared world), onPick(lens|null), onBand(band|null)}
 */
export function initLensDock(opts) {
  const { lenses: lensFile, w } = opts;
  const lenses = lensFile?.lenses || [];
  const sources = opts.sources || [];
  const byId = new Map(lenses.map((l) => [l.id, l]));
  const quick = document.getElementById("lens-quick");
  const moreBtn = document.getElementById("btn-lenses");
  const picker = document.getElementById("lens-picker");
  const legend = document.getElementById("legend");
  // The legend's hints, in the words of the device in hand (a touch screen has no hover and no click).
  const touch = typeof matchMedia === "function" && matchMedia("(hover: none)").matches;
  const RANGE_HINT = touch ? "Drag along the scale to show only that range" : "Hover or drag the scale to show only that range";
  const CAT_HINT = touch ? "Tap a category to show only it" : "Click a category to show only it";
  let active = null;
  let band = null;
  let recent = [];
  function refreshRecent() {
    recent = (loadRecent() || DEFAULT_RECENT).filter((id) => byId.has(id));
    for (const l of lenses) if (recent.length < 3 && !recent.includes(l.id)) recent.push(l.id);
    recent = recent.slice(0, 3);
  }
  refreshRecent();
  let restoreFocus = null;
  const histCache = new Map();

  // Town and subzone names for the legend's "at least" lines (lower_bound paths such as "data.TN").
  let townNames = null;
  const townName = (id) => {
    if (!townNames) {
      townNames = new Map();
      for (const c of w.cityByCell?.values?.() || []) townNames.set(String(c.id), c.name);
    }
    return townNames.get(String(id)) || id;
  };
  const subzoneName = (code) => w.raw.counties?.find((c) => c.geoid === code)?.name || code;

  const regionName = (id) =>
    w.raw.states?.find((s) => s.abbr === id || s.fips === id || String(s.id) === String(id))?.name || id;
  let bandPinned = false;

  // ---- quick row + picker -------------------------------------------------------------------------------------
  // CSS gradient stops: a smooth ramp, or hard-edged blocks for a categorical lens.
  const rampStops = (l) => (l.format === "category"
    ? l.ramp.map((c, k, a) => `${esc(c)} ${(k / a.length) * 100}% ${((k + 1) / a.length) * 100}%`).join(",")
    : l.ramp.map(esc).join(","));
  const isActive = (l) => (l.id ?? null) === (active?.id ?? null);
  const quickBtn = (l) =>
    `<button class="lens-btn ${isActive(l) ? "active" : ""}" data-id="${esc(l.id ?? "")}" aria-pressed="${isActive(l)}"
      title="${esc(l.name)}${l.id ? " lens" : " (no lens)"}">${glyph(l, 15)}<span>${esc(l.name)}</span></button>`;

  function syncQuickScroll() {
    if (!quick) return;
    const max = quick.scrollWidth - quick.clientWidth;
    quick.classList.toggle("more-l", max > 2 && quick.scrollLeft > 2);
    quick.classList.toggle("more-r", max > 2 && quick.scrollLeft < max - 2);
  }
  quick?.addEventListener("scroll", syncQuickScroll, { passive: true });

  function renderQuick() {
    const row = [TERRAIN, ...recent.map((id) => byId.get(id)).filter(Boolean)];
    quick.innerHTML = row.map(quickBtn).join("");
    const pending = lensFile?.available === null;
    const unavailable = lensFile?.available === false && !lenses.length;
    const inRow = !active || recent.includes(active.id);
    moreBtn.classList.toggle("active", !inRow);
    const label = pending ? "Loading lenses…" : unavailable ? "Lenses unavailable" : inRow ? "Lenses" : active.name;
    moreBtn.setAttribute("aria-label", pending || unavailable ? label : "Choose a map lens");
    moreBtn.innerHTML = `${icon("layers", "▤", { size: 15 })}<span>${esc(label)}</span><span class="caret" aria-hidden="true">${unavailable ? "↻" : "▾"}</span>`;
    moreBtn.title = unavailable ? "Could not load lens data — click to retry" : pending ? "Loading lenses…" : "All lenses (L cycles)";
    moreBtn.disabled = pending;
    moreBtn.hidden = !lenses.length && !unavailable && !pending;
    requestAnimationFrame(syncQuickScroll);
  }

  function renderPicker() {
    const groups = [...(lensFile?.groups || [])];
    const known = new Set(groups.map((g) => g.id));
    if (lenses.some((l) => !known.has(l.group))) groups.push({ id: "__other", name: "Other" });
    const tile = (l) => `<button class="lp-tile ${isActive(l) ? "active" : ""}" data-id="${esc(l.id ?? "")}" aria-pressed="${isActive(l)}"
        title="${esc(l.description || l.name)}">
        <span class="lp-ic">${glyph(l, 20)}</span><span class="lp-nm">${esc(l.name)}</span>
        ${l.ramp ? `<i class="lp-ramp" style="background:linear-gradient(90deg, ${rampStops(l)})"></i>` : `<i class="lp-ramp terrain"></i>`}
      </button>`;
    const sec = (g, items) => !items.length ? "" : `<section class="lp-group"><h4>${icon(g.icon || `g-${g.id}`, "", { size: 14 })}${esc(g.name)}</h4>
        <div class="lp-tiles">${items.map(tile).join("")}</div></section>`;
    picker.innerHTML = `<div class="lp-head"><span>Choose a lens</span><button class="icon-btn lp-close" aria-label="Close lens picker">${icon("close", "✕", { size: 12 })}</button></div>
      <div class="lp-body">
      ${sec({ id: "base", name: "Base map", icon: "terrain" }, [TERRAIN])}
      ${groups.map((g) => sec(g, lenses.filter((l) => (g.id === "__other" ? !known.has(l.group) : l.group === g.id)))).join("")}
      </div>`;
  }

  function pick(id, fromPicker) {
    const lens = id ? byId.get(id) || null : null;
    if (lens && fromPicker && !recent.includes(lens.id)) {
      recent = [lens.id, ...recent].slice(0, 3);
      saveRecent(recent);
    }
    opts.onPick(lens);
  }

  quick.onclick = (e) => {
    const b = e.target.closest("button[data-id]");
    if (b) pick(b.dataset.id, false);
  };
  picker.onclick = (e) => {
    if (e.target.closest(".lp-close")) return closePicker();
    const b = e.target.closest("button[data-id]");
    if (!b) return;
    pick(b.dataset.id, true);
    closePicker();
  };
  moreBtn.onclick = () => (lensFile?.available === false && !lenses.length ? opts.onRetry?.() : picker.hidden ? openPicker() : closePicker());
  document.addEventListener("pointerdown", (e) => {
    if (!picker.hidden && !picker.contains(e.target) && !moreBtn.contains(e.target)) closePicker(false);
  });
  picker.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      const f = [...picker.querySelectorAll('button:not([disabled]), [tabindex]:not([tabindex="-1"])')]
        .filter((el) => el.offsetParent !== null);
      if (!f.length) return;
      e.preventDefault();
      const k = f.indexOf(document.activeElement);
      const next = k < 0 ? f[0] : f[(k + (e.shiftKey ? -1 : 1) + f.length) % f.length];
      next?.focus();
      return;
    }
    const tiles = [...picker.querySelectorAll(".lp-tile")];
    const i = tiles.indexOf(document.activeElement);
    if (i < 0) return;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      tiles[(i + step + tiles.length) % tiles.length].focus();
    }
  });

  function openPicker() {
    renderPicker();
    restoreFocus = document.activeElement;
    picker.hidden = false;
    legend.classList.add("behind");
    moreBtn.setAttribute("aria-expanded", "true");
    (picker.querySelector(".lp-tile.active") || picker.querySelector(".lp-tile"))?.focus();
  }
  function closePicker(restore = true) {
    if (picker.hidden) return;
    picker.hidden = true;
    legend.classList.remove("behind");
    moreBtn.setAttribute("aria-expanded", "false");
    if (restore && restoreFocus && document.contains(restoreFocus)) restoreFocus.focus();
    else if (restore) moreBtn.focus();
  }

  // ---- legend ---------------------------------------------------------------------------------------------------
  // One pass over the cells per lens (cached): the histogram bins, the land hexes with no figure, and the lowest and
  // highest values (an end tick reads ≤ / ≥ only when some value lies beyond the ramp's end).
  function histogram(lens) {
    if (histCache.has(lens.id)) return histCache.get(lens.id);
    const counts = new Array(BINS).fill(0);
    const t = lensScale(lens);
    const owner = w.raw.owner;
    let n = 0, empty = 0, zeros = 0, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < lens.values.length; i++) {
      if (owner[i] < 0 || lens.estateCells?.[i]) continue;
      const v = lens.values[i];
      if (v == null) { empty++; continue; }
      if (lens.scale === "log" && v === 0) { zeros++; continue; }
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      const tv = t(v);
      if (!Number.isFinite(tv)) continue;
      counts[Math.max(0, Math.min(BINS - 1, Math.floor(tv * BINS)))]++;
      n++;
    }
    const h = { counts, n, empty, zeros, lo, hi, max: Math.max(1, ...counts) };
    histCache.set(lens.id, h);
    return h;
  }

  const srcOf = (id) => sources.find((s) => s.id === id);
  // "Singapore Department of Statistics (SingStat) · SingStat residents by subzone, June 2026": the main source and
  // the lens's own date; the tooltip lists every source behind the values.
  function sourceLine(lens) {
    const src = srcOf(lens.source);
    const name = src ? (src.publisher && src.title.length > 44 ? src.publisher : src.title) : lens.source;
    const vintage = lens.vintage || src?.vintage || lensFile?.vintage || "";
    const all = (lens.sources || [lens.source]).map((id) => srcOf(id)?.title || id).filter(Boolean);
    const text = [name, vintage].filter(Boolean).join(" · ");
    const tip = [text, all.length ? `Sources: ${all.join("; ")}` : ""].filter(Boolean).join(". ");
    return `<span class="src" title="${esc(tip)}">${esc(text)}</span>`;
  }

  // ≈ when the lens's values are estimates made here; the lines that say which values are only "at least" one.
  const isAllEstimate = (l) => Array.isArray(l.estimated) && l.estimated.includes("data");
  const isAllLowerBound = (l) => Array.isArray(l.lower_bound) && l.lower_bound.includes("data");
  const estMark = (l) => {
    const est = isAllEstimate(l), lb = isAllLowerBound(l);
    if (est && lb) return `<span class="lg-est" title="Estimates and lower bounds: the description says how">≈ ≥ est. &amp; lower bound</span>`;
    if (lb) return `<span class="lg-est" title="Values are lower bounds: the description says how">≥ at least</span>`;
    if (est) return `<span class="lg-est" title="Estimates made here: the description says how">≈ estimate</span>`;
    return "";
  };
  const pathWhere = (l, key) => (l.by === "town" ? townName(key)
    : l.by === "county" ? subzoneName(key)
      : l.by === "state" ? regionName(key)
        : `hex ${key}`);
  function estimatesHtml(l) {
    if (isAllEstimate(l)) return "";
    const paths = (Array.isArray(l.estimated) ? l.estimated : []).filter(
      (p) => p !== "data" && !(Array.isArray(l.lower_bound) && l.lower_bound.includes(p)),
    );
    if (!paths.length) return "";
    const items = paths.map((p) => {
      const key = String(p).replace(/^data\./, "");
      const v = Array.isArray(l.data) ? l.data[+key] : l.data?.[key];
      return `${esc(pathWhere(l, key))}: ${esc(formatLensValue(l, v))}`;
    });
    return `<div class="lg-bound"><b>≈</b> estimate — ${items.join("; ")}</div>`;
  }
  function boundsHtml(l) {
    const paths = (Array.isArray(l.lower_bound) ? l.lower_bound : []).filter((p) => p !== "data");
    if (!paths.length) return "";
    const items = paths.map((p) => {
      const key = String(p).replace(/^data\./, "");
      const v = Array.isArray(l.data) ? l.data[+key] : l.data?.[key];
      const both = Array.isArray(l.estimated) && l.estimated.includes(p);
      return `${esc(pathWhere(l, key))}: ${both ? "≈ at least " : "at least "}${esc(formatLensValue(l, v))}`;
    });
    return `<div class="lg-bound"><b>≥</b> ${items.join("; ")}</div>`;
  }
  const levelHtml = (l) => (LEVEL_TEXT[l.level]
    ? `<span class="lvl" title="${esc(lensFile?.storage?.[l.by] || "")}">${esc(LEVEL_TEXT[l.level])}</span>` : "");
  const zeroHtml = (n) => (n > 0
    ? `<span class="lg-zero" title="Land hexes with 0 residents: drawn dark slate (#171c22) on the map"><i aria-hidden="true"></i>0 residents · ${int(n)} hexes</span>` : "");
  const noDataHtml = (n) => (n > 0
    ? `<span class="lg-nodata" title="Land hexes with no figure: drawn grey on the map"><i aria-hidden="true"></i>no data · ${int(n)} hexes</span>` : "");
  const hasNewEstates = (l) => !!(l?.new_estates && typeof l.new_estates === "object" && Object.keys(l.new_estates).length > 0);

  // Categorical lenses (format "category"): values are indices into lens.categories, whose colours are the ramp
  // stops (domain [0, n-1], linear), so world.js colours them exactly. The legend is a row of swatches; clicking
  // one shows only that category (the same band mechanism as the histogram).
  const isCategorical = (l) => l?.format === "category" && Array.isArray(l.categories) && l.categories.length > 0;
  const catBand = (l, k) => {
    const n = l.categories.length;
    if (n < 2) return [-Infinity, Infinity];
    const h = 0.5 / (n - 1);
    return [k === 0 ? -Infinity : k / (n - 1) - h, k === n - 1 ? Infinity : k / (n - 1) + h];
  };
  const catCounts = (l) => {
    const key = `cat:${l.id}`;
    if (histCache.has(key)) return histCache.get(key);
    const counts = new Array(l.categories.length).fill(0);
    const owner = w.raw.owner;
    let empty = 0;
    for (let i = 0; i < l.values.length; i++) {
      if (owner[i] < 0) continue;
      const v = l.values[i];
      if (v == null) { empty++; continue; }
      const k = Math.round(v);
      if (k >= 0 && k < counts.length) counts[k]++;
    }
    const out = { counts, empty };
    histCache.set(key, out);
    return out;
  };
  const noteHtml = (l) => (l.note ? `<div class="lg-note">${esc(l.note)}</div>` : "");
  const headHtml = (l) => `
      <div class="lg-head"><span class="lg-ic">${glyph(l, 18)}</span><span class="title">${esc(l.name)}</span>${estMark(l)}
        <button class="icon-btn lg-more" aria-expanded="${legendExpanded}" aria-label="Show the full legend" title="Details">${legendExpanded ? "−" : "+"}</button>
        <button class="icon-btn lg-close" aria-label="Turn the lens off (back to terrain)" title="Back to terrain">${icon("close", "✕", { size: 11 })}</button></div>
      <div class="desc" title="${esc(l.description || "")}">${esc(l.description || l.unit || "")}</div>
      ${noteHtml(l)}${estimatesHtml(l)}${boundsHtml(l)}
      ${l.id === "supermarket" && opts.onGroceryCoverage ? '<button type="button" class="coverage-link" data-grocery-coverage>Compare 2026 supermarket licences by town</button>' : ""}`;
  const wireHead = () => {
    legend.querySelector("[data-grocery-coverage]")?.addEventListener("click", opts.onGroceryCoverage);
    legend.querySelector(".lg-close").onclick = () => opts.onPick(null);
    legend.classList.toggle("expanded", legendExpanded);
    legend.querySelector(".lg-more").onclick = () => {
      // Beside a docked dashboard the legend is a compact strip; this expands it (and remembers it for the session).
      legendExpanded = !legendExpanded;
      renderLegend();
    };
  };

  function renderCategoricalLegend(l) {
    const { counts, empty } = catCounts(l);
    const names = namesOnly(l); // a lens of constituencies: each swatch and its name, no count of hexes
    const sw = l.categories.map((c, k) => {
      const n = counts[k];
      const what = names ? c.description || c.name : `${c.description || c.name} (${n ? `${int(n)} hex${n === 1 ? "" : "es"}` : "no hex on the map"})`;
      return `<button type="button" class="lg-cat${names || n ? "" : " zero"}" data-k="${k}" aria-pressed="false" title="${esc(what)}">
        <i style="background:${esc(c.color || l.ramp[k] || "#888")}"></i><span>${esc(c.name)}</span>${names ? "" : `<span class="n">${n ? int(n) : "none"}</span>`}</button>`;
    }).join("");
    legend.hidden = false;
    legend.innerHTML = `${headHtml(l)}
      <div class="lg-cats" role="group" aria-label="${esc(l.name)} categories: click one to show only it">${sw}</div>
      <div class="lg-meta">${levelHtml(l)}${noDataHtml(empty)}${sourceLine(l)}</div>
      <div class="lg-hint" aria-live="polite">${CAT_HINT}</div>`;
    wireHead();
    legend.querySelector(".lg-cats").onclick = (e) => {
      const b = e.target.closest(".lg-cat");
      if (!b) return;
      const nb = catBand(l, +b.dataset.k);
      const next = same(nb, band) ? null : nb;
      bandPinned = !!next;
      setBand(next);
    };
  }

  function showCategoricalBand() {
    const l = active;
    const hint = legend.querySelector(".lg-hint");
    const { counts } = catCounts(l);
    const names = namesOnly(l);
    let picked = -1;
    legend.querySelectorAll(".lg-cat").forEach((b) => {
      const on = !!band && same(catBand(l, +b.dataset.k), band);
      if (on) picked = +b.dataset.k;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    });
    legend.querySelector(".lg-cats")?.classList.toggle("filtered", !!band);
    if (hint) {
      if (picked < 0) hint.textContent = CAT_HINT;
      else if (!names && counts[picked] === 0) hint.textContent = `No hexes match ${l.categories[picked].name} — click again or press Esc to clear`;
      else hint.textContent = `Showing only ${l.categories[picked].name}`;
      hint.classList.toggle("on", picked >= 0);
    }
  }

  // "Higher is better / worse"; for a distance, nearer is the better end.
  function hibHtml(l) {
    if (l.higher_is !== "good" && l.higher_is !== "bad") return "";
    if (l.format === "m") return l.higher_is === "bad" ? `<span class="hib good">◀ Nearer is better</span>` : `<span class="hib bad">◀ Nearer is worse</span>`;
    return l.higher_is === "good" ? `<span class="hib good">▲ Higher is better</span>` : `<span class="hib bad">▲ Higher is worse</span>`;
  }

  let legendExpanded = false;
  function renderLegend() {
    if (!active) {
      legend.hidden = true;
      legend.innerHTML = "";
      return;
    }
    const l = active;
    if (isCategorical(l)) return renderCategoricalLegend(l);
    const pos = tickPositions(l);
    const h = histogram(l);
    const withNewEstates = hasNewEstates(l);
    // ≤ / ≥ say that values beyond the end share its colour: drop them where no value lies beyond (tree cover tops
    // out at 100%, dengue's scale ends at the largest count).
    const tick = (t, k) => {
      let s = formatLensTick(l, t, k, pos.length);
      if (k === 0 && h.lo >= l.domain[0]) s = s.replace(/^≤ /, "");
      if (k === pos.length - 1 && h.hi <= l.domain[1]) s = s.replace(/^≥ /, "");
      return s;
    };
    const ticks = pos
      .map((t, k) => `<span style="left:${t * 100}%;transform:translateX(-${t * 100}%)">${esc(tick(t, k))}</span>`)
      .join("");
    const compactUnit = l.unit || "";
    legend.hidden = false;
    legend.innerHTML = `${headHtml(l)}
      <div class="lg-scale" role="slider" tabindex="0" aria-label="Highlight a range of ${esc(l.name)} values. Hover or drag; arrow keys move the highlight, Escape clears it."
        aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" aria-valuetext="All values (no range filter)">
        <canvas class="lg-hist" aria-hidden="true"></canvas>
        <div class="ramp" style="background:linear-gradient(90deg, ${l.ramp.map(esc).join(",")})"><div class="band-mark" hidden></div></div>
      </div>
      <div class="ticks">${ticks}</div>
      ${withNewEstates ? `<button class="estate-filter" type="button" aria-pressed="false"><i style="background:${NEW_ESTATE_COLOR}" aria-hidden="true"></i>New estates · ${Object.keys(l.new_estates).length} subzones</button>` : ""}
      ${compactUnit ? `<div class="lg-unit">${esc(compactUnit)}</div>` : ""}
      <div class="lg-meta">${hibHtml(l)}${l.unit ? `<span class="u">${esc(l.unit)}</span>` : ""}${levelHtml(l)}${zeroHtml(h.zeros)}${noDataHtml(h.empty)}${sourceLine(l)}</div>
      <div class="lg-hint" aria-live="polite">${RANGE_HINT}</div>`;
    wireHead();
    legend.querySelector(".estate-filter")?.addEventListener("click", () => {
      bandPinned = band !== NEW_ESTATE;
      setBand(bandPinned ? NEW_ESTATE : null);
    });
    wireScale(legend.querySelector(".lg-scale"));
    drawHist();
  }

  function drawHist() {
    const cv = legend.querySelector(".lg-hist");
    if (!cv || !active) return;
    const dpr = window.devicePixelRatio || 1;
    const cssW = cv.clientWidth || 256, cssH = cv.clientHeight || 38;
    if (cv.width !== Math.round(cssW * dpr)) cv.width = Math.round(cssW * dpr);
    if (cv.height !== Math.round(cssH * dpr)) cv.height = Math.round(cssH * dpr);
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!active.ramp) return;
    ctx.clearRect(0, 0, cssW, cssH);
    const h = histogram(active);
    const stops = active.ramp.map(parseHex);
    const bw = cssW / BINS;
    for (let b = 0; b < BINS; b++) {
      const c = h.counts[b];
      if (!c) continue;
      const tc = (b + 0.5) / BINS;
      const hh = Math.max(1.5, Math.sqrt(c / h.max) * (cssH - 2));
      const inBand = !band || (Array.isArray(band) && tc >= band[0] && tc <= band[1]);
      const [r, g, bl] = rampColor(stops, tc);
      ctx.fillStyle = `rgba(${r | 0},${g | 0},${bl | 0},${inBand ? 1 : 0.22})`;
      ctx.fillRect(b * bw + 0.5, cssH - hh, Math.max(1, bw - 1), hh);
    }
    ctx.fillStyle = "rgba(201,164,92,.45)";
    ctx.fillRect(0, cssH - 1, cssW, 1);
  }

  function showBand() {
    if (isCategorical(active)) return showCategoricalBand();
    const bandMark = legend.querySelector(".band-mark");
    const hint = legend.querySelector(".lg-hint");
    const scale = legend.querySelector(".lg-scale");
    if (!bandMark || !active) return;
    const estatesOnly = band === NEW_ESTATE;
    legend.querySelector(".estate-filter")?.setAttribute("aria-pressed", String(estatesOnly));
    if (estatesOnly) {
      bandMark.hidden = true;
      hint.textContent = "Showing new estates · percentage unavailable";
      hint.classList.add("on");
      scale?.setAttribute("aria-valuenow", "0");
      scale?.setAttribute("aria-valuetext", "New estates only (percentage unavailable)");
    } else if (!band) {
      bandMark.hidden = true;
      hint.textContent = RANGE_HINT;
      hint.classList.remove("on");
      scale?.setAttribute("aria-valuenow", "0");
      scale?.setAttribute("aria-valuetext", "All values (no range filter)");
    } else {
      const a = Math.max(0, band[0]), b = Math.min(1, band[1]);
      bandMark.hidden = false;
      bandMark.style.left = a * 100 + "%";
      bandMark.style.width = Math.max(0.5, (b - a) * 100) + "%";
      const lo = band[0] <= 0 ? "≤ " + formatLensValue(active, lensValueAt(active, b)) : null;
      const hi = band[1] >= 1 ? "≥ " + formatLensValue(active, lensValueAt(active, a)) : null;
      const txt = band[0] <= 0 && band[1] >= 1 ? "all values"
        : lo || hi || `${formatLensValue(active, lensValueAt(active, a))} – ${formatLensValue(active, lensValueAt(active, b))}`;
      hint.textContent = `Showing only ${txt}`;
      hint.classList.add("on");
      scale?.setAttribute("aria-valuenow", String(Math.round(((a + b) / 2) * 100)));
      scale?.setAttribute("aria-valuetext", txt);
    }
    drawHist();
  }

  // Normalise a raw [t0, t1] into a quantised band that reaches past the ends of the ramp when it touches them
  // (so "the top" includes values above the domain).
  function normBand(t0, t1) {
    let a = Math.min(t0, t1), b = Math.max(t0, t1);
    a = Math.round(a * QUANT) / QUANT;
    b = Math.round(b * QUANT) / QUANT;
    if (b - a < 1 / QUANT) b = a + 1 / QUANT;
    return [a <= 0 ? -Infinity : a, b >= 1 ? Infinity : b];
  }
  const same = (p, q) => (p === q) || (p && q && p[0] === q[0] && p[1] === q[1]);
  // The legend follows the pointer immediately. Leave a pause after the map has had a frame
  // to draw a preview, then paint only the newest value if the pointer has kept moving.
  const previewPause = 80;
  let mapBand = null, previewFrame = 0, previewTimer = 0;
  function stopBandPreview() {
    cancelAnimationFrame(previewFrame);
    clearTimeout(previewTimer);
    previewFrame = previewTimer = 0;
  }
  function paintBand() {
    if (same(band, mapBand)) return;
    mapBand = band;
    opts.onBand(band);
  }
  function queueBandPreview() {
    if (previewFrame || previewTimer || same(band, mapBand)) return;
    paintBand();
    previewFrame = requestAnimationFrame(() => {
      previewFrame = 0;
      previewTimer = setTimeout(() => {
        previewTimer = 0;
        queueBandPreview();
      }, previewPause);
    });
  }
  function setBand(b, preview = false) {
    if (!same(b, band)) {
      band = b;
      showBand();
    }
    if (preview) queueBandPreview();
    else {
      stopBandPreview();
      paintBand();
    }
  }

  function wireScale(el) {
    let dragFrom = null;
    let wasPinnedOnDown = false;
    let center = 0.5;
    const tAt = (e) => {
      const r = el.getBoundingClientRect();
      return Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width)));
    };
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      wasPinnedOnDown = bandPinned;
      dragFrom = tAt(e);
      bandPinned = true;
      setBand(normBand(dragFrom - HOVER_HALF / 2, dragFrom + HOVER_HALF / 2));
    });
    el.addEventListener("pointermove", (e) => {
      const t = tAt(e);
      center = t;
      if (dragFrom != null) {
        if (Math.abs(t - dragFrom) > 0.01) {
          bandPinned = true;
          setBand(normBand(dragFrom, t), true);
        }
      } else if (e.pointerType === "mouse" && !bandPinned) {
        // Near either end the band runs off the ramp, so "the top" includes values above the domain.
        let a = t - HOVER_HALF, b = t + HOVER_HALF;
        if (b > 0.96) b = 1;
        if (a < 0.04) a = 0;
        setBand(normBand(a, b), true);
      }
    });
    const end = (e) => {
      if (dragFrom == null) return;
      const t = tAt(e), from = dragFrom;
      const wasTap = Math.abs(t - from) <= 0.01;
      dragFrom = null;
      // Clicking or tapping without dragging clears an already-pinned highlight; first mouse click or a drag pins it.
      if (wasTap && (e.pointerType !== "mouse" || wasPinnedOnDown)) {
        bandPinned = false;
        setBand(null);
      } else setBand(wasTap ? band : normBand(from, t));
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", () => {
      dragFrom = null;
      setBand(band);
    });
    el.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse" && dragFrom == null && !bandPinned) setBand(null);
    });
    el.addEventListener("keydown", (e) => {
      const step = { ArrowRight: 0.05, ArrowUp: 0.05, ArrowLeft: -0.05, ArrowDown: -0.05 }[e.key];
      if (step) {
        e.preventDefault();
        if (!band) center = 0.5;
        center = Math.max(0, Math.min(1, center + step));
        bandPinned = true;
        setBand(normBand(center - HOVER_HALF, center + HOVER_HALF));
      } else if (e.key === "Escape" && band) {
        e.stopPropagation();
        center = 0.5;
        bandPinned = false;
        setBand(null);
      }
    });
    el.addEventListener("blur", () => {
      if (band && dragFrom == null && !bandPinned) setBand(null);
    });
  }

  window.addEventListener("resize", () => {
    drawHist();
    syncQuickScroll();
  });

  return {
    // Called by main whenever the lens changes (band is reset by main at the same time).
    render(lens, b = null) {
      stopBandPreview();
      mapBand = b;
      active = lens;
      band = b;
      if (!b) bandPinned = false;
      renderQuick();
      if (!picker.hidden) renderPicker();
      renderLegend();
      showBand();
    },
    refreshCatalogue() {
      for (const lens of lenses) byId.set(lens.id, lens);
      refreshRecent();
      renderQuick();
      if (!picker.hidden) renderPicker();
    },
    refreshSources() {
      const line = legend.querySelector(".src");
      if (active && line) line.outerHTML = sourceLine(active);
    },
    remember(id) {
      if (!byId.has(id) || recent.includes(id)) return;
      recent = [id, ...recent].slice(0, 3);
      saveRecent(recent);
      renderQuick();
    },
    openPicker,
    closePicker,
    clearBand() { bandPinned = false; setBand(null); },
    get pickerOpen() { return !picker.hidden; },
    get band() { return band; },
    get hasBand() { return Boolean(band); },
  };
}
