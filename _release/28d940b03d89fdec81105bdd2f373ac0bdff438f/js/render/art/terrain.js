// Land-tile art for Singapore: a painterly texture over the flat tile colours, the farm patchwork, then per-cell
// "stamps" for everything that is not a building: tropical rainforest (a layered canopy with tall emergents),
// secondary forest and scrub, mangroves (low dense crowns, tidal channels, prop roots), freshwater marsh, grassland and
// reserve land, parks (lawns, rain trees, park-connector paths), cemeteries (rows of graves), farms (vegetable beds,
// greenhouses, fish ponds), beaches (sand, palms), expressways, canals, plain fenced ground and bare reclaimed sand;
// and relief as low rounded hills (forested domes on the Bukit Timah massif and its peers, grassy mounds elsewhere).
// Built land uses are drawn by render/art/urban.js, called from here (see "The urban hook").
//
// Interface (used by render/map.js and web/dev/gallery.js):
//
//   drawTerrainGlyphs(ctx, cells, w, {Rpx, s, lod, bridges})
//     ctx    2D context in WORLD transform (1 unit = 10 m; s css px per unit already applied, dpr included)
//     cells  iterable of cell indices to decorate (water cells are skipped; pass every visible cell)
//     w      prepared world (world.js prepareWorld) or anything with the same fields:
//              grid {R, cols, rows, size, cx(i), cy(i), corners, neighbour(i, d)}, cover[], relief[], water[],
//              landuse[]?, gpr[]?, pct? {forest[], ...} (0..100), raw.elev[], raw.owner[], cityByCell: Map<cell, city>,
//              coverRGB? / landuseRGB? [id] → [r, g, b]
//     Rpx    hex radius in css px (grid.R * s)
//     s      css px per map unit
//     lod    "far" | "mid" | "near" | "close" (render/art/lod.js lodFor(Rpx)); optional
//     bridges  join hills across neighbouring hexes (default: on, except when `cells` is a single cell)
//
//   Cells under a full city tile are skipped (render/art/city.js draws them). Foreign land (owner -2: Johor, Batam)
//   is painted at 40% opacity, under a light fog.
//
// What a cell shows (landuse and cover ids: docs/DESIGN.md "Fixed ids"; missing arrays read as 0 = none):
//   built land use (1–18, 25)  render/art/urban.js when URBAN_LANDUSE has the id and planUrbanCell() returns true;
//                              otherwise a simple generic built-up fallback (paving, a few blocks sized by gpr, trees)
//   forest cover on open land  (no land use, park, nature, cemetery, reserve, special use): drawn as forest
//   20 nature                  the densest rainforest with emergents (mangrove or marsh where the cover says so)
//   19 park                    lawns, park-connector paths joined across park hexes, rain trees, palms, a pond
//   21 cemetery                rows of graves and frangipani; forested (like Bukit Brown): forest with old tombs
//   22 agriculture, cover 7    the farm patchwork (vegetable beds, greenhouses, fish ponds, nurseries, orchards)
//   23 reserve                 open grass and lalang, a few trees, sometimes a fence; bare sand where the cover is;
//                              plain hard standing where the cover is built-up (old container yards, cleared sites)
//   24 special use             plain fenced grass, fenced forest or fenced hard standing: never anything else
//   26 road                    an expressway ribbon joined across road hexes, a planted median, verge trees
//   27 beach                   sand, wet sand toward the sea, coconut palms and casuarinas
//   28 waterbody               a concrete-lined canal joined to its wet neighbours, or a pond
//   no land use                by cover: forest, scrub, grassland, farmland, marsh, mangrove, built-up, bare sand
//   relief 1–2                 low rounded hills: forested domes under closed canopy, or grassy mounds; and over all
//                              the land art a soft hillshade of the ground where the relief is (drawRelief)
//
// The urban hook: for a built cell whose landuse id is in urban.js URBAN_LANDUSE, planCell() builds the object
// documented in urban.js (w, i, landuse, cover, gpr, x, y, R, Rpx, upx, lod, a, h, vary, up, flat; plus relief, pop,
// hdb_units for convenience) and calls planUrbanCell(u). up(spr, px, py, f, z) and flat(spr, px, py, f) queue READY
// sprite objects (sprites.js getSprite) into the same depth-sorted lists as the terrain stamps. An error thrown there
// is logged once and the cell falls back to the generic art, so one bad sprite never blanks the map.
//
// How it is drawn (fast enough to re-render the static layer on every zoom settle):
//   1. Texture: one world-anchored repeating pattern per texture family (grass strokes, canopy dapples, mangrove,
//      marsh, sand ripples, paving speckle, pond ripples), filled through one Path2D of hexes per family.
//   2. Fields: farmland is one world-anchored patchwork pattern, so farms run on across neighbouring hexes; each
//      ~3 km region gets its own direction.
//   3. Stamps: every piece of art is a sprite (render/art/sprites.js) painted once per (kind, variant, zoom bucket)
//      in "R units" (1 unit = the hex radius) and blitted with drawImage. Ground-level stamps (lawns, paths, graves,
//      roads, canals, mangrove channels, fences) go first; upright stamps (trees, hills, sheds) are then sorted by
//      their base line so nearer things overlap farther ones, also across cells.
//   Sprites are never mirrored: the light always comes from the upper left, so variety comes from variants,
//   jitter, scale and composition instead.
//   LOD: far = texture, fields, one clump per dense forest, hills (most cells are flat colour); mid = + ground sprites
//   (paths, roads, canals, graves, mangrove channels) and a few trees; near = full composition; close = denser,
//   palms, flowering trees, fences, playgrounds, fine detail. Sprite detail also scales with its pixel size.
//   Per-cell plans are cached per zoom (planCache), so panning at one zoom re-blits without re-planning.
//   Everything is deterministic per cell (hash01(cell, salt)), so tiles never shimmer between renders.
import { hash01 } from "../../hex.js";
import { COVER, LANDUSE as LU, BUILT_LANDUSE, isForestCover } from "../../terrain.js";
import { FOREIGN } from "../../world.js";
import { css, mix, shade, parseHex } from "../../color.js";
import { cityIsDot, metroSpill } from "./city.js";
import { lodFor, atLeast } from "./lod.js";
import { bucketPx, deviceScale, getSprite, drawSprite, makePattern, wrapDraw, rng, spriteStats } from "./sprites.js";
import { URBAN_LANDUSE, planUrbanCell } from "./urban.js";

/** Below this hex radius (css px) no terrain art is drawn at all (map.js checks it too). */
export const GLYPHS_MIN_RPX = 7;

/** Sprite cache counters, for profiling ({count, pixels, hits, misses, painted ms}). */
export const terrainArtStats = spriteStats;

const TAU = Math.PI * 2;
const FOREIGN_ALPHA = 0.4;
const C = parseHex;
const WARM = [255, 244, 200], COOL = [28, 54, 66];
const APO = Math.sqrt(3) / 2; // hex apothem in R units: the distance from the centre to an edge midpoint

// --- entry point -------------------------------------------------------------------------------------------------

export function drawTerrainGlyphs(ctx, cells, w, { Rpx, s, lod, bridges } = {}) {
  const R = w.grid.R;
  s = s ?? Rpx / R;
  Rpx = Rpx ?? R * s;
  lod = lod ?? lodFor(Rpx);
  const dev = deviceScale(ctx); // device px per map unit
  const dpr = dev / s || 1;
  const upx = bucketPx(R * dev, { min: 6, max: 104 });
  ctx.save();
  drawTextures(ctx, cells, w, s, dpr, lod, Rpx);
  drawFields(ctx, cells, w, s, dpr, lod, Rpx);
  const ground = [], upright = [];
  // Bridges join hills across neighbouring hexes; a lone specimen hex (the dev gallery) is drawn without them.
  bridges = bridges ?? !(Array.isArray(cells) && cells.length === 1);
  const env = { w, R, Rpx, lod, upx, bridges, ground: null, upright: null, memo: new Map() };
  // planCell/planUrbanCell only depend on Rpx through lod, upx, and townCentreShown's two Rpx thresholds (10, 22).
  const tcTier = Rpx >= 22 ? 2 : Rpx >= 10 ? 1 : 0;
  const plans = planCache(w, `${lod}|${upx}|${tcTier}|${bridges}`);
  for (const i of cells) {
    let pl = plans.get(i);
    if (!pl) {
      env.ground = [];
      env.upright = [];
      planCell(env, i);
      pl = { g: env.ground.length ? env.ground : NONE, u: env.upright.length ? env.upright : NONE };
      plans.set(i, pl);
    }
    for (const st of pl.g) ground.push(st);
    for (const st of pl.u) upright.push(st);
  }
  upright.sort((a, b) => a.z - b.z);
  // Stamps wholly outside the canvas are skipped (the visible range includes a margin of cells).
  const vis = visibleBounds(ctx);
  let alpha = -1;
  for (const list of [ground, upright]) {
    for (const st of list) {
      const spr = st.spr, x0 = st.x + spr.x0 * st.k, y0 = st.y + spr.y0 * st.k;
      if (vis && (x0 > vis.x1 || y0 > vis.y1 || x0 + spr.w * st.k < vis.x0 || y0 + spr.h * st.k < vis.y0)) continue;
      if (st.a !== alpha) ctx.globalAlpha = alpha = st.a;
      drawSprite(ctx, spr, st.x, st.y, st.k);
    }
  }
  ctx.globalAlpha = 1;
  // Light and shade across the hills, over everything standing on them.
  if (!(Array.isArray(cells) && cells.length === 1)) drawRelief(ctx, w, { lod });
  ctx.restore();
}

/**
 * Incrementally plan cells and rasterize their sprites in a bounded time slice (`budgetMs`), returning the next index
 * in `cells` (`cells.length` when every cell in `cells` is warm in `planCache`). Used by main.js so zoom/flight
 * settles never block the main thread for hundreds of milliseconds on cold sprite generation.
 */
let warmSink = null;
function getWarmSink() {
  if (warmSink || typeof document === "undefined") return warmSink;
  const cv = document.createElement("canvas");
  cv.width = cv.height = 2;
  warmSink = cv.getContext("2d", { willReadFrequently: true });
  return warmSink;
}

export function warmTerrainStep(w, cells, startIdx, budgetMs, { Rpx, s, dpr = 1, lod, bridges = true } = {}) {
  const R = w.grid.R;
  s = s ?? Rpx / R;
  Rpx = Rpx ?? R * s;
  if (!(Rpx > GLYPHS_MIN_RPX)) return cells.length;
  lod = lod ?? lodFor(Rpx);
  const upx = bucketPx(R * s * dpr, { min: 6, max: 104 });
  const tcTier = Rpx >= 22 ? 2 : Rpx >= 10 ? 1 : 0;
  const plans = planCache(w, `${lod}|${upx}|${tcTier}|${bridges}`);
  const env = { w, R, Rpx, lod, upx, bridges, ground: null, upright: null, memo: new Map() };
  const sink = getWarmSink();
  let flushed = 0;
  const t0 = typeof performance !== "undefined" ? performance.now() : 0;
  let k = startIdx;
  while (k < cells.length) {
    const i = cells[k++];
    if (!plans.has(i)) {
      env.ground = [];
      env.upright = [];
      planCell(env, i);
      const pl = { g: env.ground.length ? env.ground : NONE, u: env.upright.length ? env.upright : NONE };
      plans.set(i, pl);
      if (sink) {
        for (const st of pl.g) if (st.spr && !st.spr._flushed) { st.spr._flushed = true; sink.drawImage(st.spr.canvas, 0, 0, 1, 1); flushed++; }
        for (const st of pl.u) if (st.spr && !st.spr._flushed) { st.spr._flushed = true; sink.drawImage(st.spr.canvas, 0, 0, 1, 1); flushed++; }
      }
      if (t0 && (flushed >= 24 || performance.now() - t0 >= budgetMs)) break;
    }
  }
  if (flushed && sink) sink.getImageData(0, 0, 1, 1);
  return k;
}

// --- relief shading ---------------------------------------------------------------------------------------------------
// Hills read by the light and shade across them, not only by the domes on their cells: a soft hillshade of the ground
// where the relief is (relief 1-2 and the ring of land around it), lit from the north-west like all the art, drawn
// over the land art so the forest on Bukit Timah and its peers takes the shape of the hill. The ground is world.json
// `elev` (the low percentile of the surface model, so mostly ground rather than canopy), smoothed over each hex and
// its ring; a slope facing the light gets a warm glow, one facing away a cool shadow, stronger on the high hills.
// Built once per world into a small canvas (RELIEF_UNITS map units per pixel, blurred), drawn as one image per group
// of hills that is in view (zoomed out, where no land art is drawn, world.js's hill-shaded tile colours do this; a
// scaled image costs ~25 ms per render in software, worth it only where the art is drawn).
const RELIEF_UNITS = 12.5; // map units per pixel of the relief canvas (half a hex radius)
const RELIEF_GAIN = 7; // slope (m per m) × this = full light or shade
const reliefCache = new WeakMap(); // prepared world → {canvas, groups: [{x0, y0, x1, y1}]} | null
function reliefLayer(w) {
  if (reliefCache.has(w)) return reliefCache.get(w);
  let out = null;
  try {
    out = buildRelief(w);
  } catch (err) {
    console.warn("relief shading skipped", err);
  }
  reliefCache.set(w, out);
  return out;
}
function buildRelief(w) {
  const { grid, relief, water } = w;
  const elev = w.raw?.elev, owner = w.raw?.owner;
  if (!grid || !relief || !elev || typeof document === "undefined") return null;
  const n = grid.size;
  const land = (i) => i >= 0 && !water[i];
  // where to shade: hills, and the land around them (their foot)
  const weight = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!land(i) || !(relief[i] >= 1)) continue;
    const k = (relief[i] >= 2 ? 1 : 0.7) * (owner[i] === FOREIGN ? 0.5 : 1);
    weight[i] = Math.max(weight[i], k);
    for (let d = 0; d < 6; d++) {
      const j = grid.neighbour(i, d);
      if (land(j)) weight[j] = Math.max(weight[j], k * 0.55);
    }
  }
  // ground height, smoothed over the ring (water reads as its own surface, never below 0)
  const h0 = (i) => (i < 0 ? 0 : Math.max(0, Number(elev[i]) || 0));
  const h = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!weight[i]) continue;
    let sum = 2 * h0(i), m = 2;
    for (let d = 0; d < 6; d++) {
      const j = grid.neighbour(i, d);
      if (j >= 0) { sum += h0(j); m++; }
    }
    h[i] = sum / m;
  }
  const hs = (i, fallback) => (i >= 0 && weight[i] ? h[i] : i >= 0 ? h0(i) : fallback);
  const unitM = w.unitM ?? w.raw?.unit_m ?? 10;
  const dx = 2 * grid.W * unitM, dy = 2 * grid.H * unitM; // metres between the neighbours compared
  const W = Math.ceil(w.raw.width / RELIEF_UNITS) + 2, H = Math.ceil(w.raw.height / RELIEF_UNITS) + 2;
  const flat = document.createElement("canvas");
  flat.width = W;
  flat.height = H;
  const g = flat.getContext("2d");
  g.scale(1 / RELIEF_UNITS, 1 / RELIEF_UNITS);
  const K = grid.corners;
  const cellsIn = [];
  for (let i = 0; i < n; i++) {
    if (!weight[i]) continue;
    const z = hs(i, 0);
    const gx = (hs(grid.neighbour(i, 0), z) - hs(grid.neighbour(i, 3), z)) / dx;
    const north = (hs(grid.neighbour(i, 4), z) + hs(grid.neighbour(i, 5), z)) / 2;
    const south = (hs(grid.neighbour(i, 1), z) + hs(grid.neighbour(i, 2), z)) / 2;
    const gy = (south - north) / dy;
    // the uphill direction pointing away from the light (south-east) means the slope faces the light
    const lit = Math.max(-1, Math.min(1, ((gx + gy) / Math.SQRT2) * RELIEF_GAIN)) * weight[i];
    if (Math.abs(lit) < 0.02) continue;
    const x = grid.cx(i), y = grid.cy(i);
    g.beginPath();
    g.moveTo(x + K[0][0] * 1.04, y + K[0][1] * 1.04);
    for (let k = 1; k < 6; k++) g.lineTo(x + K[k][0] * 1.04, y + K[k][1] * 1.04);
    g.closePath();
    g.fillStyle = lit > 0 ? `rgba(255,240,190,${(lit * 0.36).toFixed(3)})` : `rgba(8,26,24,${(-lit * 0.52).toFixed(3)})`;
    g.fill();
    cellsIn.push(i);
  }
  if (!cellsIn.length) return null;
  // soften the hex steps
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const cg = canvas.getContext("2d");
  cg.filter = "blur(1.2px)";
  cg.drawImage(flat, 0, 0);
  cg.filter = "none";
  // groups of shaded cells (neighbours joined), each with its bounding box in map units
  const seen = new Uint8Array(n), inSet = new Uint8Array(n);
  for (const i of cellsIn) inSet[i] = 1;
  const groups = [];
  for (const i0 of cellsIn) {
    if (seen[i0]) continue;
    seen[i0] = 1;
    const st = [i0];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    while (st.length) {
      const i = st.pop();
      const x = grid.cx(i), y = grid.cy(i);
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
      for (let d = 0; d < 6; d++) {
        const j = grid.neighbour(i, d);
        if (j >= 0 && inSet[j] && !seen[j]) { seen[j] = 1; st.push(j); }
      }
    }
    const pad = grid.R * 1.6;
    groups.push({ x0: Math.max(0, x0 - pad), y0: Math.max(0, y0 - pad), x1: Math.min(W * RELIEF_UNITS, x1 + pad), y1: Math.min(H * RELIEF_UNITS, y1 + pad) });
  }
  return { canvas, groups };
}

/** Draw the hillshade of the relief groups in view (ctx in the world transform). */
export function drawRelief(ctx, w, { lod = "near" } = {}) {
  const L = reliefLayer(w);
  if (!L) return;
  const vis = visibleBounds(ctx);
  ctx.save();
  ctx.globalAlpha = lod === "far" ? 0.85 : 1;
  ctx.imageSmoothingEnabled = true;
  for (const b of L.groups) {
    if (vis && (b.x0 > vis.x1 || b.y0 > vis.y1 || b.x1 < vis.x0 || b.y1 < vis.y0)) continue;
    const sx = b.x0 / RELIEF_UNITS, sy = b.y0 / RELIEF_UNITS, sw = (b.x1 - b.x0) / RELIEF_UNITS, sh = (b.y1 - b.y0) / RELIEF_UNITS;
    ctx.drawImage(L.canvas, sx, sy, sw, sh, b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0);
  }
  ctx.restore();
}

// Per-cell stamp plans depend only on the world, the cell and the zoom (lod, sprite bucket, townCentreShown tier),
// so while the map pans or settles within a zoom bucket the static layer re-renders without re-planning cells.
const NONE = [];
const PLAN_CACHE_ZOOMS = 6, PLAN_CACHE_CELLS = 40000;
const planCaches = new WeakMap(); // world → Map<zoom key, Map<cell, {g, u}>> (Map order = recency)
function planCache(w, key) {
  let byKey = planCaches.get(w);
  if (!byKey) planCaches.set(w, (byKey = new Map()));
  let map = byKey.get(key);
  if (map) byKey.delete(key);
  if (!map || map.size > PLAN_CACHE_CELLS) map = new Map();
  byKey.set(key, map);
  while (byKey.size > PLAN_CACHE_ZOOMS) byKey.delete(byKey.keys().next().value);
  return map;
}

/** The canvas rectangle in ctx user units ({x0, y0, x1, y1}), or null when it cannot be worked out. */
function visibleBounds(ctx) {
  const cv = ctx.canvas;
  if (!cv || !(cv.width > 0) || !(cv.height > 0)) return null;
  const m = ctx.getTransform();
  if (!m.is2D || m.b || m.c) return null; // only plain scale + translate (the world transform)
  const inv = m.inverse();
  if (!Number.isFinite(inv.a) || !Number.isFinite(inv.d)) return null;
  const p = inv.transformPoint({ x: 0, y: 0 }), q = inv.transformPoint({ x: cv.width, y: cv.height });
  return { x0: Math.min(p.x, q.x), y0: Math.min(p.y, q.y), x1: Math.max(p.x, q.x), y1: Math.max(p.y, q.y) };
}

// --- what a cell is ------------------------------------------------------------------------------------------------

/** The cell's land-use id (0 when the world has none, or the value is not a valid id). */
function landuseOf(w, i) {
  const v = w.landuse ? w.landuse[i] : 0;
  return Number.isInteger(v) && v > 0 ? v : 0;
}

const FOREST_KINDS = new Set(["rainforest", "forest", "fencedForest", "oldCemetery"]);
// Kinds drawn on hills (relief 1–2): forest kinds get forested domes, the rest grassy mounds with their stamps on top.
const HILL_KINDS = new Set([...FOREST_KINDS, "park", "grass", "scrub", "reserve", "special", "cemetery", "farm", "bare"]);

/** The art kind of a land cell: what planCell() draws (see the header). */
function cellKind(w, i) {
  const lu = landuseOf(w, i), cv = w.cover[i];
  if (BUILT_LANDUSE.has(lu)) return "built";
  const forest = isForestCover(cv);
  const wet = cv === COVER.MANGROVE ? "mangrove" : cv === COVER.WETLAND ? "wetland" : null;
  switch (lu) {
    case LU.NATURE: return wet || "rainforest";
    case LU.PARK: return forest ? "forest" : wet || "park";
    case LU.CEMETERY: return forest ? "oldCemetery" : "cemetery";
    case LU.AGRICULTURE: return "farm";
    case LU.RESERVE: return forest ? "forest" : wet || (cv === COVER.BARREN ? "sand" : cv === COVER.SCRUB ? "scrub" : cv === COVER.URBAN ? "yard" : "reserve");
    case LU.SPECIAL_USE: return forest ? "fencedForest" : cv === COVER.URBAN ? "fencedYard" : "special";
    case LU.ROAD: return "road";
    case LU.BEACH: return "beach";
    case LU.WATERBODY: return "canal";
    default: break;
  }
  if (forest) return "forest";
  switch (cv) {
    case COVER.MANGROVE: return "mangrove";
    case COVER.WETLAND: return "wetland";
    case COVER.SCRUB: return "scrub";
    case COVER.GRASS: case COVER.PASTURE: return "grass";
    case COVER.CROP: return "farm";
    case COVER.URBAN: return "built";
    case COVER.BARREN: return "sand";
    default: return "bare";
  }
}

