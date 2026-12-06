// Derived, render-ready data computed once from world.json (+ lens colours on demand).
// Works with world.json v2 (water / relief / cover / pct / tables, plus Singapore's landuse / gpr / pop / hdb_units)
// and falls back to v1 (`terrain` codes). Missing arrays never break rendering: they read as "no data".
import { makeGrid, hash01 } from "./hex.js";
import { V1_TERRAIN, resolveTables, elevColor, OCEAN_DEEP, FOREST_LANDUSE, COVER_LANDUSE, isForestCover } from "./terrain.js";
import { css, mix, shade, desaturate, rampColor, parseHex, STATE_PALETTE } from "./color.js";

export const WATER = -1;
export const FOREIGN = -2;

// pct group → the cover id whose colour represents it (for blending mixed cells).
const PCT_COVER = { forest: 2, crop: 7, pasture: 6, grass: 5, shrub: 4, wetland: 8, developed: 9, mangrove: 12, bare: 10, barren: 10 };
const PCT_ENTRIES = Object.entries(PCT_COVER);

/** A per-cell array of the grid's length, or null (absent, or the wrong length). */
const cellArray = (a, n) => (Array.isArray(a) && a.length === n ? a : null);

/** world.json `pct` as 0..100 shares (usaciv's ints); 0..1 fractions are scaled up, other shapes dropped. */
function normalisePct(pct, n) {
  if (!pct || typeof pct !== "object") return null;
  const out = {};
  let max = 0, fractional = false;
  for (const [k, arr] of Object.entries(pct)) {
    if (!cellArray(arr, n)) continue;
    out[k] = arr;
    for (const v of arr) {
      if (v > max) max = v;
      if (v > 0 && v < 1) fractional = true;
    }
  }
  if (!Object.keys(out).length) return null;
  if (max <= 1 && fractional) for (const k of Object.keys(out)) out[k] = out[k].map((v) => (v == null ? v : v * 100));
  return out;
}

/** Hex steps from each water cell to the nearest land (1 = on the shore), capped at `cap`; 0 for land. */
function waterDistance(grid, water, cap = 8) {
  const n = grid.size;
  const dist = new Uint8Array(n);
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) {
    if (!water[i]) continue;
    for (let d = 0; d < 6; d++) {
      const j = grid.neighbour(i, d);
      if (j >= 0 && !water[j]) { dist[i] = 1; queue[qt++] = i; break; }
    }
  }
  while (qh < qt) {
    const i = queue[qh++];
    const nextStep = dist[i] + 1;
    if (nextStep > cap) continue;
    for (let d = 0; d < 6; d++) {
      const j = grid.neighbour(i, d);
      if (j >= 0 && water[j] && !dist[j]) { dist[j] = nextStep; queue[qt++] = j; }
    }
  }
  for (let i = 0; i < n; i++) if (water[i] && !dist[i]) dist[i] = cap;
  return dist;
}

function landCellsOf(owner) {
  const cells = [];
  for (let i = 0; i < owner.length; i++) if (owner[i] >= 0) cells.push(i);
  return cells;
}

