// Draws the hex world. Two layers:
//  * drawStatic(): everything that only depends on the view, the lens and toggles (ocean, tiles, biome and
//    relief glyphs, rivers, borders, town tiles, resources, edge fog, region names). main.js renders it into an
//    offscreen cache and blits it.
//  * drawOverlay(): hover and selection, drawn every frame on top.
// `vp` is the static layer's viewport: {x0, y0, x1, y1} in map units (10 m each, world.json unit_m), `s` = css px per
// map unit, `dpr` = device pixel ratio.
// World drawing uses transform dpr·s with the origin at (x0, y0); screen-space drawing uses dpr.
//
// The tile ART lives in render/art/: terrain.js (cover + relief glyphs), city.js (city tiles, capital landmark)
// and water.js (ocean texture, foam, lakes, rivers). This file orders the layers and draws the map furniture
// (borders, resources, region names, fog, selection). web/dev/art.html shows every art piece side by side.
import { css, shade, smoothstep } from "../color.js";
import { OCEAN_DEEP_CSS } from "../terrain.js";
import { LABEL_FONT, LABEL_SPACING, FOREIGN, stateIndex, stateOutline } from "../world.js";
import { drawIcon, hasIcon } from "../icons.js";
import { drawTerrainGlyphs, GLYPHS_MIN_RPX } from "./art/terrain.js";
import { drawCityTile, cityTileVisible, cityIsDot, metroSpill } from "./art/city.js";
import { drawSeaColours, drawWater, drawShore, drawRivers, strokeSegs } from "./art/water.js";
import { lodFor } from "./art/lod.js";
import { bannerZones } from "./banners.js";

export const OCEAN_BG = OCEAN_DEEP_CSS;
export { cityIsDot } from "./art/city.js";

/**
 * z order of the built-in steps of drawStatic(). A registered static layer (app.registerStaticLayer, passed here as
 * opts.layers) with z between two steps draws after the lower one and before the higher one; a layer whose z equals
 * a step's draws right after that step. Suggested slots:
 *   45  tile improvements under the rivers (farms, terrain decals)
 *   55  roads and railroads (above rivers and borders, below the city tiles)
 *   58  protected land and hazard washes on hexes
 *   65  sites on hexes: ports, airports, wonders, district plaques (above city tiles, under the fog)
 *   85  trade routes and other long lines over everything on the map (above resources, below region names)
 *   95  labels above the region names (rarely needed)
 */
export const Z = Object.freeze({
  WATER: 10, LAND: 20, GRID: 30, GLYPHS: 40, RIVERS_BORDERS: 50, CITIES: 60, FOG: 70, RESOURCES: 80, LABELS: 90,
});

/** Is a static layer drawn at this zoom? (its visible() and its minRpx / maxRpx range) */
export function layerActive(l, Rpx) {
  if (!l || typeof l.draw !== "function") return false;
  if (l.minRpx != null && Rpx < l.minRpx) return false;
  if (l.maxRpx != null && Rpx >= l.maxRpx) return false;
  try {
    return typeof l.visible !== "function" || l.visible() !== false;
  } catch (err) {
    layerError(l, "visible", err);
    return false;
  }
}

const failedLayers = new WeakSet();
/** Log a layer's first failure (per layer object) and carry on; the rest of the map still draws. */
export function layerError(l, what, err) {
  if (failedLayers.has(l)) return;
  failedLayers.add(l);
  console.error(`static layer "${l?.id}" ${what}() failed; it is skipped while it keeps failing`, err);
}

// Options handed to a layer's draw() / warm(): the zoom, the visible cells and transform helpers.
function layerOpts(ctx, vp, w, opts, extra) {
  const { s, dpr } = vp;
  const Rpx = w.grid.R * s;
  return {
    Rpx, s, dpr, lod: lodFor(Rpx),
    lens: opts.lens || null, selectedCity: opts.selectedCity || null, showResources: !!opts.showResources,
    snapshot: !!opts.snapshot, app: opts.app || null,
    // ctx back to world units (map units, the default when draw() is called) or to screen css px of this canvas
    world: () => ctx.setTransform(dpr * s, 0, 0, dpr * s, -vp.x0 * dpr * s, -vp.y0 * dpr * s),
    screen: () => ctx.setTransform(dpr, 0, 0, dpr, 0, 0),
    toScreen: (x, y) => [(x - vp.x0) * s, (y - vp.y0) * s],
    ...extra,
  };
}

/**
 * Draw the static layer into ctx (see the header for `vp`).
 * opts:
 *   lens            a lenses.json lens or null (terrain)
 *   showResources   draw resource icons
 *   resourceFilter  {types?: Set<typeId>, minValue?: number} | null: only matching resources are drawn
 *   selectedCity    the selected city (passed to the city art as `selected`)
 *   edgeFog = true  sea mist beyond the world's edges
 *   labels = true   the big region names
 *   hits            optional object; gets hits.resources = [{item, x, y, r}] (x, y in map units, r in css px)
 *   timings         optional {section: ms} for profiling (registered layers time as "layer:<id>")
 *   layers          registered static layers ({id, z, draw(ctx, vp, w, o), visible?, minRpx?, maxRpx?}, see
 *                   app.registerStaticLayer in main.js), drawn at their z among the steps below (see Z)
 *   app             handed to the layers as o.app
 *   snapshot        true when drawing a share image (layers see o.snapshot)
 *
 * A layer's draw(ctx, vp, w, o) starts in world units (map units; o.screen() / o.world() switch transforms) with ctx saved
 * and restored around it. o = {Rpx, s, dpr, lod, lens, selectedCity, showResources, snapshot, app, cells, range,
 * world(), screen(), toScreen(x, y) → css px}. An error is logged once per layer and the layer is skipped.
 */
