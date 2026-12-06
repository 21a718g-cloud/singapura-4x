// Town banners (cities.json rows: Singapore's 55 planning areas), drawn in screen space with greedy de-cluttering
// (the selected town first, then the capital, then the most populous towns win).
//
//   ┌────────────┬────────────────────────────┬───┐
//   │ 296K ▲▲   ›  TAMPINES          +13.9%     │ ⚙ │   upper tier: bevelled bronze frame, region-coloured cap with
//   └────────────┴────────────────────────────┴───┘   the residents (SingStat, June 2026) and a growth chevron
//      └─ 🍚 87 · ⚙ 186 · 💰 84.2K · 🔬 ≥12.7K · 🎭 0 ─┘   (2020 → 2026: ▲, ▲▲, ▼, ▼▼ or ◆ flat; none where cities.json
//                        ▾                               has no growth), the name in small caps (★ for the capital),
//                                                        the residents' most over-represented industry (GHS 2025
//                                                        `jobs`) as a medallion
//        ╭──────────────╮                                lower tier (zoomed in, big towns only): the five yields in
//        │HEARTLAND TOWN│                                nation.json's units: stalls, ha (one decimal below 10),
//                                                        workers, students, sites; "–" where the value is null (no
//                                                        data, never 0), ≈ before an estimate and ≥ before a lower
//                                                        bound (the row's `estimated` / `lower_bound` paths)
//   town-type tab: on banners that show the yield row, when state.cityBadges has one (see cityBadgeMap: districts.json
//   badges, which the City View extension loads once the map is zoomed in that far; without the file there is no tab)
//
// De-cluttering: the selected and hovered towns and the capital go first, then towns by population, down to a
// population floor that falls with zoom (popFloor: Singapore's towns are 2-5 km apart, so the whole-island view shows
// only the largest) and a count budget that scales with the screen area. Only the biggest few towns in view (plus the
// selected and hovered ones) get the yield tier. Plates keep a margin from each other, so they never sit edge to
// edge. state.bannerFocus fades every other banner (see drawBanners).
//
// Each banner is painted once into an offscreen sprite (per town, layout, selection and device scale) and then
// blitted, so panning costs one drawImage per banner.
import { css, luminance, shade } from "../color.js";
import { drawIcon, hasIcon } from "../icons.js";
import { popShort, yieldValue, mark, signed, NO_DATA } from "../format.js";
import { isCapital } from "../world.js";
import { cityIsDot, townCentreShown } from "./art/city.js";

const SERIF = '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
const SANS = "-apple-system, system-ui, sans-serif";

// Two layouts: the full plate, and a compact one for the island view where plates crowd each other.
const LAYOUTS = {
  full: {
    name: "full", h: 22, bigPx: 12.5, big: `600 12.5px ${SERIF}`, small: `600 9.6px ${SERIF}`, pop: `700 10.5px ${SANS}`,
    capMin: 32, spec: 18, star: 10, chev: 7, yieldH: 17, yieldIcon: 12, yieldFont: `600 10px ${SANS}`, yieldGap: 13,
  },
  compact: {
    name: "compact", h: 18, bigPx: 11, big: `600 11px ${SERIF}`, small: `600 8.4px ${SERIF}`, pop: `700 9.5px ${SANS}`,
    capMin: 27, spec: 14, star: 8.5, chev: 6, yieldH: 15, yieldIcon: 11, yieldFont: `600 9px ${SANS}`, yieldGap: 11,
  },
};
const POINTER = 4; // height of the little pointer under the banner
const TAB_H = 11; // the city-type tab above the plate (its foot tucks under the plate's top rim)
const TAB_FONT = `700 7.6px ${SANS}`;
const PAD = 6; // sprite margin for the shadow and the selection glow
// cities.json `growth` spans six years (growth_years 2020 → 2026; the nation grew 4.6%): under ±1% reads as flat, ±10%
// or more as fast (a double chevron).
const GROWTH_FLAT = 0.01;
const GROWTH_FAST = 0.1;

// De-cluttering
const TIER_MAX = 7; // yield tiers for at most this many cities in view (plus the selected and hovered ones)...
const TIER_AREA = 250000; // ...and one per this many square px of screen, so a laptop gets about five
const GAP_X = 5, GAP_Y = 4; // collision margin on each side, so placed plates stay 10px / 8px apart
const EDGE = 8; // plates of on-screen cities stay this far inside the screen edges
const FOCUS_FADE = 0.35; // alpha of the other banners while state.bannerFocus is set

// Frame metals: [top, middle, bottom]
const BRONZE = ["#ecd08a", "#a8833f", "#4f3a1b"];
const GOLD = ["#fff4c4", "#e6bd55", "#8d6418"];
const INK = "rgba(6,8,12,0.75)";

// Industry → icon (+ medallion colour) for the "most specialised industry" badge: the 15 GHS 2025 industries of
// nation.json `industries`, counted where residents live (cities.json `jobs`). An `i-<industry>` icon from icons.js
// wins when one exists; the others use the glyph listed here, and an industry with no fitting glyph is skipped.
const INDUSTRY_ICON = {
  manufacturing: ["y-production", "#8a5426"], construction: ["y-production", "#8a5426"],
  trade: ["i-retail", "#7a6420"], transportation: ["i-transportation", "#2a5f86"],
  accommodation: ["i-accommodation", "#5b3a7e"], information: ["y-science", "#25557e"], finance: ["y-gold", "#7a6420"],
  real_estate: ["l-home", "#6b4a2f"], professional: ["y-science", "#25557e"], admin: ["i-admin", "#4a5a6e"],
  public_admin_education: ["i-public_admin", "#2a3f7a"], health: ["i-health", "#2f6a55"], arts: ["y-culture", "#5b3a7e"],
  other: ["i-other", "#4a5a6e"],
};
// "others" is SingStat's residual group (agriculture, fishing, quarrying, utilities, sewerage and waste): never a
// town's speciality.
const NOT_A_SPECIALTY = new Set(["others"]);
const MIN_SHARE = 0.02; // an industry must hold at least 2% of a town's employed residents to count as its specialty

