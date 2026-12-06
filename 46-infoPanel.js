// Shared building blocks for the town and region panels (both render into #city-panel): yield tiles ranked among
// the towns or the regions, rows compared with Singapore, residents' industries, and the panel shell.
//
// Honesty (docs/DATA_CONTRACTS.md): null is "no data", with the record's note beside it; a field or dotted path in
// the record's `estimated` list gets ≈ and one in `lower_bound` ≥ ("at least"), with notes[path] as the reason.
// Residents are SingStat's (June of the data year), the GHS figures are June 2025 and housing the last 12
// months, so every row says its date.
import { compact, esc, int, num, pct, signed, isEstimated, isLowerBound, noteFor, yieldValue, tiedRank, rankText, sharedWith, NO_DATA } from "../format.js";
import { icon, glyph } from "./icon.js";

// Industry → a "district" glyph: SVG icons i-<key> from icons.js; these emoji are only the fallback. The keys are
// GHS 2025's 15 industries (nation.json industries); "others" is agriculture, fishing, quarrying, utilities and
// sewerage & waste management.
export const DISTRICT_ICON = {
  manufacturing: "🏭", construction: "🏗️", trade: "🛍️", transportation: "🚢", accommodation: "🍽️",
  information: "📡", finance: "🏦", real_estate: "🏘️", professional: "🔬", admin: "🗂️",
  public_admin_education: "🏛️", health: "⚕️", arts: "🎭", other: "🔧", others: "🌾",
};

const panelEl = () => document.getElementById("city-panel");
const fin = Number.isFinite;

// Where focus goes back to when the panel on screen is closed from the keyboard (issue #38): where it was opened from.
// showPanel takes the control that had keyboard focus outside the panel (an advisor's list beside it); a pick in the
// search, a row of a national report and a panel's own button say it themselves (focusHeading, setWayBack,
// opensPanel). null: nothing to go back to (a link, the map), and focus goes to the search box, from which every panel
// can be opened.
let wayBack = null;

function focusWayBack(el) {
  const usable = (x) => Boolean(x?.isConnected && !x.disabled && x.getClientRects().length);
  const to = usable(el) ? el : document.getElementById("search-input");
  if (usable(to)) to.focus({ preventScroll: true });
}
const appData = () => (typeof window !== "undefined" ? window.__app?.data : null) || null;

/** A record's value at a dotted path ("yields.gold", "dwelling.hdb"), or undefined. */
export const at = (rec, path) => String(path).split(".").reduce((o, k) => (o == null ? undefined : o[k]), rec);

/** "≈", "≥" or "≈ ≥" (both: an estimate that is also known to leave a part out) for a record's path. */
export function markOf(rec, path) {
  const e = isEstimated(rec, path), b = isLowerBound(rec, path);
  return e && b ? "≈ ≥" : b ? "≥" : e ? "≈" : "";
}
/** `text` with the record's mark for `path` in front: "≥ 1,038,168" (a no-break space keeps them together). */
export function withMark(rec, path, text) {
  const m = markOf(rec, path);
  return m && text !== NO_DATA ? `${m} ${text}` : text;
}

/** The rule texts of cities.json (kind "city") or states.json ("state"): from the panel context, else the app. */
export function rulesFor(ctx, kind) {
  const file = kind === "state" ? ctx?.statesFile ?? appData()?.statesFile : ctx?.citiesFile ?? appData()?.citiesFile;
  return (file && typeof file.rules === "object" && file.rules) || {};
}

/** For each key, how many rows have a rank (a null value is not ranked): {food: 55, gold: 44, ...}. */
export function rankCounts(rows, keys) {
  const out = {};
  for (const k of keys) out[k] = (rows || []).filter((r) => fin(r?.ranks?.[k])).length;
  return out;
}

// "1 site", not "1 sites": the yields' units are plain plurals (sites, stalls, workers, students; ha stays).
const exactYield = (y, v) => {
  const n = y.unit === "ha" ? num(v, 1) : int(v);
  if (!y.unit) return n;
  return `${n} ${n === "1" ? y.unit.replace(/s$/, "") : y.unit}`;
};

