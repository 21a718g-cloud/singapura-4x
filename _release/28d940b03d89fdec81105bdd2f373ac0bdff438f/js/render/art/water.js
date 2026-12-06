// Water art for Singapore: the straits' wave texture, per-cell water decoration (reservoir colour and depth, the
// shelf, crests, glints), the smoothed shore and rivers. The flat water tile colours come from world.js (w.colors:
// turquoise shallows next to the shore, deeper teal out in the straits' channels) and are filled by render/map.js;
// reservoirs are repainted here in one still, darker green-blue (LAKE_RGB) so no per-hex step shows.
//
// Shores take their look from the land behind them (world.json landuse / cover): sand, foam and surf on beaches and
// natural coast; a grey stone sea wall with a thin wash of foam on built land, roads, reclaimed sand and the port
// (most of Singapore's coast); a dark fringe of mangrove over muddy olive shallows, without foam, where the cover is
// mangrove or marsh. Reservoir shores get a dark band of reflected forest inside the waterline. Rivers and canals are
// teal between pale concrete banks, as wide as the real ones (tens of metres) once zoomed in.
//
// Interface (used by render/map.js and web/dev/gallery.js):
//
//   drawSeaColours(ctx, w) → bool
//     The water tiles' colours as one smooth image (no hex steps between sea tiles of different depth); map.js draws
//     it in place of filling the water hexes one by one (false: no image, fill the hexes). World transform.
//   drawWater(ctx, vp, w, cells, {Rpx, s, lod})
//     Everything that goes on top of the water colours and under the land: texture and per-cell glyphs. It also
//     QUEUES the shore pass (drawShore) for the next drawRivers() call on the same world, because the shore must
//     be drawn after the land tiles.
//     ctx    2D context; may be in any transform on entry, is left in the WORLD transform of `vp`
//     vp     static-layer viewport {x0, y0, s, dpr} (map-unit origin of the canvas, css px per unit, device px ratio)
//     w      prepared world (needs grid, water[], colors[], raw.elev)
//     cells  iterable of visible cell indices (land cells are ignored)
//   The pieces, for callers that need them separately:
//     drawOceanTexture(ctx, vp, {Rpx}?)          screen-space wave pattern anchored to the world (all water)
//     drawWaterGlyphs(ctx, cells, w, opts)      per-cell decoration of ocean (1), coast (2) and lake (3) cells:
//                                               the reservoir fill and its soft depth, crests, glints
//     drawShore(ctx, w, cells, {s, Rpx, lod, lens})  AFTER the land tiles: the smoothed shoreline (Chaikin through
//                                               the hex-edge midpoints), shallows, foam, sand and surf; world transform
//     drawRivers(ctx, w, {s, Rpx, lod, lens})   world.json rivers, tapered from source to mouth; world transform.
//                                               Runs a queued drawShore first. map.js draws it after the land and
//                                               the terrain glyphs, with the borders, clipped to the world.
//     shoreRegions(w) → {water, land}          the smoothed regions (Path2D, even-odd), for clipping other layers
//
// LOD: far = colour, texture, smoothed shore, shallows and foam; mid adds the river centre line; near adds wave
// crests and surf lines; close adds a second surf line, glints and reservoir ripples. Everything is deterministic.
//
// Speed (the water was most of the first frame): the sea's colours are one cached image instead of a fill per water
// hex plus a radial gradient per hex to hide the steps; the shore is smoothed less where a hex is small (CHAIKIN by
// zoom, cached per level), draws its shallows with fewer, wider bands zoomed out, and clips each side of the shoreline
// once; the reservoirs' mottle is painted over their own bounding box only.
//
// Water ids (world.json): 0 land, 1 sea, 2 coast (shallows), 3 reservoir or lake.
import { hash01 } from "../../hex.js";
import { BUILT_LANDUSE, LANDUSE, COVER } from "../../terrain.js";
import { lodFor, atLeast } from "./lod.js";
import { bucketPx, deviceScale, getSprite, drawSprite } from "./sprites.js";

export const WATER_OCEAN = 1, WATER_COAST = 2, WATER_LAKE = 3;

/** Reservoirs: one still, darker green-blue (forest water), distinct from the turquoise shallows of the sea. */
export const LAKE_RGB = [42, 104, 106];
const LAKE_CSS = `rgb(${LAKE_RGB.join(",")})`;

let pendingShore = null; // {w, cells, opts}: queued by drawWater, drawn by the next drawRivers (or drawShore)

const worldT = (ctx, vp) =>
  ctx.setTransform(vp.dpr * vp.s, 0, 0, vp.dpr * vp.s, -vp.x0 * vp.dpr * vp.s, -vp.y0 * vp.dpr * vp.s);

export function drawWater(ctx, vp, w, cells, opts = {}) {
  const s = opts.s ?? vp.s;
  const Rpx = opts.Rpx ?? w.grid.R * s;
  let rect = null;
  if (cells && w?.water && w?.grid && vp.x1 !== undefined && w.raw) {
    const outOfWorld = vp.x0 < 0 || vp.y0 < 0 || vp.x1 > w.raw.width || vp.y1 > w.raw.height;
    if (!outOfWorld) {
      let wx0 = Infinity, wy0 = Infinity, wx1 = -Infinity, wy1 = -Infinity;
      const { grid, water } = w;
      for (const i of cells) {
        if (!water[i]) continue;
        const x = grid.cx(i), y = grid.cy(i);
        if (x < wx0) wx0 = x;
        if (x > wx1) wx1 = x;
        if (y < wy0) wy0 = y;
        if (y > wy1) wy1 = y;
      }
      if (!Number.isFinite(wx0)) rect = [0, 0, 0, 0];
      else {
        const pad = grid.R * 2, k = s * vp.dpr;
        const bx0 = Math.max(0, Math.floor((wx0 - pad - vp.x0) * k));
        const by0 = Math.max(0, Math.floor((wy0 - pad - vp.y0) * k));
        const bx1 = Math.min(ctx.canvas.width, Math.ceil((wx1 + pad - vp.x0) * k));
        const by1 = Math.min(ctx.canvas.height, Math.ceil((wy1 + pad - vp.y0) * k));
        rect = bx1 > bx0 && by1 > by0 ? [bx0, by0, bx1 - bx0, by1 - by0] : [0, 0, 0, 0];
      }
    }
  }
  const o = { ...opts, s, Rpx, lod: opts.lod ?? lodFor(Rpx), cells, rect };
  const lap = lapper(ctx, opts);
  drawOceanTexture(ctx, vp, o);
  lap("water:texture");
  worldT(ctx, vp);
  drawWaterGlyphs(ctx, cells, w, o);
  lap("water:glyphs");
  pendingShore = { w, cells, opts: o };
}

/** Profiling: opts.timings ({section: ms}) gets each step's time (opts.timingsFlush: with its pixels). */
function lapper(ctx, opts) {
  const T = opts.timings;
  if (!T) return () => {};
  let t = performance.now();
  return (name) => {
    if (opts.timingsFlush) ctx.getImageData(0, 0, 1, 1);
    const now = performance.now();
    T[name] = (T[name] || 0) + now - t;
    t = now;
  };
}