const nationShares = new WeakMap(); // nation object -> {industry: share}
function sharesOf(jobs) {
  if (!jobs) return null;
  let tot = 0;
  for (const v of Object.values(jobs)) if (Number.isFinite(v)) tot += v;
  if (!(tot > 0)) return null;
  const out = {};
  for (const [k, v] of Object.entries(jobs)) if (Number.isFinite(v)) out[k] = v / tot;
  return out;
}

/** The town's most over-represented industry by location quotient vs the nation: {key, lq, icon, bg} or null (also
 *  for the 25 towns inside the Census's "Others", whose `jobs` is null). */
export function specialty(city, nation) {
  const nj = nation?.nation?.jobs ?? nation?.jobs;
  if (!nj || !city.jobs) return null;
  let ns = nationShares.get(nj);
  if (ns === undefined) {
    ns = sharesOf(nj);
    nationShares.set(nj, ns);
  }
  const cs = sharesOf(city.jobs);
  if (!ns || !cs) return null;
  let best = null;
  for (const [k, share] of Object.entries(cs)) {
    if (share < MIN_SHARE || !(ns[k] > 0) || NOT_A_SPECIALTY.has(k)) continue;
    const icon = hasIcon(`i-${k}`) ? [`i-${k}`, INDUSTRY_ICON[k]?.[1] || "#3a4a5e"] : INDUSTRY_ICON[k];
    if (!icon || !hasIcon(icon[0])) continue;
    const lq = share / ns[k];
    if (!best || lq > best.lq) best = { key: k, lq, icon: icon[0], bg: icon[1] };
  }
  return best && best.lq >= 1.15 ? best : null;
}

/** city.growth as a signed fraction (cities.json: 2020 → 2026; it may exceed 1), or {rate|value}; null when absent
 *  (19 towns under 1,000 residents in 2020 have none). */
function growthOf(city) {
  let g = city.growth;
  if (g && typeof g === "object") g = g.rate ?? g.value;
  return Number.isFinite(g) ? g : null;
}

/** A yield as the banner prints it: "87", "2.7" (ha below 10), "84.2K", "–" for null (no data), with "≈" before an
 *  estimated value and "≥" before a lower bound (the row's `estimated` / `lower_bound` paths, e.g. yields.science). */
function yieldText(city, yd) {
  const t = yieldValue(yd, city.yields?.[yd.key]);
  const m = t === NO_DATA ? "" : mark(city, `yields.${yd.key}`);
  return m + t;
}

// --- measuring ------------------------------------------------------------------------------------------------------

/** Split a name into small-caps runs: capitals, digits and punctuation full size, lower case as small capitals. */
function smallCapRuns(name) {
  const runs = [];
  for (const ch of name) {
    const last = runs[runs.length - 1];
    const letter = ch.toLowerCase() !== ch.toUpperCase();
    // spaces and punctuation stay with the run they follow, so a run boundary never falls on a space
    const big = letter ? ch === ch.toUpperCase() : last ? last.big : true;
    if (last && last.big === big) last.t += big ? ch : ch.toUpperCase();
    else runs.push({ t: big ? ch : ch.toUpperCase(), big });
  }
  return runs;
}

const metrics = new Map(); // `${city.id}|${layout}` -> measured layout (fonts are fixed, so measure once)

function measure(ctx, city, yields, nation, L) {
  const key = `${city.id}|${L.name}`;
  let m = metrics.get(key);
  if (m && m.nation === nation && m.yields === yields && m.cityRef === city.name + city.population) return m;
  ctx.save();
  const runs = smallCapRuns(city.name);
  let nameW = 0;
  for (const r of runs) {
    ctx.font = r.big ? L.big : L.small;
    r.w = ctx.measureText(r.t).width;
    nameW += r.w;
  }
  const capital = isCapital(city);
  if (capital) nameW += L.star + 3;
  ctx.font = L.pop;
  const pop = popShort(city.population); // SingStat's residents; a town with none prints "0" (SingStat's "-")
  const popW = ctx.measureText(pop).width;
  const growth = growthOf(city);
  const chevW = growth == null ? 0 : L.chev + 3;
  const capW = Math.ceil(Math.max(L.capMin, popW + chevW + 14));
  ctx.font = L.yieldFont;
  const parts = (yields || []).map((yd) => {
    const t = yieldText(city, yd);
    return { yd, t, w: ctx.measureText(t).width };
  });
  const yieldsW = parts.reduce((a, p) => a + L.yieldIcon + 2 + p.w + L.yieldGap, 0) - L.yieldGap;
  const growthTxt = growth == null ? "" : signed(growth);
  const growthW = growthTxt ? ctx.measureText(growthTxt).width : 0;
  ctx.restore();
  const spec = specialty(city, nation);
  const specW = spec ? L.spec + 3 : 0;
  const plateW = capW + 8 + nameW + 8 + specW;
  const tierW = parts.length ? Math.ceil(yieldsW + 18) : 0;
  m = {
    runs, nameW, capital, pop, popW, chevW, capW, parts, yieldsW, tierW, spec, specW, plateW,
    growth, growthTxt, growthW, nation, yields, cityRef: city.name + city.population,
  };
  metrics.set(key, m);
  return m;
}

// --- painting -------------------------------------------------------------------------------------------------------

function roundRect(ctx, x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function vGrad(ctx, y0, y1, stops) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
  return g;
}