// Tree share (0..100) where the world has no pct.forest for the cell.
const TREE_DEFAULT = { rainforest: 95, forest: 75, fencedForest: 75, oldCemetery: 60, park: 30, reserve: 22, special: 15, scrub: 30, grass: 14, cemetery: 10, farm: 10, beach: 12, canal: 18, road: 25, yard: 6, fencedYard: 6 };

function treeShare(w, i, kind) {
  const p = w.pct?.forest?.[i];
  if (Number.isFinite(p) && p > 0) return FOREST_KINDS.has(kind) ? Math.max(p, 35) : p;
  return TREE_DEFAULT[kind] ?? 0;
}

/** Bit d set when the neighbour in direction d satisfies test(j). */
function neighbourMask(w, i, test) {
  let m = 0;
  for (let d = 0; d < 6; d++) {
    const j = w.grid.neighbour(i, d);
    if (j >= 0 && test(j)) m |= 1 << d;
  }
  return m;
}

/** Direction of a water neighbour (sea and coast first, then reservoirs), or -1. */
function waterDir(w, i) {
  let lake = -1;
  for (let d = 0; d < 6; d++) {
    const j = w.grid.neighbour(i, d);
    if (j < 0 || !w.water[j]) continue;
    if (w.water[j] !== 3) return d;
    if (lake < 0) lake = d;
  }
  return lake;
}

// --- 1. textures ---------------------------------------------------------------------------------------------------

const TEX_SIZE = 200; // css px per pattern tile
const TEX_ALPHA = { far: 0.55, mid: 0.8, near: 1, close: 1 };

function texFamily(kind) {
  switch (kind) {
    case "rainforest": case "forest": case "fencedForest": case "oldCemetery": return "canopy";
    case "mangrove": return "mangrove";
    case "wetland": return "marsh";
    case "sand": case "beach": return "sand";
    case "built": case "yard": case "fencedYard": return "urban";
    case "canal": return "pond";
    default: return "grass";
  }
}

function drawTextures(ctx, cells, w, s, dpr, lod, Rpx) {
  const owner = w.raw.owner;
  const groups = new Map(); // family key → cells
  for (const i of cells) {
    if (w.water[i] || isFieldCell(w, i, Rpx)) continue; // fields are opaque: no texture under them
    const key = texFamily(cellKind(w, i)) + (owner[i] === FOREIGN ? "|f" : "");
    let list = groups.get(key);
    if (!list) groups.set(key, (list = []));
    list.push(i);
  }
  // Pattern pixels are device pixels at the current settled zoom, anchored to world (0, 0) so integer-snapped static
  // viewports fill 1:1 without per-pixel bilinear resampling while staying locked to the ground across pans and zooms.
  const m = new DOMMatrix([1 / (s * dpr), 0, 0, 1 / (s * dpr), 0, 0]);
  const base = TEX_ALPHA[lod] ?? 1;
  for (const [key, list] of groups) {
    const [fam, f] = key.split("|");
    // The LOD opacity is baked into the tile (see bakedAlpha), so the common case fills at globalAlpha 1.
    const pat = makePattern(ctx, `sg-tex:${fam}@${base}`, TEX_SIZE, dpr, bakedAlpha(base, (g, size) => TEXTURES[fam](g, size)));
    pat.setTransform(m);
    ctx.globalAlpha = f ? FOREIGN_ALPHA : 1;
    ctx.fillStyle = pat;
    ctx.fill(hexRunsPath(w.grid, list));
  }
  ctx.globalAlpha = 1;
}

// Perf helpers for the big pattern fills (textures and fields), which dominate the static-layer cost at mid zoom.
// Both keep the output the same (within ±2 levels of 8-bit rounding):
//  - hexRunsPath outlines each horizontal run of neighbouring cells as one polygon instead of one hexagon per cell
//    (same union, a third fewer edges and far fewer contours for the rasterizer);
//  - bakedAlpha multiplies the tile's alpha by the LOD opacity once, since filling a complex path with a pattern at
//    globalAlpha < 1 is markedly slower in Chrome than at 1.

/** Path2D covering the hexes of `list`; consecutive same-row neighbours (i, i + 1, ...) become one polygon. */
function hexRunsPath(grid, list) {
  const K = grid.corners, cols = grid.cols, p = new Path2D();
  // Corners (pointy-top, y down): 0 upper right, 1 lower right, 2 bottom, 3 lower left, 4 upper left, 5 top.
  for (let a = 0; a < list.length; ) {
    let b = a;
    while (b + 1 < list.length && list[b + 1] === list[b] + 1 && list[b] % cols !== cols - 1) b++;
    let i = list[a];
    p.moveTo(grid.cx(i) + K[4][0], grid.cy(i) + K[4][1]);
    for (let k = a; k <= b; k++) {
      i = list[k];
      const x = grid.cx(i), y = grid.cy(i);
      p.lineTo(x + K[5][0], y + K[5][1]);
      p.lineTo(x + K[0][0], y + K[0][1]);
    }
    p.lineTo(grid.cx(i) + K[1][0], grid.cy(i) + K[1][1]);
    for (let k = b; k >= a; k--) {
      i = list[k];
      const x = grid.cx(i), y = grid.cy(i);
      p.lineTo(x + K[2][0], y + K[2][1]);
      p.lineTo(x + K[3][0], y + K[3][1]);
    }
    p.closePath();
    a = b + 1;
  }
  return p;
}

/** Wrap a pattern painter so the finished tile's alpha is multiplied by `a` (no-op for a = 1). */
function bakedAlpha(a, paint) {
  if (a >= 1) return paint;
  return (g, size) => {
    g.save();
    paint(g, size);
    g.restore();
    g.save();
    g.globalCompositeOperation = "destination-in";
    g.globalAlpha = 1;
    g.fillStyle = `rgba(0,0,0,${a})`;
    g.fillRect(-1, -1, size + 2, size + 2);
    g.restore();
  };
}

const TEXTURES = {
  grass(g, S) {
    const r = rng(11);
    blotches(g, S, r, 26, 10, 26, "rgba(250,255,200,.05)", "rgba(10,40,0,.06)");
    for (let k = 0; k < 240; k++) {
      const x = r() * S, y = r() * S, len = 3 + r() * 4, a = -1.1 + (r() - 0.5) * 0.7;
      g.strokeStyle = k % 2 ? "rgba(236,252,190,.12)" : "rgba(18,50,8,.13)";
      g.lineWidth = 0.9 + r() * 0.5;
      wrapDraw(S, (dx, dy) => {
        g.beginPath();
        g.moveTo(x + dx, y + dy);
        g.lineTo(x + dx + Math.cos(a) * len, y + dy + Math.sin(a) * len);
        g.stroke();
      });
    }
  },
  canopy(g, S) {
    const r = rng(23);
    blotches(g, S, r, 30, 8, 22, "rgba(170,230,110,.05)", "rgba(0,22,6,.08)");
    for (let k = 0; k < 200; k++) {
      const x = r() * S, y = r() * S, rr = 2 + r() * 3.8;
      wrapDraw(S, (dx, dy) => {
        g.beginPath();
        g.arc(x + dx, y + dy, rr, 0, TAU);
        g.fillStyle = "rgba(2,24,8,.15)";
        g.fill();
        g.beginPath();
        g.arc(x + dx - rr * 0.3, y + dy - rr * 0.35, rr * 0.55, 0, TAU);
        g.fillStyle = "rgba(196,240,130,.1)";
        g.fill();
      });
    }
  },
  mangrove(g, S) {
    const r = rng(29);
    blotches(g, S, r, 28, 8, 20, "rgba(170,200,110,.05)", "rgba(6,24,10,.09)");
    for (let k = 0; k < 170; k++) {
      const x = r() * S, y = r() * S, rr = 1.6 + r() * 2.6;
      wrapDraw(S, (dx, dy) => {
        g.beginPath();
        g.arc(x + dx, y + dy, rr, 0, TAU);
        g.fillStyle = "rgba(10,30,8,.15)";
        g.fill();
        g.beginPath();
        g.arc(x + dx - rr * 0.3, y + dy - rr * 0.35, rr * 0.5, 0, TAU);
        g.fillStyle = "rgba(190,214,120,.1)";
        g.fill();
      });
    }
    // Water glinting between the roots.
    for (let k = 0; k < 34; k++) {
      const x = r() * S, y = r() * S, len = 2 + r() * 4;
      wrapDraw(S, (dx, dy) => {
        g.beginPath();
        g.moveTo(x + dx, y + dy);
        g.lineTo(x + dx + len, y + dy);
        g.strokeStyle = "rgba(196,228,224,.16)";
        g.lineWidth = 1;
        g.stroke();
      });
    }
  },
  marsh(g, S) {
    const r = rng(53);
    blotches(g, S, r, 30, 8, 22, "rgba(170,215,190,.06)", "rgba(8,36,22,.08)");
    for (let k = 0; k < 120; k++) {
      const x = r() * S, y = r() * S, len = 4 + r() * 9;
      g.strokeStyle = k % 3 ? "rgba(185,230,220,.12)" : "rgba(12,40,24,.14)";
      g.lineWidth = 1;
      wrapDraw(S, (dx, dy) => {
        g.beginPath();
        g.moveTo(x + dx, y + dy);
        g.lineTo(x + dx + len, y + dy);
        g.stroke();
      });
    }
  },
  sand(g, S) {
    const r = rng(37);
    blotches(g, S, r, 22, 12, 30, "rgba(255,250,226,.08)", "rgba(120,92,50,.05)");
    for (let k = 0; k < 60; k++) {
      const x = r() * S, y = r() * S, len = 8 + r() * 11;
      wrapDraw(S, (dx, dy) => {
        const X = x + dx, Y = y + dy;
        g.beginPath();
        g.moveTo(X - len, Y);
        g.quadraticCurveTo(X, Y - 3, X + len, Y);
        g.strokeStyle = "rgba(255,250,230,.18)";
        g.lineWidth = 1;
        g.stroke();
        g.beginPath();
        g.moveTo(X - len * 0.8, Y + 1.5);
        g.quadraticCurveTo(X, Y - 1.6, X + len * 0.8, Y + 1.5);
        g.strokeStyle = "rgba(140,108,60,.1)";
        g.lineWidth = 0.9;
        g.stroke();
      });
    }
    speckle(g, S, r, 240, "rgba(120,96,60,.14)", "rgba(255,252,236,.18)");
  },
  urban(g, S) {
    const r = rng(47);
    blotches(g, S, r, 24, 8, 20, "rgba(255,255,246,.06)", "rgba(40,40,30,.05)");
    speckle(g, S, r, 380, "rgba(50,50,44,.12)", "rgba(255,255,248,.14)");
    for (let k = 0; k < 60; k++) {
      const x = r() * S, y = r() * S, rr = 1 + r() * 1.8;
      g.fillStyle = "rgba(60,112,44,.22)";
      g.beginPath();
      g.arc(x, y, rr, 0, TAU);
      g.fill();
    }
  },
  pond(g, S) {
    const r = rng(59);
    blotches(g, S, r, 22, 10, 26, "rgba(170,230,230,.06)", "rgba(0,30,40,.07)");
    for (let k = 0; k < 60; k++) {
      const x = r() * S, y = r() * S, len = 5 + r() * 10;
      wrapDraw(S, (dx, dy) => {
        g.beginPath();
        g.moveTo(x + dx - len / 2, y + dy);
        g.quadraticCurveTo(x + dx, y + dy - 1.6, x + dx + len / 2, y + dy);
        g.strokeStyle = "rgba(205,240,240,.16)";
        g.lineWidth = 1;
        g.stroke();
      });
    }
  },
};

function blotches(g, S, r, n, r0, r1, light, dark) {
  for (let k = 0; k < n; k++) {
    const x = r() * S, y = r() * S, rr = r0 + r() * (r1 - r0);
    g.fillStyle = k % 2 ? light : dark;
    wrapDraw(S, (dx, dy) => {
      g.beginPath();
      g.ellipse(x + dx, y + dy, rr, rr * 0.7, 0, 0, TAU);
      g.fill();
    });
  }
}

function speckle(g, S, r, n, dark, light) {
  for (let k = 0; k < n; k++) {
    const x = r() * S, y = r() * S, rr = 0.5 + r() * 0.9;
    g.fillStyle = k % 2 ? dark : light;
    g.fillRect(x, y, rr, rr);
  }
}

// --- 2. farm patchwork --------------------------------------------------------------------------------------------

const FIELD_T = 160; // map units per pattern tile (1.6 km, about four hexes across, so the repeat is hard to spot)
const FIELD_TILE_MAX_PX = 2048;
const FIELD_ALPHA = { far: 0.7, mid: 0.92, near: 1, close: 1 };
const FIELD_REGION = 300; // map units: each ~3 km region lays its farms out in its own direction

/** Cells that get the farm patchwork: farmland on flat or hilly ground, not under a full city tile. */
function isFieldCell(w, i, Rpx) {
  if (w.water[i] || w.relief[i] > 1 || cellKind(w, i) !== "farm") return false;
  const city = w.cityByCell.get(i);
  return !city || cityIsDot(city, Rpx);
}

/** Field orientation region of a cell: {key, ang (rad), ox, oy (map-unit pattern offset)}. */
function fieldRegion(w, i) {
  const bx = Math.floor(w.grid.cx(i) / FIELD_REGION), by = Math.floor(w.grid.cy(i) / FIELD_REGION);
  const id = bx * 7919 + by * 104729;
  const ang = [-0.36, -0.16, 0.08, 0.27, 0.48, -0.04][Math.floor(hash01(id, 5) * 6)];
  return { key: `r${bx},${by}`, ang, ox: hash01(id, 6) * FIELD_T, oy: hash01(id, 7) * FIELD_T };
}

function drawFields(ctx, cells, w, s, dpr, lod, Rpx) {
  const groups = new Map();
  for (const i of cells) {
    if (!isFieldCell(w, i, Rpx)) continue;
    const reg = fieldRegion(w, i);
    const key = reg.key + (w.raw.owner[i] === FOREIGN ? "|f" : "");
    let gr = groups.get(key);
    if (!gr) groups.set(key, (gr = { reg, foreign: key.endsWith("|f"), cells: [] }));
    gr.cells.push(i);
  }
  if (!groups.size) return;
  // Pattern pixels per map unit: the power-of-two bucket of the zoom, capped so the tile canvas stays small.
  let sb = 2 ** Math.round(Math.log2(s));
  while (FIELD_T * sb * dpr > FIELD_TILE_MAX_PX && sb > 1 / 64) sb /= 2;
  const dpx = sb * dpr;
  const base = FIELD_ALPHA[lod] ?? 1;
  const pat = makePattern(ctx, `sg-farms@${base}`, FIELD_T * sb, dpr, bakedAlpha(base, (g, size) => {
    g.scale(size / FIELD_T, size / FIELD_T);
    paintFieldTile(g, dpx);
  }));
  for (const { reg, foreign, cells: list } of groups.values()) {
    pat.setTransform(new DOMMatrix().translateSelf(reg.ox, reg.oy).rotateSelf((reg.ang * 180) / Math.PI).scaleSelf(1 / dpx));
    ctx.globalAlpha = foreign ? FOREIGN_ALPHA : 1;
    ctx.fillStyle = pat;
    ctx.fill(hexRunsPath(w.grid, list));
  }
  ctx.globalAlpha = 1;
}

// Farm lots (Lim Chu Kang, Kranji, Sungei Tengah): vegetable beds, greenhouse blocks, fish ponds, nurseries under shade
// netting, orchards and a little fallow grass, with their weights.
const LOTS = [["veg", 3.2], ["greenhouse", 2.4], ["pond", 1.4], ["nursery", 1], ["orchard", 1.1], ["fallow", 0.7]];
const LOT_W = LOTS.map((l) => l[1]);
const VEG = ["#5f9a36", "#79ad42", "#4f8a33", "#93bb55", "#6aa23c", "#a7c364"].map(C);

/** One seamless tile of farms, painted in map units (dpx = device px per unit): farm roads, lots, their contents. */
function paintFieldTile(g, dpx) {
  const r = rng(6151);
  const T = FIELD_T, px = 1 / dpx;
  g.fillStyle = "#b5a27c"; // laterite lanes and bunds between lots
  g.fillRect(0, 0, T, T);
  const lane = Math.max(0.6, px * 1.2), gap = Math.max(0.35, px * 0.8);
  for (let x = 0; x < T; ) {
    let cw = 12 + r() * 10; // one row of lots between two farm roads
    if (T - x - cw < 9) cw = T - x;
    for (let y = 0; y < T; ) {
      let rh = 10 + r() * 14;
      if (T - y - rh < 8) rh = T - y;
      paintLot(g, r, LOTS[pickWeighted(r, LOT_W)][0], x + lane / 2, y + gap / 2, cw - lane, rh - gap, px, dpx);
      y += rh;
    }
    x += cw;
  }
}

function paintLot(g, r, kind, x, y, fw, fh, px, dpx) {
  const edge = () => {
    // lit upper-left rim, shaded lower-right rim
    g.lineWidth = Math.max(px, 0.12);
    g.strokeStyle = "rgba(255,248,215,.3)";
    g.beginPath();
    g.moveTo(x, y + fh); g.lineTo(x, y); g.lineTo(x + fw, y);
    g.stroke();
    g.strokeStyle = "rgba(60,44,20,.32)";
    g.beginPath();
    g.moveTo(x + fw, y); g.lineTo(x + fw, y + fh); g.lineTo(x, y + fh);
    g.stroke();
  };
  if (kind === "greenhouse") {
    // Two to four long greenhouses side by side, ribbed translucent roofs with a shaded side.
    g.fillStyle = "#c9bf9e";
    g.fillRect(x, y, fw, fh);
    const n = 2 + Math.floor(r() * 3), along = fh > fw;
    const span = (along ? fw : fh) / n;
    for (let k = 0; k < n; k++) {
      const hx = along ? x + k * span + span * 0.08 : x + fw * 0.04, hy = along ? y + fh * 0.04 : y + k * span + span * 0.08;
      const hw = along ? span * 0.84 : fw * 0.92, hh = along ? fh * 0.92 : span * 0.84;
      const gr = along ? g.createLinearGradient(hx, 0, hx + hw, 0) : g.createLinearGradient(0, hy, 0, hy + hh);
      gr.addColorStop(0, "#f4f7f2");
      gr.addColorStop(0.5, "#d8e2e0");
      gr.addColorStop(1, "#9fb0b2");
      g.fillStyle = gr;
      g.fillRect(hx, hy, hw, hh);
      if (dpx >= 1.4) {
        g.strokeStyle = "rgba(120,138,140,.45)";
        g.lineWidth = Math.max(px * 0.8, 0.08);
        g.beginPath();
        const step = Math.max(0.9, px * 3);
        if (along) for (let t = hy + step; t < hy + hh; t += step) { g.moveTo(hx, t); g.lineTo(hx + hw, t); }
        else for (let t = hx + step; t < hx + hw; t += step) { g.moveTo(t, hy); g.lineTo(t, hy + hh); }
        g.stroke();
      }
    }
    edge();
    return;
  }
  if (kind === "pond") {
    // Fish ponds: a grid of rectangular ponds inside earth bunds.
    g.fillStyle = "#a89670";
    g.fillRect(x, y, fw, fh);
    const nx = fw > 14 ? 2 : 1, ny = fh > 14 ? 2 : 1, b = Math.max(0.8, px * 1.6);
    for (let a = 0; a < nx; a++) {
      for (let c = 0; c < ny; c++) {
        const px0 = x + b + (a * (fw - b)) / nx, py0 = y + b + (c * (fh - b)) / ny;
        const pw = (fw - b) / nx - b, ph = (fh - b) / ny - b;
        const gr = g.createLinearGradient(px0, py0, px0 + pw, py0 + ph);
        gr.addColorStop(0, "#5aa7a0");
        gr.addColorStop(1, "#2f7a78");
        g.fillStyle = gr;
        g.fillRect(px0, py0, pw, ph);
        g.strokeStyle = "rgba(230,250,245,.35)";
        g.lineWidth = Math.max(px, 0.12);
        g.beginPath();
        g.moveTo(px0 + pw * 0.15, py0 + ph * 0.3);
        g.lineTo(px0 + pw * 0.45, py0 + ph * 0.3);
        g.stroke();
        if (dpx >= 2.2) {
          g.fillStyle = "rgba(255,255,255,.8)"; // aerators
          g.fillRect(px0 + pw * 0.6, py0 + ph * 0.55, Math.max(px * 1.4, 0.35), Math.max(px * 1.4, 0.35));
        }
      }
    }
    edge();
    return;
  }
  if (kind === "nursery") {
    // Shade-net houses and rows of potted plants.
    g.fillStyle = "#8f8a68";
    g.fillRect(x, y, fw, fh);
    const netW = fw * (0.45 + r() * 0.2);
    g.fillStyle = "#4b5a4a";
    g.fillRect(x + fw * 0.04, y + fh * 0.06, netW, fh * 0.88);
    g.strokeStyle = "rgba(160,180,160,.3)";
    g.lineWidth = Math.max(px * 0.8, 0.08);
    if (dpx >= 1.4) {
      g.beginPath();
      for (let t = x + fw * 0.04 + 1.2; t < x + fw * 0.04 + netW; t += 1.2) { g.moveTo(t, y + fh * 0.06); g.lineTo(t, y + fh * 0.94); }
      g.stroke();
    }
    const dot = Math.max(px * 1.2, 0.35);
    g.fillStyle = "#4e8c34";
    for (let yy = y + 1; yy < y + fh - 0.6; yy += 1.4) {
      for (let xx = x + fw * 0.1 + netW; xx < x + fw - 0.6; xx += 1.4) g.fillRect(xx, yy, dot, dot);
    }
    edge();
    return;
  }
  if (kind === "orchard") {
    g.fillStyle = "#8fae55";
    g.fillRect(x, y, fw, fh);
    const step = 2.4 + r() * 0.8, cr = Math.max(px * 1.4, 0.8);
    for (let yy = y + step / 2; yy < y + fh - 0.5; yy += step) {
      for (let xx = x + step / 2; xx < x + fw - 0.5; xx += step) {
        g.fillStyle = "rgba(20,40,10,.35)";
        g.beginPath();
        g.arc(xx + cr * 0.35, yy + cr * 0.3, cr, 0, TAU);
        g.fill();
        g.fillStyle = "#3e7a2c";
        g.beginPath();
        g.arc(xx, yy, cr, 0, TAU);
        g.fill();
        if (cr / px > 2.5) {
          g.fillStyle = "#7fb04a";
          g.beginPath();
          g.arc(xx - cr * 0.3, yy - cr * 0.35, cr * 0.45, 0, TAU);
          g.fill();
        }
      }
    }
    edge();
    return;
  }
  if (kind === "fallow") {
    g.fillStyle = "#93b25c";
    g.fillRect(x, y, fw, fh);
    g.fillStyle = "rgba(60,100,30,.25)";
    for (let k = 0; k < 4; k++) {
      g.beginPath();
      g.ellipse(x + r() * fw, y + r() * fh, 1.5 + r() * 2.5, 1 + r() * 1.5, 0, 0, TAU);
      g.fill();
    }
    edge();
    return;
  }
  // Vegetable beds: long beds of leafy greens in different stages, a few left as bare soil.
  const c = r() < 0.14 ? C("#9c7650") : VEG[Math.floor(r() * VEG.length)];
  g.fillStyle = css(c);
  g.fillRect(x, y, fw, fh);
  const gr = g.createLinearGradient(x, y, x + fw, y + fh);
  gr.addColorStop(0, "rgba(255,250,215,.14)");
  gr.addColorStop(0.6, "rgba(255,250,215,0)");
  gr.addColorStop(1, "rgba(30,30,0,.12)");
  g.fillStyle = gr;
  g.fillRect(x, y, fw, fh);
  if (dpx >= 1.2) {
    const step = Math.max(0.9, px * 3);
    const alongX = fw > fh ? r() < 0.8 : r() < 0.2;
    g.strokeStyle = css(shade(c, -0.3), 0.42);
    g.lineWidth = Math.max(px * 0.9, step * 0.3);
    g.beginPath();
    if (alongX) for (let yy = y + step / 2; yy < y + fh; yy += step) { g.moveTo(x + 0.3, yy); g.lineTo(x + fw - 0.3, yy); }
    else for (let xx = x + step / 2; xx < x + fw; xx += step) { g.moveTo(xx, y + 0.3); g.lineTo(xx, y + fh - 0.3); }
    g.stroke();
  }
  edge();
}