// --- the sea's colours ---------------------------------------------------------------------------------------------
// The water tiles' colours (world.js: turquoise shallows at the shore, the sea colour two or three hexes out, deeper
// teal in the straits' channels) as one small image, two pixels per hex with the odd rows shifted by one, drawn scaled
// with bilinear smoothing, so the colour ramps across the straits without hex steps. A land pixel takes the mean of
// its sea neighbours, so the smoothing never pulls a land colour under the shore (the land tiles cover those pixels).
// Water keeps its terrain colour under every lens, so the image is cached per terrain-colour array.
const SEA_UPSCALE = 4;
const seaCache = new WeakMap(); // w.terrainColors → {cv, worldW, worldH} | null
function seaImage(w) {
  const colours = w.terrainColors;
  if (!colours || typeof document === "undefined") return null;
  let img = seaCache.get(colours);
  if (img !== undefined) return img;
  img = null;
  try {
    const { grid, water } = w;
    const cols = grid.cols, rows = grid.rows, IW = 2 * cols + 1;
    const cv = document.createElement("canvas");
    cv.width = IW;
    cv.height = rows;
    const g = cv.getContext("2d");
    const data = g.createImageData(IW, rows);
    const px = data.data;
    const put = (r, k, c) => {
      const o = (r * IW + k) * 4;
      px[o] = c[0];
      px[o + 1] = c[1];
      px[o + 2] = c[2];
      px[o + 3] = 255;
    };
    for (let i = 0; i < grid.size; i++) {
      let c;
      if (water[i]) c = water[i] === WATER_LAKE ? LAKE_RGB : colours[i];
      else {
        let n = 0, rr = 0, gg = 0, bb = 0;
        for (let d = 0; d < 6; d++) {
          const j = grid.neighbour(i, d);
          if (j < 0 || !water[j]) continue;
          const q = water[j] === WATER_LAKE ? LAKE_RGB : colours[j];
          rr += q[0]; gg += q[1]; bb += q[2]; n++;
        }
        c = n ? [rr / n, gg / n, bb / n] : colours[i];
      }
      const r = (i / cols) | 0, k = 2 * (i % cols) + (r & 1);
      put(r, k, c);
      put(r, k + 1, c);
    }
    // each row's one unfilled end pixel copies its neighbour
    for (let r = 0; r < rows; r++) {
      const [to, from] = r & 1 ? [0, 1] : [IW - 1, IW - 2];
      for (let q = 0; q < 4; q++) px[(r * IW + to) * 4 + q] = px[(r * IW + from) * 4 + q];
    }
    g.putImageData(data, 0, 0);
    // Pre-upscale 4x with bilinear smoothing once (<1 ms) so every static render blits with fast nearest-neighbour spans.
    const big = document.createElement("canvas");
    big.width = IW * SEA_UPSCALE;
    big.height = rows * SEA_UPSCALE;
    const bg = big.getContext("2d");
    bg.imageSmoothingEnabled = true;
    bg.drawImage(cv, 0, 0, big.width, big.height);
    img = { cv: big, worldW: (IW * grid.W) / 2, worldH: rows * grid.H };
  } catch (err) {
    console.warn("sea colour image skipped", err);
  }
  seaCache.set(colours, img);
  return img;
}

/** The water tiles' colours as one smooth image (ctx in the world transform). False when there is no image: the
 *  caller then fills the water hexes itself. */
export function drawSeaColours(ctx, w) {
  const img = seaImage(w);
  if (!img) return false;
  const { grid } = w;
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img.cv, -grid.W / 2, -grid.H / 2, img.worldW, img.worldH);
  ctx.restore();
  return true;
}

const newCanvas = (wd, ht) => {
  if (typeof document !== "undefined") {
    const cv = document.createElement("canvas");
    cv.width = wd;
    cv.height = ht;
    return cv;
  }
  return new OffscreenCanvas(wd, ht);
};

// --- ocean texture -------------------------------------------------------------------------------------------------
// Two screen-space patterns with sizes that don't share a small common multiple (128 and 211 css px), so the
// repetition is hard to spot: crisp wave marks (a pale crest over a dark trough) and soft light/dark mottling.

const WAVE_TILE = 128, MOTTLE_TILE = 211, OCEAN_TILE = 320;
let patterns = null; // {ctx, dpr, ocean: {1, 0.75, 0.55}, mottle}

function paintMottle(g, size, count) {
  for (let k = 0; k < count; k++) {
    const x = hash01(k, 71) * size, y = hash01(k, 72) * size, r = 26 + hash01(k, 73) * 46;
    const light = hash01(k, 74) < 0.5;
    const a = 0.025 + hash01(k, 75) * 0.03;
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        const cx = x + ox, cy = y + oy;
        if (cx + r < 0 || cy + r < 0 || cx - r > size || cy - r > size) continue;
        const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r);
        gr.addColorStop(0, light ? `rgba(120,214,210,${a})` : `rgba(0,18,26,${a * 1.4})`);
        gr.addColorStop(1, light ? "rgba(120,214,210,0)" : "rgba(0,18,26,0)");
        g.fillStyle = gr;
        g.fillRect(cx - r, cy - r, 2 * r, 2 * r);
      }
    }
  }
}

function paintWaves(g, size, count, alpha = 1) {
  g.lineCap = "round";
  g.lineJoin = "round";
  const marks = [];
  for (let k = 0; k < count; k++) {
    marks.push({
      x: hash01(k, 41) * size, y: hash01(k, 42) * size,
      len: 6 + hash01(k, 43) * 9, a: (0.07 + hash01(k, 44) * 0.09) * alpha, kind: hash01(k, 45) < 0.35 ? 2 : hash01(k, 45) < 0.7 ? 1 : 0,
    });
  }
  // kind 0: one crescent, 1: a double hump, 2: two stacked crescents (a little swell)
  const crest = (x, y, len) => {
    g.moveTo(x - len, y + len * 0.12);
    g.quadraticCurveTo(x, y - len * 0.38, x + len, y + len * 0.12);
  };
  const hump = (x, y, len) => {
    g.moveTo(x - len, y);
    g.quadraticCurveTo(x - len / 2, y - len * 0.36, x, y);
    g.quadraticCurveTo(x + len / 2, y - len * 0.36, x + len, y);
  };
  const shape = (m, ox, oy, dy) => {
    const x = m.x + ox, y = m.y + oy + dy;
    if (m.kind === 1) hump(x, y, m.len * 0.75);
    else crest(x, y, m.len * 0.6);
    if (m.kind === 2) crest(x + m.len * 0.35, y + m.len * 0.55, m.len * 0.42);
  };
  for (const pass of [0, 1]) {
    for (const m of marks) {
      g.beginPath();
      for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) shape(m, ox, oy, pass ? 0 : 1.1);
      g.strokeStyle = pass ? `rgba(206,246,240,${m.a})` : `rgba(2,30,38,${m.a * 0.9})`;
      g.lineWidth = pass ? 1 : 1.2;
      g.stroke();
    }
  }
}

function makeOceanTile(dpr, alpha = 1) {
  const size = OCEAN_TILE;
  const cv = newCanvas(Math.round(size * dpr), Math.round(size * dpr));
  const g = cv.getContext("2d");
  g.scale(dpr, dpr);
  paintMottle(g, size, 32);
  paintWaves(g, size, 94, alpha);
  return cv;
}