/** A bevelled frame: metal rim (top-lit), dark inner well. Returns the inner rect [x, y, w, h, r]. */
function bevelFrame(ctx, x, y, w, h, r, metal, well) {
  roundRect(ctx, x, y, w, h, r);
  ctx.fillStyle = vGrad(ctx, y, y + h, metal);
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = INK;
  roundRect(ctx, x - 0.5, y - 0.5, w + 1, h + 1, r + 0.5);
  ctx.stroke();
  const b = 1.6;
  const inner = [x + b, y + b, w - 2 * b, h - 2 * b, Math.max(1, r - b)];
  roundRect(ctx, ...inner);
  ctx.fillStyle = vGrad(ctx, inner[1], inner[1] + inner[3], well);
  ctx.fill();
  // recess: a dark line under the top rim and a faint light one above the bottom rim
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = "rgba(0,0,0,0.55)";
  ctx.beginPath();
  ctx.moveTo(inner[0] + inner[4], inner[1] + 0.4);
  ctx.lineTo(inner[0] + inner[2] - inner[4], inner[1] + 0.4);
  ctx.stroke();
  ctx.strokeStyle = "rgba(255,235,190,0.12)";
  ctx.beginPath();
  ctx.moveTo(inner[0] + inner[4], inner[1] + inner[3] - 0.4);
  ctx.lineTo(inner[0] + inner[2] - inner[4], inner[1] + inner[3] - 0.4);
  ctx.stroke();
  return inner;
}

