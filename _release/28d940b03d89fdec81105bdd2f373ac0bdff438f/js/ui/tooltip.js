// Map tooltips: a hex (its town, subzone and region, the ground, the lens value, the resource sites on it), a town
// banner, or a static layer's own content.
import { esc, int, num, mark, TOUCH } from "../format.js";
import { markedLensValue } from "./lenses.js";
import { glyph } from "./icon.js";
import { FOREIGN } from "../world.js";
import { seatsText, membersText, electionText, isStale } from "../app/government.js";

const el = () => document.getElementById("tooltip");

const nameOf = (table, id) => table?.find((t) => t.id === id)?.name;

// Town rows by planning-area code (each town's banner hex is its own, so w.cityByCell holds all of them).
const townsOf = new WeakMap();
function townById(w, id) {
  let m = townsOf.get(w);
  if (!m) {
    m = new Map();
    for (const c of w.cityByCell?.values?.() || []) m.set(String(c.id), c);
    townsOf.set(w, m);
  }
  return m.get(String(id)) || null;
}

// The population line of a town: "159,330 residents, 2026" (SingStat, June of the data year); 0 is SingStat's "-".
function residents(c) {
  const year = Array.isArray(c.growth_years) ? c.growth_years[1] : null;
  if (!(c.population > 0)) return `no residents${year ? `, ${year}` : ""}`;
  return `${int(c.population)} residents${year ? `, ${year}` : ""}`;
}

// A resource site's figure in its own unit: "2,670 MW", "≈ 4.88 km²", "≥ 1,400 MW", "592,000 barrels/day".
function siteValue(it, t) {
  const v = it.value;
  if (v == null || !Number.isFinite(v)) return "";
  const n = Number.isInteger(v) ? int(v) : num(v, 2).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  const est = Array.isArray(it.estimated) && it.estimated.includes("value");
  const lb = (Array.isArray(it.lower_bound) && it.lower_bound.includes("value")) || /lower bound/i.test(it.value_kind || "");
  const mk = est && lb ? "≈ ≥ " : lb ? "≥ " : est ? "≈ " : (mark(it, "value") ? `${mark(it, "value")} ` : "");
  const rawUnit = it.unit || t?.unit || "";
  const unit = rawUnit === "mapped outlines" && v === 1 ? "mapped outline" : rawUnit;
  return `${mk}${n}${unit ? ` ${unit}` : ""}`;
}

// The foreign country of a hex off Singapore (world.json foreign: Johor to the north, the Riau Islands to the
// south): the one whose label lies nearest in y.
function foreignName(w, i) {
  const list = w.raw.foreign;
  if (!Array.isArray(list) || !list.length) return null;
  const y = w.grid.cy(i);
  let best = null, d = Infinity;
  for (const f of list) {
    const fy = Array.isArray(f.label) ? f.label[1] : null;
    if (fy == null) continue;
    if (Math.abs(fy - y) < d) { d = Math.abs(fy - y); best = f; }
  }
  return best ? [best.province, best.name].filter(Boolean).join(", ") : null;
}

// The two lines on a land hex's constituency: its name and seats, then who sits for it, where that list comes from and
// for which election (g is w.government, which words them). A hex in no constituency says so.
function constituencyLines(g, i) {
  const record = g.of(i);
  if (!record) return [`Constituency: <span class="muted">no data</span>`];
  const stale = isStale(g.doc, new Date()) ? " · may be out of date" : "";
  return [
    `Constituency: <b>${esc(record.name)}</b> <span class="muted">· ${esc(seatsText(record))}</span>`,
    `<span class="muted">${esc(membersText(record))} · Elections Department, ${esc(electionText(g.doc))}${stale}</span>`,
  ];
}

