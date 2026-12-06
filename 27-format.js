// Number formats shared by every module. Missing data (null, undefined, NaN) always prints as NO_DATA, never as 0.
//
// Singapore's units (docs/DATA_CONTRACTS.md "Units and formats"): money is whole Singapore dollars (format "sgd",
// printed "S$"); distances are metres ("m"); shares are 0..1 fractions ("pct"); "signed" is a signed fraction
// (growth, may exceed 1); areas in km² or ha; years as numbers. formatValue(format, v) takes any `format` named in
// lenses.json, counties.json fields or nation.json.

export const NO_DATA = "–";

// A number, or NaN for no data (null, undefined, "", a boolean or anything that is not a number).
const toNum = (n) => (n == null || n === "" || typeof n === "boolean" ? NaN : typeof n === "number" ? n : Number(n));
const missing = (n) => Number.isNaN(toNum(n));
const MINUS = "−";
const NF_INT = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const nfDecCache = new Map();
function formatDec(n, d) {
  let fmt = nfDecCache.get(d);
  if (!fmt) {
    fmt = new Intl.NumberFormat("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
    nfDecCache.set(d, fmt);
  }
  return fmt.format(n);
}

export function compact(n) {
  if (missing(n)) return NO_DATA;
  n = toNum(n);
  const a = Math.abs(n);
  if (a >= 1e12) return (n / 1e12).toFixed(a >= 1e13 ? 1 : 2) + "T";
  if (a >= 1e9) return (n / 1e9).toFixed(a >= 1e11 ? 0 : 1) + "B";
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + "M";
  if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, "") + "K";
  return String(Math.round(n));
}

/** Singapore dollars, short: "S$635K", "S$1.2M", "S$850" (where usaciv printed "$1.2M"). */
export const sgdShort = (n) => (missing(n) ? NO_DATA : (toNum(n) < 0 ? MINUS : "") + "S$" + compact(Math.abs(toNum(n))));
/** Singapore dollars in full, with thousands separators: "S$7,770". */
export const sgd = (n) =>
  missing(n) ? NO_DATA : (toNum(n) < 0 ? MINUS : "") + "S$" + NF_INT.format(Math.round(Math.abs(toNum(n))));
// usaciv's names, kept for the modules that call them: the money is Singapore dollars now.
export const money = sgdShort;
export const dollars = sgd;

export const int = (n) => (missing(n) ? NO_DATA : NF_INT.format(Math.round(toNum(n))));
/** A number with `d` decimals and thousands separators: num(15147.2, 1) → "15,147.2". */
export const num = (n, d = 1) =>
  missing(n) ? NO_DATA : formatDec(toNum(n), d);
export const pct = (x, d = 1) => (missing(x) ? NO_DATA : (toNum(x) * 100).toFixed(d) + "%");
/** A share in whole percent; a small share that is not none reads "<1%", not "0%" (0.46% of workers is someone). */
export const pctWhole = (x) => (missing(x) ? NO_DATA : toNum(x) > 0 && toNum(x) < 0.005 ? "<1%" : pct(x, 0));

/** A signed fraction as a percentage: 3.83 → "+383%", -0.05 → "−5.0%", 0.1391 → "+13.9%" (d decimals; by default
 *  one below ±100%, none above). */
export function signed(x, d = null) {
  if (missing(x)) return NO_DATA;
  const p = toNum(x) * 100;
  const digits = d ?? (Math.abs(p) >= 99.95 ? 0 : 1);
  const t = Math.abs(p).toFixed(digits);
  if (Number(t) === 0) return `${t}%`;
  return `${p > 0 ? "+" : MINUS}${t}%`;
}

/** A signed integer count: +34,330, −1,210, 0. */
export function signedInt(n) {
  if (missing(n)) return NO_DATA;
  const r = Math.round(toNum(n));
  if (r === 0) return "0";
  return `${r > 0 ? "+" : MINUS}${NF_INT.format(Math.abs(r))}`;
}

export function signedCompact(n) {
  if (missing(n)) return NO_DATA;
  const r = Math.round(toNum(n));
  if (r === 0) return "0";
  return `${r > 0 ? "+" : MINUS}${compact(Math.abs(r))}`;
}

