// Share popover: copy a link to the current view, or download a 1600×900 PNG of it with a caption strip.
import { drawIcon, hasIcon } from "../icons.js";
import { icon } from "../ui/icon.js";
import { formatValue } from "../format.js";
import { namesOnly } from "./government.js";

// The address printed on shared images. Set it to the published site (e.g. "example.org/singapura-4x"); when left
// empty, the page's own host and path are used, except on a local dev server, where SITE_FALLBACK is printed.
export const SITE_URL = "";
const SITE_FALLBACK = "Singapura 4X";

export function siteLabel() {
  if (SITE_URL) return SITE_URL;
  try {
    const { hostname, host, pathname } = location;
    const local = !hostname || /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(hostname) || /\.(localhost|test|local)$/.test(hostname);
    if (local || !/^https?:$/.test(location.protocol)) return SITE_FALLBACK;
    const path = pathname.replace(/\/index\.html?$/, "/").replace(/\/$/, "");
    return (host.replace(/^www\./, "") + path).slice(0, 60);
  } catch {
    return SITE_FALLBACK;
  }
}

export const IMG_W = 1600;
export const IMG_H = 900;
export const CAPTION_H = 118;
const SERIF = '"Palatino Linotype", Palatino, "Book Antiqua", Georgia, serif';
const SANS = '-apple-system, "Segoe UI", system-ui, sans-serif';
const CREDIT = "Data: SingStat, URA, HDB, LTA, NEA, NHB · © OpenStreetMap contributors";
const CREDIT_W = 500; // px the credit line may take (it sits right of the lens legend)

// The legend's end values (t = 0 or 1 along the ramp: the lens domain), in the data's own format: S$, metres,
// signed shares. Estimated / lower-bound lenses get ≈ / ≥. Used when getInfo() supplies no formatValue.
export function legendValue(lens, t) {
  const [d0, d1] = lens?.domain || [];
  if (!Number.isFinite(d0) || !Number.isFinite(d1)) return "";
  const v = t <= 0 ? d0 : t >= 1 ? d1 : lens.scale === "log" ? Math.exp(Math.log(d0) + t * (Math.log(d1) - Math.log(d0))) : d0 + t * (d1 - d0);
  let text = formatValue(lens.format, lens.format === "int" ? Math.round(v) : v, { short: true });
  if (lens.format === "int" && /\/\s*km²/.test(lens.unit || "")) text += " /km²";
  else if (lens.format === "years") text += " yrs";
  const est = Array.isArray(lens.estimated) && lens.estimated.includes("data");
  const lb = Array.isArray(lens.lower_bound) && lens.lower_bound.includes("data");
  const mk = est && lb ? "≈ ≥ " : lb ? "≥ " : est ? "≈ " : "";
  return mk + text;
}

// Category counts of a lens over Singapore's land hexes, largest first: [{cat, n}].
function categoryCounts(lens) {
  const cats = lens.categories || [];
  const n = new Array(cats.length).fill(0);
  for (const v of lens.values || []) if (v != null && n[v] !== undefined) n[v]++;
  return cats.map((cat, k) => ({ cat, n: n[k] })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
}

// The emblem: an original red hex with a gold rim and a cream dot (the "little red dot"), drawn in code.
function hexPath(ctx, x, y, r) {
  ctx.beginPath();
  for (let k = 0; k < 6; k++) {
    const a = ((60 * k - 90) * Math.PI) / 180;
    ctx[k ? "lineTo" : "moveTo"](x + r * Math.cos(a), y + r * Math.sin(a));
  }
  ctx.closePath();
}
function emblem(ctx, x, y, r) {
  hexPath(ctx, x, y, r);
  ctx.fillStyle = "#120d06";
  ctx.fill();
  hexPath(ctx, x, y, r * 0.887);
  ctx.fillStyle = "#c9a45c";
  ctx.fill();
  hexPath(ctx, x, y, r * 0.774);
  ctx.fillStyle = "#d8483f";
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, y, r * 0.226, 0, Math.PI * 2);
  ctx.fillStyle = "#f8f0d8";
  ctx.fill();
}