export function prepareWorld(world, cities, extras = {}) {
  const grid = makeGrid(world.grid);
  const n = grid.size;
  const { owner, elev } = world;
  const v2 = Array.isArray(world.water);

  // Normalise to the v2 arrays whatever the file version.
  const water = v2 ? world.water : world.terrain.map((t) => V1_TERRAIN[t]?.water || 0);
  const relief = Array.isArray(world.relief) ? world.relief : (world.terrain || []).map((t) => V1_TERRAIN[t]?.relief || 0);
  const cover = Array.isArray(world.cover) ? world.cover : new Array(n).fill(0);
  const pct = normalisePct(world.pct, n);
  const tables = resolveTables(world.tables);
  // Singapore: the dominant MP2019 land use (0 = none), the gross plot ratio, residents and HDB flats per hex.
  const landuse = cellArray(world.landuse, n) || new Array(n).fill(0);
  const gpr = cellArray(world.gpr, n), pop = cellArray(world.pop, n), hdb_units = cellArray(world.hdb_units, n);

  // Hill-shading: light from the north-west, from neighbour elevation differences (m per map unit). Singapore's
  // units are 10 m and its hills low but steep for their size, so the gain is set to show a 40 m hill clearly
  // without turning the Bukit Timah massif black; usaciv's km units keep its old gain.
  const unitM = Number.isFinite(world.unit_m) && world.unit_m > 0 ? world.unit_m : 1000;
  const gain = unitM < 100 ? 0.1 : 0.03;
  const shadeK = new Float32Array(n);
  const e = (j, fallback) => (j < 0 || water[j] ? fallback : elev[j]);
  for (let i = 0; i < n; i++) {
    if (water[i]) continue;
    const z = elev[i];
    const dzx = e(grid.neighbour(i, 0), z) - e(grid.neighbour(i, 3), z);
    const north = (e(grid.neighbour(i, 4), z) + e(grid.neighbour(i, 5), z)) / 2;
    const south = (e(grid.neighbour(i, 1), z) + e(grid.neighbour(i, 2), z)) / 2;
    const illum = dzx / (2 * grid.W) + (south - north) / (3 * grid.R);
    shadeK[i] = Number.isFinite(illum) ? Math.max(-0.32, Math.min(0.32, illum * gain)) : 0;
  }

  // Region colours: greedy graph colouring so neighbours differ.
  const nStates = world.states.length;
  const adj = Array.from({ length: nStates }, () => new Set());
  for (let i = 0; i < n; i++) {
    if (owner[i] < 0) continue;
    for (let d = 0; d < 3; d++) {
      const j = grid.neighbour(i, d);
      if (j >= 0 && owner[j] >= 0 && owner[j] !== owner[i]) {
        adj[owner[i]].add(owner[j]);
        adj[owner[j]].add(owner[i]);
      }
    }
  }
  const stateColor = new Array(nStates);
  const order = [...Array(nStates).keys()].sort((a, b) => adj[b].size - adj[a].size);
  for (const s of order) {
    const used = new Set([...adj[s]].map((t) => stateColor[t]).filter(Boolean));
    let k = (s * 5) % STATE_PALETTE.length;
    for (let m = 0; m < STATE_PALETTE.length && used.has(STATE_PALETTE[k]); m++) k = (k + 1) % STATE_PALETTE.length;
    stateColor[s] = STATE_PALETTE[k];
  }

  // Border segments, grouped for batched drawing. coastLines also carry the water-side normal for foam.
  const nationLines = [], coastLines = [];
  for (let i = 0; i < n; i++) {
    const o = owner[i];
    if (o < 0) continue;
    const cx = grid.cx(i), cy = grid.cy(i);
    for (let d = 0; d < 6; d++) {
      const j = grid.neighbour(i, d);
      const oj = j < 0 ? WATER : owner[j];
      if (oj >= 0) continue;
      const [ax, ay] = grid.corners[d];
      const [bx, by] = grid.corners[(d + 1) % 6];
      if (oj === FOREIGN) nationLines.push(cx + ax, cy + ay, cx + bx, cy + by);
      else coastLines.push(cx + ax, cy + ay, cx + bx, cy + by);
    }
  }
  let lazyRegionBorders = null;
  function getRegionBorders() {
    if (lazyRegionBorders) return lazyRegionBorders;
    const bands = new Map();
    const stateLines = [];
    const INSET = 0.16;
    for (let i = 0; i < n; i++) {
      const o = owner[i];
      if (o < 0) continue;
      const cx = grid.cx(i), cy = grid.cy(i);
      for (let d = 0; d < 6; d++) {
        const j = grid.neighbour(i, d);
        const oj = j < 0 ? WATER : owner[j];
        if (oj === o) continue;
        const [ax, ay] = grid.corners[d];
        const [bx, by] = grid.corners[(d + 1) % 6];
        const x0 = cx + ax, y0 = cy + ay, x1 = cx + bx, y1 = cy + by;
        let b = bands.get(o);
        if (!b) { b = []; bands.set(o, b); }
        b.push(x0, y0, x1, y1, cx + ax * (1 - INSET), cy + ay * (1 - INSET), cx + bx * (1 - INSET), cy + by * (1 - INSET));
        if (oj >= 0 && j > i) stateLines.push(x0, y0, x1, y1);
      }
    }
    lazyRegionBorders = { bands, stateLines };
    return lazyRegionBorders;
  }
  // Foreign coasts too (for foam around Johor and Batam).
  const foreignCoast = [];
  for (let i = 0; i < n; i++) {
    if (owner[i] !== FOREIGN) continue;
    const cx = grid.cx(i), cy = grid.cy(i);
    for (let d = 0; d < 6; d++) {
      const j = grid.neighbour(i, d);
      if (j < 0 || owner[j] !== WATER) continue;
      const [ax, ay] = grid.corners[d];
      const [bx, by] = grid.corners[(d + 1) % 6];
      foreignCoast.push(cx + ax, cy + ay, cx + bx, cy + by);
    }
  }

  const cityByCell = new Map();
  for (const c of cities || []) if (c.cell != null && !cityByCell.has(c.cell)) cityByCell.set(c.cell, c);

  // Singapore land hexes in ascending cell order: lenses.json "land" arrays (and `counts`) are aligned with it.
  // landIndex[cell] = k (the hex's position in those arrays), or -1 off Singapore land.
  const landIndex = new Int32Array(n).fill(-1);
  const landCells = landCellsOf(owner);
  for (let k = 0; k < landCells.length; k++) landIndex[landCells[k]] = k;

  const prepared = {
    raw: world, version: v2 ? 2 : 1, grid, water, relief, cover, pct, tables, shadeK, stateColor,
    get bands() { return getRegionBorders().bands; },
    get stateLines() { return getRegionBorders().stateLines; },
    nationLines, coastLines, foreignCoast, cityByCell, coverRGB: null, stateLabels: null,
    resources: null, terrainColors: null, terrainCss: null, _terrainColorsRef: null, colors: null, rgb: null, dim: null,
    landuse, gpr, pop, hdb_units, unitM, landuseRGB: null, waterDist: waterDistance(grid, water),
    plannedHousing: new Set(Array.isArray(world.planned_housing) ? world.planned_housing : []),
    landIndex, landCells,
  };
  const rgbOf = (table) => table.reduce((a, t) => ((a[t.id] = safeHex(t.color)), a), []);
  prepared.coverRGB = rgbOf(tables.cover);
  prepared.waterRGB = rgbOf(tables.water);
  prepared.landuseRGB = rgbOf(tables.landuse);
  prepared.terrainColors = terrainColors(prepared);
  prepared.terrainCss = prepared.terrainColors.map(css);
  prepared._terrainColorsRef = prepared.terrainColors;
  prepared.stateLabels = computeStateLabels(prepared);
  prepared.resources = prepareResources(extras.resources);
  return prepared;
}

