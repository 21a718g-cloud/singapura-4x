// The town panel: one of the 55 URA planning areas (cities.json). Its yields ranked among the towns, its residents
// (SingStat, June of the data year), its constituencies, its GHS 2025 figures (by where residents live), its housing
// (last 12 months) and its residents' industries.
import { css } from "../color.js";
import { esc, km2, noteFor } from "../format.js";
import { isCapital } from "../world.js";
import {
  yieldGrid, yieldNotes, residentRows, censusRows, housingRows, industrySection, wireIndustryToggle, popLine, showPanel, hidePanel,
  rulesFor, rankCounts, opensPanel,
} from "./infoPanel.js";

const BOUNDARIES_NOTE = "Boundaries from the Elections Department. Towns and constituencies do not share borders, so a town can lie in several.";

// The town's constituencies (w.government, once government.json has arrived), as a section of the panel after the
// residents': each name is a button that opens the constituency's panel, then a note on where the boundaries come from.
// It names no member: the constituency's own panel does, with its source and its date. The section is in the scrolling
// part of the panel, never in its head (a phone's sheet is short, and touch scrolling cannot start in the head). null
// before the file arrives, and for a town in no constituency.
function constituencySection(city, ctx) {
  const g = ctx.w.government;
  const records = g ? g.ofTown(city.id) : [];
  if (!records.length) return null;
  const names = records.map((r) => (ctx.onConstituency
    ? `<button class="chip" data-constituency="${esc(r.id)}" title="Show ${esc(r.name)} on the map">${esc(r.name)}</button>`
    : `<span class="chip">${esc(r.name)}</span>`)).join("");
  return {
    title: `Constituencies · ${esc(g.doc.election.month.slice(0, 4))} boundaries`,
    html: `<div class="chips">${names}</div><p class="cp-note">${esc(BOUNDARIES_NOTE)}</p>`,
  };
}

const wireConstituencies = (place, ctx) =>
  place.querySelectorAll("[data-constituency]").forEach((b) => opensPanel(b, () => ctx.onConstituency(ctx.w.government.byId.get(b.dataset.constituency))));

/**
 * The constituencies file arrived after this town's panel was drawn: add the section where the panel would have drawn
 * it (the third, before the GHS section) and leave the rest of the panel as it is (nothing flickers, and no scroll or
 * focus is lost). A town in no constituency gets none.
 */
export function fillConstituencySection(panel, city, ctx) {
  const spec = constituencySection(city, ctx);
  if (!spec) return;
  const section = document.createElement("section");
  section.className = "cp-section";
  section.innerHTML = `<h3>${spec.title}</h3>${spec.html}`;
  panel.querySelectorAll(".cp-section")[2].before(section);
  wireConstituencies(section, ctx);
}

/**
 * ctx: {w, nation, cities, citiesFile?, onClose, onPedia, onState(stateIndex), onConstituency(record)?}
 * The constituency names are plain chips without onConstituency, as the region is without onState. Pressing one opens
 * the constituency's panel in place of this one.
 */
export function openCityPanel(city, ctx) {
  const { w, nation } = ctx;
  const n = nation.nation || {};
  const rules = rulesFor(ctx, "city");
  const towns = ctx.cities || (typeof window !== "undefined" ? window.__app?.data?.cities : null) || [city];
  const owner = city.cell != null ? w.raw.owner[city.cell] : -1;
  const col = css(w.stateColor[owner] || [190, 190, 190]);
  const keys = (nation.yields || []).map((y) => y.key);

  // The town's region as a link to its panel, then its subzones and area.
  const regions = (city.states || [])
    .map((abbr) => ({ abbr, i: w.raw.states.findIndex((s) => s.abbr === abbr) }))
    .map(({ abbr, i }) => {
      const name = w.raw.states[i]?.name || abbr;
      return i >= 0 && ctx.onState
        ? `<button class="chip" data-state="${i}" title="Open ${esc(name)}">${esc(name)}</button>`
        : `<span class="chip">${esc(name)}</span>`;
    })
    .join("");
  const nSub = Array.isArray(city.counties) ? city.counties.length : 0;
  const facts = [nSub ? `${nSub} subzone${nSub === 1 ? "" : "s"}` : "", Number.isFinite(city.area_km2) ? km2(city.area_km2) : ""]
    .filter(Boolean).map((t) => `<span class="chip plain">${esc(t)}</span>`).join("");

  const cap = isCapital(city);
  const capTip = cap && nation.capital?.address ? `Holds Parliament House (${nation.capital.address})` : "Holds Parliament House";
  const hasCensus = city.census_counts != null || Number.isFinite(city.employed);
  const census = hasCensus
    ? censusRows(city, n, rules)
    : `<p class="cp-note">${esc(noteFor(city, "census") || rules.census || "No GHS 2025 figure for this town.")}</p>`;
  const indSec = industrySection(city, nation);
  const year = Array.isArray(city.growth_years) ? city.growth_years[1] : nation.year;

  showPanel({
    kind: "city",
    kindLabel: cap ? "Town · capital" : "Town",
    stripe: col,
    title: city.name,
    titleHtml: `${cap ? `<span class="cap" title="${esc(capTip)}">★</span> ` : ""}${esc(city.name)}`,
    sub: `${esc(city.full || "")}${regions || facts ? `<div class="chips">${regions}${facts}</div>` : ""}`,
    headExtra: popLine(city, n),
    sections: [
      { title: "Yields · rank among towns", html: `<div class="yield-grid">${yieldGrid(nation, city, { ranks: city.ranks, rankOf: rankCounts(towns, keys), rows: towns, scope: "towns" })}</div>${yieldNotes(nation, city)}` },
      { title: `Residents · June ${esc(year ?? "")}`, html: residentRows(city, n, rules) },
      constituencySection(city, ctx), // none until the file is there: fillConstituencySection adds it then
      ctx.onPedia ? {
        title: "Services and bus journeys",
        html: `<button type="button" class="chip" data-town-coverage>Compare town coverage</button>
          ${city.id === "TH" ? '<button type="button" class="chip" data-tengah-study>Explore the Tengah coverage study</button>' : ""}`,
      } : null,
      { title: "GHS 2025 · where residents live", html: census },
      { title: "Housing · last 12 months", html: housingRows(city, n, rules) },
      indSec,
    ],
    foot: `Sources: ${esc(nation.vintage || "")}. Ranks among the towns with a figure (1 = largest; #9= is a place shared with others). ≈ estimate · ≥ at least · SG = Singapore.`,
    onClose: ctx.onClose,
    onPedia: ctx.onPedia,
    wire(panel) {
      panel.querySelectorAll("[data-state]").forEach((b) => opensPanel(b, () => ctx.onState(+b.dataset.state)));
      panel.querySelector("[data-town-coverage]")?.addEventListener("click", () => ctx.onPedia(`coverage-${city.id}`));
      panel.querySelector("[data-tengah-study]")?.addEventListener("click", () => ctx.onPedia("Tengah"));
      wireConstituencies(panel, ctx);
      wireIndustryToggle(panel);
    },
  });
}

export const closeCityPanel = hidePanel;