function makeMottleTile(dpr) {
  const size = MOTTLE_TILE;
  const cv = newCanvas(Math.round(size * dpr), Math.round(size * dpr));
  const g = cv.getContext("2d");
  g.scale(dpr, dpr);
  paintMottle(g, size, 14);
  return cv;
}

/** Wave marks and mottling over the water area of the canvas, in screen pixels (same size at every zoom) but anchored
 *  to the world. Combined into a single seamless tile with integer-snapped offsets so Canvas2D blits in one pass. */
export function drawOceanTexture(ctx, vp, opts = {}) {
  const rect = opts.rect;
  if (rect && (rect[2] <= 0 || rect[3] <= 0)) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return;
  }
  const { s, dpr } = vp;
  if (!patterns || patterns.dpr !== dpr || patterns.ctx !== ctx) {
    patterns = {
      ctx, dpr,
      ocean: {
        1: ctx.createPattern(makeOceanTile(dpr, 1), "repeat"),
        0.75: ctx.createPattern(makeOceanTile(dpr, 0.75), "repeat"),
        0.55: ctx.createPattern(makeOceanTile(dpr, 0.55), "repeat"),
      },
      mottle: ctx.createPattern(makeMottleTile(dpr), "repeat"),
    };
  }
  // One pattern pixel = one device pixel; integer-snapped to world (0, 0) so Skia avoids per-pixel bilinear resampling.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const ox = Math.round(-vp.x0 * s * dpr), oy = Math.round(-vp.y0 * s * dpr);
  const Rpx = opts.Rpx ?? 20;
  const rx = rect ? rect[0] : 0, ry = rect ? rect[1] : 0;
  const rw = rect ? rect[2] : ctx.canvas.width, rh = rect ? rect[3] : ctx.canvas.height;
  const m = new DOMMatrix([1, 0, 0, 1, ox, oy]);
  patterns.mottle.setTransform(m);
  const oceanPat = patterns.ocean[Rpx < 6 ? 0.55 : Rpx < 10 ? 0.75 : 1];
  oceanPat.setTransform(m);
  ctx.fillStyle = oceanPat;
  ctx.fillRect(rx, ry, rw, rh);
}

// --- shore analysis (cached per world) -------------------------------------------------------------------------
// mask[i]: bit d set when water cell i has a LAND neighbour in direction d. dist[i]: hex steps from water cell i
// to the nearest land (1 = on the shore), capped at 4; 0 for land.

const shoreCache = new WeakMap();
function shoreInfo(w) {
  let info = shoreCache.get(w);
  if (info && info.water === w.water) return info;
  const { grid, water } = w;
  const n = grid.size;
  const mask = new Uint8Array(n), dist = new Uint8Array(n);
  const preDist = w.waterDist && w.waterDist.length === n ? w.waterDist : null;
  if (preDist) {
    for (let i = 0; i < n; i++) {
      if (!water[i]) continue;
      let m = 0;
      for (let d = 0; d < 6; d++) {
        const j = grid.neighbour(i, d);
        if (j >= 0 && !water[j]) m |= 1 << d;
      }
      mask[i] = m;
      const wd = preDist[i];
      dist[i] = wd > 4 ? 4 : wd;
    }
  } else {
    const queue = new Int32Array(n);
    let qh = 0, qt = 0;
    for (let i = 0; i < n; i++) {
      if (!water[i]) continue;
      let m = 0;
      for (let d = 0; d < 6; d++) {
        const j = grid.neighbour(i, d);
        if (j >= 0 && !water[j]) m |= 1 << d;
      }
      mask[i] = m;
      if (m) { dist[i] = 1; queue[qt++] = i; }
    }
    while (qh < qt) {
      const i = queue[qh++];
      const nextStep = dist[i] + 1;
      if (nextStep > 4) continue;
      for (let d = 0; d < 6; d++) {
        const j = grid.neighbour(i, d);
        if (j >= 0 && water[j] && !dist[j]) { dist[j] = nextStep; queue[qt++] = j; }
      }
    }
    for (let i = 0; i < n; i++) if (water[i] && !dist[i]) dist[i] = 4;
  }
  info = { water, mask, dist };
  shoreCache.set(w, info);
  return info;
}

const allCells = (w) => {
  const out = [];
  for (let i = 0; i < w.grid.size; i++) if (w.water[i]) out.push(i);
  return out;
};

// --- per-cell water decoration ---------------------------------------------------------------------------------

/** Per-cell decoration of water cells (world transform):
 *   reservoirs  one still colour (LAKE_RGB), softly deeper (darker) away from the shore, mottled but without waves
 *   crests      (near+) small wave crests on the open sea, a pale crest over a dark trough (none on reservoirs)
 *   glints      (close) sun glints on the sea and the reservoirs */
