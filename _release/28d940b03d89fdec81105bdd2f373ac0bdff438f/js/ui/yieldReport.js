// Top-bar reports: click a national stat (population, a yield, unemployment) for a dropdown with its definition,
// where the total lies (towns, what lies in no town, the regions) and region / town leaderboards.
//
// The first half is pure data (statDefs, buildReport): plain objects from nation.json, states.json, cities.json and
// lenses.json, no DOM, so it is easy to check from the console (`window.__app.reports`). The second half renders.
// Every figure is read from the files: a yield's recipe is nation.json yields[].description, quoted; its total,
// in_towns, outside_towns and towns_with_data say how much of it lies in the towns. Gold counts workers by
// workplace, never money; ≈ and ≥ follow each record's `estimated` and `lower_bound` lists.
import { esc, int, num, pct, signed, signedInt, signedCompact, isEstimated, isLowerBound } from "../format.js";
import { icon, glyph } from "./icon.js";

const TOP = 8;
// A related map lens for each report (shown only when lenses.json has it). These are related measures, not the
// report's own total, and the button says so.
const LENS_FOR = { population: "density", food: "hawker", production: "landuse", gold: "income", science: "degrees", unemployment: "income" };
// The advisor dashboard (ext/advisors) that explores each report further; `industry` preselects the Economy
// advisor's specialisation ranking (a GHS 2025 industry key). Buttons show only when the advisors extension is
// installed; an advisor it does not have opens its council instead.
const ADVISOR_FOR = {
  population: [{ id: "people", label: "People" }],
  gold: [{ id: "economy", label: "Economy" }],
  food: [{ id: "economy", label: "Economy (accommodation & food)", industry: "accommodation" }],
  production: [{ id: "economy", label: "Economy (manufacturing)", industry: "manufacturing" }, { id: "energy", label: "Utilities" }],
  science: [{ id: "knowledge", label: "Knowledge" }],
  culture: [{ id: "culture", label: "Culture & Faith" }],
  unemployment: [{ id: "prosperity", label: "Prosperity & Housing" }],
};
const advisorApp = () => (typeof window !== "undefined" && window.__app?.hasMode?.("advisor") ? window.__app : null);

const fin = Number.isFinite;
const ratio = (a, b) => (fin(a) && fin(b) && b > 0 ? a / b : null);
export const signedPct = (g, d = 1) => (fin(g) ? signed(g, d) : "–");

// "≈", "≥" or "≈ ≥" for a record's dotted path (both: an estimate that is also known to leave a part out).
function markOf(rec, path) {
  const e = isEstimated(rec, path), b = isLowerBound(rec, path);
  return e && b ? "≈ ≥" : b ? "≥" : e ? "≈" : "";
}
const withMark = (m, text) => (m && text !== "–" ? `${m} ${text}` : text);

// Counts to three significant figures (leaderboards: 1.12M vs 1.11M rather than 1.1M twice).
export function count3(n) {
  if (!fin(n)) return "–";
  const a = Math.abs(n);
  const sig = (d, unit) => (n / d).toFixed(a / d >= 100 ? 0 : a / d >= 10 ? 1 : 2) + unit;
  if (a >= 1e12) return sig(1e12, "T");
  if (a >= 1e9) return sig(1e9, "B");
  if (a >= 1e6) return sig(1e6, "M");
  if (a >= 1e4) return sig(1e3, "K");
  return int(n);
}

// A stat's value: "rate" → %, "ha" → hectares with one decimal below 1,000, anything else a whole count.
export function fmtStat(def, v, { short = false } = {}) {
  if (!fin(v)) return "–";
  if (def.unit === "rate") return pct(v, 1);
  if (def.unit === "ha") return num(v, Math.abs(v) < 1000 || !short ? 1 : 0);
  return short ? count3(v) : int(v);
}

/**
 * Why a nation.json yield's parts (in the towns, and each part in no town) do not add up to its total, or "": each
 * town's hectares are rounded to 0.1, and a source's own parts need not add up exactly to its total. fmt(v) prints a
 * value of the yield.
 */
export function yieldPartsNote(y, fmt) {
  if (!fin(y?.in_towns) || !fin(y?.total)) return "";
  const parts = (y.outside_towns || []).reduce((s, o) => s + (fin(o.value) ? o.value : 0), y.in_towns);
  if (Math.round((parts - y.total) * 10) === 0) return "";
  const unit = y.unit ? ` ${y.unit}` : "";
  return `The parts add up to ${fmt(parts)}${unit}, not ${fmt(y.total)}${unit}: ${y.unit === "ha"
    ? "each figure is rounded to 0.1 ha" : "each figure is as its source publishes it, and the source's parts do not add up exactly to its total"}.`;
}