// cities.json `capital`: true for the one town that holds Parliament House (Downtown Core).
export const isCapital = (city) => !!city?.capital;

// --- lenses ---------------------------------------------------------------------------------------------------

/**
 * lenses.json stores each lens once per thing it describes (`by`: county | town | land | world, see
 * docs/contracts/lenses.md); the app works on usaciv's per-cell `values`. Returns a copy of the lens with
 *   values[cell]      the hex's value (a number, a category index, or null = no data; null off Singapore land)
 *   cellCounts[cell]  only for lenses with `counts` (hdb_price, private_price): the sales behind the hex's value
 * A lens that already has per-cell `values` (usaciv's shape) is returned as it is.
 */
export const NEW_ESTATE = "new-estates";
export const NEW_ESTATE_COLOR = "#8a63ca";

export function expandLens(lens, world, landCells) {
  if (!lens || Array.isArray(lens.values)) return lens;
  const { county, counties, states } = world;
  const cells = landCells ?? landCellsOf(world.owner);
  const n = county ? county.length : world.owner.length;
  const values = new Array(n).fill(null);
  const counts = Array.isArray(lens.counts) ? new Array(n).fill(null) : null;
  const estateCells = lens.new_estates ? new Uint8Array(n) : null;
  const cellZone = Array.isArray(lens.zone_of) && lens.zone_of.length === cells.length ? new Array(n).fill(null) : null;
  const by = lens.by;
  const data = lens.data ?? (by === "land" ? [] : {});
  const len = cells.length;
  if (by === "land") {
    for (let k = 0; k < len; k++) {
      const i = cells[k];
      let v = data[k];
      if (estateCells) {
        const c = counties[county[i]];
        if (c && Object.hasOwn(lens.new_estates, c.geoid)) { estateCells[i] = 1; v = null; }
      }
      values[i] = v ?? null;
      if (counts) counts[i] = lens.counts[k] ?? null;
      if (cellZone) cellZone[i] = lens.zone_of[k] ?? null;
    }
  } else if (by === "county") {
    for (let k = 0; k < len; k++) {
      const i = cells[k];
      const c = counties[county[i]];
      let v = c ? data[c.geoid] : null;
      if (estateCells && c && Object.hasOwn(lens.new_estates, c.geoid)) { estateCells[i] = 1; v = null; }
      values[i] = v ?? null;
      if (counts) counts[i] = lens.counts[k] ?? null;
      if (cellZone) cellZone[i] = lens.zone_of[k] ?? null;
    }
  } else if (by === "town") {
    for (let k = 0; k < len; k++) {
      const i = cells[k];
      const c = counties[county[i]];
      let v = c ? data[c.pa] : null;
      if (estateCells && c && Object.hasOwn(lens.new_estates, c.geoid)) { estateCells[i] = 1; v = null; }
      values[i] = v ?? null;
      if (counts) counts[i] = lens.counts[k] ?? null;
      if (cellZone) cellZone[i] = lens.zone_of[k] ?? null;
    }
  } else if (by === "world") {
    const idx = new Map((lens.categories || []).map((c, k) => [c.world_id, k]));
    const src = world[lens.world_key];
    for (let k = 0; k < len; k++) {
      const i = cells[k];
      let v = src ? idx.get(src[i]) : null;
      if (estateCells) {
        const c = counties[county[i]];
        if (c && Object.hasOwn(lens.new_estates, c.geoid)) { estateCells[i] = 1; v = null; }
      }
      values[i] = v ?? null;
      if (counts) counts[i] = lens.counts[k] ?? null;
      if (cellZone) cellZone[i] = lens.zone_of[k] ?? null;
    }
  } else if (by === "state") {
    const { owner } = world;
    for (let k = 0; k < len; k++) {
      const i = cells[k];
      const st = states?.[owner[i]];
      let v = st ? (data[st.abbr] ?? data[st.fips]) : null;
      if (estateCells) {
        const c = counties[county[i]];
        if (c && Object.hasOwn(lens.new_estates, c.geoid)) { estateCells[i] = 1; v = null; }
      }
      values[i] = v ?? null;
      if (counts) counts[i] = lens.counts[k] ?? null;
      if (cellZone) cellZone[i] = lens.zone_of[k] ?? null;
    }
  } else {
    for (let k = 0; k < len; k++) {
      const i = cells[k];
      const c = counties[county[i]];
      if (estateCells && c && Object.hasOwn(lens.new_estates, c.geoid)) estateCells[i] = 1;
      if (counts) counts[i] = lens.counts[k] ?? null;
    }
  }
  const out = { ...lens, values };
  if (counts) out.cellCounts = counts;
  if (estateCells) out.estateCells = estateCells;
  if (cellZone) out.cellZone = cellZone;
  return out;
}