export function drawStatic(ctx, vp, w, opts) {
  const { grid } = w;
  const { s, dpr } = vp;
  const R = grid.R;
  const Rpx = R * s;
  const lod = lodFor(Rpx);
  const W = w.raw.width, H = w.raw.height;
  const fullRange = grid.range(vp.x0, vp.y0, vp.x1, vp.y1);
  const { r0, r1, c0, c1 } = fullRange;
  const cw = opts.clipWorld;
  const worldT = () => ctx.setTransform(dpr * s, 0, 0, dpr * s, -vp.x0 * dpr * s, -vp.y0 * dpr * s);

  const T = opts.timings; // optional {section: ms} for profiling
  let tMark = T ? performance.now() : 0;
  const lap = (name) => {
    if (!T) return;
    // Canvas drawing is recorded and rasterized later; reading a pixel makes each section pay for its own pixels.
    if (opts.timingsFlush) ctx.getImageData(0, 0, 1, 1);
    const t = performance.now();
    T[name] = (T[name] || 0) + t - tMark;
    tMark = t;
  };
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = OCEAN_BG;
  ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  worldT();

  // Visible cells, row by row (restricted to clipWorld strips when incrementally shifting the static cache).
  const cells = [];
  if (Array.isArray(cw) && cw.length) {
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * grid.cols + c;
        const x = grid.cx(i), y = grid.cy(i);
        for (let k = 0; k < cw.length; k++) {
          const b = cw[k];
          if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) { cells.push(i); break; }
        }
      }
    }
  } else {
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells.push(r * grid.cols + c);
  }

  // Registered static layers, by z (stable), drawn by upTo(z) before each built-in step.
  const layers = (opts.layers || []).filter((l) => layerActive(l, Rpx)).sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
  let nextLayer = 0;
  let lo = null;
  const upTo = (z) => {
    while (nextLayer < layers.length && (layers[nextLayer].z ?? 0) < z) {
      const l = layers[nextLayer++];
      lo ??= layerOpts(ctx, vp, w, opts, { cells, range: { r0, r1, c0, c1 } });
      ctx.save();
      lo.world();
      try {
        l.draw(ctx, vp, w, lo);
      } catch (err) {
        layerError(l, "draw", err);
      }
      ctx.restore();
      lap(`layer:${l.id}`);
    }
    worldT();
  };
  upTo(Z.WATER);

  // Corners grown by ~0.7px so neighbouring fills overlap (no seams).
  const grow = (R + 0.7 / s) / R;
  const K = grid.corners.map(([x, y]) => [x * grow, y * grow]);
  const tile = (i) => {
    const x = grid.cx(i), y = grid.cy(i);
    ctx.beginPath();
    ctx.moveTo(x + K[0][0], y + K[0][1]);
    for (let k = 1; k < 6; k++) ctx.lineTo(x + K[k][0], y + K[k][1]);
    ctx.fillStyle = w.colors[i];
    ctx.fill();
  };

  // 1. The water's colours (one smooth image, water.js drawSeaColours; hex by hex only without it), then the water art
  // (texture, per-cell decoration; the shore follows the land, in step 5). Skip entirely on purely inland views.
  let hasWater = vp.x0 < 0 || vp.y0 < 0 || vp.x1 > W || vp.y1 > H;
  if (!hasWater) {
    for (let k = 0; k < cells.length; k++) {
      if (w.water[cells[k]]) { hasWater = true; break; }
    }
  }
  if (hasWater) {
    if (!drawSeaColours(ctx, w)) for (const i of cells) if (w.water[i]) tile(i);
    drawWater(ctx, vp, w, cells, { Rpx, s, lod, timings: T, timingsFlush: opts.timingsFlush });
  }
  lap("water");

  // 2. Land tiles (batched by colour to avoid thousands of individual state changes and fill calls).
  upTo(Z.LAND);
  const byColor = new Map();
  for (const i of cells) {
    if (w.water[i]) continue;
    const col = w.colors[i];
    let P = byColor.get(col);
    if (!P) byColor.set(col, (P = new Path2D()));
    const x = grid.cx(i), y = grid.cy(i);
    P.moveTo(x + K[0][0], y + K[0][1]);
    for (let k = 1; k < 6; k++) P.lineTo(x + K[k][0], y + K[k][1]);
    P.closePath();
  }
  for (const [col, P] of byColor) {
    ctx.fillStyle = col;
    ctx.fill(P);
  }
  lap("land");
  if (w.dim) drawBandEdge(ctx, w, r0, r1, c0, c1, s);

  // 3. Hex grid lines once hexes are big enough to read (cached Path2D per world).
  upTo(Z.GRID);
  if (Rpx > 13) {
    if (!w._landGridPath) {
      const gp = new Path2D();
      for (let i = 0; i < grid.size; i++) {
        if (w.water[i]) continue;
        const x = grid.cx(i), y = grid.cy(i);
        gp.moveTo(x + grid.corners[5][0], y + grid.corners[5][1]);
        for (const k of [0, 1, 2]) gp.lineTo(x + grid.corners[k][0], y + grid.corners[k][1]);
      }
      w._landGridPath = gp;
    }
    ctx.lineJoin = "miter";
    ctx.lineCap = "butt";
    ctx.strokeStyle = `rgba(0,0,0,${Math.min(0.14, (Rpx - 11) * 0.012)})`;
    ctx.lineWidth = 1 / s;
    ctx.stroke(w._landGridPath);
  }

  // 4. Biome + relief glyphs (terrain view only, readable sizes only).
  lap("grid");
  upTo(Z.GLYPHS);
  if (!opts.lens && Rpx > GLYPHS_MIN_RPX) drawTerrainGlyphs(ctx, cells, w, { Rpx, s, lod });
  lap("glyphs");

  // 5. The smoothed shore (after the land and its art), rivers and borders, clipped to the world rectangle.
  upTo(Z.RIVERS_BORDERS);
  let clipBounds = null;
  if (Array.isArray(cw) && cw.length) {
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const b of cw) {
      if (b.x0 < bx0) bx0 = b.x0;
      if (b.y0 < by0) by0 = b.y0;
      if (b.x1 > bx1) bx1 = b.x1;
      if (b.y1 > by1) by1 = b.y1;
    }
    clipBounds = [bx0, by0, bx1, by1];
  }
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, H);
  ctx.clip();
  drawShore(ctx, w, cells, { s, Rpx, lod, lens: !!opts.lens, clipBounds, timings: T, timingsFlush: opts.timingsFlush });
  lap("shore");
  drawRivers(ctx, w, { s, Rpx, lod, lens: !!opts.lens, clipBounds });
  drawBorders(ctx, w, s, Rpx, !!opts.lens);
  ctx.restore();

  // 6. City tiles.
  lap("rivers+borders");
  upTo(Z.CITIES);
  drawCityTiles(ctx, w, Rpx, s, lod, opts.selectedCity || null, vp, !!opts.lens);
  lap("cities");

  // 7. Sea mist around the edges of the known world.
  upTo(Z.FOG);
  if (opts.edgeFog !== false) drawEdgeFog(ctx, vp, W, H);
  lap("fog");

  // 8. Screen-space bits: resources, then the big region names.
  upTo(Z.RESOURCES);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const placed = opts.showResources && w.resources ? drawResources(ctx, vp, w, r0, r1, c0, c1, Rpx, opts.resourceFilter) : [];
  if (opts.hits) opts.hits.resources = placed;
  lap("resources");
  upTo(Z.LABELS);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (opts.labels !== false) drawStateLabels(ctx, vp, w, Rpx);
  lap("labels");
  upTo(Infinity);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// lens: a lens colours the map, so every town shows as its dot (art/city.js), whatever earlier terrain passes drew.