/**
 * Yield tiles: value (with ≈ / ≥), the yield's name, its unit and, with `ranks`, "#3 of 44" (rank among the places
 * with a value; "#9= of 51" when other places have the same figure). opts: {ranks, rankOf: {key: count}, rows (the
 * places ranked, to find ties), scope: "towns" | "regions"}
 */
export function yieldGrid(nation, rec, { ranks = null, rankOf = {}, rows = null, scope = "towns" } = {}) {
  return (nation.yields || [])
    .map((y) => {
      const path = `yields.${y.key}`;
      const v = rec?.yields?.[y.key];
      const has = fin(v);
      const m = has ? markOf(rec, path) : "";
      const text = has ? `${m ? `<span class="mk">${esc(m)}</span> ` : ""}${esc(yieldValue(y, v))}` : NO_DATA;
      // the rank, with the places that share its figure (rows), or the plain published rank
      let t = null;
      if (rows) t = tiedRank(rows, rec, y.key);
      else if (fin(ranks?.[y.key])) t = { rank: ranks[y.key], tied: 0 };
      const of = rankOf[y.key];
      const rankTxt = has && t && of ? `${rankText(t)} of ${of}` : "";
      const shared = t?.tied ? `, ${sharedWith(t, scope)}` : "";
      const note = noteFor(rec, path);
      const tip = `${y.label}: ${has ? withMark(rec, path, exactYield(y, v)) : "no data"}.${
        rankTxt ? ` Rank ${t.rank} of the ${of} ${scope} with a figure (1 = largest)${shared}.` : ""}${note ? ` ${note}` : ""} ${y.description || ""}`;
      return `<div class="yield-tile${has ? "" : " nil"}" title="${esc(tip.trim())}">
        <div class="ico" style="color:${esc(y.color)}">${glyph(y, 20)}</div>
        <div class="val" style="color:${esc(y.color)}">${text}</div>
        <div class="lbl">${esc(y.label)}</div>
        <div class="unit">${esc(y.unit || "")}</div>
        ${rankTxt ? `<div class="rank">${esc(rankTxt)}</div>` : ""}</div>`;
    })
    .join("");
}

/** The notes behind the yield tiles (a null, ≈ or ≥ yield), as a short list under the grid. */
export function yieldNotes(nation, rec) {
  const items = (nation.yields || []).map((y) => {
    const path = `yields.${y.key}`;
    const note = noteFor(rec, path);
    if (!note) return "";
    const v = rec?.yields?.[y.key];
    const tag = fin(v) ? markOf(rec, path) : "no data";
    return `<li><b style="color:${esc(y.color)}">${esc(y.label)}</b>${tag ? ` <span class="tag">${esc(tag)}</span>` : ""} ${esc(note)}</li>`;
  }).filter(Boolean);
  return items.length ? `<ul class="cp-notes">${items.join("")}</ul>` : "";
}

/**
 * One "value ▲ SG value" row. spec: {ic, fb (emoji fallback), label, path (the same in the record and in
 * nation.json's nation), fmt, good (true: higher is better, false: lower is better, null: neutral), count (e.g.
 * "895 sales"), tip (the rule text, as the row's tooltip)}. A null value reads "no data" with the record's note under
 * it; so does a marked value that has a note. `seen` (a Set) shows each note once in a block of rows.
 */
export function statRow(rec, n, spec, seen = null) {
  const v = at(rec, spec.path);
  const has = fin(v);
  const txt = has ? withMark(rec, spec.path, spec.fmt(v)) : "no data";
  let cmp = "";
  const nv = n ? at(n, spec.path) : null;
  if (has && fin(nv) && nv !== 0) {
    const ratio = v / nv;
    const level = Math.abs(ratio - 1) < 0.03;
    // Within 3% of Singapore's value reads as level: no arrow colour.
    const cls = level || spec.good == null ? "" : (spec.good ? ratio >= 1 : ratio <= 1) ? "good" : "bad";
    const arrow = level ? "=" : ratio > 1 ? "▲" : "▼";
    const nTxt = withMark(n, spec.path, spec.fmt(nv));
    cmp = `<span class="cmp ${cls}" title="Singapore: ${esc(nTxt)}">${arrow} SG ${esc(nTxt)}</span>`;
  }
  let note = !has || markOf(rec, spec.path) ? noteFor(rec, spec.path) : "";
  if (note && seen) {
    if (seen.has(note)) note = "";
    else seen.add(note);
  }
  const count = has && spec.count ? `<span class="cnt">${esc(spec.count)}</span>` : "";
  return `<div class="stat-row${has ? "" : " nil"}"${spec.tip ? ` title="${esc(spec.tip)}"` : ""}><span class="sl">${icon(spec.ic, spec.fb, { size: 14 })}${esc(spec.label)}</span><span><b>${esc(txt)}</b>${count}${cmp}</span></div>${
    note ? `<div class="stat-note">${esc(note)}</div>` : ""}`;
}

