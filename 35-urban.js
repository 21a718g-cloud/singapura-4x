// Built-up land-use art for Singapore: HDB estates, condominiums, landed homes, shophouses, offices and towers,
// hotels, mixed-use sites, business parks, factories, the port, the airport, utilities, schools, hospitals,
// civic buildings, places of worship, sports grounds and transport depots, and the town centres (a mall, an MRT
// station, a bus interchange and tall blocks; the capital gets the CBD skyline).
//
// render/art/terrain.js calls planUrbanCell for every cell whose world.json `landuse` id is in URBAN_LANDUSE (ids
// fixed in docs/DESIGN.md, "Fixed ids"); render/art/city.js uses the town-centre pieces.
//
// Interface (keep it stable; terrain.js and city.js depend on it):
//
//   URBAN_LANDUSE   Set of landuse ids this module draws (1-18 and 25).
//   LU              the ids by name ({HDB: 1, CONDO: 2, ...}).
//   planUrbanCell(u) -> boolean
//     Queue the cell's sprites and return true, or return false to let terrain.js draw its generic fallback (it
//     returns false for ids outside URBAN_LANDUSE and, after logging the first error, when anything throws).
//     u = {
//       w, i,                     prepared world and cell index (w.landuse[i], w.gpr?.[i], w.cover[i], w.raw.elev[i] …)
//       landuse, cover, gpr,      this cell's values (gpr may be null)
//       relief?, hdb_units?, pop? optional (terrain.js passes them); relief 1-2 shades the ground as a low hill
//       x, y, R,                  cell centre and hex radius in world units
//       Rpx, upx, lod, a,         hex radius in css px, sprite bucket px, LOD ("far"|"mid"|"near"|"close"), alpha
//                                 (upx and lod are worked out from Rpx when missing)
//       h(salt) -> [0, 1)         stable per-cell hash; vary(salt, n) -> integer in [0, n)
//       up(spr, px, py, f = 1, z = py)   queue an upright sprite at (x + px*R, y + py*R), scale R*f, depth y + z*R
//       flat(spr, px, py, f = 1)         queue a ground sprite (drawn before every upright one)
//     }
//     A cell that holds a town's banner (w.cityByCell) and is shown as a town centre at this zoom
//     (townCentreShown) is drawn as that town centre instead of its land use.
//     World fields read when present: w.raw.hdb_units / w.hdb_units (HDB density), w.water + w.grid (the port's quay
//     faces its water neighbours; each airfield, a connected group of airport cells, is laid out as a whole by
//     airfieldRoles: runways, terminals, aprons, hangars, grass), w.pct.grass / w.pct.forest and the
//     cover id (a sports cell on grass is a golf course), w.raw.faith or w.raw.worship (a string per cell naming the
//     faith of a place of worship: "chinese temple" / "buddhist" / "taoist", "mosque" / "muslim", "church" /
//     "christian" / "catholic", "hindu"; otherwise the cell hash picks one of the four).
//   townCentreShown(city, Rpx) -> boolean   is the town drawn as a town-centre tile at this zoom (else a dot/nothing)
//   isTownCentreTown(city) -> boolean       a town that gets a town centre at all (the capital, cities.json `metro`,
//                                           else >= 20,000 residents)
//   urbanDrewTown(city) -> boolean          did a terrain pass draw this town's centre (so city.js must not)
//   drawUrbanTownCentre(ctx, city, x, y, R, opts)   paint a town centre directly (city.js's fallback when no terrain
//                                           pass drew it): ctx in world transform, opts {Rpx, lod, seed, opaque}
//   clearUrbanPlans()                       drop the cached layouts (sprites.js clearSprites drops the pixels)
//   urbanArtStats() -> {plans, cells, towns, errors, layoutMs, paintMs, planned}   counters for profiling (the dev
//                                           gallery uses them to see whether terrain.js calls in)
//
// How it is drawn. Everything is in "R units" (1 = the hex radius) around the cell centre, in the pseudo-isometric
// projection of the city tiles: ground axes A = (0.87, 0.5) and B = (-0.87, 0.5), up = (0, -1); boxes show a lit
// top, a half-lit south-west face and a shaded south-east face, cast shadows fall to the lower right (light from the
// upper left), sprites are never mirrored. In those iso coordinates (u along A, v along B) every hex centre of the
// map sits on integer (u, v), and the hex is |u|, |v|, |u - v| <= 1. So one street lattice (lines u, v = ±0.5) is the
// same in every cell and joins seamlessly across cells: a central block (a diamond touching the E and W edges), small
// blocks at the N and S corners and four side blocks (SLOT). Streets cross the hex edges at their midpoints and
// street-tree rows sit on world-anchored spots, so both run on across cells. A plan may drop some of the central
// block's four inner streets (varyStreets, or a big site such as a stadium); the port, the airport, golf and rail
// depots have no streets at all. The scale is iconic: a hex (250 m) holds a few blocks, not the dozen a real estate has.
//
// Sprites (sprites.js getSprite, keys "u:..."): near and close queue a ground sprite (hex-clipped: a translucent wash
// over the tile colour, hill shading, lawns, paving, courts, pools, car parks, then the streets) and one upright
// composite (shadows, then the buildings and trees depth-sorted back to front); mid queues one sprite holding both,
// to halve the blits when the whole island is in view. A composite is planned once per (land use, variant, density
// level, extra) and cached (planMemo), so ~5,000 cells need ~160 layouts and a few hundred sprites per zoom bucket.
// Density: gpr (and hdb_units for HDB) sets the level (more and taller blocks); a missing or odd value falls back to
// a middle level chosen by the cell hash, so the art never needs the data.
//
// LOD: far = flat colour (nothing) except the CBD skyline and the airfields' runways and aprons; mid = the composites with half the
// trees and no small things; near = everything; close adds windows, corridors, void decks, solar panels, cars and
// play equipment. Detail inside a sprite follows its pixel size (Kit.d), so DPR 2 gets close-level detail sooner.
//
// Singapore rules: hospitals carry a plain white "H" on a teal or blue panel, worship sites are a Chinese temple, a
// mosque, a church or a Hindu temple, and every emblem is the map's own (docs/DESIGN.md anti-goals).
import { hash01 } from "../../hex.js";
import { css, shade } from "../../color.js";
import { getSprite, drawSprite, rng, bucketPx, deviceScale } from "./sprites.js";
import { lodFor } from "./lod.js";

export const LU = Object.freeze({
  HDB: 1, CONDO: 2, LANDED: 3, SHOPHOUSE: 4, COMMERCIAL: 5, HOTEL: 6, WHITE: 7, BUSINESS_PARK: 8,
  LIGHT_INDUSTRY: 9, HEAVY_INDUSTRY: 10, PORT: 11, AIRPORT: 12, UTILITY: 13, EDUCATION: 14, HEALTH: 15,
  CIVIC: 16, WORSHIP: 17, SPORTS: 18, TRANSPORT: 25,
});
export const URBAN_LANDUSE = new Set(Object.values(LU));

const stats = { plans: 0, cells: 0, towns: 0, errors: 0, layoutMs: 0, paintMs: 0 };
export const urbanArtStats = () => ({ ...stats, layoutMs: Math.round(stats.layoutMs), paintMs: Math.round(stats.paintMs), planned: planMemo.size });
const now = () => (typeof performance !== "undefined" ? performance.now() : 0);

// --- geometry --------------------------------------------------------------------------------------------------

const TAU = Math.PI * 2;
const AX = Math.sqrt(3) / 2;
const iso = (u, v) => [(u - v) * AX, (u + v) * 0.5];
/** Footprint [N, E, S, W] (screen) of the uv box centred at (u, v) with half sizes a (along u) and b (along v). */
const fp = (u, v, a, b) => [iso(u - a, v - b), iso(u + a, v - b), iso(u + a, v + b), iso(u - a, v + b)];
const rectPts = (u0, v0, u1, v1) => [iso(u0, v0), iso(u1, v0), iso(u1, v1), iso(u0, v1)];
const inHex = (u, v, m = 0) => Math.abs(u) <= 1 - m && Math.abs(v) <= 1 - m && Math.abs(u - v) <= 1 - m;
const rectInHex = (u0, v0, u1, v1, m = 0) => inHex(u0, v0, m) && inHex(u1, v0, m) && inHex(u1, v1, m) && inHex(u0, v1, m);
const lerp2 = (A, B, t) => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t];
const lift = (p, z) => [p[0], p[1] - z];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const pick = (arr, t) => arr[Math.min(arr.length - 1, Math.floor(t * arr.length))];
/** Height (R units) of an n-storey building; low-rise is exaggerated so a two-storey house still shows a wall. */
const H = (n) => 0.012 * n + 0.02;

function hexPath(g, f = 1) {
  g.beginPath();
  for (let k = 0; k < 6; k++) {
    const a = ((60 * k - 30) * Math.PI) / 180;
    k ? g.lineTo(Math.cos(a) * f, Math.sin(a) * f) : g.moveTo(Math.cos(a) * f, Math.sin(a) * f);
  }
  g.closePath();
}
function poly(P, pts) {
  P.moveTo(pts[0][0], pts[0][1]);
  for (let k = 1; k < pts.length; k++) P.lineTo(pts[k][0], pts[k][1]);
  P.closePath();
}
function fillPoly(g, pts, style) {
  g.beginPath();
  poly(g, pts);
  g.fillStyle = style;
  g.fill();
}
function hull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let k = p.length - 1; k >= 0; k--) {
    const q = p[k];
    while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop();
    hi.push(q);
  }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
// Shadows fall to the lower right; long towers get a slightly shorter throw so they don't blanket a neighbour.
const SHX = 0.5, SHY = 0.22;
const shadowOf = (F, h) => hull(F.concat(F.map((p) => [p[0] + h * SHX, p[1] + h * SHY])));
/** Add a polygon to a path, always clockwise on screen, so one nonzero fill unions every shadow (and the ellipses). */
function addCW(P, pts) {
  let a = 0;
  for (let k = 0; k < pts.length; k++) {
    const p = pts[k], q = pts[(k + 1) % pts.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  poly(P, a < 0 ? pts.slice().reverse() : pts);
}
/** Quad on a box face: base edge A→B (at the box base), fractions t0..t1 along it, heights z0..z1 above the base. */
function fq(A, B, t0, t1, z0, z1) {
  const p = lerp2(A, B, t0), q = lerp2(A, B, t1);
  return [[p[0], p[1] - z0], [q[0], q[1] - z0], [q[0], q[1] - z1], [p[0], p[1] - z1]];
}
function disc(g, x, y, r, col) {
  g.beginPath();
  g.arc(x, y, r, 0, TAU);
  g.fillStyle = typeof col === "string" ? col : css(col);
  g.fill();
}

// --- palette ---------------------------------------------------------------------------------------------------

const C = {
  lawn: [120, 168, 80], lawnLit: [146, 188, 96], lawnDeep: [92, 142, 64], field: [108, 172, 76],
  pave: [214, 208, 194], paveWarm: [224, 212, 186], plaza: [228, 220, 200], concrete: [190, 188, 180],
  gravel: [176, 168, 150], asphalt: [84, 86, 90], kerb: [204, 200, 190], tarmac: [70, 72, 76], apron: [176, 178, 176],
  carpark: [128, 130, 132], deck: [196, 164, 120], pool: [64, 196, 214], poolLit: [150, 232, 236], pond: [78, 156, 160],
  court: [[66, 140, 102], [184, 96, 74], [70, 112, 172], [214, 130, 70]], track: [192, 88, 66],
  rubber: [[222, 84, 62], [66, 126, 204], [240, 196, 62], [92, 176, 96]], sand: [228, 208, 156],
  white: [246, 244, 238], cream: [244, 236, 216], stone: [228, 222, 208], grey: [214, 214, 210],
  glass: [[112, 168, 196], [92, 146, 178], [146, 194, 212], [70, 112, 146], [180, 200, 210], [104, 160, 156], [58, 94, 128], [150, 166, 178]],
  towerTone: [[196, 204, 210], [168, 146, 108], [228, 228, 222], [120, 132, 146]], // silver, bronze, white stone, graphite
  bronze: [168, 146, 104], steel: [178, 186, 192],
  tile: [[194, 92, 58], [214, 116, 66], [170, 72, 52], [204, 132, 82], [156, 80, 58]],
  slate: [[100, 102, 112], [124, 118, 112], [86, 94, 106]],
  pastel: [[176, 222, 196], [244, 182, 186], [246, 222, 148], [168, 204, 234], [206, 186, 228], [248, 198, 156], [240, 236, 224], [140, 204, 180]],
  metal: [[186, 192, 196], [160, 172, 184], [128, 150, 172], [198, 128, 90], [214, 214, 206]],
  box: [[204, 68, 52], [52, 98, 170], [62, 142, 92], [226, 150, 52], [150, 152, 156], [232, 230, 222], [128, 70, 52], [70, 150, 170]],
};
const PAVE_CSS = css(C.kerb), ASPHALT_CSS = css(C.asphalt);

// HDB repainting schemes: wall, main trim (parapets, lift cores), second trim (end walls, crowns).
const HDB_SCHEMES = [
  { wall: [244, 240, 228], trim: [178, 84, 70], trim2: [230, 212, 180] },
  { wall: [247, 247, 243], trim: [62, 146, 156], trim2: [204, 222, 220] },
  { wall: [245, 245, 239], trim: [86, 118, 180], trim2: [236, 210, 126] },
  { wall: [243, 236, 218], trim: [204, 128, 70], trim2: [200, 170, 140] },
  { wall: [246, 246, 240], trim: [108, 160, 88], trim2: [212, 226, 170] },
  { wall: [240, 240, 241], trim: [138, 106, 160], trim2: [216, 206, 226] },
  { wall: [248, 246, 241], trim: [192, 80, 76], trim2: [196, 196, 200] },
  { wall: [241, 239, 228], trim: [74, 148, 122], trim2: [228, 196, 130] },
];

// Tropical trees: rain tree (deep green), angsana (bright), tembusu (blue-green), yellow-green; flame of the forest
// (orange-red blossom) and palms are options of the same painter.
const TREES = [
  { deep: [20, 54, 26], dark: [34, 82, 38], mid: [52, 118, 52], light: [88, 156, 66], hi: [146, 198, 100] },
  { deep: [26, 66, 28], dark: [44, 100, 42], mid: [72, 142, 56], light: [118, 178, 78], hi: [178, 216, 120] },
  { deep: [18, 52, 34], dark: [30, 78, 50], mid: [46, 108, 72], light: [78, 142, 94], hi: [132, 184, 130] },
  { deep: [38, 70, 22], dark: [58, 102, 30], mid: [90, 140, 44], light: [138, 182, 72], hi: [194, 220, 122] },
];
const PALM = { dark: [38, 88, 46], mid: [66, 132, 60], light: [118, 176, 80], trunk: [140, 122, 98] };
const TREE_PAL_CSS = TREES.map((p) => Object.fromEntries(Object.entries(p).map(([k, c]) => [k, css(c)])));

// --- the painting kit ----------------------------------------------------------------------------------------

/** Painting context for one sprite: g in R units, px = one device pixel, d = detail (0 mid, 1 near, 2 close). */
class Kit {
  constructor(g, upx) {
    this.g = g;
    this.upx = upx;
    this.px = 1 / upx;
    this.d = upx < 20 ? 0 : upx < 44 ? 1 : 2;
  }
  /** A box on footprint F from height z0 to z0 + h. Returns {b: base corners, t: top corners} (N, E, S, W). */
  box(F, z0, h, wall, o = {}) {
    const g = this.g;
    const b = z0 ? F.map((p) => lift(p, z0)) : F;
    const t = b.map((p) => lift(p, h));
    const [N, E, S, W] = b, [Nt, Et, St, Wt] = t;
    const lit = o.lit || wall;
    const dark = o.dark || shade(wall, o.glass ? -0.36 : -0.27);
    const top = o.top || shade(wall, o.glass ? 0.14 : 0.07);
    if (this.d >= 1 && h * this.upx > 18) {
      let gr = g.createLinearGradient(0, Wt[1], 0, W[1]);
      gr.addColorStop(0, css(shade(lit, o.glass ? 0.2 : 0.05)));
      gr.addColorStop(1, css(shade(lit, o.glass ? -0.08 : -0.12)));
      fillPoly(g, [W, S, St, Wt], gr);
      gr = g.createLinearGradient(0, Et[1], 0, E[1]);
      gr.addColorStop(0, css(shade(dark, o.glass ? 0.14 : 0.07)));
      gr.addColorStop(1, css(shade(dark, -0.16)));
      fillPoly(g, [S, E, Et, St], gr);
    } else {
      fillPoly(g, [W, S, St, Wt], css(lit));
      fillPoly(g, [S, E, Et, St], css(dark));
    }
    fillPoly(g, t, css(top));
    if (o.outline !== false && this.d >= 1 && (h * this.upx > 2.5 || o.outline)) {
      g.lineJoin = "round";
      g.beginPath();
      g.moveTo(Wt[0], Wt[1]);
      g.lineTo(St[0], St[1]);
      g.lineTo(Et[0], Et[1]);
      g.moveTo(St[0], St[1]);
      g.lineTo(S[0], S[1]);
      g.strokeStyle = "rgba(255,252,240,.38)";
      g.lineWidth = this.px * 0.7;
      g.stroke();
      g.beginPath();
      poly(g, [W, Wt, Nt, Et, E, S]);
      g.strokeStyle = "rgba(30,28,24,.4)";
      g.lineWidth = this.px * 0.7;
      g.stroke();
    }
    return { b, t };
  }
  /** Bands across both visible faces of box B at heights z0..z1 above its base (style per face). */
  band(B, z0, z1, litStyle, darkStyle, t0 = 0, t1 = 1) {
    const [, E, S, W] = B.b;
    fillPoly(this.g, fq(W, S, t0, t1, z0, z1), litStyle);
    fillPoly(this.g, fq(S, E, t0, t1, z0, z1), darkStyle ?? litStyle);
  }
  /** Repeated horizontal strips on one face A→B (every `step` from z0 to z1, each `w` high). Below ~2 device px per
   *  step the strips are merged (fewer, thicker), so a banded facade keeps its bands at small sizes. */
  strips(A, B, z0, z1, step, w, style, t0 = 0.02, t1 = 0.98) {
    if (step * this.upx < 2) {
      const m = Math.ceil(2 / (step * this.upx));
      step *= m;
      w = Math.min(step * 0.6, w * m);
    }
    if ((z1 - z0) < step * 0.9) return;
    const P = new Path2D();
    for (let z = z0; z + w <= z1 + 1e-9; z += step) poly(P, fq(A, B, t0, t1, z, z + w));
    this.g.fillStyle = style;
    this.g.fill(P);
  }
  /** A grid of windows on one face. */
  windows(A, B, z0, z1, rows, cols, style, wf = 0.55, hf = 0.5) {
    const P = new Path2D();
    const rh = (z1 - z0) / rows;
    for (let r = 0; r < rows; r++) {
      const z = z0 + rh * r + rh * (1 - hf) / 2;
      for (let c = 0; c < cols; c++) {
        const t = (c + (1 - wf) / 2) / cols;
        poly(P, fq(A, B, t, t + wf / cols, z, z + rh * hf));
      }
    }
    this.g.fillStyle = style;
    this.g.fill(P);
  }
}

/** Faces of a box: [base A, base B, lit?] for the south-west (lit) and south-east (shaded) face. */
const facesOf = (B) => [[B.b[3], B.b[2], true], [B.b[2], B.b[1], false]];

function roofGable(K, T, hr, roof, wall, along) {
  const g = K.g, [Nt, Et, St, Wt] = T;
  const rLit = css(shade(roof, 0.08)), rDark = css(shade(roof, -0.3)), rBack = css(shade(roof, 0.22));
  if (along === 0) {
    const r0 = lift(lerp2(Nt, Wt, 0.5), hr), r1 = lift(lerp2(Et, St, 0.5), hr);
    fillPoly(g, [Nt, Et, r1, r0], rBack);
    fillPoly(g, [St, Et, r1], css(shade(wall, -0.3)));
    fillPoly(g, [Wt, St, r1, r0], rLit);
    if (K.d >= 1) ridge(K, r0, r1, roof);
  } else {
    const r0 = lift(lerp2(Nt, Et, 0.5), hr), r1 = lift(lerp2(Wt, St, 0.5), hr);
    fillPoly(g, [Nt, Wt, r1, r0], rBack);
    fillPoly(g, [Wt, St, r1], css(wall));
    fillPoly(g, [Et, St, r1, r0], rDark);
    if (K.d >= 1) ridge(K, r0, r1, roof);
  }
}
function roofHip(K, T, hr, roof, along, k) {
  const g = K.g, [Nt, Et, St, Wt] = T;
  const rLit = css(shade(roof, 0.08)), rDark = css(shade(roof, -0.3)), rBack = css(shade(roof, 0.22)), rSide = css(shade(roof, 0.1));
  if (along === 0) {
    const m0 = lerp2(Nt, Wt, 0.5), m1 = lerp2(Et, St, 0.5);
    const r0 = lift(lerp2(m0, m1, k), hr), r1 = lift(lerp2(m0, m1, 1 - k), hr);
    fillPoly(g, [Nt, Et, r1, r0], rBack);
    fillPoly(g, [Nt, r0, Wt], rSide);
    fillPoly(g, [St, Et, r1], rDark);
    fillPoly(g, [Wt, St, r1, r0], rLit);
    if (K.d >= 1) ridge(K, r0, r1, roof);
  } else {
    const m0 = lerp2(Nt, Et, 0.5), m1 = lerp2(Wt, St, 0.5);
    const r0 = lift(lerp2(m0, m1, k), hr), r1 = lift(lerp2(m0, m1, 1 - k), hr);
    fillPoly(g, [Nt, Wt, r1, r0], rBack);
    fillPoly(g, [Nt, r0, Et], rSide);
    fillPoly(g, [Wt, St, r1], rLit);
    fillPoly(g, [Et, St, r1, r0], rDark);
    if (K.d >= 1) ridge(K, r0, r1, roof);
  }
}
function ridge(K, a, b, roof) {
  const g = K.g;
  g.beginPath();
  g.moveTo(a[0], a[1]);
  g.lineTo(b[0], b[1]);
  g.strokeStyle = css(shade(roof, 0.4), 0.8);
  g.lineWidth = K.px * 0.7;
  g.stroke();
}

/** A tropical shade tree, base at (x, y), canopy radius r: a broad crown of lobes lit from the upper left.
 *  Painted once per (palette, flower state, pixel bucket) as a unit-radius sprite and stamped into composites. */
const LOBES = [[-0.62, 0.14, 0.58], [0.6, 0.18, 0.56], [-0.2, -0.36, 0.64], [0.3, -0.3, 0.58], [-0.32, 0.38, 0.54], [0.28, 0.4, 0.52], [0, 0.02, 0.72]];
const LOBES_BACK = [...LOBES].sort((p, q) => p[1] - q[1]);
const TREE_SUB_BOX = { x0: -1.55, y0: -2.25, x1: 1.55, y1: 0.2 };
const PALM_SUB_BOX = { x0: -0.5, y0: -1.3, x1: 0.6, y1: 0.12 };
function paintTreeSub(g, rp, pal, flowers) {
  const px = 1 / rp;
  const P = TREE_PAL_CSS[pal] || TREE_PAL_CSS[0];
  const cy = -1.15;
  if (rp >= 2.4) {
    g.strokeStyle = "#5c4834";
    g.lineWidth = Math.max(px * 0.8, 0.2);
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(0.04, cy + 0.25);
    g.stroke();
  }
  if (rp < 3.4) {
    disc(g, 0.1, cy + 0.1, 1.06, P.dark);
    disc(g, -0.24, cy - 0.26, 0.62, P.light);
    return;
  }
  const sx = 1.22, sy = 0.84;
  g.beginPath();
  for (const [dx, dy, f] of LOBES) {
    const lx = dx * sx, ly = cy + dy * sy, lr = f + px * 0.9;
    g.moveTo(lx + lr, ly);
    g.arc(lx, ly, lr, 0, TAU);
  }
  g.fillStyle = P.deep;
  g.fill();
  const grad = rp >= 6.5;
  const pal0 = TREES[pal] || TREES[0];
  for (const [dx, dy, f] of LOBES_BACK) {
    const lx = dx * sx, ly = cy + dy * sy, lr = f;
    const lit = dx + dy < -0.12;
    if (grad) {
      const gr = g.createRadialGradient(lx - lr * 0.42, ly - lr * 0.46, lr * 0.08, lx, ly, lr * 1.05);
      gr.addColorStop(0, lit ? P.hi : P.light);
      gr.addColorStop(0.5, lit ? P.light : P.mid);
      gr.addColorStop(1, P.dark);
      g.fillStyle = gr;
    } else g.fillStyle = lit ? P.light : dx + dy > 0.35 ? P.dark : P.mid;
    g.beginPath();
    g.arc(lx, ly, lr, 0, TAU);
    g.fill();
  }
  if (rp >= 9) {
    g.fillStyle = css(pal0.hi, 0.7);
    for (const [dx, dy, f] of [[-0.5, -0.34, 0.15], [-0.14, -0.62, 0.13], [-0.72, 0.02, 0.11]]) {
      g.beginPath();
      g.arc(dx * sx, cy + dy * sy, f, 0, TAU);
      g.fill();
    }
  }
  if (flowers && rp >= 3.4) {
    g.fillStyle = "#e8562c";
    for (const [dx, dy] of [[-0.5, -0.2], [0.1, -0.5], [0.45, -0.1], [-0.1, 0.1], [0.3, 0.3], [-0.6, 0.3], [0.62, 0.22]]) {
      g.beginPath();
      g.arc(dx * sx, cy + dy * sy, Math.max(px * 0.8, 0.13), 0, TAU);
      g.fill();
    }
  }
}
function tree(K, x, y, r, pal, flowers = false) {
  const rp = bucketPx(r * K.upx, { min: 3, max: 36 });
  const p = pal | 0;
  const spr = getSprite(`u:tr:${p}${flowers ? "f" : ""}`, rp, TREE_SUB_BOX, (g, upx) => paintTreeSub(g, upx, p, flowers));
  drawSprite(K.g, spr, x, y, r);
}
/** A coconut or royal palm, base at (x, y), height h. */
function paintPalmSub(g, hp) {
  const px = 1 / hp;
  const tx = 0.08, ty = -1;
  g.strokeStyle = css(PALM.trunk);
  g.lineWidth = Math.max(px * 0.8, 0.055);
  g.beginPath();
  g.moveTo(0, 0);
  g.quadraticCurveTo(0.01, -0.6, tx, ty);
  g.stroke();
  if (hp < 6) {
    disc(g, tx, ty, 0.26, PALM.mid);
    disc(g, tx - 0.06, ty - 0.06, 0.12, PALM.light);
    return;
  }
  g.lineCap = "round";
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * TAU + 0.25;
      const back = Math.sin(a) < 0;
      if ((pass === 0) !== back) continue;
      const ex = tx + Math.cos(a) * 0.44, ey = ty + Math.sin(a) * 0.18 + 0.13;
      const mx = tx + Math.cos(a) * 0.26, my = ty + Math.sin(a) * 0.08 - 0.08;
      g.strokeStyle = css(back ? PALM.dark : Math.cos(a) < 0.2 ? PALM.light : PALM.mid);
      g.lineWidth = Math.max(px, 0.075);
      g.beginPath();
      g.moveTo(tx, ty);
      g.quadraticCurveTo(mx, my, ex, ey);
      g.stroke();
    }
  }
  disc(g, tx, ty + 0.02, Math.max(px, 0.045), [96, 80, 50]);
}
function palm(K, x, y, h) {
  const hp = bucketPx(h * K.upx, { min: 4, max: 44 });
  const spr = getSprite("u:palm", hp, PALM_SUB_BOX, paintPalmSub);
  drawSprite(K.g, spr, x, y, h);
}
function cylinder(K, x, y, r, h, col, top) {
  const g = K.g, ry = r * 0.5;
  g.beginPath();
  g.moveTo(x - r, y - h);
  g.lineTo(x - r, y);
  g.ellipse(x, y, r, ry, 0, Math.PI, 0, true);
  g.lineTo(x + r, y - h);
  g.closePath();
  if (r * K.upx > 2) {
    const gr = g.createLinearGradient(x - r, 0, x + r, 0);
    gr.addColorStop(0, css(shade(col, 0.1)));
    gr.addColorStop(0.45, css(col));
    gr.addColorStop(1, css(shade(col, -0.38)));
    g.fillStyle = gr;
  } else g.fillStyle = css(col);
  g.fill();
  g.beginPath();
  g.ellipse(x, y - h, r, ry, 0, 0, TAU);
  g.fillStyle = css(top || shade(col, 0.12));
  g.fill();
  if (K.d >= 1) {
    g.strokeStyle = "rgba(30,30,30,.3)";
    g.lineWidth = K.px * 0.6;
    g.stroke();
  }
}