function drawCityTiles(ctx, w, Rpx, s, lod, selectedCity, vp, lens = false) {
  const { grid } = w;
  const R = grid.R;
  // Only cities near the viewport: every tile is a cached sprite, and painting sprites for the whole country at a
  // new zoom is what made the first render at each zoom slow. 3R covers the tallest skyline and the capital dome.
  const m = 3 * R;
  for (const [cell, city] of w.cityByCell) {
    if (!cityTileVisible(city, Rpx)) continue;
    if (vp) {
      const x = grid.cx(cell), y = grid.cy(cell);
      if (x < vp.x0 - m || x > vp.x1 + m || y < vp.y0 - m || y > vp.y1 + m) continue;
    }
    const stateColor = w.stateColor[w.raw.owner[cell]] || [200, 200, 200];
    drawCityTile(ctx, city, grid.cx(cell), grid.cy(cell), R, { Rpx, s, lod, stateColor, seed: cell, selected: city === selectedCity, lens });
  }
  // usaciv's big cities spilled their mid-rise blocks into the most built-up neighbouring hexes. Every Singapore hex
  // draws its own land use, so art/city.js metroSpill is always empty here; the loop stays for its callers.
  for (const [cell, spill] of metroSpill(w)) {
    if (cityIsDot(spill, Rpx) || !cityTileVisible(spill.of, Rpx) || cityIsDot(spill.of, Rpx)) continue;
    const x = grid.cx(cell), y = grid.cy(cell);
    if (vp && (x < vp.x0 - m || x > vp.x1 + m || y < vp.y0 - m || y > vp.y1 + m)) continue;
    const stateColor = w.stateColor[w.raw.owner[cell]] || [200, 200, 200];
    drawCityTile(ctx, spill, x, y, R, { Rpx, s, lod, stateColor, seed: cell, lens });
  }
}



/**
 * Warm the sprite caches for a render of `vp` without drawing anything that matters: paints the terrain-glyph and
 * city-tile sprites that drawStatic() would need at vp.s, so the first real render at that zoom is mostly blits.
 * `ctx` should be a small scratch canvas (the sprites are sized from ctx's transform, not its canvas, and every
 * stamp lands off-canvas). opts: {lens, selectedCity, layers, app}: registered layers with a warm(ctx, vp, w, o)
 * get it called (same o as draw(); paint your sprites, stamps may land anywhere). Used by main.js in idle time for
 * the next zoom steps.
 */