// --- 3. stamp planning ---------------------------------------------------------------------------------------------

// Candidate spots for small stamps (R units): centre, an inner ring (toward the corners) and an outer ring (toward
// the edge midpoints, so outer spot 7 + d lies on the way to neighbour d).
const SPOTS = [[0, 0.05]]
  .concat([0, 1, 2, 3, 4, 5].map((k) => [Math.cos(k * (Math.PI / 3) + Math.PI / 6) * 0.4, Math.sin(k * (Math.PI / 3) + Math.PI / 6) * 0.36 + 0.06]))
  .concat([0, 1, 2, 3, 4, 5].map((k) => [Math.cos(k * (Math.PI / 3)) * 0.6, Math.sin(k * (Math.PI / 3)) * 0.5 + 0.06]));

// Forest clump layouts by count (R units, clump base points).
const CLUMPS = [
  [],
  [[0, 0.22]],
  [[-0.3, -0.02], [0.3, 0.32]],
  [[-0.32, -0.18], [0.34, -0.08], [0, 0.44]],
  [[-0.36, -0.28], [0.34, -0.26], [-0.3, 0.32], [0.36, 0.4]],
  [[-0.38, -0.3], [0.3, -0.38], [0.02, 0.08], [-0.38, 0.44], [0.42, 0.4]],
];

// The same counts in a second arrangement (mirrored and shifted), picked per cell.
const CLUMPS_B = [
  [],
  [[0.04, 0.16]],
  [[0.3, -0.06], [-0.28, 0.3]],
  [[0.3, -0.22], [-0.36, -0.04], [0.06, 0.42]],
  [[-0.1, -0.32], [0.4, -0.1], [-0.42, 0.18], [0.16, 0.44]],
  [[-0.24, -0.36], [0.4, -0.24], [-0.44, 0.1], [0.1, 0.12], [0.3, 0.5]],
];

// Midpoints of the edges shared with the E, SE and SW neighbours (R units): where "bridge" stamps go, so hills
// run on across hexes. Each pair of cells is bridged once (by the cell to the west / north).
const BRIDGE = [[APO, 0], [APO / 2, 0.75], [-APO / 2, 0.75]];
const NV_HILL = 12;

let urbanFailed = false, urbanBadSprite = false; // each reported once

function planCell(env, i) {
  const { w, R, lod } = env;
  if (w.water[i]) return;
  const city = w.cityByCell.get(i);
  const spill = metroSpill(w).get(i);
  const tiled = (city && !cityIsDot(city, env.Rpx)) || (spill && !cityIsDot(spill, env.Rpx) && !cityIsDot(spill.of, env.Rpx));
  const x = w.grid.cx(i), y = w.grid.cy(i);
  const a = w.raw.owner[i] === FOREIGN ? FOREIGN_ALPHA : 1;
  const h = (salt) => hash01(i, salt);
  const vary = (salt, n) => Math.floor(h(salt) * n) % n;
  const put = (list, spr, px, py, f, z) => list.push({ spr, x: x + px * R, y: y + py * R, k: R * f, a, z: y + z * R });
  const up = (name, arg, v, px, py, f = 1, z = py) => put(env.upright, sprite(env, name, arg, v), px, py, f, z);
  const flat = (name, arg, v, px = 0, py = 0, f = 1) => put(env.ground, sprite(env, name, arg, v), px, py, f, py);
  const lu = landuseOf(w, i);
  const kind = cellKind(w, i);
  if (tiled) {
    // A full city tile covers the middle of the cell; its feathered edge fades into paving and verges.
    if (kind === "built" && atLeast(lod, "mid")) flat("builtGround", "", vary(130, 6));
    return;
  }
  if (URBAN_LANDUSE.has(lu)) {
    // The urban hook (see the header): ready sprites go into the same lists, depth-sorted with everything else.
    const g0 = env.ground.length, u0 = env.upright.length;
    const ok = (spr) => {
      if (spr && spr.canvas && Number.isFinite(spr.w)) return true;
      if (!urbanBadSprite) {
        urbanBadSprite = true;
        console.warn("render/art/urban.js queued something that is not a sprites.js sprite; it is skipped", spr);
      }
      return false;
    };
    const pop = w.pop ? w.pop[i] : null, units = w.hdb_units ? w.hdb_units[i] : null, gpr = w.gpr ? w.gpr[i] : null;
    const u = {
      w, i, landuse: lu, cover: w.cover[i], gpr: Number.isFinite(gpr) ? gpr : null,
      relief: w.relief[i], pop: Number.isFinite(pop) ? pop : null, hdb_units: Number.isFinite(units) ? units : null,
      x, y, R, Rpx: env.Rpx, upx: env.upx, lod, a, h, vary,
      up: (spr, px = 0, py = 0, f = 1, z = py) => { if (ok(spr)) put(env.upright, spr, px, py, f, z); },
      flat: (spr, px = 0, py = 0, f = 1) => { if (ok(spr)) put(env.ground, spr, px, py, f, py); },
    };
    try {
      if (planUrbanCell(u) === true) return;
    } catch (err) {
      env.ground.length = g0;
      env.upright.length = u0;
      if (!urbanFailed) {
        urbanFailed = true;
        console.error("render/art/urban.js planUrbanCell failed; drawing the generic built-up art instead", err);
      }
    }
  }

  const rel = w.relief[i], cv = w.cover[i];
  const near = atLeast(lod, "near"), mid = atLeast(lod, "mid"), close = lod === "close";
  const c = {
    env, w, i, h, vary, up, flat, lu, cv, rel, kind, lod, near, mid, close, far: lod === "far", bridges: env.bridges,
    trees: treeShare(w, i, kind), tops: null,
    spots(n, salt, start = 0, skip = 0) {
      // n of the candidate spots in a stable shuffled order, jittered; `skip` masks outer spots (edge directions)
      const idx = SPOTS.map((_, k) => k).slice(start).filter((k) => k < 7 || !(skip & (1 << (k - 7))));
      idx.sort((p, q) => hash01(i, salt + p) - hash01(i, salt + q));
      return idx.slice(0, n).map((k, j) => [SPOTS[k][0] + (hash01(i, salt + 40 + j) - 0.5) * 0.1, SPOTS[k][1] + (hash01(i, salt + 60 + j) - 0.5) * 0.08]);
    },
  };

  if (rel >= 1 && HILL_KINDS.has(kind)) {
    if (FOREST_KINDS.has(kind)) {
      planForestHills(c);
      if (kind === "fencedForest" && mid) planFence(c, LU.SPECIAL_USE);
      if (kind === "oldCemetery" && near) flat("graves", "old", vary(470, 6));
      return;
    }
    c.tops = planHills(c);
  }
  (PLANNERS[kind] || planNothing)(c);
}

function planNothing() {}

/** Small stamps on the hill tops when the cell is hilly (c.tops), else at shuffled spots. */
function placeSmall(c, n, salt, fn, skip = 0, start = 0) {
  const { tops, h } = c;
  if (tops) {
    if (!tops.length) return;
    for (let k = 0; k < n; k++) {
      const t = tops[k % tops.length];
      fn(t[0] + (h(salt + k) - 0.5) * t[3], t[1] + (h(salt + 20 + k) - 0.5) * 0.05, k, t[2] + 0.001 * (k + 1));
    }
    return;
  }
  c.spots(n, salt, start, skip).forEach(([px, py], k) => fn(px, py, k, py));
}

/** Scattered trees in open cells, from the cell's tree share. */
function scatterTrees(c, salt, { max = 3, kinds = ["rainTree", "roundTree"], skip = 0 } = {}) {
  const { trees, near, mid, h, vary, up } = c;
  if (!mid || trees < 12) return;
  const n = Math.min(max, near ? Math.max(1, Math.round(trees / 16)) : 1);
  placeSmall(c, n, salt, (px, py, k, z) => {
    const kind = kinds[Math.floor(h(salt + 90 + k) * kinds.length) % kinds.length];
    up(kind, "", vary(salt + 50 + k, 6), px, py, 0.85 + h(salt + 70 + k) * 0.25, z);
  }, skip);
}

const PLANNERS = {
  rainforest: (c) => planForest(c),
  forest: (c) => planForest(c),
  fencedForest(c) {
    planForest(c);
    if (c.mid) planFence(c, LU.SPECIAL_USE);
  },
  oldCemetery(c) {
    // Old graves under the trees (Bukit Brown): a sparse tomb ground under a lighter forest.
    if (c.near) c.flat("graves", "old", c.vary(470, 6));
    planForest(c);
  },
  scrub(c) {
    const { lod, near, close, h, vary, up } = c;
    if (!c.mid) return;
    // Secondary growth: low bushes in little groups and a young tree or two.
    const n = lod === "mid" ? 3 : lod === "near" ? 5 : 7;
    placeSmall(c, n, 200, (px, py, k, z) => up(h(220 + k) < 0.8 ? "shrub" : "tuft", "", vary(240 + k, 6), px, py, 0.9 + h(260 + k) * 0.3, z));
    if (near && !c.tops) up("clump", "sec", vary(280, 8), (h(281) - 0.5) * 0.5, 0.25 + (h(282) - 0.5) * 0.3, 0.62 + h(283) * 0.12);
    if (close) scatterTrees(c, 300, { max: 2, kinds: ["roundTree", "palm"] });
  },
  grass(c) {
    planMeadow(c, 280);
    scatterTrees(c, 400);
  },
  reserve(c) {
    planMeadow(c, 280);
    scatterTrees(c, 400, { max: 2, kinds: ["rainTree", "roundTree", "roundTree"] });
    if (c.mid && c.h(450) < 0.35) planFence(c, LU.RESERVE);
  },
  yard(c) {
    // Built-up reserve land (an old container yard, a cleared site): plain hard standing, nothing standing on it.
    if (!c.mid) return;
    c.flat("yard", "", c.vary(140, 6));
    if (c.close) placeSmall(c, 2, 280, (px, py, k, z) => c.up("tuft", "", c.vary(290 + k, 6), px * 1.2, py * 1.2, 0.75, z));
  },
  fencedYard(c) {
    // Built-up special-use land: the same plain hard standing behind its fence. Nothing else, ever.
    if (!c.mid) return;
    c.flat("yard", "f", c.vary(140, 6));
    planFence(c, LU.SPECIAL_USE);
  },
  special(c) {
    // Plain fenced ground: grass, a few tufts, the fence. Nothing else, ever.
    if (c.near && !c.tops) c.flat("meadow", "", c.vary(270, 6));
    if (c.near) placeSmall(c, c.close ? 3 : 2, 280, (px, py, k, z) => c.up("tuft", "", c.vary(290 + k, 6), px, py, 0.85, z));
    if (c.mid) planFence(c, LU.SPECIAL_USE);
  },
  park: planPark,
  cemetery(c) {
    const { mid, near, close, h, vary, up } = c;
    if (!mid) return;
    if (!c.tops) c.flat("graves", "", vary(470, 6));
    const n = near ? (close ? 3 : 2) : 1;
    placeSmall(c, n, 480, (px, py, k, z) => up("frangipani", "", vary(490 + k, 6), px * 1.15, py, 0.9 + h(495 + k) * 0.2, z), 0);
  },
  farm(c) {
    const { near, close, h, vary, up } = c;
    // The fields themselves are the world-anchored patchwork (drawFields); here: greenhouses, a shed, fruit trees.
    if (!c.mid) return;
    if (h(101) < (near ? 0.75 : 0.4)) {
      if (c.tops) placeSmall(c, 1, 115, (px, py, k, z) => up("greenhouse", "", vary(102, 4), px, py, 0.8, z));
      else up("greenhouse", "", vary(102, 4), (h(103) - 0.5) * 0.7, 0.1 + (h(104) - 0.5) * 0.5, 1);
    }
    if (near && h(105) < 0.45) up("shed", "", vary(106, 4), (h(107) - 0.5) * 0.9, -0.25 + h(108) * 0.3, 0.95);
    if (close) scatterTrees(c, 120, { max: 2, kinds: ["roundTree", "palm"] });
  },
  wetland(c) {
    if (!c.mid) return;
    c.flat("marsh", "", c.vary(120, 8));
    if (c.near) placeSmall(c, c.close ? 3 : 2, 135, (px, py, k, z) => c.up("shrub", "", c.vary(140 + k, 6), px, py, 0.9, z));
    scatterTrees(c, 130, { max: 2, kinds: ["roundTree", "palm"] });
  },
  mangrove: planMangrove,
  sand(c) {
    const { mid, near, close, h, vary, up } = c;
    if (!mid) return;
    c.flat("sandGround", "", vary(150, 6));
    if (near) {
      const n = close ? 3 : 2;
      c.spots(n, 160).forEach(([px, py], k) => up("pile", "", vary(170 + k, 6), px, py, 0.8 + h(180 + k) * 0.4));
    }
    if (close && h(190) < 0.6) c.spots(2, 192, 7).forEach(([px, py], k) => up("tuft", "", vary(194 + k, 6), px, py, 0.8));
  },
  beach: planBeach,
  road: planRoad,
  canal: planCanal,
  built: planBuiltFallback,
  bare(c) {
    if (c.close) placeSmall(c, 2, 280, (px, py, k, z) => c.up("tuft", "", c.vary(290 + k, 6), px, py, 0.85, z));
  },
};

/** Grassland or reserve land: a meadow underlay up close and tufts of grass and lalang in little groups. */
function planMeadow(c, salt) {
  const { lod, near, close, h, vary, up } = c;
  if (!c.mid) return;
  if (near && !c.tops) c.flat("meadow", close ? "c" : "n", vary(salt - 10, 6));
  const groups = lod === "mid" ? 2 : lod === "near" ? 3 : 5;
  placeSmall(c, groups, salt, (px, py, k, z) => {
    const m = lod === "mid" ? 1 : 1 + (h(salt + 30 + k) < 0.6) + (close && h(salt + 32 + k) < 0.5);
    for (let q = 0; q < m; q++) {
      const ox = q ? (h(salt + 40 + k * 3 + q) - 0.5) * 0.2 : 0, oy = q ? (h(salt + 60 + k * 3 + q) - 0.3) * 0.1 : 0;
      up("tuft", close && (k + q) % 3 === 0 ? "lalang" : "", vary(salt + 10 + k * 3 + q, 6), px + ox, py + oy, (q ? 0.72 : 0.92) + h(salt + 20 + k) * 0.2, z + oy);
    }
  });
}

/** Forest on flat ground: rainforest clumps (secondary clumps where the forest is thin), emergents, undergrowth. */
function planForest(c) {
  const { kind, lod, h, vary, up, near, close, trees } = c;
  const dense = kind === "rainforest";
  const d = Math.min(1, trees / 100);
  const n = lod === "far" ? (dense || d >= 0.45 ? 1 : 0)
    : lod === "mid" ? (dense || d >= 0.6 ? 3 : d >= 0.3 ? 2 : 1)
    : lod === "near" ? (dense ? 5 : d >= 0.6 ? 4 : d >= 0.35 ? 3 : 2)
    : dense || d >= 0.6 ? 5 : 4;
  const sec = !dense && (c.cv === COVER.SCRUB || d < 0.45 || kind === "oldCemetery");
  const L = (h(19) < 0.5 ? CLUMPS : CLUMPS_B)[n] || [];
  const f = lod === "far" ? 1.32 : 1;
  L.forEach(([px, py], k) => up("clump", sec ? "sec" : "rain", vary(20 + k, 8), px + (h(30 + k) - 0.5) * 0.18, py + (h(40 + k) - 0.5) * 0.12, f * (0.88 + h(50 + k) * 0.24)));
  if (near && !sec && (dense || h(55) < 0.45)) {
    // A tall emergent standing out of the canopy, set among the back clumps.
    up("emergent", "", vary(56, 6), (h(57) - 0.5) * 0.8, -0.16 + (h(58) - 0.5) * 0.2, 0.9 + h(59) * 0.2);
  }
  if (close) {
    c.spots(dense ? 3 : 2, 300, 7).forEach(([px, py], k) => {
      up(k === 1 && !dense ? "palm" : "roundTree", "", vary(60 + k, 6), px, py, 0.8 + h(70 + k) * 0.2);
    });
    c.spots(2, 320, 1).forEach(([px, py], k) => up("tuft", "fern", vary(80 + k, 6), px, py + 0.1, 0.95));
  }
}

// Where the domes of forested hills stand in a cell (R units, base points; relief 1), so neighbouring cells do not
// line their hills up in rows; one of these layouts per cell, jittered.
const DOMES = [
  [[-0.34, -0.16], [0.3, 0.36]],
  [[0.32, -0.22], [-0.3, 0.34]],
  [[-0.42, 0.02], [0.4, -0.1], [0.02, 0.5]],
  [[0.02, -0.12], [-0.46, 0.44], [0.46, 0.46]],
];

/** Forested hills: two or three domes under closed canopy at varied spots (relief 2: one big dome with emergents on
 *  its crown and a knoll behind), saddles toward forested hill neighbours, and forest in the gaps and at the foot. */
function planForestHills(c) {
  const { w, i, h, vary, up, rel, lod, near, bridges, kind } = c;
  const high = rel >= 2;
  const sec = kind === "oldCemetery" || c.cv === COVER.SCRUB;
  const tag = sec ? "s" : "";
  const far = lod === "far";
  if (high) {
    const px = (h(1) - 0.5) * 0.22, py = 0.34 + (h(2) - 0.5) * 0.1, f = 0.98 + h(5) * 0.14;
    if (!far) {
      const side = h(9) < 0.5 ? -1 : 1;
      up("fhill", `l${tag}`, vary(10, NV_HILL), side * (0.38 + h(11) * 0.12), -0.34 + (h(12) - 0.5) * 0.1, 0.8 + h(13) * 0.2, -0.34);
    }
    up("fhillHigh", `h${tag}`, vary(4, NV_HILL), px, py, f, py);
    if (near) {
      const topY = py - 0.5 * f;
      for (let k = 0, m = 1 + (h(214) < 0.5); k < m; k++) {
        up("emergent", "", vary(210 + k, 6), px - 0.1 + k * 0.24 + (h(211 + k) - 0.5) * 0.08, topY + 0.06 + k * 0.05, 0.6 + h(216 + k) * 0.12, py + 0.001 * (k + 1));
      }
    }
  } else {
    const L = far ? [[0, 0.2]] : DOMES[vary(3, DOMES.length)];
    L.forEach(([bx, by], k) => {
      const px = bx + (h(20 + k) - 0.5) * 0.14, py = by + (h(24 + k) - 0.5) * 0.1;
      const f = far ? 1.3 : (L.length === 2 ? 0.95 : 0.82) + h(28 + k) * 0.22 + (by > 0.3 ? 0.08 : 0);
      up("fhill", `l${tag}`, vary(4 + k, NV_HILL), px, py, f, py);
    });
  }
  for (let d = 0; d < (bridges && !far ? 3 : 0); d++) {
    const j = w.grid.neighbour(i, d);
    if (j < 0 || w.water[j] || w.relief[j] < 1 || !FOREST_KINDS.has(cellKind(w, j)) || h(30 + d) > 0.4) continue;
    const [bx, by] = BRIDGE[d];
    const bpy = by + 0.16 + (h(33 + d) - 0.5) * 0.1;
    up("fhill", `l${tag}`, vary(39 + d, NV_HILL), bx + (h(42 + d) - 0.5) * 0.2, bpy, 0.62 + h(36 + d) * 0.16, bpy);
  }
  if (far) return;
  // Forest in the gaps and at the foot, so the hills stand in woods rather than on a lawn (on a high hill only behind
  // and beside the dome: woods in front of it would hide the shape of the hill).
  const gaps = high ? [[0.62, -0.3], [-0.66, -0.12]] : [[-0.5, 0.64], [0.52, 0.62], [0.1, -0.5]];
  gaps.slice(0, near ? 3 : 1).forEach(([gx, gy], k) => {
    up("clump", sec ? "sec" : "rain", vary(200 + k, 8), gx + (h(201 + k) - 0.5) * 0.12, gy + (h(203 + k) - 0.5) * 0.08, 0.62 + h(205 + k) * 0.14);
  });
}