// --- plans: the layout of one composite --------------------------------------------------------------------------

// Blocks of the street lattice (uv rects, inside the hex): the central block C, the N and S corner blocks and the
// four side blocks (Q1 lower right, Q3 lower left, Q4 upper left, Q0 upper right).
const SLOT = {
  C: [-0.43, -0.43, 0.43, 0.43], S: [0.57, 0.57, 0.95, 0.95], N: [-0.95, -0.95, -0.57, -0.57],
  Q1: [0.57, 0.03, 0.95, 0.43], Q3: [0.03, 0.57, 0.43, 0.95], Q4: [-0.95, -0.43, -0.57, -0.03], Q0: [-0.43, -0.95, -0.03, -0.57],
};
const MINOR = ["N", "Q0", "Q4", "Q1", "Q3", "S"];
const ctr = (s) => [(s[0] + s[2]) / 2, (s[1] + s[3]) / 2, (s[2] - s[0]) / 2, (s[3] - s[1]) / 2];

const LINES_BY_MASK = Array.from({ length: 16 }, (_, mask) => {
  const L = [[1, 0.5, 0.5, 1.1], [0, 0.5, 0.5, 1.1], [1, -0.5, -1.1, -0.5], [0, -0.5, -1.1, -0.5]];
  if (mask & 1) L.push([1, 0.5, -0.6, 0.5]);
  if (mask & 2) L.push([0, 0.5, -0.6, 0.5]);
  if (mask & 4) L.push([1, -0.5, -0.5, 0.6]);
  if (mask & 8) L.push([0, -0.5, -0.5, 0.6]);
  return L;
});

class Plan {
  constructor(seed, wash, washA = 0.5) {
    this.r = rng(seed);
    this.wash = wash;
    this.washA = washA;
    this.ground = [];
    this.top = [];
    this.items = [];
    this.occ = [];
    this.mask = 15; // inner streets of the central block: 1 u=+.5, 2 v=+.5, 4 u=-.5, 8 v=-.5
    this.roads = true;
  }
  rand(a = 0, b = 1) {
    return a + this.r() * (b - a);
  }
  occupy(u0, v0, u1, v1) {
    this.occ.push([u0, v0, u1, v1]);
  }
  free(u, v, m = 0) {
    for (const o of this.occ) if (u > o[0] - m && u < o[2] + m && v > o[1] - m && v < o[3] + m) return false;
    return true;
  }
  /** Is (u, v) within m of a street this plan draws? */
  nearRoad(u, v, m) {
    if (!this.roads) return false;
    const L = LINES_BY_MASK[this.mask & 15];
    for (let i = 0; i < L.length; i++) {
      const seg = L[i];
      const d = seg[0] ? Math.abs(u - seg[1]) : Math.abs(v - seg[1]);
      const s = seg[0] ? v : u;
      if (d < m && s > seg[2] - m && s < seg[3] + m) return true;
    }
    return false;
  }
  /** Drawn street lines: [isU (u = c), c, from, to]. */
  lines() {
    return LINES_BY_MASK[this.mask & 15];
  }
  g(fn) {
    this.ground.push(fn);
  }
  /** A standing box-like item: footprint (u, v, a, b), top height h (from the ground; o.z0 = its base when it
   *  stands on a podium, which also draws it after the podium), painter draw(K, F, it). */
  box(u, v, a, b, h, draw, o = {}) {
    const F = fp(u, v, a, b);
    const xs = F.map((p) => p[0]), ys = F.map((p) => p[1]);
    const top = h + (o.extra || 0);
    const it = {
      u, v, a, b, h, F, u0: u - a, v0: v - b, u1: u + a, v1: v + b, z0: o.z0 || 0, lvl: o.z0 ? 1 : 0,
      bb: [Math.min(...xs), Math.min(...ys) - top, Math.max(...xs) + h * SHX, Math.max(...ys) + h * SHY],
      draw: null, shadow: o.shadow === false ? null : (P) => addCW(P, shadowOf(F, o.shadowH ?? h)), min: o.min || null, ...o.data,
    };
    it.draw = (K) => draw(K, F, it);
    if (o.occ !== false) this.occupy(u - a - 0.015, v - b - 0.015, u + a + 0.015, v + b + 0.015);
    this.items.push(it);
    return it;
  }
  /** A free-standing item drawn at a point (trees, chimneys, cranes): footprint radius q, screen box above it. */
  thing(u, v, q, bb, draw, shadow, min = null) {
    const [x, y] = iso(u, v);
    const it = { u, v, u0: u - q, v0: v - q, u1: u + q, v1: v + q, lvl: 0, bb: [x + bb[0], y + bb[1], x + bb[2], y + bb[3]], draw: (K) => draw(K, x, y), shadow: shadow ? (P) => shadow(P, x, y) : null, min };
    this.items.push(it);
    return it;
  }
  tree(u, v, r, pal = 0, o = {}) {
    if (o.palm) {
      const h = r * 2.3;
      return this.thing(u, v, 0.005, [-h * 0.5, -h * 1.15, h * 0.5, h * 0.2], (K, x, y) => palm(K, x, y, h),
        (P, x, y) => P.ellipse(x + h * 0.45, y + h * 0.1, h * 0.36, h * 0.12, 0, 0, TAU), o.min);
    }
    return this.thing(u, v, 0.005, [-r * 1.35, -r * 2.15, r * 1.4, r * 0.3], (K, x, y) => tree(K, x, y, r, pal, o.flowers),
      (P, x, y) => P.ellipse(x + r * 0.9, y + r * 0.16, r * 1.25, r * 0.42, 0, 0, TAU), o.min);
  }
}

/** Street trees: both sides of every street, at world-anchored spots (so rows run on across cells). */
function streetTrees(pl, o = {}) {
  if (!pl.roads) return;
  const step = o.step ?? 0.125, off = 0.066, r = o.r ?? 0.04;
  for (const [lu, c, lo, hi] of pl.lines()) {
    for (let s = -1.0625; s < 1.1; s += step) {
      if (s < lo || s > hi || Math.abs(Math.abs(s) - 0.5) < 0.085) continue;
      for (const side of [-1, 1]) {
        const u = lu ? c + side * off : s, v = lu ? s : c + side * off;
        if (!inHex(u, v, 0.004) || !pl.free(u, v, 0.012)) continue;
        if (pl.r() > (o.p ?? 0.92)) continue;
        const k = Math.floor(pl.r() * 8);
        pl.tree(u, v, r * (0.86 + pl.r() * 0.28), o.pals ? o.pals[k % o.pals.length] : k % 3 === 0 ? 1 : 0,
          { palm: o.palm && pl.r() < o.palm, flowers: !o.palm && pl.r() < (o.flowers ?? 0.06), min: o.sparse && k % 2 ? "n" : null });
      }
    }
  }
}
/** Trees scattered in the open space left between buildings, courts and streets. */
function scatterTrees(pl, d, o = {}) {
  const st = o.step ?? 0.105;
  for (let u = -0.98; u < 1; u += st) {
    for (let v = -0.98; v < 1; v += st) {
      const ju = u + (pl.r() - 0.5) * st * 0.9, jv = v + (pl.r() - 0.5) * st * 0.9;
      if (!inHex(ju, jv, 0.04) || pl.nearRoad(ju, jv, 0.075) || !pl.free(ju, jv, 0.012)) continue;
      if (o.where && !o.where(ju, jv)) continue;
      if (pl.r() > d) continue;
      const k = Math.floor(pl.r() * 12);
      pl.tree(ju, jv, (o.r ?? 0.042) * (0.75 + pl.r() * 0.5), o.pals ? o.pals[k % o.pals.length] : k % 4,
        { palm: o.palm && pl.r() < o.palm, flowers: pl.r() < (o.flowers ?? 0.04), min: k % 2 ? "n" : null });
    }
  }
}

/** Depth order: B after A when B lies beyond A along +u or +v (iso painter's order), for items that overlap on screen. */
function depthSort(items) {
  const n = items.length;
  const key = (it) => it.u0 + it.u1 + it.v0 + it.v1;
  const before = Array.from({ length: n }, () => []);
  const e = 1e-6;
  for (let i = 0; i < n; i++) {
    const A = items[i];
    for (let j = i + 1; j < n; j++) {
      const B = items[j];
      if (A.bb[0] > B.bb[2] || B.bb[0] > A.bb[2] || A.bb[1] > B.bb[3] || B.bb[1] > A.bb[3]) continue;
      const bu = B.u0 >= A.u1 - e, bv = B.v0 >= A.v1 - e, au = A.u0 >= B.u1 - e, av = A.v0 >= B.v1 - e;
      let bFront;
      if ((bu || bv) && !(au || av)) bFront = true;
      else if ((au || av) && !(bu || bv)) bFront = false;
      else if (bu && av) bFront = B.u0 + B.v1 > A.u1 + A.v0;
      else if (au && bv) bFront = !(A.u0 + A.v1 > B.u1 + B.v0);
      else if (A.lvl !== B.lvl) bFront = B.lvl > A.lvl; // a tower on a podium comes after the podium
      else bFront = key(B) > key(A);
      if (bFront) before[j].push(i);
      else before[i].push(j);
    }
  }
  const out = [], state = new Uint8Array(n);
  const visit = (k) => {
    if (state[k]) return;
    state[k] = 1;
    for (const p of before[k]) visit(p);
    state[k] = 2;
    out.push(items[k]);
  };
  const order = items.map((_, k) => k).sort((p, q) => key(items[p]) - key(items[q]));
  for (const k of order) visit(k);
  return out;
}

function finishPlan(pl) {
  pl.items = depthSort(pl.items);
  let x0 = -0.9, y0 = -1.02, x1 = 0.9, y1 = 1.02;
  for (const it of pl.items) {
    x0 = Math.min(x0, it.bb[0]);
    y0 = Math.min(y0, it.bb[1]);
    x1 = Math.max(x1, it.bb[2]);
    y1 = Math.max(y1, it.bb[3]);
  }
  pl.bbox = { x0: x0 - 0.02, y0: y0 - 0.03, x1: x1 + 0.03, y1: y1 + 0.03 };
  pl.r = null; // plans live in a cache; drop the generator
  return pl;
}

// --- ground pieces --------------------------------------------------------------------------------------------

function groundRect(pl, u0, v0, u1, v1, col, a = 1) {
  const pts = rectPts(u0, v0, u1, v1), style = css(col, a);
  pl.g((K) => fillPoly(K.g, pts, style));
}
function apron(pl, u, v, a, b, m = 0.026, col = C.pave) {
  groundRect(pl, u - a - m, v - b - m, u + a + m, v + b + m, col, 0.9);
}
function lawnPatch(pl, u0, v0, u1, v1, col = C.lawn) {
  groundRect(pl, u0, v0, u1, v1, col, 0.72);
}
function court(pl, u, v, a, b, col) {
  const pts = rectPts(u - a, v - b, u + a, v + b), inner = rectPts(u - a * 0.86, v - b * 0.8, u + a * 0.86, v + b * 0.8);
  const long = a >= b;
  const m0 = long ? iso(u, v - b * 0.8) : iso(u - a * 0.86, v), m1 = long ? iso(u, v + b * 0.8) : iso(u + a * 0.86, v);
  pl.g((K) => {
    const g = K.g;
    fillPoly(g, pts, css(col));
    if (K.d >= 1) {
      g.strokeStyle = "rgba(250,250,240,.8)";
      g.lineWidth = Math.max(K.px * 0.6, 0.0035);
      g.beginPath();
      poly(g, inner);
      g.moveTo(m0[0], m0[1]);
      g.lineTo(m1[0], m1[1]);
      g.stroke();
    }
  });
  pl.occupy(u - a, v - b, u + a, v + b);
}
/** A pool on a deck: a rectangle (lap pool) or a free-form lagoon. */
function pool(pl, u, v, a, b, free = false, deck = C.deck) {
  const d = rectPts(u - a - 0.022, v - b - 0.022, u + a + 0.022, v + b + 0.022);
  const pts = free ? blobUV(u, v, a, b, pl.r) : rectPts(u - a, v - b, u + a, v + b);
  pl.g((K) => {
    const g = K.g;
    fillPoly(g, d, css(deck, 0.95));
    g.beginPath();
    poly(g, pts);
    g.fillStyle = css(C.pool);
    g.fill();
    if (K.d >= 1) {
      g.save();
      g.clip();
      g.strokeStyle = css(C.poolLit, 0.7);
      g.lineWidth = K.px * 0.8;
      for (let k = -3; k <= 3; k++) {
        const p = iso(u - a + k * 0.03, v - b), q = iso(u - a + k * 0.03 + 0.08, v + b);
        g.beginPath();
        g.moveTo(p[0], p[1]);
        g.lineTo(q[0], q[1]);
        g.stroke();
      }
      g.restore();
      g.strokeStyle = "rgba(255,255,255,.85)";
      g.lineWidth = K.px * 0.8;
      g.stroke();
    }
  });
  pl.occupy(u - a - 0.03, v - b - 0.03, u + a + 0.03, v + b + 0.03);
}
function blobUV(u, v, a, b, r) {
  const pts = [], n = 14, ph = r() * TAU;
  for (let k = 0; k < n; k++) {
    const t = (k / n) * TAU, f = 0.82 + 0.18 * Math.sin(t * 2 + ph) + 0.06 * Math.sin(t * 3 + ph * 2);
    pts.push(iso(u + Math.cos(t) * a * f, v + Math.sin(t) * b * f));
  }
  return pts;
}
function carpark(pl, u0, v0, u1, v1, cars = 0.5) {
  const pts = rectPts(u0, v0, u1, v1);
  const alongU = u1 - u0 >= v1 - v0;
  const r = pl.r;
  const carList = [];
  const L = alongU ? u1 - u0 : v1 - v0, W = alongU ? v1 - v0 : u1 - u0;
  const rows = Math.max(1, Math.floor(W / 0.06)), n = Math.max(2, Math.floor(L / 0.026));
  for (let row = 0; row < rows; row++) {
    for (let k = 0; k < n; k++) {
      if (r() > cars) continue;
      const s = (k + 0.5) / n, t = (row + 0.5) / rows;
      const cu = alongU ? u0 + s * L : u0 + t * W, cv = alongU ? v0 + t * W : v0 + s * L;
      carList.push([cu, cv, pick(C.box, r())]);
    }
  }
  pl.g((K) => {
    const g = K.g;
    fillPoly(g, pts, css(C.carpark, 0.92));
    if (K.d >= 1) {
      g.strokeStyle = "rgba(240,238,228,.55)";
      g.lineWidth = K.px * 0.6;
      g.beginPath();
      for (let row = 0; row <= rows; row++) {
        for (let k = 0; k <= n; k++) {
          const s = k / n, t0 = (row + 0.1) / rows, t1 = (row + 0.9) / rows;
          const p = alongU ? iso(u0 + s * L, v0 + t0 * W) : iso(u0 + t0 * W, v0 + s * L);
          const q = alongU ? iso(u0 + s * L, v0 + t1 * W) : iso(u0 + t1 * W, v0 + s * L);
          g.moveTo(p[0], p[1]);
          g.lineTo(q[0], q[1]);
        }
      }
      g.stroke();
    }
    if (K.d >= 2) {
      for (const [cu, cv, col] of carList) {
        const c = alongU ? fp(cu, cv, 0.008, 0.016) : fp(cu, cv, 0.016, 0.008);
        fillPoly(g, c, css(col));
      }
    }
  });
  pl.occupy(u0, v0, u1, v1);
}
function playground(pl, u, v, s) {
  const r = pl.r;
  const cols = [pick(C.rubber, r()), pick(C.rubber, r())];
  const a = s, b = s * 0.75;
  const p1 = rectPts(u - a, v - b, u + a * 0.1, v + b), p2 = rectPts(u + a * 0.1, v - b, u + a, v + b);
  pl.g((K) => {
    fillPoly(K.g, p1, css(cols[0]));
    fillPoly(K.g, p2, css(cols[1]));
  });
  pl.occupy(u - a, v - b, u + a, v + b);
  // a play structure (towers, a roof and a slide), close zoom only
  pl.box(u - a * 0.3, v, a * 0.22, b * 0.3, 0.03, (K, F) => {
    const B = K.box(F, 0, 0.026, [236, 196, 62]);
    roofHip(K, B.t, 0.016, [214, 72, 56], 0, 0.5);
    const [, E, S] = B.b;
    const tip = lift(lerp2(S, E, 0.5), 0.022);
    const end = [tip[0] + 0.03, tip[1] + 0.03];
    K.g.strokeStyle = css([66, 126, 204]);
    K.g.lineWidth = Math.max(K.px, 0.008);
    K.g.beginPath();
    K.g.moveTo(tip[0], tip[1]);
    K.g.lineTo(end[0], end[1]);
    K.g.stroke();
  }, { min: "n", occ: false });
}
function walkway(pl, u0, v0, u1, v1) {
  const a = iso(u0, v0), b = iso(u1, v1);
  pl.g((K) => {
    if (K.d < 1) return;
    const g = K.g;
    g.lineCap = "butt";
    g.strokeStyle = "rgba(60,64,70,.35)";
    g.lineWidth = 0.016;
    g.beginPath();
    g.moveTo(a[0] + 0.004, a[1] + 0.006);
    g.lineTo(b[0] + 0.004, b[1] + 0.006);
    g.stroke();
    g.strokeStyle = css([206, 208, 204]);
    g.lineWidth = 0.011;
    g.beginPath();
    g.moveTo(a[0], a[1]);
    g.lineTo(b[0], b[1]);
    g.stroke();
  });
}
/** A running track around a playing field (a stadium shape along u). */
function trackField(pl, u, v, a, b) {
  const ring = (k) => {
    const pts = [], rr = b * k, half = a - b;
    for (let i = 0; i <= 12; i++) {
      const t = -Math.PI / 2 + (i / 12) * Math.PI;
      pts.push(iso(u + half + Math.cos(t) * rr, v + Math.sin(t) * rr));
    }
    for (let i = 0; i <= 12; i++) {
      const t = Math.PI / 2 + (i / 12) * Math.PI;
      pts.push(iso(u - half + Math.cos(t) * rr, v + Math.sin(t) * rr));
    }
    return pts;
  };
  const outer = ring(1), inner = ring(0.74);
  const stripes = [];
  for (let k = -3; k <= 3; k++) stripes.push(rectPts(u + k * 0.06 - 0.015, v - b * 0.7, u + k * 0.06 + 0.015, v + b * 0.7));
  pl.g((K) => {
    const g = K.g;
    fillPoly(g, outer, css(C.track));
    fillPoly(g, inner, css(C.field));
    if (K.d >= 1) {
      g.save();
      g.beginPath();
      poly(g, inner);
      g.clip();
      for (const s of stripes) fillPoly(g, s, "rgba(255,255,230,.1)");
      g.restore();
      g.strokeStyle = "rgba(255,250,240,.7)";
      g.lineWidth = K.px * 0.6;
      for (const k of [0.8, 0.87, 0.94]) {
        g.beginPath();
        poly(g, ring(k));
        g.stroke();
      }
      g.beginPath();
      poly(g, rectPts(u - a * 0.42, v - b * 0.5, u + a * 0.42, v + b * 0.5));
      g.stroke();
    }
  });
  pl.occupy(u - a, v - b, u + a, v + b);
}
/** A grass pitch with white markings. */
function pitch(pl, u, v, a, b) {
  const pts = rectPts(u - a, v - b, u + a, v + b), inner = rectPts(u - a * 0.9, v - b * 0.86, u + a * 0.9, v + b * 0.86);
  const long = a > b;
  const m0 = long ? iso(u, v - b * 0.86) : iso(u - a * 0.9, v), m1 = long ? iso(u, v + b * 0.86) : iso(u + a * 0.9, v);
  pl.g((K) => {
    const g = K.g;
    fillPoly(g, pts, css(C.field));
    if (K.d >= 1) {
      g.strokeStyle = "rgba(255,255,245,.75)";
      g.lineWidth = K.px * 0.6;
      g.beginPath();
      poly(g, inner);
      g.moveTo(m0[0], m0[1]);
      g.lineTo(m1[0], m1[1]);
      g.stroke();
    }
  });
  pl.occupy(u - a, v - b, u + a, v + b);
}

// --- streets ---------------------------------------------------------------------------------------------------