const money = (v) => `S$${Math.round(v).toLocaleString("en-US")}`;
const share = (v) => pct(v, 1);
const housingCount = (o, key, what) => {
  const c = o?.housing_n?.[key];
  return fin(c) ? `${int(c)} ${what}${c === 1 ? "" : "s"}` : "";
};

// A block of rows. When none of them has a value (a town without residents, or without sales), its notes are shown
// once each instead of a column of "no data".
function rowBlock(o, n, specs) {
  if (specs.every((s) => !fin(at(o, s.path)))) {
    const notes = [...new Set(specs.map((s) => noteFor(o, s.path)).filter(Boolean))];
    return notes.length ? notes.map((t) => `<p class="cp-note">${esc(t)}</p>`).join("") : `<p class="cp-note">No data.</p>`;
  }
  const seen = new Set();
  return specs.map((s) => statRow(o, n, s, seen)).join("");
}

/** Residents' figures of June of the data year (SingStat): median age (≈), aged 65+, where they live. */
export function residentRows(o, n, rules = {}) {
  return rowBlock(o, n, [
    { ic: "l-age", fb: "🎂", label: "Median age", path: "median_age", fmt: (v) => `${v.toFixed(1)} years`, good: null, tip: rules.median_age },
    { ic: "l-elderly", fb: "👵", label: "Aged 65 and over", path: "share_65", fmt: share, good: null, tip: rules.share_65 },
    { ic: "l-home", fb: "🏢", label: "Live in HDB flats", path: "dwelling.hdb", fmt: share, good: null, tip: rules.dwelling },
    { ic: "l-dwelling", fb: "🏙️", label: "Live in condos & apartments", path: "dwelling.condo", fmt: share, good: null, tip: rules.dwelling },
  ]);
}

/** GHS 2025 figures by where residents live: unemployment, household income (work & market, ≈), degrees, tenure & households. */
export function censusRows(o, n, rules = {}) {
  return rowBlock(o, n, [
    { ic: "unemployment", fb: "😐", label: "Unemployment", path: "unemployment", fmt: share, good: false, tip: rules.unemployment },
    { ic: "l-income", fb: "💵", label: "Household income (work)", path: "median_income", fmt: money, good: true, tip: rules.median_income },
    { ic: "l-income", fb: "💰", label: "Household income (market)", path: "median_market_income", fmt: money, good: true, tip: rules.median_market_income },
    { ic: "l-degrees", fb: "🎓", label: "University degree", path: "education.university", fmt: share, good: null, tip: rules.education },
    { ic: "l-homeownership", fb: "🔑", label: "Homeownership", path: "homeownership", fmt: share, good: null, tip: rules.homeownership },
    { ic: "pop", fb: "👤", label: "No family nucleus", path: "living_alone_share", fmt: share, good: null, tip: rules.living_alone_share },
  ]);
}