/** Grassy hills: 1–3 mounds tinted like the cell, plus bridges. Returns the spots on top ([x, y, z, spread]). */
function planHills(c) {
  const { w, i, h, vary, up, lod, bridges } = c;
  const tops = [];
  const tone = hillTone(w, i);
  const mound = (v, px, py, f) => {
    up("hill", tone, v, px, py, f, py);
    tops.push([px - 0.04 * f, py - 0.17 * f, py, 0.34 * f]);
  };
  const big = c.rel >= 2 ? 1.25 : 1;
  const jx = (h(1) - 0.5) * 0.5, jy = (h(2) - 0.5) * 0.22;
  mound(vary(4, NV_HILL), jx, 0.22 + jy, (0.85 + h(5) * 0.3) * big);
  const extra = lod === "far" ? 0 : h(8) < 0.35 ? 0 : h(8) < 0.8 ? 1 : 2;
  const side = h(9) < 0.5 ? -1 : 1;
  for (let k = 0; k < extra; k++) {
    const sd = k ? -side : side;
    mound(vary(16 + k, NV_HILL), jx * 0.4 + sd * (0.46 + h(10 + k) * 0.16), k ? 0.5 + (h(12 + k) - 0.5) * 0.1 : -0.06 + (h(12 + k) - 0.5) * 0.12, 0.55 + h(14 + k) * 0.25);
  }
  for (let d = 0; d < (bridges ? 3 : 0); d++) {
    const j = w.grid.neighbour(i, d);
    if (j < 0 || w.water[j] || w.relief[j] < 1 || h(20 + d) > 0.65) continue;
    const kj = cellKind(w, j);
    if (!HILL_KINDS.has(kj) || FOREST_KINDS.has(kj)) continue;
    const [bx, by] = BRIDGE[d];
    const py = by + 0.15 + (h(30 + d) - 0.5) * 0.1;
    up("hill", tone, vary(24 + d, NV_HILL), bx + (h(27 + d) - 0.5) * 0.2, py, 0.5 + h(33 + d) * 0.2, py);
  }
  return tops;
}

/** Hill tint key: the cell's own flat colour (land use, else cover), so hills sit naturally on their tile. */
function hillTone(w, i) {
  const lu = landuseOf(w, i), cv = w.cover[i];
  const c = (lu && w.landuseRGB && w.landuseRGB[lu]) || (w.coverRGB && w.coverRGB[cv]) || [150, 172, 100];
  return c.map((v) => (Math.round(v / 6) * 6) | 0).join(".");
}

/** Parks: lawns and park-connector paths joined to the neighbouring park hexes, trees off the paths, a palm or a
 *  flowering tree, now and then a shelter. */
function planPark(c) {
  const { w, i, lod, near, close, h, vary, up, flat } = c;
  if (!c.mid) return;
  const mask = neighbourMask(w, i, (j) => !w.water[j] && landuseOf(w, j) === LU.PARK);
  if (!c.tops) flat("park", String(mask), vary(500, 4));
  const n = lod === "mid" ? 2 : lod === "near" ? 4 : 6;
  // The outer spots lie on the way to each neighbour: keep the ones on a path free.
  placeSmall(c, n, 510, (px, py, k, z) => {
    const t = h(530 + k);
    const kind = k === 0 && close && h(520) < 0.6 ? "flowerTree" : t < 0.16 ? "palm" : t < 0.62 ? "rainTree" : "roundTree";
    up(kind, "", vary(540 + k, 6), px, py, 0.85 + h(550 + k) * 0.25, z);
  }, mask | 0, 1);
  if (close && !c.tops && h(560) < 0.35) {
    const [px, py] = c.spots(1, 562, 1, 0)[0];
    up("shelter", "", vary(561, 4), px * 0.8, py * 0.8, 0.9);
  }
}

/** Mangrove: a dense low canopy cut by a tidal channel that opens onto the water side; the crowns are kept off the
 *  channel so it shows. */
function planMangrove(c) {
  const { w, i, lod, close, h, vary, up, flat } = c;
  if (!c.mid) return;
  const dir = waterDir(w, i);
  flat("mangrove", String(dir), vary(600, 4));
  const L = (h(605) < 0.5 ? CLUMPS : CLUMPS_B)[lod === "mid" ? 3 : 5];
  const a = dir >= 0 ? (dir * Math.PI) / 3 : 0, ux = Math.cos(a), uy = Math.sin(a);
  L.forEach(([bx, by], k) => {
    let px = bx + (h(610 + k) - 0.5) * 0.2, py = by + (h(620 + k) - 0.5) * 0.14;
    if (dir >= 0) {
      // distance from the channel axis (from the edge midpoint to just past the centre); push the clump aside
      const t = Math.max(-0.1, Math.min(APO, px * ux + py * uy));
      const qx = px - ux * t, qy = py - uy * t, dq = Math.hypot(qx, qy);
      if (dq < 0.3) {
        const sx = dq > 1e-3 ? qx / dq : -uy, sy = dq > 1e-3 ? qy / dq : ux;
        px += sx * (0.3 - dq);
        py += sy * (0.3 - dq);
      }
    }
    up("mclump", "", vary(630 + k, 8), px, py, 0.92 + h(640 + k) * 0.16);
  });
  if (close && h(650) < 0.6) c.spots(1, 652, 7, dir >= 0 ? 1 << dir : 0).forEach(([px, py]) => up("palm", "nipah", vary(651, 6), px, py + 0.05, 0.75));
}

/** Beach: sand with the wet strip toward the sea, coconut palms and casuarinas behind, a park path. */
function planBeach(c) {
  const { w, i, lod, near, close, h, vary, up, flat } = c;
  if (!c.mid) return;
  const dir = waterDir(w, i);
  flat("beach", String(dir), vary(700, 4));
  const n = lod === "mid" ? 1 : lod === "near" ? 3 : 5;
  // Trees stand on the landward half, away from the water.
  const back = dir >= 0 ? (dir * Math.PI) / 3 + Math.PI : null;
  for (let k = 0; k < n; k++) {
    let px, py;
    if (back != null) {
      const a = back + (k - (n - 1) / 2) * 0.55 + (h(710 + k) - 0.5) * 0.3;
      const rad = 0.38 + h(720 + k) * 0.25;
      px = Math.cos(a) * rad;
      py = Math.sin(a) * rad * 0.9 + 0.06;
    } else {
      [px, py] = c.spots(1, 730 + k, 1)[0];
    }
    const kind = h(740 + k) < (close ? 0.3 : 0.2) ? "casuarina" : "palm";
    up(kind, "", vary(750 + k, 6), px, py, 0.85 + h(760 + k) * 0.25);
  }
}

/** Expressway: the ribbon joined toward every neighbouring road hex, verge trees beside it. */
function planRoad(c) {
  const { w, i, near, close, h, vary, up, flat } = c;
  if (!c.mid) return;
  let mask = neighbourMask(w, i, (j) => !w.water[j] && landuseOf(w, j) === LU.ROAD);
  mask = roadArms(mask, vary(800, 3));
  flat("road", String(mask), vary(801, 4));
  if (!near) return;
  // Verge trees: beside the arms, alternating sides.
  let k = 0;
  for (let d = 0; d < 6 && k < (close ? 5 : 3); d++) {
    if (!(mask & (1 << d)) || h(810 + d) < 0.3) continue;
    const a = (d * Math.PI) / 3, side = k % 2 ? 1 : -1, t = 0.5 + h(820 + d) * 0.25;
    const px = Math.cos(a) * APO * t - Math.sin(a) * 0.3 * side, py = Math.sin(a) * APO * t + Math.cos(a) * 0.3 * side;
    up(h(830 + d) < 0.75 ? "rainTree" : "roundTree", "", vary(840 + d, 6), px, py, 0.8 + h(850 + d) * 0.2);
    k++;
  }
}

/** A road hex's arms: every road neighbour; a lone arm runs on straight through; none: straight through at random. */
function roadArms(mask, v) {
  const arms = [0, 1, 2, 3, 4, 5].filter((d) => mask & (1 << d));
  if (arms.length === 0) return (1 << v) | (1 << (v + 3));
  if (arms.length === 1) return mask | (1 << ((arms[0] + 3) % 6));
  return mask;
}

/** Waterbody: a concrete-lined canal joined to the wet neighbours (water, or another waterbody), or a pond. */
function planCanal(c) {
  const { w, i, near, h, vary, up, flat } = c;
  if (!c.mid) return;
  const mask = neighbourMask(w, i, (j) => w.water[j] > 0 || landuseOf(w, j) === LU.WATERBODY);
  flat("canal", String(mask), vary(900, 4));
  if (!near) return;
  // A few trees along the banks, in the corners between the arms.
  let k = 0;
  for (let d = 0; d < 6 && k < 3; d++) {
    if (mask & (1 << d) || mask & (1 << ((d + 1) % 6)) || h(910 + d) < 0.45) continue;
    const a = (d * Math.PI) / 3 + Math.PI / 6;
    up(h(920 + d) < 0.7 ? "rainTree" : "palm", "", vary(930 + d, 6), Math.cos(a) * 0.62, Math.sin(a) * 0.56 + 0.04, 0.8);
    k++;
  }
}

/** A plain fence along the edges where the enclosure ends (toward land of another use; not along the water). Each
 *  edge is its own upright stamp, depth-sorted at the edge's midpoint, so it passes behind the trees north of it and
 *  in front of those south of it. */
function planFence(c, lu) {
  const { w, i, up } = c;
  const mask = neighbourMask(w, i, (j) => !w.water[j] && landuseOf(w, j) !== lu);
  for (let d = 0; d < 6; d++) if (mask & (1 << d)) up("fence", String(d), 0, 0, 0, 1, Math.sin((d * Math.PI) / 3) * APO * 0.9);
}

/** The generic built-up fallback: paving, verges and a street, then a block of buildings sized by gpr. */
function planBuiltFallback(c) {
  const { w, i, lu, near, vary, up, flat } = c;
  if (!c.mid) return;
  flat("builtGround", "", vary(130, 6));
  const gpr = w.gpr ? w.gpr[i] : null;
  const low = lu === LU.LANDED || lu === LU.SHOPHOUSE || lu === LU.WORSHIP;
  const cls = Number.isFinite(gpr) && gpr > 0
    ? (gpr > 5.5 ? "high" : gpr > 1.6 ? "mid" : "low")
    : low ? "low" : lu === LU.COMMERCIAL || lu === LU.HOTEL || lu === LU.WHITE ? "high" : lu === LU.HDB || lu === LU.CONDO ? "mid" : "shed";
  up("builtBlocks", near ? cls : `${cls}|s`, vary(140, 6), 0, 0, 1, 0);
}

// --- sprite registry ----------------------------------------------------------------------------------------------

// Boxes are in R units around the stamp's anchor (base point for upright art, hex centre for ground art).
const HEX_BOX = { x0: -0.92, y0: -1.02, x1: 0.92, y1: 1.02 };
const SPRITES = {
  clump: { box: { x0: -0.6, y0: -0.96, x1: 0.78, y1: 0.2 }, paint: paintClump },
  rainTree: { box: { x0: -0.31, y0: -0.52, x1: 0.42, y1: 0.08 }, paint: paintRainTree },
  roundTree: { box: { x0: -0.2, y0: -0.44, x1: 0.3, y1: 0.07 }, paint: paintRoundTree },
  emergent: { box: { x0: -0.27, y0: -0.96, x1: 0.38, y1: 0.07 }, paint: paintEmergent },
  flowerTree: { box: { x0: -0.26, y0: -0.42, x1: 0.36, y1: 0.07 }, paint: paintFlowerTree },
  frangipani: { box: { x0: -0.18, y0: -0.3, x1: 0.26, y1: 0.06 }, paint: paintFrangipani },
  palm: { box: { x0: -0.33, y0: -0.68, x1: 0.4, y1: 0.06 }, paint: paintPalm },
  casuarina: { box: { x0: -0.16, y0: -0.6, x1: 0.24, y1: 0.06 }, paint: paintCasuarina },
  mclump: { box: { x0: -0.6, y0: -0.44, x1: 0.74, y1: 0.16 }, paint: paintMangroveClump },
  shrub: { box: { x0: -0.2, y0: -0.22, x1: 0.3, y1: 0.07 }, paint: paintShrub },
  tuft: { box: { x0: -0.18, y0: -0.27, x1: 0.2, y1: 0.06 }, paint: paintTuft },
  hill: { box: { x0: -0.76, y0: -0.5, x1: 0.94, y1: 0.2 }, paint: paintHill },
  fhill: { box: { x0: -0.9, y0: -0.78, x1: 1.0, y1: 0.24 }, paint: paintForestHill },
  fhillHigh: { box: { x0: -1.12, y0: -1.02, x1: 1.22, y1: 0.3 }, paint: paintForestHill },
  greenhouse: { box: { x0: -0.34, y0: -0.26, x1: 0.44, y1: 0.1 }, paint: paintGreenhouse },
  shed: { box: { x0: -0.22, y0: -0.24, x1: 0.32, y1: 0.08 }, paint: paintShed },
  shelter: { box: { x0: -0.17, y0: -0.25, x1: 0.24, y1: 0.07 }, paint: paintShelter },
  pile: { box: { x0: -0.3, y0: -0.18, x1: 0.42, y1: 0.08 }, paint: paintPile },
  builtBlocks: { box: { x0: -0.92, y0: -1.52, x1: 0.96, y1: 1.0 }, paint: paintBuiltBlocks },
  park: { box: HEX_BOX, paint: paintPark },
  meadow: { box: HEX_BOX, paint: paintMeadow },
  marsh: { box: HEX_BOX, paint: paintMarsh },
  mangrove: { box: HEX_BOX, paint: paintMangrove },
  graves: { box: HEX_BOX, paint: paintGraves },
  sandGround: { box: HEX_BOX, paint: paintSandGround },
  beach: { box: HEX_BOX, paint: paintBeach },
  road: { box: HEX_BOX, paint: paintRoad },
  canal: { box: HEX_BOX, paint: paintCanal },
  fence: { box: HEX_BOX, paint: paintFence },
  builtGround: { box: HEX_BOX, paint: paintBuiltGround },
  yard: { box: HEX_BOX, paint: paintYard },
};

function sprite(env, name, arg, v) {
  const key = `sg:${name}:${arg}:${v}`;
  let spr = env.memo.get(key);
  if (!spr) {
    const def = SPRITES[name];
    spr = getSprite(key, env.upx, def.box, (g, upx) => def.paint(g, upx, v, arg));
    env.memo.set(key, spr);
  }
  return spr;
}

// --- painting helpers (all in R units; px = one device pixel) -------------------------------------------------------

function softShadow(g, x, y, rx, ry, a) {
  g.save();
  g.translate(x, y);
  g.scale(1, ry / rx);
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx);
  gr.addColorStop(0, `rgba(8,20,8,${a})`);
  gr.addColorStop(0.55, `rgba(8,20,8,${a * 0.55})`);
  gr.addColorStop(1, "rgba(8,20,8,0)");
  g.fillStyle = gr;
  g.beginPath();
  g.arc(0, 0, rx, 0, TAU);
  g.fill();
  g.restore();
}

/** Clip to the pointy-top hex of radius f (R units) around the origin. */
function hexClip(g, f) {
  g.beginPath();
  for (let k = 0; k < 6; k++) {
    const a = ((60 * k - 30) * Math.PI) / 180;
    k ? g.lineTo(Math.cos(a) * f, Math.sin(a) * f) : g.moveTo(Math.cos(a) * f, Math.sin(a) * f);
  }
  g.closePath();
  g.clip();
}

/** Fade what has been painted so far toward the hex edge (so neighbouring patches blend instead of showing the grid). */
function featherEdge(g, r0 = 0.5, r1 = 0.98) {
  g.save();
  g.globalCompositeOperation = "destination-in";
  const fe = g.createRadialGradient(0, 0, r0, 0, 0, r1);
  fe.addColorStop(0, "rgba(0,0,0,1)");
  fe.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = fe;
  g.fillRect(-1.1, -1.1, 2.2, 2.2);
  g.restore();
}

function poly(g, pts) {
  g.beginPath();
  pts.forEach(([x, y], k) => (k ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
}

/** A smooth irregular closed blob (quadratic curves through edge midpoints). */
function blobPath(g, x, y, rx, ry, r, n = 9, wob = 0.3) {
  const pts = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU, f = 1 - wob / 2 + r() * wob;
    pts.push([x + Math.cos(a) * rx * f, y + Math.sin(a) * ry * f]);
  }
  g.beginPath();
  const mid = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const m0 = mid(pts[n - 1], pts[0]);
  g.moveTo(m0[0], m0[1]);
  for (let k = 0; k < n; k++) {
    const p = pts[k], m = mid(p, pts[(k + 1) % n]);
    g.quadraticCurveTo(p[0], p[1], m[0], m[1]);
  }
  g.closePath();
}

function pickWeighted(r, weights) {
  let t = r() * weights.reduce((p, q) => p + q, 0);
  for (let k = 0; k < weights.length; k++) if ((t -= weights[k]) <= 0) return k;
  return weights.length - 1;
}

/** The arms of a joined ground sprite: for each direction d in mask, the edge midpoint and the unit vector. */
function armsOf(mask) {
  const out = [];
  for (let d = 0; d < 6; d++) {
    if (!(mask & (1 << d))) continue;
    const a = (d * Math.PI) / 3, ux = Math.cos(a), uy = Math.sin(a);
    out.push({ d, ux, uy, mx: ux * APO, my: uy * APO });
  }
  return out;
}

// --- trees -------------------------------------------------------------------------------------------------------

// Tropical greens: a layered rainforest canopy (lush, blue-green, yellow-green, sunlit new leaves), lighter
// secondary growth, glossy dark mangrove, and flowering trees (pink trumpet, flame of the forest, yellow flame).
const TROP = [
  { deep: "#0e2b16", dark: "#1a4422", mid: "#2c6b32", light: "#53963d", hi: "#9bcb60" },
  { deep: "#0c291e", dark: "#173e2c", mid: "#266140", light: "#448853", hi: "#83bb78" },
  { deep: "#16300e", dark: "#284f19", mid: "#427b25", light: "#74ab3b", hi: "#bddd70" },
  { deep: "#102c1a", dark: "#1e492a", mid: "#326f39", light: "#5d9c4a", hi: "#a6d284" },
  { deep: "#27340f", dark: "#40581a", mid: "#678729", light: "#9dbb46", hi: "#d8e686" },
];
const TROP_W = [3, 2.2, 1.6, 2.2, 0.45];
const SEC = [
  { deep: "#1e3412", dark: "#32551c", mid: "#53892c", light: "#86b647", hi: "#c6e084" },
  { deep: "#19311a", dark: "#2b4f22", mid: "#497c34", light: "#78ac51", hi: "#b9d78a" },
  { deep: "#293a12", dark: "#455f1f", mid: "#6c902f", light: "#a0c053", hi: "#d9e892" },
];
const MANG = [
  { deep: "#14240e", dark: "#223d18", mid: "#3a6026", light: "#5e8638", hi: "#a0bd66" },
  { deep: "#122417", dark: "#1f3c23", mid: "#335c34", light: "#557f4a", hi: "#91b47f" },
];
const BLOOM = [
  { deep: "#5c2238", dark: "#9b3d63", mid: "#d06f98", light: "#ec9dbe", hi: "#fbd6e6" },
  { deep: "#5a1e0c", dark: "#992f12", mid: "#d45322", light: "#ee8238", hi: "#fbc485" },
  { deep: "#58480c", dark: "#977914", mid: "#d2ab22", light: "#ecca48", hi: "#faea9f" },
];

/**
 * A broad tropical crown centred at (cx, cy) with radius r: a central lobe and 5–7 around it, each lit from the
 * upper left, a dark outline and a shaded underside. sq < 1 flattens it into an umbrella (rain trees, emergents).
 */
function crownBall(g, cx, cy, r, pal, px, rr, sq = 1, outline = true) {
  const n = 5 + Math.floor(rr() * 3);
  const lobes = [[0, 0, 0.78]];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + rr() * 0.5;
    lobes.push([Math.cos(a) * 0.5, Math.sin(a) * 0.5 * sq, 0.48 + rr() * 0.18]);
  }
  const ey = 0.82 + 0.18 * sq; // lobes are a little flatter than round
  const rpx = r / px;
  const body = (grow) => {
    g.beginPath();
    for (const [dx, dy, f] of lobes) {
      const lx = cx + dx * r, ly = cy + dy * r, lr = f * r + grow;
      g.moveTo(lx + lr, ly);
      g.ellipse(lx, ly, lr, lr * ey, 0, 0, TAU);
    }
  };
  if (outline) {
    body(px * 1.1);
    g.fillStyle = css(C(pal.deep), 0.85);
    g.fill();
  }
  body(0);
  g.fillStyle = pal.dark;
  g.fill();
  const useGrad = rpx >= 8;
  for (const [dx, dy, f] of [...lobes].sort((p, q) => p[1] - q[1])) {
    const lx = cx + dx * r, ly = cy + dy * r, lr = f * r;
    const lit = dx + dy < -0.15;
    if (useGrad) {
      const gr = g.createRadialGradient(lx - lr * 0.4, ly - lr * 0.45, lr * 0.05, lx, ly, lr * 1.05);
      gr.addColorStop(0, lit ? pal.hi : pal.light);
      gr.addColorStop(0.5, lit ? pal.light : pal.mid);
      gr.addColorStop(1, pal.dark);
      g.fillStyle = gr;
    } else {
      g.fillStyle = lit ? pal.light : dx + dy > 0.25 ? pal.dark : pal.mid;
    }
    g.beginPath();
    g.ellipse(lx, ly, lr, lr * ey, 0, 0, TAU);
    g.fill();
  }
  if (rpx >= 9) {
    g.save();
    body(0);
    g.clip();
    g.fillStyle = "rgba(4,22,8,.3)";
    g.beginPath();
    g.ellipse(cx + r * 0.3, cy + r * 0.95 * ey, r * 1.15, r * 0.55, 0, 0, TAU);
    g.fill();
    g.restore();
    // Leaf highlights on the lit side.
    g.fillStyle = pal.hi;
    g.globalAlpha = 0.65;
    for (const [dx, dy, f] of [[-0.45, -0.3, 0.13], [-0.12, -0.62, 0.11], [-0.62, 0.05, 0.1], [0.15, -0.35, 0.08]]) {
      g.beginPath();
      g.arc(cx + dx * r, cy + dy * r * ey, f * r, 0, TAU);
      g.fill();
    }
    g.globalAlpha = 1;
  } else if (rpx >= 4.5) {
    g.fillStyle = pal.hi;
    g.globalAlpha = 0.55;
    g.beginPath();
    g.arc(cx - 0.36 * r, cy - 0.3 * r * ey, 0.22 * r, 0, TAU);
    g.fill();
    g.globalAlpha = 1;
  }
}