const RW = 0.03, PW = 0.022; // half the carriageway; the pavement on each side
function roadSegs(mask, ext = 0.08) {
  const E = 1 + ext;
  const s = [[0.5, 0.5, 0.5, E], [0.5, 0.5, E, 0.5], [-0.5, -E, -0.5, -0.5], [-E, -0.5, -0.5, -0.5]];
  if (mask & 1) s.push([0.5, -0.5 - ext, 0.5, 0.5]);
  if (mask & 2) s.push([-0.5 - ext, 0.5, 0.5, 0.5]);
  if (mask & 4) s.push([-0.5, -0.5, -0.5, 0.5 + ext]);
  if (mask & 8) s.push([-0.5, -0.5, 0.5 + ext, -0.5]);
  return s;
}
function paintRoads(K, mask) {
  const g = K.g, segs = roadSegs(mask), P = new Path2D();
  for (const [u0, v0, u1, v1] of segs) {
    const a = iso(u0, v0), b = iso(u1, v1);
    P.moveTo(a[0], a[1]);
    P.lineTo(b[0], b[1]);
  }
  g.lineCap = "round";
  g.lineJoin = "round";
  if (K.d === 0) {
    g.strokeStyle = "rgba(226,222,210,.75)";
    g.lineWidth = 2 * (RW + PW * 0.6);
    g.stroke(P);
    g.strokeStyle = "rgba(108,110,112,.8)";
    g.lineWidth = 2 * RW * 0.8;
    g.stroke(P);
    return;
  }
  g.strokeStyle = PAVE_CSS;
  g.lineWidth = 2 * (RW + PW);
  g.stroke(P);
  g.strokeStyle = ASPHALT_CSS;
  g.lineWidth = 2 * RW;
  g.stroke(P);
  if (K.d >= 2) {
    // dashed centre lines, anchored to the world (period 1/16 divides the lattice spacing)
    g.strokeStyle = "rgba(240,236,222,.75)";
    g.lineWidth = K.px * 0.7;
    g.lineCap = "butt";
    g.setLineDash([0.03125, 0.03125]);
    for (const [u0, v0, u1, v1] of segs) {
      const p0 = u0 === u1 ? v0 : u0;
      g.lineDashOffset = ((p0 % 0.0625) + 0.0625) % 0.0625;
      const a = iso(u0, v0), b = iso(u1, v1);
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
      g.stroke();
    }
    g.setLineDash([]);
  }
}

// --- buildings --------------------------------------------------------------------------------------------------

/** HDB block: slab (corridors on the long face, lift cores in the trim colour) or point block (vertical strips). */
function paintHdb(K, F, it) {
  const { n, S, along, point } = it;
  const g = K.g, h = it.h;
  const B = K.box(F, 0, h, S.wall, { top: shade(S.wall, -0.05) });
  const faces = facesOf(B);
  const band = Math.max(K.px * 1.2, 0.011);
  K.band(B, h - band, h, css(S.trim), css(shade(S.trim, -0.3)));
  if (K.d >= 1) {
    const vd = 0.017, top = h - band, sh = (top - vd) / n;
    K.band(B, 0, vd, "rgba(70,74,82,.62)", "rgba(36,38,46,.68)", 0.01, 0.99);
    const k = Math.max(1, Math.ceil(2.3 / (sh * K.upx)));
    for (const [A, Bp, lit] of faces) {
      const long = point || (along === 0) === lit;
      const P = new Path2D();
      for (let s = 0; s < n; s += k) {
        const z = vd + s * sh;
        if (long && !point) poly(P, fq(A, Bp, 0.02, 0.98, z + sh * 0.28, z + sh * 0.66));
        else if (point) {
          for (const t of [0.16, 0.36, 0.56, 0.76]) poly(P, fq(A, Bp, t, t + 0.1, z + sh * 0.25, z + sh * 0.7));
        } else {
          poly(P, fq(A, Bp, 0.3, 0.42, z + sh * 0.3, z + sh * 0.72));
          poly(P, fq(A, Bp, 0.58, 0.7, z + sh * 0.3, z + sh * 0.72));
        }
      }
      g.fillStyle = lit ? "rgba(66,74,88,.4)" : "rgba(18,22,30,.36)";
      g.fill(P);
      if (long && !point && K.d >= 2) {
        // the corridor parapets catch the light
        const Q = new Path2D();
        for (let s = 0; s < n; s += k) {
          const z = vd + s * sh;
          poly(Q, fq(A, Bp, 0.02, 0.98, z + sh * 0.66, z + sh * 0.8));
        }
        g.fillStyle = lit ? "rgba(255,255,250,.5)" : "rgba(220,224,230,.18)";
        g.fill(Q);
      }
    }
    if (point) {
      // the recessed service bay down the middle of each face, in the light trim
      for (const [A, Bp, lit] of faces) fillPoly(g, fq(A, Bp, 0.46, 0.54, vd, top), css(lit ? S.trim2 : shade(S.trim2, -0.3), 0.9));
    } else {
      const [LA, LB, Llit] = along === 0 ? faces[0] : faces[1];
      const cores = Math.max(it.a, it.b) > 0.24 ? [0.3, 0.7] : [0.5];
      for (const t of cores) fillPoly(g, fq(LA, LB, t - 0.03, t + 0.03, vd, top), css(Llit ? S.trim2 : shade(S.trim2, -0.3)));
      const [EA, EB, Elit] = along === 0 ? faces[1] : faces[0];
      fillPoly(g, fq(EA, EB, 0.12, 0.24, vd, top), css(Elit ? S.trim : shade(S.trim, -0.3), 0.7));
    }
  }
  // roof: lift motor rooms / water tanks, and solar panels up close
  if (K.d >= 1) {
    const m = Math.min(it.a, it.b);
    if (it.solar && K.d >= 2) {
      const sp = rectPts(it.u - it.a * 0.8, it.v - it.b * 0.7, it.u + it.a * 0.8, it.v + it.b * 0.7).map((p) => lift(p, h));
      fillPoly(g, sp, "rgba(38,58,96,.9)");
      g.strokeStyle = "rgba(150,180,220,.45)";
      g.lineWidth = K.px * 0.5;
      g.beginPath();
      const nl = 6;
      for (let q = 1; q < nl; q++) {
        const t = q / nl;
        const a0 = along === 0 ? iso(it.u - it.a * 0.8 + 1.6 * it.a * t, it.v - it.b * 0.7) : iso(it.u - it.a * 0.8, it.v - it.b * 0.7 + 1.4 * it.b * t);
        const a1 = along === 0 ? iso(it.u - it.a * 0.8 + 1.6 * it.a * t, it.v + it.b * 0.7) : iso(it.u + it.a * 0.8, it.v - it.b * 0.7 + 1.4 * it.b * t);
        g.moveTo(a0[0], a0[1] - h);
        g.lineTo(a1[0], a1[1] - h);
      }
      g.stroke();
    }
    const spots = point ? [[0, 0]] : along === 0 ? [[-it.a * 0.42, 0], [it.a * 0.42, 0]] : [[0, -it.b * 0.42], [0, it.b * 0.42]];
    for (const [du, dv] of spots) K.box(fp(it.u + du, it.v + dv, m * 0.55, m * 0.55), h, 0.016, [226, 224, 216], { outline: false });
  }
  if (it.crown) {
    // a coloured roof frame (the tall new estates)
    const T = fp(it.u, it.v, it.a * 0.92, it.b * 0.92).map((p) => lift(p, h));
    const T2 = T.map((p) => lift(p, 0.035));
    g.strokeStyle = css(S.trim);
    g.lineWidth = Math.max(K.px, 0.008);
    g.beginPath();
    poly(g, T2);
    for (let k = 1; k < 4; k++) {
      g.moveTo(T[k][0], T[k][1]);
      g.lineTo(T2[k][0], T2[k][1]);
    }
    g.stroke();
  }
}
/** Multi-storey car park: open decks, a parapet stripe, a roof garden or a court. */
function paintMscp(K, F, it) {
  const g = K.g, h = it.h;
  const B = K.box(F, 0, h, [226, 224, 216]);
  if (K.d >= 1) {
    const dh = h / it.n;
    for (const [A, Bp, lit] of facesOf(B)) K.strips(A, Bp, dh * 0.3, h - dh * 0.2, dh, dh * 0.48, lit ? "rgba(52,56,64,.62)" : "rgba(26,28,34,.66)", 0.03, 0.97);
  }
  K.band(B, h - 0.008, h, css(it.trim), css(shade(it.trim, -0.3)));
  const inset = fp(it.u, it.v, it.a * 0.86, it.b * 0.86).map((p) => lift(p, h));
  fillPoly(g, inset, css(it.garden ? C.lawn : C.court[0]));
  if (it.garden && K.d >= 1) {
    for (let k = 0; k < 4; k++) disc(g, lerp2(inset[0], inset[2], 0.2 + k * 0.2)[0], lerp2(inset[0], inset[2], 0.2 + k * 0.2)[1] - 0.008, 0.012, TREES[1].mid);
  }
}
/** Condominium tower: glass balconies on every face, a crown or a roof pavilion. */
function paintCondo(K, F, it) {
  const z0 = it.z0 || 0, h = it.h - z0, S = it.S;
  const B = K.box(F, z0, h, S.wall);
  if (K.d >= 1) {
    // glass balconies between white slab edges, one band per storey or per few storeys at small sizes
    const sh = 0.012 * Math.max(1, Math.ceil(2.6 / (0.012 * K.upx)));
    for (const [A, Bp, lit] of facesOf(B)) {
      K.strips(A, Bp, 0.024, h - 0.016, sh, sh * 0.58, lit ? css(S.glass, 0.85) : css(shade(S.glass, -0.4), 0.85), 0.07, 0.93);
      fillPoly(K.g, fq(A, Bp, 0.44, 0.56, 0.02, h - 0.01), lit ? css(S.wall) : css(shade(S.wall, -0.27)));
    }
    K.band(B, 0, 0.02, "rgba(60,70,80,.5)", "rgba(30,36,42,.55)", 0.04, 0.96);
  }
  if (it.crown) {
    const T = fp(it.u, it.v, it.a * 0.7, it.b * 0.7);
    const B2 = K.box(T, it.h, 0.03, S.accent, { outline: false });
    roofHip(K, B2.t, 0.03, S.accent, 0, 0.5);
  } else K.box(fp(it.u, it.v, it.a * 0.4, it.b * 0.4), it.h, 0.016, S.wall, { outline: false });
}
/** Office tower: curtain wall (glass) or stone, optional set-back, crown band and spire; it.z0 = podium top. */
function paintOffice(K, F, it) {
  const g = K.g, h = it.h, col = it.col, glass = it.glass !== false, z0 = it.z0 || 0;
  const h1 = it.set ? z0 + (h - z0) * it.set : h;
  const B = K.box(F, z0, h1 - z0, col, { glass });
  facade(K, B, h1 - z0, glass, it.stripe);
  let top = B, a = it.a, b = it.b, rel = h1 - z0;
  if (it.set) {
    a *= 0.7;
    b *= 0.7;
    top = K.box(fp(it.u, it.v, a, b), h1, h - h1, shade(col, 0.06), { glass });
    facade(K, top, h - h1, glass, it.stripe);
    rel = h - h1;
  }
  if (it.crown) K.band(top, rel - Math.max(0.012, (h - z0) * 0.035), rel, css(it.crown), css(shade(it.crown, -0.3)));
  if (it.spire && K.d >= 1) {
    const [x, y] = iso(it.u, it.v);
    g.strokeStyle = "rgba(236,238,236,.95)";
    g.lineWidth = Math.max(K.px, 0.006);
    g.beginPath();
    g.moveTo(x, y - h);
    g.lineTo(x, y - h - (h - z0) * 0.16);
    g.stroke();
  } else if (K.d >= 1 && !it.flat) K.box(fp(it.u - a * 0.2, it.v, a * 0.35, b * 0.35), h, 0.014, [160, 164, 166], { outline: false });
}
function facade(K, B, h, glass, stripe) {
  if (K.d < 1) return;
  const g = K.g;
  for (const [A, Bp, lit] of facesOf(B)) {
    if (glass) {
      // mullions and a sky reflection
      const n = Math.max(3, Math.round(Math.hypot(Bp[0] - A[0], Bp[1] - A[1]) * K.upx / 3.2));
      g.strokeStyle = lit ? "rgba(235,245,250,.28)" : "rgba(160,190,210,.16)";
      g.lineWidth = K.px * 0.6;
      g.beginPath();
      for (let k = 1; k < n; k++) {
        const p = lerp2(A, Bp, k / n);
        g.moveTo(p[0], p[1] - 0.004);
        g.lineTo(p[0], p[1] - h + 0.004);
      }
      g.stroke();
      if (lit) fillPoly(g, [lift(lerp2(A, Bp, 0.1), h * 0.95), lift(lerp2(A, Bp, 0.34), h * 0.95), lift(lerp2(A, Bp, 0.18), h * 0.35), lift(lerp2(A, Bp, -0.06), h * 0.35)], "rgba(255,255,255,.16)");
      if (K.d >= 2) K.strips(A, Bp, 0.02, h, 0.024, 0.0035, lit ? "rgba(255,255,255,.22)" : "rgba(10,20,30,.22)", 0, 1);
    } else {
      const rows = Math.max(1, Math.floor(h / 0.024));
      const cols = Math.max(2, Math.round(Math.hypot(Bp[0] - A[0], Bp[1] - A[1]) / 0.03));
      if (K.d >= 2 || rows * cols < 40) K.windows(A, Bp, 0.015, h - 0.01, rows, cols, lit ? "rgba(60,80,104,.55)" : "rgba(20,30,44,.5)");
      else K.strips(A, Bp, 0.02, h - 0.01, 0.024, 0.01, lit ? "rgba(60,80,104,.45)" : "rgba(20,30,44,.45)");
    }
    if (stripe) fillPoly(g, fq(A, Bp, 0, 1, h * 0.985, h), css(stripe, 0.9));
  }
}
/** A mall: a stone podium with a big coloured sign band, a tall glass atrium at the corner, a skylight and plant. */
function paintMall(K, F, it) {
  const g = K.g, h = it.h;
  const wall = it.wall || C.stone;
  const B = K.box(F, 0, h, wall, { top: [206, 204, 198] });
  const [, E, S, W] = B.b;
  // shopfront glazing at the base, the sign band above it
  K.band(B, h * 0.06, h * 0.34, "rgba(64,104,134,.78)", "rgba(34,56,74,.8)", 0.03, 0.97);
  K.band(B, h * 0.52, h * 0.82, css(it.sign), css(shade(it.sign, -0.3)), 0.02, 0.98);
  if (K.d >= 2) {
    // letters on the sign
    const P = new Path2D();
    for (let k = 0; k < 7; k++) poly(P, fq(W, S, 0.12 + k * 0.1, 0.17 + k * 0.1, h * 0.6, h * 0.74));
    g.fillStyle = "rgba(255,255,255,.9)";
    g.fill(P);
  }
  const along = it.a >= it.b ? 0 : 1;
  const T = (u, v, a, b, z) => fp(u, v, a, b).map((p) => lift(p, z));
  // the skylight: a glass ridge along the long axis (dark glass with mullions)
  const sk = along === 0 ? T(it.u - it.a * 0.1, it.v, it.a * 0.62, it.b * 0.16, h) : T(it.u, it.v - it.b * 0.1, it.a * 0.16, it.b * 0.62, h);
  roofGable(K, sk, 0.024, [112, 160, 186], [170, 200, 214], along);
  // rooftop plant
  if (K.d >= 1) {
    for (const [du, dv] of [[0.55, -0.5], [0.7, -0.2], [-0.6, 0.55]]) K.box(fp(it.u + it.a * du, it.v + it.b * dv, 0.022, 0.016), h, 0.012, [176, 178, 176], { outline: false });
  }
  // the glass atrium of the entrance, rising above the front face
  const au = along === 0 ? it.u + it.a * 0.45 : it.u + it.a - 0.035, av = along === 0 ? it.v + it.b - 0.035 : it.v + it.b * 0.45;
  const At = K.box(fp(au, av, along === 0 ? 0.07 : 0.05, along === 0 ? 0.05 : 0.07), 0, h * 1.3, [128, 178, 204], { glass: true });
  facade(K, At, h * 1.3, true);
}
/** A house: walls and a gable or hip roof; windows and a porch up close. */
function paintHouse(K, F, it) {
  const g = K.g;
  const B = K.box(F, 0, it.hw, it.wall);
  if (K.d >= 2) {
    const [, E, S, W] = B.b;
    K.windows(W, S, it.hw * 0.2, it.hw * 0.85, 2, Math.max(2, Math.round(it.a * 40)), "rgba(50,62,76,.6)");
    K.windows(S, E, it.hw * 0.2, it.hw * 0.85, 2, Math.max(1, Math.round(it.b * 40)), "rgba(24,30,40,.55)");
  }
  if (it.flat) {
    K.box(fp(it.u, it.v, it.a * 0.9, it.b * 0.9), it.hw, 0.006, shade(it.wall, 0.04), { outline: false });
    return;
  }
  if (it.hip) roofHip(K, B.t, it.hr, it.roof, it.along, it.k ?? 0.3);
  else roofGable(K, B.t, it.hr, it.roof, it.wall, it.along);
}
/** A row of terraced houses or shophouses: units side by side, each its own colour, drawn back to front. */
function paintRow(K, F, it) {
  const { n, along, units } = it;
  const g = K.g;
  for (let k = 0; k < n; k++) {
    const q = units[k];
    const B = K.box(q.F, 0, it.hw, q.wall, { outline: K.d >= 2 });
    if (it.shop && K.d >= 1) {
      const fr = it.front; // which visible face is the front: "sw", "se" or null (back)
      for (const [A, Bp, lit] of facesOf(B)) {
        const isFront = (fr === "sw" && lit) || (fr === "se" && !lit);
        if (!isFront) continue;
        fillPoly(g, fq(A, Bp, 0, 1, 0, it.hw * 0.36), lit ? "rgba(60,48,40,.5)" : "rgba(30,24,20,.55)");
        if (K.d >= 2) {
          const sh = css(q.shutter);
          fillPoly(g, fq(A, Bp, 0.18, 0.4, it.hw * 0.48, it.hw * 0.82), sh);
          fillPoly(g, fq(A, Bp, 0.6, 0.82, it.hw * 0.48, it.hw * 0.82), sh);
        }
      }
    }
    roofGable(K, B.t, it.hr, q.roof, q.wall, along);
  }
}
/** Industrial shed: a low gable (metal) or a sawtooth roof, loading doors. */
function paintShed(K, F, it) {
  const g = K.g;
  const B = K.box(F, 0, it.hw, it.wall);
  if (K.d >= 1) {
    for (const [A, Bp, lit] of facesOf(B)) {
      const n = Math.max(1, Math.round(Math.hypot(Bp[0] - A[0], Bp[1] - A[1]) / 0.07));
      const P = new Path2D();
      for (let k = 0; k < n; k++) poly(P, fq(A, Bp, (k + 0.25) / n, (k + 0.7) / n, 0, it.hw * 0.62));
      g.fillStyle = lit ? "rgba(90,96,104,.55)" : "rgba(40,44,50,.6)";
      g.fill(P);
    }
    if (it.stripe) K.band(B, it.hw * 0.78, it.hw * 0.92, css(it.stripe), css(shade(it.stripe, -0.3)));
  }
  if (it.saw) {
    const m = it.saw, along = it.along;
    for (let k = 0; k < m; k++) {
      const T = along === 0 ? fp(it.u - it.a + (it.a * 2 * (k + 0.5)) / m, it.v, it.a / m, it.b) : fp(it.u, it.v - it.b + (it.b * 2 * (k + 0.5)) / m, it.a, it.b / m);
      roofGable(K, T.map((p) => lift(p, it.hw)), it.hr, it.roof, it.wall, 1 - along);
    }
  } else if (it.hr) roofGable(K, B.t, it.hr, it.roof, it.wall, it.along);
  else {
    fillPoly(g, B.t, css(it.roof));
    if (K.d >= 1) {
      const inner = fp(it.u, it.v, it.a * 0.9, it.b * 0.9).map((p) => lift(p, it.hw));
      g.strokeStyle = "rgba(255,255,255,.25)";
      g.lineWidth = K.px * 0.6;
      g.beginPath();
      poly(g, inner);
      g.stroke();
    }
  }
}

// --- layouts -----------------------------------------------------------------------------------------------------

/** Place an HDB block (slab or point) with its paved apron and a covered walkway to the nearest street. */
function hdbBlock(pl, u, v, a, b, n, S, o = {}) {
  const point = o.point || false;
  const along = a >= b ? 0 : 1;
  apron(pl, u, v, a, b);
  pl.box(u, v, a, b, H(n), paintHdb, { data: { n, S, along, point, crown: o.crown, solar: o.solar ?? true } });
  if (o.walk !== false) {
    // to the nearest lattice street (u or v = ±0.5), if one is close
    const cands = [[Math.abs(v + b - 0.5), "v+"], [Math.abs(v - b + 0.5), "v-"], [Math.abs(u + a - 0.5), "u+"], [Math.abs(u - a + 0.5), "u-"]].sort((p, q) => p[0] - q[0]);
    const [dist, side] = cands[0];
    if (dist < 0.2) {
      if (side === "v+") walkway(pl, u, v + b + 0.02, u, 0.5 - 0.05);
      else if (side === "v-") walkway(pl, u, v - b - 0.02, u, -0.5 + 0.05);
      else if (side === "u+") walkway(pl, u + a + 0.02, v, 0.5 - 0.05, v);
      else walkway(pl, u - a - 0.02, v, -0.5 + 0.05, v);
    }
  }
}
function slotBlock(pl, slot, n, S, kind) {
  const [cu, cv, hu, hv] = ctr(SLOT[slot]);
  if (kind === "point") hdbBlock(pl, cu, cv, Math.min(0.085, hu - 0.06), Math.min(0.085, hv - 0.06), Math.round(n * 1.35), S, { point: true, crown: n > 24 });
  else if (hu >= hv) hdbBlock(pl, cu, cv, hu - 0.05, 0.052, n, S);
  else hdbBlock(pl, cu, cv, 0.052, hv - 0.05, n, S);
}

/** Drop one of the central block's inner streets now and then (a cul-de-sac, a bigger superblock), so the street
 *  lattice is not the same in every cell; the streets that cross hex edges always stay, so the network joins up. */
function varyStreets(pl, p = 0.35) {
  if (pl.r() < p) pl.mask &= ~(1 << Math.floor(pl.r() * 4));
}

function layHdb(pl, v, L) {
  const S = HDB_SCHEMES[v % 8], S2 = HDB_SCHEMES[(v + 3) % 8];
  const r = pl.r;
  varyStreets(pl, 0.4);
  const range = [[10, 12], [12, 16], [16, 22], [28, 40]][L];
  const st = () => Math.round(range[0] + r() * (range[1] - range[0]));
  const pat = v % 4;
  if (pat === 0) {
    const rows = L >= 2 ? [-0.28, 0.02, 0.3] : [-0.2, 0.2];
    rows.forEach((vv, k) => hdbBlock(pl, (r() - 0.5) * 0.05, vv, 0.33 - r() * 0.04, 0.052, st(), k % 2 ? S2 : S));
    if (L < 2) playground(pl, 0, 0, 0.06);
  } else if (pat === 1) {
    hdbBlock(pl, -0.04, -0.3, 0.26, 0.05, st(), S);
    hdbBlock(pl, 0.04, 0.3, 0.26, 0.05, st(), S);
    hdbBlock(pl, -0.3, 0.05, 0.05, 0.18, st(), S2);
    hdbBlock(pl, 0.3, -0.05, 0.05, 0.18, st(), S2);
    playground(pl, -0.02, 0.02, 0.06);
    court(pl, 0.12, -0.12, 0.06, 0.04, C.court[(v >> 2) % 4]);
  } else if (pat === 2) {
    const n = Math.round(st() * 1.3);
    for (const [du, dv] of [[-0.22, -0.22], [0.22, -0.22], [-0.22, 0.22], [0.22, 0.22]]) {
      hdbBlock(pl, du, dv, 0.08, 0.08, n + Math.round((r() - 0.5) * 4), S, { point: true, crown: L >= 3, walk: false });
    }
    if (L >= 2) pl.box(0, 0, 0.1, 0.1, H(5), paintMscp, { data: { n: 5, trim: S.trim, garden: true } });
    else playground(pl, 0, 0, 0.07);
  } else {
    hdbBlock(pl, -0.08, -0.28, 0.3, 0.05, st(), S);
    hdbBlock(pl, 0.26, 0.02, 0.05, 0.24, st(), S);
    hdbBlock(pl, -0.24, 0.26, 0.17, 0.05, st(), S2);
    court(pl, -0.12, 0.02, 0.07, 0.045, C.court[(v >> 2) % 4]);
  }
  // the smaller blocks: more of them, and taller, in denser estates
  const pBlock = [0.3, 0.45, 0.6, 0.72][L];
  let mscp = pat === 2 && L >= 2, centre = false;
  for (const s of MINOR) {
    const t = r();
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    if (!centre && r() < 0.09) {
      // the estate's hawker centre, or a neighbourhood centre: shops under awnings with flats above
      centre = true;
      if (r() < 0.5) hawker(pl, cu, cv, hu - 0.06, hv - 0.06);
      else neighbourhoodCentre(pl, cu, cv, hu - 0.05, hv - 0.06, S);
    } else if (t < pBlock) slotBlock(pl, s, st(), r() < 0.5 ? S : S2, L >= 2 && r() < 0.6 ? "point" : "slab");
    else if (t < pBlock + 0.14 && !mscp) {
      mscp = true;
      pl.box(cu, cv, hu - 0.07, hv - 0.07, H(5), paintMscp, { data: { n: 5, trim: S.trim, garden: r() < 0.6 } });
    } else if (t < pBlock + 0.26) court(pl, cu, cv, Math.min(0.08, hu - 0.06), Math.min(0.05, hv - 0.06), C.court[Math.floor(r() * 4)]);
    else if (t < pBlock + 0.36) playground(pl, cu, cv, 0.055);
    else if (t < pBlock + 0.44) carpark(pl, cu - hu + 0.04, cv - hv + 0.04, cu + hu - 0.04, cv + hv - 0.04, 0.6);
  }
  streetTrees(pl, { flowers: 0.05 });
  scatterTrees(pl, [0.5, 0.42, 0.36, 0.3][L]);
}