/** Housing, last 12 months: HDB & private prices, leases, rents and freehold share. */
export function housingRows(o, n, rules = {}) {
  return rowBlock(o, n, [
    { ic: "l-home", fb: "🏠", label: "HDB resale price", path: "home_value", fmt: money, good: null, tip: rules.home_value, count: housingCount(o, "hdb_resale", "sale") },
    { ic: "l-home", fb: "🏠", label: "HDB resale, per m²", path: "hdb_price_sqm", fmt: money, good: null, tip: rules.hdb_price_sqm },
    { ic: "l-hdb-lease", fb: "⏳", label: "HDB remaining lease", path: "hdb_lease_years", fmt: (v) => `${Math.round(v)} years`, good: null, tip: rules.hdb_lease_years },
    { ic: "l-homeownership", fb: "🔑", label: "HDB rent, a month", path: "median_rent", fmt: money, good: null, tip: rules.median_rent, count: housingCount(o, "hdb_rental", "approval") },
    { ic: "l-private-price", fb: "🏙️", label: "Private flats, per ft²", path: "private_psf", fmt: money, good: null, tip: rules.private_psf, count: housingCount(o, "private_strata", "sale") },
    { ic: "l-private-resale", fb: "🏢", label: "Private resale, per ft²", path: "private_resale_psf", fmt: money, good: null, tip: rules.private_resale_psf, count: housingCount(o, "private_resale", "resale") },
    { ic: "l-private-rent", fb: "🗝️", label: "Private rent, a month", path: "private_rent", fmt: money, good: null, tip: rules.private_rent, count: housingCount(o, "private_rental", "lease") },
    { ic: "l-freehold", fb: "📜", label: "Freehold private share", path: "private_freehold_share", fmt: share, good: null, tip: rules.private_freehold_share },
  ]);
}

const sumObj = (obj) => Object.values(obj || {}).reduce((a, v) => a + (fin(v) ? v : 0), 0);

// Employed residents by industry, where they live (GHS 2025), with specialisation badges against Singapore.
// limit = max rows (0 = all). Empty when the record has no GHS 2025 resident industries.
export function industries(o, nation, limit = 0) {
  const n = nation.nation || {};
  const total = o?.employed;
  const nTotal = n.employed;
  if (!o?.jobs || !(total > 0)) return "";
  let rows = Object.entries(o.jobs)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);
  if (limit) rows = rows.slice(0, limit);
  if (!rows.length) return "";
  const maxShare = rows[0][1] / total;
  return rows
    .map(([k, v]) => {
      const s = v / total;
      const nShare = nTotal > 0 && fin(n.jobs?.[k]) ? n.jobs[k] / nTotal : null;
      const lq = nShare > 0 ? s / nShare : null;
      const tip = nShare != null ? `${pct(s)} of these employed residents, against ${pct(nShare)} in Singapore (GHS 2025)` : "";
      const badge = lq == null ? "" : lq >= 1.3 ? `<span class="lq hi" title="${esc(tip)}">×${lq.toFixed(1)}</span>`
        : lq <= 0.6 ? `<span class="lq lo" title="${esc(tip)}">×${lq.toFixed(1)}</span>` : "";
      const cntTxt = withMark(o, "jobs", compact(v));
      const sharePfx = cntTxt.includes("≥") || cntTxt.includes("≈") ? "≈" : "";
      return `<div class="ind"><span aria-hidden="true">${icon(`i-${k}`, DISTRICT_ICON[k] || "•")}</span>
        <span>${esc(nation.industries?.[k] || k)}${badge}</span><span class="n">${cntTxt} · ${sharePfx}${pct(s, 0)}</span>
        <div class="bar"><i style="width:${(s / maxShare) * 100}%;background:${lq != null && lq >= 1.3 ? "#9fd76a" : "#c9a45c"}"></i></div></div>`;
    })
    .join("");
}

// Employed residents by industry, counted at their workplace (GHS 2025 table C020150), compared with the national total.
export function workplaceIndustries(o, nation, limit = 0) {
  const n = nation.nation || {};
  const total = fin(o?.yields?.gold) && o.yields.gold > 0 ? o.yields.gold : sumObj(o?.workplace_jobs);
  const nTotal = fin(n.yields?.gold) && n.yields.gold > 0 ? n.yields.gold : sumObj(n.workplace_jobs);
  if (!o?.workplace_jobs || !(total > 0)) return "";
  let rows = Object.entries(o.workplace_jobs)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1]);
  if (limit) rows = rows.slice(0, limit);
  if (!rows.length) return "";
  const maxShare = rows[0][1] / total;
  return rows
    .map(([k, v]) => {
      const s = v / total;
      const nShare = nTotal > 0 && fin(n.workplace_jobs?.[k]) ? n.workplace_jobs[k] / nTotal : null;
      const lq = nShare > 0 ? s / nShare : null;
      const tip = nShare != null ? `${pct(s)} of residents working here, against ${pct(nShare)} of employed residents nationally (GHS 2025)` : "";
      const badge = lq == null ? "" : lq >= 1.3 ? `<span class="lq hi" title="${esc(tip)}">×${lq.toFixed(1)}</span>`
        : lq <= 0.6 ? `<span class="lq lo" title="${esc(tip)}">×${lq.toFixed(1)}</span>` : "";
      const cntTxt = withMark(o, "workplace_jobs", compact(v));
      const sharePfx = cntTxt.includes("≥") || cntTxt.includes("≈") ? "≈" : "";
      return `<div class="ind"><span aria-hidden="true">${icon(`i-${k}`, DISTRICT_ICON[k] || "•")}</span>
        <span>${esc(nation.industries?.[k] || k)}${badge}</span><span class="n">${cntTxt} · ${sharePfx}${pct(s, 0)}</span>
        <div class="bar"><i style="width:${Math.min(100, (s / maxShare) * 100)}%;background:${lq != null && lq >= 1.3 ? "#9fd76a" : "#c9a45c"}"></i></div></div>`;
    })
    .join("");
}