export function warmSprites(ctx, vp, w, opts = {}) {
  const { grid } = w;
  const { s, dpr } = vp;
  const Rpx = grid.R * s;
  const lod = lodFor(Rpx);
  ctx.setTransform(dpr * s, 0, 0, dpr * s, -vp.x0 * dpr * s, -vp.y0 * dpr * s);
  if (!opts.lens && Rpx > GLYPHS_MIN_RPX) {
    const { r0, r1, c0, c1 } = grid.range(vp.x0, vp.y0, vp.x1, vp.y1);
    const cells = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells.push(r * grid.cols + c);
    drawTerrainGlyphs(ctx, cells, w, { Rpx, s, lod });
  }
  drawCityTiles(ctx, w, Rpx, s, lod, opts.selectedCity || null, vp, !!opts.lens);
  const layers = (opts.layers || []).filter((l) => typeof l.warm === "function" && layerActive(l, Rpx));
  if (layers.length) {
    const { r0, r1, c0, c1 } = grid.range(vp.x0, vp.y0, vp.x1, vp.y1);
    const cells = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) cells.push(r * grid.cols + c);
    const lo = layerOpts(ctx, vp, w, opts, { cells, range: { r0, r1, c0, c1 } });
    for (const l of layers) {
      ctx.save();
      lo.world();
      try {
        l.warm(ctx, vp, w, lo);
      } catch (err) {
        layerError(l, "warm", err);
      }
      ctx.restore();
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

function drawEdgeFog(ctx, vp, W, H) {
  const band = 260;
  const v = vp;
  if (v.x0 > band && v.y0 > band && v.x1 < W - band && v.y1 < H - band) return;
  // Beyond the map: misty deep ocean (not grey), so tall/portrait screens read as open sea.
  const fog = (a) => `rgba(24,48,74,${a})`;
  // Outside the rectangle: solid sea mist.
  ctx.fillStyle = fog(0.92);
  const big = 1e5;
  ctx.fillRect(-big, -big, 2 * big + W, big); ctx.fillRect(-big, H, 2 * big + W, big);
  ctx.fillRect(-big, 0, big, H); ctx.fillRect(W, 0, big, H);
  // Soft gradient bands along each edge.
  const edge = (x0, y0, x1, y1, rx, ry, rw, rh) => {
    const g = ctx.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, fog(0.92)); g.addColorStop(0.3, fog(0.3)); g.addColorStop(1, fog(0));
    ctx.fillStyle = g;
    ctx.fillRect(rx, ry, rw, rh);
  };
  edge(0, 0, 0, band, 0, 0, W, band);
  edge(0, H, 0, H - band, 0, H - band, W, band);
  edge(0, 0, band, 0, 0, 0, band, H);
  edge(W, 0, W - band, 0, W - band, 0, band, H);
  // No cloud puffs: soft radial blobs read as a rendering glitch; the flat mist bands read as open sea.
}


function drawBorders(ctx, w, s, Rpx, lens) {
  // Inner colour band per region (as in strategy maps), then the edge lines. Both follow the land boundaries between regions
  // only (regionBorders): along the coast and the reservoirs the shore keeps its own colours.
  const { bands, lines } = regionBorders(w);
  for (const [st, segs] of bands) {
    ctx.beginPath();
    for (let k = 0; k < segs.length; k += 8) {
      ctx.moveTo(segs[k], segs[k + 1]);
      ctx.lineTo(segs[k + 2], segs[k + 3]);
      ctx.lineTo(segs[k + 6], segs[k + 7]);
      ctx.lineTo(segs[k + 4], segs[k + 5]);
      ctx.closePath();
    }
    ctx.fillStyle = css(w.stateColor[st], lens ? 0.45 : 0.62);
    ctx.fill();
  }
  // The smoothed shore (render/art/water.js drawShore) draws the waterline; a stroke along the hex edges here would
  // bring the hex staircase back, so it is only drawn when hexes are too small for the shore pass's lobes.
  if (Rpx < 4) strokeSegs(ctx, w.coastLines, "rgba(240,226,180,.5)", 1.1 / s);
  strokeSegs(ctx, lines, "rgba(15,10,5,.55)", Math.max(0.8, Math.min(2, Rpx * 0.08)) / s);
  strokeSegs(ctx, w.nationLines, "rgba(255,232,160,.85)", Math.max(1.2, Math.min(3, Rpx * 0.12)) / s);
}

// Region borders, cached per prepared world. world.js's `bands` ring every region along all its edges, the coast
// and the reservoirs included, which tinted Singapore's whole shoreline in the region colours; these run only where
// two regions meet, or a region meets foreign land. Where a border reaches the water, its last stretch stops short
// of the hex corner, which the smoothed shoreline (water.js) cuts off. `bands`: Map(region → [outer edge x0, y0,
// x1, y1, inner edge x0, y0, x1, y1, ...]); `lines`: region-to-region edges, once each, [x0, y0, x1, y1, ...].
const BAND_INSET = 0.16; // band width, as a share of the hex radius (world.js uses the same)
const COAST_TRIM = 0.42; // share of an edge left out at a corner that touches water
const bordersByWorld = new WeakMap();
function regionBorders(w) {
  let b = bordersByWorld.get(w);
  if (b) return b;
  const { grid, water } = w;
  const owner = w.raw.owner;
  const K = grid.corners;
  const wet = (j) => j < 0 || water[j] > 0;
  const bands = new Map(), lines = [];
  for (let i = 0; i < grid.size; i++) {
    const o = owner[i];
    if (o < 0) continue;
    const cx = grid.cx(i), cy = grid.cy(i);
    for (let d = 0; d < 6; d++) {
      const j = grid.neighbour(i, d);
      if (j < 0 || owner[j] === o || water[j]) continue;
      // Edge d runs from corner d (shared with neighbour d - 1) to corner d + 1 (shared with neighbour d + 1).
      const [ax, ay] = K[d], [bx, by] = K[(d + 1) % 6];
      const ex = bx - ax, ey = by - ay;
      const ta = wet(grid.neighbour(i, (d + 5) % 6)) ? COAST_TRIM : 0;
      const tb = wet(grid.neighbour(i, (d + 1) % 6)) ? COAST_TRIM : 0;
      const x0 = ax + ex * ta, y0 = ay + ey * ta, x1 = bx - ex * tb, y1 = by - ey * tb;
      const f = 1 - BAND_INSET;
      if (!bands.has(o)) bands.set(o, []);
      bands.get(o).push(cx + x0, cy + y0, cx + x1, cy + y1, cx + x0 * f, cy + y0 * f, cx + x1 * f, cy + y1 * f);
      if (owner[j] >= 0 && j > i) lines.push(cx + x0, cy + y0, cx + x1, cy + y1);
    }
  }
  b = { bands, lines };
  bordersByWorld.set(w, b);
  return b;
}


export function hexPath(ctx, grid, i, f = 1) {
  const x = grid.cx(i), y = grid.cy(i);
  ctx.beginPath();
  ctx.moveTo(x + grid.corners[0][0] * f, y + grid.corners[0][1] * f);
  for (let k = 1; k < 6; k++) ctx.lineTo(x + grid.corners[k][0] * f, y + grid.corners[k][1] * f);
  ctx.closePath();
}


// --- resources (screen space) --------------------------------------------------------------------------------------

export const RESOURCE_MIN_RPX = 11; // below this only each region's headline sites show (overview mode)
const RESOURCE_OVERVIEW_MIN_RPX = 2.5; // nothing at all below this
const RESOURCE_OVERVIEW_PER_STATE = 2;
// Slots inside a hex (in R units) for 1, 2 and 3 icons; city cells push them off the skyline.
const RES_SLOTS = {
  free: [[[0, 0.08]], [[-0.36, 0.12], [0.36, 0.12]], [[-0.4, 0.22], [0.4, 0.22], [0, -0.34]]],
  city: [[[0.46, 0.4]], [[0.46, 0.4], [-0.46, 0.4]], [[0.46, 0.4], [-0.46, 0.4], [0, 0.66]]],
};

/** Icon diameter (css px) for a resource at this zoom; very large sites get a boost. */
export function resourceIconSize(Rpx, norm = 0) {
  if (Rpx < RESOURCE_MIN_RPX) return 11 + 3 * smoothstep(RESOURCE_OVERVIEW_MIN_RPX, RESOURCE_MIN_RPX, Rpx) + 3 * smoothstep(0.6, 1, norm);
  const base = Math.max(16, Math.min(24, 16 + (Rpx - RESOURCE_MIN_RPX) * 0.2));
  return base + 5 * smoothstep(0.45, 1, norm);
}

// Zoomed out: each region's few headline sites, so the resource layer still says something at the island view.
// Per region: the biggest site of each type (relative to the largest site of that type nationally), then up to
// RESOURCE_OVERVIEW_PER_STATE of distinct types, with types already picked often elsewhere discounted so the
// overview isn't a wall of one type. Sites on water hexes count too: a reservoir or floating solar farm in the
// region that holds it (its `state`), the offshore fish farms (no region) as a group of their own. A site without a
// published figure (value null) never heads the overview. Cached on the prepared resources as Map<cell, item>.
function overviewItems(w, filter = null, sig = "") {
  const res = w.resources;
  if (res.overview && res.overviewSig === sig) return res.overview;
  const owner = w.raw.owner;
  const regionOf = new Map((w.raw.states || []).map((st, k) => [st.abbr, k]));
  const OFFSHORE = w.raw.states?.length ?? 99;
  const cand = new Map(); // region (or OFFSHORE) -> Map<type, item>
  for (const [i, list] of res.byCell) {
    if (owner[i] === FOREIGN) continue;
    for (const it of list) {
      const st = owner[i] >= 0 ? owner[i] : regionOf.get(it.state) ?? OFFSHORE;
      if (!cand.has(st)) cand.set(st, new Map());
      const m = cand.get(st);
      if (filter && !filter(it)) continue;
      const cur = m.get(it.type);
      if (!cur || (res.norm.get(it) ?? 0) > (res.norm.get(cur) ?? 0)) m.set(it.type, it);
    }
  }
  const used = new Map();
  const out = new Map();
  const states = [...cand.keys()].sort((a, b) => a - b);
  for (let round = 0; round < RESOURCE_OVERVIEW_PER_STATE; round++) {
    for (const st of states) {
      const m = cand.get(st);
      let best = null, bestScore = 0.02;
      for (const it of m.values()) {
        if (out.has(it.cell)) continue;
        const score = (res.norm.get(it) ?? 0) * 0.8 ** (used.get(it.type) ?? 0);
        if (score > bestScore) { best = it; bestScore = score; }
      }
      if (!best) continue;
      out.set(best.cell, best);
      m.delete(best.type);
      used.set(best.type, (used.get(best.type) ?? 0) + 1);
    }
  }
  res.overview = out;
  res.overviewSig = sig;
  return out;
}

/** A predicate for app.state.resourceFilter ({types?: Set<typeId>, minValue?: number}), or null for "all". */
export function resourcePredicate(f) {
  if (!f || (!f.types && !(f.minValue > 0))) return null;
  return (it) => (!f.types || f.types.has(it.type)) && (!(f.minValue > 0) || (Number.isFinite(it.value) && it.value >= f.minValue));
}
/** A string that changes whenever the filter's effect changes (for cache keys). */
export function resourceFilterSig(f) {
  if (!f) return "";
  return `${f.types ? [...f.types].sort().join(",") : "*"}|${f.minValue ?? ""}`;
}

function drawResources(ctx, vp, w, r0, r1, c0, c1, Rpx, filterSpec = null) {
  if (Rpx < RESOURCE_OVERVIEW_MIN_RPX) return [];
  const filter = resourcePredicate(filterSpec);
  const overview = Rpx < RESOURCE_MIN_RPX ? overviewItems(w, filter, resourceFilterSig(filterSpec)) : null;
  const { grid } = w;
  const R = grid.R;
  const { typeById, byCell, norm } = w.resources;
  const perCell = overview ? 1 : Rpx < 26 ? 1 : Rpx < 42 ? 2 : 3;
  const badges = !overview && Rpx >= 24;
  const toS = (x, y) => [(x - vp.x0) * vp.s, (y - vp.y0) * vp.s];

  // Visible cells, best first (the first item of each list is that cell's best), so the most important
  // sites win the screen-space declutter below.
  const cells = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const i = r * grid.cols + c;
      if (overview) {
        const it = overview.get(i);
        if (it) cells.push([i, [it]]);
        continue;
      }
      let list = byCell.get(i);
      if (list && filter) list = list.filter(filter);
      if (list && list.length) cells.push([i, list]);
    }
  }
  const prio = overview ? (it) => -(norm?.get(it) ?? 0) : (it) => typeById.get(it.type).cat * 2 - (norm?.get(it) ?? 0);
  cells.sort((a, b) => prio(a[1][0]) - prio(b[1][0]));

  const placed = []; // [x, y, r]
  // Zoomed out, icons keep clear of each other (fewer, more important ones); zoomed in they may touch.
  const gap = overview ? 1.6 ** 2 : (1.3 - 0.45 * smoothstep(13, 30, Rpx)) ** 2;
  const free = (x, y, r) => placed.every(([px, py, pr]) => (px - x) ** 2 + (py - y) ** 2 > (pr + r) ** 2 * gap);
  const draws = [], extras = [];
  for (const [i, list] of cells) {
    const n = Math.min(perCell, list.length);
    const slots = overview ? [[0, 0]] : RES_SLOTS[w.cityByCell.has(i) ? "city" : "free"][n - 1];
    let shown = 0, last = null;
    for (let k = 0; k < n; k++) {
      const it = list[k];
      const size = resourceIconSize(Rpx, norm?.get(it) ?? 0);
      const [sx, sy] = toS(grid.cx(i) + slots[k][0] * R, grid.cy(i) + slots[k][1] * R);
      if (!free(sx, sy, size / 2)) continue;
      placed.push([sx, sy, size / 2]);
      draws.push({ it, sx, sy, size, dim: w.dim && w.dim[i] });
      shown++;
      last = [sx, sy, size];
    }
    if (badges && last && list.length > shown) extras.push([last, list.length - shown]);
  }

  // Draw lowest priority first so the important ones sit on top where they touch.
  for (let k = draws.length - 1; k >= 0; k--) {
    const { it, sx, sy, size, dim } = draws[k];
    const t = typeById.get(it.type);
    if (dim) ctx.globalAlpha = 0.45;
    // medallions carry their own soft cast shadow; the value-pip ring shows the site's size within its type (no pips
    // for a site without a published figure: unknown, not small)
    const id = t.icon || `r-${t.id}`;
    const nv = norm?.get(it);
    const pips = nv == null ? 0 : Math.max(1, Math.round(nv * 5));
    if (!hasIcon(id) || !drawIcon(ctx, id, sx, sy, size, { bg: t.color || "#24384f", pips })) {
      drawResourceDisc(ctx, t, sx, sy, size);
    }
    ctx.globalAlpha = 1;
  }

  ctx.font = "700 9px -apple-system, system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const [[sx, sy, size], n] of extras) {
    const text = `+${n}`;
    const bw = Math.max(14, ctx.measureText(text).width + 7), bh = 12;
    const bx = sx + size * 0.32, by = sy - size * 0.5 - 1;
    pill(ctx, bx, by, bw, bh);
    ctx.fillStyle = "rgba(18,14,8,.92)";
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "#c9a45c";
    ctx.stroke();
    ctx.fillStyle = "#f6e7bf";
    ctx.fillText(text, bx + bw / 2, by + bh / 2 + 0.5);
  }
  // Where each icon landed, in map units (so hit tests and highlight rings survive pans of the cached layer).
  return draws.map((d) => ({ item: d.it, x: vp.x0 + d.sx / vp.s, y: vp.y0 + d.sy / vp.s, r: d.size / 2 }));
}