// Shared by the pointer tooltip and the keyboard hex inspector.
export function cellDetails(w, i, lens, showResources) {
  const raw = w.raw;
  const lines = [];
  const o = raw.owner[i];
  const sz = o >= 0 && raw.county[i] >= 0 ? raw.counties[raw.county[i]] : null;
  const town = sz ? townById(w, sz.pa) : null;

  if (town) {
    lines.push(`<b>${esc(town.name)}</b> <span class="muted">· ${esc(residents(town))}</span>`);
    lines.push(`<span class="muted">${sz ? `${esc(sz.name)} subzone · ` : ""}${esc(raw.states[o]?.name || "")}</span>`);
  }
  const government = o >= 0 ? w.government : null; // Singapore land only, and only once w.government is there
  if (government) lines.push(...constituencyLines(government, i));

  const wt = w.water[i];
  if (wt) {
    const depth = wt !== 3 && raw.elev[i] < 0 ? ` <span class="muted">· ${int(-raw.elev[i])} m deep</span>` : "";
    lines.push(`<b>${esc(nameOf(w.tables.water, wt) || "Water")}</b>${depth}`);
  } else if (o === FOREIGN) {
    const where = foreignName(w, i);
    lines.push(`<b>${esc(where || "Foreign land")}</b> <span class="muted">· beyond the borders (not mapped)</span>`);
  } else {
    // Land: its dominant MP2019 land use, its land cover and relief, and its ground height (unknown where the
    // radar saw sea: world.json elev_max 0).
    const rawLu = w.landuse?.[i] > 0 ? nameOf(w.tables.landuse, w.landuse[i]) : null;
    const lu = w.landuse?.[i] === 23 && w.plannedHousing?.has(i) ? "Housing (subject to detailed planning)" : rawLu;
    const cover = w.cover[i] > 0 ? nameOf(w.tables.cover, w.cover[i]) : null;
    const relief = w.relief[i] > 0 ? nameOf(w.tables.relief, w.relief[i]) : null;
    const head = lu || cover || "Land";
    const rest = [lu ? cover : null, relief].filter(Boolean);
    const known = !(o >= 0 && raw.elev_max && raw.elev_max[i] === 0);
    // the hex's low ground, as the elevation lens says (a summit on the hex stands higher)
    const elev = known && Number.isFinite(raw.elev[i]) ? `${int(raw.elev[i])} m (low ground)` : null;
    const tail = [...rest, elev].filter(Boolean).join(" · ");
    lines.push(`<b>${esc(head)}</b>${tail ? ` <span class="muted">· ${esc(tail)}</span>` : ""}`);
  }

  // Where the constituency line is there, the Constituencies lens would name the constituency a second time.
  if (o >= 0 && lens && !(government && lens.id === "constituency")) {
    const counts = lens.cellCounts?.[i];
    const noun = lens.id === "hdb_lease" ? "sold flat" : lens.id === "private_rent" ? "lease" : "sale";
    const sales = counts > 0 ? ` <span class="muted">(${int(counts)} ${noun}${counts === 1 ? "" : "s"})</span>` : "";
    lines.push(`${glyph(lens, 13)} ${esc(lens.name)}: <b>${esc(markedLensValue(lens, w, i))}</b>${sales}`);
    if (lens.id === "crime" && lens.cellZone) {
      const zc = lens.cellZone[i];
      const z = zc && lens.zones?.[zc];
      if (z?.detail) lines.push(`<span class="muted">${esc(z.detail)}</span>`);
      else if (!zc) lines.push(`<span class="muted">Coastal margin outside the Neighbourhood Police Centre polygons</span>`);
    }
  }

  const res = showResources && w.resources?.byCell.get(i);
  if (res) {
    for (const it of res.slice(0, 4)) {
      const t = w.resources.typeById.get(it.type);
      const val = siteValue(it, t);
      // The figure says what it is (value_kind): a bare "2,670 MW" would hide that it is a company total.
      const kind = it.value_kind ? String(it.value_kind).replace(/^(?:≈|≥|≈\s*≥)\s*/, "") : "";
      const named = it.name && it.name.toLowerCase().includes(String(t?.name || "").toLowerCase());
      const parts = [it.name && !named && t?.name ? t.name : null, val ? `${val}${kind ? `, ${kind}` : ""}` : null].filter(Boolean);
      lines.push(`<span style="color:${esc(t?.color || "#efe4c6")}">${glyph(t || { icon: "resources", emoji: "⛏️" }, 13)}</span> ${esc(it.name || t?.name || "Resource")}${
        parts.length ? ` <span class="muted">· ${esc(parts.join(" · "))}</span>` : ""}`);
    }
    if (res.length > 4) lines.push(`<span class="muted">+${res.length - 4} more</span>`);
  }
  return lines;
}