export async function copyText(text, container = document.body) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* fall through to the legacy path */ }
  if (!container.isConnected || container.matches("dialog:not([open])")) return false;
  const previous = document.activeElement;
  const ta = document.createElement("textarea");
  try {
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0";
    container.appendChild(ta);
    ta.focus({ preventScroll: true });
    ta.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    ta.remove();
    if (previous?.isConnected) previous.focus({ preventScroll: true });
  }
}

function spaced(ctx, px) {
  if ("letterSpacing" in ctx) ctx.letterSpacing = px + "px";
}

/**
 * Compose the share image.
 * info: {renderMap(canvas, w, h) → bool, lens (an expanded lens object or null), formatValue?(lens, t) → string
 *        (the legend's end values; legendValue by default), selection: {kind: "city" | "state" | "constituency", name, sub} | null}
 */
export function composeImage(info, { height = IMG_H } = {}) {
  const imgH = Math.max(CAPTION_H + 100, Math.round(height)); // a shorter frame serves 1.91:1 social cards
  const cv = document.createElement("canvas");
  cv.width = IMG_W;
  cv.height = imgH;
  const ctx = cv.getContext("2d");
  const mapH = imgH - CAPTION_H;

  // --- map ---
  ctx.fillStyle = "#0d2a47";
  ctx.fillRect(0, 0, IMG_W, mapH);
  const map = document.createElement("canvas");
  map.width = IMG_W;
  map.height = mapH;
  let ok = false;
  try {
    ok = info.renderMap(map, IMG_W, mapH);
  } catch (err) {
    console.warn("share: map render failed", err);
  }
  if (ok) ctx.drawImage(map, 0, 0);

  // --- caption strip ---
  const y0 = mapH;
  const g = ctx.createLinearGradient(0, y0, 0, imgH);
  g.addColorStop(0, "#24364a");
  g.addColorStop(1, "#111a25");
  ctx.fillStyle = g;
  ctx.fillRect(0, y0, IMG_W, CAPTION_H);
  ctx.fillStyle = "#c9a45c";
  ctx.fillRect(0, y0, IMG_W, 3);
  ctx.fillStyle = "rgba(0,0,0,.6)";
  ctx.fillRect(0, y0 + 3, IMG_W, 1);
  ctx.fillStyle = "rgba(236,208,142,.25)";
  ctx.fillRect(0, y0 + 7, IMG_W, 1);
  const cy = y0 + CAPTION_H / 2 + 3;

  // Emblem + title
  const ex = 64;
  emblem(ctx, ex, cy, 32);

  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#ecd08e";
  ctx.font = `bold 36px ${SERIF}`;
  spaced(ctx, 5);
  ctx.fillText("SINGAPORE", 112, cy + 2);
  spaced(ctx, 0);
  ctx.fillStyle = "#b9ab88";
  ctx.font = `italic 17px ${SERIF}`;
  ctx.fillText("A strategy-map atlas of the island, town by town", 114, cy + 28);

  // Lens + legend ramp
  const mx = 640;
  const lens = info.lens;
  const iconOk = (id) => id && hasIcon(id);
  const lensIcon = lens ? (iconOk(lens.icon) ? lens.icon : null) : "terrain";
  if (lensIcon) drawIcon(ctx, lensIcon, mx + 20, cy - 16, 40, { shadow: true });
  else if (lens?.emoji) {
    // A lens without a drawn icon yet: its emoji.
    ctx.font = `28px ${SANS}`;
    ctx.fillStyle = "#ecd08e";
    ctx.textAlign = "center";
    ctx.fillText(lens.emoji, mx + 20, cy - 6);
    ctx.textAlign = "left";
  }
  ctx.fillStyle = "#ecd08e";
  ctx.font = `24px ${SERIF}`;
  spaced(ctx, 1.5);
  ctx.fillText((lens ? lens.name : "Terrain").toUpperCase() + (lens ? " LENS" : ""), mx + 50, cy - 8);
  spaced(ctx, 0);
  const fmt = typeof info.formatValue === "function" ? info.formatValue : legendValue;
  if (lens?.format === "category" && lens.categories?.length) {
    // A category lens: its most common categories on the map, as swatches (two rows of three). A lens of constituencies
    // lists none: the six with the most hexes would be a ranking of constituencies.
    const top = namesOnly(lens) ? [] : categoryCounts(lens).slice(0, 6);
    ctx.font = `13px ${SANS}`;
    top.forEach(({ cat }, k) => {
      const x = mx + 50 + (k % 3) * 128, y = cy + 2 + Math.floor(k / 3) * 20;
      ctx.fillStyle = "rgba(0,0,0,.6)";
      ctx.fillRect(x - 1, y - 1, 14, 14);
      ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(cat.color || "") ? cat.color : "#888";
      ctx.fillRect(x, y, 12, 12);
      ctx.fillStyle = "#d8cba8";
      ctx.fillText(fit(ctx, cat.name || String(cat.id), 106), x + 18, y + 11);
    });
  } else if (lens?.ramp?.length) {
    const rx = mx + 50, ry = cy + 4, rw = 330, rh = 12;
    const rg = ctx.createLinearGradient(rx, 0, rx + rw, 0);
    lens.ramp.forEach((c, i) => rg.addColorStop(i / (lens.ramp.length - 1), c));
    ctx.fillStyle = "rgba(0,0,0,.6)";
    ctx.fillRect(rx - 1, ry - 1, rw + 2, rh + 2);
    ctx.fillStyle = rg;
    ctx.fillRect(rx, ry, rw, rh);
    let lo = Infinity, hi = -Infinity;
    const vals = lens.values || [];
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (v == null || !Number.isFinite(v)) continue;
      if (lens.scale === "log" && v === 0) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    const hasValues = Number.isFinite(lo) && Number.isFinite(hi);
    const hasNewEstates = !!(lens.new_estates && typeof lens.new_estates === "object" && Object.keys(lens.new_estates).length);
    const d0 = lens.domain?.[0], d1 = lens.domain?.[1];
    // Match #legend: prefix clamped linear/log domain ends with ≤ / ≥ when values exceed the colour domain
    // (or when values array wasn't supplied, keep legacy fallback except 0).
    const clampLo = d0 !== 0 && (hasValues ? lo < d0 : true);
    const clampHi = hasNewEstates || (hasValues ? hi > d1 : true);
    let leftTxt = String(fmt(lens, 0) || "").replace(/^≤\s*/, "");
    let rightTxt = String(fmt(lens, 1) || "").replace(/^≥\s*(?!\s)/, "");
    if (/^≥\s/.test(String(fmt(lens, 1) || "")) && !(Array.isArray(lens.lower_bound) && lens.lower_bound.includes("data"))) {
      rightTxt = String(fmt(lens, 1) || "").replace(/^≥\s*/, "");
    }
    ctx.font = `14px ${SANS}`;
    ctx.fillStyle = "#d8cba8";
    ctx.textAlign = "left";
    ctx.fillText((clampLo ? "≤ " : "") + leftTxt, rx, ry + rh + 18);
    ctx.textAlign = "right";
    ctx.fillText((clampHi && !/^(?:≥|≈\s*≥)/.test(rightTxt) ? "≥ " : "") + rightTxt, rx + rw, ry + rh + 18);
    ctx.textAlign = "left";
  } else {
    ctx.font = `15px ${SANS}`;
    ctx.fillStyle = "#b9ab88";
    ctx.fillText("Land use, land cover, relief, rivers and resources", mx + 50, cy + 16);
  }

  // Selection, credits, site
  const rx = IMG_W - 44;
  ctx.textAlign = "right";
  const sel = info.selection;
  if (sel?.name) {
    ctx.font = `13px ${SANS}`;
    ctx.fillStyle = "#b9ab88";
    spaced(ctx, 2);
    ctx.fillText(sel.kind === "state" ? "REGION" : sel.kind === "constituency" ? "CONSTITUENCY" : "TOWN", rx, cy - 30);
    spaced(ctx, 0);
    ctx.font = `bold 24px ${SERIF}`;
    ctx.fillStyle = "#f3e6c4";
    ctx.fillText(fit(ctx, sel.name, 460), rx, cy - 6);
  }
  ctx.font = `14px ${SANS}`;
  if (ctx.measureText(CREDIT).width > CREDIT_W) ctx.font = `12px ${SANS}`;
  ctx.fillStyle = "#b9ab88";
  ctx.fillText(CREDIT, rx, cy + 20);
  ctx.font = `bold 17px ${SERIF}`;
  ctx.fillStyle = "#c9a45c";
  spaced(ctx, 1);
  ctx.fillText(siteLabel(), rx, cy + 42);
  spaced(ctx, 0);
  ctx.textAlign = "left";

  // Thin gold frame around the whole picture
  ctx.strokeStyle = "rgba(201,164,92,.85)";
  ctx.lineWidth = 2;
  ctx.strokeRect(1, 1, IMG_W - 2, imgH - 2);
  return cv;
}