/** Industry section for town or region panels: switches between residents ("Live here") and workplaces ("Work here"). */
export function industrySection(o, nation, { limit = 0, liveNote = "", workNote = "" } = {}) {
  const live = industries(o, nation, limit);
  const work = workplaceIndustries(o, nation, limit);
  if (!live && !work) return null;
  const lSrc = liveNote || "Employed residents by industry, counted where they live (GHS 2025). Green ×N = N× Singapore's share.";
  const wSrc = workNote || "Employed residents by industry, counted at their workplace here (GHS 2025). Green ×N = N× Singapore's share.";
  if (live && work) {
    return {
      title: limit ? "Top industries · GHS 2025" : "Industries · GHS 2025",
      html: `<div class="cp-seg" role="group" aria-label="Counted by">
        <button type="button" data-ind-mode="live" aria-pressed="true">Live here</button>
        <button type="button" data-ind-mode="work" aria-pressed="false">Work here</button>
      </div>
      <div data-ind-pane="live">${live}<p class="cp-src">${esc(lSrc)}</p></div>
      <div data-ind-pane="work" hidden>${work}<p class="cp-src">${esc(wSrc)}</p></div>`,
    };
  }
  if (work) {
    return {
      title: limit ? "Top industries · jobs here" : "Industries · jobs in this town",
      html: `${work}<p class="cp-src">${esc(wSrc)}</p>`,
    };
  }
  return {
    title: limit ? "Top industries · where residents work" : "Industries · where residents work",
    html: `${live}<p class="cp-src">${esc(lSrc)}</p>`,
  };
}

export function wireIndustryToggle(panel) {
  const btns = panel.querySelectorAll("[data-ind-mode]");
  if (!btns.length) return;
  btns.forEach((b) => {
    b.onclick = () => {
      const mode = b.dataset.indMode;
      btns.forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      panel.querySelectorAll("[data-ind-pane]").forEach((p) => { p.hidden = p.dataset.indPane !== mode; });
    };
  });
}

// " · ▲ 3.4% since 2020" from growth / growth_years, compared with Singapore in the tooltip. A null growth (a town
// with fewer than 1,000 residents in 2020) reads "growth: no figure", with its note as the tooltip.
export function growthSpan(o, n = null) {
  const yrs = Array.isArray(o?.growth_years) && o.growth_years.length === 2 ? o.growth_years : null;
  if (!fin(o?.growth)) {
    const note = noteFor(o, "growth");
    const added = fin(o?.pop_change) ? o.pop_change : (fin(o?.population) && fin(o?.pop_series?.["2020"]) ? o.population - o.pop_series["2020"] : null);
    if (o?.new_estate || (fin(added) && added >= 2000)) {
      const tip = note || `New estate built since June ${yrs?.[0] ?? 2020}${fin(added) && added > 0 ? `: +${int(added)} residents` : ""}`;
      return ` · <span class="growth good" title="${esc(tip)}">New estate${fin(added) && added > 0 ? ` (+${int(added)})` : ""}</span>`;
    }
    return note ? ` · <span class="growth nil" title="${esc(note)}">growth: no figure</span>` : "";
  }
  const period = yrs ? `, June ${yrs[0]} to June ${yrs[1]}` : "";
  const sg = fin(n?.growth) ? ` (Singapore ${signed(n.growth)})` : "";
  const tip = `Change in residents${period} (SingStat): ${signed(o.growth)}${sg}`;
  const cls = o.growth >= 0 ? "good" : "bad";
  return ` · <span class="growth ${cls}" title="${esc(tip)}">${o.growth >= 0 ? "▲" : "▼"} ${(Math.abs(o.growth) * 100).toFixed(1)}%${
    yrs ? ` <span class="since">since ${yrs[0]}</span>` : ""}</span>`;
}