export function drawWaterGlyphs(ctx, cells, w, opts = {}) {
  const { grid, water } = w;
  const R = grid.R;
  const s = opts.s ?? 1;
  const Rpx = opts.Rpx ?? R * s;
  const lod = opts.lod ?? lodFor(Rpx);
  const { dist } = shoreInfo(w);
  const px = (v) => v / s; // css px → map units

  const lakes = new Path2D();
  let lx0 = Infinity, ly0 = Infinity, lx1 = -Infinity, ly1 = -Infinity; // the lakes' bounding box (map units)
  const deep = []; // [x, y, alpha] soft depth blobs in reservoirs
  const crests = new Path2D(), glints = new Path2D();
  let nLake = 0, nCrest = 0, nGlint = 0;
  const near = atLeast(lod, "near"), close = lod === "close";
  const K = grid.corners;
  for (const i of cells) {
    const wt = water[i];
    if (!wt) continue;
    const x = grid.cx(i), y = grid.cy(i);
    if (wt === WATER_LAKE) {
      // One colour for the whole lake (grown a little so no seam shows), darker toward the middle by soft blobs.
      lakes.moveTo(x + K[0][0] * 1.03, y + K[0][1] * 1.03);
      for (let k = 1; k < 6; k++) lakes.lineTo(x + K[k][0] * 1.03, y + K[k][1] * 1.03);
      lakes.closePath();
      nLake++;
      if (x < lx0) lx0 = x;
      if (x > lx1) lx1 = x;
      if (y < ly0) ly0 = y;
      if (y > ly1) ly1 = y;
      if (dist[i] >= 2) deep.push(x, y, dist[i] >= 3 ? 0.22 : 0.13);
    }
    if (near && dist[i] >= 2 && wt !== WATER_LAKE) {
      const nC = close ? (hash01(i, 301) < 0.3 ? 2 : 1) : 1;
      const p = close ? 0.62 : 0.42;
      for (let k = 0; k < nC; k++) {
        if (hash01(i, 302 + k) > p) continue;
        const cx = x + (hash01(i, 310 + k) - 0.5) * R * 1.0;
        const cy = y + (hash01(i, 320 + k) - 0.5) * R * 0.9;
        const wl = R * (wt === WATER_LAKE ? 0.16 : 0.24) * (0.75 + hash01(i, 330 + k) * 0.5);
        if (hash01(i, 340 + k) < 0.5) {
          crests.moveTo(cx - wl / 2, cy + wl * 0.06);
          crests.quadraticCurveTo(cx, cy - wl * 0.28, cx + wl / 2, cy + wl * 0.06);
        } else {
          crests.moveTo(cx - wl / 2, cy);
          crests.quadraticCurveTo(cx - wl / 4, cy - wl * 0.2, cx, cy);
          crests.quadraticCurveTo(cx + wl / 4, cy - wl * 0.2, cx + wl / 2, cy);
        }
        nCrest++;
      }
    }
    if (close && hash01(i, 350) < (wt === WATER_LAKE ? 0.22 : 0.1)) {
      const gx = x + (hash01(i, 351) - 0.5) * R * 0.9, gy = y + (hash01(i, 352) - 0.5) * R * 0.8;
      const gr = px(2.2 + hash01(i, 353) * 1.6);
      // a four-pointed sparkle
      glints.moveTo(gx - gr, gy);
      glints.quadraticCurveTo(gx, gy, gx, gy - gr * 0.7);
      glints.quadraticCurveTo(gx, gy, gx + gr, gy);
      glints.quadraticCurveTo(gx, gy, gx, gy + gr * 0.7);
      glints.quadraticCurveTo(gx, gy, gx - gr, gy);
      nGlint++;
    }
  }

  if (nLake) {
    ctx.fillStyle = LAKE_CSS;
    ctx.fill(lakes);
    // The sea's mottle again over the reservoirs (it was painted over), but not its wave marks: the water is still.
    if (patterns && patterns.ctx === ctx) {
      ctx.save();
      ctx.clip(lakes);
      const m = ctx.getTransform();
      // the lakes' bounding box in device pixels, within the canvas
      const p0 = m.transformPoint({ x: lx0 - R, y: ly0 - R }), p1 = m.transformPoint({ x: lx1 + R, y: ly1 + R });
      const bx0 = Math.max(0, Math.floor(Math.min(p0.x, p1.x))), by0 = Math.max(0, Math.floor(Math.min(p0.y, p1.y)));
      const bx1 = Math.min(ctx.canvas.width, Math.ceil(Math.max(p0.x, p1.x))), by1 = Math.min(ctx.canvas.height, Math.ceil(Math.max(p0.y, p1.y)));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 0.8;
      ctx.fillStyle = patterns.mottle;
      if (bx1 > bx0 && by1 > by0) ctx.fillRect(bx0, by0, bx1 - bx0, by1 - by0);
      ctx.setTransform(m);
      ctx.restore();
    }
  }
  if (deep.length) {
    const spr = blobSprite(R * deviceScale(ctx));
    for (let k = 0; k < deep.length; k += 3) {
      ctx.globalAlpha = deep[k + 2];
      drawSprite(ctx, spr, deep[k], deep[k + 1], R);
    }
    ctx.globalAlpha = 1;
  }
  if (nCrest) {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const lw = Math.min(px(close ? 1.5 : 1.15), R * 0.04);
    ctx.save();
    ctx.translate(0, px(1.1));
    ctx.strokeStyle = "rgba(3,20,38,.32)";
    ctx.lineWidth = lw * 1.2;
    ctx.stroke(crests);
    ctx.restore();
    ctx.strokeStyle = "rgba(210,246,242,.42)";
    ctx.lineWidth = lw;
    ctx.stroke(crests);
  }
  if (nGlint) {
    ctx.fillStyle = "rgba(240,250,255,.75)";
    ctx.fill(glints);
  }
}

/** A soft round darkening, 1.6 R in radius (in R units), for lake depth. Low resolution is plenty. */
function blobSprite(devPerR) {
  const upx = bucketPx(devPerR, { min: 4, max: 48 });
  return getSprite("water:depth-blob", upx, { x0: -1.6, y0: -1.6, x1: 1.6, y1: 1.6 }, (g) => {
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1.6);
    gr.addColorStop(0, "rgba(10,48,52,1)");
    gr.addColorStop(0.45, "rgba(10,48,52,.6)");
    gr.addColorStop(1, "rgba(10,48,52,0)");
    g.fillStyle = gr;
    g.fillRect(-1.6, -1.6, 3.2, 3.2);
  });
}

// --- shore geometry (cached per world) ----------------------------------------------------------------------------
// Every water/land boundary of the hex grid, chained into closed loops. Cells beyond the grid count as water, so
// every loop closes, and at every hex corner exactly 0 or 2 boundary edges meet, so the chaining is unambiguous.
// Each loop runs with the water on its RIGHT (corners go clockwise on screen around a water cell).
// The smoothed shoreline is the polygon through the edge MIDPOINTS (a hex zigzag becomes a straight line), rounded
// by Chaikin corner cutting; it stays within ~0.3 R of the hex boundary. The smoothed water region is the even-odd
// fill of a rectangle around the whole grid plus every loop (each loop flips water ↔ land).

const CHAIKIN_ITERS = 3; // corner-cutting rounds where a hex is big; fewer where it is small (chaikinFor)
/** Smoothing rounds for a hex radius in css px: 3 (8 points per hex edge) from 34 px, 2 from 14 px, 1 below. */
const chaikinFor = (Rpx) => (Rpx >= 34 ? CHAIKIN_ITERS : Rpx >= 14 ? 2 : 1);
const CHUNK = 48; // smoothed points per stroke chunk (for culling to the view)
// Point attributes: lake shore; grid edge (not a real shore, never stroked); then what the sea meets: a sea wall
// (built land, roads, reclaimed sand), a mangrove or marsh fringe, a beach. A sea edge with none of them is natural
// sandy coast.
const A_LAKE = 1, A_VIRTUAL = 2, A_WALL = 4, A_MANGROVE = 8, A_BEACH = 16;

/** What the sea meets at land cell j (an A_* bit, or 0 for natural sandy coast). */
function shoreKind(w, j) {
  const lu = w.landuse ? w.landuse[j] | 0 : 0, cv = w.cover ? w.cover[j] : 0;
  if (lu === LANDUSE.BEACH) return A_BEACH;
  if (cv === COVER.MANGROVE || (cv === COVER.WETLAND && !BUILT_LANDUSE.has(lu))) return A_MANGROVE;
  if (BUILT_LANDUSE.has(lu) || lu === LANDUSE.ROAD || lu === LANDUSE.WATERBODY || cv === COVER.URBAN || cv === COVER.BARREN) return A_WALL;
  return 0;
}

