// Town art for Singapore: the town-centre tile at each town's banner cell (a mall, the MRT station, the bus
// interchange, a hawker centre and the tallest blocks of the town; the capital's cell is the CBD skyline), the dot
// used for towns when hexes are small, and the capital's star.
//
// The town centre itself is painted by render/art/urban.js. It is drawn INSIDE the terrain pass (terrain.js calls
// urban.js planUrbanCell for the banner cell, which recognises the town), so its towers are depth-sorted with the
// neighbouring estates; this file only adds the dot when zoomed out, and paints the town centre directly when no
// terrain pass drew it (a lens is on, the cell's land use is not a built one, or a caller such as the dev gallery
// draws a tile on its own).
//
// Interface (used by render/map.js, render/art/terrain.js, render/banners.js and web/dev/gallery.js):
//
//   cityTileVisible(city, Rpx) → bool     is the town drawn at all: the capital and towns of at least 20,000 residents
//                                         (cities.json `metro`); the rest show only their banner
//   cityIsDot(city, Rpx) → bool           true at every zoom: no Singapore town covers its cell with a city.js tile, so
//                                         terrain.js never skips a town's cell (urban.js draws the town centre there)
//   townCentreShown(city, Rpx) → bool     (from urban.js) the zooms where the town centre shows instead of a dot:
//                                         towns of 100,000+ and the capital from mid zoom, the others from near
//   cityClass(population) → {id, ...}     size class of a town (for labels): town, large town, regional centre
//   metroSpill(w) → Map(cell → pseudo-city)  usaciv spread big cities into neighbouring hexes. Every Singapore cell
//                                         draws its own land use, so this is kept for its callers but is INERT: the
//                                         map is always empty (SPILL_MIN_POP is Infinity)
//   drawCityTile(ctx, city, x, y, R, {Rpx, s, lod, selected, stateColor, seed, lens})
//     ctx        2D context in WORLD transform (map units; s css px per unit applied)
//     city       a cities.json record (population, metro, capital)
//     x, y, R    hex centre and radius in map units
//     Rpx        hex radius in css px; s css px per unit; lod "far"|"mid"|"near"|"close" (optional)
//     seed       per-town integer for deterministic variation (map.js passes city.cell)
//     lens       truthy when a lens is on (no terrain art is drawn then): the town shows as its dot
//   Draws the dot when townCentreShown() is false (or under a lens); otherwise nothing if a terrain pass drew the
//   town centre (urban.js urbanDrewTown), else the town centre itself. The caller checks cityTileVisible() first.
//   stateColor and selected are accepted and unused (the selection ring is map.js drawOverlay's).
//   drawCityDot(ctx, x, y, R, {Rpx, s, capital, population})  the zoomed-out marker; drawCapitalLandmark the star.
import { townCentreShown, isTownCentreTown, urbanDrewTown, drawUrbanTownCentre, clearUrbanPlans } from "./urban.js";
import { lodFor } from "./lod.js";

export { townCentreShown };

/** No Singapore town covers its cell with a city.js tile (see the header): terrain.js keeps drawing the cell. */
export const cityIsDot = (_city, _Rpx) => true;

/** The capital and the towns with a town centre are drawn; the rest show only their banner. */
export const cityTileVisible = (city, _Rpx) => isTownCentreTown(city);

// --- metro spill (inert) ----------------------------------------------------------------------------------------
// usaciv spread the art of 1.5M+ metros into their most built-up neighbours. Here every built cell draws its own
// land use (urban.js), so the spread is switched off by an unreachable threshold; the function stays for its callers
// (terrain.js, map.js, ext/layers/model.js) and always returns an empty map.
const SPILL_MIN_POP = Infinity;
const spills = new WeakMap(); // world → Map(cell → pseudo-city)
export function metroSpill(w) {
  let out = spills.get(w);
  if (out) return out;
  out = new Map();
  for (const [cell, city] of w.cityByCell || []) {
    if (!(city.population >= SPILL_MIN_POP)) continue;
    for (let d = 0; d < 6; d++) {
      const j = w.grid.neighbour(cell, d);
      if (j < 0 || w.water[j] || w.cityByCell.has(j) || out.has(j)) continue;
      out.set(j, { id: `spill-${j}`, name: city.name, capital: false, of: city, population: city.population / 4 });
      break;
    }
  }
  spills.set(w, out);
  return out;
}