function star(ctx, cx, cy, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? r * 0.45 : r;
    ctx[i ? "lineTo" : "moveTo"](cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  ctx.closePath();
}

/**
 * Growth mark centred at (cx, cy), s px wide: one chevron up or down, two when growth is fast, a small diamond
 * when it is flat. Filled in green / red / parchment with a dark outline so it reads on any region colour.
 */
function growthMark(ctx, cx, cy, s, g) {
  const flat = Math.abs(g) < GROWTH_FLAT;
  const fast = Math.abs(g) >= GROWTH_FAST;
  const up = g >= 0;
  ctx.beginPath();
  if (flat) {
    const d = s * 0.36;
    ctx.moveTo(cx, cy - d);
    ctx.lineTo(cx + d, cy);
    ctx.lineTo(cx, cy + d);
    ctx.lineTo(cx - d, cy);
    ctx.closePath();
  } else {
    const hw = s / 2, h = s * (fast ? 0.42 : 0.6), t = h * 0.55; // half width, height, stroke thickness
    const dir = up ? -1 : 1;
    const one = (oy) => {
      const Y = (v) => cy + oy + dir * (h / 2 - v); // v runs from the tip (0) to the back (h)
      ctx.moveTo(cx, Y(0));
      ctx.lineTo(cx + hw, Y(h - t));
      ctx.lineTo(cx + hw, Y(h));
      ctx.lineTo(cx, Y(t));
      ctx.lineTo(cx - hw, Y(h));
      ctx.lineTo(cx - hw, Y(h - t));
      ctx.closePath();
    };
    if (fast) {
      one(-h * 0.55);
      one(h * 0.55);
    } else one(0);
  }
  ctx.lineJoin = "round";
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = "rgba(10,8,4,0.8)";
  ctx.stroke();
  ctx.fillStyle = flat ? "#e8dcb4" : up ? "#8ff07c" : "#ff8a72";
  ctx.fill();
}

/** Text with a 1px drop shadow (or a light lift for dark text). */
function liftedText(ctx, t, x, y, color, dark) {
  ctx.fillStyle = dark ? "rgba(255,255,255,0.35)" : "rgba(0,0,0,0.75)";
  ctx.fillText(t, x, y + 1);
  ctx.fillStyle = color;
  ctx.fillText(t, x, y);
}

const tabWidths = new Map(); // label → measured text width (the font is fixed)
function tabTextWidth(ctx, label) {
  let w = tabWidths.get(label);
  if (w == null) {
    ctx.save();
    ctx.font = TAB_FONT;
    w = ctx.measureText(label.toUpperCase()).width + label.length * 0.5; // + the letter spacing
    ctx.restore();
    tabWidths.set(label, w);
  }
  return w;
}

/** The city-type tab: a small coloured ribbon above the plate, centred on it (W wide), its text in capitals. */
function paintTab(ctx, ox, oy, W, badge) {
  const txt = badge.label.toUpperCase();
  const tw = Math.min(W - 16, Math.ceil(tabTextWidth(ctx, badge.label) + 12));
  const x = ox + (W - tw) / 2, y = oy - TAB_H + 1;
  const col = badge.rgb;
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 3;
  ctx.shadowOffsetY = 1;
  roundRect(ctx, x, y, tw, TAB_H + 4, 3.5);
  ctx.fillStyle = vGrad(ctx, y, y + TAB_H + 4, BRONZE);
  ctx.fill();
  ctx.restore();
  roundRect(ctx, x + 1.2, y + 1.2, tw - 2.4, TAB_H + 2, 2.6);
  ctx.fillStyle = vGrad(ctx, y, y + TAB_H, [css(shade(col, 0.22)), css(col), css(shade(col, -0.35))]);
  ctx.fill();
  ctx.save();
  roundRect(ctx, x + 1.2, y + 1.2, tw - 2.4, TAB_H - 1.2, 2.6);
  ctx.clip();
  ctx.font = TAB_FONT;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const dark = luminance(col) > 0.36;
  if ("letterSpacing" in ctx) ctx.letterSpacing = "0.5px";
  liftedText(ctx, txt, x + tw / 2, y + 1.2 + (TAB_H - 1.2) / 2 + 0.3, dark ? "#17110a" : "#fff8e6", dark);
  ctx.restore();
}

/**
 * Paint one banner with its upper-left plate corner at (ox, oy). W = plate width, H = total height (both tiers).
 */
function paintBanner(ctx, ox, oy, W, m, L, col, { selected, showYields, ptr = null, badge = null }) {
  const NH = L.h;
  if (badge) paintTab(ctx, ox, oy, W, badge); // first: the plate covers its foot
  const metal = selected ? GOLD : BRONZE;
  const tierH = showYields && m.parts.length ? L.yieldH : 0;
  const bottom = oy + NH + (tierH ? tierH - 2 : 0);

  // soft drop shadow for both tiers and the pointer
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.6)";
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = "rgba(0,0,0,0.9)";
  roundRect(ctx, ox, oy, W, NH, 5);
  ctx.fill();
  if (tierH) {
    const tw = Math.min(W - 10, m.tierW), tx = ox + (W - tw) / 2;
    roundRect(ctx, tx, oy + NH - 4, tw, tierH + 2, 4);
    ctx.fill();
  }
  ctx.restore();
  if (selected) {
    ctx.save();
    ctx.shadowColor = "rgba(255,214,110,0.95)";
    ctx.shadowBlur = 7;
    ctx.strokeStyle = "rgba(255,226,140,0.9)";
    ctx.lineWidth = 2;
    roundRect(ctx, ox - 1, oy - 1, W + 2, NH + 2, 6);
    ctx.stroke();
    ctx.restore();
  }

  // pointer down to the city
  if (ptr !== false) {
    const pcx = ox + (ptr == null ? W / 2 : ptr);
    ctx.beginPath();
    ctx.moveTo(pcx - 4.5, bottom - 1);
    ctx.lineTo(pcx + 4.5, bottom - 1);
    ctx.lineTo(pcx, bottom + POINTER);
    ctx.closePath();
    ctx.fillStyle = vGrad(ctx, bottom - 1, bottom + POINTER, [metal[1], metal[2]]);
    ctx.fill();
    ctx.lineWidth = 0.8;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }

  // lower tier: yield row, tucked under the plate
  if (tierH) {
    const tw = Math.min(W - 10, m.tierW), tx = ox + (W - tw) / 2, ty = oy + NH - 4;
    const [ix, iy, iw, ih] = bevelFrame(ctx, tx, ty, tw, tierH + 2, 4, [metal[1], metal[2], metal[2]],
      ["#0c1118", "#121a24"]);
    ctx.save();
    roundRect(ctx, ix, iy, iw, ih, 3);
    ctx.clip();
    ctx.font = L.yieldFont;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const cy = iy + 2 + (ih - 2) / 2; // the top 2px sit under the plate
    let yx = tx + (tw - m.yieldsW) / 2;
    m.parts.forEach((p, i) => {
      if (i) {
        // a small diamond between entries
        const dx = yx - L.yieldGap / 2;
        ctx.beginPath();
        ctx.moveTo(dx, cy - 1.8);
        ctx.lineTo(dx + 1.8, cy);
        ctx.lineTo(dx, cy + 1.8);
        ctx.lineTo(dx - 1.8, cy);
        ctx.closePath();
        ctx.fillStyle = "rgba(201,164,92,0.55)";
        ctx.fill();
      }
      const icx = yx + L.yieldIcon / 2;
      if (!drawIcon(ctx, p.yd.icon || `y-${p.yd.key}`, icx, cy, L.yieldIcon,
        { medallion: false, color: p.yd.color, shadow: false })) {
        ctx.fillStyle = p.yd.color;
        ctx.beginPath();
        ctx.arc(icx, cy, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      liftedText(ctx, p.t, yx + L.yieldIcon + 2, cy + 0.5, "#ece2c8", false);
      yx += L.yieldIcon + 2 + p.w + L.yieldGap;
    });
    ctx.restore();
  }

  // upper tier: the plate
  const [ix, iy, iw, ih, ir] = bevelFrame(ctx, ox, oy, W, NH, 5, metal, ["#2b3849", "#18212d", "#0e141b"]);
  ctx.save();
  roundRect(ctx, ix, iy, iw, ih, ir);
  ctx.clip();

  // region-coloured cap with a chevron edge pointing at the name
  const cx1 = ox + m.capW;
  const chev = Math.min(5, NH * 0.24);
  const capPath = () => {
    ctx.beginPath();
    ctx.moveTo(ix - 1, iy - 1);
    ctx.lineTo(cx1 - chev, iy - 1);
    ctx.lineTo(cx1, iy + ih / 2);
    ctx.lineTo(cx1 - chev, iy + ih + 1);
    ctx.lineTo(ix - 1, iy + ih + 1);
    ctx.closePath();
  };
  capPath();
  ctx.fillStyle = vGrad(ctx, iy, iy + ih, [css(shade(col, 0.3)), css(col), css(shade(col, -0.32))]);
  ctx.fill();
  // gloss on the cap's upper half
  ctx.save();
  capPath();
  ctx.clip();
  ctx.fillStyle = vGrad(ctx, iy, iy + ih * 0.5, ["rgba(255,255,255,0.28)", "rgba(255,255,255,0.04)"]);
  ctx.fillRect(ix, iy, m.capW, ih * 0.5);
  ctx.restore();
  // chevron edge: a dark seam with a lit lip
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = "rgba(0,0,0,0.6)";
  ctx.beginPath();
  ctx.moveTo(cx1 - chev + 0.8, iy - 1);
  ctx.lineTo(cx1 + 0.8, iy + ih / 2);
  ctx.lineTo(cx1 - chev + 0.8, iy + ih + 1);
  ctx.stroke();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.beginPath();
  ctx.moveTo(cx1 - chev - 0.9, iy - 1);
  ctx.lineTo(cx1 - 0.9, iy + ih / 2);
  ctx.lineTo(cx1 - chev - 0.9, iy + ih + 1);
  ctx.stroke();

  // population, and the growth chevron beside it
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = L.pop;
  const darkText = luminance(col) > 0.36;
  const capMid = ox + (m.capW - chev * 0.5) / 2 + 0.5;
  const px0 = Math.round(capMid - (m.popW + m.chevW) / 2);
  liftedText(ctx, m.pop, px0, oy + NH / 2 + 0.5, darkText ? "#17110a" : "#fffaf0", darkText);
  if (m.growth != null) growthMark(ctx, px0 + m.popW + 3 + L.chev / 2, oy + NH / 2, L.chev, m.growth);

  // name in small caps, centred between the cap and the specialty medallion
  const nx0 = cx1 + 6, nx1 = ox + W - 4 - m.specW;
  let tx = (nx0 + nx1) / 2 - m.nameW / 2;
  const ty = oy + NH / 2 + 0.5;
  ctx.textAlign = "left";
  if (m.capital) {
    const sr = L.star / 2, scx = tx + sr, scy = ty - 0.5;
    star(ctx, scx, scy + 0.8, sr);
    ctx.fillStyle = "rgba(0,0,0,0.7)";
    ctx.fill();
    star(ctx, scx, scy, sr);
    ctx.fillStyle = vGrad(ctx, scy - sr, scy + sr, ["#fff3b8", "#e6b23c", "#a8761c"]);
    ctx.fill();
    tx += L.star + 3;
  }
  // small caps share one baseline: put it half a cap height (~0.7 em) below the optical centre
  const nameCol = selected ? "#ffeaa6" : "#f4e8c8";
  const base = ty + L.bigPx * 0.35;
  ctx.textBaseline = "alphabetic";
  for (const r of m.runs) {
    ctx.font = r.big ? L.big : L.small;
    liftedText(ctx, r.t, tx, base, nameCol, false);
    tx += r.w;
  }

  // zoomed in the plate is as wide as the yield row: spell the growth out where there is room beside the name
  if (showYields && m.growthTxt && (nx1 - nx0 - m.nameW) / 2 > m.growthW + 10) {
    ctx.font = L.yieldFont;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    liftedText(ctx, m.growthTxt, nx1 - 3, ty, m.growth >= 0 ? "#9be88f" : "#ff9a8a", false);
  }
  ctx.restore();

  // most specialised industry, as a medallion set into the right end of the plate
  if (m.spec) drawIcon(ctx, m.spec.icon, ox + W - 2.5 - L.spec / 2, oy + NH / 2, L.spec, { bg: m.spec.bg });
}

// --- sprite cache ---------------------------------------------------------------------------------------------------

const SPRITE_MAX = 500;
const sprites = new Map(); // key -> {m, canvas, cssW, cssH}

function newCanvas(w, h) {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  if (typeof document === "undefined") return null;
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  return cv;
}

function bannerSprite(key, m, L, col, W, H, scale, flags) {
  let sp = sprites.get(key);
  if (sp && sp.m === m) {
    sprites.delete(key);
    sprites.set(key, sp);
    return sp;
  }
  const top = flags.badge ? TAB_H : 0; // the tab stands above the plate
  const cssW = W + PAD * 2, cssH = H + PAD * 2 + POINTER + top;
  const canvas = newCanvas(Math.ceil(cssW * scale), Math.ceil(cssH * scale));
  const c = canvas && canvas.getContext("2d");
  if (!c) return null;
  c.scale(scale, scale);
  paintBanner(c, PAD, PAD + top, W, m, L, col, flags);
  sp = { m, canvas, cssW, cssH };
  sprites.set(key, sp);
  if (sprites.size > SPRITE_MAX) sprites.delete(sprites.keys().next().value);
  return sp;
}

// --- public ---------------------------------------------------------------------------------------------------------

/** Is `city` one of state.bannerFocus: true (the selected city), a city, an id, or an array / Set of those? */
function inFocus(focus, city, sel) {
  if (focus === true) return city === sel;
  if (focus instanceof Set) return focus.has(city) || focus.has(city.id);
  if (Array.isArray(focus)) return focus.some((f) => f === city || f === city.id || (f && f.id === city.id));
  if (typeof focus === "object") return focus === city || focus.id === city.id;
  return focus === city.id;
}

// --- town-type tabs -------------------------------------------------------------------------------------------------
// districts.json (loaded on demand) types a town by the first of its `badges` rules that holds (cities[id].badge; null
// when none holds, and then the town has no tab), and every badge has its own colour. cityBadgeMap() turns the file
// into what drawBanners reads as state.cityBadges, so whoever loads it (the City View extension, once the map is
// zoomed in) can hand it over as `state.cityBadges = cityBadgeMap(districts)`; state.cityBadges may also be the
// districts.json document itself. Without the file there are no tabs.
const badgeMaps = new WeakMap(); // districts.json → Map(town id → {id, label, color, rule, text})
export function cityBadgeMap(dd) {
  if (!dd || typeof dd !== "object" || !dd.cities || typeof dd.cities !== "object") return new Map();
  let map = badgeMaps.get(dd);
  if (map) return map;
  const byId = new Map((Array.isArray(dd.badges) ? dd.badges : []).filter((b) => b && b.id).map((b) => [b.id, b]));
  map = new Map();
  for (const [id, row] of Object.entries(dd.cities)) {
    const b = row?.badge;
    if (!b || !b.id) continue;
    const cat = byId.get(b.id) || {};
    const label = b.label || cat.label;
    if (label) map.set(id, { id: b.id, label, color: cat.color || b.color || null, rule: cat.rule || null, text: b.text || null });
  }
  badgeMaps.set(dd, map);
  return map;
}

const badgeRGB = new Map(); // "#rrggbb" → [r, g, b]
/** The town's type badge from state.cityBadges (a Map, or districts.json itself), with its colour as rgb; null when
 *  it has none. */
function badgeFor(badges, city) {
  const b = badges instanceof Map ? badges.get(city.id) : badges.cities ? cityBadgeMap(badges).get(city.id) : badges.get?.(city.id);
  if (!b || !b.label) return null;
  const color = /^#[0-9a-f]{6}$/i.test(b.color || "") ? b.color : "#6a7484";
  let rgb = badgeRGB.get(color);
  if (!rgb) {
    const n = parseInt(color.slice(1), 16);
    rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    badgeRGB.set(color, rgb);
  }
  return { label: b.label, color, rgb };
}

/**
 * Population floor for a hex radius in screen px. Singapore's towns are 2-5 km (8-20 hexes) apart, so the views of the
 * whole island show only the largest: a phone's home view (about 2 px) towns of 200,000+, the desktop's (about 6 px)
 * 100,000+; half the island (mid zoom) every town of 20,000+ (cities.json `metro`), then 1,000+; and from near zoom
 * every town, the ones with few or no residents too (Jurong Island, Tuas, Changi, the catchments). The capital is
 * placed at every zoom (drawBanners).
 */
function popFloor(Rpx) {
  return Rpx < 2.5 ? 2e5 : Rpx < 4.5 ? 1.5e5 : Rpx < 8 ? 1e5 : Rpx < 14 ? 2e4 : Rpx < 22 ? 1e3 : 0;
}

/**
 * The towns that may carry a banner at this zoom (the capital, and every town at or above the population floor),
 * each with the rectangle its one-line plate roughly covers, in css px relative to the town's point on screen:
 * [{city, x0, y0, x1, y1}]. For static layers that keep clear of the banners (map.js sets the region names
 * around them); an estimate from the name's length, a little generous, without measuring text.
 */
export function bannerZones(cities, Rpx) {
  const L = Rpx < 8 ? LAYOUTS.compact : LAYOUTS.full;
  const floor = popFloor(Rpx);
  const out = [];
  for (const city of cities || []) {
    if (!isCapital(city) && !((city.population ?? 0) >= floor)) continue;
    const name = String(city.name || "");
    const half = (name.length * L.bigPx * 0.66 + L.capMin + 22 + L.spec + (isCapital(city) ? L.star + 3 : 0)) / 2;
    const bottom = -Math.max(10, Rpx * liftOf(city, Rpx, false));
    out.push({ city, x0: -half - GAP_X, y0: bottom - L.h - GAP_Y, x1: half + GAP_X, y1: bottom + POINTER });
  }
  return out;
}

/** How far above its hex centre a town's plate sits, in hex radii: clear of the town centre's tall blocks where one is
 *  drawn (art/urban.js, not under a lens), just above the dot otherwise. */
const liftOf = (city, Rpx, lens) => (!lens && townCentreShown(city, Rpx) ? (city.capital ? 1.05 : 0.85) : cityIsDot(city, Rpx) ? 0.55 : 0.75);

const capitalsOf = new WeakMap(); // cities array → its capital rows (cities.json: Downtown Core)
function capitals(cities) {
  let c = capitalsOf.get(cities);
  if (!c) capitalsOf.set(cities, (c = cities.filter(isCapital)));
  return c;
}
const sortedCitiesOf = new WeakMap();
function byPopulation(cities) {
  let s = sortedCitiesOf.get(cities);
  if (!s) sortedCitiesOf.set(cities, (s = [...cities].sort((a, b) => (b.population ?? 0) - (a.population ?? 0))));
  return s;
}
const COMPACT_NUDGES = [
  [0, 0], [-8, 0], [8, 0], [-16, 0], [16, 0], [-24, 0], [24, 0], [-32, 0], [32, 0], [-40, 0], [40, 0], [-48, 0], [48, 0], [-56, 0], [56, 0],
  [0, -5], [-12, -5], [12, -5], [-24, -5], [24, -5], [-36, -5], [36, -5],
  [0, 5], [-12, 5], [12, 5], [-24, 5], [24, 5], [-36, 5], [36, 5], [-48, 5], [48, 5],
  [0, 10], [-12, 10], [12, 10], [-24, 10], [24, 10], [-36, 10], [36, 10],
];

/**
 * Draw the banners and return the hit list: [{x, y, w, h, city, specialty}] in screen css px.
 * `nation` (nation.json) is optional; it falls back to state.nation. Without it there is no specialty icon.
 *
 * State read: selectedCity (placed first whatever its size, gold frame, tiered when zoomed in), the capital (placed
 * next, whatever its size: Downtown Core has few residents but holds the CBD and Parliament House), hoverCell (that
 * cell's town gets the yield tier when its banner is shown, at full opacity), and bannerFocus (optional: true for the
 * selected city, or a city / id / array / Set; while set, the other banners fade to 35% and only focus cities get
 * the yield tier, for the City View). A tiered banner that would collide falls back to the one-line plate.
 * cityBadges (optional Map id → {label, color "#rrggbb"}, see cityBadgeMap, or districts.json itself): a tiered
 * banner of such a town carries its town-type tab above the plate (the hit rect includes it).
 * bannerBounds (optional {x0, x1, y0, y1} css px): plates of cities near or just past the side edges (default: the
 * screen) are slid inside them, with the pointer still aimed at the city; a plate that would reach above y0 (the top
 * bar) or below y1 is not drawn.
 */
const lastBannerPlans = new WeakMap();
const zoomSessions = new WeakMap();
const makeZoomSession = () => ({ active: false, lastScale: 0, dropped: new Set(), shown: new Set(), nudges: new Map() });

function drawPointer(ctx, pcx, bottom, selected) {
  const metal = selected ? GOLD : BRONZE;
  ctx.beginPath();
  ctx.moveTo(pcx - 4.5, bottom - 1);
  ctx.lineTo(pcx + 4.5, bottom - 1);
  ctx.lineTo(pcx, bottom + POINTER);
  ctx.closePath();
  ctx.fillStyle = vGrad(ctx, bottom - 1, bottom + POINTER, [metal[1], metal[2]]);
  ctx.fill();
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = INK;
  ctx.stroke();
}

function focusSig(focus) {
  if (focus == null) return "";
  if (focus === true) return "1";
  if (focus instanceof Set) return [...focus].map((x) => (typeof x === "object" ? x?.id : x)).join(",");
  if (Array.isArray(focus)) return focus.map((x) => (typeof x === "object" ? x?.id : x)).join(",");
  if (typeof focus === "object") return String(focus.id ?? "");
  return String(focus);
}

export function drawBanners(ctx, cam, w, state, yields, nation = state.nation) {
  const { grid } = w;
  const Rpx = grid.R * cam.scale;
  const t = typeof ctx.getTransform === "function" ? ctx.getTransform() : null;
  const scale = t ? Math.max(0.5, Math.round(Math.hypot(t.a, t.b) * 4) / 4) : 1;
  const sel = state.selectedCity || null;
  const hov = state.hoverCell >= 0 ? w.cityByCell?.get(state.hoverCell) ?? null : null;
  const focus = state.bannerFocus || null;
  const bx0 = state.bannerBounds?.x0 ?? 0, bx1 = state.bannerBounds?.x1 ?? cam.w;
  const by0 = state.bannerBounds?.y0 ?? 0, by1 = state.bannerBounds?.y1 ?? Infinity;
  const badges = state.cityBadges || null;
  const zooming = !!state.zooming;
  const moving = !!state.moving || zooming;
  const lastBannerPlan = lastBannerPlans.get(state) || null;
  let zoomSession = zoomSessions.get(state);
  if (!zoomSession) zoomSessions.set(state, (zoomSession = makeZoomSession()));
  const planSig = `${cam.x},${cam.y},${cam.scale},${cam.w},${cam.h},${scale}|${sel?.id ?? ""}|${hov?.id ?? ""}|${focusSig(focus)}|${bx0},${bx1},${by0},${by1}|${state.lens ? 1 : 0}|${zooming ? 1 : 0}|${moving ? 1 : 0}`;
  if (
    lastBannerPlan &&
    lastBannerPlan.sig === planSig &&
    lastBannerPlan.w === w &&
    lastBannerPlan.cities === state.cities &&
    lastBannerPlan.dim === w.dim &&
    lastBannerPlan.badges === badges &&
    lastBannerPlan.yields === yields &&
    lastBannerPlan.nation === nation
  ) {
    for (const d of lastBannerPlan.draws) {
      if (d.alpha < 1) ctx.globalAlpha = d.alpha;
      if (d.ptrX != null) drawPointer(ctx, d.ptrX, d.ptrY, d.selected);
      ctx.drawImage(d.sp.canvas, d.dx, d.dy, d.sp.cssW, d.sp.cssH);
      if (d.alpha < 1) ctx.globalAlpha = 1;
    }
    return lastBannerPlan.hits;
  }

  let zoomingOut = false;
  if (!zooming) {
    if (zoomSession.active) zoomSessions.set(state, (zoomSession = makeZoomSession()));
  } else {
    if (!zoomSession.active) {
      zoomSessions.set(state, (zoomSession = { active: true, lastScale: cam.scale, dropped: new Set(), shown: new Set(), nudges: new Map() }));
    } else if (cam.scale > zoomSession.lastScale * 1.002) {
      zoomSession.dropped.clear();
    }
    zoomingOut = cam.scale < zoomSession.lastScale - 1e-5;
    zoomSession.lastScale = cam.scale;
  }
  const nextShown = zooming ? new Set() : null;

  const minPop = popFloor(Rpx);
  const showYields = Rpx > 24;
  const L = Rpx < 8 ? LAYOUTS.compact : LAYOUTS.full;
  const gx = L === LAYOUTS.compact ? 2 : GAP_X;
  const gy = L === LAYOUTS.compact ? 2 : GAP_Y;
  // count budget: about 0.3 plates per plate-sized patch of screen (the plates themselves stay well under that)
  const unit = L === LAYOUTS.compact ? 170 * 50 : 320 * 90;
  const budget = Math.max(6, Math.round(((cam.w * cam.h) / unit) * 0.3));
  const tierMax = Math.max(3, Math.min(TIER_MAX, Math.round((cam.w * cam.h) / TIER_AREA)));
  const placed = [];
  const hits = [];
  const draws = [];
  let canCacheDraws = true;
  const cities = byPopulation(state.cities || []);
  const blocked = (r) => placed.some((p) => r.x < p.x + p.w && p.x < r.x + r.w && r.y < p.y + p.h && p.y < r.y + r.h);
  let shown = 0, tiers = 0;
  // Placed first, whatever their size: the selected town, then the capital.
  const pins = sel ? [sel] : [];
  for (const c of capitals(cities)) if (c !== sel) pins.push(c);

  for (let k = 0, n = pins.length + cities.length; k < n; k++) {
    const pinned = k < pins.length;
    const city = pinned ? pins[k] : cities[k - pins.length];
    if (city.cell == null) continue;
    if (!pinned && pins.includes(city)) continue; // already placed
    const [sx, sy] = cam.toScreen(grid.cx(city.cell), grid.cy(city.cell));
    if (sx < -200 || sy < -80 || sx > cam.w + 200 || sy > cam.h + 100) continue;
    const inView = sx >= 16 && sx <= cam.w - 16 && sy >= by0 + 20 && sy <= cam.h - 16;
    if (!pinned) {
      if (zooming && city !== hov && zoomSession.dropped.has(city.id)) continue;
      if ((city.population ?? 0) < minPop || shown >= budget) {
        if (!zooming) break; // towns are sorted by population
        if (zoomingOut && inView && zoomSession.shown.has(city.id)) zoomSession.dropped.add(city.id);
        continue;
      }
    }

    const focused = focus == null || inFocus(focus, city, sel);
    const m = measure(ctx, city, yields, nation, L);
    // the yield tier: the selected and hovered towns, then the biggest few in view (or the focus towns)
    const tierOk = city === sel || city === hov || (focus != null ? focused : tiers < tierMax);
    let tiered = showYields && m.parts.length > 0 && tierOk;
    const badge0 = badges && showYields ? badgeFor(badges, city) : null;
    let width, height, x, y, rect, ptr, tab;
    const layout = (dx = 0, dy = 0) => {
      width = Math.ceil(tiered ? Math.max(m.plateW, m.tierW + 12) : m.plateW);
      height = L.h + (tiered ? L.yieldH - 2 : 0);
      const x0 = Math.round(sx - width / 2);
      x = x0 + dx;
      // A city near the screen edge keeps its whole plate on screen; the pointer still aims at the city.
      ptr = null;
      if (sx >= bx0 - 24 && sx <= bx1 + 24 && bx1 - bx0 > width + 16) {
        x = Math.max(bx0 + EDGE, Math.min(bx1 - EDGE - width, x));
      }
      if (x !== x0) {
        ptr = Math.round(Math.max(8, Math.min(width - 8, sx - x)));
      }
      // A town centre (its tall blocks; the capital's CBD towers) stands taller than a dot: lift the plate clear.
      y = Math.round(sy - Math.max(10, Rpx * liftOf(city, Rpx, !!state.lens)) - height + dy);
      tab = tiered && badge0 ? TAB_H : 0;
      rect = { x: x - gx, y: y - gy - tab, w: width + 2 * gx, h: height + POINTER + 2 * gy + tab };
    };
    layout();
    const noRoom = () => blocked(rect) || y - tab < by0 || y + height + POINTER > by1;
    if (noRoom() && tiered) {
      tiered = false; // no room for the yield row: try the one-line plate
      layout();
    }
    let chosenNudge = [0, 0];
    if (noRoom() && !tiered && (L === LAYOUTS.compact || (zooming && Rpx < 11))) {
      const prev = zooming ? zoomSession.nudges.get(city.id) : null;
      const list = prev && (prev[0] !== 0 || prev[1] !== 0)
        ? [prev, ...COMPACT_NUDGES.slice(1).filter(([a, b]) => a !== prev[0] || b !== prev[1])]
        : COMPACT_NUDGES.slice(1);
      for (let j = 0; j < list.length; j++) {
        const [dx, dy] = list[j];
        layout(dx, dy);
        // Keep the town's hex horizontally inside the plate so the pointer aims straight at the town.
        if (sx >= x + 8 && sx <= x + width - 8 && !noRoom()) {
          chosenNudge = [dx, dy];
          break;
        }
      }
    }
    if (noRoom()) {
      if (zooming && zoomingOut && inView && zoomSession.shown.has(city.id)) zoomSession.dropped.add(city.id);
      continue;
    }
    placed.push(rect);
    const onScreen = x + width > 0 && x < cam.w && y + height > 0 && y < cam.h;
    if (zooming) {
      if (onScreen) nextShown.add(city.id);
      zoomSession.nudges.set(city.id, chosenNudge);
    }
    if (onScreen && city !== sel) {
      if (!pinned) shown++; // the capital is placed beyond the budget
      if (tiered && city !== hov) tiers++;
    }

    const col = w.stateColor[w.raw.owner[city.cell]] || [190, 190, 190];
    const selected = sel === city;
    const dimmed = !selected && w.dim && w.dim[city.cell];
    const alpha = Math.min(focused || city === hov ? 1 : FOCUS_FADE, dimmed ? 0.5 : 1);
    const badge = tab ? badge0 : null;
    const deferPtr = ptr != null && moving;
    const flags = { selected, showYields: tiered, ptr: deferPtr ? false : ptr, badge };
    const key = `${city.id}|${L.name}|${tiered ? 1 : 0}|${selected ? 1 : 0}|${scale}|${col.join(",")}|${width}|${deferPtr ? "edge" : (ptr ?? "")}|${badge ? `${badge.label}|${badge.color}` : ""}`;
    const sp = bannerSprite(key, m, L, col, width, height, scale, flags);
    if (alpha < 1) ctx.globalAlpha = alpha;
    if (sp) {
      let dx = x - PAD, dy = y - PAD - tab;
      if (t && t.b === 0 && t.c === 0 && t.a > 0 && t.d > 0) {
        dx = (Math.round(t.a * dx + t.e) - t.e) / t.a;
        dy = (Math.round(t.d * dy + t.f) - t.f) / t.d;
      }
      const ptrX = deferPtr ? x + ptr : null, ptrY = y + height;
      if (ptrX != null) drawPointer(ctx, ptrX, ptrY, selected);
      ctx.drawImage(sp.canvas, dx, dy, sp.cssW, sp.cssH);
      draws.push({ sp, dx, dy, alpha, ptrX, ptrY, selected });
    } else {
      canCacheDraws = false;
      ctx.save();
      paintBanner(ctx, x, y, width, m, L, col, { selected, showYields: tiered, ptr, badge });
      ctx.restore();
    }
    ctx.globalAlpha = 1;

    hits.push({ x, y: y - tab, w: width, h: height + tab, city, specialty: m.spec?.key ?? null });
  }
  if (zooming) zoomSession.shown = nextShown;
  if (canCacheDraws) {
    lastBannerPlans.set(state, { sig: planSig, w, cities: state.cities, dim: w.dim, badges, yields, nation, draws, hits });
  } else {
    lastBannerPlans.delete(state);
  }
  return hits;
}