// --- tile colours ---------------------------------------------------------------------------------------------

/** "#rrggbb" → [r, g, b], or null for a missing or malformed colour (so a bad table entry falls back). */
function safeHex(c) {
  return typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c) ? parseHex(c) : null;
}

/** The cell's flat colour before shading: its land use where one is set (forest cover wins on park, nature,
 *  cemetery, reserve and special-use land, as the art draws it), else its land cover, else an elevation ramp. */
function landRGB(w, i) {
  const { elev } = w.raw;
  const cv = w.cover[i], lu = w.landuse ? w.landuse[i] : 0;
  const coverCol = cv > 0 ? w.coverRGB[cv] : null;
  const natural = isForestCover(cv) || cv === 12 || cv === 8; // forest, mangrove or wetland
  const luCol = lu > 0 && w.landuseRGB ? w.landuseRGB[lu] : null;
  // Forest on open land is drawn as forest; reserve and special-use land that is built over (9) or bare (10) takes its
  // cover's colour, as the art draws it from mid zoom (hard standing, sand).
  const useLanduse = luCol && !(natural && coverCol && FOREST_LANDUSE.has(lu))
    && !(coverCol && COVER_LANDUSE.has(lu) && (cv === 9 || cv === 10));
  let c = useLanduse ? luCol : coverCol || elevColor(elev[i]);
  if ((useLanduse || coverCol) && w.pct) {
    // Blend a little of the cell's mixture, so an estate with 40% tree cover reads greener than a bare one.
    let tot = 0, r = 0, g = 0, b = 0;
    for (let k = 0; k < PCT_ENTRIES.length; k++) {
      const [key, id] = PCT_ENTRIES[k];
      const p = w.pct[key]?.[i] || 0;
      const col = w.coverRGB[id];
      if (!(p > 0) || !col) continue;
      tot += p; r += col[0] * p; g += col[1] * p; b += col[2] * p;
    }
    if (tot > 0) c = mix(c, [r / tot, g / tot, b / tot], useLanduse ? 0.22 : 0.3);
  }
  // Higher ground reads a little darker and deeper green (Singapore's hills are forested), never grey.
  const rel = w.relief[i];
  if (rel >= 2) c = shade(mix(c, [40, 84, 52], 0.12), -0.1);
  else if (rel === 1) c = shade(c, -0.05);
  return c;
}

/** The distance to the shore smoothed over each water cell's ring (two passes; land counts as 0, cells beyond the
 *  frame as the cell itself), so the sea's colour ramps across the straits without hex steps. */
function smoothWaterDist(grid, water, dist) {
  let a = Float32Array.from(dist);
  for (let pass = 0; pass < 2; pass++) {
    const b = new Float32Array(a.length);
    for (let i = 0; i < a.length; i++) {
      if (!water[i]) continue;
      let sum = a[i] * 2, n = 2;
      for (let d = 0; d < 6; d++) {
        const j = grid.neighbour(i, d);
        sum += j < 0 ? a[i] : water[j] ? a[j] : 0;
        n++;
      }
      b[i] = sum / n;
    }
    a = b;
  }
  return a;
}