/**
 * The head's people lines: residents (June of the data year) with their growth, and the GHS 2025 employed
 * residents as a share of residents aged 15+ (the same year's base, never the latest population).
 */
export function popLine(o, n = null) {
  const yr = Array.isArray(o?.growth_years) ? o.growth_years[1] : null;
  const pop = o?.population;
  const main = `<div class="cp-pop">${icon("pop", "👥", { size: 16 })} <b>${fin(pop) ? int(pop) : NO_DATA}</b> residents${yr ? `, June ${yr}` : ""}${growthSpan(o, n)}</div>`;
  const notes = [noteFor(o, "population"), fin(o?.growth) ? "" : noteFor(o, "growth")].filter(Boolean);
  let emp = "";
  if (fin(o?.employed)) {
    const base = o.census_counts?.residents_15_plus;
    const s = base > 0 ? o.employed / base : null;
    const empTxt = withMark(o, "employed", int(o.employed));
    const empPfx = empTxt.includes("≥") || empTxt.includes("≈") ? "≈" : "";
    emp = `<div class="cp-emp">${icon("unemployment", "💼", { size: 14 })}<span>${esc(empTxt)} employed residents, June 2025${
      s != null ? ` · ${empPfx}${pct(s, 1)} of residents aged 15+` : ""}</span></div>`;
  }
  return main + emp + notes.map((t) => `<div class="cp-note">${esc(t)}</div>`).join("");
}

/**
 * Fill and show the panel.
 * spec: {kind: "city"|"state"|"constituency", kindLabel, stripe, title, titleHtml, sub, headExtra, sections: [{title, html}], foot,
 *        onClose, onPedia, wire(panel)}
 */
export function showPanel(spec) {
  const panel = panelEl();
  const active = document.activeElement;
  wayBack = active && active !== document.body && !panel.contains(active) && active.matches(":focus-visible") ? active : null;
  const kindLabel = spec.kindLabel || (spec.kind === "state" ? "Region" : "Town");
  panel.dataset.kind = spec.kind;
  panel.setAttribute("aria-label", `${{ state: "Region", city: "Town" }[spec.kind] ?? kindLabel}: ${spec.title}`);
  panel.innerHTML = `
    <div class="sheet-grip" aria-hidden="true"></div>
    <div class="cp-head">
      <div class="stripe" style="background:${spec.stripe}"></div>
      <button class="icon-btn cp-close" aria-label="Close panel (Esc)" title="Close (Esc)">${icon("close", "✕", { size: 13 })}</button>
      <div class="cp-kind">${esc(kindLabel)}</div>
      <h2 class="cp-name" tabindex="-1">${spec.titleHtml ?? esc(spec.title)}</h2>
      ${spec.sub ? `<div class="cp-full">${spec.sub}</div>` : ""}
      ${spec.headExtra || ""}
    </div>
    ${spec.sections.filter(Boolean).map((s) => `<section class="cp-section"><h3>${s.title}</h3>${s.html}</section>`).join("")}
    <div class="cp-foot">${spec.foot || ""} <a href="#" data-pedia>Almanac ›</a></div>`;
  panel.hidden = false;
  panel.scrollTop = 0;
  panel.classList.remove("dragging-sheet");
  panel.style.transform = "";
  document.body.classList.add("panel-open");
  // From the keyboard (Enter or Space: a click with no pointer), focus goes back to where the panel was opened from.
  panel.querySelector(".cp-close").onclick = (e) => (e.detail === 0 ? closeToWayBack(spec.onClose) : spec.onClose());
  panel.querySelector("[data-pedia]").onclick = (e) => {
    e.preventDefault();
    spec.onPedia?.();
  };
  spec.wire?.(panel);
}