function baseShore(w) {
  const { grid, water } = w;
  const n = grid.size, K = grid.corners, R = grid.R;
  const wMask = new Uint8Array(n); // water cell: bit d = land neighbour in direction d
  const lMask = new Uint8Array(n); // land cell: bit d = water neighbour in direction d
  const ex0 = [], ey0 = [], ex1 = [], ey1 = [], eAttr = [];
  const out = new Map(); // packed integer vertex key → the edge leaving it
  const key = (x, y) => Math.round(x * 16) * 2097152 + Math.round(y * 16);
  const addEdge = (ax, ay, bx, by, attr) => {
    out.set(key(ax, ay), ex0.length);
    ex0.push(ax); ey0.push(ay); ex1.push(bx); ey1.push(by); eAttr.push(attr);
  };
  let xMin = Infinity, yMin = Infinity, xMax = -Infinity, yMax = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = grid.cx(i), y = grid.cy(i);
    if (x < xMin) xMin = x;
    if (x > xMax) xMax = x;
    if (y < yMin) yMin = y;
    if (y > yMax) yMax = y;
    for (let d = 0; d < 6; d++) {
      const j = grid.neighbour(i, d);
      const a = K[d], b = K[(d + 1) % 6];
      if (water[i]) {
        if (j < 0 || water[j]) continue;
        wMask[i] |= 1 << d;
        addEdge(x + a[0], y + a[1], x + b[0], y + b[1], water[i] === WATER_LAKE ? A_LAKE : shoreKind(w, j));
      } else if (j < 0) {
        addEdge(x + b[0], y + b[1], x + a[0], y + a[1], A_VIRTUAL); // reversed: the (virtual) water is outside
      } else if (water[j]) {
        lMask[i] |= 1 << d;
      }
    }
  }
  const rawLoops = [];
  const used = new Uint8Array(ex0.length);
  for (let e0 = 0; e0 < ex0.length; e0++) {
    if (used[e0]) continue;
    const es = [];
    for (let e = e0; e != null && !used[e]; e = out.get(key(ex1[e], ey1[e]))) {
      used[e] = 1;
      es.push(e);
    }
    if (es.length < 3) continue;
    const m0 = es.length;
    const xs = new Float64Array(m0), ys = new Float64Array(m0), at = new Uint8Array(m0);
    for (let k = 0; k < m0; k++) {
      const e = es[k];
      xs[k] = (ex0[e] + ex1[e]) * 0.5;
      ys[k] = (ey0[e] + ey1[e]) * 0.5;
      at[k] = eAttr[e];
    }
    rawLoops.push({ xs, ys, at });
  }
  const pad = 6 * R;
  const rect = [xMin - pad, yMin - pad, xMax - xMin + 2 * pad, yMax - yMin + 2 * pad];
  return { wMask, lMask, rawLoops, rect };
}

const geomCache = new WeakMap(); // world → Map(smoothing rounds → geometry)
function shoreGeom(w, iters = CHAIKIN_ITERS) {
  let byIters = geomCache.get(w);
  if (!byIters || byIters.water !== w.water) {
    byIters = new Map();
    byIters.water = w.water;
    byIters.base = null;
    geomCache.set(w, byIters);
  }
  let G = byIters.get(iters);
  if (G) return G;
  if (!byIters.base) byIters.base = baseShore(w);
  const { wMask, lMask, rawLoops, rect } = byIters.base;

  const loops = [], chunks = [];
  for (const raw of rawLoops) {
    let xs = raw.xs, ys = raw.ys, at = raw.at;
    for (let it = 0; it < iters; it++) {
      const m = xs.length;
      const nx = new Float64Array(2 * m), ny = new Float64Array(2 * m), na = new Uint8Array(2 * m);
      for (let k = 0; k < m; k++) {
        const k1 = (k + 1) % m;
        const xk = xs[k], yk = ys[k], x1 = xs[k1], y1 = ys[k1];
        nx[2 * k] = 0.75 * xk + 0.25 * x1;
        ny[2 * k] = 0.75 * yk + 0.25 * y1;
        nx[2 * k + 1] = 0.25 * xk + 0.75 * x1;
        ny[2 * k + 1] = 0.25 * yk + 0.75 * y1;
        na[2 * k] = at[k];
        na[2 * k + 1] = at[k1];
      }
      xs = nx; ys = ny; at = na;
    }
    const m = xs.length;
    const loopPath = new Path2D();
    loopPath.moveTo(xs[0], ys[0]);
    for (let k = 1; k < m; k++) loopPath.lineTo(xs[k], ys[k]);
    loopPath.closePath();
    const L = {
      x: xs, y: ys, at, path: loopPath,
      nx: new Float64Array(m), ny: new Float64Array(m), bbox: bboxOf(xs, ys, 0, m),
    };
    // Water-side unit normals: right of the direction of travel, (-ty, tx) with y down.
    for (let k = 0; k < m; k++) {
      const a = (k + m - 1) % m, b = (k + 1) % m;
      const tx = xs[b] - xs[a], ty = ys[b] - ys[a];
      const tl = Math.hypot(tx, ty) || 1;
      L.nx[k] = -ty / tl;
      L.ny[k] = tx / tl;
    }
    loops.push(L);
    // Chunks: runs of one attribute, at most CHUNK points, each sharing its last point with the next.
    let s = 0;
    for (let k = 1; k <= m; k++) {
      if (k < m && at[k] === at[s] && k - s < CHUNK) continue;
      const ix = new Int32Array(k - s + 1);
      let cx0 = Infinity, cy0 = Infinity, cx1 = -Infinity, cy1 = -Infinity;
      for (let q = s; q <= k; q++) {
        const idx = q % m;
        ix[q - s] = idx;
        const px = xs[idx], py = ys[idx];
        if (px < cx0) cx0 = px;
        if (px > cx1) cx1 = px;
        if (py < cy0) cy0 = py;
        if (py > cy1) cy1 = py;
      }
      chunks.push({ L, ix, attr: at[s], bbox: [cx0, cy0, cx1, cy1] });
      s = k;
    }
  }

  // The smoothed water region (even-odd): a rectangle well beyond the grid plus every loop. Adding the rectangle
  // a second time flips the parity, which gives the smoothed land region.
  const waterRegion = new Path2D();
  waterRegion.rect(...rect);
  for (const L of loops) waterRegion.addPath(L.path);
  const landRegion = new Path2D(waterRegion);
  landRegion.rect(...rect);

  G = { water: w.water, wMask, lMask, loops, chunks, rect, waterRegion, landRegion };
  byIters.set(iters, G);
  return G;
}

/** Build view-culled even-odd water/land clip regions (loops disjoint from `view` cannot enclose any pixel of `view`). */
function viewShoreClips(G, view, pad) {
  if (!view) return { water: G.waterRegion, land: G.landRegion };
  let skipped = 0;
  for (const L of G.loops) if (outside(L.bbox, view, pad)) skipped++;
  if (!skipped) return { water: G.waterRegion, land: G.landRegion };
  const water = new Path2D();
  water.rect(...G.rect);
  for (const L of G.loops) {
    if (!outside(L.bbox, view, pad)) water.addPath(L.path);
  }
  const land = new Path2D(water);
  land.rect(...G.rect);
  return { water, land };
}

function bboxOf(xs, ys, a, b) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let k = a; k < b; k++) {
    if (xs[k] < x0) x0 = xs[k];
    if (xs[k] > x1) x1 = xs[k];
    if (ys[k] < y0) y0 = ys[k];
    if (ys[k] > y1) y1 = ys[k];
  }
  return [x0, y0, x1, y1];
}

const outside = (bb, view, pad) => bb[2] < view[0] - pad || bb[0] > view[2] + pad || bb[3] < view[1] - pad || bb[1] > view[3] + pad;

/** Add a chunk's points to path P, pushed `off` map units toward the water. */
function traceChunk(P, c, off = 0) {
  const { L, ix } = c;
  for (let k = 0; k < ix.length; k++) {
    const q = ix[k];
    const x = L.x[q] + L.nx[q] * off, y = L.y[q] + L.ny[q] * off;
    k ? P.lineTo(x, y) : P.moveTo(x, y);
  }
}

/** The fill used for a water cell's colour next to the shore (lakes use the lake colour, see drawWaterGlyphs). */
const waterFill = (w, j) => (w.water[j] === WATER_LAKE ? LAKE_CSS : w.colors[j]);