/** A trunk (and limbs) from (x0, y0) to (x1, y1): a dark outline, the bark, a lit stripe on the left. */
function trunk(g, x0, y0, x1, y1, wd, px, bark = "#6b5a46", lit = "#a8957a") {
  g.lineCap = "round";
  g.beginPath();
  g.moveTo(x0, y0);
  g.lineTo(x1, y1);
  g.strokeStyle = "#2c2218";
  g.lineWidth = wd + px * 1.4;
  g.stroke();
  g.strokeStyle = bark;
  g.lineWidth = wd;
  g.stroke();
  if (wd / px > 2.2) {
    g.beginPath();
    g.moveTo(x0 - wd * 0.22, y0);
    g.lineTo(x1 - wd * 0.18, y1);
    g.strokeStyle = lit;
    g.lineWidth = wd * 0.35;
    g.stroke();
  }
}

/** Rainforest clump: 6–9 broad crowns packed over a dark understorey, often with an emergent rising out of it.
 *  kind "rain" (primary forest) or "sec" (secondary growth: smaller, lighter crowns, no emergent). */
function paintClump(g, upx, v, kind) {
  const sec = kind === "sec";
  const r = rng(v * 7919 + (sec ? 131 : 7));
  const px = 1 / upx;
  const pals = sec ? SEC : TROP, wts = sec ? [3, 2, 1.2] : TROP_W;
  const n = (sec ? 6 : 7) + Math.floor(r() * 3);
  const crowns = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + r() * 0.7;
    const rad = k === 0 ? r() * 0.15 : 0.55 + r() * 0.45;
    const bx = Math.cos(a) * 0.36 * rad, by = Math.sin(a) * 0.12 * rad;
    const cr = sec ? 0.1 + r() * 0.05 : 0.12 + r() * 0.06;
    const lift = (sec ? 0.1 + r() * 0.07 : 0.16 + r() * 0.1) - by * 0.5; // the back row stands a little taller
    crowns.push({ bx, by, cr, cy: by - lift - cr * 0.55, pal: pals[pickWeighted(r, wts)] });
  }
  const em = !sec && v % 4 !== 3 ? { bx: (r() - 0.5) * 0.26, by: -0.1, cr: 0.15 + r() * 0.03, h: 0.5 + r() * 0.08, pal: TROP[pickWeighted(r, [2, 1, 3, 1, 0.8])] } : null;
  softShadow(g, 0.16, 0.04, 0.6, 0.16, 0.34);
  if (em) {
    // The emergent: a tall pale trunk and an umbrella crown above the canopy.
    const top = em.by - em.h;
    trunk(g, em.bx, em.by - 0.12, em.bx + 0.01, top + em.cr * 0.3, Math.max(0.026, px * 1.6), px, "#9c907c", "#d2c8b2");
    trunk(g, em.bx, top + em.cr * 0.4, em.bx - em.cr * 0.5, top + em.cr * 0.05, Math.max(0.012, px), px, "#9c907c", "#d2c8b2");
    trunk(g, em.bx, top + em.cr * 0.4, em.bx + em.cr * 0.55, top + em.cr * 0.1, Math.max(0.012, px), px, "#9c907c", "#d2c8b2");
    crownBall(g, em.bx, top, em.cr, em.pal, px, r, 0.7);
  }
  // Understorey: a dark mass joining the crowns down to the ground, so gaps read as shade, not lawn.
  const pal0 = pals[0];
  g.beginPath();
  g.ellipse(0.02, -0.08, 0.44, 0.13, 0, 0, TAU);
  g.fillStyle = pal0.deep;
  g.fill();
  const gr = g.createLinearGradient(-0.4, -0.2, 0.4, 0.05);
  gr.addColorStop(0, pal0.mid);
  gr.addColorStop(1, pal0.deep);
  g.beginPath();
  g.ellipse(0.02, -0.09, 0.42, 0.115, 0, 0, TAU);
  g.fillStyle = gr;
  g.fill();
  crowns.sort((p, q) => p.by - q.by);
  for (const cw of crowns) crownBall(g, cw.bx, cw.cy, cw.cr, cw.pal, px, r);
}

/** Rain tree (Samanea saman): a short trunk, spreading limbs and a wide umbrella crown. Parks, roadsides, estates. */
function paintRainTree(g, upx, v) {
  const r = rng(v * 271 + 5);
  const px = 1 / upx;
  const pal = TROP[[0, 3, 1, 2, 0, 3][v % 6]];
  const H = 0.27 + r() * 0.04, cr = 0.19 + r() * 0.03;
  softShadow(g, 0.1, 0, cr * 1.3, 0.06, 0.34);
  const top = -H + cr * 0.32;
  const tw = Math.max(0.024, px * 1.5);
  trunk(g, 0, 0, 0, -0.09, tw, px);
  trunk(g, 0, -0.08, -cr * 0.55, top + 0.02, tw * 0.7, px);
  trunk(g, 0, -0.08, cr * 0.05, top - 0.01, tw * 0.7, px);
  trunk(g, 0, -0.08, cr * 0.6, top + 0.03, tw * 0.7, px);
  crownBall(g, 0, -H + cr * 0.12, cr, pal, px, r, 0.5);
}

/** A round broadleaf tree (angsana, tembusu and kin). */
function paintRoundTree(g, upx, v) {
  const r = rng(v * 313 + 9);
  const px = 1 / upx;
  const pal = TROP[[3, 0, 2, 1, 3, 2][v % 6]];
  const cr = 0.11 + r() * 0.025, H = 0.3 + r() * 0.05;
  softShadow(g, 0.08, 0, cr * 1.3, 0.05, 0.32);
  trunk(g, 0, 0, 0, -H + cr, Math.max(0.022, px * 1.4), px);
  crownBall(g, 0, -H + cr * 0.15, cr, pal, px, r, 0.9);
}

/** An emergent dipterocarp: a tall pale straight trunk, a few limbs, a cauliflower crown. */
function paintEmergent(g, upx, v) {
  const r = rng(v * 389 + 13);
  const px = 1 / upx;
  const pal = TROP[[2, 0, 3, 4, 1, 2][v % 6]];
  const H = 0.62 + r() * 0.08, cr = 0.16 + r() * 0.03;
  softShadow(g, 0.12, 0, 0.18, 0.05, 0.3);
  const tw = Math.max(0.03, px * 1.8);
  trunk(g, 0, 0, 0.01, -H + cr * 0.4, tw, px, "#a39782", "#dcd2bd");
  trunk(g, 0.01, -H + cr * 0.5, -cr * 0.55, -H + cr * 0.05, tw * 0.5, px, "#a39782", "#dcd2bd");
  trunk(g, 0.01, -H + cr * 0.5, cr * 0.6, -H + cr * 0.12, tw * 0.5, px, "#a39782", "#dcd2bd");
  // buttress roots at the foot
  if (upx > 30) {
    g.fillStyle = "#8a7e6a";
    poly(g, [[-0.04, 0], [-0.008, -0.05], [0.012, -0.05], [0.05, 0.004]]);
    g.fill();
  }
  crownBall(g, 0, -H, cr, pal, px, r, 0.72);
}

/** A flowering tree: pink trumpet, flame of the forest or yellow flame, in bloom. */
function paintFlowerTree(g, upx, v) {
  const r = rng(v * 433 + 17);
  const px = 1 / upx;
  const pal = BLOOM[v % BLOOM.length];
  const H = 0.27 + r() * 0.04, cr = 0.15 + r() * 0.03;
  softShadow(g, 0.1, 0, cr * 1.3, 0.055, 0.32);
  const tw = Math.max(0.022, px * 1.4);
  trunk(g, 0, 0, 0, -0.1, tw, px);
  trunk(g, 0, -0.09, -cr * 0.45, -H + cr * 0.4, tw * 0.7, px);
  trunk(g, 0, -0.09, cr * 0.5, -H + cr * 0.45, tw * 0.7, px);
  // a little green under the blossom
  crownBall(g, cr * 0.15, -H + cr * 0.3, cr * 0.75, TROP[0], px, r, 0.7, false);
  crownBall(g, 0, -H + cr * 0.1, cr, pal, px, r, 0.62);
}

/** Frangipani (Plumeria), the cemetery tree: a squat candelabra of grey limbs with leaf tufts and white flowers. */
function paintFrangipani(g, upx, v) {
  const r = rng(v * 467 + 19);
  const px = 1 / upx;
  softShadow(g, 0.06, 0, 0.14, 0.04, 0.3);
  const tw = Math.max(0.02, px * 1.3);
  const tips = [];
  for (let k = 0; k < 4; k++) {
    const a = -Math.PI / 2 + (k - 1.5) * 0.5 + (r() - 0.5) * 0.2;
    const len = 0.11 + r() * 0.05;
    const bx = Math.cos(a) * 0.03, by = -0.07;
    const tx = bx + Math.cos(a) * len, ty = by + Math.sin(a) * len * 0.9;
    tips.push([tx, ty]);
    trunk(g, 0, -0.06, tx, ty, tw * 0.75, px, "#8a8378", "#c4beb2");
  }
  trunk(g, 0, 0, 0, -0.07, tw, px, "#8a8378", "#c4beb2");
  for (const [tx, ty] of tips) {
    crownBall(g, tx, ty - 0.02, 0.05, TROP[3], px, r, 0.8);
    const fr = Math.max(px * 1.1, 0.012);
    for (let k = 0; k < 3; k++) {
      const fx = tx + (r() - 0.5) * 0.06, fy = ty - 0.03 - r() * 0.03;
      g.fillStyle = "#fbf6e8";
      g.beginPath();
      g.arc(fx, fy, fr, 0, TAU);
      g.fill();
      if (upx > 48) {
        g.fillStyle = "#f2c94c";
        g.beginPath();
        g.arc(fx, fy, fr * 0.4, 0, TAU);
        g.fill();
      }
    }
  }
}

/** A coconut palm (or a short nipah palm, kind "nipah", at the mangrove's edge): a curved trunk and arching fronds,
 *  lit from the upper left. */
function paintPalm(g, upx, v, kind) {
  const r = rng(v * 509 + (kind === "nipah" ? 3 : 23));
  const px = 1 / upx;
  const nipah = kind === "nipah";
  const H = nipah ? 0.06 : 0.38 + r() * 0.08, lean = (r() - 0.35) * 0.16;
  const tx = lean * (H / 0.4), ty = -H;
  softShadow(g, 0.12 + tx * 0.5, 0, 0.17, 0.05, 0.28);
  if (!nipah) {
    // Trunk: a slender curve, dark edge, lit left side, rings up close.
    const cx = lean * 0.15, cy = -H * 0.55;
    const tw = Math.max(0.022, px * 1.4);
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(0, 0);
    g.quadraticCurveTo(cx, cy, tx, ty);
    g.strokeStyle = "#3a2e22";
    g.lineWidth = tw + px * 1.4;
    g.stroke();
    g.strokeStyle = "#8c7a60";
    g.lineWidth = tw;
    g.stroke();
    if (tw / px > 2.5) {
      g.beginPath();
      g.moveTo(-tw * 0.2, 0);
      g.quadraticCurveTo(cx - tw * 0.2, cy, tx - tw * 0.2, ty);
      g.strokeStyle = "#c2b294";
      g.lineWidth = tw * 0.32;
      g.stroke();
      g.strokeStyle = "rgba(50,38,26,.45)";
      g.lineWidth = px * 0.8;
      for (let t = 0.12; t < 0.95; t += 0.09) {
        const qx = (1 - t) * (1 - t) * 0 + 2 * (1 - t) * t * cx + t * t * tx, qy = 2 * (1 - t) * t * cy + t * t * ty;
        g.beginPath();
        g.moveTo(qx - tw * 0.5, qy);
        g.lineTo(qx + tw * 0.5, qy);
        g.stroke();
      }
    }
  }
  // Fronds: arching leaves fanning out from the crown, drooping at their tips; the back ones first.
  const n = nipah ? 7 : 8 + Math.floor(r() * 3);
  const L = nipah ? 0.2 : 0.17 + r() * 0.03;
  const fronds = [];
  for (let k = 0; k < n; k++) {
    const a = Math.PI + (k / (n - 1)) * Math.PI + (r() - 0.5) * 0.25; // upper half fan (π … 2π)
    const droop = nipah ? 0.02 : 0.05 + r() * 0.05;
    fronds.push({ a, droop, len: L * (0.8 + r() * 0.35) });
  }
  // a couple of hanging fronds at the sides
  if (!nipah) fronds.push({ a: Math.PI * 0.85, droop: 0.12, len: L * 0.8 }, { a: Math.PI * 0.15, droop: 0.12, len: L * 0.85 });
  fronds.sort((p, q) => Math.sin(p.a) - Math.sin(q.a)); // the upright (back) fronds first
  const lw = Math.max(px * 1.2, 0.014);
  for (const fr of fronds) {
    const ex = tx + Math.cos(fr.a) * fr.len, ey = ty + Math.sin(fr.a) * fr.len * 0.62 + fr.droop;
    const mx = tx + Math.cos(fr.a) * fr.len * 0.5, my = ty + Math.sin(fr.a) * fr.len * 0.62 * 0.5 - fr.len * 0.12;
    const lit = Math.cos(fr.a) < 0.15 && Math.sin(fr.a) < 0;
    const wd = fr.len * (nipah ? 0.2 : 0.16);
    // the leaf as a tapered blade along the curve
    const nx = -(ey - ty), ny = ex - tx, nl = Math.hypot(nx, ny) || 1;
    const ox = (nx / nl) * wd, oy = (ny / nl) * wd;
    g.beginPath();
    g.moveTo(tx, ty);
    g.quadraticCurveTo(mx + ox, my + oy, ex, ey);
    g.quadraticCurveTo(mx - ox * 0.6, my - oy * 0.6, tx, ty);
    g.closePath();
    g.fillStyle = lit ? "#5f9a3c" : "#3a6a2c";
    g.fill();
    g.strokeStyle = "rgba(16,36,10,.7)";
    g.lineWidth = px * 0.9;
    g.stroke();
    g.beginPath();
    g.moveTo(tx, ty);
    g.quadraticCurveTo(mx, my, ex, ey);
    g.strokeStyle = lit ? "#a6cf6a" : "#5c8c3c";
    g.lineWidth = lw * 0.7;
    g.stroke();
    if (upx > 46) {
      // leaflet ticks along the frond
      g.strokeStyle = lit ? "rgba(170,214,110,.7)" : "rgba(40,80,26,.7)";
      g.lineWidth = px * 0.8;
      for (let t = 0.25; t < 0.95; t += 0.12) {
        const qx = (1 - t) * (1 - t) * tx + 2 * (1 - t) * t * mx + t * t * ex, qy = (1 - t) * (1 - t) * ty + 2 * (1 - t) * t * my + t * t * ey;
        g.beginPath();
        g.moveTo(qx, qy);
        g.lineTo(qx + ox * 0.9, qy + oy * 0.9 + 0.01);
        g.stroke();
      }
    }
  }
  if (!nipah) {
    // coconuts under the crown
    g.fillStyle = "#5b4422";
    for (const [dx, dy] of [[-0.016, 0.018], [0.012, 0.02], [0, 0.03]]) {
      g.beginPath();
      g.arc(tx + dx, ty + dy, Math.max(px * 1.2, 0.013), 0, TAU);
      g.fill();
    }
  }
}

/** A casuarina: a tall wispy tree of drooping grey-green needles, the beach tree. */
function paintCasuarina(g, upx, v) {
  const r = rng(v * 557 + 29);
  const px = 1 / upx;
  const H = 0.46 + r() * 0.08, W = 0.09 + r() * 0.02;
  softShadow(g, 0.1, 0, 0.14, 0.04, 0.28);
  trunk(g, 0, 0, 0.01, -H * 0.5, Math.max(0.018, px * 1.2), px, "#6e5e4c", "#a6967e");
  // tiers of drooping wisps
  const tiers = 5;
  for (let t = 0; t < tiers; t++) {
    const yc = -H * (0.35 + (t / tiers) * 0.62), wd = W * (1 - t / (tiers + 1)) * (0.85 + r() * 0.3);
    const gr = g.createLinearGradient(-wd, 0, wd, 0);
    gr.addColorStop(0, "#8aa47e");
    gr.addColorStop(0.5, "#5c7a58");
    gr.addColorStop(1, "#34503a");
    g.beginPath();
    g.moveTo(-wd, yc + 0.03);
    g.quadraticCurveTo(-wd * 0.5, yc - 0.05, 0.005, yc - 0.065);
    g.quadraticCurveTo(wd * 0.5, yc - 0.05, wd, yc + 0.03);
    g.quadraticCurveTo(0, yc + 0.012, -wd, yc + 0.03);
    g.closePath();
    g.fillStyle = gr;
    g.fill();
    g.strokeStyle = "rgba(24,40,24,.55)";
    g.lineWidth = px * 0.9;
    g.stroke();
  }
}

/** Mangrove crowns: a low, dense, glossy clump of dark crowns over a dark understorey, standing on arching prop
 *  roots at its front (seen from the near zoom on). */
function paintMangroveClump(g, upx, v) {
  const r = rng(v * 601 + 31);
  const px = 1 / upx;
  const n = 7 + Math.floor(r() * 3);
  const crowns = [];
  for (let k = 0; k < n; k++) {
    const a = (k / n) * TAU + r() * 0.6, rad = k === 0 ? r() * 0.15 : 0.55 + r() * 0.45;
    const bx = Math.cos(a) * 0.34 * rad, by = Math.sin(a) * 0.17 * rad;
    const cr = 0.08 + r() * 0.045;
    crowns.push({ bx, by, cr, cy: by - 0.06 - r() * 0.06 - cr * 0.4, pal: MANG[Math.floor(r() * MANG.length)] });
  }
  softShadow(g, 0.12, 0.04, 0.58, 0.14, 0.36);
  if (upx > 24) {
    // prop roots: arches from the low trunks down into the mud, along the front of the clump
    g.strokeStyle = "#4a3826";
    g.lineWidth = Math.max(px * 1.1, 0.008);
    for (let k = 0; k < 14; k++) {
      const sx = -0.38 + (k / 13) * 0.76 + (r() - 0.5) * 0.03, sy = 0.02 + Math.abs(sx) * -0.05;
      const ex = sx + (r() - 0.5) * 0.09, ey = 0.075 - Math.abs(sx) * 0.08;
      g.beginPath();
      g.moveTo(sx, sy - 0.03);
      g.quadraticCurveTo((sx + ex) / 2, sy - 0.07, ex, ey);
      g.stroke();
    }
  }
  const pal0 = MANG[0];
  const gr = g.createLinearGradient(-0.4, -0.16, 0.42, 0.05);
  gr.addColorStop(0, pal0.mid);
  gr.addColorStop(1, pal0.deep);
  g.beginPath();
  g.ellipse(0.02, -0.04, 0.42, 0.17, 0, 0, TAU);
  g.fillStyle = pal0.deep;
  g.fill();
  g.beginPath();
  g.ellipse(0.02, -0.05, 0.4, 0.155, 0, 0, TAU);
  g.fillStyle = gr;
  g.fill();
  crowns.sort((p, q) => p.by - q.by);
  for (const cw of crowns) crownBall(g, cw.bx, cw.cy, cw.cr, cw.pal, px, r, 0.62);
}

/** Secondary scrub: a group of low lobed bushes. */
function paintShrub(g, upx, v) {
  const r = rng(v * 151 + 9);
  const px = 1 / upx;
  const blobs = [];
  const n = 3 + Math.floor(r() * 3);
  for (let k = 0; k < n; k++) blobs.push([(r() - 0.5) * 0.22, -(r() * 0.05), 0.04 + r() * 0.028]);
  blobs.sort((p, q) => p[1] - q[1]);
  softShadow(g, 0.05, 0.005, 0.18, 0.045, 0.3);
  for (const [bx, by, br] of blobs) {
    if (br * upx < 2.2) {
      g.fillStyle = "#3f6a28";
      g.beginPath();
      g.arc(bx, by - br * 0.8, br, 0, TAU);
      g.fill();
      continue;
    }
    crownBall(g, bx, by - br * 0.8, br, SEC[Math.floor(r() * SEC.length)], px, r, 0.8, true);
  }
}