function terrainRGB(w, i, seaDist) {
  const { elev, owner } = w.raw;
  const wt = w.water[i];
  if (wt) {
    if (wt === 3) return w.waterRGB[3] || [46, 106, 106];
    // Sea and coast on one ramp, so neighbouring hexes differ by little: turquoise shallows at the shore (coast
    // colour), the sea colour two or three hexes out, then deeper teal in the straits' channels (farther from land,
    // or deeper where the file has bathymetry, in metres below sea level).
    const coast = w.waterRGB[2] || [38, 134, 155], sea = w.waterRGB[1] || [29, 110, 132];
    const d = seaDist ? seaDist[i] : w.waterDist ? w.waterDist[i] : 3;
    const depth = Number.isFinite(elev[i]) && elev[i] < 0 ? -elev[i] : 0;
    let D = Math.max(d - 1, depth / 12);
    if (wt === 2) D = Math.min(D, 0.7); // the coastal shelf stays shallow-coloured
    if (D <= 2) return mix(coast, sea, D / 2);
    return mix(sea, OCEAN_DEEP, Math.min(0.85, (D - 2) * 0.2));
  }
  let c = landRGB(w, i);
  c = shade(c, (hash01(i, 7) - 0.5) * 0.08 + w.shadeK[i]);
  if (owner[i] === FOREIGN) c = mix(shade(desaturate(c, 0.6), -0.3), [70, 82, 96], 0.25); // foreign land, fogged
  return c;
}

/** Terrain-view colour ([r, g, b]) of every cell. Recompute (and re-apply the lens) after changing the cell
 *  arrays or w.shadeK of a prepared world, e.g. in the art gallery's synthetic worlds. */
export function terrainColors(w) {
  const rgb = [];
  const seaDist = w.waterDist ? smoothWaterDist(w.grid, w.water, w.waterDist) : null;
  for (let i = 0; i < w.grid.size; i++) rgb.push(terrainRGB(w, i, seaDist));
  return rgb;
}

const NO_DATA = parseHex("#55534d");
const ZERO_LOG_RGB = parseHex("#171c22");
const DIM_RGB = [36, 42, 52];
const ESTATE_RGB = parseHex(NEW_ESTATE_COLOR);
const worldLensState = new WeakMap();

export function lensScale(lens) {
  const [d0, d1] = lens.domain;
  if (lens.scale === "log") {
    const l0 = Math.log(d0), l1 = Math.log(d1);
    return (v) => (Math.log(Math.max(v, 1e-9)) - l0) / (l1 - l0);
  }
  return (v) => (v - d0) / (d1 - d0);
}

// Sets w.rgb / w.colors for the terrain view (lens = null) or a lens. `band` = [t0, t1] in normalised lens
// units (0..1 along the ramp): cells whose value falls outside it are dimmed, and w.dim[i] is set.
// When only the band changes, reuse a cell's previous result if its dimming state stays the same.
// A full lens selection always rereads the lens, including its values, colours and domain.
export function applyLens(w, lens, band = null, bandOnly = false) {
  const n = w.grid.size;
  const tc = w.terrainCss && w.terrainCss.length === n && w._terrainColorsRef === w.terrainColors ? w.terrainCss : null;
  const rgb = bandOnly ? w.rgb.slice() : new Array(n);
  const colors = bandOnly ? w.colors.slice() : new Array(n);
  const dim = band ? new Uint8Array(n) : null;
  if (!lens) {
    if (tc) {
      w.rgb = w.terrainColors.slice();
      w.dim = dim;
      w.colors = tc.slice();
      return;
    }
    for (let i = 0; i < n; i++) {
      rgb[i] = w.terrainColors[i];
      colors[i] = css(rgb[i]);
    }
  } else {
    let st = bandOnly ? worldLensState.get(w) : null;
    if (!st || st.lens !== lens) {
      const stops = lens.ramp.map(parseHex);
      const t = lensScale(lens);
      const tvs = new Array(n);
      const { owner } = w.raw;
      const isLog = lens.scale === "log";
      for (let i = 0; i < n; i++) {
        if (owner[i] < 0) continue;
        const v = lens.values[i];
        tvs[i] = v == null ? null : isLog && v === 0 ? -1 : t(v);
      }
      st = { lens, stops, tvs, isLog };
      worldLensState.set(w, st);
    }
    const { stops, tvs, isLog } = st;
    const { owner } = w.raw;
    const estateCells = lens.estateCells;
    if (bandOnly && Array.isArray(w.landCells)) {
      const cells = w.landCells;
      const prevDim = w.dim;
      for (let k = 0; k < cells.length; k++) {
        const i = cells[k];
        const v = lens.values[i];
        const isLogZero = isLog && v === 0;
        const tv = tvs[i];
        const estate = !!estateCells?.[i];
        const outside = band === NEW_ESTATE ? !estate : !!band && (tv == null || tv < band[0] || tv > band[1]);
        if (outside) dim[i] = 1;
        if (!!prevDim?.[i] === outside) continue;
        let c = estate ? ESTATE_RGB : tv == null ? NO_DATA : isLogZero ? ZERO_LOG_RGB : rampColor(stops, tv);
        if (outside) c = mix(desaturate(c, 0.92), DIM_RGB, 0.66);
        rgb[i] = shade(c, w.shadeK[i] * 0.6);
        colors[i] = css(rgb[i]);
      }
    } else {
      for (let i = 0; i < n; i++) {
        const base = w.terrainColors[i];
        if (owner[i] < 0) {
          if (!bandOnly) {
            if (w.water[i]) {
              rgb[i] = base;
              colors[i] = tc ? tc[i] : css(base);
            } else {
              rgb[i] = shade(desaturate(base, 0.7), -0.2);
              colors[i] = css(rgb[i]);
            }
          }
          continue;
        }
        const v = lens.values[i];
        const isLogZero = isLog && v === 0;
        const tv = tvs[i];
        const estate = !!estateCells?.[i];
        const outside = band === NEW_ESTATE ? !estate : !!band && (tv == null || tv < band[0] || tv > band[1]);
        if (outside) dim[i] = 1;
        if (bandOnly && !!w.dim?.[i] === outside) continue;
        let c = estate ? ESTATE_RGB : tv == null ? NO_DATA : isLogZero ? ZERO_LOG_RGB : rampColor(stops, tv);
        if (outside) {
          // Out of band: mostly grey, pushed toward a cool slate so it recedes like fog rather than turning muddy.
          c = mix(desaturate(c, 0.92), DIM_RGB, 0.66);
        }
        rgb[i] = shade(c, w.shadeK[i] * 0.6);
        colors[i] = css(rgb[i]);
      }
    }
  }
  w.rgb = rgb;
  w.dim = dim;
  w.colors = colors;
}