// --- shore: smoothed shoreline, shallows, foam, sand, surf ----------------------------------------------------------

/** The smoothed shore, drawn AFTER the land tiles (world transform):
 *   1. the corner lobes: where the smooth shoreline cuts into a land hex it is filled with the neighbouring water
 *      colour, and where it cuts into a water hex with the neighbouring land colour (the hex steps disappear)
 *   2. on the water side (clipped to the smoothed water region): turquoise shallows, a foam rim, a crisp waterline;
 *      lakes get a bright shoreline highlight; near+: broken surf lines parallel to the shore; close: lake ripples
 *   3. on the land side: a thin sandy beach rim
 *  `cells` limits the lobes to those cells (strokes are culled by the view); lens: lobes and a quiet waterline only.
 *  map.js does not need to call this: drawWater() queues it and the next drawRivers() for the same world draws it
 *  first (rivers then run over it). Calling it yourself (e.g. right after the land tiles) clears the queue. */
export function drawShore(ctx, w, cells, opts = {}) {
  pendingShore = null;
  const { grid, water } = w;
  if (!w.colors) return;
  const R = grid.R;
  const s = opts.s ?? 1;
  const Rpx = opts.Rpx ?? R * s;
  const lod = opts.lod ?? lodFor(Rpx);
  const lens = !!opts.lens;
  const lap = lapper(ctx, opts);
  const G = shoreGeom(w, chaikinFor(Rpx));
  lap("shore:geometry");
  if (!G.loops.length) return;
  cells = cells ?? allCells(w);
  const px = (v) => v / s;
  const near = atLeast(lod, "near"), close = lod === "close";
  const K = grid.corners;
  let view = visibleRect(ctx);
  if (opts.clipBounds) {
    const cb = opts.clipBounds;
    view = view
      ? [Math.max(view[0], cb[0]), Math.max(view[1], cb[1]), Math.min(view[2], cb[2]), Math.min(view[3], cb[3])]
      : cb;
  }

  // 1. Lobes: wedges (cell centre → shore edge) in the neighbour's colour, filled below with the side they belong to
  // (toLand under the land clip, toWater under the water clip), so each side of the shoreline is clipped only once.
  const toLand = new Map(), toWater = new Map();
  if (Rpx >= 4) {
    const gr = 1.03;
    const wedge = (map, colour, x, y, d) => {
      let P = map.get(colour);
      if (!P) map.set(colour, (P = new Path2D()));
      const a = K[d], b = K[(d + 1) % 6];
      P.moveTo(x, y);
      P.lineTo(x + a[0] * gr, y + a[1] * gr);
      P.lineTo(x + b[0] * gr, y + b[1] * gr);
      P.closePath();
    };
    for (const i of cells) {
      const m = water[i] ? G.wMask[i] : G.lMask[i];
      if (!m) continue;
      const x = grid.cx(i), y = grid.cy(i);
      for (let d = 0; d < 6; d++) {
        if (!(m & (1 << d))) continue;
        const j = grid.neighbour(i, d);
        if (water[i]) wedge(toLand, w.colors[j], x, y, d);
        else wedge(toWater, waterFill(w, j), x, y, d);
      }
    }
  }
  const fillLobes = (map) => {
    for (const [colour, P] of map) {
      ctx.fillStyle = colour;
      ctx.fill(P);
    }
  };
  lap("shore:lobes");

  // The visible shoreline by kind (natural, beach, wall, mangrove; reservoirs), plus the offset surf lines.
  const P = () => new Path2D();
  const sand = P(), beach = P(), wall = P(), mang = P(), lake = P();
  const surf1 = P(), surf2 = P(), ripple = P();
  let nSand = 0, nBeach = 0, nWall = 0, nMang = 0, nLake = 0;
  const padV = R * 1.5;
  for (const c of G.chunks) {
    if (c.attr & A_VIRTUAL) continue;
    if (view && outside(c.bbox, view, padV)) continue;
    if (lens) {
      traceChunk(sand, c);
      nSand++;
      continue;
    }
    if (c.attr & A_LAKE) {
      traceChunk(lake, c);
      nLake++;
      if (close) traceChunk(ripple, c, R * 0.15);
    } else if (c.attr & A_MANGROVE) {
      traceChunk(mang, c);
      nMang++;
    } else if (c.attr & A_WALL) {
      traceChunk(wall, c);
      nWall++;
      if (close) traceChunk(surf1, c, R * 0.12);
    } else {
      traceChunk(c.attr & A_BEACH ? beach : sand, c);
      c.attr & A_BEACH ? nBeach++ : nSand++;
      if (near) {
        traceChunk(surf1, c, R * 0.17);
        if (close) traceChunk(surf2, c, R * 0.34);
      }
    }
  }
  const nSea = nSand + nBeach + nWall + nMang;
  if (!nSea && !nLake && !toWater.size && !toLand.size) {
    lap("shore:water");
    lap("shore:land");
    return;
  }
  const clips = viewShoreClips(G, view, R * 2.5);
  ctx.lineCap = "round";
  ctx.lineJoin = "bevel";
  const stroke = (path, style, width) => {
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.stroke(path);
  };

  // 2. Water side. Strokes are centred on the shoreline and clipped, so each width shows by half.
  if (toWater.size || nSea || nLake) {
    ctx.save();
    ctx.clip(clips.water, "evenodd");
    fillLobes(toWater);
    if (!nSea && !nLake) {
      ctx.restore();
      if (toLand.size) {
        ctx.save();
        ctx.clip(clips.land, "evenodd");
        fillLobes(toLand);
        ctx.restore();
      }
      lap("shore:water");
      lap("shore:land");
      return;
    }
    if (lens) {
      if (nSand) stroke(sand, "rgba(225,240,245,.45)", px(2.2));
      ctx.restore();
      if (toLand.size) {
        ctx.save();
        ctx.clip(clips.land, "evenodd");
        fillLobes(toLand);
        ctx.restore();
      }
      return;
    }
    // Shallows: turquoise, strongest against the land (widest off beaches, narrow at the sea walls), then foam and a
    // crisp waterline. Mangroves meet muddy olive shallows with no foam. Below 28 px the four bands merge to two (and
    // narrow sea walls use one combined shallow wash) with the same total tint.
    const BANDS = Rpx < 28
      ? [[1.75, "rgba(66,196,192,.13)"], [0.72, "rgba(108,222,208,.2)"]]
      : [[2.1, "rgba(60,190,190,.06)"], [1.4, "rgba(70,198,192,.08)"], [0.9, "rgba(88,212,200,.1)"], [0.5, "rgba(128,230,214,.13)"]];
    const shallows = (path, k) => {
      for (const [f, style] of BANDS) stroke(path, style, Math.max(R * f * k, px(4)));
    };
    if (nSand) {
      shallows(sand, 1);
      stroke(sand, "rgba(228,248,244,.26)", Math.max(R * 0.22, px(3)));
      stroke(sand, "rgba(244,254,250,.64)", Math.max(R * 0.075, px(2)));
    }
    if (nBeach) {
      shallows(beach, 1.2);
      stroke(beach, "rgba(232,250,246,.32)", Math.max(R * 0.3, px(3.5)));
      stroke(beach, "rgba(248,255,252,.75)", Math.max(R * 0.09, px(2.2)));
    }
    if (nWall) {
      if (Rpx < 28) stroke(wall, "rgba(84,208,200,.24)", Math.max(R * 0.95, px(4)));
      else shallows(wall, 0.6);
      stroke(wall, "rgba(232,246,246,.4)", Math.max(R * 0.06, px(1.8)));
    }
    const far = Rpx < 18;
    if (nMang) {
      if (far) stroke(mang, "rgba(100,122,84,.32)", Math.max(R * 0.7, px(5)));
      else {
        stroke(mang, "rgba(96,124,86,.2)", Math.max(R * 0.9, px(5)));
        stroke(mang, "rgba(104,120,80,.22)", Math.max(R * 0.4, px(4)));
      }
      stroke(mang, "rgba(60,74,48,.35)", Math.max(R * 0.08, px(2)));
    }
    if (nLake) {
      // Reservoirs: a band of reflected forest inside the waterline, then a pale, still edge.
      if (far) stroke(lake, "rgba(16,58,40,.42)", Math.max(R * 0.45, px(4)));
      else {
        stroke(lake, "rgba(14,52,36,.3)", Math.max(R * 0.6, px(5)));
        stroke(lake, "rgba(20,64,42,.25)", Math.max(R * 0.26, px(3)));
      }
      stroke(lake, "rgba(214,236,226,.55)", Math.max(R * 0.055, px(1.8)));
    }
    if (near && (nSand || nBeach || nWall)) {
      ctx.setLineDash([R * 0.55, R * 0.24]);
      ctx.lineDashOffset = 0;
      stroke(surf1, "rgba(235,252,250,.4)", Math.min(px(close ? 1.6 : 1.2), R * 0.05));
      if (close) {
        ctx.setLineDash([R * 0.32, R * 0.45]);
        ctx.lineDashOffset = R * 0.2;
        stroke(surf2, "rgba(225,248,246,.22)", px(1.3));
      }
      ctx.setLineDash([]);
    }
    if (close && nLake) {
      ctx.setLineDash([R * 0.3, R * 0.3]);
      stroke(ripple, "rgba(200,230,222,.2)", px(1.1));
      ctx.setLineDash([]);
    }
    ctx.restore();
  }
  lap("shore:water");

  // 3. Land side: a sandy rim on natural coast (wider and brighter on beaches), a grey stone sea wall on built land, a
  // dark mangrove fringe, and a pale grassy edge on reservoirs.
  if (toLand.size || nSea || nLake) {
    ctx.save();
    ctx.clip(clips.land, "evenodd");
    fillLobes(toLand);
    if (nSand) {
      stroke(sand, "rgba(226,212,160,.55)", Math.max(R * 0.13, px(2.6)));
      if (Rpx >= 16) stroke(sand, "rgba(246,236,196,.5)", Math.max(R * 0.05, px(1.4)));
    }
    if (nBeach) {
      stroke(beach, "rgba(236,222,176,.7)", Math.max(R * 0.22, px(3)));
      stroke(beach, "rgba(250,242,210,.7)", Math.max(R * 0.07, px(1.6)));
    }
    if (nWall) {
      stroke(wall, "rgba(70,70,66,.55)", Math.max(R * 0.1, px(2.6)));
      stroke(wall, "rgba(182,180,170,.95)", Math.max(R * 0.07, px(1.9)));
      if (Rpx >= 24) stroke(wall, "rgba(222,220,210,.8)", Math.max(R * 0.025, px(1))); // the wall's lit top, zoomed in
    }
    if (nMang) {
      stroke(mang, "rgba(30,56,28,.55)", Math.max(R * 0.3, px(4)));
      stroke(mang, "rgba(44,76,36,.8)", Math.max(R * 0.14, px(2.6)));
      if (near) {
        ctx.setLineDash([R * 0.05, R * 0.07]);
        stroke(mang, "rgba(70,104,50,.9)", Math.max(R * 0.09, px(2)));
        ctx.setLineDash([]);
      }
    }
    if (nLake) stroke(lake, "rgba(196,206,160,.42)", Math.max(R * 0.08, px(2.2)));
    ctx.restore();
  }
  lap("shore:land");
}

