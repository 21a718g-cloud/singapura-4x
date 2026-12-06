// The region panel: one of URA's five planning regions (states.json, in world.json order CR, ER, NR, NER, WR).
// Its yields ranked among the regions, its residents, its GHS 2025 figures (over the towns GHS 2025 names,
// with the note on the towns it leaves out), its housing and residents' industries, and its towns.
import { css } from "../color.js";
import { esc, km2, noteFor, popShort } from "../format.js";
import { isCapital } from "../world.js";
import {
  yieldGrid, yieldNotes, residentRows, censusRows, housingRows, industrySection, wireIndustryToggle, popLine, showPanel, rulesFor, rankCounts,
  opensPanel,
} from "./infoPanel.js";

/**
 * Opens the panel for region `idx` (index into world.json states / states.json rows).
 * ctx: {w, nation, states (states.json rows or null), cities, statesFile?, onClose, onPedia, onCity(city)}
 */
export function openStatePanel(idx, ctx) {
  const { w, nation } = ctx;
  const n = nation.nation || {};
  const rules = rulesFor(ctx, "state");
  const geo = w.raw.states[idx] || {};
  // states.json is in the same order as world.json states; fall back to matching by code.
  let st = ctx.states?.[idx];
  if (st && geo.fips && st.fips && st.fips !== geo.fips) st = ctx.states.find((s) => s.fips === geo.fips);
  st = st || { ...geo };
  const name = st.name || geo.name || "Region";
  const abbr = st.abbr || geo.abbr || "";
  const regions = ctx.states || [];
  const keys = (nation.yields || []).map((y) => y.key);

  // Its towns, largest first: states.json `towns` (population order), else the towns whose region it is.
  const all = ctx.cities || [];
  const byId = new Map(all.map((c) => [c.id, c]));
  const towns = Array.isArray(st.towns) ? st.towns.map((id) => byId.get(id)).filter(Boolean)
    : all.filter((c) => (c.states || []).includes(abbr));
  const townRows = towns.length
    ? `<div class="city-list">${towns
        .map((c) => `<button class="city-row" data-city="${esc(c.id)}" title="${esc(c.full || c.name)}">
            <span class="cr-name">${isCapital(c) ? "★ " : ""}${esc(c.name)}</span>
            <span class="cr-pop">${c.population > 0 ? popShort(c.population) : "no residents"}</span><span class="cr-go" aria-hidden="true">›</span></button>`)
        .join("")}</div>`
    : `<p class="muted">No towns in this region's data.</p>`;

  const hasData = st.population != null || st.yields;
  const sub = [towns.length ? `${towns.length} towns` : "", Number.isFinite(st.area_km2) ? km2(st.area_km2) : ""]
    .filter(Boolean).map(esc).join(" · ");
  const censusNote = noteFor(st, "census");
  const indSec = industrySection(st, nation, {
    limit: 8,
    liveNote: "Employed residents by industry, counted where they live (GHS 2025), in the towns GHS 2025 names. Green ×N = N× Singapore's share.",
    workNote: "Employed residents by industry, counted at their workplace in this region's named workplace towns (GHS 2025). Green ×N = N× Singapore's share.",
  });
  const year = Array.isArray(st.growth_years) ? st.growth_years[1] : nation.year;

  showPanel({
    kind: "state",
    kindLabel: "Region",
    stripe: css(w.stateColor[idx] || [190, 190, 190]),
    title: name,
    sub,
    headExtra: hasData ? popLine(st, n) : "",
    sections: [
      st.yields && {
        title: `Yields · rank among ${regions.length || 5} regions`,
        html: `<div class="yield-grid">${yieldGrid(nation, st, { ranks: st.ranks, rankOf: rankCounts(regions, keys), rows: regions, scope: "regions" })}</div>${yieldNotes(nation, st)}`,
      },
      hasData && { title: `Residents · June ${esc(year ?? "")}`, html: residentRows(st, n, rules) },
      hasData && { title: "GHS 2025 · where residents live", html: `${censusNote ? `<p class="cp-note">${esc(censusNote)}</p>` : ""}${censusRows(st, n, rules)}` },
      hasData && { title: "Housing · last 12 months", html: housingRows(st, n, rules) },
      indSec,
      { title: `Towns · largest first`, html: townRows },
      !hasData && { title: "Data", html: `<p class="muted">The region figures did not load: this panel shows the region's towns only.</p>` },
    ],
    foot: `Sources: ${esc(nation.vintage || "")}. Ranks among the ${regions.length || 5} regions (1 = largest; #3= is a place shared with others). ≈ estimate · ≥ at least · SG = Singapore.`,
    onClose: ctx.onClose,
    onPedia: () => ctx.onPedia?.("Regions"),
    wire(panel) {
      panel.querySelectorAll("[data-city]").forEach((b) => {
        opensPanel(b, () => {
          const c = byId.get(b.dataset.city);
          if (c) ctx.onCity(c);
        });
      });
      wireIndustryToggle(panel);
    },
  });
}