// The fallback for a resource type without an icons.js glyph: a disc in the type's colour on a dark rim, with a
// small glyph of its category drawn in code (energy a bolt, water a drop, waste a bin, digital a server rack, food a
// fish), so the types stay apart. (x, y) and size in css px (screen transform).
const CAT_GLYPH = {
  energy(g) {
    g.moveTo(0.18, -1); g.lineTo(-0.58, 0.16); g.lineTo(-0.04, 0.16); g.lineTo(-0.2, 1); g.lineTo(0.58, -0.2); g.lineTo(0.06, -0.2);
    g.closePath();
  },
  water(g) {
    g.moveTo(0, -1);
    g.bezierCurveTo(0.42, -0.4, 0.7, 0.02, 0.7, 0.34);
    g.arc(0, 0.34, 0.7, 0, Math.PI);
    g.bezierCurveTo(-0.7, 0.02, -0.42, -0.4, 0, -1);
    g.closePath();
  },
  waste(g) {
    g.rect(-0.72, -0.74, 1.44, 0.24); // the lid
    g.rect(-0.2, -0.98, 0.4, 0.2);
    g.moveTo(-0.6, -0.4); g.lineTo(0.6, -0.4); g.lineTo(0.48, 1); g.lineTo(-0.48, 1); g.closePath();
  },
  digital(g) {
    for (const y of [-0.92, -0.26, 0.4]) g.rect(-0.72, y, 1.44, 0.52);
  },
  agri(g) {
    g.ellipse(-0.14, 0, 0.62, 0.42, 0, 0, Math.PI * 2);
    g.moveTo(0.4, 0); g.lineTo(0.98, -0.42); g.lineTo(0.98, 0.42); g.closePath();
  },
};
function drawResourceDisc(ctx, t, x, y, size) {
  const r = size / 2;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + 0.6, y + 1, r, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0,0,0,.35)";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  const col = t.rgb || [120, 130, 140];
  const gr = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  gr.addColorStop(0, css(shade(col, 0.35)));
  gr.addColorStop(1, css(shade(col, -0.25)));
  ctx.fillStyle = gr;
  ctx.fill();
  ctx.lineWidth = Math.max(1.2, size * 0.09);
  ctx.strokeStyle = "rgba(20,14,8,.85)";
  ctx.stroke();
  ctx.lineWidth = Math.max(0.8, size * 0.045);
  ctx.strokeStyle = "#c9a45c";
  ctx.stroke();
  const glyph = CAT_GLYPH[t.category];
  if (glyph && size >= 9) {
    ctx.translate(x, y);
    ctx.scale(r * 0.52, r * 0.52);
    ctx.beginPath();
    glyph(ctx);
    const light = 0.299 * col[0] + 0.587 * col[1] + 0.114 * col[2] > 150;
    ctx.fillStyle = light ? "rgba(24,18,10,.85)" : "rgba(255,248,230,.95)";
    ctx.fill();
  }
  ctx.restore();
}