// --- state labels ---------------------------------------------------------------------------------------------

// For each region (usaciv's states): anchor at the hex farthest from its border (BFS), angle from the PCA of the hex
// centres of that part of the region (clamped to ±35°), and a font size (map units) that fits the region's extent.
// states.json carries the pipeline's own suggestion (`label`, map units); this one measures the actual font.
// Region names are at most LABEL_MAX map units tall (1 km): bigger ones crowd the Central Region's name off the map.
const LABEL_MAX = 100;
function computeStateLabels(w) {
  const { grid } = w;
  const { owner, states } = w.raw;
  const n = grid.size;
  const dist = new Int16Array(n).fill(-1);
  const queue = new Int32Array(n);
  let qh = 0, qt = 0;
  for (let i = 0; i < n; i++) {
    if (owner[i] < 0) continue;
    for (let d = 0; d < 6; d++) {
      const j = grid.neighbour(i, d);
      if (j < 0 || owner[j] !== owner[i]) { dist[i] = 0; queue[qt++] = i; break; }
    }
  }
  while (qh < qt) {
    const i = queue[qh++];
    for (let d = 0; d < 6; d++) {
      const j = grid.neighbour(i, d);
      if (j >= 0 && dist[j] < 0 && owner[j] === owner[i]) { dist[j] = dist[i] + 1; queue[qt++] = j; }
    }
  }

  // Rough centroid per state, used to break ties between equally deep hexes.
  const cxs = new Float64Array(states.length), cys = new Float64Array(states.length), cnt = new Int32Array(states.length);
  for (let i = 0; i < n; i++) {
    const o = owner[i];
    if (o < 0) continue;
    cxs[o] += grid.cx(i); cys[o] += grid.cy(i); cnt[o]++;
  }
  const best = new Int32Array(states.length).fill(-1);
  const score = (i) => {
    const o = owner[i];
    return dist[i] * 1e6 - Math.hypot(grid.cx(i) - cxs[o] / cnt[o], grid.cy(i) - cys[o] / cnt[o]);
  };
  for (let i = 0; i < n; i++) {
    const o = owner[i];
    if (o < 0) continue;
    if (best[o] < 0 || score(i) > score(best[o])) best[o] = i;
  }

  const labels = [];
  const seen = new Uint8Array(n);
  for (let s = 0; s < states.length; s++) {
    const a = best[s];
    if (a < 0) continue;
    // PCA over the connected part that holds the anchor (the main island, not an offshore piece of the region).
    let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, m = 0;
    const part = [a];
    seen[a] = 1;
    for (let k = 0; k < part.length; k++) {
      const i = part[k];
      const x = grid.cx(i), y = grid.cy(i);
      sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; m++;
      for (let d = 0; d < 6; d++) {
        const j = grid.neighbour(i, d);
        if (j >= 0 && !seen[j] && owner[j] === s) { seen[j] = 1; part.push(j); }
      }
    }
    const mx = sx / m, my = sy / m;
    const vxx = sxx / m - mx * mx, vyy = syy / m - my * my, vxy = sxy / m - mx * my;
    const tr = vxx + vyy, det = vxx * vyy - vxy * vxy;
    const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
    const l1 = tr / 2 + disc, l2 = Math.max(tr / 2 - disc, 1);
    let angle = 0.5 * Math.atan2(2 * vxy, vxx - vyy);
    if (angle > Math.PI / 2) angle -= Math.PI;
    if (angle < -Math.PI / 2) angle += Math.PI;
    if (l1 / l2 < 1.6) angle = 0; // roundish states read best horizontal
    const lim = (35 * Math.PI) / 180;
    angle = Math.max(-lim, Math.min(lim, angle));
    // Extents along/across the text direction (uniform spread: length ≈ 3.46 σ), plus a hex's own size.
    const across = (ang) => {
      const ux = Math.cos(ang), uy = Math.sin(ang);
      return 3.46 * Math.sqrt(Math.max(vxx * uy * uy - 2 * vxy * ux * uy + vyy * ux * ux, 0)) + grid.W;
    };
    const depth = (dist[a] + 0.7) * 2 * grid.H; // how thick the state is at the anchor
    const name = states[s].name.toUpperCase();
    // Try the PCA angle (slightly preferred), horizontal and halfway; keep the largest text that stays inside.
    const tries = [angle, 0, angle / 2].filter((t, k, arr) => arr.findIndex((u) => Math.abs(u - t) < 0.03) === k);
    const bestFit = (text) => {
      let pick = null;
      for (const ang of tries) {
        const f = fitAlong(w, s, a, ang, text, Math.min(0.62 * across(ang), 0.75 * depth, LABEL_MAX));
        const score = f.size * (ang === angle ? 1.1 : 1);
        if (!pick || score > pick.score) pick = { ...f, text, angle: ang, score };
      }
      return pick;
    };
    let pick = bestFit(name);
    // Names that cannot be set at a readable size fall back to the short name ("NORTH-EAST"; capped, so it stays
    // modest).
    if (pick.size < 18 && states[s].abbr) {
      pick = bestFit(String(states[s].abbr).toUpperCase());
      pick.size = Math.min(pick.size, 40);
    }
    labels.push({ state: s, text: pick.text, x: pick.x, y: pick.y, angle: pick.angle, size: pick.size, depth: dist[a] });
  }
  return labels;
}