/** A tuft of grass; "lalang" carries the silvery plumes of Imperata; "fern" is a forest-floor fern. */
function paintTuft(g, upx, v, kind) {
  const r = rng(v * 97 + kind.length * 13 + 3);
  const px = 1 / upx;
  softShadow(g, 0.05, 0.005, 0.13, 0.035, 0.26);
  const fern = kind === "fern";
  const n = fern ? 9 : 11;
  const tips = [];
  for (let k = 0; k < n; k++) {
    const bx = (r() - 0.5) * (fern ? 0.05 : 0.13), lean = (fern ? (k / (n - 1) - 0.5) * 0.36 : bx * 0.9 + (r() - 0.5) * 0.1), hh = fern ? 0.08 + r() * 0.06 : 0.11 + r() * 0.1;
    const wd = Math.max(fern ? 0.016 : 0.011, px * 1.3);
    g.beginPath();
    g.moveTo(bx - wd, 0);
    g.quadraticCurveTo(bx + lean * 0.25, -hh * (fern ? 1.2 : 0.6), bx + lean, -hh);
    g.quadraticCurveTo(bx + lean * 0.25 + wd * 0.6, -hh * 0.55, bx + wd, 0);
    g.closePath();
    g.fillStyle = fern ? (k % 3 ? "#2f6a2c" : "#4d8a3a") : k < n * 0.4 ? "#3d6a22" : k < n * 0.75 ? "#6c9c36" : "#a6cc62";
    g.fill();
    tips.push([bx + lean, -hh]);
  }
  if (kind === "lalang") {
    for (let k = 0; k < 4; k++) {
      const [tx, ty] = tips[n - 1 - k];
      g.strokeStyle = "rgba(250,248,240,.95)";
      g.lineWidth = Math.max(0.012, px * 1.6);
      g.beginPath();
      g.moveTo(tx, ty + 0.012);
      g.lineTo(tx + 0.004, ty - 0.03);
      g.stroke();
    }
  }
}

// --- hills -------------------------------------------------------------------------------------------------------

/** Hill colours from the cell's colour: pulled toward lush green (or warm sand on bare ground) and darkened, so a
 *  hill never reads as pale; highlights stay well below white. */
function hillPalette(c) {
  const sand = c[0] > 185 && c[1] > 170 && c[2] > 120;
  const base = shade(mix(c, sand ? [206, 184, 132] : [88, 136, 60], 0.34), -0.08);
  return {
    hi: mix(shade(base, 0.24), WARM, 0.2), light: mix(shade(base, 0.12), WARM, 0.1), base,
    dark: mix(shade(base, -0.3), COOL, 0.14), deep: mix(shade(base, -0.5), COOL, 0.2), dry: sand,
  };
}

/** One grassy hill (base centre at 0, 0): a main mound, sometimes a shoulder behind and a knoll in front. */
function paintHill(g, upx, v, toneKey) {
  const T = hillPalette(toneKey.split(".").map(Number));
  const r = rng(v * 613 + toneKey.length * 37 + 11);
  const px = 1 / upx;
  const mounds = [];
  if (v % 3 === 0) mounds.push({ x: 0.3 + r() * 0.1, w: 0.3 + r() * 0.06, h: 0.14 + r() * 0.05, y: -0.04 });
  mounds.push({ x: (r() - 0.5) * 0.08, w: 0.46 + r() * 0.1, h: 0.22 + r() * 0.07, y: 0 });
  if (v % 4 === 1) mounds.push({ x: -0.36 - r() * 0.05, w: 0.24, h: 0.1 + r() * 0.04, y: 0.05 });
  for (const m of mounds) softShadow(g, m.x + m.w * 0.35, m.y + 0.02, m.w * 0.95, 0.11, 0.34);
  for (const m of mounds) paintMound(g, m, T, r, px, upx);
}

function paintMound(g, { x, y, w, h }, T, r, px, upx) {
  const top = x - w * 0.12 + (r() - 0.5) * 0.08;
  const path = new Path2D();
  path.moveTo(x - w, y);
  path.bezierCurveTo(x - w * 0.62, y - h * 0.78, top - w * 0.28, y - h * 1.02, top, y - h);
  path.bezierCurveTo(top + w * 0.36, y - h * 0.98, x + w * 0.72, y - h * 0.45, x + w, y);
  path.quadraticCurveTo(x, y + h * 0.12, x - w, y);
  path.closePath();
  g.strokeStyle = css(T.deep, 0.6);
  g.lineWidth = px * 2;
  g.stroke(path);
  let gr = g.createLinearGradient(x - w, y - h, x + w * 0.6, y);
  gr.addColorStop(0, css(T.light));
  gr.addColorStop(0.45, css(T.base));
  gr.addColorStop(1, css(T.dark));
  g.fillStyle = gr;
  g.fill(path);
  g.save();
  g.clip(path);
  gr = g.createLinearGradient(top + w * 0.05, 0, x + w * 0.85, 0);
  gr.addColorStop(0, css(T.dark, 0));
  gr.addColorStop(0.35, css(T.dark, 0.5));
  gr.addColorStop(1, css(T.deep, 0.7));
  g.fillStyle = gr;
  g.fillRect(x - w, y - h * 1.2, w * 2.2, h * 1.4);
  gr = g.createRadialGradient(top - w * 0.25, y - h * 0.85, 0, top - w * 0.2, y - h * 0.7, w * 0.55);
  gr.addColorStop(0, css(T.hi, 0.7));
  gr.addColorStop(1, css(T.hi, 0));
  g.fillStyle = gr;
  g.fillRect(x - w, y - h * 1.2, w * 2.2, h * 1.4);
  gr = g.createLinearGradient(0, y - h * 0.35, 0, y);
  gr.addColorStop(0, css(T.deep, 0));
  gr.addColorStop(1, css(T.deep, 0.32));
  g.fillStyle = gr;
  g.fillRect(x - w, y - h * 0.35, w * 2.2, h * 0.5);
  if (upx * w > 20) {
    const prof = (t) => Math.sin(Math.PI * (0.12 + t * 0.76));
    g.lineWidth = Math.max(px, 0.01);
    for (let k = 0; k < 16; k++) {
      const t = r(), gx = x - w * 0.8 + t * w * 1.6, gy = y - h * (0.1 + r() * 0.75) * prof(t);
      g.strokeStyle = k % 2 ? css(T.hi, 0.5) : css(T.deep, 0.35);
      g.beginPath();
      g.moveTo(gx, gy);
      g.lineTo(gx - 0.008, gy - (T.dry ? 0.012 : 0.035));
      g.stroke();
    }
  }
  g.restore();
  g.beginPath();
  g.moveTo(x - w * 0.82, y - h * 0.3);
  g.bezierCurveTo(x - w * 0.6, y - h * 0.78, top - w * 0.28, y - h * 1.0, top + w * 0.1, y - h * 0.99);
  g.strokeStyle = css(T.hi, 0.8);
  g.lineWidth = Math.max(px * 1.4, 0.014);
  g.stroke();
}

// Shaded canopy: the slopes of a forested hill that face away from the light.
const SHADED = [
  { deep: "#071a0e", dark: "#0f2d19", mid: "#1b4727", light: "#2c6536", hi: "#4a854a" },
  { deep: "#081d15", dark: "#112d22", mid: "#1d4835", light: "#2d6346", hi: "#4a8266" },
];

/**
 * A forested hill (base centre at 0, 0): a rounded dome under closed canopy, built of crowns in staggered rows that
 * follow its surface, back (crest) to front (foot). Crowns on the lit upper-left slope are brighter, those on the far
 * slope are in shade, so the dome reads as a hill of trees rather than a mound with trees on it. arg: "l" = hills
 * (relief 1), "h" = high hills (relief 2, taller); a trailing "s" = secondary growth (lighter, smaller crowns).
 */
function paintForestHill(g, upx, v, arg) {
  const high = arg[0] === "h", sec = arg.includes("s");
  const r = rng(v * 683 + (high ? 97 : 11) + (sec ? 5 : 0));
  const px = 1 / upx;
  const W = high ? 0.92 + r() * 0.08 : 0.5 + r() * 0.1;
  const H = high ? 0.74 + r() * 0.08 : 0.28 + r() * 0.07;
  const top = -W * (0.06 + r() * 0.14); // the summit leans a little to the lit side
  const pals = sec ? SEC : TROP;
  const prof = (xx) => {
    const t = xx < top ? (xx - top) / (W + top) : (xx - top) / (W - top);
    return H * Math.pow(Math.max(0, 1 - t * t), 0.7);
  };
  const N = 32;
  const body = new Path2D();
  for (let k = 0; k <= N; k++) {
    const xx = -W + (2 * W * k) / N;
    k ? body.lineTo(xx, -prof(xx)) : body.moveTo(xx, -prof(xx));
  }
  body.quadraticCurveTo(0, 0.08, -W, 0);
  body.closePath();
  softShadow(g, W * 0.32, 0.05, W * 1.08, 0.15, 0.42);
  g.strokeStyle = css(C(pals[0].deep), 0.85);
  g.lineWidth = px * 2.2;
  g.stroke(body);
  let gr = g.createLinearGradient(top - W * 0.5, -H, top + W * 0.7, 0.05);
  gr.addColorStop(0, pals[0].light);
  gr.addColorStop(0.5, pals[0].mid);
  gr.addColorStop(1, pals[0].deep);
  g.fillStyle = gr;
  g.fill(body);
  // Crowns in staggered rows along the surface.
  const nr = high ? 5 : 3, step = (sec ? 0.08 : 0.092) * (high ? 1.05 : 1);
  const crowns = [];
  for (let row = 0; row <= nr; row++) {
    const s = row / nr;
    for (let xx = -W + step * (0.4 + (row % 2) * 0.5); xx < W - step * 0.3; xx += step * (0.85 + r() * 0.3)) {
      const ph = prof(xx);
      if (ph < 0.03 && row < nr) continue;
      const cr = (sec ? 0.055 + r() * 0.03 : 0.065 + r() * 0.035) * (high ? 1.06 : 1) * (1 - s * 0.15);
      crowns.push({ x: xx + (r() - 0.5) * step * 0.35, y: -ph * (1 - s) + s * 0.03 + (r() - 0.5) * 0.02, cr, s, t: r() });
    }
  }
  crowns.sort((a, b) => a.y - b.y);
  for (const cw of crowns) {
    const rp = cw.cr * upx;
    if (rp < 0.9) continue;
    // light: from the upper left, falling off down the slope and past the summit
    const lit = 0.62 - ((cw.x - top) / W) * 0.42 - cw.s * 0.22 + (cw.t - 0.5) * 0.12;
    const pal = lit < 0.36 ? SHADED[Math.floor(cw.t * 2) % 2] : lit > 0.62 && !sec ? TROP[[2, 0, 4][Math.floor(cw.t * 3) % 3]] : pals[Math.floor(cw.t * (sec ? 3 : 4)) % (sec ? 3 : 4)];
    const cy = cw.y - cw.cr * 0.5;
    if (rp < 2.6) {
      // too small for a lobed crown: a dab, lit on the upper left
      g.fillStyle = pal.dark;
      g.beginPath();
      g.arc(cw.x + cw.cr * 0.2, cy + cw.cr * 0.2, cw.cr, 0, TAU);
      g.fill();
      g.fillStyle = pal.mid;
      g.beginPath();
      g.arc(cw.x, cy, cw.cr * 0.85, 0, TAU);
      g.fill();
      if (rp > 1.4) {
        g.fillStyle = pal.light;
        g.beginPath();
        g.arc(cw.x - cw.cr * 0.3, cy - cw.cr * 0.35, cw.cr * 0.45, 0, TAU);
        g.fill();
      }
      continue;
    }
    crownBall(g, cw.x, cy, cw.cr, pal, px, r, 0.85, rp > 3.5);
  }
  // Shade the far slope and the foot, inside the silhouette, and light the near slope's crown: on the high hills
  // strongly, so a hill under closed forest still reads as a hill.
  const k = high ? 1.6 : 1;
  g.save();
  g.clip(body);
  gr = g.createLinearGradient(top, 0, W, 0);
  gr.addColorStop(0, "rgba(4,20,12,0)");
  gr.addColorStop(0.45, `rgba(4,20,12,${0.16 * k})`);
  gr.addColorStop(1, `rgba(4,20,12,${0.34 * k})`);
  g.fillStyle = gr;
  g.fillRect(top, -H * 1.4, W * 2, H * 1.6);
  gr = g.createLinearGradient(0, -H * 0.25, 0, 0.04);
  gr.addColorStop(0, "rgba(4,18,8,0)");
  gr.addColorStop(1, `rgba(4,18,8,${0.32 * k})`);
  g.fillStyle = gr;
  g.fillRect(-W, -H * 0.25, W * 2, H * 0.4);
  if (high) {
    gr = g.createRadialGradient(top - W * 0.3, -H * 0.72, 0, top - W * 0.25, -H * 0.6, W * 0.75);
    gr.addColorStop(0, "rgba(236,246,170,.34)");
    gr.addColorStop(1, "rgba(236,246,170,0)");
    g.fillStyle = gr;
    g.fillRect(-W, -H * 1.3, W * 2, H * 1.3);
  }
  g.restore();
  if (high) {
    // the skyline: lit where it faces the light, a dark edge on the far side
    const edge = (x0, x1, style, wd) => {
      g.beginPath();
      for (let k2 = 0; k2 <= 24; k2++) {
        const xx = x0 + ((x1 - x0) * k2) / 24;
        k2 ? g.lineTo(xx, -prof(xx) - px * 0.5) : g.moveTo(xx, -prof(xx) - px * 0.5);
      }
      g.strokeStyle = style;
      g.lineWidth = wd;
      g.stroke();
    };
    edge(-W * 0.85, top + W * 0.1, "rgba(226,240,168,.55)", Math.max(px * 1.6, 0.012));
    edge(top + W * 0.25, W * 0.92, "rgba(4,16,10,.5)", Math.max(px * 1.8, 0.014));
  }
}

// --- small buildings of the open land ------------------------------------------------------------------------------

/** A box in cabinet oblique (front face toward the viewer, the right side going back up-right), lit from the upper
 *  left: front half-lit, side in shade, top brightest. (x, y) = front-left foot. */
function box(g, x, y, wd, dp, ht, wall, top, px) {
  const dx = dp * 0.55, dy = -dp * 0.5;
  const outline = (pts) => {
    poly(g, pts);
    g.strokeStyle = "rgba(24,20,14,.7)";
    g.lineWidth = px * 1.1;
    g.stroke();
  };
  outline([[x + wd, y], [x + wd + dx, y + dy], [x + wd + dx, y + dy - ht], [x + wd, y - ht]]);
  g.fillStyle = css(shade(wall, -0.34));
  g.fill();
  outline([[x, y], [x + wd, y], [x + wd, y - ht], [x, y - ht]]);
  g.fillStyle = css(wall);
  g.fill();
  outline([[x, y - ht], [x + wd, y - ht], [x + wd + dx, y + dy - ht], [x + dx, y + dy - ht]]);
  g.fillStyle = css(top);
  g.fill();
}

/** A greenhouse: a long low house with a vaulted translucent roof, ribbed, its end wall toward the viewer. */
function paintGreenhouse(g, upx, v) {
  const px = 1 / upx;
  const L = 0.42 + (v % 2) * 0.1, D = 0.14, H = 0.07;
  softShadow(g, 0.12, 0.01, 0.34, 0.07, 0.3);
  const x = -0.24, y = 0.02;
  const dx = D * 0.55, dy = -D * 0.5;
  // Two vaulted bays side by side, back one first.
  for (const off of [1, 0]) {
    const ox = x + off * dx * 0.5, oy = y + off * dy * 0.5;
    // the long side (shade) and the roof vault
    poly(g, [[ox + L, oy], [ox + L + dx * 0.5, oy + dy * 0.5], [ox + L + dx * 0.5, oy + dy * 0.5 - H], [ox + L, oy - H]]);
    g.fillStyle = "#9fb1b0";
    g.fill();
    const roof = new Path2D();
    roof.moveTo(ox, oy - H);
    roof.lineTo(ox + L, oy - H);
    roof.quadraticCurveTo(ox + L + dx * 0.25, oy + dy * 0.25 - H * 1.9, ox + L + dx * 0.5, oy + dy * 0.5 - H);
    roof.lineTo(ox + dx * 0.5, oy + dy * 0.5 - H);
    roof.quadraticCurveTo(ox + dx * 0.25, oy + dy * 0.25 - H * 1.9, ox, oy - H);
    roof.closePath();
    const gr = g.createLinearGradient(0, oy - H * 1.8, 0, oy - H);
    gr.addColorStop(0, "#f6f9f6");
    gr.addColorStop(1, "#c9d7d6");
    g.fillStyle = gr;
    g.fill(roof);
    g.strokeStyle = "rgba(60,72,74,.6)";
    g.lineWidth = px;
    g.stroke(roof);
    if (upx > 30) {
      g.strokeStyle = "rgba(120,140,142,.5)";
      g.lineWidth = px * 0.8;
      for (let t = 0.08; t < 1; t += 0.08) {
        g.beginPath();
        g.moveTo(ox + L * t, oy - H);
        g.quadraticCurveTo(ox + L * t + dx * 0.25, oy + dy * 0.25 - H * 1.9, ox + L * t + dx * 0.5, oy + dy * 0.5 - H);
        g.stroke();
      }
    }
    // the front wall (lit) and its arched end
    poly(g, [[ox, oy], [ox + L, oy], [ox + L, oy - H], [ox, oy - H]]);
    g.fillStyle = "#e2eae8";
    g.fill();
    g.strokeStyle = "rgba(60,72,74,.55)";
    g.lineWidth = px;
    g.stroke();
  }
}

/** A farm shed: a plain box with a corrugated zinc roof (grey or rusty). */
function paintShed(g, upx, v) {
  const px = 1 / upx;
  softShadow(g, 0.1, 0.01, 0.22, 0.06, 0.3);
  const roofCol = [[150, 156, 160], [168, 104, 72], [120, 132, 140], [176, 168, 150]][v % 4];
  box(g, -0.14, 0.02, 0.24, 0.16, 0.07, [222, 214, 196], roofCol, px);
  if (upx > 36) {
    g.strokeStyle = "rgba(40,40,40,.35)";
    g.lineWidth = px * 0.8;
    for (let t = 0.1; t < 1; t += 0.12) {
      g.beginPath();
      g.moveTo(-0.14 + 0.24 * t, -0.05);
      g.lineTo(-0.14 + 0.24 * t + 0.088, -0.05 - 0.08);
      g.stroke();
    }
    g.fillStyle = "rgba(60,48,36,.7)";
    g.fillRect(-0.06, -0.045, 0.04, 0.045);
  }
  paintSmallTree(g, 0.2, 0.03, 0.17, TROP[v % 4], px, rng(v * 7 + 1));
}

function paintSmallTree(g, x, y, hgt, pal, px, rr) {
  softShadow(g, x + hgt * 0.3, y, hgt * 0.5, hgt * 0.14, 0.3);
  trunk(g, x, y, x, y - hgt * 0.45, Math.max(0.016, px * 1.2), px);
  crownBall(g, x, y - hgt * 0.7, hgt * 0.32, pal, px, rr, 0.9);
}

/** A park shelter: an open pavilion on four posts under a red-tiled hipped roof. */
function paintShelter(g, upx, v) {
  const px = 1 / upx;
  softShadow(g, 0.06, 0.01, 0.15, 0.045, 0.32);
  const roof = [[176, 70, 50], [64, 112, 84], [176, 70, 50], [150, 92, 60]][v % 4];
  g.strokeStyle = "#5a4a3a";
  g.lineWidth = Math.max(px * 1.2, 0.01);
  for (const [x0, y0] of [[-0.08, 0.01], [0.08, 0.01], [-0.04, -0.03], [0.12, -0.03]]) {
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x0, y0 - 0.07);
    g.stroke();
  }
  poly(g, [[-0.13, -0.065], [0.17, -0.065], [0.11, -0.14], [-0.05, -0.14]]);
  g.fillStyle = css(roof);
  g.fill();
  g.strokeStyle = "rgba(40,20,10,.7)";
  g.lineWidth = px;
  g.stroke();
  poly(g, [[0.11, -0.14], [0.17, -0.065], [0.2, -0.09], [0.14, -0.155]]);
  g.fillStyle = css(shade(roof, -0.35));
  g.fill();
  g.beginPath();
  g.moveTo(-0.05, -0.14);
  g.lineTo(0.11, -0.14);
  g.strokeStyle = css(shade(roof, 0.35));
  g.lineWidth = Math.max(px, 0.008);
  g.stroke();
}

/** A heap of reclamation sand, lit on the left. */
function paintPile(g, upx, v) {
  const r = rng(v * 223 + 7);
  const px = 1 / upx;
  const w = 0.2 + r() * 0.08, h = 0.08 + r() * 0.04, cx = (r() - 0.5) * 0.06;
  softShadow(g, 0.08, 0.02, w * 1.1, 0.045, 0.22);
  const body = new Path2D();
  body.moveTo(-w, 0.01);
  body.quadraticCurveTo(cx - w * 0.35, -h * 1.15, cx, -h);
  body.quadraticCurveTo(cx + w * 0.4, -h * 1.0, w, 0.015);
  body.quadraticCurveTo(0, 0.04, -w, 0.01);
  let gr = g.createLinearGradient(-w, -h, w, 0.03);
  gr.addColorStop(0, "#f6ead0");
  gr.addColorStop(0.5, "#e2cfa2");
  gr.addColorStop(1, "#b89c6c");
  g.fillStyle = gr;
  g.fill(body);
  g.strokeStyle = "rgba(110,86,50,.5)";
  g.lineWidth = px;
  g.stroke(body);
  g.beginPath();
  g.moveTo(-w * 0.7, -h * 0.4);
  g.quadraticCurveTo(cx - w * 0.3, -h * 1.05, cx, -h);
  g.strokeStyle = "rgba(255,252,236,.85)";
  g.lineWidth = Math.max(px * 1.1, 0.008);
  g.stroke();
  if (upx > 40) {
    g.strokeStyle = "rgba(150,120,80,.4)";
    g.lineWidth = px;
    for (let k = 1; k <= 2; k++) {
      g.beginPath();
      g.moveTo(cx + 0.02 * k, -h + 0.01);
      g.lineTo(cx + w * 0.4 + 0.03 * k, -0.005);
      g.stroke();
    }
  }
}

// --- ground sprites (whole hex) -------------------------------------------------------------------------------------

/** Park: lawns (feathered so parks blend), park-connector paths to the park neighbours (they meet at the shared
 *  edge midpoints, square to the edge), a pond, flower beds and a playground up close. arg = neighbour mask. */
