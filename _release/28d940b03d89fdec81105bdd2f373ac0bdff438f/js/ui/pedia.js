// The Almanac: what every number means and exactly where it comes from. Every figure on these pages is read from
// the data files when a page opens (world, nation, cities, states, lenses, resources, sources), and every rule is
// quoted from the files' own texts (rules, notes, descriptions), never retyped.
import { renderTengahPilot } from "./tengahPilot.js";
import { resolveTables } from "../terrain.js";
import { esc, int, num, pct, km2, signed, formatValue, TOUCH, tapText } from "../format.js";
import { parseHex, luminance } from "../color.js";
import { icon, glyph } from "./icon.js";
import { LEVEL_TEXT } from "./lenses.js";
import { yieldPartsNote } from "./yieldReport.js";
import { checkReleaseSkew } from "../app/data.js";

// Glyph colour that reads on a resource medallion (dark on light faces such as solar yellow).
const inkOn = (hex) => {
  try { return /^#[0-9a-f]{6}$/i.test(hex || "") && luminance(parseHex(hex)) > 0.4 ? "#1c1710" : "#f8f0d8"; } catch { return "#f8f0d8"; }
};
// resources.json type categories, in the order the page lists them.
const CATEGORY = { energy: "Energy", waste: "Waste", water: "Water", digital: "Digital", agri: "Farms" };
// Embedded as a claude.ai artifact (the page sets window.SG4X_EMBED): no Share button and no view link in the
// address bar there, so the About page does not offer them (app/help.js does the same).
const EMBED = typeof window !== "undefined" && window.SG4X_EMBED === true;
// Page names other modules open by name (usaciv's "States" is the Regions page here).
const COVERAGE_ROUTE = /^coverage(?:-([a-z]{2}))?$/i;
const ALIASES = { States: "Regions", "About": "About this map" };
// A source's file list shows this many rows; the rest open on demand (mss_rainfall has 493).
const FILES_SHOWN = 10;
// A resource type's site list shows this many rows before "Show all".
const SITES_SHOWN = 8;

// The map's data files, named for readers: a source's `cited_by` (sources.json) lists the files that cite it.
const FILE_NAME = {
  "world.json": "the map", "cities.json": "towns", "nation.json": "Singapore's totals", "states.json": "regions",
  "counties.json": "subzones", "lenses.json": "lenses", "districts.json": "districts", "citizens.json": "citizens",
  "wonders.json": "wonders", "resources.json": "resources", "infrastructure.json": "roads, rail and ports",
  "transport.json": "transport", "trade.json": "trade routes", "disasters.json": "hazards", "government.json": "constituencies",
};
const fileName = (f) => FILE_NAME[f] || String(f).replace(/\.json$/, "").replace(/_/g, " ");

const fin = Number.isFinite;
const plural = (n, one, many = `${one}s`) => `${int(n)} ${n === 1 ? one : many}`;
// A file size: "12 MB", "3.4 MB", "29 kB" (a small file never reads "0.0 MB").
const mb = (bytes) => (bytes >= 1e5 ? `${num(bytes / 1e6, bytes >= 1e7 ? 0 : 1)} MB` : `${num(Math.max(1, bytes / 1e3), 0)} kB`);

// The comparison is local to the dated map, alongside this module.
const changeKinds = {
  revision: "Revised figure", new_period: "New reporting period", coverage: "Revised coverage",
  available: "Newly available", unavailable: "No longer available",
};

function observation(side, obs, showShort) {
  if (obs === null) return `<div><dt>${side}</dt><dd>No figure available</dd></div>`;
  if (!obs.value || !obs.period || !obs.source?.label || !/^https?:\/\//i.test(obs.source.url)) {
    throw new Error("Incomplete figure comparison");
  }
  const value = showShort && obs.short ? obs.short : obs.value;
  return `<div><dt>${side}</dt><dd>
    <strong>${esc(value)}</strong>${value !== obs.value ? `<span>${esc(obs.value)}</span>` : ""}
    <span>${esc(obs.period)}</span>
    ${Number.isInteger(obs.count) ? `<span>${int(obs.count)} registrations</span>` : ""}
    <a href="${esc(obs.source.url)}" target="_blank" rel="noopener noreferrer">${esc(obs.source.label)}</a>
  </dd></div>`;
}

function changeRow(change) {
  const { label, kind, previous, current, metric } = change;
  if (!Object.hasOwn(changeKinds, kind) || !label || !["cargo", "hdb", "age"].includes(metric)) {
    throw new Error("Unknown figure comparison");
  }
  const showShort = previous?.short !== current?.short;
  const values = `<dl class="pd-comparison">${observation("Previous", previous, showShort)}${observation("Current", current, showShort)}</dl>`;
  const tag = `<span class="pd-change-kind">${esc(changeKinds[kind])}</span>`;
  if (metric === "age") {
    return `<details class="pd-change pd-town-change"><summary>${esc(label)} ${tag}</summary>${values}</details>`;
  }
  return `<section class="pd-change"><h3>${esc(label)} ${tag}</h3>${values}</section>`;
}

const release = (which, snapshot) => `<span>${which} data release <code title="${esc(snapshot.id)}">${esc(snapshot.id.slice(0, 8))}</code></span>`;

function renderDataChanges(report) {
  if (report?.version !== 1 || !report.current?.id || !Array.isArray(report.changes) ||
      (report.previous === null ? report.changes.length : !report.previous?.id)) {
    throw new Error("Invalid data comparison");
  }
  if (!report.previous) return `<p>This is the first recorded data release. A comparison will appear with the next release.</p>
    <p class="pd-change-releases">${release("Current", report.current)}</p>`;
  const national = report.changes.filter((row) => row.metric !== "age");
  const towns = report.changes.filter((row) => row.metric === "age");
  const rows = national.map(changeRow).join("") + (towns.length
    ? `<section class="pd-age-changes"><h3>Town age estimates</h3>${towns.map(changeRow).join("")}</section>` : "");
  const metrics = {cargo: "port cargo", hdb: "the HDB resale price", age: "town age estimates"};
  const unaffected = Object.entries(metrics).filter(([metric]) => !report.changes.some((row) => row.metric === metric));
  const note = rows && unaffected.length ? `<p>No changes to ${unaffected.map(([, name]) => name).join(" or ")}.</p>` : "";
  return `${rows || "<p>These figures are unchanged between the two data releases.</p>"}${note}
    <p class="pd-change-releases">${release("Previous", report.previous)}${release("Current", report.current)}</p>`;
}

export function initPedia(data) {
  const modal = document.getElementById("pedia");
  const card = modal.querySelector(".modal-card");
  const nav = document.getElementById("pedia-nav");
  const body = document.getElementById("pedia-body");
  const srcName = (id) => data.sources?.find((s) => s.id === id)?.title || id || "";
  const sourceRef = (id) => `<span data-source-name="${esc(id)}">${esc(srcName(id))}</span>`;
  const fileRow = (f) => {
    const rawUrl = String(f.url || "");
    const label = /^https?:\/\//i.test(rawUrl)
      ? `<code>${esc(rawUrl)}</code>`
      : `<span>${esc(rawUrl || f.file || "")}</span> <span class="muted">(extract description — no public download address)</span>`;
    return `<tr><td>${label}${f.file ? `<br><span class="muted">${esc(f.file)}</span>` : ""}
    ${f.sha256 ? `<br><span class="muted">SHA-256</span> <code>${esc(f.sha256)}</code>` : ""}</td>
    <td class="muted" style="white-space:nowrap">${esc((f.retrieved || "").slice(0, 10))}<br>${esc(mb(f.bytes || 0))}</td></tr>`;
  };
  let currentPage, sourceStatus = "loading";
  const coverage = { town: null, category: "groceries" };
  let restoreFocus = null;
  const reports = {
    "Town coverage": { file: "./town-coverage.json", label: "town coverage" },
    "Data changes": { file: "./figure-changes.json", label: "data comparison", render: renderDataChanges },
    "Tengah": { file: "./tengah-pilot.json", label: "Tengah study", render: renderTengahPilot },
  };
  const requests = new Map();
  async function loadReport(slot, name) {
    const report = reports[name];
    slot.innerHTML = `<p role="status">Loading ${report.label}…</p>`;
    try {
      if (!requests.has(name)) {
        const request = fetch(new URL(report.file, import.meta.url)).then((r) => {
          if (!r.ok) throw new Error(`Unable to load ${report.label}`);
          return r.json();
        }).catch((error) => {
          requests.delete(name);
          throw error;
        });
        requests.set(name, request);
      }
      const [payload, coverageView] = await Promise.all([
        requests.get(name), name === "Town coverage" ? import("./townCoverage.js") : null,
      ]);
      if (!slot.isConnected) return;
      if (coverageView) {
        coverageView.mountTownCoverage(slot, payload, coverage, () => data.pageChanged?.());
      } else {
        slot.innerHTML = report.render(payload);
      }
    } catch {
      if (!slot.isConnected) return;
      requests.delete(name);
      const skewed = await checkReleaseSkew(import.meta.url);
      if (!slot.isConnected) return;
      if (skewed) {
        slot.innerHTML = '<p role="status">A newer release is live, so this tab’s older copy is no longer on the server.</p><button type="button" class="btn">Reload page</button>';
        slot.querySelector("button").onclick = () => location.reload();
        return;
      }
      slot.innerHTML = `<p role="status">The ${report.label} could not be loaded.</p><button type="button" class="btn">Try again</button>`;
      slot.querySelector("button").onclick = () => {
        nav.querySelector("button.active")?.focus();
        loadReport(slot, name);
      };
    }
  }

  // The whole cities.json / states.json files (for their rule texts) and the town rows: passed in, or the app's.
  const appData = () => (typeof window !== "undefined" ? window.__app?.data : null) || {};
  const citiesFile = () => data.citiesFile ?? appData().citiesFile ?? null;
  const statesFile = () => data.statesFile ?? appData().statesFile ?? null;
  const towns = () => data.cities ?? appData().cities ?? citiesFile()?.cities ?? [];
  const regions = () => data.states ?? appData().states ?? statesFile()?.states ?? [];
  const townName = (id) => towns().find((c) => c.id === id)?.name || id;

  const h2 = (ic, fb, text) => `<h2>${icon(ic, fb, { size: 24 })}<span>${esc(text)}</span></h2>`;
  const rule = (text) => (text ? `<p class="rule">${esc(text)}</p>` : "");
  const ruleRow = (label, text) => (text ? `<p class="rule"><b>${esc(label)}.</b> ${esc(text)}</p>` : "");
  const more = (summary, html) => `<details class="pd-more"><summary>${esc(summary)}</summary>${html}</details>`;
  const yieldNum = (y, v) => (fin(v) ? (y.unit === "ha" ? num(v, 1) : int(v)) : "no data");

  // Map facts counted from world.json when a page opens: land hexes, and hexes per id of a per-cell array.
  const land = () => data.world.owner.reduce((a, o) => a + (o >= 0 ? 1 : 0), 0);
  function countBy(key, landOnly = true) {
    const arr = key === "water" ? data.world.water : data.world[key];
    const out = new Map();
    if (!Array.isArray(arr)) return out;
    for (let i = 0; i < arr.length; i++) {
      if (landOnly && !(data.world.owner[i] >= 0)) continue;
      out.set(arr[i], (out.get(arr[i]) || 0) + 1);
    }
    return out;
  }

  const pages = {
    "About this map": () => {
      const wd = data.world;
      const unitM = fin(wd.unit_m) ? wd.unit_m : data.w?.unitM ?? 10;
      const R = wd.grid.radius * unitM;
      const across = Math.sqrt(3) * R;
      const hexKm2 = ((3 * Math.sqrt(3)) / 2) * R * R / 1e6;
      const regionNames = (wd.states || []).map((s) => s.name);
      const nTowns = new Set((wd.counties || []).map((c) => c.pa)).size;
      const n = data.nation;
      const cap = n.capital;
      const capTown = cap?.town ? townName(cap.town) : null;
      const foreign = (wd.foreign || []).map((f) => `${f.province ? `${f.province} (${f.name})` : f.name}`);
      const pedra = (n.yields || []).flatMap((y) => (y.outside_towns || []).map((o) => ({ y, o })))
        .find(({ o }) => /Pedra Branca/.test(o.why || ""));
      const tp = n.nation?.total_population;
      const tpSentence = tp && fin(tp.total)
        ? ` In June ${esc(tp.year ?? n.year ?? "")}, Singapore's total population was ${int(tp.total)} (${int(tp.citizens)} citizens, ${int(tp.permanent_residents)} permanent residents and ${int(tp.non_residents)} non-residents).`
        : "";
      return `
      ${h2("pedia", "📖", "About this map")}
      <p>Singapore, drawn like a turn-based strategy map. Nothing is invented: every hex, town and number comes from
      public data, listed under <i>Sources</i>. An estimate made here is marked ≈ and a figure that leaves a part out
      ≥ ("at least"), each with the rule that made it; missing data is shown as no data, never as zero. It is a way
      to look at the island, not a game.</p>
      <h4>A dated snapshot</h4>
      <p>The figures describe: ${esc(n.vintage || "")}. There are no live feeds: each layer carries its own date (dengue
      clusters, station taps and the wonders' facts say theirs where they appear).</p>
      <h4>How the map is built</h4>
      <p>The frame is URA's Master Plan 2019 planning-area extent${fin(wd.margin) ? ` with a ${esc(num((wd.margin * unitM) / 1000, 1))} km margin` : ""}, cut into ${int(wd.grid.cols)} × ${int(wd.grid.rows)}
      pointy-top hexes, each ${int(R)} m from centre to corner (${int(across)} m across, ${num(hexKm2, 3)} km²).
      ${int(land())} of them are Singapore land. A hex belongs to the subzone whose boundary holds its centre, and so to
      that subzone's town and region.</p>
      <p><b>Towns</b> are URA's ${int(nTowns)} planning areas, <b>regions</b> its ${int(regionNames.length)} planning regions
      (${regionNames.map(esc).join(", ")}) and <b>subzones</b> its ${int((wd.counties || []).length)} subzones.</p>
      ${capTown ? `<p>The capital, ${esc(capTown)}, holds Parliament House${cap.address ? ` (${esc(cap.address)})` : ""}.</p>` : ""}
      ${foreign.length ? `<p>${esc(foreign.join(" and "))} ${foreign.length > 1 ? "are" : "is"} drawn under a light fog for context and not mapped.</p>` : ""}
      <h4>What is left out</h4>
      <p>Pedra Branca lies off the frame and is not drawn${pedra ? `: its seaport parcel (${esc(num(pedra.o.value, 1))} ${esc(pedra.y.unit)}) counts in Singapore's
      ${esc(pedra.y.label)} total but in no town` : ""}. Residents are citizens and permanent residents, as SingStat counts them:
      work-pass holders are not in the town counts.${tpSentence}</p>
      <h4>Credit</h4>
      <p>Singapura 4X is a fork of <b>usaciv</b> by Andrej Karpathy (MIT licence), which draws the United States the
      same way. Its engine, its art drawn in code and its honesty rules are kept; the data, the geography and the
      meaning of every layer are Singapore's. usaciv's copyright notice stays in the LICENSE file.</p>
      <h4>Controls</h4>
      ${TOUCH ? `<p>Drag to pan · pinch or double-tap to zoom · tap a town's banner to open the town, or any other land hex
      to open its region · the search box to find towns, subzones, constituencies, wonders and stations · the lens button at the bottom
      to pick a lens · the ? button in the top bar (swipe it sideways) for all the controls · ✕ to close.</p>`
      : `<p>Drag or arrow keys / WASD to pan · scroll, +/– or double-click to zoom · click a town's banner to open the town,
      or any other land hex to open its region · / or Ctrl K to search towns, subzones, constituencies, wonders and stations · L to cycle
      lenses · R to show or hide resources · ? for all shortcuts · Esc to close.</p>`}
      ${EMBED ? "" : `<p>The address bar always holds a link to what you're looking at (lens, selection and view); use <i>Share</i> to copy it
      or to download a picture.</p>`}`;
    },

    "Data changes": () => `
      ${h2("pedia", "📖", "What changed in the data?")}
      <p>Compare Singapore’s port cargo, national HDB resale price and estimated median age in each town across the latest two data releases.</p>
      <div class="pd-changes-body" data-report></div>`,

    "Town coverage": () => `${h2("pedia", "📖", "Town coverage")}<div data-report></div>`,

    Tengah: () => `${h2("pedia", "📖", "Tengah services and bus journeys")}<div data-report></div>`,

    Yields: () => {
      const n = data.nation;
      const nTowns = towns().length || new Set((data.world.counties || []).map((c) => c.pa)).size;
      const rules = citiesFile()?.rules || {};
      const entry = (y) => {
        const out = (y.outside_towns || []).filter((o) => fin(o.value) && o.value !== 0);
        const outHtml = out.length
          ? `<ul class="pd-list">${out.map((o) => `<li><b>${esc(yieldNum(y, o.value))}</b> ${esc(o.label)}${o.why ? ` <span class="muted">(${esc(o.why)})</span>` : ""}</li>`).join("")}</ul>`
          : "none";
        const total = fin(y.total) ? y.total : n.nation?.yields?.[y.key];
        const partsNote = yieldPartsNote(y, (v) => yieldNum(y, v));
        return `<div class="pd-entry">
          <div class="pd-ic" style="color:${esc(y.color)}">${glyph(y, 26)}</div>
          <div><h4 style="color:${esc(y.color)}">${esc(y.label)} <span class="muted">· ${esc(y.unit || "")}</span></h4>
          ${rule(y.description)}
          <table class="kv">
            <tr><th>Singapore</th><td><b>${esc(yieldNum(y, total))}</b> ${esc(y.unit || "")}</td></tr>
            ${fin(y.in_towns) ? `<tr><th>In towns</th><td>${esc(yieldNum(y, y.in_towns))}${fin(y.towns_with_data) ? ` <span class="muted">(${int(y.towns_with_data)} of ${int(nTowns)} towns have a figure)</span>` : ""}</td></tr>` : ""}
            <tr><th>In no town</th><td>${outHtml}</td></tr>
            ${partsNote ? `<tr><th>Parts</th><td class="muted">${esc(partsNote)}</td></tr>` : ""}
            ${y.vintage ? `<tr><th>Date</th><td>${esc(y.vintage)}</td></tr>` : ""}
            ${(y.sources || []).length ? `<tr><th>Source</th><td>${y.sources.map(sourceRef).join("; ")}</td></tr>` : ""}
          </table></div></div>`;
      };
      return `
      ${h2("y-production", "⚙️", "Yields")}
      <p>Each yield is one real figure, counted by town: a centre, a parcel, a campus or a monument counts in the town whose
      subzone holds its point. Town banners and panels show them, ranked among the towns that have a figure; the top bar
      shows Singapore's totals, which also hold what lies in no town. Gold counts workers by workplace: Singapore
      publishes no GDP below the national level, and this map estimates none.</p>
      ${(n.yields || []).map(entry).join("")}
      <h3 class="grp">${icon("pop", "👥", { size: 16 })} Residents, GHS 2025 and housing</h3>
      <p>The town and region panels add these figures, each with its own date: ${esc(Object.entries(citiesFile()?.vintage || {})
        .filter(([k, v]) => k !== "yields" && typeof v === "string").map(([, v]) => v).join("; ") || n.vintage || "")}.</p>
      ${ruleRow("Residents", rules.population)}
      ${ruleRow("Growth", rules.growth)}
      ${ruleRow("Median age (≈)", rules.median_age)}
      ${ruleRow("GHS 2025", rules.census)}
      ${ruleRow("Employed", rules.employed)}
      ${ruleRow("GHS 2025 bases", rules.census_counts)}
      ${ruleRow("Unemployment", rules.unemployment)}
      ${ruleRow("Household income (work, ≈)", rules.median_income)}
      ${ruleRow("Household income (market, ≈)", rules.median_market_income)}
      ${ruleRow("Industries", rules.jobs)}
      ${ruleRow("HDB resale price", rules.home_value)}
      ${ruleRow("HDB rent", rules.median_rent)}
      ${ruleRow("Private flats", rules.private_psf)}
      ${ruleRow("Rent burden", rules.rent_burden)}
      ${ruleRow("Ranks", rules.ranks)}`;
    },

    Regions: () => {
      const rows = regions();
      const sRules = statesFile()?.rules || {};
      const cRules = citiesFile()?.rules || {};
      const n = data.nation.nation || {};
      const checks = n.population_checks || {};
      const since = (Array.isArray(n.growth_years) ? n.growth_years[0] : null) ?? statesFile()?.growth_years?.[0] ?? "";
      const table = rows.length ? `<div class="pd-scroll"><table>
        <tr><th>Region</th><th>Code</th><th class="num">Towns</th><th class="num">Residents, June ${esc(data.nation.year ?? "")}</th><th class="num">Since ${esc(since)}</th><th class="num">Area</th></tr>
        ${rows.map((s) => `<tr><td class="nm"><b>${esc(s.name)}</b></td><td>${esc(s.fips || "")}</td><td class="num">${int((s.towns || []).length)}</td>
          <td class="num">${int(s.population)}</td><td class="num">${fin(s.growth) ? esc(signed(s.growth)) : "no data"}</td><td class="num">${esc(km2(s.area_km2))}</td></tr>`).join("")}
      </table></div>` : `<p class="muted">The region figures did not load, so region panels show names and towns only.</p>`;
      const coverage = rows.filter((s) => s.census_coverage).map((s) => {
        const c = s.census_coverage;
        const leftCount = c.left_out_residents_2025 ?? c.left_out_residents_2020;
        const leftShare = c.left_out_share_2025 ?? c.left_out_share_2020;
        const leftYr = fin(c.left_out_residents_2025) ? "2025" : "2020";
        return `<li><b>${esc(s.name)}</b>: ${int((c.named || []).length)} of ${int((s.towns || []).length)} towns named${
          (c.left_out || []).length ? `; left out ${esc(c.left_out.map(townName).join(", "))} (${int(leftCount)} residents in June ${leftYr}, ${esc(pct(leftShare, 1))})` : ""}</li>`;
      }).join("");
      const named = towns().filter((c) => c.census_counts != null).length;
      const townLists = rows.map((s) => `<li><b>${esc(s.name)}</b>: ${esc((s.towns || []).map(townName).join(", "))}</li>`).join("");
      return `
      ${h2("terrain", "🗺️", "Regions")}
      <p>${tapText("Click any land hex away from a town's banner to open its region.")} Ranks in a region's panel ("#2 of ${int(rows.length || (data.world.states || []).length)}")
      compare the regions; 1 is the largest.</p>
      ${table}
      ${fin(checks.sum_of_towns) && fin(checks.published_total) && checks.sum_of_towns !== checks.published_total
        ? `<p class="muted">The regions add up to ${int(checks.sum_of_towns)} residents, the sum of the towns' published totals; Singapore's published total is ${int(checks.published_total)} (SingStat rounds each figure to 10).</p>` : ""}
      ${ruleRow("Residents", sRules.population)}
      ${coverage ? `<h4>GHS 2025 coverage</h4><p>SingStat names ${int(named)} of the ${int(towns().length)} planning areas in its GHS 2025 tables by place of residence; the others are published only together, as "Others". A region's GHS 2025 figures are over the towns it names.</p><ul class="pd-list">${coverage}</ul>` : ""}
      ${more("The region rules in full", ruleRow("Region", sRules.region) + ruleRow("Yields", sRules.yields) + ruleRow("GHS 2025", sRules.census)
        + ruleRow("Housing", sRules.home_value) + ruleRow("Ranks", sRules.ranks))}
      <h3 class="grp">${icon("pop", "👥", { size: 16 })} Towns</h3>
      <p>A town is one of URA's planning areas; its banner stands on its town centre. ${tapText("Click a banner to open the town.")}</p>
      ${townLists ? `<h4>Towns by region, largest first</h4><ul class="pd-list">${townLists}</ul>` : ""}
      ${more("The town rules in full", ruleRow("Town", cRules.town) + ruleRow("Banner", cRules.banner) + ruleRow("Capital", cRules.capital))}`;
    },

    Terrain: () => {
      const t = data.w?.tables || resolveTables(data.world.tables);
      const notes = data.world.tables?.notes || {};
      const swatch = (x) => (x.color ? `<span class="swatch" style="background:${esc(x.color)}"></span>` : "");
      const used = (counts) => (x) => (counts.get(x.id) || 0) > 0;
      const luCount = countBy("landuse"), coverCount = countBy("cover"), reliefCount = countBy("relief");
      const waterCount = countBy("water", false);
      const row = (counts, extra = () => "") => (x) => `<tr><td class="nm">${swatch(x)}<b>${esc(x.name)}</b></td><td>${esc(x.rule || "")}${extra(x)}</td>
        <td class="num">${int(counts.get(x.id) || 0)}</td></tr>`;
      const zones = (x) => (Array.isArray(x.mp19) && x.mp19.length ? `<br><span class="muted">Master Plan 2025: ${esc(x.mp19.join(", "))}</span>` : "");
      const head = (what) => `<tr><th>${esc(what)}</th><th>Rule</th><th class="num">Hexes</th></tr>`;
      const foreign = data.world.foreign || [];
      return `
      ${h2("terrain", "🗺️", "Terrain")}
      <p>Each hex is drawn from its land use (URA's Master Plan 2025, with 2026 amendments), its land cover (ESA WorldCover 2021) and its ground
      height (the Copernicus GLO-30 surface model). The Land use, Land cover and Relief tables below count Singapore's land hexes on the map; the Water table counts the whole map frame (Singapore and surrounding waters).</p>
      <h4>${icon("l-landuse", "🗺️", { size: 16 })} Land use</h4>
      <p>The dominant Master Plan 2025 land use of the hex sets its colour and its buildings; the plot ratio sets their
      height.</p>
      <div class="pd-scroll"><table>${head("Land use")}${t.landuse.filter((x) => x.id > 0 && used(luCount)(x)).map(row(luCount, zones)).join("")}</table></div>
      ${notes.landuse ? more("The land-use rule in full", rule(notes.landuse)) : ""}
      <h4>${icon("l-forest", "🌳", { size: 16 })} Land cover</h4>
      <div class="pd-scroll"><table>${head("Cover")}${t.cover.filter((x) => x.id > 0 && used(coverCount)(x)).map(row(coverCount)).join("")}</table></div>
      ${notes.cover ? more("The land-cover rule in full", rule(notes.cover)) : ""}
      <h4>Relief</h4>
      <div class="pd-scroll"><table>${head("Relief")}${t.relief.filter(used(reliefCount)).map(row(reliefCount)).join("")}</table></div>
      ${notes.relief ? more("The relief rule in full", rule(notes.relief)) : ""}
      <h4>Ground height</h4>
      ${rule(notes.elev)}
      <h4>${icon("r-reservoir", "💧", { size: 16 })} Water</h4>
      <div class="pd-scroll"><table><tr><th>Water</th><th>Rule</th><th class="num">Hexes</th></tr>${t.water.filter((x) => x.id > 0).map(row(waterCount)).join("")}</table></div>
      ${notes.water ? more("The water rule in full", rule(notes.water)) : ""}
      ${notes.rivers ? `<h4>Rivers</h4>${rule(notes.rivers)}` : ""}
      <h4>Beyond the borders</h4>
      ${foreign.length ? `<p>${foreign.map((f) => `${esc(f.province ? `${f.province} (${f.name})` : f.name)}: ${plural(f.cells, "hex", "hexes")}`).join("; ")}. Drawn under a light fog: shown for context, not mapped.</p>` : ""}
      ${rule(notes.foreign)}`;
    },

    Lenses: () => {
      const lf = data.lenses || {};
      const storage = lf.storage || {};
      const BY = { county: "By subzone", town: "By town", land: "By hex", world: "From the map" };
      const end = (l, v) => (l.format === "int" ? (Number.isInteger(v) ? int(v) : num(v, 1)) : formatValue(l.format, v));
      const range = (l) => {
        if (l.format === "category") return plural((l.categories || []).length, "category", "categories");
        const [a, b] = l.domain || [];
        return `${end(l, a)} to ${end(l, b)}`;
      };
      const marks = (l) => [
        Array.isArray(l.estimated) && l.estimated.length ? `<span class="pd-mark" title="Estimates made here">≈ estimate</span>` : "",
        Array.isArray(l.lower_bound) && l.lower_bound.length ? `<span class="pd-mark" title="Some values are lower bounds">≥ at least</span>` : "",
      ].join("");
      const cats = (l) => (l.format === "category" && l.categories?.length
        ? `<div class="pd-cats">${l.categories.map((c, k) => `<span title="${esc(c.description || c.name)}"><i style="background:${esc(c.color || l.ramp?.[k] || "#888")}"></i>${esc(c.name)}</span>`).join("")}</div>` : "");
      const groups = lf.groups?.length ? lf.groups : [{ id: null, name: "" }];
      return `
      ${h2("layers", "▤", "Lenses")}
      <p>Lenses recolour the map by one measure. A lens has one value per subzone, per town or per hex: a hex shows the
      value of the subzone or the town it belongs to, or its own. Land use and land cover are read from the map itself.</p>
      ${more("How a lens stores its values", `<ul class="pd-list">${Object.entries(storage).map(([k, v]) => `<li><b>${esc(BY[k] || k)}</b>: ${esc(v)}</li>`).join("")}</ul>`)}
      <p>The legend shows what each colour stands for ${tapText("(hover or drag it to show only that range)")}, the lens's caveat,
      its date and its source; hexes with no figure are grey. Most legends also show how many hexes fall at each value, but
      the Constituencies legend only names them. ≈ marks a lens whose values are estimates made here, ≥ a value that is
      only a lower bound. All lenses: ${esc(lf.vintage || "")}.</p>
      ${groups.map((g) => {
        const ls = (lf.lenses || []).filter((l) => !g.id || l.group === g.id);
        if (!ls.length) return "";
        return `${g.name ? `<h3 class="grp">${icon(`g-${g.id}`, "", { size: 16 })} ${esc(g.name)}</h3>` : ""}${ls.map((l) => `
          <div class="lens-entry"><div class="le-ic">${glyph(l, 26)}</div><div>
          <h4>${esc(l.name)}${LEVEL_TEXT[l.level] ? ` <span class="muted">· ${esc(LEVEL_TEXT[l.level].toLowerCase())}</span>` : ""}${marks(l)}</h4>
          <p>${esc(l.description || "")}</p>
          ${l.note ? `<p class="pd-note">${esc(l.note)}</p>` : ""}
          ${cats(l)}
          <i class="le-ramp" style="background:linear-gradient(90deg, ${(l.ramp || []).map(esc).join(",")})"></i>
          <span class="muted">${esc(l.unit || "")} · ${l.format === "category" ? "" : `${esc(l.scale || "linear")} scale, `}${esc(range(l))}${
            l.higher_is === "good" ? " · higher is better" : l.higher_is === "bad" ? (l.format === "m" ? " · nearer is better" : " · higher is worse") : ""}<br>
          ${esc(l.vintage || "")}${(l.sources || [l.source]).length ? ` · ${(l.sources || [l.source]).map(sourceRef).join("; ")}` : ""}</span></div></div>`).join("")}`;
      }).join("")}`;
    },

    Resources: () => {
      const r = data.resources;
      if (!r?.types?.length) return `${h2("resources", "⛏️", "Resources")}<p class="muted">This data build has no resources layer.</p>`;
      const notes = r.notes || {};
      const byType = new Map();
      for (const it of r.items || []) {
        if (!byType.has(it.type)) byType.set(it.type, []);
        byType.get(it.type).push(it);
      }
      const resMark = (rec, partial = false) => {
        const est = Array.isArray(rec?.estimated) && rec.estimated.includes("value");
        const lb = partial || (Array.isArray(rec?.lower_bound) && rec.lower_bound.includes("value"))
          || /lower bound/i.test(rec?.value_kind || "");
        return est && lb ? "≈ ≥ " : lb ? "≥ " : est ? "≈ " : "";
      };
      const val = (v, unit, rec, partial = false) => {
        const u = unit === "mapped outlines" && v === 1 ? "mapped outline" : unit;
        return fin(v) ? `${resMark(rec, partial)}${Number.isInteger(v) ? int(v) : num(v, 2).replace(/\.?0+$/, "")}${u ? ` ${u}` : ""}` : "";
      };
      const where = (it) => (it.cbsa ? townName(it.cbsa) : it.offshore ? "at sea (no town)" : "");
      const siteRow = (it) => `<tr><td class="nm">${esc(it.name)}</td>
        <td class="num">${fin(it.value) ? esc(val(it.value, it.unit, it)) : `<span class="muted">no figure</span>`}</td>
        <td>${esc(it.value_kind ? String(it.value_kind).replace(/^(?:≈|≥|≈\s*≥)\s*/, "") : "")}</td><td>${esc(where(it))}</td></tr>`;
      const siteTable = (items) => {
        const headRow = `<tr><th>Site</th><th class="num">Figure</th><th>What the figure is</th><th>Town</th></tr>`;
        const first = items.slice(0, SITES_SHOWN), rest = items.slice(SITES_SHOWN);
        return `<div class="pd-scroll"><table>${headRow}${first.map(siteRow).join("")}</table></div>${
          rest.length ? more(`Show ${plural(rest.length, "more site")}`, `<div class="pd-scroll"><table>${headRow}${rest.map(siteRow).join("")}</table></div>`) : ""}`;
      };
      const total = (t) => {
        const s = r.summary?.national?.[t.id];
        if (!s) return "";
        if (t.additive === false || s.additive === false) return `<p class="pd-note">No total: ${esc(notes.not_additive || "these figures are not additive.")}</p>`;
        if (!fin(s.value)) return `<p class="muted">No site has a published figure.</p>`;
        const partial = fin(s.valued) && fin(s.count) && s.valued < s.count;
        return `<p>Mapped sites together: <b>${esc(val(s.value, s.unit, s, partial))}</b> <span class="muted">(${int(s.valued)} of ${plural(s.count, "site")} have a figure)</span></p>`;
      };
      const cats = Object.keys(CATEGORY).filter((c) => r.types.some((t) => t.category === c));
      for (const t of r.types) if (!cats.includes(t.category)) cats.push(t.category);
      const national = (r.national || []).map((x) => `<tr><td class="nm"><b>${esc(x.name)}</b>${x.detail ? `<br><span class="muted">${esc(x.detail)}</span>` : ""}</td>
        <td class="num">${esc(val(x.value, x.unit, x))}${x.value_kind ? `<br><span class="muted">${esc(x.value_kind)}</span>` : ""}</td>
        <td>${esc([x.year, x.as_of].filter((v) => v != null).join(", "))}</td><td>${x.source_title ? esc(x.source_title) : sourceRef(x.source)}</td></tr>`).join("");
      const listRows = (rows, why = "why") => rows.map((x) => `<li><b>${esc(x.name)}</b>${x[why] ? `: ${esc(x[why])}` : ""}</li>`).join("");
      return `
      ${h2("resources", "⛏️", "Resources")}
      <p>Resources mark Singapore's power stations, refineries and LNG terminal, its waste-to-energy plants and landfill,
      its desalination and NEWater plants and reservoirs, its floating solar farms, data centres and fish farms on the hexes
      where they are. Press <b>R</b> to show or hide them. When zoomed out, a hex shows its highest-ranked site; zoom in to
      see more. Each site keeps the figure its source publishes, in that source's unit, and says what the figure is.</p>
      ${rule(notes.estimates)}
      ${more("How the lists and figures are kept", rule(notes.lists) + rule(notes.values) + rule(notes.not_additive))}
      ${more("Where the sites are drawn", rule(notes.placement) + rule(notes.offshore))}
      ${cats.map((c) => `<h3 class="grp">${esc(CATEGORY[c] || c)}</h3>${r.types.filter((t) => t.category === c).map((t) => {
        const items = byType.get(t.id) || [];
        return `<div class="pd-entry">
          <div class="pd-ic"><span class="res-ic" style="background:${esc(t.color || "#24384f")};color:${inkOn(t.color)}">${glyph(t, 20)}</span></div>
          <div><h4>${esc(t.name)} <span class="muted">· ${plural(items.length, "site")} · figures in ${esc(t.unit || "")}</span></h4>
          ${rule(t.description)}
          ${total(t)}
          ${items.length ? siteTable(items) : ""}
          <p class="muted">Source: ${sourceRef(t.source)}</p></div></div>`;
      }).join("")}`).join("")}
      ${national ? `<h3 class="grp">National figures, as published</h3><div class="pd-scroll"><table><tr><th>Figure</th><th class="num">Value</th><th>Date</th><th>Source</th></tr>${national}</table></div>` : ""}
      ${(r.planned || []).length ? `<h4>Planned or under construction (not on the map)</h4><ul class="pd-list">${listRows(r.planned, "detail")}</ul>` : ""}
      ${(r.unplaced || []).length ? `<h4>Operating, but with no position (not on the map)</h4><ul class="pd-list">${listRows(r.unplaced)}</ul>` : ""}
      ${(r.not_included || []).length ? `<h4>Not included</h4><ul class="pd-list">${listRows(r.not_included)}</ul>` : ""}`;
    },

    Sources: () => {
      const list = data.sources || [];
      if (!list.length) return `<p role="status">${sourceStatus === "loading" ? "Loading sources…" : "The source catalogue is unavailable."}</p>`;
      const files = list.reduce((a, s) => a + (s.files || []).length, 0);
      const bytes = list.reduce((a, s) => a + (s.files || []).reduce((b, f) => b + (f.bytes || 0), 0), 0);
      const dates = list.flatMap((s) => s.retrieved || []).filter(Boolean).sort();
      const when = dates.length ? (dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} to ${dates.at(-1)}`) : "";
      let group = null;
      const entries = list.map((s, k) => {
        const fl = s.files || [];
        const head = group !== s.group ? `<h3 class="grp">${esc(s.group || "Other sources")}</h3>` : "";
        group = s.group;
        const retrieved = Array.isArray(s.retrieved) ? (s.retrieved[0] === s.retrieved[1] ? s.retrieved[0] : s.retrieved.join(" to ")) : "";
        const homepage = /^https?:\/\//i.test(String(s.homepage || "")) ? s.homepage : "";
        return `${head}<h4>${esc(s.title)}</h4>
        <p>${esc(s.description || "")}<br>
        <span class="muted">${esc(s.publisher || "")} · ${esc(s.license || "")}${s.vintage ? ` · ${esc(s.vintage)}` : ""}${
          homepage ? ` · <a href="${esc(homepage)}" target="_blank" rel="noopener noreferrer">homepage</a>` : ""}</span>
        ${(s.used_for || []).length ? `<br><span class="muted">Used for: ${esc(s.used_for.join("; "))}</span>` : ""}
        ${(s.cited_by || []).length ? `<br><span class="muted">Shown in: ${esc(s.cited_by.map(fileName).join(", "))}${retrieved ? ` · retrieved ${esc(retrieved)}` : ""}</span>` : ""}</p>
        ${fl.length ? `<table>${fl.slice(0, FILES_SHOWN).map(fileRow).join("")}</table>${fl.length > FILES_SHOWN
          ? `<details class="pd-more" data-src="${k}"><summary>Show all ${int(fl.length)} files</summary><table></table></details>` : ""}` : ""}`;
      }).join("");
      return `
      ${h2("pedia", "📖", "Sources")}
      <p>${plural(list.length, "source")} and ${plural(files, "file")} (${esc(mb(bytes))} of downloads${when ? `, retrieved ${esc(when)}` : ""}).
      Each file lists its public download or reference address (or an extract description where no direct download address is published), retrieval date, size and SHA-256 checksum.</p>
      ${entries}`;
    },
  };

  // Long file lists fill in when opened (mss_rainfall has 493 files).
  body.addEventListener("toggle", (e) => {
    const d = e.target;
    if (!(d instanceof HTMLDetailsElement) || !d.open || d.dataset.src == null || d.dataset.filled) return;
    const s = (data.sources || [])[+d.dataset.src];
    const rest = (s?.files || []).slice(FILES_SHOWN);
    d.querySelector("table").innerHTML = rest.map(fileRow).join("");
    d.dataset.filled = "1";
  }, true);

  const show = (name) => {
    const route = COVERAGE_ROUTE.exec(name);
    if (route || name === "Town coverage") {
      const code = route?.[1]?.toUpperCase();
      coverage.town = code && towns().some(t => t.id === code) ? code : null;
      name = "Town coverage";
    }
    name = ALIASES[name] || name;
    if (!Object.hasOwn(pages, name)) name = "About this map";
    currentPage = name;
    if (name === "Sources" && !data.sources?.length) sourceStatus = "loading";
    body.innerHTML = pages[name]();
    if (Object.hasOwn(reports, name)) loadReport(body.querySelector("[data-report]"), name);
    if (!data.sources?.length && data.loadSources && (name === "Sources" || body.querySelector("[data-source-name]"))) {
      data.loadSources().then((rows) => {
        if (!rows && currentPage === "Sources") {
          sourceStatus = "unavailable";
          body.innerHTML = pages.Sources();
        }
      });
    }
    body.scrollTop = 0;
    nav.querySelectorAll("button").forEach((b) => {
      const on = b.dataset.page === name;
      b.classList.toggle("active", on);
      b.setAttribute("aria-current", on ? "page" : "false");
    });
    data.pageChanged?.();
  };
  nav.innerHTML = `<div class="hd">Almanac</div>` + Object.keys(pages).map((p) => `<button data-page="${esc(p)}">${esc(p)}</button>`).join("");
  nav.onclick = (e) => {
    const b = e.target.closest("button[data-page]");
    if (b) show(b.dataset.page);
  };
  const close = () => {
    if (modal.hidden) return;
    modal.hidden = true;
    const opener = restoreFocus?.isConnected && restoreFocus !== document.body ? restoreFocus : document.getElementById("btn-pedia");
    opener?.focus();
    restoreFocus = null;
    data.pageChanged?.();
  };
  modal.onclick = (e) => {
    if (e.target === modal || e.target.closest("[data-close]")) close();
    else if (e.target.closest("[data-coverage-pilot]")) open("Tengah");
  };
  // Keep Tab inside the dialog.
  modal.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = [...card.querySelectorAll("button, select, a[href], summary, [tabindex]:not([tabindex='-1'])")].filter((x) => x.offsetParent);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  const open = (page = "About this map", coverageCategory = null) => {
    if (coverageCategory) coverage.category = coverageCategory;
    if (modal.hidden) restoreFocus = document.activeElement;
    modal.hidden = false;
    show(page);
    (nav.querySelector("button.active") || card.querySelector("[data-close]"))?.focus();
  };
  // Keep the previous Almanac page in browser history when a reader visits Data changes.
  const slugs = Object.fromEntries(Object.keys(pages).map(name => [name, name.toLowerCase()]));
  Object.assign(slugs, { "About this map": "about", "Data changes": "changes", "Town coverage": "coverage" });
  return {
    hashPage: {
      get() {
        if (modal.hidden) return null;
        return currentPage === "Town coverage" && coverage.town ? `coverage-${coverage.town}` : slugs[currentPage];
      },
      set(slug) {
        const route = COVERAGE_ROUTE.exec(slug);
        if (route) {
          if (modal.hidden || currentPage !== "Town coverage" || (route[1]?.toUpperCase() || null) !== coverage.town) open(slug);
          return;
        }
        const name = Object.keys(slugs).find((page) => slugs[page] === slug);
        if (!name) close();
        else if (modal.hidden || name !== currentPage) open(name);
      },
    },
    refreshLenses() {
      if (!modal.hidden && currentPage === "Lenses") body.innerHTML = pages.Lenses();
    },
    refreshSources() {
      if (modal.hidden) return;
      if (currentPage === "Sources") body.innerHTML = pages.Sources();
      else for (const span of body.querySelectorAll("[data-source-name]")) span.textContent = srcName(span.dataset.sourceName);
    },
    open,
    close,
    get isOpen() {
      return !modal.hidden;
    },
  };
}