/** A neighbourhood centre: a low block with shops at the void-deck level behind coloured awnings, flats above. */
function neighbourhoodCentre(pl, u, v, a, b, S) {
  apron(pl, u, v, a, b, 0.024, C.paveWarm);
  pl.box(u, v, a, b, H(4), (K, F, it) => {
    const B = K.box(F, 0, it.h, S.wall);
    K.band(B, 0, it.h * 0.3, "rgba(70,62,54,.6)", "rgba(36,30,26,.65)", 0.02, 0.98);
    K.band(B, it.h * 0.3, it.h * 0.38, css(S.trim), css(shade(S.trim, -0.3)), 0, 1);
    if (K.d >= 1) for (const [A, Bp, lit] of facesOf(B)) K.strips(A, Bp, it.h * 0.45, it.h - 0.01, 0.012, 0.006, lit ? "rgba(66,74,88,.4)" : "rgba(18,22,30,.36)", 0.04, 0.96);
    K.band(B, it.h - 0.01, it.h, css(S.trim), css(shade(S.trim, -0.3)));
  });
}

const CONDO_SCHEMES = [
  { wall: [246, 246, 242], glass: [126, 182, 196], accent: [96, 90, 84] },
  { wall: [236, 230, 218], glass: [110, 160, 170], accent: [150, 110, 80] },
  { wall: [232, 236, 240], glass: [96, 140, 178], accent: [70, 80, 96] },
  { wall: [244, 240, 232], glass: [140, 190, 180], accent: [180, 140, 96] },
];
function condoTower(pl, u, v, a, b, n, S, crown) {
  apron(pl, u, v, a, b, 0.02, C.plaza);
  pl.box(u, v, a, b, H(n), paintCondo, { data: { n, S, crown }, extra: crown ? 0.06 : 0.02 });
}
function compoundWall(pl, u0, v0, u1, v1) {
  const pts = rectPts(u0, v0, u1, v1);
  pl.g((K) => {
    if (K.d < 1) return;
    K.g.strokeStyle = "rgba(240,236,226,.9)";
    K.g.lineWidth = Math.max(K.px * 0.8, 0.006);
    K.g.beginPath();
    poly(K.g, pts);
    K.g.stroke();
  });
}
function layCondo(pl, v, L) {
  const r = pl.r, S = CONDO_SCHEMES[v % 4];
  varyStreets(pl, 0.3);
  const [lo, hi] = [[5, 8], [16, 24], [30, 40]][L];
  const st = () => Math.round(lo + r() * (hi - lo));
  compoundWall(pl, -0.45, -0.45, 0.45, 0.45);
  lawnPatch(pl, -0.43, -0.43, 0.43, 0.43, C.lawnLit);
  const lagoon = v % 2 === 1;
  const pc = L === 0 ? [0, 0.12] : [0.04, 0.16];
  if (L === 0) {
    // low-rise blocks in a U around the pool
    condoBlock(pl, -0.08, -0.3, 0.26, 0.07, st(), S);
    condoBlock(pl, -0.3, 0.04, 0.07, 0.2, st(), S);
    condoBlock(pl, 0.26, -0.02, 0.07, 0.2, st(), S);
    pool(pl, pc[0], pc[1], 0.13, 0.07, lagoon);
  } else {
    const towers = L === 2 && v % 3 !== 0 ? [[-0.24, -0.24], [0.2, -0.27], [-0.27, 0.16]] : [[-0.22, -0.22], [0.2, -0.22]];
    for (const [du, dv] of towers) condoTower(pl, du, dv, 0.09, 0.09, st() + Math.round((r() - 0.5) * 4), S, L === 2 || r() < 0.4);
    pool(pl, pc[0], pc[1], 0.15, 0.08, lagoon);
  }
  // clubhouse and a tennis court
  pl.box(-0.24, 0.3, 0.09, 0.05, H(1), (K, F, it) => {
    const B = K.box(F, 0, it.h, [236, 240, 240], { glass: true });
    facade(K, B, it.h, true);
    K.box(fp(it.u, it.v, it.a * 1.1, it.b * 1.2), it.h, 0.008, [240, 238, 232], { outline: false });
  });
  court(pl, 0.32, 0.3, 0.06, 0.1, C.court[0]);
  // palms around the pool deck, lush planting inside the wall
  for (let k = 0; k < 6; k++) {
    const t = (k / 6) * TAU;
    const pu = pc[0] + Math.cos(t) * 0.21, pv = pc[1] + Math.sin(t) * 0.12;
    if (pl.free(pu, pv, 0.01)) pl.tree(pu, pv, 0.03, 0, { palm: true });
  }
  // minor blocks: smaller condos or gardens with a pool
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    const t = r();
    if (t < 0.45) {
      condoTower(pl, cu, cv, Math.min(0.08, hu - 0.07), Math.min(0.08, hv - 0.07), Math.round(st() * 0.6), CONDO_SCHEMES[(v + 1) % 4], false);
    } else if (t < 0.7) {
      condoBlock(pl, cu, cv, hu - 0.07, Math.min(0.07, hv - 0.06), Math.max(4, Math.round(st() * 0.3)), CONDO_SCHEMES[(v + 2) % 4]);
    } else if (t < 0.82) pool(pl, cu, cv, Math.min(0.1, hu - 0.08), Math.min(0.06, hv - 0.08), true);
  }
  streetTrees(pl, { palm: 0.25 });
  scatterTrees(pl, 0.55, { palm: 0.25 });
}
function condoBlock(pl, u, v, a, b, n, S) {
  apron(pl, u, v, a, b, 0.02, C.plaza);
  pl.box(u, v, a, b, H(n), (K, F, it) => {
    const B = K.box(F, 0, it.h, S.wall);
    if (K.d >= 1) {
      const sh = 0.012 * Math.max(1, Math.ceil(2.6 / (0.012 * K.upx)));
      for (const [A, Bp, lit] of facesOf(B)) K.strips(A, Bp, 0.022, it.h - 0.01, sh, sh * 0.58, lit ? css(S.glass, 0.85) : css(shade(S.glass, -0.4), 0.85), 0.04, 0.96);
    }
    roofHip(K, B.t, 0.03, S.accent, a >= b ? 0 : 1, 0.25);
  }, { extra: 0.03 });
}

function layLanded(pl, v, L) {
  const r = pl.r;
  varyStreets(pl, 0.3);
  const roofs = [pick(C.tile, r()), pick(C.tile, r()), r() < 0.25 ? pick(C.slate, r()) : pick(C.tile, r())];
  const walls = [C.white, C.cream, pick(C.pastel, r()), [236, 230, 220]];
  // a lane through the middle of the central block
  const laneV = r() < 0.5;
  const lane = laneV ? rectPts(-0.02, -0.5, 0.02, 0.5) : rectPts(-0.5, -0.02, 0.5, 0.02);
  pl.g((K) => fillPoly(K.g, lane, css(K.d ? [118, 120, 122] : [150, 150, 148])));
  if (laneV) pl.occupy(-0.035, -0.5, 0.035, 0.5);
  else pl.occupy(-0.5, -0.035, 0.5, 0.035);
  const kind = L === 2 ? "terrace" : L === 1 ? "semi" : "bungalow";
  const rows = laneV
    ? [[-0.42, -0.05, 1], [0.05, 0.42, 1]] // rows along v, west and east of the lane
    : [[-0.42, -0.05, 0], [0.05, 0.42, 0]];
  for (const [s0, s1, alongV] of rows) {
    // each half of the central block: two rows back to back (terraces), pairs (semis) or two bungalows
    if (kind === "terrace") {
      const d = (s1 - s0 - 0.03) / 2;
      terraceRow(pl, alongV, s0 + d / 2, -0.4, 0.4, d / 2 - 0.012, walls, roofs);
      terraceRow(pl, alongV, s1 - d / 2, -0.4, 0.4, d / 2 - 0.012, walls, roofs);
    } else if (kind === "semi") {
      const c = (s0 + s1) / 2;
      for (let k = 0; k < 4; k++) {
        const t = -0.3 + k * 0.2;
        semiPair(pl, alongV, c, t, walls, roofs);
      }
    } else {
      const c = (s0 + s1) / 2;
      for (const t of [-0.2, 0.2]) bungalow(pl, alongV, c, t, walls, roofs);
    }
  }
  // minor blocks
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    const t = r();
    if (kind === "bungalow" || t < 0.3) bungalow(pl, hu < hv ? 1 : 0, hu < hv ? cu : cv, hu < hv ? cv : cu, walls, roofs, 0.8);
    else if (kind === "semi" || t < 0.5) {
      semiPair(pl, hu < hv ? 1 : 0, hu < hv ? cu : cv, (hu < hv ? cv : cu) - 0.09, walls, roofs);
      semiPair(pl, hu < hv ? 1 : 0, hu < hv ? cu : cv, (hu < hv ? cv : cu) + 0.09, walls, roofs);
    } else terraceRow(pl, hu < hv ? 1 : 0, hu < hv ? cu : cv, (hu < hv ? cv - hv : cu - hu) + 0.05, (hu < hv ? cv + hv : cu + hu) - 0.05, 0.065, walls, roofs);
  }
  streetTrees(pl, { flowers: 0.12 });
  scatterTrees(pl, [0.75, 0.55, 0.35][L], { flowers: 0.1 });
}
/** A row of terraced houses along u (alongV = 0) or v, centred on the perpendicular coordinate c, from s0 to s1. */
function terraceRow(pl, alongV, c, s0, s1, d, walls, roofs) {
  const r = pl.r;
  const w = 0.034, n = Math.max(2, Math.floor((s1 - s0) / w));
  const len = n * w, mid = (s0 + s1) / 2;
  const u = alongV ? c : mid, v = alongV ? mid : c;
  const a = alongV ? d : len / 2, b = alongV ? len / 2 : d;
  const units = [];
  const base = pick(roofs, r());
  for (let k = 0; k < n; k++) {
    const t = mid - len / 2 + (k + 0.5) * w;
    const F = alongV ? fp(c, t, d, w / 2) : fp(t, c, w / 2, d);
    units.push({ F, wall: pick(walls, r()), roof: shade(base, (r() - 0.5) * 0.14) });
  }
  pl.box(u, v, a, b, H(2), paintRow, { data: { n, along: alongV ? 0 : 1, units, hw: H(2), hr: 0.03 }, extra: 0.03 });
}
function semiPair(pl, alongV, c, t, walls, roofs) {
  const r = pl.r;
  const roof = pick(roofs, r()), wall = pick(walls, r());
  const w = 0.05, d = 0.07;
  for (const sg of [-1, 1]) {
    const tt = t + sg * w * 0.5;
    const u = alongV ? c : tt, v = alongV ? tt : c;
    const a = alongV ? d : w * 0.5, b = alongV ? w * 0.5 : d;
    pl.box(u, v, a, b, H(2), paintHouse, { data: { hw: H(2), hr: 0.032, wall, roof, along: alongV ? 0 : 1 }, extra: 0.033 });
  }
}
function bungalow(pl, alongV, c, t, walls, roofs, f = 1) {
  const r = pl.r;
  const u = alongV ? c : t, v = alongV ? t : c;
  const a = (alongV ? 0.09 : 0.12) * f, b = (alongV ? 0.12 : 0.09) * f;
  lawnPatch(pl, u - a - 0.05, v - b - 0.05, u + a + 0.05, v + b + 0.05, C.lawnLit);
  pl.box(u, v, a, b, H(2), paintHouse, { data: { hw: H(2), hr: 0.045, wall: pick(walls, r()), roof: pick(roofs, r()), along: a >= b ? 0 : 1, hip: true, k: 0.35, flat: r() < 0.15 }, extra: 0.05 });
  if (r() < 0.6) pool(pl, u + (alongV ? a + 0.05 : 0), v + (alongV ? 0 : b + 0.05), alongV ? 0.025 : 0.05, alongV ? 0.05 : 0.025);
}

function layShophouse(pl, v, L) {
  const r = pl.r;
  pl.wash = C.paveWarm;
  pl.washA = 0.45;
  const roofs = [C.tile[0], C.tile[1], C.tile[3]];
  const n = L ? 3 : 2;
  // the central block: four rows, fronts on the lattice streets and on a street through the middle
  const mid = rectPts(-0.5, -0.03, 0.5, 0.03);
  pl.g((K) => fillPoly(K.g, mid, css(K.d ? C.asphalt : [140, 140, 138])));
  pl.occupy(-0.5, -0.04, 0.5, 0.04);
  const D = 0.13;
  shopRow(pl, 0, -0.43 + D / 2, -0.41, 0.41, D / 2, -1, n + (r() < 0.3 ? 1 : 0), roofs);
  shopRow(pl, 0, -0.05 - D / 2, -0.41, 0.41, D / 2, 1, n, roofs);
  shopRow(pl, 0, 0.05 + D / 2, -0.41, 0.41, D / 2, -1, n, roofs);
  shopRow(pl, 0, 0.43 - D / 2, -0.41, 0.41, D / 2, 1, n + (r() < 0.3 ? 1 : 0), roofs);
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    if (hu >= hv) {
      shopRow(pl, 0, cv - hv + D / 2 + 0.01, cu - hu + 0.02, cu + hu - 0.02, D / 2, -1, n, roofs);
      if (hv > 0.17) shopRow(pl, 0, cv + hv - D / 2 - 0.01, cu - hu + 0.02, cu + hu - 0.02, D / 2, 1, n, roofs);
    } else {
      shopRow(pl, 1, cu - hu + D / 2 + 0.01, cv - hv + 0.02, cv + hv - 0.02, D / 2, -1, n, roofs);
      if (hu > 0.17) shopRow(pl, 1, cu + hu - D / 2 - 0.01, cv - hv + 0.02, cv + hv - 0.02, D / 2, 1, n, roofs);
    }
  }
  streetTrees(pl, { p: 0.6, flowers: 0.1 });
  scatterTrees(pl, 0.25);
}
/** A shophouse row along u (alongV 0) or v at perpendicular coordinate c, fronting -1 (toward -c) or +1. */
function shopRow(pl, alongV, c, s0, s1, d, front, storeys, roofs) {
  const r = pl.r;
  const w = 0.044, n = Math.max(2, Math.floor((s1 - s0) / w));
  const len = n * w, mid = (s0 + s1) / 2;
  const units = [];
  for (let k = 0; k < n; k++) {
    const t = mid - len / 2 + (k + 0.5) * w;
    const F = alongV ? fp(c, t, d, w / 2) : fp(t, c, w / 2, d);
    units.push({ F, wall: pick(C.pastel, r()), roof: shade(pick(roofs, r()), (r() - 0.5) * 0.12), shutter: pick([[70, 120, 96], [120, 84, 60], [60, 96, 130], [180, 150, 90]], r()) });
  }
  const u = alongV ? c : mid, v = alongV ? mid : c;
  const a = alongV ? d : len / 2, b = alongV ? len / 2 : d;
  // the visible face that is the front: rows along u fronting +v show it on the SW face, rows along v fronting +u on the SE
  const fr = front > 0 ? (alongV ? "se" : "sw") : null;
  pl.box(u, v, a, b, H(storeys), paintRow, { data: { n, along: alongV ? 1 : 0, units, hw: H(storeys), hr: 0.028, shop: true, front: fr }, extra: 0.03 });
}

function layCommercial(pl, v, L, o = {}) {
  const r = pl.r;
  pl.wash = C.plaza;
  pl.washA = 0.5;
  const glassA = pick(C.glass, r()), glassB = pick(C.glass, r());
  const sign = pick([[204, 62, 56], [40, 140, 150], [226, 140, 40], [70, 96, 170], [130, 70, 140]], r());
  if (L === 0) {
    mall(pl, 0, 0.02, 0.36, 0.3, 7, sign);
  } else if (L === 1) {
    mall(pl, 0.02, 0.1, 0.36, 0.26, 6, sign);
    tower(pl, -0.12, -0.31, 0.13, 0.09, H(18 + r() * 8), glassA, { set: r() < 0.3 ? 0.7 : 0 });
  } else {
    // a plaza with two or three towers on podiums
    apron(pl, 0, 0, 0.4, 0.4, 0.02, C.plaza);
    const tall = L === 3 ? [46, 72] : [28, 42];
    const spots = L === 3 ? [[-0.2, -0.2, 0.12, 0.11], [0.2, -0.16, 0.1, 0.12], [-0.16, 0.22, 0.11, 0.1], [0.22, 0.24, 0.09, 0.09]] : [[-0.18, -0.16, 0.12, 0.11], [0.18, 0.12, 0.11, 0.12]];
    spots.forEach(([du, dv, a, b], k) => {
      const n = tall[0] + r() * (tall[1] - tall[0]);
      const stone = r() < 0.2;
      tower(pl, du, dv, a, b, H(n), stone ? pick(C.towerTone, r()) : k % 2 ? glassB : glassA, { set: r() < 0.4 ? 0.6 + r() * 0.15 : 0, spire: L === 3 && k === 0, crown: r() < 0.45 ? pick([[230, 230, 226], [200, 170, 110], [120, 180, 200]], r()) : null, glass: !stone });
    });
    // sky-garden trees on the plaza
    for (const [du, dv] of [[0.02, -0.02], [0.05, 0.05], [-0.05, 0.02]]) pl.tree(du, dv, 0.035, 1);
  }
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    const t = r();
    const a = Math.min(0.1, hu - 0.06), b = Math.min(0.1, hv - 0.06);
    if (L >= 2 && t < 0.85) tower(pl, cu, cv, a, b, H((L === 3 ? 34 : 18) + r() * (L === 3 ? 26 : 14)), pick(C.glass, r()), { set: r() < 0.3 ? 0.65 : 0, glass: r() < 0.8 });
    else if (L === 1 && t < 0.6) tower(pl, cu, cv, a, b, H(8 + r() * 10), pick(C.glass, r()), { glass: r() < 0.6 });
    else if (L === 0 && t < 0.45) tower(pl, cu, cv, a, b, H(5 + r() * 6), pick([C.stone, C.cream, [210, 214, 220]], r()), { glass: false, flat: true });
    else if (t < 0.75) carpark(pl, cu - hu + 0.04, cv - hv + 0.04, cu + hu - 0.04, cv + hv - 0.04, 0.7);
  }
  streetTrees(pl, { pals: [0, 0, 1] });
  scatterTrees(pl, L >= 2 ? 0.25 : 0.35);
}
function mall(pl, u, v, a, b, n, sign) {
  apron(pl, u, v, a, b, 0.025, C.plaza);
  pl.box(u, v, a, b, H(n), paintMall, { data: { sign }, extra: H(n) * 0.32 });
}
function tower(pl, u, v, a, b, h, col, o = {}) {
  apron(pl, u, v, a, b, 0.02, C.plaza);
  pl.box(u, v, a, b, h, paintOffice, { data: { col, set: o.set || 0, spire: o.spire, crown: o.crown, glass: o.glass, flat: o.flat, stripe: o.stripe }, extra: o.spire ? h * 0.18 : 0.02, shadowH: Math.min(h, 0.5) });
}

function layHotel(pl, v, L) {
  const r = pl.r;
  if (L === 0) {
    // resort: low tiled-roof wings among palms around a big lagoon pool
    pl.wash = C.lawnLit;
    pool(pl, 0.0, 0.1, 0.17, 0.11, true, C.sand);
    for (const [du, dv, a, b] of [[-0.2, -0.28, 0.2, 0.06], [0.28, -0.12, 0.06, 0.16], [-0.3, 0.12, 0.06, 0.14]]) {
      pl.box(du, dv, a, b, H(3), paintHouse, { data: { hw: H(3), hr: 0.05, wall: C.cream, roof: pick(C.tile, r()), along: a >= b ? 0 : 1, hip: true, k: 0.2 }, extra: 0.05 });
    }
    scatterTrees(pl, 0.5, { palm: 0.7 });
  } else {
    const n = L === 2 ? 34 : 22;
    apron(pl, 0, 0, 0.4, 0.4, 0, C.plaza);
    pl.box(-0.02, 0.18, 0.34, 0.18, H(3), (K, F, it) => {
      const B = K.box(F, 0, it.h, C.stone);
      facade(K, B, it.h, false);
      fillPoly(K.g, fp(it.u + 0.1, it.v, 0.12, 0.08).map((p) => lift(p, it.h)), css(C.pool));
    });
    const S = { wall: pick([C.white, C.cream, [232, 226, 236]], r()), glass: pick(C.glass, r()), accent: [176, 140, 96] };
    pl.box(-0.12, -0.2, 0.2, 0.08, H(n), paintCondo, { data: { n, S, crown: true }, extra: 0.07 });
    // porte-cochère
    pl.box(0.26, -0.24, 0.07, 0.06, 0.03, (K, F, it) => {
      K.box(fp(it.u, it.v, 0.06, 0.05), 0.026, 0.008, [240, 238, 230]);
    }, { shadow: false });
    for (let k = 0; k < 5; k++) pl.tree(-0.35 + k * 0.14, 0.4, 0.03, 0, { palm: true });
  }
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    if (r() < 0.35) pool(pl, cu, cv, hu - 0.1, Math.min(0.06, hv - 0.08), true);
  }
  streetTrees(pl, { palm: 0.5 });
  scatterTrees(pl, 0.5, { palm: 0.5 });
}

function layWhite(pl, v, L) {
  const r = pl.r;
  pl.wash = C.plaza;
  const tall = [[12, 18], [24, 36], [40, 60]][L];
  const S = CONDO_SCHEMES[v % 4];
  apron(pl, 0, 0.08, 0.36, 0.3, 0.02, C.plaza);
  pl.box(0, 0.08, 0.36, 0.3, H(4), paintMall, { data: { sign: pick([[40, 140, 150], [204, 62, 56], [226, 150, 50]], r()) }, extra: H(4) * 0.32 });
  const n1 = tall[0] + r() * (tall[1] - tall[0]);
  // an office tower and a residential tower standing on the retail podium
  pl.box(-0.18, -0.06, 0.1, 0.1, H(n1), paintOffice, { z0: H(4), data: { col: pick(C.glass, r()), set: 0, crown: [230, 230, 226] }, extra: 0.03, shadowH: 0.5, occ: false });
  pl.box(0.18, 0.2, 0.09, 0.09, H(n1 * 0.85), paintCondo, { z0: H(4), data: { n: n1 * 0.85, S, crown: true }, extra: 0.06, shadowH: 0.5, occ: false });
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    if (r() < 0.6) tower(pl, cu, cv, Math.min(0.09, hu - 0.06), Math.min(0.09, hv - 0.06), H(tall[0] * 0.7 + r() * 8), pick(C.glass, r()), { glass: r() < 0.6 });
  }
  streetTrees(pl, { pals: [1, 0] });
  scatterTrees(pl, 0.3);
}