// Every top-bar stat in display order: population, the yields from nation.json, unemployment. `rules` = cities.json
// rules (their texts are the definitions of population and unemployment).
export function statDefs(nation, rules = null) {
  const n = nation?.nation || {};
  const yields = (nation?.yields || []).map((y) => ({
    key: y.key,
    label: y.label,
    name: y.label,
    color: y.color,
    yield: y,
    unit: y.unit,
    description: y.description || "",
    source: y.vintage || nation.vintage || "",
    value: n.yields?.[y.key] ?? y.total ?? null,
  }));
  return [
    {
      key: "population", label: "Population", name: "Population", color: "#e8dcc0", iconId: "pop", emoji: "👥", unit: "residents",
      description: rules?.population || "", source: nation?.vintages?.population || nation?.vintage || "", value: n.population ?? null,
    },
    ...yields,
    {
      key: "unemployment", label: "Unemployment", name: "Unemployment rate", color: "#e8dcc0", iconId: "unemployment", emoji: "😐",
      unit: "rate", description: rules?.unemployment || "", source: nation?.vintages?.census || "", value: n.unemployment ?? null,
    },
  ];
}

// Places the leaderboards rank: regions (index into states.json = world.json states) and towns.
function areas(states, cities) {
  const regions = (Array.isArray(states) ? states : [])
    .map((o, i) => (o ? { kind: "state", ref: i, name: o.name || o.abbr || "?", sub: "", o } : null))
    .filter(Boolean);
  const towns = (Array.isArray(cities) ? cities : [])
    .filter(Boolean)
    .map((c) => ({ kind: "city", ref: c.id, name: c.name, sub: (c.states || []).join(", "), o: c }));
  return { regions, towns };
}

// Top TOP rows by valueOf(o); null values are skipped. opts: {asc, fmt, exact (full text for the row's tooltip),
// path (a dotted path whose ≈ / ≥ mark the row shows), subOf}
function rank(list, valueOf, { asc = false, fmt = count3, exact = int, path = null, subOf = null } = {}) {
  const ordered = list
    .map((r) => ({ r, v: valueOf(r.o) }))
    .filter((x) => fin(x.v))
    .sort((a, b) => (asc ? a.v - b.v : b.v - a.v));
  let place = 0;
  return ordered.slice(0, TOP)
    .map(({ r, v }, i) => {
      if (i === 0 || ordered[i - 1].v !== v) place = i + 1;
      const tied = place < i + 1 || ordered[i + 1]?.v === v;
      const m = path ? markOf(r.o, path) : "";
      return {
        rank: place, tied, kind: r.kind, ref: r.ref, name: r.name, sub: subOf ? subOf(r.o) : r.sub, value: v,
        text: withMark(m, fmt(v)), exact: exact ? withMark(m, exact(v)) : "",
      };
    });
}

// Sorted [{r, v}] of every place with a value (for extremes and medians).
function sorted(list, valueOf) {
  return list
    .map((r) => ({ r, v: valueOf(r.o) }))
    .filter((x) => fin(x.v))
    .sort((a, b) => b.v - a.v);
}

/**
 * The report for one stat, as plain data:
 * {key, def, total, totalText, unit, context: [str], definition, source,
 *  breakdown: {title, note, groups: [{title, rows: [{label, full, iconId, emoji, value, text, sub, tone, strong}]}],
 *              collapseAfter} | null,
 *  boards: {note, modes: [{id, label, hint, regions: [row], towns: [row]}]},   row: {rank, kind, ref, name, sub, value, text}
 *  lens: {id, name, unit, vintage} | null}
 */
export function buildReport(key, { nation, states, cities, lenses, rules = null } = {}) {
  const def = statDefs(nation, rules).find((d) => d.key === key);
  if (!def) return null;
  const n = nation.nation || {};
  const { regions, towns } = areas(states, cities);
  const rep = {
    key, def, total: def.value, totalText: fmtStat(def, def.value), unit: def.unit === "rate" ? "" : def.unit || "",
    context: [], definition: def.description, source: def.source, breakdown: null, boards: { note: "", modes: [] }, lens: null,
  };
  const lensId = LENS_FOR[key];
  const lens = lensId && Array.isArray(lenses) ? lenses.find((l) => l.id === lensId) : null;
  if (lens) rep.lens = { id: lens.id, name: lens.name || lens.id, unit: lens.unit || "", vintage: lens.vintage || "" };

  if (key === "population") reportPopulation(rep, nation, n, regions, towns);
  else if (key === "unemployment") reportUnemployment(rep, n, regions, towns);
  else reportYield(rep, def, nation, regions, towns);
  return rep;
}