/** A distance in metres: "450 m", "1.2 km", "12 km". */
export function metres(m) {
  if (missing(m)) return NO_DATA;
  m = toNum(m);
  const r = Math.round(m);
  if (Math.abs(r) < 1000) return `${r} m`;
  const km = m / 1000;
  return `${Math.abs(km) < 9.95 ? km.toFixed(1) : NF_INT.format(Math.round(km))} km`;
}

/** An area in km²: "0.32 km²", "13.9 km²", "136 km²". */
export function km2(x) {
  if (missing(x)) return NO_DATA;
  x = toNum(x);
  const a = Math.abs(x);
  return `${x.toFixed(a < 1 ? 2 : a < 100 ? 1 : 0)} km²`;
}

/** An area in hectares: "0.8 ha", "82.4 ha", "15,147 ha". */
export const ha = (x) => (missing(x) ? NO_DATA : `${num(x, Math.abs(toNum(x)) < 1000 ? 1 : 0)} ha`);

/** Years (an age, a median age): 43.6 → "43.6". */
export const years = (x) => (missing(x) ? NO_DATA : toNum(x).toFixed(1));

/** Map units (10 m each, world.json unit_m) → metres. */
export const unitsToMetres = (u, unitM = 10) => (missing(u) ? null : toNum(u) * unitM);

/**
 * Any value by its data format: int | signed_int | float | pct | signed | sgd | m | km2 | ha | years | category | text.
 * opts: {short: compact numbers and money ("S$6.3K"), digits (float, pct, signed), categories (category lenses:
 * the value is an index into them)}. null → NO_DATA.
 */
export function formatValue(format, v, opts = {}) {
  if (v == null || (typeof v === "number" && Number.isNaN(v))) return NO_DATA;
  const { short = false, digits = null, categories = null } = opts;
  switch (format) {
    case "category": return categories?.[v]?.name ?? String(v);
    case "text": return String(v);
  }
  if (typeof v !== "number") return String(v);
  switch (format) {
    case "int": return short ? compact(v) : int(v);
    case "signed_int": return short ? signedCompact(v) : signedInt(v);
    case "float": return short && Math.abs(v) >= 1e4 ? compact(v) : num(v, digits ?? (Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2));
    case "pct": return pct(v, digits ?? 1);
    case "signed": return signed(v, digits);
    case "sgd": return short ? sgdShort(v) : sgd(v);
    case "m": return metres(v);
    case "km2": return km2(v);
    case "ha": return ha(v);
    case "years": return years(v);
    default: return short ? compact(v) : int(v);
  }
}

// --- estimates and lower bounds ----------------------------------------------------------------------------------
// A record's `estimated` and `lower_bound` arrays list field names or dotted paths ("median_age", "yields.science",
// a lens's "data" or "data.TN"); a listed path also covers everything under it ("census_counts" covers
// "census_counts.households"). The UI draws ≈ before an estimate and ≥ ("at least") before a lower bound, with the
// record's notes[path] as the explanation.

const covers = (list, path) =>
  Array.isArray(list) && path != null && list.some((p) => p === path || String(path).startsWith(p + "."));
export const isEstimated = (rec, path) => covers(rec?.estimated, path);
export const isLowerBound = (rec, path) => covers(rec?.lower_bound, path);

/** "≈ ≥" when both an estimate and a lower bound, "≥" for a lower bound, "≈" for an estimate, "" otherwise. */
export function mark(rec, path) {
  const est = isEstimated(rec, path), lb = isLowerBound(rec, path);
  return est && lb ? "≈ ≥" : lb ? "≥" : est ? "≈" : "";
}

/** `text` with its mark in front: marked(city, "yields.science", "12,749") → "≥ 12,749". */
export function marked(rec, path, text) {
  const m = mark(rec, path);
  return m && text !== NO_DATA ? `${m} ${text}` : text;
}

/** The record's note for a path, or for the nearest listed parent path ("yields.science", then "yields"); "". */
export function noteFor(rec, path) {
  const notes = rec?.notes;
  if (!notes || typeof notes !== "object" || path == null) return "";
  for (let p = String(path); p; p = p.includes(".") ? p.slice(0, p.lastIndexOf(".")) : "") {
    if (typeof notes[p] === "string" && notes[p]) return notes[p];
  }
  return "";
}