function layBusinessPark(pl, v, L) {
  const r = pl.r;
  pl.wash = C.lawnLit;
  pl.washA = 0.6;
  pl.mask = 0b0101; // the campus spans the central block from north-west to south-east
  const pond = blobUV(0.06, 0.02, 0.16, 0.1, r);
  pl.g((K) => fillPoly(K.g, pond, css(C.pond)));
  pl.occupy(-0.12, -0.1, 0.24, 0.14);
  const glass = pick([[70, 128, 150], [64, 116, 140], [86, 140, 128], [76, 110, 150]], r());
  const n = L ? 7 : 5;
  for (const [du, dv, a, b] of [[-0.2, -0.3, 0.2, 0.08], [0.3, -0.12, 0.08, 0.2], [-0.25, 0.28, 0.17, 0.08], [0.76, 0.24, 0.13, 0.1]]) {
    apron(pl, du, dv, a, b, 0.02, C.pave);
    pl.box(du, dv, a, b, H(n), (K, F, it) => {
      const B = K.box(F, 0, it.h, glass, { glass: true, top: [226, 228, 226] });
      facade(K, B, it.h, true, [240, 240, 236]);
      for (const [A, Bp, lit] of facesOf(B)) K.strips(A, Bp, 0.022, it.h, 0.024, 0.004, lit ? "rgba(255,255,255,.42)" : "rgba(220,226,230,.22)", 0, 1);
      if (K.d >= 1) K.box(fp(it.u + it.a * 0.4, it.v, it.a * 0.25, it.b * 0.4), it.h, 0.012, [190, 192, 190], { outline: false });
    });
  }
  for (const s of ["N", "Q0", "Q3", "S"]) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    if (r() < 0.5) carpark(pl, cu - hu + 0.05, cv - hv + 0.05, cu + hu - 0.05, cv + hv - 0.05, 0.5);
  }
  streetTrees(pl, {});
  scatterTrees(pl, 0.6);
}

function layLightIndustry(pl, v, L) {
  const r = pl.r;
  varyStreets(pl, 0.45);
  pl.wash = C.concrete;
  pl.washA = 0.5;
  const stripe = pick([[52, 98, 170], [62, 142, 92], [204, 68, 52], [226, 150, 52]], r());
  if (L === 1) {
    // a flatted factory with a ramp
    apron(pl, 0, 0, 0.32, 0.28, 0.03, C.concrete);
    pl.box(-0.04, 0, 0.28, 0.26, H(8), (K, F, it) => {
      const B = K.box(F, 0, it.h, [226, 224, 214]);
      for (const [A, Bp, lit] of facesOf(B)) K.strips(A, Bp, 0.02, it.h - 0.01, 0.02, 0.009, lit ? "rgba(70,88,110,.5)" : "rgba(30,40,54,.55)", 0.03, 0.97);
      K.band(B, it.h - 0.01, it.h, css(stripe), css(shade(stripe, -0.3)));
    });
    pl.box(0.32, 0.02, 0.05, 0.1, H(8), (K, F, it) => {
      const B = K.box(F, 0, it.h, [206, 204, 196]);
      if (K.d >= 1) for (const [A, Bp, lit] of facesOf(B)) K.strips(A, Bp, 0.01, it.h, 0.02, 0.006, lit ? "rgba(120,120,116,.6)" : "rgba(40,40,40,.5)", 0, 1);
    });
  } else {
    const roof = pick(C.metal, r());
    pl.box(-0.12, -0.18, 0.28, 0.2, H(2), paintShed, { data: { hw: H(2), hr: 0.03, roof, wall: [222, 222, 214], along: 0, stripe } });
    pl.box(0.16, 0.24, 0.24, 0.15, H(2), paintShed, { data: { hw: H(2), hr: 0, roof: pick(C.metal, r()), wall: [214, 216, 210], along: 0, stripe } });
    carpark(pl, -0.4, 0.12, -0.12, 0.4, 0.4);
  }
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    const t = r();
    if (t < 0.55) {
      // terrace factories: a row of units with roller shutters
      pl.box(cu, cv, hu - 0.05, hv - 0.06, H(2), paintShed, { data: { hw: H(2), hr: 0, roof: pick(C.metal, r()), wall: [228, 226, 216], along: hu >= hv ? 0 : 1, stripe: pick([[52, 98, 170], [62, 142, 92]], r()) } });
    } else if (t < 0.8) carpark(pl, cu - hu + 0.05, cv - hv + 0.05, cu + hu - 0.05, cv + hv - 0.05, 0.3);
  }
  streetTrees(pl, { p: 0.7 });
  scatterTrees(pl, 0.18);
}

function layHeavyIndustry(pl, v, L) {
  const r = pl.r;
  pl.wash = C.gravel;
  pl.washA = 0.55;
  const kind = v % 3;
  if (kind === 0) {
    // tank farm: rows of white tanks in their bunds
    tankGrid(pl, -0.42, -0.42, 0.42, 0.42, 0.1);
  } else if (kind === 1) {
    // refinery: distillation columns, pipe racks, a flare
    pipeRack(pl, -0.4, 0.02, 0.4, 0.05);
    pipeRack(pl, 0.02, -0.4, 0.05, 0.4);
    for (const [du, dv, rr, hh] of [[-0.25, -0.22, 0.03, 0.34], [-0.15, -0.26, 0.022, 0.26], [-0.28, -0.1, 0.02, 0.22], [0.24, 0.22, 0.04, 0.2], [0.2, -0.22, 0.05, 0.12], [-0.22, 0.24, 0.06, 0.08]]) column(pl, du, dv, rr, hh);
    flare(pl, 0.3, -0.34, 0.36);
    pl.box(0.26, -0.1, 0.1, 0.05, H(2), paintShed, { data: { hw: H(2), hr: 0, roof: [180, 186, 190], wall: [210, 210, 204], along: 0 } });
  } else {
    // works: sawtooth sheds and a chimney
    pl.box(-0.1, -0.1, 0.3, 0.22, H(3), paintShed, { data: { hw: H(3), hr: 0.03, roof: pick(C.metal, r()), wall: [214, 210, 200], along: 0, saw: 4 } });
    chimney(pl, 0.28, 0.2, 0.03, 0.5);
    pl.box(0.12, 0.3, 0.16, 0.08, H(2), paintShed, { data: { hw: H(2), hr: 0.02, roof: [198, 128, 90], wall: [214, 210, 200], along: 0 } });
  }
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    const t = r();
    if (t < 0.45) tankGrid(pl, cu - hu + 0.03, cv - hv + 0.03, cu + hu - 0.03, cv + hv - 0.03, 0.08);
    else if (t < 0.75) pl.box(cu, cv, hu - 0.05, hv - 0.06, H(2), paintShed, { data: { hw: H(2), hr: 0.025, roof: pick(C.metal, r()), wall: [210, 206, 196], along: hu >= hv ? 0 : 1 } });
  }
  streetTrees(pl, { p: 0.35 });
}
function tankGrid(pl, u0, v0, u1, v1, rr) {
  const r = pl.r;
  const nu = Math.max(1, Math.floor((u1 - u0) / (rr * 2.4))), nv = Math.max(1, Math.floor((v1 - v0) / (rr * 2.4)));
  const bund = rectPts(u0, v0, u1, v1);
  pl.g((K) => {
    fillPoly(K.g, bund, css([196, 190, 176]));
    if (K.d >= 1) {
      K.g.strokeStyle = "rgba(120,112,100,.7)";
      K.g.lineWidth = K.px;
      K.g.beginPath();
      poly(K.g, bund);
      K.g.stroke();
    }
  });
  pl.occupy(u0, v0, u1, v1);
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const u = u0 + ((i + 0.5) * (u1 - u0)) / nu, v = v0 + ((j + 0.5) * (v1 - v0)) / nv;
      const tr = rr * (0.8 + r() * 0.25) * 0.95, th = tr * (0.7 + r() * 0.5);
      const col = r() < 0.8 ? [238, 238, 232] : [214, 200, 170];
      pl.thing(u, v, tr * 0.6, [-tr * 1.1, -th - tr * 0.7, tr * 1.1, tr * 0.6], (K, x, y) => cylinder(K, x, y, tr * 1.05, th, col),
        (P, x, y) => P.ellipse(x + th * 0.4, y + th * 0.18, tr * 1.1, tr * 0.5, 0, 0, TAU));
    }
  }
}
function column(pl, u, v, rr, hh) {
  pl.thing(u, v, rr, [-rr * 1.2, -hh - rr, rr * 1.2, rr * 0.6], (K, x, y) => {
    cylinder(K, x, y, rr, hh, [206, 208, 206]);
    if (K.d >= 1) for (let k = 1; k < 4; k++) fillPoly(K.g, [[x - rr, y - hh * k / 4], [x + rr, y - hh * k / 4], [x + rr, y - hh * k / 4 - K.px], [x - rr, y - hh * k / 4 - K.px]], "rgba(80,80,80,.4)");
  }, (P, x, y) => P.ellipse(x + hh * 0.4, y + hh * 0.16, hh * 0.3, rr * 0.8, 0, 0, TAU));
  pl.occupy(u - rr, v - rr, u + rr, v + rr);
}
function flare(pl, u, v, hh) {
  pl.thing(u, v, 0.01, [-0.03, -hh - 0.06, 0.03, 0.01], (K, x, y) => {
    const g = K.g;
    g.strokeStyle = "rgba(120,120,120,.95)";
    g.lineWidth = Math.max(K.px, 0.008);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x, y - hh);
    g.stroke();
    disc(g, x, y - hh - 0.018, Math.max(K.px * 1.5, 0.016), [250, 150, 40]);
    disc(g, x - 0.004, y - hh - 0.024, Math.max(K.px, 0.009), [255, 224, 120]);
  }, null);
}
function chimney(pl, u, v, rr, hh) {
  pl.thing(u, v, rr, [-rr * 1.3, -hh - rr * 3, rr * 1.3, rr * 0.6], (K, x, y) => {
    cylinder(K, x, y, rr, hh, [214, 214, 210]);
    for (let k = 0; k < 2; k++) {
      const z0 = hh - rr * (1.6 + k * 2.4);
      K.g.beginPath();
      K.g.rect(x - rr, y - z0 - rr * 1.1, rr * 2, rr * 1.1);
      K.g.fillStyle = "rgba(196,56,44,.92)";
      K.g.fill();
    }
  }, (P, x, y) => P.ellipse(x + hh * 0.42, y + hh * 0.18, hh * 0.32, rr * 0.9, 0, 0, TAU));
  pl.occupy(u - rr, v - rr, u + rr, v + rr);
}
function pipeRack(pl, u0, v0, u1, v1) {
  const along = u1 - u0 > v1 - v0 ? 0 : 1;
  const u = (u0 + u1) / 2, v = (v0 + v1) / 2, a = (u1 - u0) / 2, b = (v1 - v0) / 2;
  pl.box(u, v, a, b, 0.05, (K, F, it) => {
    const g = K.g;
    const T = F.map((p) => lift(p, it.h));
    g.strokeStyle = "rgba(120,124,128,.9)";
    g.lineWidth = Math.max(K.px, 0.005);
    const ends = along === 0 ? [[T[3], T[2]], [T[0], T[1]]] : [[T[2], T[1]], [T[3], T[0]]];
    for (const [p, q] of ends) {
      g.beginPath();
      g.moveTo(p[0], p[1]);
      g.lineTo(q[0], q[1]);
      g.stroke();
    }
    const cols = [[180, 160, 80], [200, 200, 196], [150, 70, 60], [160, 166, 170]];
    cols.forEach((c, k) => {
      const t = (k + 0.5) / cols.length;
      const p = along === 0 ? lerp2(T[0], T[3], t) : lerp2(T[0], T[1], t), q = along === 0 ? lerp2(T[1], T[2], t) : lerp2(T[3], T[2], t);
      g.strokeStyle = css(c);
      g.lineWidth = Math.max(K.px * 0.8, 0.006);
      g.beginPath();
      g.moveTo(p[0], p[1]);
      g.lineTo(q[0], q[1]);
      g.stroke();
    });
    if (K.d >= 1) {
      g.strokeStyle = "rgba(90,94,98,.8)";
      g.lineWidth = K.px * 0.7;
      g.beginPath();
      for (let k = 0; k <= 8; k++) {
        const t = k / 8;
        const p = along === 0 ? lerp2(F[3], F[2], t) : lerp2(F[2], F[1], t);
        g.moveTo(p[0], p[1]);
        g.lineTo(p[0], p[1] - it.h);
      }
      g.stroke();
    }
  }, { shadowH: 0.03 });
}

function layPort(pl, v, L, dir) {
  const r = pl.r;
  pl.roads = false;
  pl.wash = C.concrete;
  pl.washA = 0.7;
  // dir: the water side as a lattice direction: "u+" (south-east), "v+" (south-west), "u-" (north-west), "v-" (north-east)
  const q = { "u+": [1, 0], "v+": [0, 1], "u-": [-1, 0], "v-": [0, -1] }[dir] || [1, 0];
  const quay = dir !== "none";
  const [qu, qv] = q;
  // the quay apron along the water edge
  if (quay) {
    const e = 0.97, w = 0.2;
    const ap = qu ? rectPts(qu > 0 ? e - w : -e, -1, qu > 0 ? e : -e + w, 1) : rectPts(-1, qv > 0 ? e - w : -e, 1, qv > 0 ? e : -e + w);
    pl.g((K) => {
      fillPoly(K.g, ap, css([206, 204, 196]));
      if (K.d >= 1) {
        const P = new Path2D();
        for (let k = -8; k <= 8; k++) {
          const t = k * 0.125;
          const p = qu ? iso(qu > 0 ? e - w : -e + w, t) : iso(t, qv > 0 ? e - w : -e + w);
          const qq = qu ? iso(qu > 0 ? e : -e, t) : iso(t, qv > 0 ? e : -e);
          P.moveTo(p[0], p[1]);
          P.lineTo(qq[0], qq[1]);
        }
        K.g.strokeStyle = "rgba(240,210,80,.45)";
        K.g.lineWidth = K.px * 0.7;
        K.g.stroke(P);
      }
    });
    // ship-to-shore cranes standing on the quay, booms out over the water (the quay runs along the hex edge,
    // whose usable stretch is t ∈ [0.1, 0.9] on the +u/+v sides and [-0.9, -0.1] on the -u/-v sides)
    const side = qu || qv;
    for (const t0 of [0.12, 0.47, 0.82]) {
      const t = side * t0 + (r() - 0.5) * 0.04;
      const cu = qu ? qu * 0.84 : t, cv = qu ? t : qv * 0.84;
      if (!inHex(cu, cv, 0.04)) continue;
      quayCrane(pl, cu, cv, q, t0 === 0.47 ? [60, 104, 172] : [208, 64, 52]);
    }
  }
  // container stacks in blocks across the yard
  const along = quay ? (qu ? 1 : 0) : 0; // stacks run parallel to the quay
  for (let i = -3; i <= 3; i++) {
    for (let j = -3; j <= 3; j++) {
      const su = i * 0.22, sv = j * 0.13;
      const u = along ? sv * 1.6 : su, vv = along ? su : sv * 1.6;
      const a = along ? 0.05 : 0.09, b = along ? 0.09 : 0.05;
      if (!rectInHex(u - a, vv - b, u + a, vv + b, 0.04)) continue;
      if (quay && (qu ? qu * u > 0.68 : qv * vv > 0.68)) continue;
      if (r() < 0.12) continue;
      stack(pl, u, vv, a, b, 1 + Math.floor(r() * 3), along);
    }
  }
  // a rubber-tyred gantry or two over the stacks
  for (let k = 0; k < 2; k++) {
    const u = (r() - 0.5) * 0.9, vv = (r() - 0.5) * 0.9;
    if (inHex(u, vv, 0.15)) rtg(pl, u, vv, along);
  }
}
function stack(pl, u, v, a, b, tiers, along) {
  const r = pl.r;
  const n = 6, cols = [];
  for (let k = 0; k < n * 2; k++) cols.push(pick(C.box, r()));
  pl.box(u, v, a, b, 0.024 * tiers, (K, F, it) => {
    const g = K.g;
    const B = K.box(F, 0, it.h, cols[0], { outline: false });
    // container ends on the visible faces and the lids on top
    const [, E, S, W] = B.b;
    const along0 = along === 0;
    const [LA, LB] = along0 ? [W, S] : [S, E];
    for (let tier = 0; tier < tiers; tier++) {
      for (let k = 0; k < n; k++) {
        const c = cols[(k + tier * 3) % cols.length];
        fillPoly(g, fq(LA, LB, k / n, (k + 0.92) / n, tier * 0.024, tier * 0.024 + 0.022), css(along0 ? c : shade(c, -0.3)));
      }
    }
    const T = B.t;
    for (let k = 0; k < n; k++) {
      const c = cols[(k + tiers * 3) % cols.length];
      const p0 = along0 ? lerp2(T[0], T[1], k / n) : lerp2(T[0], T[3], k / n), p1 = along0 ? lerp2(T[0], T[1], (k + 0.92) / n) : lerp2(T[0], T[3], (k + 0.92) / n);
      const p2 = along0 ? lerp2(T[3], T[2], (k + 0.92) / n) : lerp2(T[1], T[2], (k + 0.92) / n), p3 = along0 ? lerp2(T[3], T[2], k / n) : lerp2(T[1], T[2], k / n);
      fillPoly(g, [p0, p1, p2, p3], css(shade(c, 0.12)));
    }
  });
}
/** A ship-to-shore container crane on the quay at (u, v); q = the water direction (its boom reaches out over it). */
function quayCrane(pl, u, v, q, col) {
  const [qu, qv] = q;
  const hh = 0.46, reach = 0.34, zb = hh * 0.66; // apex, boom reach, boom height
  const P = (du, dv, z = 0) => lift(iso(u + du * qu + dv * qv, v + du * qv + dv * qu), z); // du toward the water, dv along the quay
  const legs = [P(0.05, 0.055), P(0.05, -0.055), P(-0.07, 0.055), P(-0.07, -0.055)];
  const out = P(reach, 0, zb), back = P(-0.2, 0, zb), apex = P(-0.02, 0, hh);
  const pts = [...legs, out, back, apex];
  const [x, y] = iso(u, v);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  pl.thing(u, v, 0.075, [Math.min(...xs) - x - 0.03, Math.min(...ys) - y - 0.03, Math.max(...xs) - x + 0.03, Math.max(...ys) - y + 0.03], (K) => {
    const g = K.g;
    const lw = Math.max(K.px * 1.1, 0.011);
    const line = (a, b, style, w) => {
      g.strokeStyle = style;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
      g.stroke();
    };
    g.lineCap = "round";
    const dark = css(shade(col, -0.3)), lit = css(col), hi = css(shade(col, 0.25));
    // landside legs (behind), the sill beams, waterside legs
    for (const L of [legs[2], legs[3]]) line(L, lift(L, zb * 0.92), dark, lw);
    line(lift(legs[2], zb * 0.5), lift(legs[0], zb * 0.5), dark, lw * 0.7);
    for (const L of [legs[0], legs[1]]) line(L, lift(L, zb * 0.92), lit, lw);
    line(lift(legs[0], zb * 0.92), lift(legs[1], zb * 0.92), lit, lw);
    line(lift(legs[2], zb * 0.92), lift(legs[3], zb * 0.92), dark, lw);
    // the boom (a two-chord girder) and the A-frame with its stays
    line(back, out, lit, lw * 1.2);
    if (K.d >= 1) line(lift(back, -0.012), lift(out, -0.012), dark, lw * 0.6);
    line(P(-0.02, 0, zb), apex, hi, lw * 0.8);
    line(apex, out, hi, lw * 0.55);
    line(apex, back, hi, lw * 0.55);
    // machinery house on the boom and a hanging spreader
    const mh = P(-0.12, 0, zb);
    g.fillStyle = "rgba(240,240,234,.96)";
    g.fillRect(mh[0] - 0.024, mh[1] - 0.03, 0.048, 0.03);
    const sp = P(reach * 0.55, 0, zb);
    line(sp, [sp[0], sp[1] + zb * 0.45], "rgba(60,60,60,.7)", K.px * 0.7);
  }, (Pth, x0, y0) => Pth.ellipse(x0 + 0.16, y0 + 0.06, 0.18, 0.03, 0, 0, TAU));
}
function rtg(pl, u, v, along) {
  const a = along ? 0.07 : 0.03, b = along ? 0.03 : 0.07;
  pl.box(u, v, a, b, 0.09, (K, F, it) => {
    const g = K.g;
    const T = F.map((p) => lift(p, it.h));
    g.strokeStyle = "rgba(240,196,50,.95)";
    g.lineWidth = Math.max(K.px * 0.9, 0.006);
    g.beginPath();
    for (let k = 0; k < 4; k++) {
      g.moveTo(F[k][0], F[k][1]);
      g.lineTo(T[k][0], T[k][1]);
    }
    poly(g, T);
    g.stroke();
  }, { occ: false, shadowH: 0.05 });
}