function fit(ctx, text, maxW) {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 3 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
  return t + "…";
}

/**
 * opts: {button, getInfo() → composeImage info, fileName() → string, onToast(msg)}
 */
export function initShare(opts) {
  const btn = opts.button;
  const pop = document.getElementById("share-pop");
  if (!btn || !pop) return { close() {}, get isOpen() { return false; } };
  let restore = null;
  let exporting = false;

  pop.innerHTML = `
    <div class="sp-title">Share this view</div>
    <button class="sp-item" data-act="copy">${icon("share", "🔗", { size: 16 })}<span>Copy link</span></button>
    <button class="sp-item" data-act="image">${icon("terrain", "🖼️", { size: 16 })}<span>Download image <span class="muted">1600×900 PNG</span></span></button>
    <div class="sp-status" role="status" aria-live="polite"></div>
    <input class="sp-url" type="text" readonly hidden aria-label="Link to this view">`;
  const status = pop.querySelector(".sp-status");
  const urlBox = pop.querySelector(".sp-url");

  function position() {
    const r = btn.getBoundingClientRect();
    const w = pop.offsetWidth || 250;
    pop.style.top = r.bottom + 8 + "px";
    pop.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.right - w)) + "px";
  }
  function open() {
    restore = document.activeElement;
    if (!exporting) status.textContent = "";
    urlBox.hidden = true;
    pop.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    position();
    pop.querySelector(".sp-item")?.focus();
  }
  function close(restoreFocus = true) {
    if (pop.hidden) return;
    pop.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (restoreFocus && restore && document.contains(restore)) restore.focus();
  }
  btn.addEventListener("click", () => (pop.hidden ? open() : close()));
  document.addEventListener("pointerdown", (e) => {
    if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) close(false);
  });
  window.addEventListener("resize", () => !pop.hidden && position());
  pop.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const f = [...pop.querySelectorAll('button:not([disabled]), input:not([hidden]), [tabindex]:not([tabindex="-1"])')]
      .filter((el) => el.offsetParent !== null);
    if (!f.length) return;
    e.preventDefault();
    const k = f.indexOf(document.activeElement);
    const next = k < 0 ? f[0] : f[(k + (e.shiftKey ? -1 : 1) + f.length) % f.length];
    next?.focus();
  });

  pop.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b) return;
    if (b.dataset.act === "copy") {
      opts.beforeCopy?.();
      const link = location.href;
      if (await copyText(link)) {
        status.textContent = "Link copied to the clipboard";
        opts.onToast?.("Link copied");
      } else {
        status.textContent = "Copy this link:";
        urlBox.hidden = false;
        urlBox.value = link;
        urlBox.focus();
        urlBox.select();
      }
    } else if (b.dataset.act === "image") {
      if (exporting) return;
      exporting = true;
      b.setAttribute("aria-disabled", "true");
      status.textContent = "Drawing the map…";
      try {
        await new Promise((r) => setTimeout(r, 30)); // let the status paint
        const info = opts.getInfo();
        const fileName = opts.fileName();
        const cv = composeImage(info);
        const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
        if (!blob) throw new Error("toBlob failed");
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        status.textContent = `Saved ${a.download}`;
      } catch (err) {
        console.warn(err);
        status.textContent = "Could not create the image in this browser.";
      } finally {
        exporting = false;
        b.removeAttribute("aria-disabled");
      }
    }
  });

  return {
    open,
    close,
    get isOpen() { return !pop.hidden; },
  };
}
