// icons.js — single-source vector icon set for canvas and DOM.
//
// Every icon is drawn in a 24x24 box as one or more SVG path strings. Filled
// paths use the even-odd rule, so a sub-path inside another one cuts a hole
// (that is how flasks get empty glass, books get spines, etc.). Overlapping
// solid parts are kept in separate path entries so they never cancel out.
//
// Glyphs are two-tone. Each path entry is one of three layers, painted in this order:
//   tone   (T / TS)  secondary parts (the person behind, smoke, a box's shaded side) at ~55% of the glyph colour
//   main   (F / S)   the glyph itself, in the glyph colour (a soft top-lit gradient on canvas)
//   detail (D)       thin "engraved" lines on top of the glyph (dark ink on light glyphs)
// Main strokes use one of two weights (2.2 primary, 1.6 secondary) so the set reads as one family.
// A path entry may carry its own `fill` colour (the emblem, `brand`); it keeps it everywhere but in drop shadows.
//
//   svgIcon(id, {size, title})              -> inline <svg> string (currentColor)
//   drawIcon(ctx, id, x, y, size, opts)     -> canvas, centred at x,y (cached sprites, see below)
//   hasIcon(id)                             -> boolean
//
// Ids by prefix: y- yields, g- lens groups, l- lenses, r- resource types, i- industries, d- district plaques,
// b- town-type badges, c- citizen categories, a- advisors, w- wonders, t- map art; unprefixed ones are UI icons,
// and `brand` is the emblem (a red hex, the "little red dot"). Data files name these ids in their `icon` fields.
//
// All drawings are original (usaciv's, MIT; and Singapura 4X's own), and every emblem is the map's own
// (docs/DESIGN.md anti-goals).

// ---------------------------------------------------------------- helpers
const f = (n) => +n.toFixed(2);

/** Full circle as a path string. */
function circle(cx, cy, r) {
  return `M${f(cx - r)} ${f(cy)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
}

/** Ellipse rotated by deg around its centre. */
function ellipse(cx, cy, rx, ry, deg = 0) {
  const a = (deg * Math.PI) / 180;
  const dx = Math.cos(a) * rx, dy = Math.sin(a) * rx;
  const x1 = cx - dx, y1 = cy - dy, x2 = cx + dx, y2 = cy + dy;
  return `M${f(x1)} ${f(y1)}A${f(rx)} ${f(ry)} ${f(deg)} 1 0 ${f(x2)} ${f(y2)}A${f(rx)} ${f(ry)} ${f(deg)} 1 0 ${f(x1)} ${f(y1)}Z`;
}

/** Polygon from [x,y] pairs. */
function poly(pts) {
  return 'M' + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L') + 'Z';
}

/** Rotate a list of points around (cx,cy). */
function rot(pts, cx, cy, deg) {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return pts.map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
}

/** Rounded rectangle. */
function rrect(x, y, w, h, r) {
  return `M${f(x + r)} ${f(y)}H${f(x + w - r)}a${r} ${r} 0 0 1 ${r} ${r}V${f(y + h - r)}a${r} ${r} 0 0 1 ${-r} ${r}H${f(x + r)}a${r} ${r} 0 0 1 ${-r} ${-r}V${f(y + r)}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
}

function gear(cx, cy, teeth, rOut, rIn, hole) {
  const pts = [];
  const step = (Math.PI * 2) / teeth;
  for (let i = 0; i < teeth; i++) {
    const a = i * step - Math.PI / 2;
    const t = step * 0.22; // half tooth width (angle)
    const v = step * 0.30; // half valley shoulder
    pts.push([cx + Math.cos(a - v) * rIn, cy + Math.sin(a - v) * rIn]);
    pts.push([cx + Math.cos(a - t) * rOut, cy + Math.sin(a - t) * rOut]);
    pts.push([cx + Math.cos(a + t) * rOut, cy + Math.sin(a + t) * rOut]);
    pts.push([cx + Math.cos(a + v) * rIn, cy + Math.sin(a + v) * rIn]);
  }
  return poly(pts) + circle(cx, cy, hole);
}

/**
 * A path string scaled by s and moved by (dx, dy): absolute coordinates scale and move, relative ones only scale,
 * arc radii scale. Lets one drawing be reused at another size or place. Arc flags must be written apart ("0 1 0").
 */
function tf(d, s = 1, dx = 0, dy = 0) {
  let out = '';
  for (const [, cmd, args] of d.matchAll(/([MmLlHhVvCcSsQqTtAaZz])([^MmLlHhVvCcSsQqTtAaZz]*)/g)) {
    const n = (args.match(/-?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi) || []).map(Number);
    const abs = cmd === cmd.toUpperCase(), C = cmd.toUpperCase();
    const X = (v) => f(abs ? v * s + dx : v * s), Y = (v) => f(abs ? v * s + dy : v * s);
    const v = [];
    if (C === 'H') n.forEach((x) => v.push(X(x)));
    else if (C === 'V') n.forEach((y) => v.push(Y(y)));
    else if (C === 'A') {
      for (let i = 0; i + 6 < n.length; i += 7) v.push(f(n[i] * s), f(n[i + 1] * s), n[i + 2], n[i + 3], n[i + 4], X(n[i + 5]), Y(n[i + 6]));
    } else for (let i = 0; i + 1 < n.length; i += 2) v.push(X(n[i]), Y(n[i + 1]));
    out += cmd + v.join(' ');
  }
  return out;
}

/** A wavy line from (x0, y) to (x1, y): n half-waves of height amp, the first one up. */
function wave(x0, x1, y, amp = 1.6, n = 4) {
  const w = (x1 - x0) / n;
  return `M${f(x0)} ${f(y)}q${f(w / 2)} ${f(-amp)} ${f(w)} 0` + `t${f(w)} 0`.repeat(n - 1);
}