function reportPopulation(rep, nation, n, regions, towns) {
  const yrs = Array.isArray(n.growth_years) && n.growth_years.length === 2 ? n.growth_years : null;
  if (nation.year) rep.context.push(`Citizens and permanent residents, June ${nation.year} (SingStat)`);
  if (fin(n.growth)) rep.context.push(`${signedPct(n.growth)}${yrs ? ` since June ${yrs[0]}` : ""}`);
  const tp = n.total_population;
  if (tp && fin(tp.total)) {
    const bits = [
      fin(tp.citizens) ? `${int(tp.citizens)} citizens` : "",
      fin(tp.permanent_residents) ? `${int(tp.permanent_residents)} PRs` : "",
      fin(tp.non_residents) ? `${int(tp.non_residents)} non-residents` : "",
      fin(tp.growth) ? signedPct(tp.growth) : "",
    ].filter(Boolean).join(", ");
    rep.context.push(`${int(tp.total)} total population (${bits})`);
  }
  const emp = ratio(n.employed, n.census_counts?.residents_15_plus);
  if (emp != null) rep.context.push(`${int(n.employed)} employed in June 2025 (GHS 2025), ${pct(emp)} of residents aged 15+`);
  // Singapore's own note on its total (the towns' rule speaks of towns, not of the nation).
  if (n.notes?.population) rep.definition = n.notes.population;

  const g = (o) => o.growth;
  const popChangeOf = (o) => (fin(o?.pop_change)
    ? o.pop_change
    : fin(o?.population) && fin(o?.pop_series?.["2020"]) ? o.population - o.pop_series["2020"] : null);
  const row = (x) => ({ label: x.r.name, sub: x.r.kind === "city" ? x.r.sub : "", value: x.v, text: signedPct(x.v), tone: x.v >= 0 ? "good" : "bad" });
  const groups = [];
  if (fin(n.growth)) groups.push({ rows: [{ label: "Singapore", value: n.growth, text: signedPct(n.growth), tone: n.growth >= 0 ? "good" : "bad", strong: true }] });
  const extremes = (list, what) => {
    if (list.length < 2) return;
    const k = Math.min(3, Math.floor(list.length / 2));
    const top = list.slice(0, k), bottom = list.slice(-k).reverse();
    groups.push({ title: `Fastest-growing ${what}`, scaleKey: what, rows: top.map(row) });
    groups.push({ title: bottom.every((x) => x.v < 0) ? `Shrinking ${what}` : `Slowest-growing ${what}`, scaleKey: what, rows: bottom.map(row) });
  };
  extremes(sorted(regions, g), "regions");
  const tg = sorted(towns, g);
  extremes(tg, "towns");
  const addedTowns = sorted(towns, popChangeOf).filter((x) => x.v > 0).slice(0, 3);
  if (addedTowns.length) {
    groups.push({
      title: "Most residents added",
      rows: addedTowns.map((x) => ({
        label: x.r.name,
        sub: x.r.o?.new_estate ? "New estate" : x.r.sub,
        value: x.v,
        text: signedInt(x.v),
        tone: "good",
      })),
    });
  }
  const noGrowth = towns.length - tg.length;
  if (groups.length) {
    rep.breakdown = {
      title: yrs ? `Change in residents, June ${yrs[0]} to June ${yrs[1]}` : "Change in residents", groups,
      note: noGrowth > 0 ? `${int(noGrowth)} towns have no percentage growth figure (fewer than 1,000 residents in June ${yrs ? yrs[0] : 2020}); "Most residents added" includes new estates.` : "",
    };
  }
  const checks = n.population_checks || {};
  if (fin(checks.sum_of_towns) && fin(checks.published_total) && checks.sum_of_towns !== checks.published_total) {
    rep.boards.note = `The towns and regions add up to ${int(checks.sum_of_towns)}, not ${int(checks.published_total)}: SingStat rounds each figure to 10.`;
  }

  rep.boards.modes = [
    { id: "abs", label: "Largest", regions: rank(regions, (o) => o.population), towns: rank(towns, (o) => o.population) },
    {
      id: "added", label: "Most added", hint: `Net change in residents${yrs ? ` from June ${yrs[0]} to June ${yrs[1]}` : ""}; includes new estates.`,
      regions: rank(regions, popChangeOf, { fmt: signedCompact, exact: signedInt }),
      towns: rank(towns, popChangeOf, { fmt: signedCompact, exact: signedInt, subOf: (c) => (c?.new_estate ? "New estate" : (c?.states || []).join(", ")) }),
    },
    {
      id: "rel", label: "Fastest growing", hint: `Percentage change in residents${yrs ? ` since June ${yrs[0]}` : ""}; towns with fewer than 1,000 residents then have no percentage figure.`,
      regions: rank(regions, g, { fmt: signedPct, exact: (v) => signedPct(v, 2) }), towns: rank(towns, g, { fmt: signedPct, exact: (v) => signedPct(v, 2) }),
    },
  ];
}