function paintPark(g, upx, v, arg) {
  const mask = +arg || 0;
  const r = rng(v * 811 + mask * 31 + 23);
  const px = 1 / upx;
  g.save();
  hexClip(g, 1.0);
  for (let k = 0; k < 7; k++) {
    blobPath(g, (r() - 0.5) * 1.4, (r() - 0.5) * 1.5, 0.2 + r() * 0.18, 0.12 + r() * 0.09, r);
    g.fillStyle = k % 2 ? "rgba(196,226,130,.22)" : "rgba(40,96,30,.16)";
    g.fill();
  }
  if (upx > 26) {
    // mown stripes on the biggest lawn
    g.save();
    blobPath(g, (r() - 0.5) * 0.5, (r() - 0.5) * 0.5, 0.55, 0.4, r, 9, 0.25);
    g.clip();
    g.strokeStyle = "rgba(230,250,190,.1)";
    g.lineWidth = 0.06;
    for (let t = -1.2; t < 1.2; t += 0.12) {
      g.beginPath();
      g.moveTo(t, -1);
      g.lineTo(t + 0.5, 1);
      g.stroke();
    }
    g.restore();
  }
  g.restore();
  featherEdge(g, 0.55, 1.0);
  const arms = armsOf(mask);
  const J = [(r() - 0.5) * 0.22, (r() - 0.5) * 0.18];
  // Pond: in the widest gap between the arms.
  if (v % 4 === 0 && arms.length < 4) {
    const free = [0, 1, 2, 3, 4, 5].filter((d) => !(mask & (1 << d)) && !(mask & (1 << ((d + 1) % 6))));
    const d = free.length ? free[Math.floor(r() * free.length)] : 0;
    const a = (d * Math.PI) / 3 + Math.PI / 6;
    const ox = Math.cos(a) * 0.42, oy = Math.sin(a) * 0.4;
    const seed = Math.floor(r() * 1e6);
    blobPath(g, ox, oy, 0.2, 0.13, rng(seed), 10, 0.3);
    g.strokeStyle = "rgba(214,206,170,.9)";
    g.lineWidth = Math.max(px * 2.2, 0.03);
    g.stroke();
    const gr = g.createLinearGradient(0, oy - 0.13, 0, oy + 0.13);
    gr.addColorStop(0, "#2d7c84");
    gr.addColorStop(1, "#4b9ea2");
    g.fillStyle = gr;
    g.fill();
    g.strokeStyle = "rgba(235,250,250,.7)";
    g.lineWidth = Math.max(px, 0.008);
    g.beginPath();
    g.moveTo(ox - 0.1, oy - 0.03);
    g.lineTo(ox - 0.02, oy - 0.03);
    g.stroke();
    if (upx > 44) {
      g.fillStyle = "#5f9a44";
      for (let k = 0; k < 5; k++) {
        g.beginPath();
        g.arc(ox + (r() - 0.5) * 0.24, oy + (r() - 0.2) * 0.12, 0.012, 0.3, TAU);
        g.fill();
      }
    }
  }
  // Paths.
  const P = new Path2D();
  for (const A of arms) {
    const side = (r() - 0.5) * 0.24;
    P.moveTo(A.mx, A.my);
    P.bezierCurveTo(A.mx - A.ux * 0.3, A.my - A.uy * 0.3, J[0] + A.ux * 0.2 - A.uy * side, J[1] + A.uy * 0.2 + A.ux * side, J[0], J[1]);
  }
  if (arms.length <= 1) {
    // A loop round the lawn.
    P.moveTo(J[0] + 0.36, J[1]);
    P.ellipse(J[0], J[1], 0.36, 0.26, 0, 0, TAU);
  }
  g.lineCap = "round";
  g.lineJoin = "round";
  g.strokeStyle = "rgba(90,84,60,.35)";
  g.lineWidth = Math.max(px * 2.6, 0.06);
  g.stroke(P);
  g.strokeStyle = "#ddd3b3";
  g.lineWidth = Math.max(px * 1.4, 0.04);
  g.stroke(P);
  if (upx > 40) {
    // Flower beds (bougainvillea and ixora) and, now and then, a playground.
    const beds = ["#d24a8c", "#e8742f", "#f2c43c", "#c83a4a"];
    for (let k = 0; k < 2; k++) {
      const a = r() * TAU, rad = 0.3 + r() * 0.3;
      const bx = Math.cos(a) * rad, by = Math.sin(a) * rad * 0.9;
      g.fillStyle = "#3d6e2a";
      g.beginPath();
      g.ellipse(bx, by, 0.07, 0.035, 0, 0, TAU);
      g.fill();
      g.fillStyle = beds[(v + k) % beds.length];
      for (let q = 0; q < 6; q++) {
        g.beginPath();
        g.arc(bx + (r() - 0.5) * 0.11, by + (r() - 0.5) * 0.05, Math.max(px * 1.2, 0.011), 0, TAU);
        g.fill();
      }
    }
    if (v % 4 === 1) {
      const a = r() * TAU, bx = Math.cos(a) * 0.4, by = Math.sin(a) * 0.36;
      g.fillStyle = "#c8603e";
      g.beginPath();
      g.roundRect ? g.roundRect(bx - 0.08, by - 0.055, 0.16, 0.11, 0.02) : g.rect(bx - 0.08, by - 0.055, 0.16, 0.11);
      g.fill();
      g.fillStyle = "#f0c33c";
      g.fillRect(bx - 0.045, by - 0.03, 0.04, 0.025);
      g.fillStyle = "#3a7cc0";
      g.fillRect(bx + 0.01, by - 0.01, 0.045, 0.03);
      g.strokeStyle = "rgba(40,30,20,.5)";
      g.lineWidth = px;
      g.strokeRect(bx - 0.045, by - 0.03, 0.04, 0.025);
    }
  }
}

/** Meadow underlay for grassland and reserve land up close: grass strokes in mixed greens, a few yellow wedelia
 *  flowers ("c" = close zoom only), a stone or two. Hex-clipped; strokes are short so the clip edge never shows. */
function paintMeadow(g, upx, v, kind) {
  const r = rng(v * 811 + 23);
  const px = 1 / upx;
  hexClip(g, 0.97);
  for (let k = 0; k < 6; k++) {
    blobPath(g, (r() - 0.5) * 1.4, (r() - 0.5) * 1.5, 0.18 + r() * 0.16, 0.1 + r() * 0.08, r);
    g.fillStyle = k % 2 ? "rgba(210,224,130,.15)" : "rgba(40,90,24,.14)";
    g.fill();
  }
  const cols = ["rgba(46,92,26,.5)", "rgba(96,150,48,.5)", "rgba(160,200,90,.55)", "rgba(196,206,124,.45)"];
  g.lineWidth = Math.max(px * 1.1, 0.008);
  const n = Math.round(Math.min(420, upx * 2.2));
  for (let k = 0; k < n; k++) {
    const x = (r() - 0.5) * 1.8, y = (r() - 0.5) * 2, len = 0.025 + r() * 0.035, lean = (r() - 0.6) * 0.5;
    g.strokeStyle = cols[k % cols.length];
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.sin(lean) * len, y - Math.cos(lean) * len);
    g.stroke();
  }
  if (kind === "c") {
    for (let p = 0; p < 2; p++) {
      const cx = (r() - 0.5) * 1.1, cy = (r() - 0.5) * 1.2;
      for (let k = 0; k < 8; k++) {
        g.fillStyle = "#f2d23c";
        g.beginPath();
        g.arc(cx + (r() - 0.5) * 0.2, cy + (r() - 0.5) * 0.12, Math.max(px * 1.1, 0.009), 0, TAU);
        g.fill();
      }
    }
  }
  for (let k = 0, m = Math.floor(r() * 2); k < m; k++) {
    const x = (r() - 0.5) * 1.1, y = (r() - 0.5) * 1.2, br = 0.018 + r() * 0.012;
    softShadow(g, x + br * 0.6, y + br * 0.2, br * 1.5, br * 0.5, 0.3);
    g.fillStyle = "#8d8778";
    g.beginPath();
    g.ellipse(x, y - br * 0.3, br, br * 0.7, 0, 0, TAU);
    g.fill();
  }
}

/** Freshwater marsh: boggy mottling, pools of dark water with a shallow rim, reeds along the pool edges. */
function paintMarsh(g, upx, v) {
  const r = rng(v * 211 + 41);
  const px = 1 / upx;
  hexClip(g, 0.97);
  // Tussocks of sedge and grass between the pools.
  for (let k = 0; k < 10; k++) {
    blobPath(g, (r() - 0.5) * 1.4, (r() - 0.5) * 1.5, 0.15 + r() * 0.14, 0.09 + r() * 0.08, r);
    g.fillStyle = k % 3 ? "rgba(96,150,70,.3)" : "rgba(22,58,30,.3)";
    g.fill();
  }
  const pools = [];
  const n = 3 + Math.floor(r() * 3);
  for (let k = 0; k < n; k++) pools.push([(r() - 0.5) * 1.0, (r() - 0.5) * 1.05, 0.14 + r() * 0.15, 0.07 + r() * 0.07]);
  for (const [x, y, rx, ry] of pools) {
    const seed = Math.floor(r() * 1e6);
    blobPath(g, x, y, rx, ry, rng(seed), 10, 0.35);
    g.strokeStyle = "rgba(124,156,96,.55)";
    g.lineWidth = Math.max(px * 2.5, 0.025);
    g.stroke();
    const gr = g.createLinearGradient(0, y - ry, 0, y + ry);
    gr.addColorStop(0, "#245f62");
    gr.addColorStop(1, "#3f8a88");
    g.fillStyle = gr;
    g.fill();
    g.strokeStyle = "rgba(22,46,28,.6)";
    g.lineWidth = Math.max(px, 0.008);
    g.stroke();
    g.strokeStyle = "rgba(225,248,245,.7)";
    g.lineWidth = Math.max(px * 1.1, 0.01);
    g.beginPath();
    g.moveTo(x - rx * 0.5, y - ry * 0.25);
    g.lineTo(x - rx * 0.15, y - ry * 0.25);
    g.stroke();
    if (upx > 30) {
      // water lilies, a few in flower up close
      for (let k = 0; k < 4; k++) {
        const lx = x + (r() - 0.5) * rx * 1.2, ly = y + (r() - 0.3) * ry * 0.9;
        g.fillStyle = "#6a9e46";
        g.beginPath();
        g.arc(lx, ly, Math.max(px * 1.4, 0.016), 0.4, TAU);
        g.fill();
        if (upx > 44 && k % 2 === 0) {
          g.fillStyle = k ? "#f6f0f4" : "#e88db4";
          g.beginPath();
          g.arc(lx + 0.006, ly - 0.004, Math.max(px, 0.008), 0, TAU);
          g.fill();
        }
      }
    }
  }
  // Reeds along the pool edges: stems leaning out of the water, lit tips.
  const clumps = pools.flatMap(([x, y, rx, ry]) => [[x - rx * 0.9, y + ry * 0.6], [x + rx * 0.8, y + ry * 0.9], [x + rx * 0.1, y - ry * 0.95]]);
  clumps.sort((p, q) => p[1] - q[1]);
  for (const [cx, cy] of clumps) {
    const m = 7 + Math.floor(r() * 5);
    const lw = Math.max(px * 1.1, 0.01);
    softShadow(g, cx + 0.03, cy + 0.005, 0.07, 0.02, 0.25);
    for (let k = 0; k < m; k++) {
      const bx = cx + (r() - 0.5) * 0.1, hh = 0.08 + r() * 0.1, lean = (r() - 0.5) * 0.06;
      g.strokeStyle = k % 3 === 0 ? "#3a6424" : k % 3 === 1 ? "#5f8c36" : "#8cb854";
      g.lineWidth = lw;
      g.beginPath();
      g.moveTo(bx, cy);
      g.quadraticCurveTo(bx + lean * 0.3, cy - hh * 0.6, bx + lean, cy - hh);
      g.stroke();
    }
  }
}

/** Mangrove ground: dark mud and canopy shade, cut by a tidal channel from the water side (arg = its direction, -1 =
 *  none: a creek winding across), with side creeks, mud banks, and prop roots and breathing roots up close. */
function paintMangrove(g, upx, v, arg) {
  const dir = Number.isFinite(+arg) ? +arg : -1;
  const r = rng(v * 433 + (dir + 2) * 61 + 5);
  const px = 1 / upx;
  g.save();
  hexClip(g, 1.0);
  for (let k = 0; k < 20; k++) {
    const x = (r() - 0.5) * 1.7, y = (r() - 0.5) * 1.8, rx = 0.2 + r() * 0.16;
    blobPath(g, x, y, rx, rx * 0.75, rng(Math.floor(r() * 1e6)), 9, 0.4);
    g.fillStyle = k % 4 ? "rgba(18,40,16,.5)" : "rgba(92,84,56,.3)";
    g.fill();
  }
  // Channel: from the water side's edge midpoint, winding inward and narrowing; or a creek across the hex.
  const a = dir >= 0 ? (dir * Math.PI) / 3 : r() * TAU, ux = Math.cos(a), uy = Math.sin(a);
  const pts = [[ux * 1.02, uy * 1.02]];
  let x = ux * APO, y = uy * APO;
  pts.push([x, y]);
  const steps = dir >= 0 ? 5 : 8;
  for (let k = 0; k < steps; k++) {
    const wob = (r() - 0.5) * 0.3;
    x -= ux * 0.19 + uy * wob;
    y -= uy * 0.19 - ux * wob;
    pts.push([x, y]);
  }
  const creeks = [{ pts, w0: dir >= 0 ? 0.17 : 0.1, w1: dir >= 0 ? 0.045 : 0.06 }];
  for (let b = 0; b < 2; b++) {
    const q = pts[2 + b * 2], side = b ? -1 : 1, len = 0.3 + r() * 0.15;
    creeks.push({ pts: [q, [q[0] - uy * len * 0.5 * side - ux * 0.06, q[1] + ux * len * 0.5 * side - uy * 0.06], [q[0] - uy * len * side - ux * 0.02, q[1] + ux * len * side - uy * 0.16]], w0: 0.055, w1: 0.02 });
  }
  const strokeCreek = (cr, grow, style) => {
    const n = cr.pts.length;
    g.strokeStyle = style;
    for (let k = 1; k < n; k++) {
      const t = (k - 1) / Math.max(1, n - 2);
      g.beginPath();
      g.moveTo(cr.pts[k - 1][0], cr.pts[k - 1][1]);
      g.lineTo(cr.pts[k][0], cr.pts[k][1]);
      g.lineWidth = Math.max(px * 1.3, cr.w0 + (cr.w1 - cr.w0) * t + grow);
      g.stroke();
    }
  };
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const cr of creeks) strokeCreek(cr, 0.08, "rgba(112,98,66,.85)"); // mud banks
  for (const cr of creeks) strokeCreek(cr, 0.012, "rgba(40,60,44,.9)");
  for (const cr of creeks) strokeCreek(cr, 0, "#4f857c"); // water
  for (const cr of creeks) strokeCreek(cr, -cr.w0 * 0.55, "rgba(140,190,182,.55)");
  if (upx > 34) {
    // prop roots (arches) along the banks and breathing roots (pegs) on the mud
    g.strokeStyle = "rgba(62,46,28,.9)";
    g.lineWidth = Math.max(px, 0.006);
    for (const cr of creeks) {
      for (let k = 1; k < cr.pts.length; k++) {
        const [x0, y0] = cr.pts[k - 1], [x1, y1] = cr.pts[k];
        const ll = Math.hypot(x1 - x0, y1 - y0) || 1, nx = -(y1 - y0) / ll, ny = (x1 - x0) / ll;
        const off = cr.w0 * 0.55 + 0.03;
        for (let q = 0; q < 4; q++) {
          const t = r(), side = q % 2 ? 1 : -1;
          const bx = x0 + (x1 - x0) * t + nx * off * side, by = y0 + (y1 - y0) * t + ny * off * side;
          g.beginPath();
          g.moveTo(bx - 0.022, by + 0.004);
          g.quadraticCurveTo(bx, by - 0.032, bx + 0.022, by + 0.004);
          g.stroke();
        }
      }
    }
    g.fillStyle = "rgba(74,58,38,.85)";
    for (let k = 0; k < 24; k++) {
      const cr = creeks[k % creeks.length], q = 1 + Math.floor(r() * (cr.pts.length - 1));
      const [x0, y0] = cr.pts[q - 1], [x1, y1] = cr.pts[q], t = r();
      g.fillRect(x0 + (x1 - x0) * t + (r() - 0.5) * 0.16, y0 + (y1 - y0) * t + (r() - 0.5) * 0.16, Math.max(px, 0.006), Math.max(px * 1.8, 0.014));
    }
  }
  g.restore();
}

/** Cemetery: rows of graves on mown grass, along a slightly tilted direction. Chinese tombs (a horseshoe back wall
 *  and a tablet) mixed with plain headstones; "old" = a sparse, weathered scatter under trees. */
function paintGraves(g, upx, v, arg) {
  const old = arg === "old";
  const r = rng(v * 919 + (old ? 7 : 3));
  const px = 1 / upx;
  g.save();
  hexClip(g, old ? 0.9 : 0.94);
  if (!old) {
    for (let k = 0; k < 5; k++) {
      blobPath(g, (r() - 0.5) * 1.3, (r() - 0.5) * 1.4, 0.22 + r() * 0.16, 0.14 + r() * 0.1, r);
      g.fillStyle = k % 2 ? "rgba(200,220,140,.18)" : "rgba(60,90,40,.14)";
      g.fill();
    }
  }
  const ang = (r() - 0.5) * 0.5, ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
  const rowGap = old ? 0.18 : 0.14, step = old ? 0.15 : 0.1;
  const tombs = [];
  for (let t = -1.1; t <= 1.1; t += rowGap) {
    for (let s = -1.2; s <= 1.2; s += step * (0.85 + r() * 0.35)) {
      const x = s * ux + t * nx, y = s * uy + t * ny;
      // inside the hex (with a margin): |x| ≤ apothem·f and the slanted edges
      const ax = Math.abs(x), ay = Math.abs(y);
      if (ax > APO * 0.86 || ax * 0.5 + ay * APO > APO * 0.86) continue;
      if (old ? r() > 0.4 : r() < 0.1) continue;
      tombs.push([x + (old ? (r() - 0.5) * 0.06 : 0), y + (old ? (r() - 0.5) * 0.04 : 0), r() < (old ? 0.75 : 0.55)]);
    }
  }
  tombs.sort((p, q) => p[1] - q[1]);
  const size = old ? 0.04 : 0.042;
  const sp = size * upx;
  for (const [x, y, chinese] of tombs) {
    if (sp < 1.8) {
      g.fillStyle = old ? "rgba(190,186,170,.75)" : "rgba(238,234,222,.92)";
      g.fillRect(x - px * 0.6, y - px * 0.6, Math.max(px * 1.3, size * 0.9), Math.max(px * 1.2, size * 0.6));
      continue;
    }
    softShadow(g, x + size * 0.5, y + size * 0.1, size * 1.4, size * 0.45, 0.3);
    if (chinese) {
      // grassy mound, a horseshoe wall behind it, a dark tablet in front
      g.fillStyle = old ? "#6e8a54" : "#86a964";
      g.beginPath();
      g.ellipse(x, y - size * 0.25, size * 0.75, size * 0.42, 0, 0, TAU);
      g.fill();
      g.beginPath();
      g.arc(x, y - size * 0.15, size * 1.0, Math.PI * 1.02, Math.PI * 1.98);
      g.strokeStyle = old ? "#a8a596" : "#dedad0";
      g.lineWidth = Math.max(px * 1.2, size * 0.32);
      g.stroke();
      g.fillStyle = old ? "#5a5a52" : "#6c6a64";
      g.fillRect(x - size * 0.22, y - size * 0.55, size * 0.44, size * 0.5);
    } else {
      // a plain headstone pair
      g.fillStyle = old ? "#b4b0a2" : "#f2efe6";
      g.fillRect(x - size * 0.4, y - size * 0.7, size * 0.22, size * 0.7);
      g.fillRect(x + size * 0.25, y - size * 0.5, size * 0.18, size * 0.5);
      g.fillStyle = "rgba(40,40,30,.35)";
      g.fillRect(x - size * 0.18, y - size * 0.7, size * 0.04, size * 0.7);
    }
  }
  if (!old) {
    // a service path across the rows
    g.beginPath();
    g.moveTo(-1.1 * nx - ux * 0.1, -1.1 * ny - uy * 0.1);
    g.lineTo(1.1 * nx - ux * 0.1, 1.1 * ny - uy * 0.1);
    g.strokeStyle = "rgba(222,212,182,.8)";
    g.lineWidth = Math.max(px * 1.4, 0.035);
    g.stroke();
  }
  g.restore();
}

/** Bare reclaimed land: pale sand with lighter and darker patches, vehicle tracks, a few grass patches, a puddle. */
function paintSandGround(g, upx, v) {
  const r = rng(v * 467 + 13);
  const px = 1 / upx;
  g.save();
  hexClip(g, 0.98);
  for (let k = 0; k < 7; k++) {
    blobPath(g, (r() - 0.5) * 1.4, (r() - 0.5) * 1.5, 0.18 + r() * 0.2, 0.12 + r() * 0.1, r);
    g.fillStyle = k % 2 ? "rgba(255,250,232,.22)" : "rgba(150,120,76,.13)";
    g.fill();
  }
  g.lineCap = "round";
  for (let k = 0; k < 3; k++) {
    const a = r() * Math.PI, ox = (r() - 0.5) * 0.8, oy = (r() - 0.5) * 0.8, ux = Math.cos(a), uy = Math.sin(a), bend = (r() - 0.5) * 0.5;
    for (const off of [-0.022, 0.022]) {
      g.beginPath();
      g.moveTo(ox - ux * 1.1 - uy * off, oy - uy * 1.1 + ux * off);
      g.quadraticCurveTo(ox - uy * bend, oy + ux * bend, ox + ux * 1.1 - uy * off, oy + uy * 1.1 + ux * off);
      g.strokeStyle = "rgba(128,100,62,.24)";
      g.lineWidth = Math.max(px, 0.012);
      g.stroke();
    }
  }
  for (let k = 0; k < 2; k++) {
    const a = r() * TAU, x = Math.cos(a) * 0.6, y = Math.sin(a) * 0.6;
    blobPath(g, x, y, 0.16, 0.1, r);
    g.fillStyle = "rgba(118,160,70,.4)";
    g.fill();
  }
  if (upx > 40 && v % 3 === 0) {
    const x = (r() - 0.5) * 0.6, y = (r() - 0.5) * 0.6;
    blobPath(g, x, y, 0.1, 0.05, r);
    g.fillStyle = "rgba(150,186,196,.75)";
    g.fill();
  }
  g.restore();
  featherEdge(g, 0.6, 1.0);
}