export function hidePanel() {
  const panel = panelEl();
  panel.hidden = true;
  panel.innerHTML = "";
  delete panel.dataset.kind;
  document.body.classList.remove("panel-open");
  wayBack = null;
}

/**
 * Give focus to the heading of the panel on screen, if one is, so that the next Tab goes on in that panel. `from`, when
 * given, is where a close from the keyboard takes focus back to (null: the search box).
 */
export function focusHeading(from) {
  const panel = panelEl();
  if (panel.hidden) return;
  if (from !== undefined) wayBack = from;
  panel.querySelector(".cp-name")?.focus({ preventScroll: true });
}

/** Where a close from the keyboard takes focus back to from the panel on screen (null: the search box). */
export function setWayBack(el) {
  if (!panelEl().hidden) wayBack = el ?? null;
}

/**
 * Close the panel on screen through `close()` and, once it is gone, give focus back to where the panel was opened from,
 * or to the search box when that is gone too: for a close from the keyboard (Esc with focus in the panel, Enter or
 * Space on its close button), so that focus is not left on the page's body (issue #38).
 */
export function closeToWayBack(close) {
  const back = wayBack;
  close();
  if (panelEl().hidden) focusWayBack(back);
}

/**
 * Make a button of the panel open another panel in its place (a town, a region or a constituency) through `open()`.
 * The pressed button goes with the panel it was in, so a press from the keyboard (Enter or Space: a click with no
 * pointer) takes focus to the heading of the panel it opened, as a pick in the search does (issue #38). A press with a
 * mouse or a finger leaves focus as it is. Either way the new panel goes back where this one would have.
 */
export function opensPanel(button, open) {
  button.onclick = (e) => {
    const from = wayBack;
    open();
    if (button.isConnected) return; // nothing took this panel's place
    setWayBack(from);
    if (e.detail === 0) focusHeading();
  };
}

// Bottom-sheet swipe-down to close (phones). Installed once.
// The grip always pulls the sheet down. The head has no touch-action of its own (css/style.css), so a finger on it
// scrolls the sheet like anywhere else, and at the top its first move tells a pull from a scroll: a move down is a
// pull, whose touch moves are cancelled so that the browser does not take them for a scroll; a move up is left to
// the browser.
export function installSheetSwipe(onClose) {
  const panel = panelEl();
  const phone = () => matchMedia("(max-width: 700px)").matches;
  let start = null, headTouch = null;
  panel.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" || !phone()) return;
    // From the grip, or from anywhere else while the sheet is scrolled to the top.
    const fromGrip = e.target.closest(".sheet-grip");
    if (!fromGrip && panel.scrollTop > 0) return;
    if (e.target.closest("button, a, input")) return;
    start = { y: e.clientY, id: e.pointerId, dy: 0, grip: !!fromGrip };
  });
  panel.addEventListener("touchstart", (e) => {
    headTouch = null;
    if (e.touches.length !== 1 || !phone() || panel.scrollTop > 0) return;
    const t = e.target;
    if (!t.closest?.(".cp-head") || t.closest("button, a, input")) return;
    headTouch = { y: e.touches[0].clientY, pull: null }; // pull: undecided until the first move
  }, { passive: true });
  panel.addEventListener("touchmove", (e) => {
    if (!headTouch) return;
    if (headTouch.pull === null) {
      if (e.touches.length !== 1) headTouch.pull = false; // a second finger: never a pull
      else if (e.touches[0].clientY !== headTouch.y) headTouch.pull = e.touches[0].clientY > headTouch.y;
    }
    if (headTouch.pull && e.cancelable) e.preventDefault();
  }, { passive: false });
  panel.addEventListener("pointermove", (e) => {
    if (!start || e.pointerId !== start.id) return;
    start.dy = Math.max(0, e.clientY - start.y);
    if (start.dy > 6 && (start.grip || panel.scrollTop <= 0)) {
      panel.classList.add("dragging-sheet");
      panel.style.transform = `translateY(${start.dy}px)`;
    }
  });
  const end = (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dy = start.dy;
    start = null;
    panel.classList.remove("dragging-sheet");
    panel.style.transform = "";
    if (dy > 80) onClose();
  };
  panel.addEventListener("pointerup", end);
  panel.addEventListener("pointercancel", end);
}