// The airfield (see airfieldRoles): runways along the lattice diagonal toward the NE neighbour, a parallel taxiway
// on the terminals' side, mown grass in stripes that run on across the cells, the terminals in a row between the
// runways with aprons of parked aircraft beside them, and hangars at the edge of the aprons. Every hex centre lies a
// multiple of 1.5 R across the runway direction from every other, so stripes 0.375 R wide line up from cell to cell.
const RW_ANG = -Math.PI / 3, RWX = Math.cos(RW_ANG), RWY = Math.sin(RW_ANG); // along the runway (toward NE)
const RNX = -RWY, RNY = RWX; // across it, toward the south-east (the next diagonal east)
const STRIPE = 0.375;
const TAXI = [112, 114, 116];
/** A band along the runway direction: from s0 to s1 along it, from o0 to o1 across it (R units). */
const rwBand = (s0, s1, o0, o1) => [
  [RWX * s0 + RNX * o0, RWY * s0 + RNY * o0], [RWX * s1 + RNX * o0, RWY * s1 + RNY * o0],
  [RWX * s1 + RNX * o1, RWY * s1 + RNY * o1], [RWX * s0 + RNX * o1, RWY * s0 + RNY * o1],
];
const rwPt = (s, o) => [RWX * s + RNX * o, RWY * s + RNY * o];
function mownGrass(pl) {
  pl.g((K) => {
    const g = K.g;
    g.save();
    hexPath(g, 1.03);
    g.clip();
    for (let k = -4; k < 4; k++) fillPoly(g, rwBand(-1.3, 1.3, k * STRIPE, k * STRIPE + STRIPE / 2), "rgba(238,246,200,.09)");
    g.restore();
  });
}
function concrete(pl, pts, col = C.apron) {
  pl.g((K) => {
    const g = K.g;
    g.save();
    hexPath(g, 1.03);
    g.clip();
    fillPoly(g, pts, css(col));
    g.restore();
  });
}
function layAirport(pl, v, role) {
  pl.roads = false;
  // one even grass over the whole airfield, whatever the land cover under each hex
  pl.wash = [150, 180, 108];
  pl.washA = 0.8;
  if (role.startsWith("rw")) {
    // runway: the whole cell, or from the threshold on at the run's ends (rw0 south-west end, rw1 north-east end)
    const end = role[2] === "0" ? -1 : role[2] === "1" ? 1 : 0;
    const side = role.endsWith("w") ? -1 : 1; // the taxiway's side
    const s0 = end < 0 ? -0.62 : -1.3, s1 = end > 0 ? 0.62 : 1.3;
    mownGrass(pl);
    pl.g((K) => {
      const g = K.g;
      g.save();
      hexPath(g, 1.03);
      g.clip();
      const tw = side * 0.42;
      fillPoly(g, rwBand(-1.3, 1.3, tw - 0.04, tw + 0.04), css(TAXI)); // the taxiway
      if (end) {
        // the taxiway turns onto the runway at its end
        const e = end * 0.5;
        fillPoly(g, [rwPt(e - 0.1 * end, tw), rwPt(e + 0.1 * end, 0), rwPt(e - 0.06 * end, 0), rwPt(e - 0.26 * end, tw)], css(TAXI));
      } else if (v % 2) {
        // a rapid exit taxiway
        fillPoly(g, [rwPt(-0.3, tw), rwPt(-0.1, tw), rwPt(0.3, 0), rwPt(0.12, 0)], css(TAXI));
      }
      fillPoly(g, rwBand(s0, s1, -0.11, 0.11), css(C.tarmac));
      if (K.d >= 1) {
        const line = (o, dash, a) => {
          g.setLineDash(dash);
          g.beginPath();
          g.moveTo(...rwPt(s0, o));
          g.lineTo(...rwPt(s1, o));
          g.strokeStyle = `rgba(250,250,245,${a})`;
          g.stroke();
        };
        g.lineWidth = Math.max(K.px * 0.8, 0.008);
        g.lineDashOffset = 0;
        line(0, [0.06, 0.0625], 0.9);
        g.lineWidth = K.px * 0.7;
        line(-0.092, [], 0.6);
        line(0.092, [], 0.6);
        g.setLineDash([]);
        g.strokeStyle = "rgba(240,200,60,.8)";
        g.beginPath();
        g.moveTo(...rwPt(-1.3, tw));
        g.lineTo(...rwPt(1.3, tw));
        g.stroke();
        if (end) {
          // threshold bars ("piano keys") across the runway near its end
          const t0 = end * 0.5;
          for (let k = -3; k <= 3; k++) if (k) fillPoly(g, rwBand(t0 - 0.07, t0 + 0.07, k * 0.026 - 0.008, k * 0.026 + 0.008), "rgba(250,250,245,.9)");
        }
      }
      g.restore();
    });
    pl.occupy(-1, -1, 1, 1);
    return;
  }
  if (role === "field") {
    mownGrass(pl);
    pl.occupy(-1, -1, 1, 1);
    return;
  }
  pl.wash = C.concrete;
  pl.washA = 0.42;
  if (role === "hangar") {
    mownGrass(pl);
    concrete(pl, rectPts(-0.75, -0.2, 0.75, 0.75));
    pl.box(-0.05, -0.45, 0.36, 0.26, H(5), (K, F, it) => {
      K.box(F, 0, it.h, [214, 218, 220]);
      const T = fp(it.u, it.v, it.a * 1.02, it.b * 1.04).map((p) => lift(p, it.h));
      roofGable(K, T, 0.05, [196, 202, 206], [214, 218, 220], 1);
    }, { extra: 0.06 });
    plane(pl, 0.3, 0.32, v + 2, 1.5);
    return;
  }
  // terminals and aprons: concrete over most of the cell, stand lines, parked aircraft
  concrete(pl, rectPts(-0.95, -0.95, 0.95, 0.95));
  pl.g((K) => {
    if (K.d < 1) return;
    const g = K.g;
    g.strokeStyle = "rgba(240,200,60,.55)";
    g.lineWidth = K.px * 0.7;
    g.beginPath();
    for (let k = -2; k <= 2; k++) {
      const [x0, y0] = iso(-0.7 + k * 0.28, 0.0), [x1, y1] = iso(-0.7 + k * 0.28, 0.55);
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
    }
    g.stroke();
  });
  if (role === "apron") {
    // remote stands: two or three aircraft in a row, a stand's width apart
    const n = 2 + (v % 2);
    for (let k = 0; k < n; k++) plane(pl, -0.5 + k * (1 / (n - 1)) + (v % 3) * 0.05, 0.12 + (k % 2) * 0.1, k + v, 1.6);
    return;
  }
  // a terminal: three shapes, so the row of terminals does not repeat one building; piers reach out to the gates
  const shape = v % 3;
  const glassRoof = (K, F, it) => {
    const B = K.box(F, 0, it.h, [214, 222, 228], { glass: true });
    facade(K, B, it.h, true);
    const T = fp(it.u, it.v, it.a * 1.04, it.b * 1.1).map((p) => lift(p, it.h));
    roofGable(K, T, 0.035, [232, 234, 236], [210, 216, 220], 0);
  };
  const pier = (u) => pl.box(u, -0.18, 0.045, 0.2, H(2), (K, F, it) => K.box(F, 0, it.h, [222, 226, 230], { top: [236, 238, 240] }), { extra: 0.01 });
  if (shape === 0) {
    pl.box(-0.1, -0.52, 0.6, 0.18, H(6), glassRoof, { extra: 0.05 });
    pier(-0.45);
    pier(0.2);
  } else if (shape === 1) {
    pl.box(-0.32, -0.48, 0.36, 0.2, H(6), glassRoof, { extra: 0.05 });
    pl.box(0.36, -0.6, 0.24, 0.12, H(4), glassRoof, { extra: 0.04 });
    pier(0.05);
  } else {
    pl.box(-0.05, -0.6, 0.5, 0.12, H(4), glassRoof, { extra: 0.04 });
    pl.box(-0.12, -0.34, 0.2, 0.14, H(8), (K, F, it) => {
      const B = K.box(F, 0, it.h, [196, 208, 218], { glass: true });
      facade(K, B, it.h, true);
    }, { extra: 0.02 });
    pier(0.35);
  }
  for (let k = 0; k < 3; k++) plane(pl, -0.62 + k * 0.42, 0.3 + ((k + shape) % 2) * 0.06, k + v, 1.6);
  if (v >= 3) {
    // the control tower (one per airfield, by the middle terminal)
    pl.thing(0.55, -0.5, 0.02, [-0.04, -0.44, 0.04, 0.02], (K, x, y) => {
      cylinder(K, x, y, 0.016, 0.34, [226, 228, 228]);
      const B = K.box(fp(0.55, -0.5, 0.04, 0.04), 0.34, 0.04, [120, 170, 196], { glass: true });
      fillPoly(K.g, B.t, css([226, 228, 228]));
    }, (P, x, y) => P.ellipse(x + 0.15, y + 0.06, 0.12, 0.02, 0, 0, TAU));
  }
}
/** A parked airliner at (u, v), nose toward -v (the terminal), `f` times the base size (about a narrow-body jet). */
function plane(pl, u, v, k, f = 1) {
  const tail = pick([[200, 60, 50], [50, 90, 170], [40, 140, 120], [230, 170, 50]], hash01(k + 7, 3));
  pl.thing(u, v, 0.05 * f, [-0.13 * f, -0.1 * f, 0.13 * f, 0.07 * f], (K, x, y) => {
    const g = K.g;
    const P = (du, dv) => iso(u + du * f, v + dv * f);
    const n = P(0, -0.1), t = P(0, 0.09);
    const wl = P(-0.095, 0.025), wr = P(0.095, 0.025), wc = P(0, -0.025), wb = P(0, 0.03);
    const hl = P(-0.04, 0.095), hr = P(0.04, 0.095), hc = P(0, 0.07);
    const z = 0.012 * f, sx = 0.02 * f, sy = 0.012 * f;
    const shape = (pts, dz, dx = 0, dy = 0) => {
      g.beginPath();
      pts.forEach((q, i) => (i ? g.lineTo(q[0] + dx, q[1] - dz + dy) : g.moveTo(q[0] + dx, q[1] - dz + dy)));
      g.closePath();
    };
    // the shadow on the apron, then the wings and tailplane, then the fuselage over them
    g.fillStyle = "rgba(20,24,28,.22)";
    shape([wl, wc, wr, wb], 0, sx, sy);
    g.fill();
    g.strokeStyle = "rgba(20,24,28,.22)";
    g.lineWidth = Math.max(K.px * 1.2, 0.02 * f);
    g.lineCap = "round";
    g.beginPath();
    g.moveTo(n[0] + sx, n[1] + sy);
    g.lineTo(t[0] + sx, t[1] + sy);
    g.stroke();
    g.fillStyle = "#e6eaec";
    shape([wl, wc, wr, wb], z);
    g.fill();
    shape([hl, hc, hr], z);
    g.fill();
    g.strokeStyle = "#fafaf8";
    g.beginPath();
    g.moveTo(n[0], n[1] - z);
    g.lineTo(t[0], t[1] - z);
    g.stroke();
    if (K.d >= 1) {
      // the engines under the wings
      g.fillStyle = "#9aa2a8";
      for (const e of [P(-0.045, 0.005), P(0.045, 0.005)]) {
        g.beginPath();
        g.ellipse(e[0], e[1] - z * 0.6, 0.009 * f, 0.006 * f, 0, 0, TAU);
        g.fill();
      }
    }
    g.strokeStyle = css(tail);
    g.lineWidth = Math.max(K.px, 0.013 * f);
    g.beginPath();
    g.moveTo(t[0], t[1] - z);
    g.lineTo(t[0], t[1] - z - 0.04 * f);
    g.stroke();
  }, null);
}

function layUtility(pl, v) {
  const r = pl.r;
  pl.wash = C.concrete;
  pl.washA = 0.5;
  const kind = v % 3;
  if (kind === 0) {
    // power station: turbine hall, stacks, a switchyard
    pl.box(-0.1, -0.08, 0.3, 0.14, H(6), paintShed, { data: { hw: H(6), hr: 0.02, roof: [170, 176, 180], wall: [220, 218, 210], along: 0, stripe: [52, 98, 170] } });
    chimney(pl, 0.1, -0.32, 0.035, 0.62);
    chimney(pl, 0.24, -0.3, 0.035, 0.62);
    switchyard(pl, -0.35, 0.12, 0.3, 0.42);
  } else if (kind === 1) {
    // water works: clarifier tanks and filter beds
    for (const [du, dv] of [[-0.22, -0.22], [0.2, -0.22], [-0.22, 0.2], [0.2, 0.2]]) clarifier(pl, du, dv, 0.15);
    pl.box(0.76, 0.24, 0.13, 0.1, H(2), paintShed, { data: { hw: H(2), hr: 0, roof: [196, 196, 190], wall: [224, 222, 214], along: 0 } });
  } else {
    // waste-to-energy: a big hall with one tall stack
    pl.box(-0.06, 0.02, 0.3, 0.24, H(5), paintShed, { data: { hw: H(5), hr: 0.05, roof: [150, 170, 186], wall: [226, 224, 216], along: 0, stripe: [62, 142, 92] } });
    chimney(pl, -0.3, -0.32, 0.045, 0.7);
  }
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    if (r() < 0.4) clarifier(pl, cu, cv, Math.min(hu, hv) - 0.04);
  }
  streetTrees(pl, { p: 0.6 });
  scatterTrees(pl, 0.3);
}
function clarifier(pl, u, v, rr) {
  const ring = [], water = [];
  for (let k = 0; k < 24; k++) {
    const t = (k / 24) * TAU;
    ring.push(iso(u + Math.cos(t) * rr, v + Math.sin(t) * rr));
    water.push(iso(u + Math.cos(t) * rr * 0.86, v + Math.sin(t) * rr * 0.86));
  }
  const arm0 = iso(u - rr * 0.86, v), arm1 = iso(u + rr * 0.86, v), c = iso(u, v);
  pl.g((K) => {
    const g = K.g;
    fillPoly(g, ring, css([206, 204, 196]));
    fillPoly(g, water, css([96, 160, 150]));
    if (K.d >= 1) {
      g.strokeStyle = "rgba(240,240,232,.8)";
      g.lineWidth = Math.max(K.px, 0.006);
      g.beginPath();
      g.moveTo(arm0[0], arm0[1]);
      g.lineTo(arm1[0], arm1[1]);
      g.stroke();
      disc(g, c[0], c[1], Math.max(K.px, 0.01), [236, 236, 230]);
    }
  });
  pl.occupy(u - rr, v - rr, u + rr, v + rr);
}
function switchyard(pl, u0, v0, u1, v1) {
  const pts = rectPts(u0, v0, u1, v1);
  pl.g((K) => fillPoly(K.g, pts, css([170, 166, 154])));
  pl.box((u0 + u1) / 2, (v0 + v1) / 2, (u1 - u0) / 2, (v1 - v0) / 2, 0.06, (K, F, it) => {
    if (K.d < 1) return;
    const g = K.g;
    g.strokeStyle = "rgba(110,114,118,.9)";
    g.lineWidth = K.px * 0.8;
    g.beginPath();
    for (let i = 0; i <= 4; i++) {
      for (let j = 0; j <= 3; j++) {
        const p = iso(u0 + ((u1 - u0) * i) / 4, v0 + ((v1 - v0) * j) / 3);
        g.moveTo(p[0], p[1]);
        g.lineTo(p[0], p[1] - it.h);
      }
    }
    for (let j = 0; j <= 3; j++) {
      const p = iso(u0, v0 + ((v1 - v0) * j) / 3), q = iso(u1, v0 + ((v1 - v0) * j) / 3);
      g.moveTo(p[0], p[1] - it.h);
      g.lineTo(q[0], q[1] - it.h);
    }
    g.stroke();
  }, { shadow: false });
}

function layEducation(pl, v, L) {
  const r = pl.r;
  const trim = pick([[52, 98, 170], [204, 68, 52], [62, 142, 92], [226, 150, 52], [130, 70, 140]], r());
  trackField(pl, 0, 0, 0.4, 0.24);
  const wall = pick([C.cream, C.white, [240, 230, 210]], r());
  const block = (u, vv, a, b, n) => {
    apron(pl, u, vv, a, b, 0.02);
    pl.box(u, vv, a, b, H(n), (K, F, it) => {
      const B = K.box(F, 0, it.h, wall);
      if (K.d >= 1) {
        for (const [A, Bp, lit] of facesOf(B)) K.strips(A, Bp, 0.02, it.h - 0.012, 0.012 * 1.2, 0.006, lit ? "rgba(60,74,94,.45)" : "rgba(24,30,40,.45)", 0.04, 0.96);
      }
      K.band(B, it.h - 0.012, it.h, css(trim), css(shade(trim, -0.3)));
    });
  };
  const n = L ? 6 : 4;
  block(-0.76, -0.76, 0.17, 0.06, n);
  block(-0.22, -0.76, 0.17, 0.06, n);
  block(-0.76, -0.24, 0.06, 0.17, n);
  // the school hall: a box with a curved roof
  pl.box(0.76, 0.22, 0.14, 0.11, H(3), (K, F, it) => {
    const B = K.box(F, 0, it.h, wall);
    roofGable(K, B.t, 0.035, [170, 180, 186], wall, 1);
  }, { extra: 0.04 });
  court(pl, 0.22, 0.76, 0.1, 0.06, C.court[1]);
  court(pl, 0.76, 0.76, 0.1, 0.06, C.court[0]);
  streetTrees(pl, { flowers: 0.15 });
  scatterTrees(pl, 0.4);
}

function layHealth(pl, v, L) {
  const r = pl.r;
  pl.wash = C.plaza;
  pl.washA = 0.45;
  const wall = pick([C.white, [240, 242, 240], C.cream], r());
  const accent = pick([[40, 150, 150], [56, 120, 176], [86, 160, 120]], r());
  apron(pl, 0, 0, 0.4, 0.38, 0.02, C.plaza);
  // the clinic podium and the ward tower, its sign high on the front and a big "H" on the roof
  pl.box(0.04, 0.22, 0.32, 0.16, H(3), (K, F, it) => {
    const B = K.box(F, 0, it.h, wall);
    facade(K, B, it.h, false);
    K.band(B, it.h * 0.7, it.h * 0.86, css(accent), css(shade(accent, -0.3)));
  });
  const n = L ? 26 : 18;
  pl.box(-0.06, -0.2, 0.28, 0.12, H(n), (K, F, it) => {
    const B = K.box(F, 0, it.h, wall);
    facade(K, B, it.h, false);
    K.band(B, it.h - 0.016, it.h, css(accent), css(shade(accent, -0.3)));
    hSign(K, B, it.h, accent);
    roofH(K, it, accent);
  }, { extra: 0.02, shadowH: 0.4 });
  // drop-off canopy at the entrance
  pl.box(0.2, 0.405, 0.08, 0.03, 0.025, (K, F, it) => {
    K.box(fp(it.u, it.v, 0.09, 0.04), 0.022, 0.007, [236, 238, 236]);
  }, { shadow: false, occ: false });
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    const t = r();
    if (t < 0.35) pl.box(cu, cv, hu - 0.07, hv - 0.07, H(6), paintMscp, { data: { n: 6, trim: accent, garden: true } });
    else if (t < 0.65) {
      apron(pl, cu, cv, hu - 0.06, Math.min(0.08, hv - 0.06));
      pl.box(cu, cv, hu - 0.06, Math.min(0.08, hv - 0.06), H(6), (K, F, it) => {
        const B = K.box(F, 0, it.h, wall);
        facade(K, B, it.h, false);
        K.band(B, it.h - 0.01, it.h, css(accent), css(shade(accent, -0.3)));
      });
    }
  }
  streetTrees(pl, {});
  scatterTrees(pl, 0.45);
}

/** A plain "H" sign high on the south-west face of box B (height h): a white letter on a panel in the hospital's
 *  teal or blue. */
function hSign(K, B, h, accent) {
  const [, , S, W] = B.b;
  const g = K.g;
  const s = Math.min(0.075, h * 0.3); // panel height
  const len = Math.hypot(S[0] - W[0], S[1] - W[1]);
  const tw = Math.min(0.4, (s * 0.95) / len); // panel width as a fraction of the face
  const t0 = 0.08, z1 = h - 0.022, z0 = z1 - s;
  fillPoly(g, fq(W, S, t0, t0 + tw, z0, z1), css(accent));
  if (K.d >= 1 || s * K.upx > 4) {
    const p = (t, z) => lift(lerp2(W, S, t0 + tw * t), z);
    g.strokeStyle = "#ffffff";
    g.lineWidth = Math.max(K.px * 0.9, s * 0.16);
    g.lineCap = "butt";
    g.beginPath();
    const za = z0 + s * 0.2, zb = z1 - s * 0.2, zm = (za + zb) / 2;
    for (const t of [0.3, 0.7]) {
      const a = p(t, za), b = p(t, zb);
      g.moveTo(a[0], a[1]);
      g.lineTo(b[0], b[1]);
    }
    const m0 = p(0.3, zm), m1 = p(0.7, zm);
    g.moveTo(m0[0], m0[1]);
    g.lineTo(m1[0], m1[1]);
    g.stroke();
  }
}

/** A white "H" on a coloured square on the roof of box item `it` (seen from above at every zoom). */
function roofH(K, it, accent) {
  const g = K.g, h = it.h, s = Math.min(it.a, it.b) * 0.8;
  const P = (du, dv) => lift(iso(it.u + du * s, it.v + dv * s), h);
  fillPoly(g, [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)], css(accent));
  g.strokeStyle = "#ffffff";
  g.lineWidth = Math.max(K.px * 0.9, s * 0.22);
  g.lineCap = "butt";
  g.beginPath();
  for (const [a, b] of [[P(-0.5, -0.6), P(-0.5, 0.6)], [P(0.5, -0.6), P(0.5, 0.6)], [P(-0.5, 0), P(0.5, 0)]]) {
    g.moveTo(a[0], a[1]);
    g.lineTo(b[0], b[1]);
  }
  g.stroke();
}

function layCivic(pl, v) {
  const r = pl.r;
  pl.wash = C.plaza;
  pl.washA = 0.45;
  const kind = v % 3;
  const accent = pick([[220, 120, 50], [60, 140, 160], [200, 70, 70], [120, 160, 70]], r());
  if (kind === 0) {
    // community club: a block, a sports hall with a curved roof, a plaza with an amphitheatre
    apron(pl, 0, 0, 0.4, 0.36, 0.02, C.plaza);
    pl.box(-0.2, -0.2, 0.2, 0.12, H(4), (K, F, it) => {
      const B = K.box(F, 0, it.h, C.white);
      facade(K, B, it.h, false);
      K.band(B, it.h - 0.012, it.h, css(accent), css(shade(accent, -0.3)));
    });
    pl.box(0.2, -0.06, 0.13, 0.16, H(3), (K, F, it) => {
      const B = K.box(F, 0, it.h, [232, 228, 218]);
      roofGable(K, B.t, 0.05, accent, [232, 228, 218], 1);
    }, { extra: 0.05 });
    const amph = [];
    for (let k = 0; k <= 10; k++) amph.push(iso(-0.1 + Math.cos(Math.PI * (k / 10)) * 0.14, 0.24 - Math.sin(Math.PI * (k / 10)) * 0.1));
    pl.g((K) => {
      fillPoly(K.g, amph, css([196, 186, 166]));
    });
    pl.occupy(-0.26, 0.12, 0.06, 0.3);
  } else if (kind === 1) {
    // library: a glass block wrapped in white sun-shading fins, a roof terrace, a lower reading wing
    apron(pl, 0, 0, 0.36, 0.3, 0.02, C.plaza);
    pl.box(-0.08, -0.08, 0.26, 0.18, H(5), (K, F, it) => {
      const B = K.box(F, 0, it.h, [72, 120, 146], { glass: true });
      facade(K, B, it.h, true);
      if (K.d >= 1) {
        for (const [A, Bp, lit] of facesOf(B)) {
          const n = Math.max(4, Math.round(Math.hypot(Bp[0] - A[0], Bp[1] - A[1]) * K.upx / 2.6));
          const P = new Path2D();
          for (let k = 0; k <= n; k++) poly(P, fq(A, Bp, k / n - 0.012, k / n + 0.012, 0.012, it.h));
          K.g.fillStyle = lit ? "rgba(250,250,246,.9)" : "rgba(200,204,206,.85)";
          K.g.fill(P);
        }
      }
      K.box(fp(it.u, it.v, it.a * 1.06, it.b * 1.08), it.h, 0.01, [244, 242, 236]);
      fillPoly(K.g, fp(it.u - it.a * 0.3, it.v, it.a * 0.5, it.b * 0.7).map((p) => lift(p, it.h + 0.01)), css(C.lawn));
    }, { extra: 0.02 });
    pl.box(0.22, 0.22, 0.12, 0.1, H(2), (K, F, it) => {
      const B = K.box(F, 0, it.h, [240, 238, 230]);
      facade(K, B, it.h, false);
      K.band(B, it.h - 0.01, it.h, css(accent), css(shade(accent, -0.3)));
    });
  } else {
    // heritage civic building: white, a colonnade and a pediment, a clock tower
    pl.box(0, 0.02, 0.32, 0.16, H(3), (K, F, it) => {
      const B = K.box(F, 0, it.h, [244, 240, 230]);
      if (K.d >= 1) {
        const [, , S, W] = B.b;
        const P = new Path2D();
        for (let k = 0; k < 10; k++) poly(P, fq(W, S, 0.05 + k * 0.095, 0.09 + k * 0.095, 0, it.h * 0.85));
        K.g.fillStyle = "rgba(120,110,96,.35)";
        K.g.fill(P);
      }
      roofHip(K, B.t, 0.04, [120, 130, 136], 0, 0.2);
    }, { extra: 0.04 });
    pl.box(0.3, -0.18, 0.04, 0.04, H(9), (K, F, it) => {
      const B = K.box(F, 0, it.h, [244, 240, 230]);
      roofHip(K, B.t, 0.05, [120, 130, 136], 0, 0.5);
      if (K.d >= 1) {
        const [, , S, W] = B.b;
        const c = lift(lerp2(W, S, 0.5), it.h - 0.025);
        disc(K.g, c[0], c[1], Math.max(K.px, 0.012), [250, 250, 244]);
      }
    }, { extra: 0.06 });
  }
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    const t = r();
    if (t < 0.3) court(pl, cu, cv, Math.min(0.08, hu - 0.06), Math.min(0.05, hv - 0.06), C.court[Math.floor(r() * 4)]);
    else if (t < 0.5) carpark(pl, cu - hu + 0.05, cv - hv + 0.05, cu + hu - 0.05, cv + hv - 0.05, 0.5);
    else if (t < 0.7) slotBlock(pl, s, 12, HDB_SCHEMES[(v + 2) % 8], "slab");
  }
  streetTrees(pl, { flowers: 0.12 });
  scatterTrees(pl, 0.5, { flowers: 0.08 });
}