// --- size classes (labels only; the art reads population directly) ---------------------------------------------
export const CITY_CLASSES = [
  { id: "town", min: 0 },
  { id: "large town", min: 1e5 },
  { id: "regional centre", min: 2e5 },
];
export function cityClass(population) {
  let c = CITY_CLASSES[0];
  for (const k of CITY_CLASSES) if (population >= k.min) c = k;
  return c;
}

/** Drop the cached town-centre plans (after changing the art at runtime; sprites.js clearSprites drops the pixels). */
export function clearCitySprites() {
  clearUrbanPlans();
}

// --- public drawing --------------------------------------------------------------------------------------------------

export function drawCityTile(ctx, city, x, y, R, opts = {}) {
  const { Rpx = R, s = 1 } = opts;
  if (!isTownCentreTown(city)) return;
  // opts.lens: under a lens the terrain pass draws no art, so the town shows as its dot (map.js may pass it)
  if (opts.lens || !townCentreShown(city, Rpx)) {
    drawCityDot(ctx, x, y, R, { Rpx, s, capital: !!city.capital, population: city.population });
    return;
  }
  if (urbanDrewTown(city)) return; // the terrain pass drew it, depth-sorted with its neighbours
  drawUrbanTownCentre(ctx, city, x, y, R, { Rpx, lod: opts.lod ?? lodFor(Rpx), seed: opts.seed ?? city.cell ?? 0, opaque: true });
}

/** The marker for a town at small zoom: a cream-and-bronze disc on a dark rim, ringed for the big towns (150,000+);
 *  the capital gets a gold star. Neutral, so dots never read as region-coloured confetti or as resources. */
export function drawCityDot(ctx, x, y, R, { Rpx, s, capital = false, population = 0 }) {
  const big = population >= 1.5e5;
  const r = Math.max((big ? 2.8 : 2.1) / s, R * (Rpx < 9 ? (big ? 0.34 : 0.27) : 0.19));
  ctx.beginPath();
  ctx.arc(x + 0.6 / s, y + 0.9 / s, r * 1.1, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0,0,0,.38)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  const gr = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  gr.addColorStop(0, "#fff6dc");
  gr.addColorStop(0.6, "#e6d2a2");
  gr.addColorStop(1, "#a9844a");
  ctx.fillStyle = gr;
  ctx.fill();
  ctx.strokeStyle = "rgba(28,20,10,.9)";
  ctx.lineWidth = 1 / s;
  ctx.stroke();
  if (big) {
    ctx.beginPath();
    ctx.arc(x, y, r * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(70,50,22,.75)";
    ctx.fill();
  }
  if (capital) drawCapitalLandmark(ctx, x, y - r * 0.05, r * 4.2, { s });
}

/** The capital marker used with dots: a small gold star, the map's own marker. */
export function drawCapitalLandmark(ctx, x, y, R, { s = 1 } = {}) {
  ctx.beginPath();
  star(ctx, x, y, Math.max(R * 0.2, 3.2 / s));
  ctx.fillStyle = "#ffe08a";
  ctx.fill();
  ctx.strokeStyle = "rgba(60,40,0,.85)";
  ctx.lineWidth = 1 / s;
  ctx.stroke();
}

function star(ctx, x, y, r) {
  for (let k = 0; k < 10; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 5;
    const rr = k % 2 ? r * 0.45 : r;
    k ? ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr) : ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}