function pill(ctx, x, y, w, h) {
  const r = h / 2;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arc(x + w - r, y + r, r, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(x + r, y + h);
  ctx.arc(x + r, y + r, r, Math.PI / 2, (3 * Math.PI) / 2);
  ctx.closePath();
}

// --- lens band edge ------------------------------------------------------------------------------------------------

// A thin bright line where in-band cells meet dimmed cells, so the selected range reads as a region.
function drawBandEdge(ctx, w, r0, r1, c0, c1, s) {
  const { grid, dim } = w;
  const owner = w.raw.owner;
  ctx.beginPath();
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const i = r * grid.cols + c;
      if (owner[i] < 0 || dim[i]) continue;
      const x = grid.cx(i), y = grid.cy(i);
      for (let d = 0; d < 6; d++) {
        const j = grid.neighbour(i, d);
        if (j < 0 || owner[j] < 0 || !dim[j]) continue;
        const [ax, ay] = grid.corners[d], [bx, by] = grid.corners[(d + 1) % 6];
        ctx.moveTo(x + ax, y + ay);
        ctx.lineTo(x + bx, y + by);
      }
    }
  }
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(10,8,4,.55)";
  ctx.lineWidth = 3 / s;
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,236,170,.85)";
  ctx.lineWidth = 1.3 / s;
  ctx.stroke();
}

// --- region names (screen space) ------------------------------------------------------------------------------------

export function stateLabelAlpha(lbl, Rpx, s) {
  const px = lbl.size * s;
  return smoothstep(8, 13, px) * (1 - smoothstep(13, 22, Rpx));
}

// Cells per region (for sizing short labels of small regions). Cached on w.
function stateCells(w) {
  if (!w._stateCells) {
    const n = new Int32Array(w.raw.states.length);
    for (const o of w.raw.owner) if (o >= 0) n[o]++;
    w._stateCells = n;
  }
  return w._stateCells;
}

// The smallest region name that stays legible (css px). world.js sizes each name to fit its region in map units, so
// zoomed far out (the island on a phone, or the desktop's furthest zoom) some names would shrink below it and fade
// out: there the name is set at this size, or its short form ("NORTH-EAST") is, when the text still lies inside its
// region (labelFits); otherwise it fades as before.
const LABEL_MIN_PX = 9.5;

/** Width (css px) of `text` set at `px` in the label font with the label letter spacing. */
function labelWidth(ctx, text, px) {
  ctx.font = `${px.toFixed(1)}px ${LABEL_FONT}`;
  let wsum = 0;
  for (const ch of text) wsum += ctx.measureText(ch).width;
  return wsum + px * LABEL_SPACING * (text.length - 1);
}

/** Does a label of `widthU` × `px` (map units wide, css px tall) centred on (x, y) at `angle` lie inside region `st`?
 *  Samples the baseline and two lines at ± half the cap height: none may fall on the sea or off the map, and at least
 *  four in five must be the region's own land (a reservoir or a sliver of a neighbour may be crossed). */
function labelFits(w, st, x, y, angle, widthU, px, s) {
  const { grid } = w;
  const owner = w.raw.owner, water = w.water;
  const ux = Math.cos(angle), uy = Math.sin(angle), h = (0.36 * px) / s;
  let inside = 0, n = 0;
  for (let k = 0; k <= 10; k++) {
    const t = (k / 10 - 0.5) * widthU;
    for (const off of [-h, 0, h]) {
      const i = grid.cellAt(x + ux * t - uy * off, y + uy * t + ux * off);
      n++;
      if (i < 0 || water[i] === 1 || water[i] === 2) return false;
      if (owner[i] === st) inside++;
    }
  }
  return inside >= n * 0.8;
}