// State-name letter spacing (fraction of the font size); map.js draws with the same values.
export const LABEL_FONT = '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
export const LABEL_SPACING = 0.32;
let measureCtx = null;
/** Width of `text` in em at LABEL_FONT with LABEL_SPACING between letters (falls back to an estimate). */
function labelEm(text) {
  try {
    measureCtx ??= document.createElement("canvas").getContext("2d");
    measureCtx.font = `100px ${LABEL_FONT}`;
    let wsum = 0;
    for (const ch of text) wsum += measureCtx.measureText(ch).width;
    return wsum / 100 + LABEL_SPACING * (text.length - 1);
  } catch {
    return text.length * 1.02;
  }
}

// Fit `text` on a baseline through hex `a` at angle `ang`, staying inside state `s`: walk the baseline (and
// two parallel lines at ± half the cap height) both ways until the state ends, re-centre on the free run and
// size the text to ~92% of it. Iterates because the cap height depends on the size.
function fitAlong(w, s, a, ang, text, cap) {
  const { grid } = w, owner = w.raw.owner;
  const ux = Math.cos(ang), uy = Math.sin(ang), nx = -uy, ny = ux;
  const em = labelEm(text);
  const step = grid.H * 0.25;
  const inside = (x, y) => {
    const i = grid.cellAt(x, y);
    return i >= 0 && owner[i] === s;
  };
  const run = (x, y, dir) => {
    let t = 0;
    while (t < 4000 && inside(x + ux * (t + step) * dir, y + uy * (t + step) * dir)) t += step;
    return t;
  };
  let x = grid.cx(a), y = grid.cy(a), size = cap;
  for (let it = 0; it < 4; it++) {
    const h = 0.36 * size; // half the cap height of a serif capital
    let lo = Infinity, hi = Infinity;
    for (const off of [0, -h, h]) {
      const px = x + nx * off, py = y + ny * off;
      if (!inside(px, py)) { if (off === 0) lo = hi = 0; continue; }
      lo = Math.min(lo, run(px, py, -1));
      hi = Math.min(hi, run(px, py, 1));
    }
    const len = lo + hi + grid.H * 0.6; // a little slack for the half hex at each end
    const shift = (hi - lo) / 2;
    x += ux * shift; y += uy * shift;
    size = Math.min(cap, (0.92 * len) / em);
  }
  return { x, y, size };
}


// --- resources ------------------------------------------------------------------------------------------------

// resources.json → {types, typeById, byCell: Map<cell, items sorted best-first>, norm: Map<item, 0..1 | null>}.
// Null if not loaded. Priority: energy > water > waste > digital > food, then the biggest site (value relative to
// the largest site of the same type, so MW and mgd compare), then the type order in resources.json.
// `norm` is null for a site without a published figure (resources.json value null): unknown, not small, so such a
// site sorts after the sites of its category that have a figure. Items may sit on water hexes (reservoirs, floating
// solar, fish farms): byCell keeps them under their own cell.
export const RESOURCE_CATEGORY_RANK = { energy: 0, water: 1, waste: 2, digital: 3, agri: 4, mineral: 5 };