const FAITHS = ["chinese", "mosque", "church", "hindu"];
function layWorship(pl, v, faith) {
  const r = pl.r;
  pl.wash = C.paveWarm;
  pl.washA = 0.4;
  apron(pl, 0, 0, 0.36, 0.34, 0.02, C.paveWarm);
  if (faith === "chinese") chineseTemple(pl);
  else if (faith === "mosque") mosque(pl);
  else if (faith === "hindu") hinduTemple(pl);
  else church(pl);
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    const t = r();
    if (t < 0.3) carpark(pl, cu - hu + 0.05, cv - hv + 0.05, cu + hu - 0.05, cv + hv - 0.05, 0.5);
    else if (t < 0.4) slotBlock(pl, s, 12, HDB_SCHEMES[(v + 5) % 8], "slab");
  }
  streetTrees(pl, { flowers: 0.15 });
  scatterTrees(pl, 0.5, { flowers: 0.1 });
}
function chineseTemple(pl) {
  const red = [196, 52, 40], tile = [222, 150, 52], green = [70, 140, 96];
  const hall = (u, v, a, b, hw, roof) => pl.box(u, v, a, b, hw, (K, F, it) => {
    const B = K.box(F, 0, it.h, red);
    if (K.d >= 1) K.band(B, it.h * 0.75, it.h, "rgba(240,200,90,.55)", "rgba(160,120,40,.55)");
    // sweeping roof: a hip roof with eaves that overhang and turn up at the corners
    const T = fp(it.u, it.v, it.a * 1.22, it.b * 1.3).map((p) => lift(p, it.h));
    roofHip(K, T, 0.045, roof, 0, 0.32);
    if (K.d >= 1) {
      const g = K.g;
      g.strokeStyle = css(shade(roof, 0.25));
      g.lineWidth = Math.max(K.px, 0.006);
      g.lineCap = "round";
      g.beginPath();
      for (const p of [T[1], T[2], T[3]]) {
        g.moveTo(p[0], p[1]);
        g.lineTo(p[0] + (p[0] > 0 ? 0.012 : -0.012), p[1] - 0.016);
      }
      g.stroke();
      // ridge ornament
      const c = lift(lerp2(lerp2(T[0], T[3], 0.5), lerp2(T[1], T[2], 0.5), 0.5), 0.045);
      disc(g, c[0], c[1] - 0.008, Math.max(K.px, 0.008), [236, 196, 60]);
    }
  }, { extra: 0.08 });
  hall(-0.04, -0.16, 0.26, 0.13, H(3), tile);
  hall(0.02, 0.27, 0.17, 0.07, H(2), green);
  hall(-0.3, 0.06, 0.06, 0.12, H(1) * 1.3, tile);
  hall(0.3, 0.02, 0.06, 0.12, H(1) * 1.3, tile);
  // the courtyard incense urn
  pl.thing(0.0, 0.08, 0.01, [-0.03, -0.05, 0.03, 0.01], (K, x, y) => {
    cylinder(K, x, y, 0.02, 0.024, [130, 110, 70]);
  }, null);
}
function mosque(pl) {
  const wall = [244, 242, 234], dome = pick([[60, 150, 100], [214, 176, 70], [70, 130, 170]], pl.r());
  pl.box(-0.04, -0.04, 0.26, 0.22, H(4), (K, F, it) => {
    const B = K.box(F, 0, it.h, wall);
    if (K.d >= 1) {
      // arched openings along both faces
      for (const [A, Bp, lit] of facesOf(B)) {
        const P = new Path2D();
        for (let k = 0; k < 5; k++) poly(P, fq(A, Bp, 0.1 + k * 0.17, 0.2 + k * 0.17, 0, it.h * 0.62));
        K.g.fillStyle = lit ? "rgba(90,110,120,.5)" : "rgba(40,50,56,.5)";
        K.g.fill(P);
      }
      K.band(B, it.h - 0.012, it.h, css(dome), css(shade(dome, -0.3)));
    }
    // the onion dome on its drum
    const [x, y] = iso(it.u, it.v);
    const top = y - it.h;
    cylinder(K, x, top, 0.13, 0.035, wall);
    onion(K, x, top - 0.035, 0.13, 0.19, dome);
  }, { extra: 0.25 });
  // minaret
  pl.thing(0.36, -0.32, 0.03, [-0.05, -0.74, 0.05, 0.02], (K, x, y) => {
    cylinder(K, x, y, 0.03, 0.56, wall);
    cylinder(K, x, y - 0.56, 0.042, 0.014, wall);
    cylinder(K, x, y - 0.574, 0.024, 0.06, wall);
    onion(K, x, y - 0.634, 0.03, 0.055, dome);
  }, (P, x, y) => P.ellipse(x + 0.24, y + 0.1, 0.2, 0.03, 0, 0, TAU));
  pl.occupy(0.32, -0.36, 0.4, -0.28);
}
function onion(K, x, y, r, h, col) {
  const g = K.g;
  g.beginPath();
  g.moveTo(x - r, y);
  g.bezierCurveTo(x - r * 1.25, y - h * 0.45, x - r * 0.25, y - h * 0.75, x, y - h);
  g.bezierCurveTo(x + r * 0.25, y - h * 0.75, x + r * 1.25, y - h * 0.45, x + r, y);
  g.closePath();
  const gr = g.createLinearGradient(x - r, 0, x + r, 0);
  gr.addColorStop(0, css(shade(col, 0.3)));
  gr.addColorStop(0.45, css(col));
  gr.addColorStop(1, css(shade(col, -0.4)));
  g.fillStyle = gr;
  g.fill();
  g.strokeStyle = css(shade(col, 0.5));
  g.lineWidth = K.px * 0.7;
  g.beginPath();
  g.moveTo(x, y - h);
  g.lineTo(x, y - h - Math.max(K.px * 2, h * 0.2));
  g.stroke();
}
function church(pl) {
  const wall = [246, 244, 238], roof = pick([[110, 112, 122], [170, 80, 60]], pl.r());
  pl.box(-0.08, 0.02, 0.28, 0.12, H(4), (K, F, it) => {
    const B = K.box(F, 0, it.h, wall);
    if (K.d >= 1) {
      const [, , S, W] = B.b;
      const P = new Path2D();
      for (let k = 0; k < 5; k++) poly(P, fq(W, S, 0.12 + k * 0.17, 0.18 + k * 0.17, it.h * 0.2, it.h * 0.78));
      K.g.fillStyle = "rgba(70,90,130,.6)";
      K.g.fill(P);
    }
    roofGable(K, B.t, 0.09, roof, wall, 0);
  }, { extra: 0.09 });
  // the steeple at the front (south-east) end
  pl.box(0.27, 0.02, 0.065, 0.065, H(8), (K, F, it) => {
    const B = K.box(F, 0, it.h, wall);
    const [Nt, Et, St, Wt] = B.t;
    const tip = lift(iso(it.u, it.v), it.h + 0.26);
    fillPoly(K.g, [Wt, St, tip], css(shade(roof, 0.12)));
    fillPoly(K.g, [St, Et, tip], css(shade(roof, -0.3)));
    if (K.d >= 1) {
      K.g.strokeStyle = "rgba(240,220,140,.95)";
      K.g.lineWidth = Math.max(K.px, 0.005);
      K.g.beginPath();
      K.g.moveTo(tip[0], tip[1]);
      K.g.lineTo(tip[0], tip[1] - 0.03);
      K.g.moveTo(tip[0] - 0.01, tip[1] - 0.02);
      K.g.lineTo(tip[0] + 0.01, tip[1] - 0.02);
      K.g.stroke();
    }
  }, { extra: 0.3 });
}
function hinduTemple(pl) {
  const tiers = [[236, 120, 80], [90, 170, 200], [240, 200, 80], [200, 90, 140], [120, 180, 110], [236, 160, 70], [90, 170, 200]];
  // the temple wall around the court
  compoundWall(pl, -0.36, -0.36, 0.36, 0.38);
  // the main shrine with its tower
  pl.box(-0.06, -0.12, 0.21, 0.16, H(3), (K, F, it) => {
    const B = K.box(F, 0, it.h, [240, 226, 196]);
    K.band(B, it.h * 0.78, it.h, "rgba(200,90,70,.85)", "rgba(140,60,50,.85)");
    const [x, y] = iso(it.u, it.v);
    stepTower(K, x, y - it.h, 0.1, 0.17, tiers.slice(1, 5));
  }, { extra: 0.2 });
  // the gopuram over the gate: a tall stepped tower, every tier painted
  pl.box(0.08, 0.27, 0.14, 0.07, H(2), (K, F, it) => {
    const B = K.box(F, 0, it.h, [240, 226, 196]);
    if (K.d >= 1) {
      const [, , S, W] = B.b;
      fillPoly(K.g, fq(W, S, 0.38, 0.62, 0, it.h * 0.8), "rgba(70,40,30,.7)");
    }
    const [x, y] = iso(it.u, it.v);
    stepTower(K, x, y - it.h, 0.14, 0.42, tiers);
  }, { extra: 0.45 });
}
/** A stepped temple tower: shrinking painted tiers, a barrel crown. */
function stepTower(K, x, y, w, h, cols) {
  const g = K.g, n = cols.length, th = h / (n + 0.5);
  for (let k = 0; k < n; k++) {
    const f = 1 - (k / n) * 0.62, ww = w * f, y0 = y - k * th;
    const c = cols[k];
    fillPoly(g, [[x - ww, y0], [x + ww * 0.15, y0 + ww * 0.25], [x + ww * 0.15, y0 + ww * 0.25 - th], [x - ww * 0.92, y0 - th]], css(c));
    fillPoly(g, [[x + ww * 0.15, y0 + ww * 0.25], [x + ww, y0], [x + ww * 0.92, y0 - th], [x + ww * 0.15, y0 + ww * 0.25 - th]], css(shade(c, -0.32)));
    if (K.d >= 2) {
      g.fillStyle = "rgba(255,255,255,.35)";
      for (let q = 0; q < 3; q++) g.fillRect(x - ww * 0.8 + q * ww * 0.3, y0 - th * 0.7, Math.max(K.px, ww * 0.1), th * 0.4);
    }
  }
  const yt = y - n * th;
  g.beginPath();
  g.ellipse(x - w * 0.1, yt, w * 0.36, th * 0.5, 0, Math.PI, 0);
  g.fillStyle = css([236, 190, 70]);
  g.fill();
}

function laySports(pl, v, kind) {
  const r = pl.r;
  if (kind === "golf") {
    pl.roads = false;
    pl.wash = [126, 176, 84];
    pl.washA = 0.6;
    // fairways, bunkers, greens with flags, a pond, tree clumps
    const fair = [];
    for (let k = 0; k < 2; k++) {
      const ang = r() * Math.PI, len = 0.7, w = 0.16, cu = (r() - 0.5) * 0.4, cv = (r() - 0.5) * 0.4;
      fair.push({ cu, cv, ang, len, w });
    }
    pl.g((K) => {
      const g = K.g;
      for (const f of fair) {
        const pts = [];
        for (let k = 0; k <= 16; k++) {
          const t = (k / 16) * TAU;
          const ex = Math.cos(t) * f.len * 0.5, ey = Math.sin(t) * f.w * (0.8 + 0.2 * Math.cos(t * 2));
          pts.push(iso(f.cu + ex * Math.cos(f.ang) - ey * Math.sin(f.ang), f.cv + ex * Math.sin(f.ang) + ey * Math.cos(f.ang)));
        }
        fillPoly(g, pts, css([152, 200, 104]));
        const gu = f.cu + Math.cos(f.ang) * f.len * 0.42, gv = f.cv + Math.sin(f.ang) * f.len * 0.42;
        const gpts = [];
        for (let k = 0; k < 12; k++) gpts.push(iso(gu + Math.cos((k / 12) * TAU) * 0.06, gv + Math.sin((k / 12) * TAU) * 0.06));
        fillPoly(g, gpts, css([176, 220, 120]));
        const bpts = [];
        for (let k = 0; k < 10; k++) bpts.push(iso(gu - 0.08 + Math.cos((k / 10) * TAU) * 0.035, gv + 0.04 + Math.sin((k / 10) * TAU) * 0.025));
        fillPoly(g, bpts, css(C.sand));
        if (K.d >= 1) {
          const [fx, fy] = iso(gu, gv);
          g.strokeStyle = "rgba(250,250,250,.95)";
          g.lineWidth = K.px * 0.8;
          g.beginPath();
          g.moveTo(fx, fy);
          g.lineTo(fx, fy - 0.035);
          g.stroke();
          fillPoly(g, [[fx, fy - 0.035], [fx + 0.016, fy - 0.03], [fx, fy - 0.025]], "#e04030");
        }
      }
    });
    const pond = blobUV(0.4, -0.45, 0.14, 0.09, r);
    pl.g((K) => fillPoly(K.g, pond, css(C.pond)));
    pl.occupy(0.26, -0.54, 0.54, -0.36);
    for (const f of fair) pl.occupy(f.cu - 0.2, f.cv - 0.2, f.cu + 0.2, f.cv + 0.2);
    scatterTrees(pl, 0.45, { r: 0.05 });
    return;
  }
  if (kind === "stadium") {
    pl.mask = 0; // a big site: the stadium takes the whole central block
    stadium(pl, 0, 0, 0.42, 0.34);
  } else {
    // sports hall, pool and fields
    pl.box(-0.2, -0.22, 0.18, 0.14, H(4), (K, F, it) => {
      const B = K.box(F, 0, it.h, [230, 230, 226]);
      roofGable(K, B.t, 0.06, [180, 196, 206], [230, 230, 226], 0);
    }, { extra: 0.06 });
    pool(pl, 0.22, -0.2, 0.15, 0.07);
    pitch(pl, 0, 0.22, 0.32, 0.17);
  }
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    const t = r();
    if (t < 0.4) pitch(pl, cu, cv, hu - 0.05, hv - 0.05);
    else if (t < 0.7) court(pl, cu, cv, Math.min(0.1, hu - 0.06), Math.min(0.06, hv - 0.06), C.court[Math.floor(r() * 4)]);
  }
  streetTrees(pl, {});
  scatterTrees(pl, 0.35);
}
function stadium(pl, u, v, a, b) {
  const ring = (k) => {
    const pts = [];
    for (let i = 0; i < 32; i++) {
      const t = (i / 32) * TAU;
      pts.push(iso(u + Math.cos(t) * a * k, v + Math.sin(t) * b * k));
    }
    return pts;
  };
  const outer = ring(1), inner = ring(0.72), pitchR = ring(0.6);
  pl.box(u, v, a, b, 0.09, (K, F, it) => {
    const g = K.g;
    const hh = it.h;
    // the outer wall: the ring's front half extruded
    const top = outer.map((p) => lift(p, hh));
    g.beginPath();
    poly(g, top);
    g.fillStyle = css([212, 214, 214]);
    g.fill();
    const front = outer.filter((p, k) => k >= 0 && k <= 16);
    g.beginPath();
    g.moveTo(front[0][0], front[0][1]);
    for (const p of front) g.lineTo(p[0], p[1]);
    for (let k = front.length - 1; k >= 0; k--) g.lineTo(front[k][0], front[k][1] - hh);
    g.closePath();
    const gr = g.createLinearGradient(outer[16][0], 0, outer[0][0], 0);
    gr.addColorStop(0, css([236, 236, 232]));
    gr.addColorStop(1, css([150, 152, 154]));
    g.fillStyle = gr;
    g.fill();
    // the seating bowl stepping down to the pitch
    const inTop = inner.map((p) => lift(p, hh * 0.35));
    g.beginPath();
    poly(g, top);
    poly(g, inTop.slice().reverse());
    g.fillStyle = css([170, 60, 60]);
    g.fill("evenodd");
    if (K.d >= 1) {
      g.strokeStyle = "rgba(255,255,255,.25)";
      g.lineWidth = K.px * 0.6;
      for (const k of [0.8, 0.88, 0.95]) {
        g.beginPath();
        poly(g, ring(k).map((p) => lift(p, hh * (0.35 + (k - 0.72) * 2.3))));
        g.stroke();
      }
    }
    g.beginPath();
    poly(g, inTop);
    g.fillStyle = css(C.track);
    g.fill();
    g.beginPath();
    poly(g, pitchR.map((p) => lift(p, hh * 0.35)));
    g.fillStyle = css(C.field);
    g.fill();
    // the roof ring
    g.beginPath();
    poly(g, ring(1.02).map((p) => lift(p, hh + 0.012)));
    poly(g, ring(0.84).map((p) => lift(p, hh + 0.012)).reverse());
    g.fillStyle = "rgba(240,242,244,.85)";
    g.fill("evenodd");
  }, { extra: 0.02 });
}

function layTransport(pl, v) {
  const r = pl.r;
  pl.wash = C.concrete;
  pl.washA = 0.55;
  if (v % 2 === 0) {
    // bus depot: a long shed and rows of buses
    pl.box(-0.1, -0.26, 0.3, 0.1, H(2), paintShed, { data: { hw: H(2), hr: 0.02, roof: [180, 186, 190], wall: [220, 220, 214], along: 0, stripe: [62, 142, 92] } });
    const lot = rectPts(-0.42, -0.1, 0.42, 0.42);
    pl.g((K) => fillPoly(K.g, lot, css([150, 150, 148])));
    pl.occupy(-0.42, -0.1, 0.42, 0.42);
    const cols = [[214, 66, 56], [120, 80, 160], [60, 150, 90], [240, 240, 236]];
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 7; k++) {
        if (r() < 0.2) continue;
        const u = -0.34 + k * 0.11, vv = -0.02 + row * 0.11;
        const col = cols[(row + k) % cols.length];
        pl.box(u, vv, 0.016, 0.042, 0.022, (K, F, it) => {
          const B = K.box(F, 0, it.h, [240, 240, 236]);
          K.band(B, it.h * 0.2, it.h * 0.55, css(col), css(shade(col, -0.3)));
        }, { occ: false, shadowH: 0.015 });
      }
    }
  } else {
    // rail depot: a fan of tracks, a maintenance shed with a sawtooth roof, parked trains
    pl.roads = false;
    const tracks = [];
    for (let k = -6; k <= 6; k++) tracks.push(k * 0.11);
    pl.g((K) => {
      const g = K.g;
      g.save();
      hexPath(g, 1.0);
      g.clip();
      for (const t of tracks) {
        const a = iso(-1.1, t), b = iso(1.1, t);
        g.strokeStyle = css([150, 140, 128]);
        g.lineWidth = 0.04;
        g.beginPath();
        g.moveTo(a[0], a[1]);
        g.lineTo(b[0], b[1]);
        g.stroke();
        if (K.d >= 1) {
          g.strokeStyle = "rgba(70,70,74,.9)";
          g.lineWidth = K.px * 0.7;
          for (const o of [-0.008, 0.008]) {
            const p = iso(-1.1, t + o), q = iso(1.1, t + o);
            g.beginPath();
            g.moveTo(p[0], p[1]);
            g.lineTo(q[0], q[1]);
            g.stroke();
          }
        }
      }
      g.restore();
    });
    pl.box(0.2, -0.33, 0.4, 0.16, H(3), paintShed, { data: { hw: H(3), hr: 0.025, roof: [176, 182, 186], wall: [218, 216, 208], along: 0, saw: 5 } });
    for (const t of [-0.11, 0.11, 0.33]) {
      if (r() < 0.25) continue;
      const u0 = -0.6 + r() * 0.3;
      for (let car = 0; car < 4; car++) {
        const u = u0 + car * 0.1;
        if (!inHex(u, t, 0.06)) continue;
        pl.box(u, t, 0.046, 0.017, 0.03, (K, F, it) => {
          const B = K.box(F, 0, it.h, [226, 230, 232]);
          K.band(B, it.h * 0.35, it.h * 0.55, "rgba(200,60,50,.9)", "rgba(140,40,30,.9)");
          if (K.d >= 1) K.band(B, it.h * 0.6, it.h * 0.85, "rgba(40,60,80,.7)", "rgba(20,30,40,.7)", 0.1, 0.9);
        }, { occ: false, shadowH: 0.02 });
      }
    }
  }
  streetTrees(pl, { p: 0.6 });
  scatterTrees(pl, 0.2);
}

// --- town centres ----------------------------------------------------------------------------------------------

/** A town centre: a mall with a tower on it, the MRT station on its viaduct, the bus interchange, a hawker
 *  centre and the tallest HDB blocks of the town around it. tier 0..2 by population; capital = the CBD skyline. */
function layTownCentre(pl, v, tier, capital) {
  const r = pl.r;
  if (capital) return layCapital(pl, v);
  const S = HDB_SCHEMES[v % 8];
  const sign = pick([[204, 62, 56], [40, 140, 150], [226, 140, 40], [70, 96, 170], [130, 70, 140]], r());
  pl.wash = C.plaza;
  pl.washA = 0.6;
  // the mall fills the central block's north half, a tower rises from it
  mall(pl, -0.04, -0.15, 0.38, 0.25, 6, sign);
  const n0 = 20 + tier * 8;
  // paintCondo reads crown as a flag, paintOffice as the band's colour (a bare true would paint the band black)
  pl.box(-0.24, -0.25, 0.1, 0.1, H(n0 + 6), tier ? paintCondo : paintOffice, { z0: H(6), data: { n: n0, S: CONDO_SCHEMES[v % 4], crown: tier ? true : [230, 230, 226], col: pick(C.glass, r()) }, extra: 0.07, shadowH: 0.45, occ: false });
  // the bus interchange: a long canopy over the bays with buses under it
  busInterchange(pl, 0.0, 0.3, 0.38, 0.1);
  // the MRT station: an elevated box on its viaduct in the upper-left block
  mrtStation(pl, -0.76, -0.22, 0.07, 0.19);
  // a hawker centre, and the town plaza with its trees
  hawker(pl, 0.76, 0.22, 0.14, 0.12);
  const plz = rectPts(0.04, 0.6, 0.42, 0.94);
  pl.g((K) => fillPoly(K.g, plz, css(C.plaza)));
  pl.occupy(0.04, 0.6, 0.42, 0.94);
  for (const [du, dv] of [[0.12, 0.66], [0.32, 0.66], [0.12, 0.86], [0.32, 0.86], [0.22, 0.76]]) pl.tree(du, dv, 0.036, 0, { flowers: du > 0.3 });
  // the tall blocks around
  const n = [24, 32, 40][tier];
  for (const s of ["N", "Q0", "S"]) slotBlock(pl, s, Math.round(n / 1.35), S, "point");
  streetTrees(pl, {});
  scatterTrees(pl, 0.25);
}
/** The capital's banner cell: the CBD skyline at its tallest. */
function layCapital(pl, v) {
  const r = pl.r;
  pl.wash = C.plaza;
  pl.washA = 0.55;
  apron(pl, 0, 0, 0.4, 0.4, 0.02, C.plaza);
  const glass = () => pick(C.glass, r());
  const spots = [[-0.24, -0.24, 0.12, 0.1, 64], [0.22, -0.22, 0.1, 0.12, 58], [0.0, 0.02, 0.1, 0.1, 80], [-0.25, 0.24, 0.1, 0.1, 52], [0.25, 0.26, 0.1, 0.09, 60]];
  spots.forEach(([du, dv, a, b, n], k) => tower(pl, du, dv, a, b, H(n), glass(), {
    set: k === 1 || k === 3 ? 0.66 : 0, spire: k === 2, crown: k === 2 ? [236, 236, 232] : k === 4 ? [200, 170, 110] : null, glass: k !== 3,
  }));
  for (const s of MINOR) {
    const [cu, cv, hu, hv] = ctr(SLOT[s]);
    tower(pl, cu, cv, Math.min(0.1, hu - 0.06), Math.min(0.1, hv - 0.06), H(36 + r() * 22), glass(), { set: r() < 0.35 ? 0.65 : 0, glass: r() < 0.85 });
  }
  streetTrees(pl, { pals: [0, 0, 1] });
}
function busInterchange(pl, u, v, a, b) {
  const bays = rectPts(u - a, v - b, u + a, v + b);
  pl.g((K) => {
    fillPoly(K.g, bays, css([112, 114, 118]));
    if (K.d >= 1) {
      // bay markings
      K.g.strokeStyle = "rgba(240,220,110,.7)";
      K.g.lineWidth = K.px * 0.7;
      K.g.beginPath();
      for (let k = 1; k < 6; k++) {
        const p = iso(u - a + (2 * a * k) / 6, v - b * 0.1), q = iso(u - a + (2 * a * k) / 6 - 0.03, v + b * 0.9);
        K.g.moveTo(p[0], p[1]);
        K.g.lineTo(q[0], q[1]);
      }
      K.g.stroke();
    }
  });
  pl.occupy(u - a, v - b, u + a, v + b);
  // the concourse canopy on columns along the back of the bays, a coloured fascia
  pl.box(u, v - b * 0.55, a, b * 0.45, 0.055, (K, F, it) => {
    const g = K.g;
    if (K.d >= 1) {
      g.strokeStyle = "rgba(110,112,114,.95)";
      g.lineWidth = Math.max(K.px * 0.8, 0.005);
      g.beginPath();
      for (let k = 0; k <= 6; k++) {
        const p = iso(u - a + (2 * a * k) / 6, v - b * 0.15);
        g.moveTo(p[0], p[1]);
        g.lineTo(p[0], p[1] - it.h);
      }
      g.stroke();
    }
    const B = K.box(F, it.h - 0.012, 0.012, [244, 244, 240], { outline: true });
    K.band(B, 0, 0.012, css([46, 120, 150]), css([30, 84, 106]));
    const T = fp(it.u, it.v, it.a, it.b * 0.7).map((p) => lift(p, it.h));
    roofGable(K, T, 0.022, [236, 238, 236], [220, 222, 220], 0);
  }, { occ: false, shadowH: 0.05, extra: 0.03 });
  const cols = [[214, 66, 56], [120, 80, 160], [60, 150, 90], [240, 240, 236]];
  for (let k = 0; k < 5; k++) {
    const bu = u - a + 0.08 + k * 0.15;
    pl.box(bu, v + b * 0.4, 0.016, 0.044, 0.024, (K, F, it) => {
      const B = K.box(F, 0, it.h, [242, 242, 238]);
      K.band(B, it.h * 0.2, it.h * 0.5, css(cols[k % 4]), css(shade(cols[k % 4], -0.3)));
      K.band(B, it.h * 0.55, it.h * 0.85, "rgba(40,56,72,.75)", "rgba(20,30,40,.8)", 0.06, 0.94);
    }, { occ: false, shadowH: 0.015 });
  }
}
function mrtStation(pl, u, v, a, b) {
  // the station box on its piers above the street, a white vaulted roof, a train at the platform
  pl.box(u, v, a, b, 0.16, (K, F, it) => {
    const g = K.g;
    const deck = 0.075;
    g.fillStyle = "rgb(196,196,192)";
    for (let k = 0; k <= 3; k++) {
      const p = iso(u + a * 0.2, v - b * 0.85 + (1.7 * b * k) / 3);
      g.fillRect(p[0] - 0.009, p[1] - deck, 0.018, deck);
      g.fillStyle = "rgb(150,150,146)";
      g.fillRect(p[0], p[1] - deck, 0.009, deck);
      g.fillStyle = "rgb(196,196,192)";
    }
    const B = K.box(fp(u, v, a, b), deck, 0.045, [236, 238, 238]);
    K.band(B, 0.008, 0.034, "rgba(56,92,116,.8)", "rgba(28,46,60,.85)", 0.04, 0.96);
    // the train: a white car body with a dark window band, in the open platform edge
    if (K.d >= 1) {
      const tr = K.box(fp(u + a + 0.022, v, 0.018, b * 0.9), deck, 0.03, [232, 236, 238]);
      K.band(tr, 0.012, 0.022, "rgba(30,40,52,.8)", "rgba(20,26,34,.85)", 0.02, 0.98);
    }
    const T = fp(u, v, a * 1.18, b * 1.05).map((p) => lift(p, deck + 0.045));
    roofGable(K, T, 0.04, [246, 246, 244], [236, 238, 238], 1);
  }, { extra: 0.06, shadowH: 0.14 });
}
function hawker(pl, u, v, a, b) {
  apron(pl, u, v, a, b, 0.015, C.plaza);
  pl.box(u, v, a, b, H(1), (K, F, it) => {
    // open sides: posts and a dark interior, a big hip roof with a raised clerestory
    const B = K.box(F, 0, it.h, [200, 196, 188], { outline: false });
    K.band(B, 0, it.h * 0.85, "rgba(60,54,48,.55)", "rgba(30,26,22,.6)", 0.04, 0.96);
    const T = fp(it.u, it.v, it.a * 1.12, it.b * 1.14).map((p) => lift(p, it.h));
    roofHip(K, T, 0.035, [176, 84, 60], 0, 0.3);
    const T2 = fp(it.u, it.v, it.a * 0.5, it.b * 0.35).map((p) => lift(p, it.h + 0.03));
    roofHip(K, T2, 0.018, [190, 96, 66], 0, 0.3);
  }, { extra: 0.06 });
}