// --- yields and populations ----------------------------------------------------------------------------------------

/** A yield value for banners and bars: compact, with one decimal below 10 for hectares (Production). */
export function yieldValue(y, v) {
  if (missing(v)) return NO_DATA;
  v = toNum(v);
  if (y?.unit === "sgd") return sgdShort(v);
  if (y?.unit === "ha" && Math.abs(v) < 10 && v !== 0) return v.toFixed(1);
  return compact(v);
}

/**
 * A record's rank for `key` (its `ranks`, 1 = largest) with ties shown: the data files order equal figures by
 * population, so a figure that several places share (43 towns with no students) takes the best rank of its group and
 * `tied` counts the others. rows: every record ranked alongside it; value(rec) is the ranked figure (a yield by
 * default). {rank, tied}, or null without a rank.
 */
export function tiedRank(rows, rec, key, value = (r) => r?.yields?.[key]) {
  if (missing(rec?.ranks?.[key])) return null;
  const v = value(rec);
  let rank = toNum(rec.ranks[key]), tied = 0;
  for (const o of rows || []) {
    if (o === rec || missing(o?.ranks?.[key]) || value(o) !== v) continue;
    tied++;
    rank = Math.min(rank, toNum(o.ranks[key]));
  }
  return { rank, tied };
}
/** "#3", or "#9=" for a rank shared with others (joint ninth); "" without a rank. */
export const rankText = (t) => (t ? `#${t.rank}${t.tied ? "=" : ""}` : "");
/** For a tied rank (tiedRank): "shared with the other town that has the same figure", or "shared with the 42 other
 *  towns that have the same figure"; "" when no other place shares it. scope: the places ranked, plural. */
export function sharedWith(t, scope = "towns") {
  if (!t?.tied) return "";
  if (t.tied === 1) return `shared with the other ${scope.replace(/s$/, "")} that has the same figure`;
  return `shared with the ${t.tied} other ${scope} that have the same figure`;
}

/** A population, short: "296K", "5.4K", "850", "4.2M". Halves round up (1,950 is "2K": (1.95).toFixed(1) is "1.9"). */
export function popShort(n) {
  if (missing(n)) return NO_DATA;
  n = toNum(n);
  if (n >= 1e7) return Math.round(n / 1e6) + "M";
  if (n >= 1e6) return (Math.round(n / 1e5) / 10).toFixed(1) + "M";
  if (n >= 1e4) return Math.round(n / 1e3) + "K";
  if (n >= 1e3) return (Math.round(n / 100) / 10).toFixed(1).replace(/\.0$/, "") + "K";
  return String(Math.round(n));
}

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// --- touch wording -------------------------------------------------------------------------------------------------
// A touch screen has no hover and no click ("(hover: none)", the test the council, the Explorer and the legend make),
// so a hint written for a mouse reads in taps there. Elsewhere hints stay as written.

export const TOUCH = typeof matchMedia === "function" && matchMedia("(hover: none)").matches;

/** A hint in the words of the device in hand: on a touch screen "Hover a row to outline it; click to open it" reads
 *  "Tap a row to outline it and to open it", "hover or drag" reads "drag", and what only a mouse can do is left out
 *  (hovering the map, a hover-only note such as "(hover a value for its note)" or "(the tooltip gives the count)",
 *  Alt-click). */
export function tapText(s) {
  if (!TOUCH || !s) return s;
  return String(s)
    .replace(/\b([Hh])over or drag\b/g, (_, h) => (h === "H" ? "Drag" : "drag"))
    .replace(/\s*\((?:hover|Alt-click)\b[^()]*\)/g, "")
    .replace(/\s*\((?:the )?tooltip\b[^()]*\)/g, "")
    .replace(/;\s*hover the map\b[^.;]*/g, "")
    .replace(/\s*\bHover the map\b[^.;]*[.;]/g, "")
    .replace(/\b(?:Hover|Point at|Click)\b/g, "Tap")
    .replace(/\b(?:hover|click)\b/g, "tap")
    .replace(/[;,] tap (?:it )?to /g, " and to ");
}