function prepareResources(res) {
  if (!res || !Array.isArray(res.items) || !Array.isArray(res.types)) return null;
  const typeById = new Map(res.types.map((t, k) => [t.id, {
    ...t, rank: k, rgb: parseHex(t.color || "#c9a45c"), cat: RESOURCE_CATEGORY_RANK[t.category] ?? 6, max: 0,
  }]));
  for (const it of res.items) {
    const t = typeById.get(it.type);
    if (t && Number.isFinite(it.value) && it.value > t.max) t.max = it.value;
  }
  const norm = new Map();
  const byCell = new Map();
  for (const it of res.items) {
    if (it.cell == null || it.cell < 0 || !typeById.has(it.type)) continue;
    const t = typeById.get(it.type);
    norm.set(it, Number.isFinite(it.value) ? (t.max > 0 ? Math.max(0, it.value / t.max) : 0) : null);
    if (!byCell.has(it.cell)) byCell.set(it.cell, []);
    byCell.get(it.cell).push(it);
  }
  const key = (it) => typeById.get(it.type);
  // Within a category: sites with a figure first (largest first), then those without one.
  const size = (it) => norm.get(it) ?? -1;
  for (const list of byCell.values()) {
    list.sort((a, b) => key(a).cat - key(b).cat || size(b) - size(a) || key(a).rank - key(b).rank);
  }
  return { types: res.types, typeById, byCell, norm, count: res.items.length };
}

// --- state outlines (selection highlight) ----------------------------------------------------------------------

/** Resolve a region reference (index, abbr "Central", fips "CR", or {abbr|fips|index}) to its index in
 *  world.states, or -1. Text matches ignore case. */
export function stateIndex(w, ref) {
  if (ref == null) return -1;
  const states = w.raw.states;
  if (typeof ref === "number") return ref >= 0 && ref < states.length ? ref : -1;
  if (typeof ref === "object") {
    if (Number.isInteger(ref.index)) return stateIndex(w, ref.index);
    ref = ref.abbr ?? ref.fips ?? null;
    if (ref == null) return -1;
  }
  const s = String(ref);
  const k = states.findIndex((st) => st.abbr === s || st.fips === s);
  if (k >= 0) return k;
  const t = s.toLowerCase();
  return states.findIndex((st) => String(st.abbr ?? "").toLowerCase() === t || String(st.fips ?? "").toLowerCase() === t);
}

/** Closed outline loops of a region as flat [x0, y0, x1, y1, ...] arrays (map units), plus a Path2D of them. Cached. */
export function stateOutline(w, s) {
  w.stateOutlines ??= new Map();
  let o = w.stateOutlines.get(s);
  if (o) return o;
  const { grid } = w;
  const owner = w.raw.owner;
  // Boundary edges, each running clockwise around its cell (corner d → d + 1), so they chain head to tail.
  const key = (x, y) => `${Math.round(x * 20)},${Math.round(y * 20)}`;
  const from = new Map();
  const edges = [];
  for (let i = 0; i < grid.size; i++) {
    if (owner[i] !== s) continue;
    const cx = grid.cx(i), cy = grid.cy(i);
    for (let d = 0; d < 6; d++) {
      const j = grid.neighbour(i, d);
      if (j >= 0 && owner[j] === s) continue;
      const [ax, ay] = grid.corners[d], [bx, by] = grid.corners[(d + 1) % 6];
      const e = { ax: cx + ax, ay: cy + ay, bx: cx + bx, by: cy + by, used: false };
      edges.push(e);
      const k = key(e.ax, e.ay);
      if (!from.has(k)) from.set(k, []);
      from.get(k).push(e);
    }
  }
  const loops = [];
  for (const e0 of edges) {
    if (e0.used) continue;
    const pts = [e0.ax, e0.ay];
    let e = e0;
    while (e && !e.used) {
      e.used = true;
      pts.push(e.bx, e.by);
      e = (from.get(key(e.bx, e.by)) || []).find((n) => !n.used);
    }
    loops.push(pts);
  }
  const path = new Path2D();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of loops) {
    path.moveTo(p[0], p[1]);
    for (let k = 2; k < p.length; k += 2) {
      path.lineTo(p[k], p[k + 1]);
      x0 = Math.min(x0, p[k]); y0 = Math.min(y0, p[k + 1]); x1 = Math.max(x1, p[k]); y1 = Math.max(y1, p[k + 1]);
    }
    path.closePath();
  }
  o = { loops, path, bbox: { x0, y0, x1, y1 } };
  w.stateOutlines.set(s, o);
  return o;
}

export { css };