function reportUnemployment(rep, n, regions, towns) {
  const u = (o) => o.unemployment;
  rep.context.push("Residents aged 15+, June 2025 (General Household Survey 2025)");
  if (fin(n.unemployment) && n.unemployment > 0) rep.context.push(`About 1 in ${Math.round(1 / n.unemployment)} people in the labour force was out of work`);
  const rs = sorted(regions, u);
  const rText = (o, v) => withMark(markOf(o, "unemployment"), pct(v));
  if (rs.length >= 2) rep.context.push(`Regions range from ${rText(rs.at(-1).r.o, rs.at(-1).v)} to ${rText(rs[0].r.o, rs[0].v)}`);

  const tone = (v) => (!fin(n.unemployment) || Math.abs(v / n.unemployment - 1) < 0.03 ? null : v > n.unemployment ? "bad" : "good");
  const row = (label, x) => ({ label: `${label}: ${x.r.name}`, sub: x.r.kind === "city" ? x.r.sub : "", value: x.v, text: rText(x.r.o, x.v), tone: tone(x.v) });
  function spread(list) {
    if (list.length < 3) return [];
    const middle = Math.floor(list.length / 2);
    let median = row("Median", list[middle]);
    if (list.length % 2 === 0) {
      const a = list[middle - 1], b = list[middle];
      const value = (a.v + b.v) / 2;
      const m = markOf(a.r.o, "unemployment") || markOf(b.r.o, "unemployment");
      median = { label: "Median", sub: `Mean of ${a.r.name} and ${b.r.name}`, value, text: withMark(m, pct(value)), tone: tone(value) };
    }
    return [row("Highest", list[0]), median, row("Lowest", list.at(-1))];
  }
  const groups = [];
  if (fin(n.unemployment)) groups.push({ rows: [{ label: "Singapore", value: n.unemployment, text: pct(n.unemployment), strong: true }] });
  const ts = sorted(towns, u);
  const rRows = spread(rs), tRows = spread(ts);
  if (rRows.length) groups.push({ title: "Regions", rows: rRows });
  if (tRows.length) groups.push({ title: `Towns (${int(ts.length)} with a GHS 2025 figure)`, rows: tRows });
  if (groups.length) {
    rep.breakdown = {
      title: "Spread", groups,
      note: towns.length > ts.length ? `GHS 2025 publishes ${int(towns.length - ts.length)} towns only together, as "Others": they have no figure, and the regions' figures leave them out.` : "",
    };
  }
  const o = { fmt: pct, exact: (v) => pct(v, 2), path: "unemployment" };
  rep.boards.modes = [
    { id: "abs", label: "Highest", regions: rank(regions, u, o), towns: rank(towns, u, o) },
    { id: "rel", label: "Lowest", regions: rank(regions, u, { ...o, asc: true }), towns: rank(towns, u, { ...o, asc: true }) },
  ];
}