export function showCellTooltip(mx, my, w, i, lens, showResources = true, opts = {}) {
  const lines = cellDetails(w, i, lens, showResources);
  const o = w.raw.owner[i];
  const banner = w.cityByCell.get(i);
  if (TOUCH || opts.touch) {
    if (banner) lines.push(`<span class="muted">Tap banner to open ${esc(banner.name)}</span>`);
    else if (o >= 0) lines.push(`<span class="muted">Tap hex again to dismiss · tap town banner to open</span>`);
  } else {
    if (banner) lines.push(`<span class="muted">Click to open the town</span>`);
    else if (o >= 0) lines.push(`<span class="muted">Click to open ${esc(w.raw.states[o].name)}</span>`);
  }
  show(mx, my, lines.join("<br>"));
}

/**
 * Show a tooltip for a tapped/hovered resource site on the map.
 */
export function showResourceTooltip(mx, my, hit, w) {
  const it = hit?.item || hit;
  if (!it) return hideTooltip();
  const t = w?.resources?.typeById?.get(it.type) || null;
  const val = siteValue(it, t);
  const kind = it.value_kind ? String(it.value_kind).replace(/^(?:≈|≥|≈\s*≥)\s*/, "") : "";
  const town = it.cbsa && w ? townById(w, it.cbsa) : null;
  const where = town ? town.name : it.offshore ? "At sea" : "";
  const lines = [
    `<span style="color:${esc(t?.color || "#efe4c6")}">${glyph(t || { icon: "resources", emoji: "⛏️" }, 14)}</span> <b>${esc(it.name || t?.name || "Resource")}</b>`,
  ];
  const meta = [t?.name && it.name !== t.name ? t.name : null, where].filter(Boolean);
  if (meta.length) lines.push(`<span class="muted">${esc(meta.join(" · "))}</span>`);
  if (val) lines.push(`<b>${esc(val)}</b>${kind ? ` <span class="muted">· ${esc(kind)}</span>` : ""}`);
  if (it.detail) lines.push(`<span class="muted">${esc(it.detail)}</span>`);
  show(mx, my, lines.join("<br>"));
}

/**
 * A tooltip with ready-made content: a string is HTML (escape any data yourself with format.js esc), {text} is
 * plain text. Used for registered static layers' tooltip(item).
 */
export function showHtmlTooltip(mx, my, content) {
  if (content == null || content === "") return hideTooltip();
  const html = typeof content === "string" ? content : esc(content.text ?? "");
  show(mx, my, html);
}

// A town banner: its name, residents and its full name (planning area and region).
export function showCityTooltip(mx, my, city) {
  show(mx, my, `<b>${esc(city.name)}</b> <span class="muted">· ${esc(residents(city))}</span>${
    city.full ? `<br><span class="muted">${esc(city.full)}</span>` : ""}<br><span class="muted">${TOUCH ? "Tap" : "Click"} to open the town</span>`);
}

let lastHtml = "";
let lastW = 0;
let lastH = 0;

function show(mx, my, html) {
  const t = el();
  const changed = html !== lastHtml || t.hidden;
  if (changed) {
    lastHtml = html;
    t.style.left = "0px";
    t.style.top = "0px";
    t.innerHTML = html;
    t.hidden = false;
    lastW = t.offsetWidth;
    lastH = t.offsetHeight;
  }
  const x = Math.max(4, Math.min(window.innerWidth - lastW - 8, mx + 16));
  const y = Math.max(4, Math.min(window.innerHeight - lastH - 8, my + 16));
  t.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
}

export function hideTooltip() {
  const t = el();
  if (!t.hidden) t.hidden = true;
}