/** The smoothed water and land regions as Path2D in map units; fill or clip them with "evenodd". Lets other layers
 *  follow the smoothed coast, e.g. ctx.clip(shoreRegions(w).land, "evenodd") around the state border bands. */
export function shoreRegions(w) {
  const G = shoreGeom(w);
  return { water: G.waterRegion, land: G.landRegion };
}

/** Older name of the shore pass (it used to stroke the hex edges before the land); same as drawShore(). */
export const drawCoastFoam = (ctx, w, opts = {}) => drawShore(ctx, w, opts.cells, opts);

// --- rivers ------------------------------------------------------------------------------------------------------
// Each river is drawn as a filled ribbon whose width grows from source to mouth (the end that lies lower, or in
// water), over a darker bank ribbon, with a lighter centre line on top. Rivers outside the canvas are skipped.

const riverCache = new WeakMap(); // rivers array -> prepared [{pts (source → mouth), cum, len, bbox, rank}]

function prepRivers(w) {
  const rivers = w.raw?.rivers || [];
  let prep = riverCache.get(rivers);
  if (prep) return prep;
  const grid = w.grid, elev = w.raw?.elev, water = w.water;
  const height = (x, y) => {
    if (!grid || !elev) return null;
    const c = grid.cellAt(x, y);
    if (c < 0) return null;
    return water && water[c] ? -1e4 : elev[c];
  };
  prep = [];
  for (const rv of rivers) {
    let p = rv.pts;
    if (!p || p.length < 4) continue;
    const n = p.length;
    // pts run in either direction in world.json; make them run source → mouth.
    const h0 = height(p[0], p[1]), h1 = height(p[n - 2], p[n - 1]);
    if (h0 != null && h1 != null && h0 < h1) {
      const q = [];
      for (let k = n - 2; k >= 0; k -= 2) q.push(p[k], p[k + 1]);
      p = q;
    }
    const cum = new Float64Array(n / 2);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let k = 0; k < n; k += 2) {
      if (k) cum[k / 2] = cum[k / 2 - 1] + Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]);
      x0 = Math.min(x0, p[k]); x1 = Math.max(x1, p[k]);
      y0 = Math.min(y0, p[k + 1]); y1 = Math.max(y1, p[k + 1]);
    }
    prep.push({ pts: p, cum, len: cum[cum.length - 1], bbox: [x0, y0, x1, y1], rank: rv.rank });
  }
  riverCache.set(rivers, prep);
  return prep;
}

/** The world rectangle the canvas shows under ctx's current (axis-aligned) transform, or null if unknown. */
function visibleRect(ctx) {
  if (!ctx.getTransform || !ctx.canvas) return null;
  const m = ctx.getTransform();
  if (!m.a || !m.d || m.b || m.c) return null;
  const xa = -m.e / m.a, xb = (ctx.canvas.width - m.e) / m.a;
  const ya = -m.f / m.d, yb = (ctx.canvas.height - m.f) / m.d;
  return [Math.min(xa, xb), Math.min(ya, yb), Math.max(xa, xb), Math.max(ya, yb)];
}