/** Beach: sand ripples, the wet strip and the wrack line toward the sea (arg = its direction, -1 = unknown), the
 *  park path and a strip of grass on the landward side. */
function paintBeach(g, upx, v, arg) {
  const dir = Number.isFinite(+arg) ? +arg : -1;
  const r = rng(v * 727 + (dir + 2) * 17);
  const px = 1 / upx;
  g.save();
  hexClip(g, 1.0);
  for (let k = 0; k < 6; k++) {
    blobPath(g, (r() - 0.5) * 1.4, (r() - 0.5) * 1.5, 0.2 + r() * 0.16, 0.12 + r() * 0.08, r);
    g.fillStyle = k % 2 ? "rgba(255,252,236,.25)" : "rgba(180,150,100,.12)";
    g.fill();
  }
  if (dir >= 0) {
    // local frame: +x toward the sea
    g.rotate((dir * Math.PI) / 3);
    let gr = g.createLinearGradient(0.25, 0, APO, 0);
    gr.addColorStop(0, "rgba(170,150,110,0)");
    gr.addColorStop(1, "rgba(150,130,96,.5)");
    g.fillStyle = gr;
    g.fillRect(0.25, -1.2, 1.0, 2.4);
    // wrack line
    g.strokeStyle = "rgba(120,96,64,.45)";
    g.lineWidth = Math.max(px, 0.01);
    g.setLineDash([0.04, 0.03]);
    g.beginPath();
    g.moveTo(0.42, -1.1);
    g.quadraticCurveTo(0.38, 0, 0.44, 1.1);
    g.stroke();
    g.setLineDash([]);
    // grass strip and the park path behind the beach
    gr = g.createLinearGradient(-APO, 0, -0.35, 0);
    gr.addColorStop(0, "rgba(110,160,70,.75)");
    gr.addColorStop(1, "rgba(110,160,70,0)");
    g.fillStyle = gr;
    g.fillRect(-1.2, -1.2, 0.85, 2.4);
    g.beginPath();
    g.moveTo(-0.42, -1.1);
    g.bezierCurveTo(-0.36, -0.4, -0.5, 0.3, -0.42, 1.1);
    g.strokeStyle = "rgba(90,84,60,.3)";
    g.lineWidth = Math.max(px * 2.4, 0.05);
    g.stroke();
    g.strokeStyle = "#ece2c4";
    g.lineWidth = Math.max(px * 1.3, 0.032);
    g.stroke();
  }
  // ripples
  if (upx > 24) {
    g.strokeStyle = "rgba(160,132,90,.25)";
    g.lineWidth = Math.max(px, 0.007);
    for (let k = 0; k < 10; k++) {
      const x = (r() - 0.5) * 1.2 + 0.1, y = (r() - 0.5) * 1.4, len = 0.08 + r() * 0.1;
      g.beginPath();
      g.moveTo(x - len, y);
      g.quadraticCurveTo(x, y - 0.025, x + len, y);
      g.stroke();
    }
  }
  if (upx > 44) {
    g.fillStyle = "rgba(255,255,250,.85)"; // shells
    for (let k = 0; k < 8; k++) g.fillRect(0.4 + r() * 0.3, (r() - 0.5) * 1.2, px * 1.5, px * 1.2);
  }
  g.restore();
}

/** Expressway: a wide asphalt ribbon from the centre to each edge midpoint in the mask (so it joins the next road
 *  hex), green verges, a planted median, lane lines and a loop ramp at junctions up close. */
function paintRoad(g, upx, v, arg) {
  const mask = +arg || 0;
  const r = rng(v * 853 + mask * 17 + 3);
  const px = 1 / upx;
  const arms = armsOf(mask);
  g.save();
  hexClip(g, 1.0);
  // verge greenery over the whole hex, fading out toward the edges
  for (let k = 0; k < 6; k++) {
    blobPath(g, (r() - 0.5) * 1.4, (r() - 0.5) * 1.5, 0.24 + r() * 0.16, 0.16 + r() * 0.1, r);
    g.fillStyle = k % 2 ? "rgba(120,170,76,.45)" : "rgba(70,124,52,.32)";
    g.fill();
  }
  g.restore();
  featherEdge(g, 0.5, 0.98);
  const P = new Path2D();
  for (const A of arms) {
    P.moveTo(0, 0);
    P.lineTo(A.mx * 1.02, A.my * 1.02);
  }
  g.lineCap = "butt";
  g.lineJoin = "round";
  const loop = arms.length >= 3 && upx > 36;
  if (loop) {
    // a loop ramp in the widest gap between two arms
    const gaps = [0, 1, 2, 3, 4, 5].filter((d) => !(mask & (1 << d)));
    const d = gaps[Math.floor(r() * gaps.length)] ?? 0;
    const a = (d * Math.PI) / 3, cx = Math.cos(a) * 0.36, cy = Math.sin(a) * 0.36;
    g.beginPath();
    g.arc(cx, cy, 0.17, 0, TAU);
    g.strokeStyle = "#c9c4b4";
    g.lineWidth = 0.075;
    g.stroke();
    g.strokeStyle = "#5c5f63";
    g.lineWidth = 0.05;
    g.stroke();
  }
  const layers = [[0.27, "#c9c4b4"], [0.23, "#585b5f"]];
  for (const [wd, col] of layers) {
    g.strokeStyle = col;
    g.lineWidth = wd;
    g.stroke(P);
    g.fillStyle = col;
    g.beginPath();
    g.arc(0, 0, wd / 2, 0, TAU);
    g.fill();
  }
  // planted median
  g.strokeStyle = "#6f9c46";
  g.lineWidth = Math.max(px * 1.4, 0.028);
  g.stroke(P);
  if (upx > 34) {
    // lane lines on each carriageway
    g.strokeStyle = "rgba(245,245,240,.75)";
    g.lineWidth = Math.max(px * 0.8, 0.006);
    g.setLineDash([0.04, 0.035]);
    for (const A of arms) {
      for (const off of [-0.07, 0.07]) {
        g.beginPath();
        g.moveTo(-A.uy * off + A.ux * 0.14, A.ux * off + A.uy * 0.14);
        g.lineTo(A.mx - A.uy * off, A.my + A.ux * off);
        g.stroke();
      }
    }
    g.setLineDash([]);
    // shrubs along the median
    g.fillStyle = "#4f7f34";
    for (const A of arms) {
      for (let t = 0.24; t < 0.9; t += 0.11) {
        g.beginPath();
        g.arc(A.ux * t, A.uy * t, Math.max(px * 1.3, 0.016), 0, TAU);
        g.fill();
      }
    }
  }
  // kerb shadow on the lower-right edges
  g.strokeStyle = "rgba(30,30,24,.25)";
  g.lineWidth = Math.max(px, 0.008);
  for (const A of arms) {
    for (const off of [0.135]) {
      g.beginPath();
      g.moveTo(-A.uy * off, A.ux * off);
      g.lineTo(A.mx - A.uy * off, A.my + A.ux * off);
      g.stroke();
    }
  }
}

/** Waterbody: a concrete-lined canal from the centre to each wet neighbour's edge (it joins the next canal hex, the
 *  sea or a reservoir), or a pond when no neighbour is wet; grass banks around it, a footpath, slab joints. */
function paintCanal(g, upx, v, arg) {
  const mask = +arg || 0;
  const r = rng(v * 877 + mask * 29 + 11);
  const px = 1 / upx;
  const arms = armsOf(mask);
  g.save();
  hexClip(g, 1.02);
  g.fillStyle = "#86ad5e";
  g.fillRect(-1.1, -1.1, 2.2, 2.2);
  for (let k = 0; k < 6; k++) {
    blobPath(g, (r() - 0.5) * 1.4, (r() - 0.5) * 1.5, 0.2 + r() * 0.16, 0.12 + r() * 0.1, r);
    g.fillStyle = k % 2 ? "rgba(190,220,130,.25)" : "rgba(50,100,40,.2)";
    g.fill();
  }
  g.lineCap = "round";
  g.lineJoin = "round";
  if (!arms.length) {
    // a pond
    const seed = Math.floor(r() * 1e6);
    const pond = () => blobPath(g, 0, 0.02, 0.56, 0.42, rng(seed), 11, 0.18);
    pond();
    g.strokeStyle = "#cdc8b6";
    g.lineWidth = 0.08;
    g.stroke();
    const gr = g.createLinearGradient(0, -0.4, 0, 0.44);
    gr.addColorStop(0, "#2f7f8a");
    gr.addColorStop(1, "#4a9ea6");
    g.fillStyle = gr;
    g.fill();
    g.strokeStyle = "rgba(235,250,250,.6)";
    g.lineWidth = Math.max(px, 0.01);
    g.beginPath();
    g.moveTo(-0.3, -0.12);
    g.lineTo(-0.1, -0.12);
    g.moveTo(0.05, 0.12);
    g.lineTo(0.22, 0.12);
    g.stroke();
  } else {
    const P = new Path2D();
    const J = [(r() - 0.5) * 0.1, (r() - 0.5) * 0.08];
    for (const A of arms) {
      P.moveTo(J[0], J[1]);
      P.lineTo(A.mx * 1.04, A.my * 1.04);
    }
    const stroke = (wd, col) => {
      g.strokeStyle = col;
      g.lineWidth = wd;
      g.stroke(P);
    };
    if (upx > 30) {
      // footpath along the bank
      g.save();
      g.translate(0.03, 0.03);
      stroke(0.62, "rgba(222,212,180,.9)");
      g.restore();
      stroke(0.56, "#86ad5e");
    }
    stroke(0.5, "rgba(70,70,60,.45)");
    stroke(0.47, "#cfcabb"); // sloped concrete banks
    stroke(0.31, "#7f8a84");
    stroke(0.29, "#3f8e9a"); // water
    stroke(0.06, "rgba(170,220,224,.45)");
    if (upx > 40) {
      // slab joints on the banks
      g.strokeStyle = "rgba(110,106,92,.4)";
      g.lineWidth = px * 0.8;
      for (const A of arms) {
        for (let t = 0.18; t < 0.95; t += 0.06) {
          for (const side of [-1, 1]) {
            const bx = J[0] + (A.mx - J[0]) * t, by = J[1] + (A.my - J[1]) * t;
            g.beginPath();
            g.moveTo(bx - A.uy * 0.155 * side, by + A.ux * 0.155 * side);
            g.lineTo(bx - A.uy * 0.23 * side, by + A.ux * 0.23 * side);
            g.stroke();
          }
        }
      }
    }
  }
  g.restore();
}

/** A plain fence (wire and posts) set just inside the hex along edge `arg` (0..5). */
function paintFence(g, upx, v, arg) {
  const d = +arg || 0;
  const px = 1 / upx;
  const corner = (k) => {
    const a = ((60 * k - 30) * Math.PI) / 180;
    return [Math.cos(a) * 0.9, Math.sin(a) * 0.9];
  };
  const [x0, y0] = corner(d), [x1, y1] = corner((d + 1) % 6);
  const hgt = 0.04;
  g.lineCap = "round";
  // the mown strip inside the fence
  g.beginPath();
  g.moveTo(x0 * 0.94, y0 * 0.94);
  g.lineTo(x1 * 0.94, y1 * 0.94);
  g.strokeStyle = "rgba(206,222,150,.5)";
  g.lineWidth = Math.max(px * 2, 0.06);
  g.stroke();
  g.strokeStyle = "rgba(16,24,12,.22)";
  g.lineWidth = Math.max(px * 1.6, 0.012);
  g.beginPath();
  g.moveTo(x0 + 0.014, y0 + 0.01);
  g.lineTo(x1 + 0.014, y1 + 0.01);
  g.stroke();
  g.strokeStyle = "rgba(196,200,194,.85)";
  g.lineWidth = Math.max(px * 0.8, 0.005);
  for (const lift of [hgt * 0.45, hgt]) {
    g.beginPath();
    g.moveTo(x0, y0 - lift);
    g.lineTo(x1, y1 - lift);
    g.stroke();
  }
  const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(2, Math.round(len / 0.07));
  g.strokeStyle = "rgba(60,64,60,.95)";
  g.lineWidth = Math.max(px * 1.1, 0.008);
  for (let k = 0; k <= n; k++) {
    const t = k / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x, y - hgt * 1.15);
    g.stroke();
  }
}

// --- the generic built-up fallback ----------------------------------------------------------------------------------

/** Built-up ground: paving with green verges and a street or two, feathered toward the hex edge. */
function paintBuiltGround(g, upx, v) {
  const r = rng(v * 509 + 41);
  const px = 1 / upx;
  g.save();
  hexClip(g, 0.98);
  for (let k = 0; k < 6; k++) {
    blobPath(g, (r() - 0.5) * 1.4, (r() - 0.5) * 1.5, 0.2 + r() * 0.18, 0.13 + r() * 0.1, r);
    g.fillStyle = k % 2 ? "rgba(214,210,198,.35)" : "rgba(108,158,72,.35)";
    g.fill();
  }
  const a = (r() - 0.5) * 0.6, ux = Math.cos(a), uy = Math.sin(a);
  for (const [ox, oy, dx, dy] of [[0, (r() - 0.5) * 0.5, ux, uy], [(r() - 0.5) * 0.5, 0, -uy, ux]]) {
    g.beginPath();
    g.moveTo(ox - dx * 1.2, oy - dy * 1.2);
    g.lineTo(ox + dx * 1.2, oy + dy * 1.2);
    g.strokeStyle = "rgba(96,92,84,.5)";
    g.lineWidth = Math.max(px * 2.6, 0.07);
    g.stroke();
    g.strokeStyle = "#cfcbc0";
    g.lineWidth = Math.max(px * 1.6, 0.05);
    g.stroke();
  }
  g.restore();
  featherEdge(g, 0.6, 1.0);
}

/** Plain hard standing (built-up reserve or special-use land): weathered concrete to the hex edge, so neighbouring
 *  yards run together, with slab joints, patches of gravel and bare earth, faded bay lines, tyre tracks and weeds in
 *  the cracks; nothing standing on it. arg "f": fenced (special use), a little greyer. */
function paintYard(g, upx, v, arg) {
  const r = rng(v * 631 + (arg === "f" ? 5 : 17));
  const px = 1 / upx;
  g.save();
  hexClip(g, 1.0);
  g.fillStyle = arg === "f" ? "rgba(166,166,156,.86)" : "rgba(172,164,146,.86)";
  g.fillRect(-1.1, -1.1, 2.2, 2.2);
  // tone: lighter fresh concrete, darker old slabs, gravel and bare earth
  for (let k = 0; k < 9; k++) {
    blobPath(g, (r() - 0.5) * 1.5, (r() - 0.5) * 1.6, 0.16 + r() * 0.22, 0.1 + r() * 0.12, r);
    g.fillStyle = ["rgba(214,208,190,.32)", "rgba(110,108,100,.2)", "rgba(150,126,92,.26)"][k % 3];
    g.fill();
  }
  if (upx * 0.2 > 3) {
    // slab joints, then the faded bay lines of an old yard (one direction per variant)
    const a = (v % 2 ? 1 : -1) * Math.PI / 6 + (r() - 0.5) * 0.3, ux = Math.cos(a), uy = Math.sin(a);
    g.lineWidth = Math.max(px * 0.6, 0.006);
    g.strokeStyle = "rgba(90,86,76,.18)";
    g.beginPath();
    for (let k = -6; k <= 6; k++) {
      const o = k * 0.16;
      g.moveTo(-ux * 1.2 - uy * o, -uy * 1.2 + ux * o);
      g.lineTo(ux * 1.2 - uy * o, uy * 1.2 + ux * o);
      g.moveTo(-uy * 1.2 + ux * o, ux * 1.2 + uy * o);
      g.lineTo(uy * 1.2 + ux * o, -ux * 1.2 + uy * o);
    }
    g.stroke();
    g.strokeStyle = "rgba(250,246,230,.3)";
    g.lineWidth = Math.max(px * 0.8, 0.01);
    for (let k = -2; k <= 2; k++) {
      const o = k * 0.32 + (r() - 0.5) * 0.04;
      g.beginPath();
      g.moveTo(-ux * 0.9 - uy * o, -uy * 0.9 + ux * o);
      g.lineTo(ux * 0.9 - uy * o, uy * 0.9 + ux * o);
      g.stroke();
    }
    // tyre tracks across the yard
    g.strokeStyle = "rgba(84,76,62,.22)";
    g.lineWidth = Math.max(px, 0.014);
    for (let k = 0; k < 2; k++) {
      const y0 = (r() - 0.5) * 0.9, bend = (r() - 0.5) * 0.6;
      for (const off of [-0.025, 0.025]) {
        g.beginPath();
        g.moveTo(-1.1, y0 + off);
        g.quadraticCurveTo(0, y0 + bend + off, 1.1, y0 - bend * 0.4 + off);
        g.stroke();
      }
    }
  }
  // weeds in the cracks, more toward the edge
  for (let k = 0; k < 18; k++) {
    const a = r() * TAU, d = 0.25 + Math.sqrt(r()) * 0.7;
    g.fillStyle = k % 3 ? "rgba(96,138,62,.34)" : "rgba(124,156,72,.3)";
    g.beginPath();
    g.arc(Math.cos(a) * d, Math.sin(a) * d * 1.1, 0.015 + r() * 0.035, 0, TAU);
    g.fill();
  }
  g.restore();
}

const WALLS = [[240, 238, 230], [236, 228, 212], [228, 232, 230], [242, 232, 216]];
const ACCENT = [[64, 150, 150], [214, 120, 64], [96, 150, 84], [70, 120, 176], [196, 82, 72]];
const ROOF_TILE = [[176, 82, 58], [160, 74, 54], [190, 104, 70], [120, 110, 100]];

/** Generic built-up blocks. arg = class ("low" houses, "mid" slab blocks, "high" towers, "shed" sheds) with "|s" for
 *  a sparser version at the mid zoom. Everything in one sprite, depth-sorted inside. */
function paintBuiltBlocks(g, upx, v, arg) {
  const [cls, sparse] = arg.split("|");
  const r = rng(v * 977 + cls.length * 13 + (sparse ? 5 : 0));
  const px = 1 / upx;
  const items = [];
  const free = (x, y, rad) => items.every((it) => Math.hypot(it.x - x, (it.y - y) * 1.6) > it.rad + rad);
  const place = (n, rad, fn) => {
    for (let k = 0, tries = 0; k < n && tries < n * 12; tries++) {
      const x = (r() - 0.5) * 1.1, y = (r() - 0.5) * 1.05 + 0.05;
      if (Math.abs(x) * 0.5 + Math.abs(y) * APO > APO * 0.8 || !free(x, y, rad)) continue;
      items.push({ x, y, rad, draw: fn });
      k++;
    }
  };
  const nTree = sparse ? 2 : 4;
  if (cls === "low") {
    place(sparse ? 4 : 7, 0.09, (x, y) => {
      const wall = WALLS[Math.floor(r() * WALLS.length)], roof = ROOF_TILE[Math.floor(r() * ROOF_TILE.length)];
      softShadow(g, x + 0.08, y, 0.1, 0.03, 0.3);
      box(g, x - 0.06, y, 0.12, 0.09, 0.05, wall, roof, px);
    });
  } else if (cls === "mid") {
    place(sparse ? 2 : 3, 0.26, (x, y) => {
      const L = 0.32 + r() * 0.12, H = 0.2 + r() * 0.12, acc = ACCENT[Math.floor(r() * ACCENT.length)];
      softShadow(g, x + 0.14, y, L * 0.8, 0.05, 0.34);
      box(g, x - L / 2, y, L, 0.08, H, [242, 240, 232], [196, 194, 186], px);
      if (upx * H > 10) {
        // the coloured stripes and the window bands of a slab block
        g.fillStyle = css(acc);
        g.fillRect(x - L / 2, y - H, Math.max(px * 1.2, L * 0.06), H);
        g.fillRect(x + L / 2 - L * 0.06, y - H, Math.max(px * 1.2, L * 0.06), H);
        g.fillStyle = "rgba(90,100,110,.35)";
        const floors = Math.min(12, Math.round(H / 0.03));
        for (let f = 1; f < floors; f++) g.fillRect(x - L / 2 + L * 0.08, y - H + (H * f) / floors, L * 0.84, Math.max(px * 0.8, 0.004));
      }
    });
  } else if (cls === "high") {
    place(1, 0.3, (x, y) => {
      softShadow(g, x + 0.18, y, 0.34, 0.07, 0.36);
      box(g, x - 0.24, y, 0.48, 0.24, 0.05, [214, 210, 200], [190, 186, 176], px);
      for (const [dx, hh] of [[-0.14, 0.62 + r() * 0.3], [0.08, 0.45 + r() * 0.25]]) {
        const glass = [[110, 150, 178], [96, 128, 156], [138, 168, 186]][Math.floor(r() * 3)];
        box(g, x + dx, y - 0.06, 0.12, 0.1, hh, glass, shade(glass, 0.25), px);
        if (upx * 0.12 > 8) {
          g.fillStyle = "rgba(230,245,255,.35)";
          g.fillRect(x + dx + 0.012, y - 0.06 - hh, Math.max(px, 0.012), hh * 0.95);
        }
      }
    });
  } else {
    place(sparse ? 2 : 3, 0.2, (x, y) => {
      softShadow(g, x + 0.12, y, 0.2, 0.05, 0.3);
      box(g, x - 0.15, y, 0.3, 0.16, 0.08, [214, 212, 204], [168, 172, 176], px);
    });
  }
  place(nTree, 0.07, (x, y) => paintSmallTree(g, x, y, 0.2 + r() * 0.06, TROP[Math.floor(r() * 4)], px, r));
  items.sort((p, q) => p.y - q.y);
  for (const it of items) it.draw(it.x, it.y);
}