// Zoomed out, the town banners (drawn on top, every frame) would hide parts of the region names: where a name runs
// under the plate of a town that carries a banner at this zoom (banners.js bannerZones), it moves a little off its
// line, across or along it, to the nearest spot that is clear and still inside its region. A slanted name can cross a
// plate along most of its length, so the moves reach up to about five lines across and half its length along.
const LABEL_MOVES = [0, 0.15, -0.15, 0.3, -0.3, 0.45, -0.45]
  .flatMap((along) => [0, 1.3, -1.3, 2.4, -2.4, 3.6, -3.6, 4.8, -4.8].map((across) => [along, across]))
  .slice(1);
const cityZones = new WeakMap(); // prepared world → {Rpx, zones}
function screenZones(w, vp, Rpx) {
  let z = cityZones.get(w);
  if (!z || z.Rpx !== Rpx) {
    const towns = [...(w.cityByCell?.values() || [])];
    cityZones.set(w, (z = { Rpx, zones: bannerZones(towns, Rpx) }));
  }
  const { grid } = w, s = vp.s;
  return z.zones.map((b) => {
    const sx = (grid.cx(b.city.cell) - vp.x0) * s, sy = (grid.cy(b.city.cell) - vp.y0) * s;
    return [sx + b.x0, sy + b.y0, sx + b.x1, sy + b.y1];
  });
}
/** Does a label of `widthU` map units at `px`, centred on (x, y) at `angle`, run under any of the zones (css px)? */
function labelUnderZones(zones, vp, x, y, angle, widthU, px) {
  const s = vp.s, ux = Math.cos(angle), uy = Math.sin(angle), h = (0.4 * px) / s;
  const n = Math.max(12, Math.ceil((widthU * s) / 8)); // a sample every 8 px or closer: a plate is about 15 px tall
  for (let k = 0; k <= n; k++) {
    const t = (k / n - 0.5) * widthU;
    for (const off of [-h, 0, h]) {
      const qx = (x + ux * t - uy * off - vp.x0) * s, qy = (y + uy * t + ux * off - vp.y0) * s;
      for (const r of zones) if (qx > r[0] && qx < r[2] && qy > r[1] && qy < r[3]) return true;
    }
  }
  return false;
}

function drawStateLabels(ctx, vp, w, Rpx) {
  const { s } = vp;
  const spaced = "letterSpacing" in ctx;
  const cells = stateCells(w);
  const zones = Rpx < 13 ? screenZones(w, vp, Rpx) : [];
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineJoin = "round";
  // Biggest labels first; a label that would collide with one already placed is dropped.
  const order = [...w.stateLabels].sort((a, b) => b.size - a.size);
  const placed = [];
  for (const lbl of order) {
    let a = stateLabelAlpha(lbl, Rpx, s);
    let px = Math.min(lbl.size * s, 110);
    let text = lbl.text;
    const abbr = text.length <= 3;
    if (!abbr && px < LABEL_MIN_PX && Rpx < 13) {
      // Too small to read: the whole name at the smallest legible size, else the short name, if it stays inside.
      const short = String(w.raw.states?.[lbl.state]?.abbr ?? "").toUpperCase();
      const lenU = labelWidth(ctx, text, px) / s; // the run of the region the fitted name covers (map units)
      for (const [t, p] of [[text, LABEL_MIN_PX], [short, Math.min(15, Math.max(LABEL_MIN_PX, (lenU * s * px) / labelWidth(ctx, short, px)))]]) {
        if (!t || (t === short && t === text)) continue;
        if (labelFits(w, lbl.state, lbl.x, lbl.y, lbl.angle, labelWidth(ctx, t, p) / s, p, s)) {
          text = t;
          px = p;
          a = 1 - smoothstep(13, 22, Rpx);
          break;
        }
      }
    }
    if (a < 0.02) continue;
    const ux = Math.cos(lbl.angle), uy = Math.sin(lbl.angle);
    // Axis-aligned screen box of the rotated text (approximate width from the em estimate), and whether it is free.
    const boxAt = (t, p, x, y) => {
      const tw = p * (t.length * 0.78 + LABEL_SPACING * (t.length - 1)), th = p * 0.8;
      const bw = (tw * Math.abs(ux) + th * Math.abs(uy)) / 2, bh = (tw * Math.abs(uy) + th * Math.abs(ux)) / 2;
      const sx = (x - vp.x0) * s, sy = (y - vp.y0) * s;
      return [sx - bw, sy - bh, sx + bw, sy + bh];
    };
    const free = (b) => !placed.some((p) => b[0] < p[2] && p[0] < b[2] && b[1] < p[3] && p[1] < b[3]);
    let lx = lbl.x, ly = lbl.y;
    if (zones.length && !abbr && (labelUnderZones(zones, vp, lx, ly, lbl.angle, labelWidth(ctx, text, px) / s, px) || !free(boxAt(text, px, lx, ly)))) {
      // The nearest spot clear of the banners and of the names already placed, still inside the region: for the name
      // as it is, then a little smaller (never below the legible size), then for the short name. A name with no such
      // spot is left out at this zoom rather than drawn half hidden.
      const short = String(w.raw.states?.[lbl.state]?.abbr ?? "").toUpperCase();
      const tries = [[text, px]];
      if (px * 0.85 >= LABEL_MIN_PX) tries.push([text, px * 0.85]);
      if (short && short !== text) tries.push([short, px]);
      let spot = null;
      for (const [t, p] of tries) {
        const widthU = labelWidth(ctx, t, p) / s, hU = (p * 0.8) / s;
        const shift = ([along, across]) => Math.hypot(along * widthU, across * hU);
        for (const [along, across] of [[0, 0], ...LABEL_MOVES].sort((m, n) => shift(m) - shift(n))) {
          const x = lbl.x + ux * along * widthU - uy * across * hU, y = lbl.y + uy * along * widthU + ux * across * hU;
          if (!labelUnderZones(zones, vp, x, y, lbl.angle, widthU, p) && free(boxAt(t, p, x, y)) &&
              labelFits(w, lbl.state, x, y, lbl.angle, widthU, p, s)) {
            spot = { t, p, x, y };
            break;
          }
        }
        if (spot) break;
      }
      if (!spot) continue;
      ({ t: text, p: px, x: lx, y: ly } = spot);
    }
    if (abbr) {
      // A short code (usaciv's postal codes of small states; no Singapore region uses one): modest, fitting on screen.
      const extent = Math.sqrt(cells[lbl.state] || 1) * Rpx * 1.6;
      px = Math.min(px, 15, extent * 0.42);
      if (px < 9) continue;
      a = Math.min(a, smoothstep(9, 11, px));
    }
    const sx = (lx - vp.x0) * s, sy = (ly - vp.y0) * s;
    if (sx < -600 || sy < -200 || sx > vp.cssW + 600 || sy > vp.cssH + 200) continue;
    const box = boxAt(text, px, lx, ly);
    if (!free(box)) continue;
    placed.push(box);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(lbl.angle);
    ctx.font = `${abbr ? "bold " : ""}${px.toFixed(1)}px ${LABEL_FONT}`;
    // Small names get a relatively heavier outline, so they hold against the busy ground.
    const small = px < 13;
    ctx.lineWidth = Math.max(abbr ? 2.5 : small ? 2.2 : 1.5, px * 0.07);
    ctx.strokeStyle = `rgba(25,18,10,${(abbr ? 0.6 : small ? 0.55 : 0.45) * a})`;
    ctx.fillStyle = `rgba(255,246,222,${(abbr ? 0.8 : small ? 0.82 : 0.72) * a})`;
    const gap = px * (abbr ? 0.12 : LABEL_SPACING);
    if (spaced) {
      ctx.letterSpacing = `${gap.toFixed(1)}px`;
      // letterSpacing also adds space after the last glyph; shift by half of it to stay centred.
      ctx.strokeText(text, gap / 2, 0);
      ctx.fillText(text, gap / 2, 0);
      ctx.letterSpacing = "0px";
    } else {
      const widths = [...text].map((ch) => ctx.measureText(ch).width);
      let x = -(widths.reduce((p, q) => p + q, 0) + gap * (widths.length - 1)) / 2;
      ctx.textAlign = "left";
      [...text].forEach((ch, k) => {
        ctx.strokeText(ch, x, 0);
        ctx.fillText(ch, x, 0);
        x += widths[k] + gap;
      });
      ctx.textAlign = "center";
    }
    ctx.restore();
  }
}