// --- configuration per land use ------------------------------------------------------------------------------------

const lerpT = (x, a, b) => (x - a) / (b - a);
function levelOf(t, n) {
  return clamp(Math.floor(t * n), 0, n - 1);
}
/** Density level from gpr (and hdb_units / pop), or a hash-chosen middle level when there is no data. */
function density(u, gprLo, gprHi, n) {
  const g = u.gpr;
  const vals = [];
  if (g != null && Number.isFinite(g) && g > 0) vals.push(clamp(lerpT(g, gprLo, gprHi), 0, 0.999));
  if (u.landuse === LU.HDB) {
    const units = u.hdb_units ?? u.w?.hdb_units?.[u.i] ?? u.w?.raw?.hdb_units?.[u.i];
    if (units != null && Number.isFinite(units)) vals.push(clamp(lerpT(units, 300, 3000), 0, 0.999));
  }
  const t = vals.length ? vals.reduce((p, q) => p + q, 0) / vals.length : 0.3 + u.h(901) * 0.4;
  return levelOf(t, n);
}

/** The water side of a port cell as a lattice direction (the quay faces it), or "none". */
function portSide(u) {
  const w = u.w, grid = w?.grid;
  if (!grid || !w.water) return "none";
  // neighbour directions: 0 E, 1 SE, 2 SW, 3 W, 4 NW, 5 NE → the nearest lattice direction
  const map = ["u+", "u+", "v+", "v+", "u-", "v-"];
  const score = { "u+": 0, "v+": 0, "u-": 0, "v-": 0 };
  for (let d = 0; d < 6; d++) {
    const j = grid.neighbour(u.i, d);
    if (j >= 0 && w.water[j]) score[map[d]] += d === 1 || d === 2 || d === 4 || d === 5 ? 1 : 0.6;
  }
  let best = "none", bs = 0;
  for (const k of ["u+", "v+", "u-", "v-"]) if (score[k] > bs) { best = k; bs = score[k]; }
  return best;
}
// Airport land (landuse 12) is laid out as whole airfields, so it reads as one airport rather than a tile repeated:
// each connected group of airport hexes (Changi 153, Seletar 11) gets its runways on its longest runs of cells along
// the lattice diagonal toward the NE neighbour (Changi's real runways run NNE-SSW; their exact line is not drawn),
// RUNWAY_SEP diagonals apart: two on a big airfield, one on a small one. The terminals stand in a row on the
// diagonal midway between the runways (beside a single runway, on its taxiway side), aprons with parked aircraft
// around them, hangars at the apron's edge, and the rest is mown grass. Cached per world.
const RUNWAY_SEP = 4; // diagonals (375 m each) between two runways
const BIG_AIRFIELD = 60; // hexes: from this size an airfield has two runways
const airfieldsByWorld = new WeakMap(); // prepared world → Map(cell → {role, v})
function airfieldRoles(w) {
  let roles = airfieldsByWorld.get(w);
  if (roles) return roles;
  roles = new Map();
  airfieldsByWorld.set(w, roles);
  const grid = w.grid, lu = w.landuse || w.raw?.landuse;
  if (!grid || !grid.cols || !lu) return roles;
  const cols = grid.cols;
  const isAir = (j) => j >= 0 && lu[j] === LU.AIRPORT && !(w.water && w.water[j]);
  const diag = (i) => (i % cols) + ((Math.floor(i / cols) + 1) >> 1); // constant along the NE diagonal
  const row = (i) => Math.floor(i / cols);
  const seen = new Uint8Array(grid.size);
  for (let i0 = 0; i0 < grid.size; i0++) {
    if (seen[i0] || !isAir(i0)) continue;
    const group = [i0];
    seen[i0] = 1;
    for (let k = 0; k < group.length; k++) {
      for (let d = 0; d < 6; d++) {
        const j = grid.neighbour(group[k], d);
        if (isAir(j) && !seen[j]) {
          seen[j] = 1;
          group.push(j);
        }
      }
    }
    const inG = new Set(group);
    for (const i of group) roles.set(i, { role: "field", v: 0 });
    // runs of cells along the NE diagonal (direction 5), each from a cell whose SW neighbour (2) is not airport
    const runs = [];
    for (const i of group) {
      if (inG.has(grid.neighbour(i, 2))) continue;
      const run = [i];
      for (let j = grid.neighbour(i, 5); inG.has(j); j = grid.neighbour(j, 5)) run.push(j);
      runs.push(run);
    }
    runs.sort((a, b) => b.length - a.length || diag(a[0]) - diag(b[0]) || a[0] - b[0]);
    const want = group.length >= BIG_AIRFIELD ? 2 : 1;
    const ways = [];
    for (const r of runs) {
      if (r.length < 3 || ways.length >= want) break;
      if (!ways.some((q) => Math.abs(diag(q[0]) - diag(r[0])) < RUNWAY_SEP)) ways.push(r);
    }
    if (!ways.length) continue;
    ways.sort((a, b) => diag(a[0]) - diag(b[0]));
    ways.forEach((r, k) => {
      const side = ways.length > 1 && k === ways.length - 1 ? "w" : "e"; // the taxiway faces the terminals
      r.forEach((i, q) => roles.set(i, { role: (q === 0 ? "rw0" : q === r.length - 1 ? "rw1" : "rw") + side, v: q }));
    });
    const Lw = diag(ways[0][0]), Le = diag(ways[ways.length - 1][0]);
    const mid = ways.reduce((a, r) => a + (row(r[0]) + row(r[r.length - 1])) / 2, 0) / ways.length;
    const Lt = ways.length > 1 ? Math.round((Lw + Le) / 2) : Lw + 1; // the terminals' diagonal
    const half = ways.length > 1 ? 2 : 0; // terminals this many rows either side of the middle
    const terms = [];
    for (const i of group) {
      if (roles.get(i).role !== "field") continue;
      const L = diag(i), dr = Math.abs(row(i) - mid);
      if (L === Lt && dr <= half + 0.5) terms.push(i);
      else if ((L === Lt && dr <= half + 1.5) || (Math.abs(L - Lt) === 1 && dr <= half + 1.5)) roles.set(i, { role: "apron", v: row(i) + L });
    }
    terms.sort((a, b) => Math.abs(row(a) - mid) - Math.abs(row(b) - mid) || a - b);
    // the middle terminal gets the control tower (v >= 3)
    terms.forEach((i, k) => roles.set(i, { role: "term", v: k === 0 ? 3 + (row(i) % 3) : row(i) % 3 }));
    for (const i of group) {
      if (roles.get(i).role !== "field") continue;
      let byApron = false;
      for (let d = 0; d < 6 && !byApron; d++) {
        const r = roles.get(grid.neighbour(i, d));
        byApron = !!r && (r.role === "apron" || r.role === "term");
      }
      if (byApron && hash01(i, 91) < 0.45) roles.set(i, { role: "hangar", v: i % 4 });
    }
  }
  return roles;
}
/** The cell's place on its airfield: {role, v} (without a world, a runway or grass by the cell hash). */
function airfieldOf(u) {
  const r = u.w ? airfieldRoles(u.w).get(u.i) : null;
  return r || { role: u.h(77) < 0.5 ? "rwe" : "field", v: 0 };
}
function faithOf(u) {
  const f = u.w?.raw?.faith?.[u.i] ?? u.w?.raw?.worship?.[u.i];
  if (typeof f === "string") {
    const s = f.toLowerCase();
    if (/(chinese|buddh|tao|temple)/.test(s) && !/hindu/.test(s)) return "chinese";
    if (/(muslim|islam|mosque|masjid)/.test(s)) return "mosque";
    if (/(christ|church|cathol|method|presby|angli)/.test(s)) return "church";
    if (/hindu/.test(s)) return "hindu";
  }
  return FAITHS[u.vary(611, 4)];
}
function sportsKind(u) {
  const pctG = u.w?.pct?.grass?.[u.i] ?? 0, pctF = u.w?.pct?.forest?.[u.i] ?? 0;
  if (u.cover === 5 || pctG > 45 || pctF > 45) return "golf";
  return u.h(612) < 0.35 ? "stadium" : "fields";
}

/** An airport cell's plan: its airfield role (x) and variant (runways: 2, so the exits alternate; the rest per role). */
function airportCfg(u) {
  const a = airfieldOf(u);
  return { L: 0, x: a.role, v: a.role.startsWith("rw") ? a.v % 2 : a.v % 6 };
}
// Per land use: key, variant count, config(u) → {v, L, x: extra key}, layout(pl, cfg), ground wash.
const KINDS = {
  [LU.HDB]: { key: "hdb", nv: 8, cfg: (u) => ({ L: density(u, 2.3, 4.6, 4) }), lay: (pl, c) => layHdb(pl, c.v, c.L), wash: C.lawn },
  [LU.CONDO]: { key: "condo", nv: 6, cfg: (u) => ({ L: density(u, 1.4, 3.6, 3) }), lay: (pl, c) => layCondo(pl, c.v, c.L), wash: C.lawn },
  [LU.LANDED]: { key: "landed", nv: 6, cfg: (u) => ({ L: density(u, 0.8, 1.5, 3) }), lay: (pl, c) => layLanded(pl, c.v, c.L), wash: C.lawn },
  [LU.SHOPHOUSE]: { key: "shop", nv: 4, cfg: (u) => ({ L: density(u, 1.5, 3.5, 2) }), lay: (pl, c) => layShophouse(pl, c.v, c.L), wash: C.paveWarm },
  [LU.COMMERCIAL]: { key: "comm", nv: 5, cfg: (u) => ({ L: u.gpr != null && u.gpr >= 8 ? 3 : density(u, 1.5, 9, 3) }), lay: (pl, c) => layCommercial(pl, c.v, c.L), wash: C.plaza },
  [LU.HOTEL]: { key: "hotel", nv: 3, cfg: (u) => ({ L: density(u, 1.4, 5, 3) }), lay: (pl, c) => layHotel(pl, c.v, c.L), wash: C.lawn },
  [LU.WHITE]: { key: "white", nv: 4, cfg: (u) => ({ L: density(u, 2, 10, 3) }), lay: (pl, c) => layWhite(pl, c.v, c.L), wash: C.plaza },
  [LU.BUSINESS_PARK]: { key: "bpark", nv: 4, cfg: (u) => ({ L: density(u, 1.2, 3, 2) }), lay: (pl, c) => layBusinessPark(pl, c.v, c.L), wash: C.lawn },
  [LU.LIGHT_INDUSTRY]: { key: "b1", nv: 4, cfg: (u) => ({ L: density(u, 1.2, 3, 2) }), lay: (pl, c) => layLightIndustry(pl, c.v, c.L), wash: C.concrete },
  [LU.HEAVY_INDUSTRY]: { key: "b2", nv: 6, cfg: () => ({ L: 0 }), lay: (pl, c) => layHeavyIndustry(pl, c.v, c.L), wash: C.gravel },
  [LU.PORT]: { key: "port", nv: 3, cfg: (u) => ({ L: 0, x: portSide(u) }), lay: (pl, c) => layPort(pl, c.v, c.L, c.x), wash: C.concrete },
  [LU.AIRPORT]: { key: "air", nv: 2, cfg: airportCfg, lay: (pl, c) => layAirport(pl, c.v, c.x), wash: C.lawn },
  [LU.UTILITY]: { key: "util", nv: 3, cfg: () => ({ L: 0 }), lay: (pl, c) => layUtility(pl, c.v), wash: C.concrete },
  [LU.EDUCATION]: { key: "edu", nv: 4, cfg: (u) => ({ L: density(u, 0.8, 2.5, 2) }), lay: (pl, c) => layEducation(pl, c.v, c.L), wash: C.lawn },
  [LU.HEALTH]: { key: "health", nv: 3, cfg: (u) => ({ L: density(u, 1.5, 4, 2) }), lay: (pl, c) => layHealth(pl, c.v, c.L), wash: C.plaza },
  [LU.CIVIC]: { key: "civic", nv: 3, cfg: () => ({ L: 0 }), lay: (pl, c) => layCivic(pl, c.v), wash: C.plaza },
  [LU.WORSHIP]: { key: "faith", nv: 2, cfg: (u) => ({ L: 0, x: faithOf(u) }), lay: (pl, c) => layWorship(pl, c.v, c.x), wash: C.paveWarm },
  [LU.SPORTS]: { key: "sport", nv: 3, cfg: (u) => ({ L: 0, x: sportsKind(u) }), lay: (pl, c) => laySports(pl, c.v, c.x), wash: C.lawn },
  [LU.TRANSPORT]: { key: "depot", nv: 2, cfg: () => ({ L: 0 }), lay: (pl, c) => layTransport(pl, c.v), wash: C.concrete },
};
const TOWN = { key: "town", nv: 6, lay: (pl, c) => layTownCentre(pl, c.v, c.L, c.x === "cap"), wash: C.plaza };

// --- plans and sprites ---------------------------------------------------------------------------------------------

const planMemo = new Map(); // key → finished plan
const GROUND_BOX = { x0: -0.9, y0: -1.04, x1: 0.9, y1: 1.04 };

function planFor(kind, cfg) {
  const key = `${kind.key}:${cfg.v}:${cfg.L}:${cfg.x ?? ""}`;
  let pl = planMemo.get(key);
  if (pl) return pl;
  const t0 = now();
  let seed = 17;
  for (const ch of key) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) | 0;
  pl = new Plan(seed, kind.wash);
  pl.key = key;
  kind.lay(pl, cfg);
  finishPlan(pl);
  planMemo.set(key, pl);
  stats.plans++;
  stats.layoutMs += now() - t0;
  return pl;
}
function paintGround(g, upx, pl, opaque = false, rel = 0) {
  const K = new Kit(g, upx);
  g.save();
  hexPath(g, 1.02);
  g.clip();
  g.fillStyle = css(pl.wash, opaque ? 1 : pl.washA);
  g.fillRect(-1.03, -1.1, 2.06, 2.2);
  if (rel > 0) {
    // built-up hills (terrain.js draws no hill under a built cell): the ground swells, lit on the upper left
    const k = rel >= 2 ? 1 : 0.6;
    const hg = g.createRadialGradient(-0.28, -0.34, 0.05, 0.04, 0.06, 1.05);
    hg.addColorStop(0, `rgba(255,248,214,${0.22 * k})`);
    hg.addColorStop(0.45, "rgba(255,248,214,0)");
    hg.addColorStop(0.72, "rgba(30,48,22,0)");
    hg.addColorStop(1, `rgba(30,48,22,${0.26 * k})`);
    g.fillStyle = hg;
    g.fillRect(-1.03, -1.1, 2.06, 2.2);
  }
  if (K.d >= 1) {
    // soft tone variation, so the wash is not flat
    const r = rng(pl.key.length * 131 + 7);
    for (let k = 0; k < 5; k++) {
      const mx = (r() - 0.5) * 1.3, my = (r() - 0.5) * 1.5, mr = 0.22 + r() * 0.22;
      g.fillStyle = k % 2 ? "rgba(40,64,22,.055)" : "rgba(250,246,220,.055)";
      g.beginPath();
      g.ellipse(mx, my, mr, mr * 0.75, 0, 0, TAU);
      g.fill();
    }
  }
  for (const op of pl.ground) op(K);
  if (pl.roads) paintRoads(K, pl.mask);
  g.restore();
}
function paintBuild(g, upx, pl, full) {
  const K = new Kit(g, upx);
  const items = full ? pl.items : pl.items.filter((it) => !it.min);
  const P = new Path2D();
  for (const it of items) if (it.shadow) it.shadow(P);
  g.fillStyle = "rgba(24,32,22,.26)";
  g.fill(P);
  g.lineCap = "round";
  g.lineJoin = "round";
  for (const it of items) it.draw(K);
}
const timed = (fn) => (g, px) => {
  const t0 = now();
  fn(g, px);
  stats.paintMs += now() - t0;
};
// Each built cell is painted as ONE composite sprite (ground + buildings depth-sorted back-to-front in upright order),
// halving both sprite canvas allocations and full-hex alpha blits on every static render.
function sprites(pl, upx, lod, opaque = false, rel = 0) {
  rel = rel >= 2 ? 2 : rel >= 1 ? 1 : 0;
  const rk = rel ? `:r${rel}` : "";
  const full = lod !== "mid";
  const b = pl.bbox;
  const box = {
    x0: Math.min(b.x0, GROUND_BOX.x0), y0: Math.min(b.y0, GROUND_BOX.y0),
    x1: Math.max(b.x1, GROUND_BOX.x1), y1: Math.max(b.y1, GROUND_BOX.y1),
  };
  const one = getSprite(`u:c:${pl.key}:${full ? "n" : "m"}${opaque ? ":o" : ""}${rk}`, upx, box, timed((g, px) => {
    paintGround(g, px, pl, opaque, rel);
    if (pl.items.length) paintBuild(g, px, pl, full);
  }));
  return { ground: null, build: one };
}

// Far view: flat colour, except the strongest glyphs (the CBD skyline; on the airfields the runways and the terminal
// aprons, so an airport reads as its runways and a strip of concrete).
function farGlyph(u, kindKey) {
  if (kindKey !== "air") return null;
  const { role } = airfieldOf(u);
  if (role.startsWith("rw")) {
    const end = role[2] === "0" ? -1 : role[2] === "1" ? 1 : 0;
    return getSprite(`u:f:runway${end}`, u.upx, GROUND_BOX, (g) => {
      g.save();
      hexPath(g, 1.02);
      g.clip();
      fillPoly(g, rwBand(end < 0 ? -0.62 : -1.3, end > 0 ? 0.62 : 1.3, -0.13, 0.13), css(C.tarmac));
      g.restore();
    });
  }
  if (role === "term" || role === "apron") {
    return getSprite("u:f:apron", u.upx, GROUND_BOX, (g) => {
      g.save();
      hexPath(g, 1.02);
      g.clip();
      g.fillStyle = css(C.apron, 0.85);
      g.fillRect(-1, -1.1, 2, 2.2);
      g.restore();
    });
  }
  return null;
}
const FAR_SKYLINES = [
  [[-0.25, -0.1, 0.09, 0.66, 1], [0.12, -0.22, 0.08, 0.9, 0], [0.24, 0.12, 0.09, 0.58, 3], [-0.1, 0.22, 0.08, 0.48, 6]],
  [[-0.2, -0.2, 0.1, 0.78, 3], [0.2, -0.1, 0.08, 0.6, 1], [-0.05, 0.2, 0.09, 0.7, 0]],
  [[-0.28, 0.0, 0.08, 0.5, 6], [0.0, -0.2, 0.09, 0.84, 1], [0.22, 0.18, 0.08, 0.62, 0], [-0.04, 0.24, 0.07, 0.4, 3]],
];
function farSkyline(u) {
  const v = u.vary(502, FAR_SKYLINES.length);
  return getSprite(`u:f:cbd${v}`, u.upx, { x0: -0.6, y0: -1.2, x1: 0.7, y1: 0.3 }, (g, upx) => {
    const K = new Kit(g, upx);
    K.d = 0;
    for (const [du, dv, a, h, c] of FAR_SKYLINES[v]) K.box(fp(du, dv, a, a), 0, h, C.glass[c]);
  });
}

/** Towns that get a town centre at all: the capital and towns of at least 20,000 residents (cities.json `metro`). */
export function isTownCentreTown(city) {
  if (!city) return false;
  if (city.capital) return true;
  if (city.metro != null) return !!city.metro;
  return Number.isFinite(city.population) && city.population >= 2e4;
}
/** Is the town drawn as a town-centre tile at this zoom? Small towns only from near zoom, big ones from mid. */
export function townCentreShown(city, Rpx) {
  if (!isTownCentreTown(city) || !(Rpx >= 10)) return false;
  if (Rpx >= 22) return true;
  return !!city.capital || (Number.isFinite(city.population) && city.population >= 1e5);
}
const drawnTowns = new WeakSet();
export const urbanDrewTown = (city) => !!city && drawnTowns.has(city);

function townCfg(city, seed) {
  const pop = Number.isFinite(city.population) ? city.population : 0;
  return { v: Math.abs(seed | 0) % TOWN.nv, L: pop >= 2e5 ? 2 : pop >= 1e5 ? 1 : 0, x: city.capital ? "cap" : "" };
}

export function planUrbanCell(u) {
  try {
    const Rpx = Number.isFinite(u.Rpx) ? u.Rpx : 28;
    const lod = u.lod || lodFor(Rpx);
    // the sprite bucket: from the caller, else from the zoom (css px) and the screen's pixel ratio
    if (!(u.upx > 0)) u = { ...u, upx: bucketPx(Rpx * ((typeof devicePixelRatio !== "undefined" && devicePixelRatio) || 1), { min: 6, max: 104 }) };
    const rel = u.relief ?? u.w?.relief?.[u.i] ?? 0;
    const city = u.w?.cityByCell?.get?.(u.i);
    if (city && townCentreShown(city, Rpx)) {
      const pl = planFor(TOWN, townCfg(city, u.i));
      const s = sprites(pl, u.upx, lod, false, rel);
      if (s.ground) u.flat(s.ground, 0, 0, 1);
      if (s.build) u.up(s.build, 0, 0, 1, 0);
      drawnTowns.add(city);
      stats.towns++;
      return true;
    }
    const kind = KINDS[u.landuse];
    if (!kind) return false;
    stats.cells++;
    if (lod === "far") {
      const c = kind.cfg(u);
      if ((kind.key === "comm" && c.L === 3) || (kind.key === "white" && c.L === 2)) u.up(farSkyline(u), 0, 0.2, 1, 0.2);
      const f = farGlyph(u, kind.key);
      if (f) u.flat(f, 0, 0, 1);
      return true;
    }
    const cfg = { v: u.vary(500, kind.nv), ...kind.cfg(u) };
    const pl = planFor(kind, cfg);
    const s = sprites(pl, u.upx, lod, false, rel);
    if (s.ground) u.flat(s.ground, 0, 0, 1);
    if (s.build) u.up(s.build, 0, 0, 1, 0);
    return true;
  } catch (err) {
    if (!stats.errors++) console.error("urban art: planUrbanCell failed (further errors are counted, not logged)", err);
    return false;
  }
}

/** Paint a town centre straight onto ctx (world transform), centred at (x, y) with hex radius R. opts.opaque paints
 *  the ground wash opaque (it then covers whatever the terrain pass drew in the cell). */
export function drawUrbanTownCentre(ctx, city, x, y, R, opts = {}) {
  try {
    const Rpx = opts.Rpx ?? R;
    const lod = opts.lod || lodFor(Rpx);
    const upx = bucketPx(R * deviceScale(ctx), { min: 6, max: 104 });
    const pl = planFor(TOWN, townCfg(city, opts.seed ?? city.cell ?? 0));
    const s = sprites(pl, upx, lod, !!opts.opaque);
    if (s.ground) drawSprite(ctx, s.ground, x, y, R);
    if (s.build) drawSprite(ctx, s.build, x, y, R);
  } catch (err) {
    if (!stats.errors++) console.error("urban art: drawUrbanTownCentre failed (further errors are counted, not logged)", err);
  }
}

/** Drop the cached plans (after changing the art at runtime; sprites.js clearSprites drops the pixels). */
export function clearUrbanPlans() {
  planMemo.clear();
}