// A yield: its total, how much of it lies in the towns and what lies in no town, the regions, and the leaders.
function reportYield(rep, def, nation, regions, towns) {
  const y = def.yield || {};
  const key = def.key;
  const path = `yields.${key}`;
  const f = (v) => fmtStat(def, v);
  const nTowns = towns.length;
  if (fin(y.in_towns)) rep.context.push(`${f(y.in_towns)} in the towns${fin(y.towns_with_data) && nTowns ? `: ${int(y.towns_with_data)} of ${int(nTowns)} have a figure` : ""}`);
  const outside = (y.outside_towns || []).filter((o) => fin(o.value) && o.value !== 0);
  if (outside.length) rep.context.push(`${outside.length === 1 ? "One part lies" : `${outside.length} parts lie`} in no town (below)`);
  else rep.context.push("All of it lies in the towns");
  const regionMarks = regions.map((r) => markOf(r.o, path)).filter(Boolean);
  if (regionMarks.some((m) => m.includes("≥"))) rep.context.push(`${regionMarks.filter((m) => m.includes("≥")).length} of ${regions.length} regions are lower bounds (≥)`);

  const groups = [];
  const where = [];
  if (fin(y.in_towns)) where.push({ label: "In the towns", value: y.in_towns, text: f(y.in_towns), sub: fin(y.towns_with_data) ? `${int(y.towns_with_data)} towns with a figure` : "", strong: true });
  for (const o of outside) where.push({ label: o.label, full: o.why ? `${o.label}: ${o.why}` : o.label, value: o.value, text: f(o.value), sub: o.why || "" });
  if (where.length > 1) groups.push({ title: "In the towns and in no town", rows: where });
  const byRegion = regions.filter((r) => fin(r.o.yields?.[key])).map((r) => {
    const m = markOf(r.o, path);
    return { label: r.name, value: r.o.yields[key], text: withMark(m, f(r.o.yields[key])), sub: m ? (m.includes("≈") && m.includes("≥") ? "estimate, at least" : m.includes("≥") ? "at least" : "estimate") : "" };
  });
  if (byRegion.length) groups.push({ title: "By region", rows: byRegion });
  if (groups.length) rep.breakdown = { title: "Where the total lies", groups, note: yieldPartsNote(y, f) };

  const yv = (o) => o.yields?.[key];
  const exact = (v) => `${f(v)}${def.unit ? ` ${def.unit}` : ""}`;
  const missing = nTowns - towns.filter((t) => fin(yv(t.o))).length;
  rep.boards.modes = [
    {
      id: "abs", label: def.unit === "ha" ? "Most land" : `Most ${def.unit || ""}`.trim(),
      hint: missing > 0 ? `${int(missing)} town${missing === 1 ? " has" : "s have"} no figure and ${missing === 1 ? "is" : "are"} not ranked.` : "",
      regions: rank(regions, yv, { fmt: (v) => fmtStat(def, v, { short: true }), exact, path }),
      towns: rank(towns, yv, { fmt: (v) => fmtStat(def, v, { short: true }), exact, path }),
    },
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// DOM

const defIcon = (def, size) => (def.yield ? glyph(def.yield, size) : icon(def.iconId, def.emoji, { size }));

function barsHtml(bd, expanded) {
  const all = bd.groups.flatMap((g) => g.rows);
  let shown = 0;
  const limit = bd.collapseAfter && !expanded ? bd.collapseAfter : Infinity;
  const scaleMax = new Map();
  for (const g of bd.groups) {
    if (!g.scaleKey) continue;
    const m = Math.max(0, ...g.rows.map((r) => Math.abs(r.value)));
    scaleMax.set(g.scaleKey, Math.max(scaleMax.get(g.scaleKey) || 0, m));
  }
  const groups = bd.groups
    .map((g) => {
      // Bars compare within a group (or across paired Fast/Slow groups sharing scaleKey).
      const max = g.scaleKey ? (scaleMax.get(g.scaleKey) || 0) : Math.max(0, ...g.rows.map((r) => Math.abs(r.value)));
      const rows = g.rows
        .filter(() => shown++ < limit)
        .map((r) => {
          const w = max > 0 ? (Math.abs(r.value) / max) * 100 : 0;
          const ic = r.iconId || r.emoji ? `<span class="yr-bic" aria-hidden="true">${icon(r.iconId, r.emoji, { size: 15 })}</span>` : "";
          const tip = [r.full || r.label, r.sub, r.text].filter(Boolean).join(" · ");
          return `<div class="yr-bar${r.strong ? " strong" : ""}${ic ? "" : " noic"}" title="${esc(tip)}">
            ${ic}<span class="yr-bl">${esc(r.label)}${r.sub ? ` <span class="muted">${esc(r.sub)}</span>` : ""}</span>
            <span class="yr-bv${r.tone ? " " + r.tone : ""}">${esc(r.text)}</span>
            <span class="yr-track"><i class="${r.tone || ""}" style="width:${w.toFixed(1)}%"></i></span></div>`;
        })
        .join("");
      if (!rows) return "";
      return `${g.title ? `<h4>${esc(g.title)}</h4>` : ""}${rows}`;
    })
    .join("");
  const more = bd.collapseAfter && all.length > bd.collapseAfter
    ? `<button class="yr-more" data-more aria-expanded="${expanded}">${expanded ? "Show fewer" : `Show all ${all.length}`}</button>` : "";
  return groups + more;
}

function boardHtml(rows) {
  if (!rows?.length) return `<p class="muted yr-empty">No data.</p>`;
  const max = Math.max(0, ...rows.map((r) => Math.abs(r.value)));
  return `<ol class="yr-list">${rows
    .map((r) => {
      const w = max > 0 ? (Math.abs(r.value) / max) * 100 : 0;
      const tip = `Open ${r.name}${r.exact && r.exact !== r.text ? ` (${r.exact})` : ""}`;
      return `<li><button class="yr-row" data-kind="${r.kind}" data-ref="${esc(r.ref)}" title="${esc(tip)}">
        <span class="yr-rk" ${r.tied ? 'aria-label="Tied for rank ' + r.rank + '"' : ""}>${r.rank}${r.tied ? "=" : ""}</span>
        <span class="yr-nm">${esc(r.name)}${r.sub ? ` <span class="muted">${esc(r.sub)}</span>` : ""}</span>
        <span class="yr-v">${esc(r.text)}</span>
        <span class="yr-track"><i style="width:${w.toFixed(1)}%"></i></span></button></li>`;
    })
    .join("")}</ol>`;
}

/**
 * Wire the top-bar buttons (rendered by topbar.js with data-report="<key>") to the dropdown #yield-report.
 * opts: {nation, states, cities, lenses (array), rules (cities.json rules, optional), onState(index, how),
 *        onCity(city, how), onLens(lensId)}; how: {keyboard (the row was pressed with Enter or Space), from (the report's
 *        button in the top bar)}
 */
export function initYieldReports(opts) {
  const bar = document.getElementById("yields");
  const pop = document.getElementById("yield-report");
  const none = { open() {}, close() {}, toggle() {}, get isOpen() { return false; }, build: () => null };
  if (!bar || !pop) return none;
  // cities.json rules arrive with the app's data (window.__app) when main.js does not pass them.
  const rulesNow = () => opts.rules ?? (typeof window !== "undefined" ? window.__app?.data?.citiesFile?.rules : null) ?? null;
  const data = () => ({ nation: opts.nation, states: opts.states, cities: opts.cities, lenses: opts.lenses, rules: rulesNow() });
  const cityById = new Map((opts.cities || []).map((c) => [String(c.id), c]));
  const cache = new Map();
  const build = (key) => {
    if (!cache.has(key)) cache.set(key, buildReport(key, data()));
    return cache.get(key);
  };
  let current = null; // {key, btn, rep}
  let tab = opts.states?.length ? "regions" : "towns"; // remembered across reports
  let mode = "abs";
  let expanded = false;

  const buttons = () => [...bar.querySelectorAll("[data-report]")];
  const isMobile = () => matchMedia("(max-width: 700px)").matches;

  function position() {
    if (!current) return;
    const top = document.getElementById("topbar")?.getBoundingClientRect().bottom ?? 40;
    pop.style.top = Math.round(top) + (isMobile() ? 0 : 6) + "px";
    if (isMobile()) {
      pop.style.left = "";
      return;
    }
    const r = current.btn.getBoundingClientRect();
    const w = pop.offsetWidth || 440;
    const left = Math.max(8, Math.min(innerWidth - w - 8, r.left - 14));
    pop.style.left = Math.round(left) + "px";
  }

  function render() {
    const { rep } = current;
    const def = rep.def;
    const modes = rep.boards.modes;
    if (!modes.some((m) => m.id === mode)) mode = modes[0]?.id || "abs";
    const m = modes.find((x) => x.id === mode);
    const hasRegions = modes.some((x) => x.regions.length), hasTowns = modes.some((x) => x.towns.length);
    if (tab === "regions" && !hasRegions && hasTowns) tab = "towns";
    pop.style.setProperty("--yc", def.color || "var(--gold-bright)");
    pop.innerHTML = `
      <div class="yr-head">
        <span class="yr-ic" style="color:${esc(def.color)}">${defIcon(def, 26)}</span>
        <div class="yr-titles"><div class="yr-kind">National report · Singapore</div><h2 id="yr-title">${esc(def.name)}</h2></div>
        <button class="icon-btn yr-close" aria-label="Close report (Esc)" title="Close (Esc)">${icon("close", "✕", { size: 12 })}</button>
      </div>
      <div class="yr-total"><b style="color:${esc(def.color)}">${esc(rep.totalText)}${rep.unit ? ` <span class="yr-unit">${esc(rep.unit)}</span>` : ""}</b>
        ${rep.context.length ? `<ul class="yr-ctx">${rep.context.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}</div>
      ${rep.definition ? `<p class="yr-def">${esc(rep.definition)}</p>` : ""}
      ${rep.source ? `<div class="yr-src">Source: ${esc(rep.source)}</div>` : ""}
      ${rep.breakdown ? `<section class="yr-sec"><h3>${esc(rep.breakdown.title)}</h3>
        ${rep.breakdown.note ? `<p class="yr-note">${esc(rep.breakdown.note)}</p>` : ""}
        <div class="yr-bars">${barsHtml(rep.breakdown, expanded)}</div></section>` : ""}
      ${modes.length ? `<section class="yr-sec"><h3>Leaderboards</h3>
        <div class="yr-controls">
          <div class="yr-tabs" role="tablist" aria-label="Places">
            <button role="tab" id="yr-tab-regions" data-tab="regions" aria-controls="yr-board" aria-selected="${tab === "regions"}" tabindex="${tab === "regions" ? 0 : -1}" ${hasRegions ? "" : "disabled"}>Regions</button>
            <button role="tab" id="yr-tab-towns" data-tab="towns" aria-controls="yr-board" aria-selected="${tab === "towns"}" tabindex="${tab === "towns" ? 0 : -1}" ${hasTowns ? "" : "disabled"}>Towns</button>
          </div>
          ${modes.length > 1 ? `<div class="yr-modes" role="group" aria-label="Ranking">${modes
            .map((x) => `<button data-mode="${x.id}" aria-pressed="${x.id === mode}">${esc(x.label)}</button>`).join("")}</div>` : ""}
        </div>
        <p class="yr-note yr-hint">${esc(hintText(m))}</p>
        <div id="yr-board" role="tabpanel" aria-labelledby="yr-tab-${tab}">${boardHtml(m?.[tab])}</div></section>` : ""}
      ${rep.lens ? `<div class="yr-foot"><p class="yr-note yr-lens-note">Related measure, not this total: ${esc(rep.lens.unit || rep.lens.name)}.</p>
        <button class="btn yr-lens" data-lens="${esc(rep.lens.id)}">${icon("layers", "🗺️", { size: 14 })}Related map: ${esc(rep.lens.name)} lens</button></div>` : ""}
      ${advisorButtons(rep.key)}`;
  }

  // "Open advisor" buttons (ext/advisors): a full dashboard on the report's subject.
  function advisorButtons(key) {
    const list = advisorApp() ? ADVISOR_FOR[key] || [] : [];
    if (!list.length) return "";
    return `<div class="yr-foot yr-adv">${list.map((a) => `<button class="btn yr-advisor" data-advisor="${esc(a.id)}"${a.industry ? ` data-industry="${esc(a.industry)}"` : ""}
      title="Open the ${esc(a.label.replace(/ \(.*\)$/, ""))} advisor: charts, tables and the map linked together">${icon("g-people", "👥", { size: 14 })}Open advisor: ${esc(a.label)}</button>`).join("")}</div>`;
  }

  // The ranking's hint, plus the board note (e.g. that the towns add up to more than the national total).
  function hintText(m) {
    return [m?.hint || "", current.rep.boards.note || ""].filter(Boolean).join(" ");
  }

  // Re-render the leaderboard only (keeps focus on the control that changed it).
  function renderBoard() {
    const m = current.rep.boards.modes.find((x) => x.id === mode);
    pop.querySelectorAll("[data-tab]").forEach((b) => {
      const on = b.dataset.tab === tab;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
    });
    pop.querySelectorAll("[data-mode]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
    const hint = pop.querySelector(".yr-hint");
    if (hint) hint.textContent = hintText(m);
    const board = pop.querySelector("#yr-board");
    if (board) {
      board.setAttribute("aria-labelledby", `yr-tab-${tab}`);
      board.innerHTML = boardHtml(m?.[tab]);
    }
  }

  function open(key, btn) {
    const rep = build(key);
    if (!rep) return;
    if (current && current.btn !== btn) current.btn.setAttribute("aria-expanded", "false");
    if (!current || current.key !== key) {
      expanded = false;
      mode = "abs"; // each report opens on its main ranking; the Regions / Towns tab is remembered
    }
    current = { key, btn, rep };
    for (const b of buttons()) b.classList.toggle("open", b === btn);
    btn.setAttribute("aria-expanded", "true");
    pop.setAttribute("aria-labelledby", "yr-title");
    render();
    pop.hidden = false;
    pop.scrollTop = 0;
    position();
    // Keep the anchor visible when the bar has scrolled (narrow screens).
    btn.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    pop.focus({ preventScroll: true });
  }

  function close(restoreFocus = true) {
    if (!current) return;
    const { btn } = current;
    btn.setAttribute("aria-expanded", "false");
    btn.classList.remove("open");
    current = null;
    pop.hidden = true;
    pop.innerHTML = "";
    if (restoreFocus && document.contains(btn)) btn.focus();
  }

  bar.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-report]");
    if (!btn) return;
    if (current?.btn === btn) close();
    else open(btn.dataset.report, btn);
  });

  pop.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t || !current) return;
    if (t.classList.contains("yr-close")) return close();
    if (t.dataset.tab) {
      tab = t.dataset.tab;
      return renderBoard();
    }
    if (t.dataset.mode) {
      mode = t.dataset.mode;
      return renderBoard();
    }
    if (t.hasAttribute("data-more")) {
      expanded = !expanded;
      const bars = pop.querySelector(".yr-bars");
      if (bars) bars.innerHTML = barsHtml(current.rep.breakdown, expanded);
      pop.querySelector("[data-more]")?.focus();
      return;
    }
    if (t.dataset.advisor) {
      const app = advisorApp();
      const params = { id: t.dataset.advisor, ...(t.dataset.industry ? { industry: t.dataset.industry } : {}) };
      close(false);
      return app?.setMode("advisor", params);
    }
    if (t.dataset.lens) {
      const id = t.dataset.lens;
      close();
      return opts.onLens?.(id);
    }
    // A place's row opens its panel. `how`: whether the press came from the keyboard (Enter or Space: a click with no
    // pointer), and the report's button, where a close of that panel from the keyboard takes focus back to.
    const how = { keyboard: e.detail === 0, from: current.btn };
    if (t.dataset.kind === "state") {
      close(false);
      return opts.onState?.(Number(t.dataset.ref), how);
    }
    if (t.dataset.kind === "city") {
      const city = cityById.get(t.dataset.ref);
      if (!city) return close();
      close(false);
      return opts.onCity?.(city, how);
    }
  });

  // The report is a non-modal popover that logically follows its stat button: Shift+Tab from its first control
  // goes back to the button, Tab past its last control closes it and moves on to whatever follows the button.
  const FOCUSABLE = "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";
  const visible = (el) => el.getClientRects().length > 0 && !el.closest("[hidden]");
  pop.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey || !current) return;
    const inside = [...pop.querySelectorAll(FOCUSABLE)].filter(visible);
    const first = inside[0], last = inside.at(-1);
    if (e.shiftKey && (e.target === pop || e.target === first)) {
      e.preventDefault();
      current.btn.focus();
    } else if (!e.shiftKey && (e.target === last || !inside.length)) {
      const all = [...document.querySelectorAll(FOCUSABLE)].filter((el) => visible(el) && !pop.contains(el));
      const next = all[all.indexOf(current.btn) + 1];
      e.preventDefault();
      close(!next);
      next?.focus();
    }
  });
  // From the button, Tab goes into the open report rather than to the next stat.
  bar.addEventListener("keydown", (e) => {
    if (e.key !== "Tab" || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey || !current || e.target !== current.btn) return;
    const first = [...pop.querySelectorAll(FOCUSABLE)].find(visible);
    if (!first) return;
    e.preventDefault();
    first.focus();
  });
  // Focus moving anywhere else (search via "/" or Ctrl K, the share button, Tab elsewhere) closes the report, so
  // only one popover is ever open.
  document.addEventListener("focusin", (e) => {
    if (current && !pop.contains(e.target) && e.target !== current.btn) close(false);
  });

  // Tabs: arrow keys move between them (WAI-ARIA tabs pattern).
  pop.addEventListener("keydown", (e) => {
    const t = e.target.closest?.("[role=tab]");
    if (!t || !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const tabs = [...pop.querySelectorAll("[role=tab]:not([disabled])")];
    let i = tabs.indexOf(t);
    if (i < 0 || tabs.length < 2) return;
    i = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    e.preventDefault();
    tab = tabs[i].dataset.tab;
    renderBoard();
    tabs[i].focus();
  });

  document.addEventListener("pointerdown", (e) => {
    if (current && !pop.contains(e.target) && !e.target.closest?.("[data-report]")) close(false);
  });
  window.addEventListener("resize", position);
  bar.addEventListener("scroll", position, { passive: true });
  document.getElementById("topbar")?.addEventListener("scroll", position, { passive: true });

  return {
    open(key) {
      const btn = buttons().find((b) => b.dataset.report === key);
      if (btn) open(key, btn);
    },
    close,
    toggle(key) {
      if (current?.key === key) close();
      else this.open(key);
    },
    build,
    get isOpen() { return !!current; },
    get key() { return current?.key ?? null; },
  };
}