// --- per-frame overlay ------------------------------------------------------------------------------------------

const reducedMotion = (() => {
  try {
    return matchMedia("(prefers-reduced-motion: reduce)");
  } catch {
    return { matches: false };
  }
})();

// The selected region's border pulses for a short while after it is selected, then rests on a still frame, so an
// idle map draws nothing. The pulse period is 2π·420 ms; the animation stops 1.5 periods in, where the pulse is
// back at 0.6 (the still / reduced-motion value), so the hand-off is seamless.
const SELECT_ANIM_MS = Math.round(420 * (3 * Math.PI - Math.asin(0.2))); // ≈ 3.87 s
let selAnim = { key: null, t0: 0 };

/** True while the overlay animates (the selected region's border); main's draw loop keeps requesting frames. */
export function isAnimating(state) {
  if (state?.selectedState == null || reducedMotion.matches) return false;
  // A selection the overlay has not drawn yet starts its animation on the next frame.
  return selAnim.key !== state.selectedState || performance.now() - selAnim.t0 < SELECT_ANIM_MS;
}

// Selected region (dim the rest, glowing marching border), hover outline and the selected town's ring.
// ctx is in world transform. `now` (ms) drives the animation; it defaults to performance.now().
export function drawOverlay(ctx, cam, w, state, now = performance.now(), opts = null) {
  const { grid } = w;
  const s = cam.scale;
  const si = state.selectedState != null ? stateIndex(w, state.selectedState) : -1;
  // now === 0 (share images) draws the still frame and leaves the live animation's clock alone.
  if (now && selAnim.key !== state.selectedState) selAnim = { key: state.selectedState, t0: now };
  const t = now && !reducedMotion.matches && si >= 0 ? Math.min(SELECT_ANIM_MS, Math.max(0, now - selAnim.t0)) : -1;
  if (si >= 0) drawSelectedState(ctx, cam, w, si, t);
  if (state.selectedCity && state.selectedCity.cell != null) {
    const i = state.selectedCity.cell;
    hexPath(ctx, grid, i, 1.0);
    ctx.lineJoin = "round";
    ctx.strokeStyle = `rgba(255,214,110,.5)`;
    ctx.lineWidth = Math.max(5 / s, grid.R * 0.16);
    ctx.stroke();
    ctx.strokeStyle = "#ffe9a8";
    ctx.lineWidth = Math.max(2 / s, grid.R * 0.05);
    ctx.stroke();
  }
  if (!opts?.skipHover && state.hoverCell >= 0) {
    hexPath(ctx, grid, state.hoverCell);
    ctx.strokeStyle = "rgba(255,240,200,.9)";
    ctx.lineWidth = 2 / s;
    ctx.stroke();
  }
}

let dimPath = null, dimFor = -1, dimWorld = null;
// t: ms into the selection animation (it rests at SELECT_ANIM_MS), or -1 for the still frame.
function drawSelectedState(ctx, cam, w, si, t) {
  const s = cam.scale;
  const o = stateOutline(w, si);
  // Everything outside the region, as one even-odd path: a big rectangle with the region's loops cut out.
  if (dimFor !== si || dimWorld !== w) {
    dimPath = new Path2D();
    dimPath.rect(-1e5, -1e5, 2e5 + w.raw.width, 2e5 + w.raw.height);
    dimPath.addPath(o.path);
    dimFor = si;
    dimWorld = w;
  }
  ctx.save();
  ctx.fillStyle = "rgba(6,10,18,.4)";
  ctx.fill(dimPath, "evenodd");
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const pulse = t >= 0 ? 0.5 + 0.5 * Math.sin(t / 420) : 0.6;
  // Glow: wide soft strokes under a crisp line.
  ctx.strokeStyle = `rgba(255,200,90,${0.12 + 0.1 * pulse})`;
  ctx.lineWidth = 11 / s;
  ctx.stroke(o.path);
  ctx.strokeStyle = `rgba(255,214,120,${0.28 + 0.14 * pulse})`;
  ctx.lineWidth = 5.5 / s;
  ctx.stroke(o.path);
  ctx.strokeStyle = "rgba(30,20,6,.85)";
  ctx.lineWidth = 3.2 / s;
  ctx.stroke(o.path);
  ctx.strokeStyle = "#ffe7a3";
  ctx.lineWidth = 2 / s;
  ctx.setLineDash([9 / s, 6 / s]);
  ctx.lineDashOffset = -((Math.max(0, t) / 1000) * 22) / s;
  ctx.stroke(o.path);
  ctx.restore();
}