/** Add a ribbon around polyline p (flat x,y pairs) to path P; halfWidth(k) gives the half width at vertex k. */
function ribbon(P, p, halfWidth) {
  const n = p.length / 2;
  const L = new Float64Array(n * 2), Rr = new Float64Array(n * 2);
  for (let k = 0; k < n; k++) {
    const i0 = Math.max(0, k - 1) * 2, i1 = Math.min(n - 1, k + 1) * 2;
    let dx = p[i1] - p[i0], dy = p[i1 + 1] - p[i0 + 1];
    const dl = Math.hypot(dx, dy) || 1;
    dx /= dl; dy /= dl;
    // Miter: divide by the cosine between the vertex normal and the outgoing segment's normal (capped).
    let miter = 1;
    if (k > 0 && k < n - 1) {
      let sx = p[k * 2 + 2] - p[k * 2], sy = p[k * 2 + 3] - p[k * 2 + 1];
      const sl = Math.hypot(sx, sy) || 1;
      sx /= sl; sy /= sl;
      miter = 1 / Math.max(0.55, dx * sx + dy * sy);
    }
    const hw = halfWidth(k) * miter;
    L[k * 2] = p[k * 2] - dy * hw; L[k * 2 + 1] = p[k * 2 + 1] + dx * hw;
    Rr[k * 2] = p[k * 2] + dy * hw; Rr[k * 2 + 1] = p[k * 2 + 1] - dx * hw;
  }
  P.moveTo(L[0], L[1]);
  for (let k = 1; k < n; k++) P.lineTo(L[k * 2], L[k * 2 + 1]);
  // Round-ish mouth: go through a point just past the end.
  const e = (n - 1) * 2;
  const ex = p[e] - p[Math.max(0, e - 2)], ey = p[e + 1] - p[Math.max(1, e - 1)];
  const el = Math.hypot(ex, ey) || 1;
  const hwEnd = halfWidth(n - 1);
  P.lineTo(p[e] + (ex / el) * hwEnd * 0.8, p[e + 1] + (ey / el) * hwEnd * 0.8);
  for (let k = n - 1; k >= 0; k--) P.lineTo(Rr[k * 2], Rr[k * 2 + 1]);
  P.closePath();
}

// Real width (m) of a river or canal by rank: Kallang River and the Singapore River's mouths, down to monsoon drains.
const RIVER_M = [90, 70, 55, 45, 36, 30, 25, 20];

export function drawRivers(ctx, w, { s, Rpx, lod, lens = false, clipBounds = null }) {
  const R = w.grid?.R ?? (Rpx && s ? Rpx / s : 25);
  Rpx = Rpx ?? R * s;
  lod = lod ?? lodFor(Rpx);
  // The shore queued by drawWater() goes first: it must follow the land tiles, and the rivers run over it.
  if (pendingShore && pendingShore.w === w) {
    const q = pendingShore;
    drawShore(ctx, w, q.cells, { ...q.opts, s, Rpx, lod, lens, clipBounds });
  }
  const rivers = prepRivers(w);
  let view = visibleRect(ctx);
  if (clipBounds) {
    view = view
      ? [Math.max(view[0], clipBounds[0]), Math.max(view[1], clipBounds[1]), Math.min(view[2], clipBounds[2]), Math.min(view[3], clipBounds[3])]
      : clipBounds;
  }
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // Mouth width in css px by rank (1 = biggest), never wider than a good part of a hex. Where a map unit is a few
  // metres (Singapore: 10 m), rivers and canals also get their real width once zoomed in (about 90 m for rank 1).
  const unitM = w.unitM ?? w.raw?.unit_m ?? 1000;
  const realPx = (rank) => (unitM < 100 ? (RIVER_M[Math.min(RIVER_M.length - 1, Math.max(0, (rank | 0) - 1))] / unitM) * s : 0);
  const mouthPx = (rank) => Math.min(Math.max(0.8, (10 - rank) * 0.24 * Math.sqrt(s / 0.25), realPx(rank)), Rpx * 0.34);
  const visible = (rv, padKm) =>
    !view || !(rv.bbox[2] < view[0] - padKm || rv.bbox[0] > view[2] + padKm || rv.bbox[3] < view[1] - padKm || rv.bbox[1] > view[3] + padKm);

  if (lens) {
    // Lens views: one quiet constant-width line, so the rivers orient without competing with the data.
    ctx.strokeStyle = "rgba(120,170,210,.45)";
    for (const rv of rivers) {
      if (!visible(rv, 10)) continue;
      ctx.lineWidth = mouthPx(rv.rank) * 0.8 / s;
      strokePolyline(ctx, rv.pts);
    }
    return;
  }

  // Each river gets its own ribbons: one path for all of them would cancel where two ribbons of opposite
  // winding overlap (confluences). Banks first, then the water, then the centre lines.
  const banks = [], bodies = [], centre = new Path2D();
  let nCentre = 0;
  const showCentre = atLeast(lod, "mid");
  for (const rv of rivers) {
    const Wm = mouthPx(rv.rank);
    if (!visible(rv, (Wm * 2) / s)) continue;
    const taper = Math.min(1, rv.len / 450); // short pieces keep their width
    const frac = (k) => 1 - taper * (1 - (0.32 + 0.68 * Math.sqrt(rv.len ? rv.cum[k] / rv.len : 1)));
    const hwPx = (k) => Math.max(0.35, (Wm * frac(k)) / 2);
    const body = new Path2D(), bank = new Path2D();
    ribbon(body, rv.pts, (k) => hwPx(k) / s);
    ribbon(bank, rv.pts, (k) => (hwPx(k) * 1.28 + 0.9) / s);
    bodies.push(body);
    banks.push(bank);
    if (showCentre && Wm >= 2.2) {
      // The centre line starts some way down, where the river has some width.
      const p = rv.pts;
      let started = false;
      for (let k = 0; k < p.length; k += 2) {
        if (rv.cum[k / 2] < rv.len * 0.3 * taper) continue;
        if (!started) { centre.moveTo(p[k], p[k + 1]); started = true; }
        else centre.lineTo(p[k], p[k + 1]);
      }
      nCentre++;
    }
  }
  ctx.fillStyle = "rgba(196,196,180,.6)"; // pale concrete or stone banks
  for (const P of banks) ctx.fill(P);
  ctx.fillStyle = "#3b8e9c";
  for (const P of bodies) ctx.fill(P);
  if (nCentre) {
    ctx.strokeStyle = "rgba(160,224,226,.5)";
    ctx.lineWidth = Math.max(0.6, Math.min(2.2, Rpx * 0.035)) / s;
    ctx.stroke(centre);
  }
}

function strokePolyline(ctx, p) {
  ctx.beginPath();
  ctx.moveTo(p[0], p[1]);
  for (let k = 2; k < p.length; k += 2) ctx.lineTo(p[k], p[k + 1]);
  ctx.stroke();
}

/** Stroke flat [x0, y0, x1, y1, ...] segment pairs in one path. */
export function strokeSegs(ctx, segs, style, width) {
  ctx.beginPath();
  for (let k = 0; k < segs.length; k += 4) {
    ctx.moveTo(segs[k], segs[k + 1]);
    ctx.lineTo(segs[k + 2], segs[k + 3]);
  }
  ctx.strokeStyle = style;
  ctx.lineWidth = width;
  ctx.stroke();
}