/** Pointy-top hexagon of circumradius r: the map's own hex. */
function hexagon(cx, cy, r) {
  return poly([0, 1, 2, 3, 4, 5].map((k) => {
    const a = ((60 * k - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }));
}

/** Speech bubble: a rounded box (x, y, w, h, corner r) whose tail leaves the bottom edge between bx0 and bx1 for (tx, ty). */
function bubble(x, y, w, h, r, bx0, bx1, tx, ty) {
  return `M${f(x + r)} ${f(y)}H${f(x + w - r)}A${r} ${r} 0 0 1 ${f(x + w)} ${f(y + r)}V${f(y + h - r)}` +
    `A${r} ${r} 0 0 1 ${f(x + w - r)} ${f(y + h)}H${f(bx1)}L${f(tx)} ${f(ty)}L${f(bx0)} ${f(y + h)}H${f(x + r)}` +
    `A${r} ${r} 0 0 1 ${f(x)} ${f(y + h - r)}V${f(y + r)}A${r} ${r} 0 0 1 ${f(x + r)} ${f(y)}Z`;
}

/** Circular arc of radius r around (cx, cy), clockwise from angle a0 to a1 (degrees, 0 = east, 90 = south). */
function arc(cx, cy, r, a0, a1) {
  const p = (a) => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1);
  return `M${f(x0)} ${f(y0)}A${r} ${r} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${f(x1)} ${f(y1)}`;
}

/** Arrowhead with its tip at (x, y), pointing along angle deg (0 = east, 90 = south). */
function arrowHead(x, y, deg, len = 3, half = 2) {
  const a = (deg * Math.PI) / 180, ux = Math.cos(a), uy = Math.sin(a);
  return poly([[x, y], [x - ux * len - uy * half, y - uy * len + ux * half], [x - ux * len + uy * half, y - uy * len - ux * half]]);
}

const S = (d, width = 2.2) => ({ d, stroke: 'currentColor', width });
const F = (d) => ({ d });
/** Secondary-tone fill / stroke (drawn behind the main glyph, lighter). */
const T = (d) => ({ d, tone: true });
const TS = (d, width = 2.2) => ({ d, stroke: 'currentColor', width, tone: true });
/** Engraved detail line, drawn over the glyph. */
const D = (d, width = 1.1) => ({ d, detail: true, width });

// Shared shapes ---------------------------------------------------------
const BOLT = (ox = 0, oy = 0, k = 1) =>
  poly([[13.2, 7.5], [8.6, 14], [11.6, 14], [10.6, 19], [15.4, 12.2], [12.4, 12.2], [13.2, 7.5]]
    .map(([x, y]) => [ox + 12 + (x - 12) * k, oy + 13 + (y - 13) * k]));

const DROP = 'M12 2.2C12 2.2 4.8 10.4 4.8 15.2a7.2 7.2 0 0 0 14.4 0C19.2 10.4 12 2.2 12 2.2Z';
const FLAME = 'M12.6 1.8c.4 3.6 5.9 6.2 5.9 12.4a6.5 6.5 0 0 1-13 0c0-3.2 1.8-5.4 3.1-6.6-.1 2.2.8 3.6 2 4-.6-3.6.3-7.1 2-9.8Z';

const PERSON_A = [
  F(circle(8.6, 7.2, 3.3)),
  F('M2.4 20.5v-1.2a6.2 6.2 0 0 1 12.4 0v1.2Z'),
];
const PERSON_B = [
  F(circle(17.2, 8.4, 2.7)),
  F('M16.1 20.5v-1.6c0-1.9-.6-3.7-1.7-5a5.2 5.2 0 0 1 7.2 4.8v1.8Z'),
];

const HOUSE = 'M12 2.6L22.4 11.6H19.4V21.4H14.4V15.4H9.6V21.4H4.6V11.6H1.6Z';

/** Open polyline through [x, y] points. */
const line = (pts) => 'M' + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L');

const CLOUD = 'M6.4 14.4a4.4 4.4 0 0 1-.6-8.8A6 6 0 0 1 17.2 4.6a4.7 4.7 0 0 1 .8 9.8Z';

/** A teardrop whose round end has radius r around (cx, cy) (DROP, rescaled). */
const dropAt = (cx, cy, r) => tf(DROP, r / 7.2, cx - (12 * r) / 7.2, cy - (15.2 * r) / 7.2);

/** Head and shoulders: a head of radius hr at (cx, hy), shoulders of half-width sw resting on y = base. */
const bust = (cx, hy, hr, sw, base) => [
  F(circle(cx, hy, hr)),
  F(`M${f(cx - sw)} ${f(base)}v-1.2a${f(sw)} ${f(sw)} 0 0 1 ${f(2 * sw)} 0v1.2Z`),
];

/** An airliner seen from above, nose up, about 21 units long; plane(cx, cy, k, deg) scales and turns it. */
const PLANE = [[0, -10.4], [1.3, -8.8], [1.3, -3], [9.6, 1.8], [9.6, 3.8], [1.3, 1.4], [1.2, 6.6], [4, 8.6], [4, 10.2],
  [0, 9.2], [-4, 10.2], [-4, 8.6], [-1.2, 6.6], [-1.3, 1.4], [-9.6, 3.8], [-9.6, 1.8], [-1.3, -3], [-1.3, -8.8]];
const plane = (cx, cy, k = 1, deg = 45) => poly(rot(PLANE.map(([x, y]) => [x * k, y * k]), cx, cy, deg));

/** A car in profile, windows cut out; CAR_WHEELS go with it. */
const CAR = 'M1.8 17.4v-4.6c0-.9.6-1.6 1.5-1.8l2.8-.6 2.6-4.2h7l3.2 4.2 2.2.4c.8.2 1.2.9 1.2 1.7v4.9h-2.3a2.9 2.9 0 0 0-5.8 0H9.8a2.9 2.9 0 0 0-5.8 0Z' +
  'M9.2 7.8h2.3v2.8H7.6Z' + 'M13 7.8h1.9l2 2.8H13Z';
const CAR_WHEELS = [F(circle(6.9, 17.6, 2.2)), F(circle(17.1, 17.6, 2.2)), D(circle(6.9, 17.6, 0.8) + circle(17.1, 17.6, 0.8), 0.9)];

/** A metro train, front view, windscreen and lamps cut out; TRAIN_LEGS stand it on its rails. */
const TRAIN = 'M5 16.4V7.4C5 4.2 8 2.2 12 2.2s7 2 7 5.2v9a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2Z' +
  'M7.2 7.2C7.2 5.6 9.2 4.4 12 4.4s4.8 1.2 4.8 2.8V10.6H7.2Z' + circle(8.6, 14.4, 1.2) + circle(15.4, 14.4, 1.2);
const TRAIN_LEGS = 'M8.2 18.4L5.8 21.6M15.8 18.4L18.2 21.6';

/** A bus, front view: destination board, windscreen and lamps cut out; BUS_WHEELS go with it. */
const BUS = rrect(4.4, 1.8, 15.2, 17.6, 2.6) + rrect(6.6, 3.4, 10.8, 2, 0.6) + rrect(6.1, 6.6, 11.8, 6.6, 1) +
  circle(7.8, 16.2, 1.1) + circle(16.2, 16.2, 1.1);
const BUS_WHEELS = rrect(5.6, 19.2, 3.2, 2.8, 0.8) + rrect(15.2, 19.2, 3.2, 2.8, 0.8);

/** A shophouse front: tiled roof, three tall upper windows, an arched five-foot way. */
const SHOPHOUSE = 'M1.2 7.8L3.4 3.8H9.4L11.6 7.8H10.8V21.8H9.2V18.6A2.8 2.8 0 0 0 3.6 18.6V21.8H2V7.8Z' +
  'M3.4 9.8h1.6v4H3.4Z' + 'M5.6 9.8h1.6v4H5.6Z' + 'M7.8 9.8h1.6v4H7.8Z';

/** The language glyphs: a speech bubble (tone fill, outlined) with a letter in it (letter room about x 5.6..18.4, y 5..15). */
const LANG_BUBBLE = bubble(1.8, 2.2, 20.4, 15.4, 3.2, 5.4, 9.4, 4.4, 21.8);
const lang = (...letter) => [T(LANG_BUBBLE), S(LANG_BUBBLE, 1.7), ...letter];

/** A curved arrow: the clockwise arc from a0 to a1 (degrees) with its head at a1. Returns [arc, head]. */
function turnArrow(cx, cy, r, a0, a1, len = 3.2, half = 2.2) {
  const t = (a1 * Math.PI) / 180, ux = Math.cos(t), uy = Math.sin(t);
  return [arc(cx, cy, r, a0, a1), arrowHead(cx + r * ux - uy * len, cy + r * uy + ux * len, a1 + 90, len, half)];
}

/** A laurel wreath: leaves along both sides of a circle, open at the top. */
const WREATH = [-1, 1].flatMap((side) => [36, 63, 90, 117, 144].map((th) => {
  const t = (th * Math.PI) / 180;
  const deg = (Math.atan2(-Math.sin(t), side * Math.cos(t)) * 180) / Math.PI;
  return ellipse(12 + side * 9 * Math.sin(t), 12.6 + 9 * Math.cos(t), 2.1, 1.05, deg + side * 18);
})).join('');

/** A leafy crown: n bumps around a circle of radius r (a broadleaf tree, as Singapore's forest is). */
function crown(cx, cy, r, n = 7, lift = 0.5) {
  const p = (k) => {
    const a = (((k / n) * 360 - 90) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  let d = `M${f(p(0)[0])} ${f(p(0)[1])}`;
  for (let k = 1; k <= n; k++) {
    const [x0, y0] = p(k - 1), [x1, y1] = p(k);
    const rb = (Math.hypot(x1 - x0, y1 - y0) / 2) * (1 + lift);
    d += `A${f(rb)} ${f(rb)} 0 0 1 ${f(x1)} ${f(y1)}`;
  }
  return d + 'Z';
}

// ---------------------------------------------------------------- icons
const RAW = {
  // ---- yields
  'y-food': {
    bg: '#4f7a22',
    paths: [
      T('M12 21.6C8.7 21.1 6.6 18.8 6 15.9c2.8.6 5 2.5 6 5.7Z'),
      T('M12 21.6c3.3-.5 5.4-2.8 6-5.7-2.8.6-5 2.5-6 5.7Z'),
      S('M12 22V7.5', 1.6),
      F(ellipse(12, 4.6, 1.6, 2.8)),
      F(ellipse(9.9, 8.8, 2.9, 1.5, 55)),
      F(ellipse(14.1, 8.8, 2.9, 1.5, 125)),
      F(ellipse(9.9, 12.8, 2.9, 1.5, 55)),
      F(ellipse(14.1, 12.8, 2.9, 1.5, 125)),
      F(ellipse(9.9, 16.8, 2.9, 1.5, 55)),
      F(ellipse(14.1, 16.8, 2.9, 1.5, 125)),
    ],
  },
  'y-production': {
    bg: '#7a4a24',
    paths: [F(gear(12, 12, 8, 10.4, 7.6, 3.2)), D(circle(12, 12, 5.5), 1.2)],
  },
  'y-gold': {
    bg: '#9a7414',
    paths: [
      F(ellipse(12, 5, 8, 2.6) + ellipse(12, 5, 4.2, 1.1)),
      F('M4 6.8A8 2.6 0 0 0 20 6.8V9.6A8 2.6 0 0 1 4 9.6Z'),
      F('M4 11.4A8 2.6 0 0 0 20 11.4V14.2A8 2.6 0 0 1 4 14.2Z'),
      F('M4 16A8 2.6 0 0 0 20 16V18.8A8 2.6 0 0 1 4 18.8Z'),
      D(ellipse(12, 5, 6.2, 1.85), 0.9),
      D('M7 8.9v1.4M12 9.5v1.4M17 8.9v1.4M7 13.5v1.4M12 14.1v1.4M17 13.5v1.4', 0.9),
    ],
  },
  'y-science': {
    bg: '#245d92',
    paths: [
      F('M8.6 1.8h6.8v2.2h-1.2v5.2l6.1 10.3a2 2 0 0 1-1.7 3H5.4a2 2 0 0 1-1.7-3L9.8 9.2V4H8.6Z' +
        'M11.9 4h.2v5.8l2.9 4.9H9l2.9-4.9Z'),
      T(circle(11.2, 13, 0.85) + circle(12.5, 11.5, 0.55)),
      D('M6.4 18.6h11.2', 1),
    ],
  },
  'y-culture': {
    bg: '#6a3488',
    paths: [
      F('M3.6 3.6C9 1.8 15 1.8 20.4 3.6c.5 9.4-2.6 16.6-8.4 18.6C6.2 20.2 3.1 13 3.6 3.6Z' +
        ellipse(8.4, 9.2, 2.2, 1.3, 15) + ellipse(15.6, 9.2, 2.2, 1.3, -15) +
        'M7.4 13.8Q12 19.6 16.6 13.8Q12 16.2 7.4 13.8Z'),
      D('M6.2 6.6q2-1.1 4-.1M17.8 6.6q-2-1.1-4-.1', 1.1),
    ],
  },

  // ---- UI
  pop: { bg: '#2f4a6b', paths: [...PERSON_B.map((p) => T(p.d)), ...PERSON_A] },
  unemployment: {
    bg: '#6b3a2f',
    paths: [
      TS('M8.8 7.4V5.6a1.4 1.4 0 0 1 1.4-1.4h3.6a1.4 1.4 0 0 1 1.4 1.4v1.8', 2.2),
      D('M3.4 11.8h6M14.6 11.8h6', 1),
      F(rrect(2.4, 7.4, 19.2, 13.6, 2) + poly([[10.8, 9.6], [13.2, 9.6], [13.2, 13.6], [16, 13.6], [12, 18.6], [8, 13.6], [10.8, 13.6]])),
    ],
  },
  pedia: {
    bg: '#5a3d22',
    paths: [
      F('M1.8 5.2c3.2-1.6 6.6-1.6 9.4.6V21c-2.8-1.8-6.2-1.9-9.4-.6Z'),
      F('M22.2 5.2c-3.2-1.6-6.6-1.6-9.4.6V21c2.8-1.8 6.2-1.9 9.4-.6Z'),
      D('M3.8 8.4c1.8-.6 3.6-.5 5.4.4M3.8 11.6c1.8-.6 3.6-.5 5.4.4M3.8 14.8c1.8-.6 3.6-.5 5.4.4' +
        'M20.2 8.4c-1.8-.6-3.6-.5-5.4.4M20.2 11.6c-1.8-.6-3.6-.5-5.4.4M20.2 14.8c-1.8-.6-3.6-.5-5.4.4', 1),
    ],
  },
  search: { paths: [T(circle(10, 10, 5)), S(circle(10, 10, 6.2), 2.6), S('M14.8 14.8L20.8 20.8', 3.4)] },
  share: {
    paths: [
      TS('M17.6 5.4L6.4 12L17.6 18.6', 2.2),
      F(circle(18, 5, 3)), F(circle(6, 12, 3)), F(circle(18, 19, 3)),
    ],
  },
  help: {
    paths: [
      S('M8.4 8.6a3.7 3.7 0 1 1 5.4 3.3c-1.1.6-1.8 1.4-1.8 2.6v1', 2.8),
      F(circle(12, 19.6, 1.8)),
    ],
  },
  close: { paths: [S('M5.5 5.5L18.5 18.5M18.5 5.5L5.5 18.5', 3.2)] },
  resources: {
    bg: '#2c5f6b',
    paths: [
      T('M8.2 10.6h7.6L12 17.2Z'),
      F('M7 3h10l5 6-10 12.4L2 9Z' + 'M3.7 8.3h16.6v1.2H3.7Z' + 'M8.2 10.6h7.6L12 17.2Z'),
      D('M9.4 3.4L8 8.2M14.6 3.4L16 8.2M12 3.4V8.2', 0.9),
    ],
  },
  terrain: {
    bg: '#4e6a2e',
    paths: [
      F('M2 6l6-2.2 8 2.2 6-2.2v14.4l-6 2.2-8-2.2-6 2.2Z' +
        'M7.4 4.2h1.2V18h-1.2Z' + 'M15.4 6.2h1.2V20h-1.2Z'),
      D('M3.6 15.4l2.6-2.4 2.6 1.6 3.4-4.2 2.6 1.4 3.6-3.6', 1.1),
    ],
  },
  layers: {
    paths: [
      F('M12 2.6L22 7.8 12 13 2 7.8Z'),
      S('M2.6 12.2L12 17.1L21.4 12.2', 2.2),
      TS('M2.6 16.4L12 21.3L21.4 16.4', 2.2),
    ],
  },

  // the emblem: an original red hex with a gold rim and a cream dot, the "little red dot", in its own colours; the
  // same drawing as the favicon and the top bar
  brand: {
    bg: '#120d06',
    paths: [
      { d: hexagon(12, 12, 11.6), fill: '#120d06' },
      { d: hexagon(12, 12, 10.3), fill: '#c9a45c' },
      { d: hexagon(12, 12, 9), fill: '#d8483f' },
      { d: circle(12, 12, 2.6), fill: '#f8f0d8' },
    ],
  },
  // the emblem in one colour (currentColor), for monochrome places
  'brand-mono': {
    bg: '#8a2a24',
    paths: [T(hexagon(12, 12, 8.4)), F(hexagon(12, 12, 11.4) + hexagon(12, 12, 8.4)), F(circle(12, 12, 2.9))],
  },

  // ---- lens groups
  'g-people': {
    bg: '#2f4a6b',
    paths: [
      T(circle(5.4, 9.6, 2.3)), T('M1.2 20.5v-1.4a4.2 4.2 0 0 1 6.4-3.6 7 7 0 0 0-1.4 5Z'),
      T(circle(18.6, 9.6, 2.3)), T('M22.8 20.5v-1.4a4.2 4.2 0 0 0-6.4-3.6 7 7 0 0 1 1.4 5Z'),
      F(circle(12, 7.2, 3.3)), F('M5.8 20.5v-1.2a6.2 6.2 0 0 1 12.4 0v1.2Z'),
    ],
  },
  'g-prosperity': {
    bg: '#7a5a14',
    paths: [
      T('M3 15h3.6v6H3Z' + 'M8.8 12h3.6v9H8.8Z' + 'M14.6 9h3.6v12h-3.6Z'),
      S('M3 10.6L9 5.6L12.6 8L19.6 2.8', 2.2),
      F(poly([[21.6, 1.4], [21.2, 6.6], [16.6, 3.2]])),
    ],
  },
  'g-knowledge': {
    bg: '#245d92',
    paths: [
      F('M12 1.8a7 7 0 0 0-4.2 12.6v2.4h8.4v-2.4A7 7 0 0 0 12 1.8Z' + 'M11.1 15.6V11h-1.6V9.6h5V11h-1.6v4.6Z'),
      T(rrect(8.2, 18, 7.6, 1.8, 0.6)), T(rrect(9.4, 20.6, 5.2, 1.8, 0.6)),
      D('M9.6 4.6a4.4 4.4 0 0 0-1.6 2.6', 1),
    ],
  },
  'g-life': {
    bg: '#2e6b5a',
    paths: [
      T(circle(12, 12, 7.9)),
      F(circle(12, 12, 10) + circle(12, 12, 7.8)),
      S('M12 6.6V12L15.8 14.4', 2.2),
      F(circle(12, 12, 1.4)),
    ],
  },
  'g-land': {
    bg: '#4e6a2e',
    paths: [
      T(circle(17.6, 4.8, 2.4)),
      F('M1.4 20.6L8.8 7.6L13.2 14.4L16.2 10.2L22.6 20.6Z'),
      D('M6.4 11.8l1.6 1.2 1.4-1.3 1.6 1.4M14.6 12.6l1.6 1.2 1.4-.9', 1),
    ],
  },

  // ---- lenses
  'l-income': {
    bg: '#2f6b3a',
    paths: [
      S('M16.4 7.4c-.8-1.5-2.4-2.2-4.4-2.2-2.5 0-4.3 1.3-4.3 3.2s1.8 2.7 4.3 3.3 4.3 1.5 4.3 3.5-1.9 3.2-4.3 3.2c-2.1 0-3.7-.8-4.6-2.4', 2.4),
      S('M12 2.4v19.2', 2.4),
    ],
  },
  'l-home': {
    bg: '#6b4a2f',
    paths: [T('M15.8 3.4h2.8v6.2l-2.8-2.4Z'), F(HOUSE + 'M10.9 8.4h2.2v2.2h-2.2Z'), D('M6.2 13.2h3.4M14.4 13.2h3.4', 1)],
  },
  'l-poverty': {
    // an empty drawstring purse with a falling arrow cut through it
    bg: '#6b2f3a',
    paths: [
      T('M8.2 4.4L6.4 1.6 9.6 2.8 12 1.4 14.4 2.8 17.6 1.6 15.8 4.4Z'),
      F(rrect(7.8, 4.2, 8.4, 2.6, 1.1)),
      F('M8.6 7.4C5.2 10 3.4 13.4 3.4 16.4c0 3.6 3.4 5.6 8.6 5.6s8.6-2 8.6-5.6c0-3-1.8-6.4-5.2-9Z' +
        poly([[10.5, 9.8], [13.5, 9.8], [13.5, 14.2], [16, 14.2], [12, 19], [8, 14.2], [10.5, 14.2]])),
      D('M9.4 5.5h5.2', 0.9),
    ],
  },
  'l-age': {
    bg: '#5a4a2a',
    paths: [
      F('M5.4 1.8h13.2v2.4h-1.4V7c0 2.2-2 3.8-3.6 5 1.6 1.2 3.6 2.8 3.6 5v2.8h1.4v2.4H5.4v-2.4h1.4V17c0-2.2 2-3.8 3.6-5C8.8 10.8 6.8 9.2 6.8 7V4.2H5.4Z' +
        'M9 4.2h6V7c0 1.1-1.5 2.5-3 3.6C10.5 9.5 9 8.1 9 7Z'),
      T('M9.9 7h4.2c-.5.9-1.2 1.6-2.1 2.4-.9-.8-1.6-1.5-2.1-2.4Z'),
    ],
  },
  'l-foreign-born': {
    bg: '#245d7a',
    paths: [
      T(circle(12, 12, 8.4)),
      S(circle(12, 12, 9.4), 2.2),
      S(ellipse(12, 12, 4.2, 9.4), 1.6),
      S('M2.8 12h18.4M4.4 7h15.2M4.4 17h15.2', 1.6),
    ],
  },
  'l-degrees': {
    bg: '#2a3f7a',
    paths: [
      F('M12 3.4L23.2 8.6 12 13.8 0.8 8.6Z'),
      F('M5.6 11.4v4.8c0 1.6 3 3.4 6.4 3.4s6.4-1.8 6.4-3.4v-4.8L12 14.4Z'),
      TS('M21 9.6v6.6', 1.6),
      T(circle(21, 17.2, 1.4)),
      D('M5.6 12.6c2.4 1.4 4.4 2 6.4 2s4-.6 6.4-2', 1),
    ],
  },
  'l-broadband': {
    bg: '#2a5a7a',
    paths: [
      TS('M2.2 9.2a14 14 0 0 1 19.6 0', 2.4),
      S('M5.6 12.8a9.2 9.2 0 0 1 12.8 0', 2.4),
      S('M9 16.3a4.4 4.4 0 0 1 6 0', 2.4),
      F(circle(12, 19.8, 1.9)),
    ],
  },
  'l-commute': {
    // a stopwatch three-quarters run: journeys to work of more than 45 minutes
    bg: '#5a3a6b',
    paths: [
      T('M12 13.6V7.2A6.4 6.4 0 1 1 5.6 13.6Z'),
      F(circle(12, 13.6, 8.6) + circle(12, 13.6, 6.8)),
      F(rrect(9.8, 1.2, 4.4, 2.2, 0.6)), F('M11.1 3.2h1.8v1.9h-1.8Z'),
      F(poly(rot([[-1, -1.3], [1, -1.3], [1, 1.3], [-1, 1.3]], 18.8, 6.6, 45))),
      S('M12 13.6H7.2', 1.8), F(circle(12, 13.6, 1.4)),
    ],
  },
  'l-homeownership': {
    bg: '#7a5a14',
    paths: [
      T(circle(6.6, 12, 2)),
      F(circle(6.6, 12, 5) + circle(6.6, 12, 2)),
      F('M11.2 10.7H22.6V16.6H20.2V13.3H18.8V15.4H16.4V13.3H11.2Z'),
    ],
  },
  'l-forest': {
    // broadleaf trees: tree cover
    bg: '#2e5a2a',
    paths: [
      T(crown(15.8, 8.2, 5, 7)), T('M15 12.6h1.6v9.2H15Z'),
      F(crown(8.6, 11.2, 5.8, 8)), F('M7.8 16.6h1.6v5.2H7.8Z'),
      D('M5.4 10.2c.8-1.8 2.2-2.8 4-3', 1),
    ],
  },
  'l-developed': {
    bg: '#3f4a5a',
    paths: [
      F('M1.6 21.6V11.4H6V6.2h5.2V3.4h3.4v5.2h2.6V2h5.2v19.6Z' +
        'M3.4 13.4h1.4v1.6H3.4Z' + 'M3.4 16.8h1.4v1.6H3.4Z' +
        'M7.8 8.4h1.4V10H7.8Z' + 'M7.8 11.8h1.4v1.6H7.8Z' + 'M7.8 15.2h1.4v1.6H7.8Z' +
        'M12.2 10.6h1.4v1.6h-1.4Z' + 'M12.2 14h1.4v1.6h-1.4Z' +
        'M18.8 4.4h1.4V6h-1.4Z' + 'M18.8 7.8h1.4v1.6h-1.4Z' + 'M18.8 11.2h1.4v1.6h-1.4Z' + 'M18.8 14.6h1.4v1.6h-1.4Z'),
    ],
  },

  // ---- Singapore's lenses (lenses.json `icon`)
  'l-elderly': {
    // a senior walking with a stick
    bg: '#5a4a3a',
    paths: [
      F(circle(10.8, 4.2, 2.5)),
      S('M10.8 8.2Q8.6 10.6 8.8 14.4', 4.2),
      S('M8.8 14.4L7.2 21.6', 2.6),
      S('M9.4 14.6L12 18L11.6 21.6', 2.6),
      S('M10.4 9.6L14 12.6', 2.2),
      S('M13.4 12.4c.2-1.4 1.6-1.8 2.2-.8L16.6 21.8', 1.7),
    ],
  },
  'l-growth': {
    // residents, and arrows up and down: the change may go either way
    bg: '#2f6b4a',
    paths: [
      ...bust(7.6, 7.6, 3.1, 6, 20.6),
      F(poly([[18.6, 1.8], [22.8, 7], [20.2, 7], [20.2, 11.4], [17, 11.4], [17, 7], [14.4, 7]])),
      T(poly([[17, 12.6], [20.2, 12.6], [20.2, 17], [22.8, 17], [18.6, 22.2], [14.4, 17], [17, 17]])),
    ],
  },
  'l-language': {
    // two speech bubbles, the front one with a letter cut out
    bg: '#2f5a7a',
    paths: [
      T(bubble(8.6, 1.8, 13.8, 9.4, 2.4, 16.4, 19.4, 20.6, 14.2)),
      F(bubble(1.6, 7.6, 14.4, 10.2, 2.6, 4.4, 7.6, 3.4, 21.8) +
        poly([[8.8, 9.4], [11.8, 16.2], [10, 16.2], [9.4, 14.7], [8.2, 14.7], [7.6, 16.2], [5.8, 16.2]]) +
        poly([[8.8, 11.8], [9.3, 13.3], [8.3, 13.3]])),
      D('M11.4 4.4h8.4M11.4 6.6h5.8', 1),
    ],
  },
  'l-households': {
    // a family under one roof
    bg: '#6b4a3a',
    paths: [
      T(circle(7, 11.4, 2.3)), T('M2.6 21.8v-1.2a4.4 4.4 0 0 1 8.8 0v1.2Z'),
      T(circle(17, 11.4, 2.3)), T('M12.6 21.8v-1.2a4.4 4.4 0 0 1 8.8 0v1.2Z'),
      S('M2 11.2L12 2.8L22 11.2', 2.6),
      F(circle(12, 14.4, 2)), F('M8.6 21.8v-.6a3.4 3.4 0 0 1 6.8 0v.6Z'),
    ],
  },
  'l-private-price': {
    // a condominium tower and a price tag
    bg: '#2a4a6e',
    paths: [
      F('M3 21.8V6L7.2 2.2L11.4 6V21.8Z'),
      F((() => {
        const cx = 17.6, cy = 12.6, a = 15;
        const [[hx, hy]] = rot([[0, -2.8]], cx, cy, a);
        return poly(rot([[0, -6.6], [3.6, -3], [3.6, 6], [-3.6, 6], [-3.6, -3]], cx, cy, a)) + circle(hx, hy, 1.2);
      })()),
      D('M4.6 9h5.2M4.6 12h5.2M4.6 15h5.2M4.6 18h5.2', 1),
    ],
  },
  'l-private-resale': {
    // a condominium tower with a secondary-market exchange cycle
    bg: '#4a2a66',
    paths: [
      T('M2.4 21.8V5.6L6.4 2.2L10.4 5.6V21.8Z'),
      D('M4 8.6h4.8M4 11.8h4.8M4 15h4.8M4 18.2h4.8', 1),
      S(arc(16.8, 13.4, 4.8, -145, 15), 2),
      F(arrowHead(21.4, 15, 95, 2.8, 1.9)),
      S(arc(16.8, 13.4, 4.8, 35, 195), 2),
      F(arrowHead(12.2, 11.8, -85, 2.8, 1.9)),
    ],
  },
  'l-private-rent': {
    // a condominium tower paired with a lease key
    bg: '#1e536b',
    paths: [
      T('M2.4 21.8V5.6L6.4 2.2L10.4 5.6V21.8Z'),
      D('M4 8.6h4.8M4 11.8h4.8M4 15h4.8', 1),
      F(circle(15.6, 8.8, 3.8) + circle(15.6, 8.8, 1.5)),
      F('M14.4 12.2h2.4V21.8h-2.4v-1.6h-2v-1.8h2v-1.4h-2.2v-1.8h2.2Z'),
    ],
  },
  'l-freehold': {
    // a rolled title deed with a wax seal
    bg: '#6b5220',
    paths: [
      T(rrect(4.2, 2.4, 14.4, 19.2, 2)),
      F(rrect(5.2, 3.4, 12.4, 17.2, 1.4) + circle(16.2, 16.8, 3.4)),
      F(circle(16.2, 16.8, 2.6)),
      F('M15 19l-1.2 3.4 2.4-1.2 2.4 1.2L17.4 19Z'),
      D('M7.4 7.2h8M7.4 10.2h8M7.4 13.2h5.2', 1.1),
    ],
  },
  'l-mp25-change': {
    // a zoning hex shifting forward to Master Plan 2025
    bg: '#3b4e6b',
    paths: [
      TS(hexagon(8.4, 12, 6.2), 1.8),
      F(hexagon(15.8, 12, 6.4) + hexagon(15.8, 12, 3.2)),
      F(poly([[8.6, 10.6], [13.2, 10.6], [13.2, 8.6], [16.8, 12], [13.2, 15.4], [13.2, 13.4], [8.6, 13.4]])),
    ],
  },
  'l-dwelling': {
    // a block of flats and a house: the kinds of home
    bg: '#5a4a3a',
    paths: [
      F('M2 21.8V3.4h10.2v18.4H8.4V18.4H5.8v3.4Z' +
        'M3.8 5.6h2.4v1.8H3.8Z' + 'M8 5.6h2.4v1.8H8Z' + 'M3.8 9.2h2.4V11H3.8Z' + 'M8 9.2h2.4V11H8Z' +
        'M3.8 12.8h2.4v1.8H3.8Z' + 'M8 12.8h2.4v1.8H8Z'),
      F('M13.4 13.2L17.9 9.2L22.4 13.2V21.8H19V18.2H16.8V21.8H13.4Z'),
    ],
  },
  'l-schools': {
    // a primary school: a gabled hall with a clock between two wings
    bg: '#2f5a7a',
    paths: [
      T('M11.2 3.9V1.6h1.6v2.3Z'),
      F('M1.8 21.8V11.8H7.6V8.2L12 3.8L16.4 8.2V11.8H22.2V21.8H13.6V18a1.6 1.6 0 0 0-3.2 0V21.8Z' +
        circle(12, 8.8, 1.6) + 'M3.6 14h2.6v2.6H3.6Z' + 'M17.8 14h2.6v2.6h-2.6Z'),
    ],
  },
  'l-hawker': {
    // a bowl of noodles with chopsticks
    bg: '#8a5a2a',
    paths: [
      TS('M7 8.8c-1-1 .6-2-.2-3.2s.6-2-.2-3M10.6 8.8c-1-1 .6-2-.2-3.2s.6-2-.2-3', 1.6),
      F('M2.2 10.8H21.8C21.6 16.2 17.6 19.6 12 19.6S2.4 16.2 2.2 10.8Z'),
      F('M8.4 19.2h7.2l.6 2.6H7.8Z'),
      S('M13.6 9.6L20.8 2M15.8 9.8L22.4 4.2', 1.6),
      D('M3.4 12.6h17.2', 1),
    ],
  },
  'l-hdb-lease': {
    // an HDB slab block alongside an hourglass: remaining 99-year lease
    bg: '#6b4a2a',
    paths: [
      T('M2 21.8V4h8.6v17.8H7.2v-3.2H5.4v3.2Z' + 'M3.6 6.2h2v1.8h-2Z' + 'M7 6.2h2v1.8H7Z' + 'M3.6 9.8h2v1.8h-2Z' + 'M7 9.8h2v1.8H7Z'),
      F('M12.2 3.4h9.6v2h-1V7.6c0 1.8-1.5 3.1-2.8 4.2 1.3 1.1 2.8 2.4 2.8 4.2v2.4h1v2h-9.6v-2h1V16c0-1.8 1.5-3.1 2.8-4.2-1.3-1.1-2.8-2.4-2.8-4.2V5.4h-1Z' +
        'M14.8 5.4h4.4v2.1c0 .9-1.1 2-2.2 2.9-1.1-.9-2.2-2-2.2-2.9Z'),
    ],
  },
  'l-schools-1km': {
    // a school gable encircled by a 1 km priority ring
    bg: '#2f5a7a',
    paths: [
      TS(circle(12, 12, 10), 1.6),
      F('M5.6 18.2V12H8.8V9.4L12 6.4L15.2 9.4V12H18.4V18.2H13.2V15.4a1.2 1.2 0 0 0-2.4 0V18.2Z' + circle(12, 10, 1.1)),
    ],
  },
  'l-supermarket': {
    // a grocery shopping bag with handles
    bg: '#7a5426',
    paths: [
      TS('M8.4 8.6V6.4a3.6 3.6 0 0 1 7.2 0v2.2', 2.1),
      F(poly([[4.2, 8.2], [19.8, 8.2], [21.2, 21.8], [2.8, 21.8]]) + circle(8.4, 11.2, 1) + circle(15.6, 11.2, 1)),
      D('M6.4 15.6h11.2M6.8 18.4h7.4', 1),
    ],
  },
  'l-healthcare': {
    // a public polyclinic medical cross
    bg: '#2f6a55',
    paths: [
      F('M9 2.4h6v6.6h6.6v6H15v6.6H9V15H2.4V9H9Z'),
      D('M10.6 4h2.8v6.6H20v2.8h-6.6V20h-2.8v-6.6H4v-2.8h6.6Z', 1),
    ],
  },
  'l-mrt': {
    // a metro train, front view, on its rails
    bg: '#2f5a6b',
    paths: [TS('M3.2 21.8h17.6', 1.4), F(TRAIN), S(TRAIN_LEGS, 1.8)],
  },
  'l-car': {
    // a car in profile: going to work by car
    bg: '#6b3a3a',
    paths: [F(CAR), ...CAR_WHEELS, D('M11.8 12.6h1.6', 1)],
  },
  'l-landuse': {
    // a zoning plan: parcels of different uses
    bg: '#4e5a34',
    paths: [
      F(rrect(2, 2, 9, 9.8, 0.8)),
      T(rrect(12.6, 2, 9.4, 5.6, 0.8)),
      F(rrect(12.6, 9.2, 9.4, 12.8, 0.8)),
      T(rrect(2, 13.4, 9, 8.6, 0.8)),
      D('M2.8 7.4l4.6-4.6M2.8 11.2l8-8M6.8 11.2l3.8-3.8', 1),
      D(circle(17.3, 15.6, 2.6), 1),
    ],
  },
  'l-cover': {
    // a leaf and a tuft of grass: what covers the ground
    bg: '#3f6a34',
    paths: [
      TS('M12.8 21.8c.2-2.4 1-3.8 2.2-4.8M16 21.8c.2-2.8 1.2-4.6 2.8-5.6M19.4 21.8c.2-1.8.8-2.8 2-3.6', 1.6),
      F('M20.8 2.8C12.2 2.4 5.6 7.4 5.8 16.4C14.6 16.8 20.8 11.4 20.8 2.8Z'),
      S('M7.2 15L2.6 21.4', 1.8),
      D('M7.6 14.6C11 11 14.6 7.6 18.8 4.8M10.6 11.6l-.4-3M13.6 9l-.2-2.8M11.8 10.6l3 .4M14.8 8l2.6.2', 0.9),
    ],
  },
  'l-elevation': {
    // a peak and a rule measuring its height
    bg: '#5a4a2a',
    paths: [
      T('M1 20.6h22v1.6H1Z'),
      TS('M6.4 6.2h1.8M9.6 6.2h1.6', 1.2),
      F('M6.4 21.8L13.8 6.2L17.4 12.6L19.4 10.2L23 21.8Z'),
      S('M3.4 9.2V20.6', 1.6), F(poly([[3.4, 5.2], [5.6, 9.4], [1.2, 9.4]])),
      D('M11.2 12l1.2 1 1.4-1.2 1.6 1.2', 1),
    ],
  },
  'l-no-religion': {
    // a resident and an empty circle: no religion, as the Census counts it
    bg: '#4a4a5a',
    paths: [
      T(circle(16.6, 7.6, 3.4)),
      F(circle(16.6, 7.6, 5.4) + circle(16.6, 7.6, 3.4)),
      ...bust(7.6, 10.4, 3, 5.8, 21.8),
    ],
  },
  'l-dengue': {
    // an Aedes mosquito seen from above
    bg: '#6a3a3a',
    paths: [
      T(ellipse(7.2, 12.6, 5, 1.7, -34)), T(ellipse(16.8, 12.6, 5, 1.7, 34)),
      S('M10.8 8.2L7.4 5.8L6.2 2.4M13.2 8.2L16.6 5.8L17.8 2.4' +
        'M10.6 9.8L5.8 9.2L2.4 11M13.4 9.8L18.2 9.2L21.6 11' +
        'M10.8 11.2L7.4 16.4L6.2 21.6M13.2 11.2L16.6 16.4L17.8 21.6', 1.1),
      S('M12 1.2V4.2', 1.2),
      F(circle(12, 5.4, 1.6)), F(ellipse(12, 9.4, 2.4, 2.6)), F(ellipse(12, 16.2, 1.9, 5.4)),
      D('M10.4 13.8h3.2M10.2 16.2h3.6M10.4 18.6h3.2', 0.9),
    ],
  },
  'l-flood': {
    // a house with water over its doorstep
    bg: '#245d7a',
    paths: [
      T('M12 2.4L19.8 9.2H17.6V16.2H6.4V9.2H4.2Z'),
      S(wave(1.6, 22.4, 15.4, 1.6, 4), 2.2),
      S(wave(1.6, 22.4, 20.2, 1.6, 4), 2.2),
    ],
  },
  'l-lowlying': {
    // ground lying below the waterline
    bg: '#5a3a2a',
    paths: [
      TS(wave(1.6, 22.4, 6.2, 1.4, 4), 1.8),
      F(poly([[8.6, 8.8], [15.4, 8.8], [12, 12.8]])),
      F('M1.4 21.8V17.4c2.6-1.4 5-.6 7.6-1.4s5.2-1.4 7.8-.6c2.2.6 4 .4 5.8-.4V21.8Z'),
    ],
  },
  'l-crime': {
    // geometric shield for public safety and neighbourhood policing sectors
    bg: '#3b4266',
    paths: [
      F(poly([[12, 2.2], [20, 5.4], [20, 11.8], [12, 21.8], [4, 11.8], [4, 5.4]])),
      T(poly([[12, 2.2], [20, 5.4], [20, 11.8], [12, 21.8]])),
      D('M8.8 11.8L11 14.2L15.6 9.4', 1.8),
    ],
  },

  // ---- resources (power)
  'r-nuclear': {
    bg: '#6b5f14',
    paths: [
      F('M4.4 22.2C6.9 17.2 7.6 13.6 6.8 10.6H17.2C16.4 13.6 17.1 17.2 19.6 22.2Z'),
      T(circle(9.2, 5.6, 2.2)), T(circle(13, 4.2, 2.7)), T(circle(16.6, 5.8, 1.9)),
      D('M7.4 14.2h9.2M7.2 18h9.6', 1),
    ],
  },
  'r-hydro': { bg: '#1f5f86', paths: [F(DROP + BOLT(0, 1.4, 0.95)), D('M7.6 13.4a5 5 0 0 0 1.6 4.6', 1.1)] },
  'r-pumped_storage': {
    bg: '#1f4f7a',
    paths: [F(DROP + poly([[12, 7.6], [15.6, 11.4], [13.2, 11.4], [13.2, 14.8], [15.6, 14.8], [12, 18.6], [8.4, 14.8], [10.8, 14.8], [10.8, 11.4], [8.4, 11.4]]))],
  },
  'r-wind': {
    bg: '#2f6b62',
    paths: [
      T('M11.3 10.4h1.4l1.1 11.6h-3.6Z'),
      ...[0, 120, 240].map((a) => F(poly(rot([[-1.3, -0.6], [-0.5, -8.4], [0.6, -8.6], [1.3, -0.6]], 12, 9, a)))),
      F(circle(12, 9, 1.8)),
      D(circle(12, 9, 0.7), 0.9),
    ],
  },
  'r-solar': {
    bg: '#8a6a10',
    paths: [
      T(circle(6, 5.4, 2.6)),
      TS('M6 .9v.9M10.5 5.4h-.9M1.5 5.4h.9M9.2 2.2l-.6.6M2.8 2.2l.6.6', 1.6),
      F(poly([[6.2, 10.2], [19.8, 10.2], [22.4, 18.6], [8.8, 18.6]]) +
        poly([[12.4, 10.2], [13.6, 10.2], [16.2, 18.6], [15, 18.6]]) +
        poly([[7.3, 13.8], [20.9, 13.8], [21.2, 15], [7.7, 15]])),
      F('M14.8 18.6h1.8v3.6h-1.8Z'),
    ],
  },
  'r-coal_plant': {
    bg: '#3a3a3a',
    paths: [
      F('M1.8 21.8V12.4l5 3v-3l5 3v-3l5 3V7.6h4.4v14.2Z' + 'M4.4 17.4h2v2h-2Z' + 'M9.4 17.4h2v2h-2Z' + 'M14.4 17.4h2v2h-2Z'),
      T(circle(17.4, 4.6, 1.9)), T(circle(20.6, 3, 1.5)), T(circle(14.4, 2.6, 1.4)),
    ],
  },
  'r-gas_plant': { bg: '#8a4a10', paths: [F(FLAME + BOLT(0, 2.2, 0.8))] },
  'r-geothermal': {
    bg: '#7a2a2a',
    paths: [
      F('M1.4 22c2.6-5 6-6.6 10.6-6.6S20 17 22.6 22Z'),
      TS('M8.4 13.4c-1.6-1.6 1.6-3 0-4.6s1.6-3 0-4.6', 1.6),
      S('M12.4 12.6c-1.6-1.6 1.6-3 0-4.6s1.6-3 0-4.6s1.6-1.6 0-2.4', 2.2),
      TS('M16.4 13.4c-1.6-1.6 1.6-3 0-4.6s1.6-3 0-4.6', 1.6),
      D('M4.6 19.4c2.2-1.4 4.6-2 7.4-2', 1),
    ],
  },
  'r-battery': {
    bg: '#2f6b2a',
    paths: [
      F(rrect(1.6, 6.4, 18, 11.2, 1.8) + BOLT(-1.4, -1, 0.8)),
      T(rrect(20.2, 9.6, 2.4, 4.8, 0.6)),
    ],
  },

  // ---- resources (extraction)
  'r-coal_mine': {
    bg: '#3a332c',
    paths: [
      T('M1.4 22.4l1.2-3.8 3.4-1.9 3.4.9 1.4 2.7-.3 2.1Z'),
      F(poly(rot([[-1, -1.4], [1, -1.4], [1, 13.6], [-1, 13.6]], 11, 7.4, -40))),
      F(poly(rot([[-9, 0.6], [-4.4, -2.4], [0, -3.4], [4.4, -2.4], [9, 0.6], [4.2, -0.6], [0, -1.2], [-4.2, -0.6]], 11, 7.4, -40))),
    ],
  },
  'r-gold': {
    bg: '#8a6a10',
    paths: [
      F(poly([[3.8, 14.4], [10.2, 14.4], [11.4, 21], [2.6, 21]])),
      F(poly([[13.8, 14.4], [20.2, 14.4], [21.4, 21], [12.6, 21]])),
      F(poly([[8.8, 6.6], [15.2, 6.6], [16.4, 13.2], [7.6, 13.2]])),
      T(poly([[12, 1.4], [12.6, 3.2], [14.4, 3.8], [12.6, 4.4], [12, 6.2], [11.4, 4.4], [9.6, 3.8], [11.4, 3.2]])),
      D('M4.4 16h5.2M14.4 16h5.2M9.4 8.2h5.2', 1),
    ],
  },
  'r-silver': {
    bg: '#4f5a66',
    paths: [
      F(poly([[5.6, 9.6], [18.4, 9.6], [21, 19.4], [3, 19.4]]) + poly([[8.2, 11.6], [15.8, 11.6], [16.4, 13.6], [7.6, 13.6]])),
      T(poly([[19, 1.6], [19.7, 4], [22.2, 4.7], [19.7, 5.4], [19, 7.8], [18.3, 5.4], [15.8, 4.7], [18.3, 4]])),
    ],
  },
  'r-copper': {
    bg: '#7a4420',
    paths: [
      F(ellipse(5.6, 12, 3.2, 8.4) + ellipse(5.6, 12, 1.2, 3.4)),
      F('M5.6 3.6H18.4A3.2 8.4 0 0 1 18.4 20.4H5.6A3.2 8.4 0 0 0 5.6 3.6Z' +
        'M9.2 3.9h1.2v16.2H9.2Z' + 'M12.4 3.9h1.2v16.2h-1.2Z' + 'M15.6 3.9h1.2v16.2h-1.2Z'),
    ],
  },
  'r-iron': {
    bg: '#5a3020',
    paths: [F('M3 3.4H21V7H14V17H21V20.6H3V17H10V7H3Z'), D('M4 5.2h16M4 18.8h16', 0.9)],
  },
  'r-platinum': {
    bg: '#3f5266',
    paths: [
      F(ellipse(12, 14.6, 8.2, 7) + ellipse(12, 14.6, 5.6, 4.6)),
      T(poly([[9, 4.2], [15, 4.2], [17, 6.4], [12, 10], [7, 6.4]])),
    ],
  },
  'r-molybdenum': {
    // a cubic crystal seen corner-on, its top facet in the second tone
    bg: '#3f4a56',
    paths: [
      T(poly([[12, 4.4], [17.4, 7.4], [12, 10.4], [6.6, 7.4]])),
      F(poly([[12, 1.6], [20.4, 6.4], [20.4, 17.4], [12, 22.4], [3.6, 17.4], [3.6, 6.4]]) +
        poly([[12, 4.4], [17.4, 7.4], [12, 10.4], [6.6, 7.4]])),
      D('M12 10.4V20.2M5.8 8.6l6.2 3.6 6.2-3.6', 1),
    ],
  },
  'r-lead_zinc': {
    // a plumb bob (lead, plumbum) on its line
    bg: '#3f4a56',
    paths: [
      S('M12 1.4V5.6', 1.6),
      F(rrect(8.8, 5.2, 6.4, 2.8, 1)),
      F('M6 9H18c0 4.4-2.6 8.6-6 13.4C8.6 17.6 6 13.4 6 9Z'),
      D('M8.2 11.4h7.6', 1),
    ],
  },
  'r-rare_earths': {
    bg: '#5a2a6b',
    paths: [
      T('M3.2 3.2h5.6v3.8H3.2Z' + 'M15.2 3.2h5.6v3.8h-5.6Z'),
      F('M3 3h6v9a3 3 0 0 0 6 0V3h6v9a9 9 0 0 1-18 0Z' + 'M3 3h6v4.2H3Z' + 'M15 3h6v4.2h-6Z' + 'M3 7.2h6v1.2H3Z' + 'M15 7.2h6v1.2h-6Z'),
      D('M5.6 14.4a6.6 6.6 0 0 0 4 4', 1),
    ],
  },
  'r-uranium': {
    bg: '#3a6b1f',
    paths: [
      T(circle(12, 12, 11) + circle(12, 12, 10.2)),
      F(circle(12, 12, 2)),
      ...[0, 120, 240].map((a) => {
        const r1 = 3.4, r2 = 10.2, h = 30;
        const p = (r, d) => {
          const t = ((a - 90 + d) * Math.PI) / 180;
          return [12 + Math.cos(t) * r, 12 + Math.sin(t) * r];
        };
        const [ax, ay] = p(r1, -h), [bx, by] = p(r2, -h), [cx2, cy2] = p(r2, h), [dx, dy] = p(r1, h);
        return F(`M${f(ax)} ${f(ay)}L${f(bx)} ${f(by)}A${r2} ${r2} 0 0 1 ${f(cx2)} ${f(cy2)}L${f(dx)} ${f(dy)}A${r1} ${r1} 0 0 0 ${f(ax)} ${f(ay)}Z`);
      }),
    ],
  },
  'r-oil': {
    bg: '#3a2f24',
    paths: [
      F('M9.4 1.8h5.2l4 18.4h-3l-.6-3H9L8.4 20.2h-3Z' + 'M10.6 4.6h2.8l.9 4.2H9.7Z' + 'M9.4 10.8h5.2l1.1 4.8H8.3Z'),
      T('M2.4 20.4h19.2v2H2.4Z'),
    ],
  },
  'r-gas': { bg: '#2f5a7a', paths: [F(FLAME + 'M12.2 12.4c.6 2.2 3 2.8 3 5.2a3.2 3.2 0 0 1-6.4 0c0-1.8 2-3 3.4-5.2Z')] },

  // ---- Singapore's resource types (resources.json `icon`)
  'r-power_plant': {
    // a power station whose fuel is not stated: a hall with a bolt, two stacks
    bg: '#6b5a34',
    paths: [
      T('M3.6 9.8V7.2h6.4v2.6Z'),
      F('M14.4 9.8V2.4h2.8v7.4Z'), F('M18.6 9.8V4.6h2.8v5.2Z'),
      F('M1.8 21.8V9.6h20.6v12.2Z' + BOLT(0, 2.8, 0.8)),
    ],
  },
  'r-refinery': {
    // distillation columns and a tank
    bg: '#4a3a30',
    paths: [
      TS('M8.2 8.6h2M13.6 13.6h2.6V15', 1.3),
      F(rrect(4.4, 2.2, 3.8, 19.6, 1.8)), F(rrect(10.2, 5.8, 3.4, 16, 1.6)),
      F('M15.2 21.8V14.8a3.8 1.8 0 0 1 7.6 0V21.8Z'),
      D('M4.4 7h3.8M4.4 11.8h3.8M4.4 16.6h3.8M10.2 10.6h3.4M10.2 15.4h3.4', 1),
    ],
  },
  'r-lng_terminal': {
    // a tank of liquefied gas, cold inside, a flame above
    bg: '#3a5a6b',
    paths: [
      T('M12 .8c.3 1.6 2.6 2.6 2.6 4.8a2.6 2.6 0 0 1-5.2 0c0-1.2.8-2.2 1.4-2.8 0 .9.4 1.4.9 1.6-.3-1.3 0-2.5.3-3.6Z'),
      F('M2.6 21.8V13.2C2.6 10.2 6.8 8.6 12 8.6s9.4 1.6 9.4 4.6v8.6Z'),
      D('M12 13.2v6M9.4 14.7l5.2 3M14.6 14.7l-5.2 3', 1.1),
    ],
  },
  'r-waste_to_energy': {
    // a rubbish bin with a bolt: waste burnt for power
    bg: '#4a5a24',
    paths: [
      S('M9.8 4.2V3a1 1 0 0 1 1-1h2.4a1 1 0 0 1 1 1v1.2', 1.4),
      F(rrect(3.4, 4.2, 17.2, 2.4, 0.8)),
      F('M4.8 7.6H19.2L17.8 21.8H6.2Z' + BOLT(0, 1.8, 0.82)),
    ],
  },
  'r-landfill': {
    // a landfill mound in layers, a sack of rubbish on top
    bg: '#5a4a34',
    paths: [
      T('M8.8 11.4c-.9-2.6.1-4.8 2.4-5.4l-.9-1.6h3.4l-.9 1.6c2.3.6 3.3 2.8 2.4 5.4Z'),
      F('M1.4 21.8C3.4 15.8 7.2 11.6 12 11.6s8.6 4.2 10.6 10.2Z'),
      D('M4.8 18.6c4.4-1.6 10-1.6 14.4 0M8 15c2.6-.9 5.4-.9 8 0', 1),
    ],
  },
  'r-desalination': {
    // a drop taken from the sea, salt crystals left behind
    bg: '#1f5f86',
    paths: [
      T(rrect(17.4, 2, 2.6, 2.6, 0.4) + rrect(20.2, 5.6, 2, 2, 0.3)),
      F(DROP + 'M7 16.2q1.25-1.2 2.5 0t2.5 0 2.5 0 2.5 0V18q-1.25 1.2-2.5 0t-2.5 0-2.5 0-2.5 0Z'),
    ],
  },
  'r-newater': {
    // a drop inside turning arrows: used water treated and used again
    bg: '#2f7fa8',
    paths: [
      ...[[200, 320], [20, 140]].flatMap(([a0, a1]) => {
        const [a, head] = turnArrow(12, 12.4, 9, a0, a1);
        return [TS(a, 1.8), T(head)];
      }),
      F(dropAt(12, 14.6, 4.2)),
    ],
  },
  'r-reservoir': {
    // a lake among hills
    bg: '#1f5f86',
    paths: [
      T('M1 14.2L6.8 6.6L10.8 11.2L15.4 4.6L23 14.2Z'),
      F(ellipse(12, 16.8, 10.8, 5)),
      D('M5.4 16q1.6-1 3.2 0t3.2 0M12.2 18.8q1.6-1 3.2 0t3.2 0', 1.1),
    ],
  },
  'r-data_centre': {
    // a server rack
    bg: '#3a4a7a',
    paths: [
      T('M5.6 22.2h3v1.2h-3Z' + 'M15.4 22.2h3v1.2h-3Z'),
      F(rrect(4.2, 1.8, 15.6, 20.4, 1.8) +
        [4, 9.9, 15.8].map((y) => rrect(6.2, y, 11.6, 4.2, 0.8) + circle(15.6, y + 2.1, 0.9) + `M7.8 ${f(y + 1.6)}h4.4v1H7.8Z`).join('')),
    ],
  },
  'r-fish_farm': {
    // a fish in a floating net pen
    bg: '#2f7a7a',
    paths: [
      TS(rrect(2.4, 2.4, 19.2, 19.2, 1.6), 1.4),
      TS('M2.4 8.8h19.2M2.4 15.2h19.2M8.8 2.4v19.2M15.2 2.4v19.2', 1),
      F('M3.6 12c2.4-3.4 5.6-5.2 9.2-5.2 2.8 0 5 1.4 6.4 3.4l2.4-2.4v8.4l-2.4-2.4c-1.4 2-3.6 3.4-6.4 3.4-3.6 0-6.8-1.8-9.2-5.2Z' +
        circle(8, 11.2, 1)),
      D('M11.6 7.8c.8 1.4.8 3 0 4.6', 1),
    ],
  },

  // ---- industries (nation.industries keys; agriculture, mining, real_estate, education and arts are aliases below)
  'i-construction': {
    bg: '#8a5426',
    paths: [
      F('M3.6 15.6a8.4 8.4 0 0 1 16.8 0Z' + 'M10.9 8.4h2.2v5.6h-2.2Z'),
      T(rrect(1.4, 16.6, 21.2, 3.4, 1.2)),
      D('M6.6 12.4a6 6 0 0 1 2.2-3', 1),
    ],
  },
  'i-manufacturing': {
    bg: '#7a4a24',
    paths: [
      F('M1.8 21.8V10.2L7.2 13.4V10.2L12.6 13.4V10.2L16.6 12.8V2.6H21.6V21.8Z' +
        'M4.2 15.8h2.6v2.6H4.2Z' + 'M9.2 15.8h2.6v2.6H9.2Z' + 'M14.2 15.8h2.6v2.6h-2.6Z'),
      T('M4.2 15.8h2.6v2.6H4.2Z' + 'M9.2 15.8h2.6v2.6H9.2Z' + 'M14.2 15.8h2.6v2.6h-2.6Z'),
      D('M17.2 5h3.8', 1),
    ],
  },
  'i-wholesale': {
    bg: '#6b5428',
    paths: [
      F(poly([[12, 1.8], [21.4, 6.4], [12, 11], [2.6, 6.4]]) + poly([[8.4, 3.6], [10.2, 2.7], [19.4, 7.3], [17.6, 8.2]])),
      T(poly([[2, 8], [11.1, 12.5], [11.1, 22.4], [2, 17.9]])),
      F(poly([[12.9, 12.5], [22, 8], [22, 17.9], [12.9, 22.4]])),
    ],
  },
  'i-retail': {
    bg: '#7a3a5a',
    paths: [
      TS('M8.2 8.6V6.6a3.8 3.8 0 0 1 7.6 0v2', 2.2),
      F(poly([[4, 8], [20, 8], [21.4, 22], [2.6, 22]]) + circle(8.2, 11, 1.1) + circle(15.8, 11, 1.1)),
    ],
  },
  'i-transportation': {
    bg: '#3a5a6b',
    paths: [
      F(rrect(1.2, 4.4, 13.6, 11.2, 1)),
      T('M15.8 7.8h4l2.8 4.2v3.6h-6.8Z' + 'M17.1 9.1h2.1l1.8 2.7h-3.9Z'),
      D('M3.4 7.4h9.2M3.4 10h9.2M3.4 12.6h9.2', 0.9),
      F(circle(6, 18.6, 2.7) + circle(6, 18.6, 1)),
      F(circle(18.2, 18.6, 2.7) + circle(18.2, 18.6, 1)),
    ],
  },
  'i-utilities': { bg: '#2a5f86', paths: [F(BOLT(0, -1, 1.75))] },
  'i-information': {
    bg: '#25557e',
    paths: [
      F(circle(12, 6, 2.1)),
      F(poly([[11, 8.4], [13, 8.4], [17.8, 22.2], [15.2, 22.2], [12, 12.6], [8.8, 22.2], [6.2, 22.2]])),
      F('M8.8 16.4h6.4v1.9H8.8Z'),
      S('M8.6 3.4a4 4 0 0 0 0 5.2M15.4 3.4a4 4 0 0 1 0 5.2', 1.6),
      TS('M5.4 1.4a7 7 0 0 0 0 9.2M18.6 1.4a7 7 0 0 1 0 9.2', 1.6),
    ],
  },
  'i-finance': {
    bg: '#7a6420',
    paths: [
      F(poly([[12, 1.6], [22.6, 7], [22.6, 9.2], [1.4, 9.2], [1.4, 7]]) + circle(12, 6.4, 1.3)),
      T('M3.2 10.4h3v7.8h-3Z' + 'M8.2 10.4h3v7.8h-3Z' + 'M12.8 10.4h3v7.8h-3Z' + 'M17.8 10.4h3v7.8h-3Z'),
      F(rrect(1.4, 19.4, 21.2, 3, 0.6)),
    ],
  },
  'i-professional': {
    bg: '#25557e',
    paths: [
      F(poly(rot([[-1.9, -6.2], [1.9, -6.2], [1.9, 5.6], [-1.9, 5.6]], 10.2, 8.4, -32))),
      F(poly(rot([[-2.8, -8.2], [2.8, -8.2], [2.8, -6.8], [-2.8, -6.8]], 10.2, 8.4, -32))),
      TS('M16.4 8.8c3.4 2.4 3.6 6.8 1.4 10.2', 2.2),
      F('M8 15.4h8.6v1.9H8Z'),
      F(rrect(3.6, 19.6, 16.8, 2.8, 1)),
    ],
  },
  'i-management': {
    bg: '#3a4a6e',
    paths: [
      F('M7 22.4V3.8L17 1.6V22.4Z' +
        'M9 6.4h2.2v2H9Z' + 'M12.8 5.6h2.2v2.4h-2.2Z' +
        'M9 10.2h2.2v2H9Z' + 'M12.8 10.2h2.2v2h-2.2Z' +
        'M9 14h2.2v2H9Z' + 'M12.8 14h2.2v2h-2.2Z' + 'M10.9 18.4h2.2v4h-2.2Z'),
      T('M1.6 22.4V11.4H5.8V22.4Z'),
      T('M18.2 22.4V8.4H22.4V22.4Z'),
    ],
  },
  'i-admin': {
    bg: '#4a5a6a',
    paths: [
      F(rrect(3.8, 4.2, 16.4, 18.4, 2) + 'M7.4 9.6h9.2v1.9H7.4Z' + 'M7.4 13.6h9.2v1.9H7.4Z' + 'M7.4 17.6h6v1.9h-6Z'),
      T(rrect(8.2, 1.4, 7.6, 4.6, 1.2) + circle(12, 3.4, 0.9)),
    ],
  },
  'i-health': {
    // a plus on a green medallion
    bg: '#2f6a55',
    paths: [F('M9 2.2h6v6.8h6.8v6H15v6.8H9V15H2.2V9H9Z'), D('M10.6 3.8h2.8v6.8h6.8v2.8h-6.8v6.8h-2.8v-6.8H3.8v-2.8h6.8Z', 1)],
  },
  'i-accommodation': {
    bg: '#7a4a2a',
    paths: [
      F('M3.6 2h1.6v5.6h1.3V2h1.6v5.6h1.3V2H11v6.6a3.2 3.2 0 0 1-2.5 3.1v9.3a1.3 1.3 0 0 1-2.6 0v-9.3A3.2 3.2 0 0 1 3.4 8.6V2Z'),
      T('M17.6 2c2.8 1.4 3.6 5.4 3.6 10h-2.1v9a1.3 1.3 0 0 1-2.6 0V3.2A1.2 1.2 0 0 1 17.6 2Z'),
    ],
  },
  'i-other': {
    bg: '#4a4a52',
    paths: [
      F((() => {
        // open-ended wrench head: a ring with a jaw cut toward the upper left
        const cx = 7.6, cy = 7.6, r = 5.6, a0 = (225 * Math.PI) / 180, d = (27 * Math.PI) / 180;
        const at = (a, rr) => [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr];
        const [x1, y1] = at(a0 + d, r), [x2, y2] = at(a0 - d, r);
        const jw = 1.75, depth = 0.6; // half jaw width, how far past centre the jaw goes
        const ux = Math.cos(a0), uy = Math.sin(a0), px = -uy, py = ux;
        const j1 = [cx - ux * depth + px * jw, cy - uy * depth + py * jw];
        const j2 = [cx - ux * depth - px * jw, cy - uy * depth - py * jw];
        const e1 = [cx + ux * r + px * jw, cy + uy * r + py * jw];
        const e2 = [cx + ux * r - px * jw, cy + uy * r - py * jw];
        // choose the jaw edge nearest each arc end
        const near = (p, a, b) => (Math.hypot(p[0] - a[0], p[1] - a[1]) < Math.hypot(p[0] - b[0], p[1] - b[1]) ? a : b);
        const s1 = near([x1, y1], e1, e2), s2 = s1 === e1 ? e2 : e1;
        const k1 = s1 === e1 ? j1 : j2, k2 = s1 === e1 ? j2 : j1;
        return `M${f(x1)} ${f(y1)}A${r} ${r} 0 1 1 ${f(x2)} ${f(y2)}L${f(s2[0])} ${f(s2[1])}L${f(k2[0])} ${f(k2[1])}L${f(k1[0])} ${f(k1[1])}L${f(s1[0])} ${f(s1[1])}Z`;
      })()),
      S('M10.8 10.8L19.8 19.8', 4),
    ],
  },
  'i-public_admin': {
    bg: '#3a4a6e',
    paths: [
      F('M5.4 12.2a6.6 6.6 0 0 1 13.2 0Z'),
      F('M11.3 6.2V2.8h1.4v3.4Z'), F(circle(12, 2.2, 1.1)),
      F('M3 12.9h18v1.6H3Z'),
      T('M5 15.4h2v4H5Z' + 'M9 15.4h2v4H9Z' + 'M13 15.4h2v4h-2Z' + 'M17 15.4h2v4h-2Z'),
      D('M7.6 10.4a4.6 4.6 0 0 1 3-3', 1),
      F('M2 20.2h20v2.4H2Z'),
    ],
  },

  // the Census industry groups usaciv's list lacks (nation.json `industries`)
  'i-trade': {
    // wholesale and retail trade: a crate behind a shopping bag
    bg: '#6b4a2a',
    paths: [
      T(rrect(1.4, 5.4, 10.6, 9.4, 0.8) + 'M2.8 8.4h7.8v1H2.8Z' + 'M2.8 11.4h7.8v1H2.8Z'),
      S('M12.4 10V8a2.6 2.6 0 0 1 5.2 0v2', 1.8),
      F(poly([[9, 9.6], [21, 9.6], [22.4, 22], [7.6, 22]])),
    ],
  },
  'i-public_admin_education': {
    // public administration and education: a public building's pediment over an open book
    bg: '#3a4a6e',
    paths: [
      F(poly([[12, 1.6], [22.6, 7.4], [1.4, 7.4]])),
      T(rrect(2.6, 8.2, 18.8, 1.8, 0.4)),
      F('M2.6 12.6c3.2-1.4 6.4-1.3 8.8.6V22c-2.4-1.7-5.6-1.9-8.8-.6Z'),
      F('M21.4 12.6c-3.2-1.4-6.4-1.3-8.8.6V22c2.4-1.7 5.6-1.9 8.8-.6Z'),
      D('M4.4 15c1.6-.5 3.2-.4 5 .4M4.4 18c1.6-.5 3.2-.4 5 .4M19.6 15c-1.6-.5-3.2-.4-5 .4M19.6 18c-1.6-.5-3.2-.4-5 .4', 0.9),
    ],
  },
  'i-others': {
    // the Census "Others" group (farming, fishing, quarrying, utilities, sewerage and waste): four small tiles
    bg: '#4a4a52',
    paths: [
      F(rrect(2, 2, 9.2, 9.2, 1.8) + 'M9.4 3.8C6 3.6 3.6 5.6 3.8 9.4 7.4 9.6 9.6 7.4 9.4 3.8Z'),
      T(rrect(12.8, 2, 9.2, 9.2, 1.8) +
        'M14.2 6.6c.9-1.3 2.1-2 3.4-2 1 0 1.9.5 2.5 1.2l.9-.9v3.4l-.9-.9c-.6.7-1.5 1.2-2.5 1.2-1.3 0-2.5-.7-3.4-2Z'),
      T(rrect(2, 12.8, 9.2, 9.2, 1.8) + dropAt(6.6, 18.6, 2.2)),
      F(rrect(12.8, 12.8, 9.2, 9.2, 1.8) + BOLT(5.4, 4.4, 0.6)),
    ],
  },

  // ---- districts: Singapore's 15 plaques (districts.json catalog `icon`), in the catalogue's order
  'd-financial': {
    // office towers behind a stack of coins
    bg: '#c9a227',
    paths: [
      T('M2.4 21.8V7L5.6 2.2L8.8 7V21.8Z'), T('M9.8 21.8V5.2h4.8v16.6Z'),
      ...['M4 6.8A8 2.6 0 0 0 20 6.8V9.6A8 2.6 0 0 1 4 9.6Z', 'M4 11.4A8 2.6 0 0 0 20 11.4V14.2A8 2.6 0 0 1 4 14.2Z',
        'M4 16A8 2.6 0 0 0 20 16V18.8A8 2.6 0 0 1 4 18.8Z'].map((d) => F(tf(d, 0.56, 10.3, 10))),
      F(tf(ellipse(12, 5, 8, 2.6) + ellipse(12, 5, 4.2, 1.1), 0.56, 10.3, 10)),
    ],
  },
  'd-shopping': {
    // a shopfront under a striped awning
    bg: '#d4588a',
    paths: [
      F('M2 3.4H22V8.6a2 2 0 0 1-4 0a2 2 0 0 1-4 0a2 2 0 0 1-4 0a2 2 0 0 1-4 0a2 2 0 0 1-4 0Z'),
      F('M3.4 12.2H20.6V21.8H15.2V15.4h-3.6v6.4H3.4Z' + 'M5.2 14.2h4.6v4.4H5.2Z'),
      D('M6 3.8v4.6M10 3.8v4.6M14 3.8v4.6M18 3.8v4.6', 1.5),
    ],
  },
  'd-industrial': {
    // a factory with smoking stacks
    bg: '#b8652f',
    paths: [
      T(circle(18.2, 3.4, 1.7)), T(circle(15.2, 2.2, 1.2)),
      F('M1.6 22V11.4l5.2 3.4v-3.4l5.2 3.4v-3.4l5.2 3.4V6h4.2v16Z' +
        'M3.8 17.2h2.2v2.2H3.8Z' + 'M9 17.2h2.2v2.2H9Z' + 'M14.2 17.2h2.2v2.2h-2.2Z'),
    ],
  },
  'd-business-park': {
    // a low office block among trees
    bg: '#5b7fbf',
    paths: [
      T(circle(21.2, 16.8, 2.2)),
      F('M1.8 21.8V8.4L12.6 5.4V21.8Z' + 'M3.6 11h7.2v1.4H3.6Z' + 'M3.6 14.4h7.2v1.4H3.6Z' + 'M3.6 17.8h7.2v1.4H3.6Z'),
      F(circle(17.6, 10.6, 4.2)), F('M16.8 14.2h1.6v7.6h-1.6Z'),
    ],
  },
  'd-seaport': {
    // a container ship at the quay
    bg: '#2b8cab',
    paths: [
      T('M4.6 8.8h4.2v4.6H4.6Z' + 'M9.4 8.8h4.2v4.6H9.4Z' + 'M7 4.6h4.2v3.8H7Z'),
      F('M15 6.4h4.2v7.2H15Z' + 'M16 7.6h2.2v1.8H16Z'),
      F('M1.4 13.6h21.2l-3 5.4H4.4Z'),
      S('M1.6 21.8q2.6-1.6 5.2 0t5.2 0 5.2 0 5.2 0', 1.6),
    ],
  },
  'd-airport': {
    // an airliner seen from above
    bg: '#7d93b5',
    paths: [F(plane(12, 12, 1, 45))],
  },
  'd-campus': {
    bg: '#2c5a9a',
    paths: [
      T('M6.2 10.6v4.6c3.6 2.6 8 2.6 11.6 0v-4.6L12 13.4Z'),
      F('M12 3.2L22.8 8.4 12 13.6 1.2 8.4Z'),
      S('M20.6 9.4v6.2', 1.6), F(circle(20.6, 16.6, 1.4)),
      D('M6.8 8.4L12 6l5.2 2.4', 1),
    ],
  },
  'd-medical': {
    // a hospital: a plain H on its front
    bg: '#b84a5a',
    paths: [
      F('M2 21.8V10.6H6.2V4.6H17.8V10.6H22V21.8H14V18.2a2 2 0 0 0-4 0V21.8Z' +
        'M8.6 6.2H10.6V9.2H13.4V6.2H15.4V14.2H13.4V11.2H10.6V14.2H8.6Z' +
        'M3.4 13h1.8v1.8H3.4Z' + 'M3.4 16.6h1.8v1.8H3.4Z' + 'M18.8 13h1.8v1.8h-1.8Z' + 'M18.8 16.6h1.8v1.8h-1.8Z'),
    ],
  },
  'd-civic-arts': {
    // a stage between curtains, and a note of music
    bg: '#8e5bbf',
    paths: [
      T('M1.8 19.4h20.4v2.6H1.8Z'),
      F('M1.6 2.2h20.8v3.2H1.6Z'),
      F('M2.4 5.4h5.8c-.8 5-2.4 9.6-1.4 14H2.4Z'),
      F('M21.6 5.4h-5.8c.8 5 2.4 9.6 1.4 14h4.4Z'),
      F(ellipse(10.2, 15.8, 2.1, 1.5, -20)), F('M11.7 15.4V7.8H13v7.6Z'), F('M13 7.8c2 .3 3 1.6 2.8 3.4-.7-.9-1.6-1.3-2.8-1.3Z'),
    ],
  },
  'd-heritage': {
    // two shophouses: tiled roofs, tall upper windows, arched five-foot ways
    bg: '#a8743a',
    paths: [T(tf(SHOPHOUSE, 1, 10.8, 0)), F(SHOPHOUSE), D('M2 16.4h8.8M12.8 16.4h8.8', 1)],
  },
  'd-hawker': {
    // a hawker centre: a broad roof over a steaming bowl
    bg: '#e08a2e',
    paths: [
      TS('M10.6 12.6c-.7-.8.5-1.4-.2-2.4M13.8 12.6c-.7-.8.5-1.4-.2-2.4', 1.2),
      T(rrect(5.6, 17.6, 12.8, 2.4, 0.5)),
      F('M1 9.2L5.2 3.2H18.8L23 9.2Z'),
      F('M2.8 9.2h1.8v12.6H2.8Z'), F('M19.4 9.2h1.8v12.6h-1.8Z'),
      F('M7.8 13.4h8.4a4.2 3.6 0 0 1-8.4 0Z'),
      D('M5.6 6.2h12.8', 1),
    ],
  },
  'd-garden': {
    // a rain tree: a broad, billowing crown on a short forked trunk
    bg: '#4f9a4a',
    paths: [
      T(ellipse(12, 21.6, 8, 1.3)),
      F('M10.4 21.8L10.8 16.4L6.8 13L8.4 12.2L11.4 14.6L11.8 11.8H12.4L12.8 14.6L15.8 12.2L17.4 13L13.4 16.4L13.8 21.8Z'),
      F('M3.4 13.4C1.4 13.4.6 11.4 1.6 9.8 1.2 7.6 3 6 5 6.4 5.6 4.2 8 3 10.2 3.8 11.6 2.4 14.2 2.4 15.6 3.8 17.8 3.2 20 4.4 20.4 6.6' +
        ' 22.6 7 23.6 9.4 22.6 11.2 22.8 12.8 21.4 13.8 19.8 13.4 18.8 14.4 17 14.4 16 13.6 14.8 14.4 13 14.4 12 13.6' +
        ' 11 14.4 9.2 14.4 8 13.6 6.8 14.4 5 14.4 4.2 13.4Z'),
      D('M4.6 9.4c1.4-2.4 3.6-3.4 6-3.4', 1),
    ],
  },
  'd-farmland': {
    // a seedling over furrowed beds
    bg: '#8aa23a',
    paths: [
      T('M1.2 21.8L5.4 14.4H18.6L22.8 21.8Z'),
      S('M12 15V8.4', 1.8),
      F('M11.8 10.6C11.4 7.2 8.8 5.4 4.8 5.6c.2 3.6 3 5.4 7 5Z'),
      F('M12.2 8.8C12.6 5 15.4 2.8 19.6 3c-.2 4-3.2 6-7.4 5.8Z'),
      D('M8.6 14.6L6.6 21.6M12 14.6v7M15.4 14.6l2 7', 1),
    ],
  },
  'd-reservoir': {
    // a dam holding back a reservoir
    bg: '#3a9fb0',
    paths: [
      T('M1.2 9.4c1.8-.8 3.2-.8 5 0s3.2.8 5 0V21.8h-10Z'),
      T('M18.4 19c1.4-.6 2.8-.6 4.4 0v2.8h-3.6Z'),
      F('M11.2 5.8H14.8L19.8 21.8H11.2Z'),
      S(wave(1.6, 10.4, 13.6, 1, 3) + wave(1.6, 10.4, 17.4, 1, 3), 1.3),
      D('M11.4 7.4h3.2', 1),
    ],
  },
  'd-resort': {
    // a beach umbrella on the sand
    bg: '#e0b44a',
    paths: [
      T('M1.2 21.8C4.4 19.6 8.2 18.8 12 18.8s7.6.8 10.8 3Z'),
      S('M12 10.2V20.2', 1.6),
      F('M2.4 10.6A9.6 7.6 0 0 1 21.6 10.6Q19.2 9 16.8 10.6Q14.4 9 12 10.6Q9.6 9 7.2 10.6Q4.8 9 2.4 10.6Z'),
      D('M12 3.4v7M7.4 4.2Q6.4 7.2 7.2 10.2M16.6 4.2Q17.6 7.2 16.8 10.2', 1),
    ],
  },

  // ---- town-type badges (districts.json badges `icon`)
  'b-capital': {
    // a domed civic building on a plinth
    bg: '#c9a227',
    paths: [
      F(circle(12, 2.2, 1)),
      F('M6.8 8.4a5.2 5.2 0 0 1 10.4 0Z'),
      F(rrect(3, 9, 18, 2.2, 0.4)),
      T('M4.2 11.8h2.4v7.6H4.2Z' + 'M8.6 11.8H11v7.6H8.6Z' + 'M13 11.8h2.4v7.6H13Z' + 'M17.4 11.8h2.4v7.6h-2.4Z'),
      F(rrect(1.6, 19.6, 20.8, 2.6, 0.6)),
      D('M9.2 7.8a3 3.6 0 0 1 2-3.4', 1),
    ],
  },
  'b-island': {
    // a palm on an island in the sea
    bg: '#e0b44a',
    paths: [
      TS(wave(1.4, 22.6, 20.8, 1.3, 4), 1.6),
      F('M3.6 18.4C5.4 15.4 8.4 14 12 14s6.6 1.4 8.4 4.4Z'),
      S('M11 14.6C11 11.2 11.6 8.8 13.4 6.6', 1.8),
      ...[[9.8, 6.6, -7], [17, 6.6, 7], [11.6, 3.6, 52], [15.6, 3.8, -48], [10.2, 9, -34], [16.8, 9, 34]]
        .map(([x, y, a]) => F(ellipse(x, y, 3.6, 1.2, a))),
    ],
  },
  'b-airport-town': {
    // a plane climbing away from its runway
    bg: '#7d93b5',
    paths: [
      T(rrect(1.6, 18.4, 20.8, 3.6, 0.8)),
      F(plane(11.8, 9.6, 0.74, 60)),
      D('M4 20.2h2.6M9 20.2h2.6M14 20.2h2.6M19 20.2h1.4', 1.2),
    ],
  },
  'b-water-catchment': {
    // rain falling from a cloud into a basin
    bg: '#3a9fb0',
    paths: [
      T('M1.4 17.4C4 20.4 7.8 22.2 12 22.2s8-1.8 10.6-4.8Z'),
      F(tf(CLOUD, 0.78, 2.6, 0.6)),
      S('M7.6 14.2l-1 2.4M12 14.2l-1 2.4M16.4 14.2l-1 2.4', 1.6),
    ],
  },
  'b-port-town': {
    // a quay crane lifting a container
    bg: '#2b8cab',
    paths: [
      TS(wave(12.4, 22.6, 20.4, 1.2, 3), 1.6),
      F('M3 21.8L5.4 5.4H8.6L11 21.8H8.8L7.6 12.4H6.4L5.2 21.8Z'),
      F(rrect(2.4, 3.2, 20.2, 2.2, 0.5)),
      S('M17.8 5.4V10.4', 1.2),
      F(rrect(14.2, 10.4, 7.2, 5, 0.5)),
      D('M16 11.4v3M17.8 11.4v3M19.6 11.4v3', 1),
    ],
  },
  'b-factory-town': {
    // three smokestacks
    bg: '#b8652f',
    paths: [
      T(circle(5.2, 6.8, 1.6) + circle(6.8, 4.4, 1.2)), T(circle(12.6, 3.4, 1.5) + circle(14.6, 1.6, 1.1)), T(circle(19.2, 9, 1.4)),
      F('M3.6 21.8V9h3.2v12.8Z'), F('M10.4 21.8V5.6h3.2v16.2Z'), F('M17.2 21.8V11.4h3.2v10.4Z'),
      F(rrect(1.6, 19.4, 20.8, 2.6, 0.5)),
      D('M3.6 11h3.2M10.4 7.6h3.2M17.2 13.4h3.2', 1),
    ],
  },
  'b-campus-town': {
    // a stack of books
    bg: '#3f6fc4',
    paths: [
      T(rrect(4.2, 11.4, 16, 4.4, 1)),
      F(rrect(2.6, 16.4, 18.8, 4.8, 1)),
      F(poly(rot([[-8.2, -2.2], [8.2, -2.2], [8.2, 2.2], [-8.2, 2.2]], 12, 8.2, -5))),
      D('M5 18.8h14M6.8 16.8v3.8M6.2 6.8l.3 3.6', 1),
    ],
  },
  'b-new-town': {
    // a new block of flats and the crane that built it
    bg: '#5fae6a',
    paths: [
      T(rrect(12.6, 5.2, 2, 1.6, 0.3)),
      F('M2.4 21.8V6.6h9v15.2H8.2V18.4H5.6v3.4Z' +
        'M4.2 8.6h1.8v1.8H4.2Z' + 'M7.8 8.6h1.8v1.8H7.8Z' + 'M4.2 12h1.8v1.8H4.2Z' + 'M7.8 12h1.8v1.8H7.8Z' +
        'M4.2 15.2h1.8V17H4.2Z' + 'M7.8 15.2h1.8V17H7.8Z'),
      S('M16.8 21.8V3.6M12.6 4.6H22.4', 1.6),
      S('M20.8 4.6V9', 1.1),
      F(rrect(15.8, 2.8, 2, 2.4, 0.4)),
    ],
  },
  'b-heartland-town': {
    // older blocks of flats among grown trees
    bg: '#d07a3a',
    paths: [
      T('M10.4 21.8V5.4h6.6v16.4Z' + 'M11.8 7.4h3.8v1.4h-3.8Z' + 'M11.8 10.4h3.8v1.4h-3.8Z' + 'M11.8 13.4h3.8v1.4h-3.8Z'),
      F('M1.6 21.8V9.4h7.8v12.4Z' + 'M3.2 11.4h4.6v1.4H3.2Z' + 'M3.2 14.4h4.6v1.4H3.2Z' + 'M3.2 17.4h4.6v1.4H3.2Z'),
      F(circle(19.4, 13.4, 3.4)), F('M18.7 16.6h1.4v5.2h-1.4Z'),
    ],
  },
  'b-garden-suburb': {
    // a house with a garden tree
    bg: '#4f9a4a',
    paths: [
      T(rrect(13, 18.4, 9.8, 3.4, 1.4)),
      F('M7.4 6.2L14 11.8H12.4V21.8H9V16.6H5.8V21.8H2.4V11.8H.8Z' + 'M4 13.2h1.8V15H4Z'),
      F(circle(18.6, 9.6, 4.2)), F('M17.8 13.2h1.6v8.6h-1.6Z'),
    ],
  },
  'b-city-centre': {
    // downtown high-rise towers
    bg: '#3b6ea5',
    paths: [
      T('M2.2 21.8V9.2h5.2v12.6Z' + 'M3.4 11h2.8v1.4H3.4Z' + 'M3.4 13.8h2.8v1.4H3.4Z' + 'M3.4 16.6h2.8V18H3.4Z'),
      F('M8.4 21.8V3.4h7.2v18.4Z' + 'M10 5.4h4v1.5h-4Z' + 'M10 8.2h4v1.5h-4Z' + 'M10 11h4v1.5h-4Z' + 'M10 13.8h4v1.5h-4Z' + 'M10 16.6h4v1.5h-4Z'),
      T('M16.6 21.8V7.6h5.2v14.2Z' + 'M17.8 9.6h2.8V11h-2.8Z' + 'M17.8 12.4h2.8v1.4h-2.8Z' + 'M17.8 15.2h2.8v1.4h-2.8Z'),
      S('M12 1.8V3.4', 1.5),
    ],
  },

  // ---- citizens: the categories of citizens.json `groups` (the City View draws its figures with render/art/people.js)
  'c-executive': {
    // a collar and tie: managers and senior officials
    bg: '#2c3e66',
    paths: [
      T(poly([[5.4, 2.2], [10, 2.2], [12, 5.4], [9.6, 9.4]])), T(poly([[18.6, 2.2], [14, 2.2], [12, 5.4], [14.4, 9.4]])),
      F(poly([[10.2, 5.6], [13.8, 5.6], [13, 8.6], [11, 8.6]])),
      F(poly([[11, 9.2], [13, 9.2], [15.2, 18.4], [12, 21.8], [8.8, 18.4]])),
      D('M10.6 12.4l3 2.2M10 15.4l3.8 2.8', 1),
    ],
  },
  'c-scholar': {
    // a pen nib: professionals
    bg: '#5a3e86',
    paths: [
      T(rrect(7.4, 0.8, 9.2, 2.6, 0.6)),
      F('M8.4 3.6H15.6L18.6 12.6L12 22.2L5.4 12.6Z' + circle(12, 11.8, 1.5) + 'M11.45 13.2h1.1v6.4h-1.1Z'),
    ],
  },
  'c-engineer': {
    // a spanner over a gear: associate professionals and technicians
    bg: '#2f7f86',
    paths: [
      T(gear(15.4, 15.4, 8, 7.4, 5.4, 2.4)),
      F((() => {
        // an open-ended spanner head at the upper left, jaws opening away from the handle
        const cx = 7, cy = 7, r = 4.6, a0 = (225 * Math.PI) / 180, d = (30 * Math.PI) / 180;
        const at = (a, rr) => [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr];
        const [x1, y1] = at(a0 + d, r), [x2, y2] = at(a0 - d, r);
        const ux = Math.cos(a0), uy = Math.sin(a0), px = -uy, py = ux, jw = 1.5, dep = 0.4;
        const j1 = [cx - ux * dep + px * jw, cy - uy * dep + py * jw], j2 = [cx - ux * dep - px * jw, cy - uy * dep - py * jw];
        const e1 = [cx + ux * r + px * jw, cy + uy * r + py * jw], e2 = [cx + ux * r - px * jw, cy + uy * r - py * jw];
        const near = (p, a, b) => (Math.hypot(p[0] - a[0], p[1] - a[1]) < Math.hypot(p[0] - b[0], p[1] - b[1]) ? a : b);
        const s1 = near([x1, y1], e1, e2), s2 = s1 === e1 ? e2 : e1;
        const k1 = s1 === e1 ? j1 : j2, k2 = s1 === e1 ? j2 : j1;
        return `M${f(x1)} ${f(y1)}A${r} ${r} 0 1 1 ${f(x2)} ${f(y2)}L${f(s2[0])} ${f(s2[1])}L${f(k2[0])} ${f(k2[1])}` +
          `L${f(k1[0])} ${f(k1[1])}L${f(s1[0])} ${f(s1[1])}Z`;
      })()),
      S('M9.6 9.6L16.6 16.6', 3.4),
    ],
  },
  'c-clerk': {
    // a page of text: clerical support workers
    bg: '#3f7a4a',
    paths: [
      T('M14.6 1.8L19.6 6.8H14.6Z'),
      F('M5 1.8H13.6V7.8H19.6V22.2H5Z' + 'M7.4 10.4h9.2v1.4H7.4Z' + 'M7.4 13.6h9.2V15H7.4Z' + 'M7.4 16.8h6.4v1.4H7.4Z'),
    ],
  },
  'c-service': {
    // a covered dish on a tray: service and sales workers
    bg: '#9a3a3a',
    paths: [
      T('M4.6 19.6h5.6l-1.2 2.6H5.8Z'),
      F(circle(12, 6.4, 1.4)),
      F('M3.4 16.4a8.6 8.6 0 0 1 17.2 0Z'),
      F(rrect(1.6, 17.4, 20.8, 2.2, 0.8)),
      D('M6.6 13.6a5.8 5.8 0 0 1 3.4-4.4', 1),
    ],
  },
  'c-builder': {
    // a hammer: craftsmen and related trades workers
    bg: '#c8651f',
    paths: [
      TS('M15.2 15.2L20.4 20.4', 3.6),
      S('M8.4 8.4L20 20', 2.4),
      F(poly(rot([[-6.6, -1.4], [-4.2, -2.6], [6.2, -2.6], [6.2, 2.6], [-4.2, 2.6], [-6.6, 1.4]], 8.4, 8.4, -45))),
    ],
  },
  'c-maker': {
    // two meshing gears: plant and machine operators and assemblers
    bg: '#44658f',
    paths: [T(gear(17.6, 6.4, 7, 5, 3.6, 1.6)), F(gear(9.4, 13.8, 9, 8.4, 6.4, 2.8))],
  },
  'c-cleaner': {
    // a broom: cleaners, labourers and related workers
    bg: '#6a7a3a',
    paths: [
      T(circle(4, 21.4, 0.9) + circle(6.8, 22.4, 0.7) + circle(2, 19.2, 0.6)),
      S('M20.6 2.4L11.6 11.4', 1.8),
      F(poly(rot([[-2.6, 0], [2.6, 0], [4.6, 8.4], [-4.6, 8.4]], 11.4, 11.6, 45))),
      D([-1.6, 0, 1.6].map((x) => line(rot([[x * 0.8, 2.6], [x * 1.6, 7.8]], 11.4, 11.6, 45))).join(''), 0.9),
    ],
  },
  'c-other': {
    // three dots: any other occupation
    bg: '#5a5a6a',
    paths: [T(rrect(1.6, 6.6, 20.8, 10.8, 5.4)), F(circle(6.8, 12, 1.9)), F(circle(12, 12, 1.9)), F(circle(17.2, 12, 1.9))],
  },
  'c-child': {
    // a child waving: under 15
    bg: '#c98a2a',
    paths: [
      F(circle(12, 6.8, 3.1)),
      F('M9 11.4h6l.8 6.4H8.2Z'),
      S('M9.4 12.4L6.2 9.2M14.6 12.4L17.8 9.2', 1.8),
      S('M10.6 17.6V21.6M13.4 17.6V21.6', 2),
    ],
  },
  'c-young': {
    // a young adult striding: 15 to 34
    bg: '#3f7fbf',
    paths: [
      F(circle(12.8, 3.6, 2.4)),
      S('M12.4 7.4L11.4 13.6', 4),
      S('M11.4 13.6L9 18L7.6 21.8M11.8 13.8L14.4 17.4L15.2 21.8', 2.4),
      S('M12.2 8.6L15.6 11.8M12 8.6L8.6 11.2L7.6 13', 2),
    ],
  },
  'c-midlife': {
    // an adult with a bag: 35 to 64
    bg: '#7a6a52',
    paths: [
      F(circle(10.6, 3.8, 2.4)),
      S('M10.6 7.6V14', 4.2),
      S('M9.6 14V21.8M11.6 14V21.8', 2.4),
      S('M12.4 8.6L14 13.4', 2),
      F(rrect(13, 13.4, 5.6, 4.6, 0.8)),
      S('M14.6 13.4V12.6a1 1 0 0 1 1-1h.4a1 1 0 0 1 1 1v.8', 1),
    ],
  },
  'c-bus': {
    // a bus, front view: public bus only
    bg: '#2f6b4a',
    paths: [F(BUS), F(BUS_WHEELS), S('M4.4 7.4H2.8V10.6M19.6 7.4h1.6v3.2', 1.4), D('M10 16.2h4', 1.2)],
  },
  'c-rail-bus': {
    // a train and a bus: MRT or LRT with buses, or public transport with other modes
    bg: '#2f6b6a',
    paths: [
      T(tf(TRAIN, 0.66, -0.4, 0.4)), TS(tf(TRAIN_LEGS, 0.66, -0.4, 0.4), 1.3),
      F(tf(BUS, 0.66, 8.6, 6.8)), F(tf(BUS_WHEELS, 0.66, 8.6, 6.8)),
    ],
  },
  'c-taxi': {
    // a car with a roof sign: taxi or private-hire car only
    bg: '#8a6a14',
    paths: [F(CAR), F(rrect(9.6, 3.2, 5.2, 3.2, 0.6)), ...CAR_WHEELS, D('M10.8 4.8h2.8', 1.1)],
  },
  'c-bike': {
    // a motorcycle: motorcycle, lorry, chartered bus or van, and other modes
    bg: '#b8602a',
    paths: [
      F(circle(5.2, 16.8, 3.8) + circle(5.2, 16.8, 1.9)), F(circle(18.8, 16.8, 3.8) + circle(18.8, 16.8, 1.9)),
      F('M3.6 11.4H9.4L10.6 12.6H12.2L14 10.4H17L18.2 12.8L15.4 13.6L13.4 16.8H9.4L7.6 13.4H4.4Z'),
      S('M16.2 9L18.8 16.8M14.8 7.6H17.6', 1.8),
    ],
  },
  'c-none': {
    // a wheel struck through: no transport required
    bg: '#5a5a62',
    paths: [
      T(circle(12, 12, 4.4) + circle(12, 12, 2.2)),
      F(circle(12, 12, 9.8) + circle(12, 12, 7.6)),
      F(poly(rot([[-8.4, -1.2], [8.4, -1.2], [8.4, 1.2], [-8.4, 1.2]], 12, 12, 45))),
    ],
  },
  'c-edu0': {
    // a pencil: no qualification, or primary
    bg: '#7a6a54',
    paths: [
      T(poly(rot([[-2.2, -10.4], [2.2, -10.4], [2.2, -7.8], [-2.2, -7.8]], 12, 12, 45))),
      F(poly(rot([[-2.2, -7.4], [2.2, -7.4], [2.2, 5], [0, 9.6], [-2.2, 5]], 12, 12, 45))),
      D(line(rot([[-2.2, 5], [2.2, 5]], 12, 12, 45)), 1),
    ],
  },
  'c-edu1': {
    // one book: lower secondary or secondary
    bg: '#4a7a9a',
    paths: [
      T('M7.2 20.4h12.4v1.8H7.2Z'),
      F(rrect(5, 1.8, 14.4, 18.8, 1.4) + 'M8.6 5.4h8v2.2h-8Z'),
      D('M7.4 2.4v17.6', 1),
    ],
  },
  'c-edu2': {
    // two books: post-secondary (not tertiary)
    bg: '#5a6a9a',
    paths: [
      T(rrect(3.6, 6.2, 16.8, 6.2, 1.2)),
      F(rrect(2, 13.4, 20, 7.2, 1.2)),
      D('M5.6 7v4.6M4.2 14.4v5.2M6 17h14.6', 1),
    ],
  },
  'c-edu3': {
    // a certificate with a seal and ribbons: polytechnic diploma, professional qualification or other diploma
    bg: '#2f4f8f',
    paths: [
      T(poly([[14.2, 15.6], [16.4, 15.6], [15.6, 22], [14.4, 20.8], [13, 21.8]]) +
        poly([[16.8, 15.6], [19, 15.6], [20.2, 21.8], [18.8, 20.8], [17.6, 22]])),
      F(rrect(1.8, 3, 20.4, 14.6, 1.2) + 'M4.6 6.4h10.8v1.4H4.6Z' + 'M4.6 9.6h7.2v1.4H4.6Z' + 'M4.6 12.8h5.4v1.4H4.6Z' +
        circle(16.6, 12, 3.2) + circle(16.6, 12, 2)),
    ],
  },
  'c-lang-english': { bg: '#3a5a8a', paths: lang(S('M8 14.6L12 5.2L16 14.6M9.5 11.4H14.5', 2)) },
  'c-lang-mandarin': { bg: '#8a3a3a', paths: lang(S('M7.4 7.8H16.6V12.2H7.4Z', 1.8), S('M12 4.6V15.2', 2)) },
  'c-lang-dialects': {
    // 方, as in 方言 (dialect)
    bg: '#8a5a2a',
    paths: lang(S('M12 4.4v1.6M7 7.6H17', 1.8),
      S('M11.2 7.8C11 11.4 9.8 13.6 7.6 15.2M10.8 10.4H15.2C15.2 12.8 15 14.4 14.4 15 13.9 15.4 13.2 15.2 12.6 14.8', 1.8)),
  },
  'c-lang-malay': { bg: '#2f6b4a', paths: lang(S('M7.2 14.6V5.4L12 11L16.8 5.4V14.6', 2)) },
  'c-lang-indian': {
    // அ, the first letter of Tamil
    bg: '#8a4a6a',
    paths: lang(S(circle(10.9, 7.5, 1.3), 1.5),
      S('M11.6 6C13.6 5.8 15 7.2 14.9 9 14.8 11.2 12.8 12.8 10.4 12.8 8.2 12.8 6.4 12.2 6.4 11 6.4 10.6 6.8 10.5 7.4 10.5H17.6M17.6 5V14.2', 1.5)),
  },
  'c-lang-other': { bg: '#5a5a6a', paths: lang(F(circle(7.6, 9.9, 1.5)), F(circle(12, 9.9, 1.5)), F(circle(16.4, 9.9, 1.5))) },

  // ---- advisors (glyphs for the advisor views)
  'a-transport': {
    // a train on its rails
    bg: '#3a5a7a',
    paths: [
      T(rrect(1.2, 19.4, 21.6, 1.6, 0.4) + [2.2, 6.2, 10.2, 14.2, 18.2].map((x) => `M${x} 21h2.2v1.8H${x}Z`).join('')),
      F('M1.6 15.4V7.2a1.6 1.6 0 0 1 1.6-1.6H16.2c3.4 0 5.8 2.8 6.2 6.4l.2 3.4Z' +
        'M3.6 8h3v3.2h-3Z' + 'M8 8h3v3.2H8Z' + 'M12.4 8h3v3.2h-3Z' + 'M17.2 8h1.2c1.4.4 2.4 1.6 2.6 3.2h-3.8Z'),
      F(circle(5.4, 17.4, 1.8)), F(circle(10.4, 17.4, 1.8)), F(circle(17.8, 17.4, 1.8)),
      D('M1.8 13.4h20.6', 1),
    ],
  },
  'a-utilities': {
    // a water tap and a falling drop: power and the four national taps of water
    bg: '#2a5f86',
    paths: [
      T(rrect(1.4, 6, 3, 8.4, 0.6)),
      F('M4.4 8.2H15.6a3.6 3.6 0 0 1 3.6 3.6V14.2H15.4V12.4a.8.8 0 0 0-.8-.8H4.4Z'),
      F('M9 8.2V6h2.4v2.2Z'), F(rrect(6.2, 3.8, 8, 2.2, 1)),
      F(dropAt(17.3, 19.8, 2.1)),
    ],
  },
  'a-trade': {
    // a shipping container, goods going both ways
    bg: '#2fa4b8',
    paths: [
      TS('M19.4 7.6H6.6', 1.6), T(arrowHead(3.6, 7.6, 180, 3, 2.2)),
      S('M4.4 3.2H17.4', 1.6), F(arrowHead(20.4, 3.2, 0, 3, 2.2)),
      F(rrect(1.8, 10.6, 20.4, 11.2, 1) + [4.4, 7.8, 11.2, 14.6, 18].map((x) => `M${x} 12.8h1.4v6.8H${x}Z`).join('')),
    ],
  },
  'a-culture': {
    // a laurel wreath around a flame: culture and faith
    bg: '#c25b9a',
    paths: [T(WREATH), TS(arc(12, 12.6, 9, 126, 234) + arc(12, 12.6, 9, -54, 54), 1), F(tf(FLAME, 0.6, 4.8, 5.65))],
  },

  // ---- wonders
  'w-park': {
    bg: '#2f5a2a',
    paths: [
      T('M1.2 21L9 6.4l3.8 6.2 2.6-3.4L22.8 21Z'),
      D('M7.2 10l1.8 1.2 1.8-1.4', 1.1),
      F(crown(17.8, 12.6, 4.2, 7)), F('M17 16.4h1.6v5.6H17Z'),
    ],
  },
  'w-university': {
    bg: '#2c4a78',
    paths: [
      T('M1.6 22v-8.4l7.4-2.8V22Z' + 'M22.4 22v-8.4L15 10.8V22Z'),
      F('M9.4 22V7.2L12 2.2l2.6 5V22Z' + circle(12, 9.6, 1.4) + 'M11 17.4h2V22h-2Z'),
      D('M3.6 15.6h3M3.6 18.4h3M17.4 15.6h3M17.4 18.4h3', 1.1),
    ],
  },
  'w-landmark': {
    bg: '#6a4a1c',
    paths: [
      T(rrect(3.4, 20.4, 17.2, 2.2, 0.5)),
      F('M10.2 18.8L11 4.2 12 2.2l1 2 .8 14.6Z'),
      F(rrect(6.6, 18.4, 10.8, 2.6, 0.5)),
      D('M12.4 5.2l.5 12.4', 0.9),
    ],
  },

  'w-heritage': {
    // a garden bandstand: the World Heritage Site
    bg: '#3f6a34',
    paths: [
      F(circle(12, 1.8, 1)),
      F('M12 2.4C14.4 5 17.8 7 22 8V9.4H2V8C6.2 7 9.6 5 12 2.4Z'),
      F('M3.6 9.4h1.6v9H3.6Z'), F('M9.2 9.4h1.6v9H9.2Z'), F('M13.2 9.4h1.6v9h-1.6Z'), F('M18.8 9.4h1.6v9h-1.6Z'),
      T('M3.6 14.2h16.8v1.4H3.6Z'),
      F(rrect(1.6, 18.4, 20.8, 3.4, 0.6)),
    ],
  },
  'w-monument': {
    // an inscribed stone: a gazetted national monument
    bg: '#6a4a1c',
    paths: [
      T(rrect(3.2, 19.4, 17.6, 2.8, 0.6)),
      F('M5.6 19.4V8.4A6.4 6 0 0 1 18.4 8.4V19.4Z'),
      D('M8.4 9.6h7.2M8.4 12.6h7.2M8.4 15.6h4.8', 1.1),
    ],
  },
  'w-transport': {
    // a plane over the sea: the airport and the port
    bg: '#3a5a86',
    paths: [TS(wave(1.6, 22.4, 17.6, 1.4, 4) + wave(1.6, 22.4, 21.4, 1.4, 4), 1.8), F(plane(12, 8.2, 0.66, 90))],
  },

  // ---- tile improvements and trade
  't-road': {
    bg: '#6a5434',
    paths: [F('M9.2 2.4h5.6l6.6 19.4H2.6Z'), D('M12 4.2v2.4M12 8.8v3.2M12 14.6v5', 1.5)],
  },
  't-rail': {
    bg: '#4a4a52',
    paths: [
      T('M8.4 4.4h7.2v1.6H8.4Z' + 'M7.4 9h9.2v1.8H7.4Z' + 'M6.2 13.8h11.6v2H6.2Z' + 'M4.8 19h14.4v2.2H4.8Z'),
      S('M9.6 2.4L5 21.8M14.4 2.4L19 21.8', 1.8),
    ],
  },
  't-trade': {
    // a commuter route: two stations joined by an arc, the way the trips run
    bg: '#7a5a24',
    paths: [
      TS('M2.4 21.6h19.2', 1.4),
      S('M5.2 15.4C6.4 6.2 17.6 6.2 18.8 15.4', 2.2),
      F(poly([[10.4, 5.2], [14.2, 7.4], [10.4, 9.6]])),
      F(circle(5.2, 17.6, 3) + circle(5.2, 17.6, 1.2)),
      F(circle(18.8, 17.6, 3) + circle(18.8, 17.6, 1.2)),
    ],
  },

  // ---- faith and hazard lenses
  'l-faith': {
    bg: '#5a3a7a',
    paths: [
      T(circle(12, 7.2, 5.4)),
      F('M12 1.6c.4 2 3 3.4 3 6.2a3 3 0 0 1-6 0c0-1.8 1-3 1.8-3.8 0 1.2.4 2 1 2.2-.3-1.8.1-3.4.2-4.6Z'),
      F(rrect(8.4, 11.6, 7.2, 10.8, 1.2)),
      D('M10.4 12.6v3.4', 1.1),
    ],
  },
  'l-faith-tradition': {
    bg: '#5a3a7a',
    paths: [
      F('M12 12V1.8a10.2 10.2 0 0 1 8.83 15.3Z'),
      T('M12 12l8.83 5.1A10.2 10.2 0 0 1 3.17 17.1Z'),
      F('M12 12L3.17 17.1A10.2 10.2 0 0 1 12 1.8Z'),
      D('M12 12V1.8M12 12l8.83 5.1M12 12L3.17 17.1', 1.4),
    ],
  },
  'l-amenities': {
    bg: '#8a3a4a',
    paths: [
      F('M12 21.4C5 16.6 1.6 12.6 1.6 8.4a5.3 5.3 0 0 1 10.4-1.6 5.3 5.3 0 0 1 10.4 1.6c0 4.2-3.4 8.2-10.4 13Z'),
      D('M8 11.4q4 3.6 8 0', 1.4), D(circle(8.6, 8, 0.4) + circle(15.4, 8, 0.4), 1.2),
    ],
  },
  'l-disasters': {
    bg: '#5a4a6a',
    paths: [
      T(poly([[12.8, 12.6], [8.4, 18.2], [11.2, 18.2], [10, 22.8], [15.8, 16], [12.8, 16], [14.2, 12.6]])),
      F('M6.4 14.4a4.4 4.4 0 0 1-.6-8.8A6 6 0 0 1 17.2 4.6a4.7 4.7 0 0 1 .8 9.8Z'),
      D('M6.2 11.2h11', 1),
    ],
  },
  // lens groups (ui/lenses.js and ui/pedia.js look up `g-<group id>`)
  'g-faith': {
    bg: '#5a3a7a',
    paths: [
      // a generic meeting house: steps, a peaked roof, a round window; no single tradition's symbol
      T(rrect(2.4, 19.6, 19.2, 2.6, 0.6)),
      F('M3.6 19.6V10.4L12 3l8.4 7.4v9.2h-5.6v-4.8a2.8 2.8 0 0 0-5.6 0v4.8Z' + circle(12, 9.6, 1.7)),
      D('M12 3V1.2', 1.4),
    ],
  },
  'g-hazards': {
    bg: '#5a4a6a',
    paths: [
      // Singapore's hazards: a rain cloud over floodwater (the dengue lens has its own mosquito)
      F(circle(8.2, 9.4, 3.6)), F(circle(13.4, 7.4, 4.8)), F(circle(17.6, 10.2, 3.2)),
      F(rrect(4.6, 9.4, 16.2, 4.4, 2.2)),
      T('M7.6 15.4L6.2 18.2A1.6 1.6 0 1 0 9 18.2Z' + 'M12.4 15.4L11 18.2A1.6 1.6 0 1 0 13.8 18.2Z' +
        'M17.2 15.4L15.8 18.2A1.6 1.6 0 1 0 18.6 18.2Z'),
      S(wave(2, 22, 22, 1.2, 4), 1.8),
    ],
  },

  // ---- government
  'l-constituency': {
    // a map sheet cut into three areas by slanted borders, one of them toned
    bg: '#5a5648',
    paths: [
      F(poly([[2.8, 2], [12.4, 2], [10.6, 11.2], [2, 13], [2, 2.8]])),
      T(poly([[14.4, 2], [21.2, 2], [22, 2.8], [22, 21.2], [21.2, 22], [15.8, 22], [12.4, 12.2]])),
      F(poly([[2, 15], [10.6, 13.2], [13.8, 22], [2.8, 22], [2, 21.2]])),
    ],
  },
  'g-government': {
    bg: '#5a5648',
    paths: [
      // a plain hall: a shallow roof, a lintel, a row of columns and steps; no crest, flag or ballot
      T(rrect(2.4, 19.4, 19.2, 1.6, 0.4) + rrect(1.2, 21.4, 21.6, 1.4, 0.4)),
      F(poly([[1.4, 8.6], [12, 3], [22.6, 8.6]])),
      F(rrect(2.6, 9.6, 18.8, 1.8, 0.4)),
      F([3.3, 8.3, 13.3, 18.3].map((x) => `M${x} 12.4h2.4v6H${x}Z`).join('')),
    ],
  },
};

// Aliases: id variants used by data files or other modules.
export const ALIASES = {
  'l-people': 'pop',
  'l-density': 'pop',
  'l-degree': 'l-degrees',
  'l-bachelors': 'l-degrees',
  'l-homeowner': 'l-homeownership',
  'l-foreign_born': 'l-foreign-born',
  'l-farmland': 'd-farmland', // farmland land cover (Almanac, City View): Singapore's farms, not a barn
  // lenses.json lens ids, for code that looks icons up as `l-<lens id>`
  'l-green': 'l-forest',
  'l-hdb_price': 'l-home',
  'l-private_price': 'l-private-price',
  'l-no_religion': 'l-no-religion',
  'l-worship': 'l-faith',
  'r-coal': 'r-coal_mine',
  'r-coal-mine': 'r-coal_mine',
  'r-coal-plant': 'r-coal_plant',
  'r-gas-plant': 'r-gas_plant',
  'r-pumped-storage': 'r-pumped_storage',
  'r-lead-zinc': 'r-lead_zinc',
  'r-rare-earths': 'r-rare_earths',
  'r-power-plant': 'r-power_plant',
  'r-lng-terminal': 'r-lng_terminal',
  'r-waste-to-energy': 'r-waste_to_energy',
  'r-data-centre': 'r-data_centre',
  'r-fish-farm': 'r-fish_farm',
  people: 'pop',
  book: 'pedia',
  map: 'terrain',
  emblem: 'brand',
  // industries reusing an existing glyph (same choices as banners.js INDUSTRY_ICON)
  'i-agriculture': 'y-food',
  'i-mining': 'r-coal_mine',
  'i-real_estate': 'l-home',
  'i-education': 'l-degrees',
  'i-arts': 'y-culture',
  'i-real-estate': 'l-home',
  'i-public-admin': 'i-public_admin',
  'i-public-admin-education': 'i-public_admin_education',
  // map-art ids that reuse a glyph
  't-port': 'd-seaport',
  't-airport': 'd-airport',
  't-station': 'l-mrt',
  'd-harbor': 'd-seaport', // ext/layers' ports-and-airports switch
  'w-natural': 'w-park',
  'w-culture': 'l-hawker', // hawker culture (UNESCO intangible heritage)
  'l-faith_tradition': 'l-faith-tradition',
  // districts.json ids as written there, with underscores
  'd-business_park': 'd-business-park',
  'd-civic_arts': 'd-civic-arts',
  'b-airport_town': 'b-airport-town',
  'b-water_catchment': 'b-water-catchment',
  'b-port_town': 'b-port-town',
  'b-factory_town': 'b-factory-town',
  'b-campus_town': 'b-campus-town',
  'b-new_town': 'b-new-town',
  'b-heartland_town': 'b-heartland-town',
  'b-garden_suburb': 'b-garden-suburb',
  'b-city_centre': 'b-city-centre',
  // citizens.json categories that share a lens glyph, and its category keys
  'c-transit': 'l-mrt',
  'c-rail': 'l-mrt',
  'c-car': 'l-car',
  'c-elder': 'l-elderly',
  'c-edu4': 'l-degrees',
  'c-rail_bus': 'c-rail-bus',
  'c-professional': 'c-scholar',
  'c-associate': 'c-engineer',
  // advisors under their usaciv ids
  'a-energy': 'a-utilities',
  'a-commerce': 'a-trade',
};

export const ICONS = { ...RAW };
for (const [a, t] of Object.entries(ALIASES)) ICONS[a] = RAW[t];

const resolve = (id) => (RAW[id] ? id : ALIASES[id] && RAW[ALIASES[id]] ? ALIASES[id] : null);

export function hasIcon(id) {
  return resolve(id) !== null;
}

// ---------------------------------------------------------------- SVG
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/** Paths of an icon in paint order: tone, main, detail (each group keeps its authored order). */
const layer = (p) => (p.tone ? 0 : p.detail ? 2 : 1);
const ordered = (paths) => [...paths].sort((a, b) => layer(a) - layer(b));
const TONE_ALPHA = 0.55;

export function svgIcon(id, { size = 18, title = '' } = {}) {
  const key = resolve(id);
  const icon = key ? RAW[key] : null;
  const a11y = title ? `role="img" aria-label="${esc(title)}"` : 'role="img" aria-hidden="true" focusable="false"';
  const head = `<svg class="icon icon-${esc(id)}" ${a11y} width="${size}" height="${size}" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" style="vertical-align:middle;flex:none">`;
  const t = title ? `<title>${esc(title)}</title>` : '';
  if (!icon) return `${head}${t}</svg>`;
  // Detail lines are hairlines at DOM sizes; below 16px they only add mud, so leave them out.
  const body = ordered(icon.paths).filter((p) => !(p.detail && size < 16)).map((p) => {
    const op = p.tone ? ` opacity="${TONE_ALPHA}"` : '';
    if (p.detail) {
      return `<path d="${p.d}" fill="none" stroke="#000" stroke-opacity=".38" stroke-width="${p.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
    if (p.stroke) {
      return `<path d="${p.d}" fill="none" stroke="${p.stroke}" stroke-width="${p.width ?? 2}" stroke-linecap="round" stroke-linejoin="round"${op}/>`;
    }
    return `<path d="${p.d}" fill="${p.fill ?? 'currentColor'}" fill-rule="evenodd"${op}/>`;
  }).join('');
  return `${head}${t}${body}</svg>`;
}

// ---------------------------------------------------------------- colour helpers
const TAU = Math.PI * 2;

/** '#rgb' | '#rrggbb' | 'rgb(a)(r,g,b[,a])' -> [r,g,b] or null. */
function parseColor(c) {
  if (Array.isArray(c)) return c;
  if (typeof c !== 'string') return null;
  let m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h.split('').map((ch) => ch + ch).join('');
    const n = parseInt(h, 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(c.trim());
  return m ? [+m[1], +m[2], +m[3]] : null;
}

function luminance(c) {
  const rgb = parseColor(c);
  if (!rgb) return 0;
  const lin = (v) => { v /= 255; return v <= 0.04 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

/** k > 0 lightens toward white, k < 0 darkens toward black. */
const shade = (c, k) => (k >= 0 ? c.map((v) => v + (255 - v) * k) : c.map((v) => v * (1 + k)));
const rgba = (c, a = 1) => (a >= 1 ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})` : `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`);

const GLYPH_LIGHT = '#f8f0d8';
const GLYPH_DARK = '#1c1710';
const DEFAULT_BG = '#24384f';
const DEFAULT_RING = '#c9a45c';

// ---------------------------------------------------------------- canvas painting
const compiledCache = new Map();
function compiled(key) {
  let c = compiledCache.get(key);
  if (!c) {
    c = ordered(RAW[key].paths).map((p) => ({ ...p, p2d: new Path2D(p.d) }));
    compiledCache.set(key, c);
  }
  return c;
}

/**
 * Paint the bare glyph of `key` in a gs x gs box centred at (x, y).
 * g: {color, ink, shadowColor, shadowOff (px), halo (px blur, 0 = none)}
 */
function paintGlyph(c, key, x, y, gs, g) {
  const k = gs / 24;
  const paths = compiled(key);
  const rgb = parseColor(g.color);
  c.save();
  c.translate(x - gs / 2, y - gs / 2);
  c.scale(k, k);
  c.lineCap = 'round';
  c.lineJoin = 'round';

  const pass = (fill, { tone = true, main = true } = {}) => {
    for (const p of paths) {
      if (p.detail || (p.tone && !tone) || (!p.tone && !main)) continue;
      c.globalAlpha = p.tone && fill === null ? TONE_ALPHA : 1;
      const style = fill ?? (p.tone ? toneFill : mainFill);
      if (p.stroke) {
        c.strokeStyle = style;
        c.lineWidth = p.width ?? 2;
        c.stroke(p.p2d);
      } else {
        c.fillStyle = fill ?? (p.fill && p.fill !== 'currentColor' ? p.fill : style);
        c.fill(p.p2d, 'evenodd');
      }
    }
    c.globalAlpha = 1;
  };

  // Top-lit gradient on the glyph: a touch brighter at the top, a touch deeper at the foot.
  let mainFill = g.color, toneFill = g.color;
  if (rgb && gs >= 11 && !g.flat) {
    const lg = c.createLinearGradient(0, 1, 0, 23);
    lg.addColorStop(0, rgba(shade(rgb, 0.3)));
    lg.addColorStop(0.55, rgba(rgb));
    lg.addColorStop(1, rgba(shade(rgb, -0.16)));
    mainFill = toneFill = lg;
  }

  // Drop shadow: the main silhouette in an opaque dark tone, offset down-right (opaque so overlaps don't stack).
  if (g.shadowColor && g.shadowOff > 0) {
    c.save();
    c.translate(g.shadowOff / k, g.shadowOff * 1.3 / k);
    pass(g.shadowColor, { tone: false });
    c.restore();
  }
  if (g.halo > 0) {
    c.shadowColor = 'rgba(0,0,0,0.85)';
    c.shadowBlur = g.halo;
  }
  pass(null);
  c.shadowColor = 'transparent';
  c.shadowBlur = 0;

  // Engraved details (skipped when the glyph is too small to resolve them).
  if (gs >= 10 && g.ink) {
    c.strokeStyle = g.ink;
    for (const p of paths) {
      if (!p.detail) continue;
      c.lineWidth = Math.max(p.width, 0.9 * 24 / Math.max(gs, 1)); // never thinner than ~0.9 device px
      c.stroke(p.p2d);
    }
  }
  c.restore();
}

/** Bevelled metal medallion with the glyph. Draws directly into c, centred at (x, y). */
function paintMedallion(c, key, x, y, size, o) {
  const r = size / 2;
  const bgRGB = parseColor(o.bg || RAW[key].bg || DEFAULT_BG) || parseColor(DEFAULT_BG);
  // Bright type colours are deepened so a cream glyph always reads; the highlight keeps the original hue.
  const face = luminance(bgRGB) > 0.3 ? shade(bgRGB, -0.32) : bgRGB;
  const ring = parseColor(o.ring || DEFAULT_RING) || parseColor(DEFAULT_RING);
  if (size < 15) {
    paintSmallMedallion(c, key, x, y, size, bgRGB, face, ring, o);
    return;
  }
  const rimW = size * 0.105;

  // soft cast shadow
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.55)';
  c.shadowBlur = Math.max(1.5, size * 0.12);
  c.shadowOffsetY = Math.max(0.6, size * 0.05);
  c.beginPath();
  c.arc(x, y, r - 0.4, 0, TAU);
  c.fillStyle = rgba(shade(ring, -0.8));
  c.fill();
  c.restore();

  // metal rim, lit from the upper left
  const rg = c.createLinearGradient(x - r, y - r, x + r * 0.8, y + r);
  rg.addColorStop(0, rgba(shade(ring, 0.6)));
  rg.addColorStop(0.4, rgba(ring));
  rg.addColorStop(1, rgba(shade(ring, -0.55)));
  c.beginPath();
  c.arc(x, y, r - Math.max(0.55, size * 0.035), 0, TAU);
  c.fillStyle = rg;
  c.fill();

  // inner bevel: the face sits in a recess, so its edge is dark at the top-left and lit at the bottom-right
  const ri = r - rimW;
  const bg2 = c.createLinearGradient(x - ri, y - ri, x + ri, y + ri);
  bg2.addColorStop(0, rgba(shade(ring, -0.7)));
  bg2.addColorStop(1, rgba(shade(ring, 0.35)));
  c.beginPath();
  c.arc(x, y, ri, 0, TAU);
  c.fillStyle = bg2;
  c.fill();

  // face: radial gradient in the type colour, light falling from the upper left
  const rf = ri - Math.max(0.55, size * 0.03);
  const fg = c.createRadialGradient(x - rf * 0.35, y - rf * 0.45, rf * 0.05, x, y, rf * 1.08);
  fg.addColorStop(0, rgba(shade(bgRGB, 0.18)));
  fg.addColorStop(0.5, rgba(face));
  fg.addColorStop(1, rgba(shade(face, -0.45)));
  c.beginPath();
  c.arc(x, y, rf, 0, TAU);
  c.fillStyle = fg;
  c.fill();

  const color = o.color || (luminance(face) > 0.36 ? GLYPH_DARK : GLYPH_LIGHT);
  const lightGlyph = luminance(color) > 0.3;
  const gs = size * (size < 20 ? 0.64 : 0.6); // a slightly bigger glyph where the rim takes a bigger share
  paintGlyph(c, key, x, y, gs, {
    color,
    ink: lightGlyph ? rgba(shade(face, -0.35), 0.8) : 'rgba(255,255,255,0.45)',
    shadowColor: size >= 12 ? rgba(shade(face, -0.7)) : null,
    shadowOff: Math.max(0.45, size * 0.03),
    halo: 0,
  });

  // glass sheen across the upper face
  c.save();
  c.beginPath();
  c.arc(x, y, rf, 0, TAU);
  c.clip();
  const sg = c.createLinearGradient(0, y - rf, 0, y);
  sg.addColorStop(0, 'rgba(255,255,255,0.22)');
  sg.addColorStop(1, 'rgba(255,255,255,0)');
  c.beginPath();
  c.ellipse(x - rf * 0.12, y - rf * 0.52, rf * 0.92, rf * 0.58, 0, 0, TAU);
  c.fillStyle = sg;
  c.fill();
  c.restore();
  // specular glint on the rim
  c.beginPath();
  c.arc(x, y, r - rimW * 0.55, Math.PI * 1.1, Math.PI * 1.42);
  c.strokeStyle = 'rgba(255,252,235,0.8)';
  c.lineWidth = Math.max(0.7, size * 0.032);
  c.lineCap = 'round';
  c.stroke();

  // value pips: up to 5 studs along the bottom of the rim, the first `pips` of them lit
  const pips = Math.max(0, Math.min(5, Math.round(o.pips || 0)));
  if (pips > 0 && size >= 16) {
    const pr = Math.max(0.9, size * 0.045), rr = r - rimW * 0.5;
    for (let i = 0; i < 5; i++) {
      const a = Math.PI / 2 + (i - 2) * 0.36;
      const px = x - Math.cos(a) * rr, py = y + Math.sin(a) * rr; // left to right
      c.beginPath();
      c.arc(px, py, pr, 0, TAU);
      c.fillStyle = i < pips ? '#fff1b0' : rgba(shade(ring, -0.6));
      c.fill();
      c.lineWidth = Math.max(0.5, pr * 0.45);
      c.strokeStyle = 'rgba(30,20,6,0.85)';
      c.stroke();
    }
  }
}

/**
 * Medallions under 15px: the full bevel, sheen and engraving turn to mush at that size, so this is a filled disk
 * with a thin metal rim and a large, flat, single-colour glyph (tone parts kept, details dropped), clipped to the face.
 */
function paintSmallMedallion(c, key, x, y, size, bgRGB, face, ring, o) {
  const r = size / 2;
  const rimW = Math.max(1, size * 0.075);
  c.save();
  c.shadowColor = 'rgba(0,0,0,0.6)';
  c.shadowBlur = 1.2;
  c.shadowOffsetY = 0.6;
  c.beginPath();
  c.arc(x, y, r - 0.3, 0, TAU);
  const rg = c.createLinearGradient(x - r, y - r, x + r * 0.7, y + r);
  rg.addColorStop(0, rgba(shade(ring, 0.5)));
  rg.addColorStop(0.5, rgba(ring));
  rg.addColorStop(1, rgba(shade(ring, -0.55)));
  c.fillStyle = rg;
  c.fill();
  c.restore();

  const rf = r - 0.3 - rimW;
  const fg = c.createLinearGradient(0, y - rf, 0, y + rf);
  fg.addColorStop(0, rgba(shade(bgRGB, 0.1)));
  fg.addColorStop(0.5, rgba(face));
  fg.addColorStop(1, rgba(shade(face, -0.35)));
  c.beginPath();
  c.arc(x, y, rf, 0, TAU);
  c.fillStyle = fg;
  c.fill();
  c.lineWidth = 0.6;
  c.strokeStyle = 'rgba(0,0,0,0.55)';
  c.stroke();

  const color = o.color || (luminance(face) > 0.36 ? GLYPH_DARK : GLYPH_LIGHT);
  c.save();
  c.beginPath();
  c.arc(x, y, rf, 0, TAU);
  c.clip();
  paintGlyph(c, key, x, y, size * 0.72, {
    color,
    flat: true,
    ink: null,
    shadowColor: luminance(color) > 0.3 ? rgba(shade(face, -0.75)) : null,
    shadowOff: 0.5,
    halo: 0,
  });
  c.restore();
}

function paintIcon(c, key, x, y, size, o) {
  if (o.medallion) {
    paintMedallion(c, key, x, y, size, o);
    return;
  }
  const color = o.color || GLYPH_LIGHT;
  paintGlyph(c, key, x, y, size, {
    color,
    ink: luminance(color) > 0.3 ? 'rgba(0,0,0,0.42)' : 'rgba(255,255,255,0.4)',
    shadowColor: null,
    shadowOff: 0,
    halo: o.shadow ? Math.max(2, size * 0.15) : 0,
  });
}

// ---------------------------------------------------------------- sprite cache
// Every (icon, size, device scale, colours, options) combination is painted once into an offscreen canvas and
// then blitted with drawImage, so a map full of medallions costs one image draw each.
const SPRITE_MAX = 1200;
const sprites = new Map(); // key -> {canvas, logical}

function newCanvas(w, h) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  if (typeof document !== 'undefined') {
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    return cv;
  }
  return null;
}

function sprite(key, size, scale, o) {
  const id = `${key}|${size}|${scale}|${o.medallion ? 1 : 0}|${o.shadow ? 1 : 0}|${o.bg || ''}|${o.ring || ''}|${o.color || ''}|${o.pips || 0}`;
  let sp = sprites.get(id);
  if (sp) {
    sprites.delete(id); // LRU: move to the end
    sprites.set(id, sp);
    return sp;
  }
  const pad = Math.ceil(o.medallion ? size * 0.14 + 2 : o.shadow ? size * 0.18 + 2 : 1);
  const logical = size + pad * 2;
  const px = Math.max(1, Math.ceil(logical * scale));
  const canvas = newCanvas(px, px);
  const c = canvas && canvas.getContext('2d');
  if (!c) return null;
  c.scale(px / logical, px / logical);
  paintIcon(c, key, logical / 2, logical / 2, size, o);
  sp = { canvas, logical };
  sprites.set(id, sp);
  if (sprites.size > SPRITE_MAX) sprites.delete(sprites.keys().next().value);
  return sp;
}

/** Drop every cached sprite (e.g. after changing the art at runtime). */
export function clearIconCache() {
  sprites.clear();
}

/**
 * Draw an icon centred at (x, y), `size` px across (in the context's current units).
 * opts: medallion (default true), bg (face colour), ring (rim metal colour), color (glyph colour; auto-contrasts
 *       with the face when omitted), shadow (soft halo when medallion is false, default true),
 *       pips (0..5: lit value studs along the bottom of the rim; medallions of 16px and up).
 * Medallions under 15px switch to a simpler filled disk with a thin rim and a large flat glyph, so they stay legible.
 * Returns false when the id is unknown.
 */
export function drawIcon(ctx, id, x, y, size, opts = {}) {
  const key = resolve(id);
  if (!key || !(size > 0)) return !!key;
  const o = {
    medallion: opts.medallion ?? true,
    shadow: opts.shadow ?? true,
    bg: opts.bg || RAW[key].bg || DEFAULT_BG,
    ring: opts.ring || DEFAULT_RING,
    color: opts.color || '',
    pips: opts.pips || 0,
  };
  const t = typeof ctx.getTransform === 'function' ? ctx.getTransform() : null;
  const scale = t ? Math.hypot(t.a, t.b) || 1 : 1;
  const sizeB = Math.max(4, Math.round(size * 2) / 2);
  const scaleB = Math.max(0.25, Math.round(scale * 4) / 4);
  const sp = sizeB * scaleB <= 256 ? sprite(key, sizeB, scaleB, o) : null;
  if (!sp) {
    paintIcon(ctx, key, x, y, size, o); // huge or no offscreen canvas: paint directly
    return true;
  }
  let dx = x - sp.logical / 2, dy = y - sp.logical / 2;
  if (t && t.b === 0 && t.c === 0 && t.a > 0 && t.d > 0) {
    // snap to the device pixel grid so the sprite stays crisp
    dx = (Math.round(t.a * dx + t.e) - t.e) / t.a;
    dy = (Math.round(t.d * dy + t.f) - t.f) / t.d;
  }
  ctx.drawImage(sp.canvas, dx, dy, sp.logical, sp.logical);
  return true;
}

/** Ids of all drawable icons (canonical + aliases). */
export const ICON_IDS = Object.keys(ICONS);
