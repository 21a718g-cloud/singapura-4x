import { createDataLoader, loadJSON, checkReleaseSkew } from "./app/data.js";
import { Camera } from "./camera.js";
import { prepareWorld, applyLens, stateIndex, expandLens } from "./world.js";
import * as mapRender from "./render/map.js";
import { drawBanners } from "./render/banners.js";
import { renderTopbar } from "./ui/topbar.js";
import { showCellTooltip, showCityTooltip, showHtmlTooltip, showResourceTooltip, hideTooltip } from "./ui/tooltip.js";
import { initHexInspector } from "./ui/hexInspector.js";
import { initLensDock } from "./ui/lenses.js";
import { openCityPanel, closeCityPanel, fillConstituencySection } from "./ui/cityPanel.js";
import { openStatePanel } from "./ui/statePanel.js";
import { openConstituencyPanel } from "./ui/constituencyPanel.js";
import { installSheetSwipe, focusHeading, setWayBack, closeToWayBack } from "./ui/infoPanel.js";
import { initPedia } from "./ui/pedia.js";
import { initYieldReports } from "./ui/yieldReport.js";
import { icon } from "./ui/icon.js";
import { initSearch } from "./app/search.js";
import { prepareGovernment, usable, seatsText } from "./app/government.js";
import { createEmitter, createHashState, createModes, createUi, createMapToggles } from "./app/api.js";
import { drawHighlight, drawOverlays, invalidateHighlight, highlightBounds } from "./render/overlays.js";
import { resourceFilterSig, layerActive, layerError, Z as LAYER_Z, hexPath } from "./render/map.js";
import { warmTerrainStep, GLYPHS_MIN_RPX } from "./render/art/terrain.js";
import { installExtensions } from "./ext/index.js";
import { initShare } from "./app/share.js";
import { initHelp } from "./app/help.js";

const { drawStatic, drawOverlay, OCEAN_BG } = mapRender;

// Optional data files (docs/DATA_CONTRACTS.md). Small map-layer files are fetched right after the first frame; the
// others only when something asks for them (app.loadData(name)). A missing file (404) loads as null.
// transport.json (the Transport advisor's file) is the fourth eager file; government.json (who sits for each
// constituency, named in the hex tooltip) is the fifth.
const EAGER_DATA = ["infrastructure", "transport", "wonders", "trade", "government"];

// cities.json and states.json are objects ({version, vintage, sources, rules, ..., cities | states: [rows]}); the app
// works on their rows, usaciv's bare lists. Returns the rows, or null.
const rowsOf = (doc, key) => (Array.isArray(doc) ? doc : Array.isArray(doc?.[key]) ? doc[key] : null);

// The picker needs metadata. Expand the per-cell fields only when the map, a legend or an advisor uses them.
function lazyLens(lens, w) {
  if (Array.isArray(lens.values)) return lens;
  const prepared = { ...lens };
  const fields = ["values"];
  if (Array.isArray(lens.counts)) fields.push("cellCounts");
  if (lens.new_estates) fields.push("estateCells");
  if (Array.isArray(lens.zone_of)) fields.push("cellZone");
  for (const key of fields) {
    Object.defineProperty(prepared, key, {
      configurable: true,
      enumerable: true,
      get() {
        const expanded = expandLens(lens, w.raw, w.landCells);
        for (const field of fields) {
          Object.defineProperty(prepared, field, { configurable: true, enumerable: true, writable: true, value: expanded[field] });
        }
        return prepared[key];
      },
    });
  }
  return prepared;
}

const PANEL_W = 394; // city panel width + margins (css #city-panel)
const TOPBAR_H = 40;
const CACHE_MARGIN = 220; // css px of map rendered beyond each edge of the viewport, so pans are a blit
const MAX_MAP_DPR = 1.5; // cap canvas backing-store DPR while keeping HTML/CSS UI crisp at native Retina resolution
const PAN_LEAD = 0.6; // a pan that runs off the cache re-renders it shifted this share of the margin ahead
const DOUBLE_MS = 260;
const SELECT_ANIM_MS = 33; // ~30 fps while a state's border highlight animates
const mobileMq = typeof matchMedia === "function" ? matchMedia("(max-width: 700px)") : null;
const isMobile = () => !!mobileMq?.matches;
const topbarH = () => (isMobile() ? 68 : TOPBAR_H);

async function main() {
  const [world, citiesFile, nation, resources, statesFile] = await Promise.all([
    loadJSON("world"), loadJSON("cities"), loadJSON("nation"),
    loadJSON("resources", true), loadJSON("states", true),
  ]);
  // The 55 towns (planning areas), largest population first; the five regions in world.json order (CR ... WR).
  const cities = rowsOf(citiesFile, "cities");
  if (!cities) throw new Error("data/cities.json has no town rows");
  const states = rowsOf(statesFile, "states");
  // The whole files, for their vintage, sources and rule texts (the panels, the Almanac and the reports quote them).
  const citiesDoc = citiesFile && !Array.isArray(citiesFile) ? citiesFile : null;
  const statesDoc = statesFile && !Array.isArray(statesFile) ? statesFile : null;
  const w = prepareWorld(world, cities, { resources });
  const lensFile = { available: null, vintage: "", groups: [], lenses: [] };
  const state = {
    cities, lens: null, band: null, hoverCell: -1, selectedCity: null, selectedState: null, showResources: !!w.resources,
    // The constituency whose panel is open and whose hexes are outlined: a record of government.json, or null. It belongs
    // to no town and no region, so it is a selection of its own that the extensions read as they read the other two
    // (the advisors give way to it under 1150 px, and do not fly the camera back from it).
    pickedConstituency: null,
    highlight: null, // {cells?, cities?, states?, resources?, dimOthers?, color?} (render/overlays.js)
    resourceFilter: null, // {types?: Set<typeId>, minValue?: number}
  };
  const lensById = new Map();
  const cityById = new Map(cities.map((c) => [c.id, c]));
  const overlays = []; // app.registerOverlay(), sorted by z
  const staticLayers = []; // app.registerStaticLayer(), sorted by z (stable): drawn inside the cached static map
  const events = createEmitter();
  const panelEl = document.getElementById("city-panel");
  // The extension API object; filled in under "extension API" below, before anything can run against it.
  const app = {};
  const modes = createModes(app);
  events.on("mode", () => hideTooltip()); // a stale tooltip must not float over a mode's panels
  let ui = null;
  let hexInspector = null;
  let snapshot = null;
  let cachedPanelW = 0;
  if (panelEl && typeof ResizeObserver === "function") {
    new ResizeObserver(() => { cachedPanelW = panelEl.offsetWidth || 0; }).observe(panelEl);
  }

  const canvas = document.getElementById("map");
  const ctx = canvas.getContext("2d");
  const hoverCanvas = document.getElementById("map-hover");
  const hctx = hoverCanvas ? hoverCanvas.getContext("2d") : null;
  let hoverDirty = null; // {x, y, w, h} in device px on #map-hover
  const cam = new Camera(world.width, world.height);
  // Closest zoom: a hex (radius 25 map units = 250 m) 150 px from centre to corner, so single blocks are easy to pick out.
  cam.maxScale = 150 / w.grid.R;
  let dpr = 1;
  let hits = [];
  let ready = false;
  let queued = false;
  let settlePending = false;
  let lastPointerAt = 0;
  let lastWheelAt = 0;
  let userMoved = false;
  let gestureZoom = false; // a two-finger pinch is in progress: keep blitting the scaled cache, render at the end
  let dockFramed = false; // the camera was framed for open docks (onDocksChanged) and the user has not moved it since
  let lastFrame = 0;
  let animTimer = 0;
  let lastCamSig = "";
  let lastUrlCamSig = "";
  // ms per static render / frame / idle warm-up strip, and the time of the first frame (ms since navigation start)
  const perf = { static: [], frame: [], warm: [], firstFrame: null };

  const sources = [];
  const pedia = initPedia({
    loadSources: () => loadData("sources"),
    pageChanged: () => { if (!url.isApplying()) url.soon(); },
    world, nation, lenses: lensFile, sources, w, resources, states, cities,
    citiesFile: citiesDoc, statesFile: statesDoc,
  });
  const help = initHelp({
    towns: cities.length, subzones: world.counties?.length, regions: world.states?.length,
    regionNames: (world.states || []).map((s) => s.abbr || s.name), hexM: world.grid.radius * w.unitM, vintage: nation.vintage,
  });

  // --- static layer cache ----------------------------------------------------------------------------------------
  // Tiles, glyphs, rivers, borders, labels and resources are rendered into an offscreen canvas covering the view
  // plus a margin. Panning blits it; zooming blits it scaled and re-renders once the camera settles.
  const cache = { cv: document.createElement("canvas"), key: null, vp: null, hits: { resources: [] } };
  const cctx = cache.cv.getContext("2d");
  let panScratch = null, pctx = null;
  // Whole-island backdrop (without screen-sized labels or resource discs) blitted behind `cache.cv` whenever a
  // zoom-out exposes map beyond the previous close-up viewport, so outer town banners always sit on real land.
  const FOG_OUTER_BG = "#172f49"; // OCEAN_BG under map.js drawEdgeFog's outer 0.92 sea-mist veil
  const overview = { cv: document.createElement("canvas"), key: null, vp: null };
  const octx = overview.cv.getContext("2d");
  // Each active layer's id and own sig() are part of the key at scale `s`, so toggling or restyling an active layer
  // re-renders immediately, while crossing minRpx mid-zoom waits cleanly for the zoom to settle.
  const layersSig = (s = cam.scale) => {
    const Rpx = w.grid.R * s;
    const parts = [];
    for (const l of staticLayers) {
      if (!layerActive(l, Rpx)) continue;
      let sig = "";
      try {
        sig = typeof l.sig === "function" ? String(l.sig() ?? "") : "";
      } catch (err) {
        layerError(l, "sig", err);
      }
      parts.push(`${l.id}:${sig}`);
    }
    return parts.join(";");
  };
  const cacheKey = (s = cam.scale) =>
    `${state.lens?.id ?? "terrain"}|${String(state.band ?? "")}|${state.showResources ? 1 : 0}|${dpr}|${cam.w}x${cam.h}` +
    `|${resourceFilterSig(state.resourceFilter)}|${layersSig(s)}`;
  const overviewScale = () => Math.min(1680 / (world.width + 560), 1120 / (world.height + 560));
  const overviewKey = () =>
    `${state.lens?.id ?? "terrain"}|${String(state.band ?? "")}|${dpr}|${layersSig(overviewScale())}`;
  function ensureOverview() {
    const os = overviewScale();
    const key = overviewKey();
    if (overview.vp && overview.key === key) return overview;
    const padU = 280; // covers map.js drawEdgeFog's 260-unit mist band
    const cssW = (world.width + 2 * padU) * os, cssH = (world.height + 2 * padU) * os;
    const W = Math.max(1, Math.ceil(cssW * dpr)), H = Math.max(1, Math.ceil(cssH * dpr));
    if (overview.cv.width !== W || overview.cv.height !== H) {
      overview.cv.width = W;
      overview.cv.height = H;
    }
    const vp = { x0: -padU, y0: -padU, x1: world.width + padU, y1: world.height + padU, s: os, dpr, cssW, cssH };
    drawStatic(octx, vp, w, {
      lens: state.lens, showResources: false, labels: false, layers: staticLayers, app,
    });
    overview.vp = vp;
    overview.key = key;
    return overview;
  }

  // lead: [-1|0|1, -1|0|1], the direction a pan ran off the cache; the new cache reaches further that way (and less
  // the other way, same size), so a steady pan re-renders less often.
  function renderStatic(lead = null) {
    const t0 = performance.now();
    const s = cam.scale;
    const v = cam.view();
    const m = CACHE_MARGIN / s;
    const ox = lead ? lead[0] * PAN_LEAD * m : 0, oy = lead ? lead[1] * PAN_LEAD * m : 0;
    const cssW = cam.w + 2 * CACHE_MARGIN, cssH = cam.h + 2 * CACHE_MARGIN;
    // Snap (x0, y0) to exact device-pixel increments so stationary/panning cache blits are 1:1 integer pixel copies
    // and incremental strip shifts join with zero subpixel seam.
    const stepU = 1 / (s * dpr);
    const x0 = Math.round((v.x0 - m + ox) * s * dpr) * stepU;
    const y0 = Math.round((v.y0 - m + oy) * s * dpr) * stepU;
    const vp = { x0, y0, x1: x0 + cssW / s, y1: y0 + cssH / s, s, dpr, cssW, cssH };
    const W = Math.ceil(vp.cssW * dpr), H = Math.ceil(vp.cssH * dpr);
    const nextKey = cacheKey(s);
    const prevVp = cache.vp;
    let didIncremental = false;
    if (
      lead && prevVp && cache.key === nextKey && Math.abs(s - prevVp.s) <= 1e-6 &&
      w.grid.R * s >= 13 && cache.cv.width === W && cache.cv.height === H
    ) {
      const sx = Math.round((x0 - prevVp.x0) * s * dpr);
      const sy = Math.round((y0 - prevVp.y0) * s * dpr);
      if ((sx !== 0 || sy !== 0) && Math.abs(sx) < W * 0.55 && Math.abs(sy) < H * 0.55) {
        if (!panScratch) { panScratch = document.createElement("canvas"); pctx = panScratch.getContext("2d"); }
        if (panScratch.width !== W || panScratch.height !== H) { panScratch.width = W; panScratch.height = H; }
        pctx.setTransform(1, 0, 0, 1, 0, 0);
        pctx.drawImage(cache.cv, 0, 0);
        const rx0 = sx < 0 ? -sx : 0, rx1 = sx > 0 ? W - sx : W;
        const ry0 = sy < 0 ? -sy : 0, ry1 = sy > 0 ? H - sy : H;
        cctx.setTransform(1, 0, 0, 1, 0, 0);
        cctx.drawImage(panScratch, sx > 0 ? sx : 0, sy > 0 ? sy : 0, rx1 - rx0, ry1 - ry0, rx0, ry0, rx1 - rx0, ry1 - ry0);
        const padU = 3.6 * w.grid.R;
        const toWorldBox = (px0, py0, pw, ph) => ({
          x0: x0 + px0 * stepU - padU,
          y0: y0 + py0 * stepU - padU,
          x1: x0 + (px0 + pw) * stepU + padU,
          y1: y0 + (py0 + ph) * stepU + padU,
        });
        const clipWorld = [];
        cctx.save();
        cctx.setTransform(1, 0, 0, 1, 0, 0);
        cctx.beginPath();
        if (sx !== 0) {
          const vx = sx > 0 ? W - sx : 0, vw = Math.abs(sx);
          cctx.rect(vx, 0, vw, H);
          clipWorld.push(toWorldBox(vx, 0, vw, H));
        }
        if (sy !== 0) {
          const hy = sy > 0 ? H - sy : 0, hh = Math.abs(sy);
          cctx.rect(rx0, hy, rx1 - rx0, hh);
          clipWorld.push(toWorldBox(rx0, hy, rx1 - rx0, hh));
        }
        cctx.clip();
        const hitsOut = {};
        drawStatic(cctx, vp, w, {
          lens: state.lens, showResources: state.showResources, resourceFilter: state.resourceFilter, selectedCity: state.selectedCity, hits: hitsOut,
          layers: staticLayers, app, clipWorld,
        });
        cctx.restore();
        cache.hits = { resources: hitsOut.resources || [] };
        didIncremental = true;
      }
    }
    if (!didIncremental) {
      if (cache.cv.width !== W || cache.cv.height !== H) {
        cache.cv.width = W;
        cache.cv.height = H;
      }
      const hitsOut = {};
      drawStatic(cctx, vp, w, {
        lens: state.lens, showResources: state.showResources, resourceFilter: state.resourceFilter, selectedCity: state.selectedCity, hits: hitsOut,
        layers: staticLayers, app,
      });
      cache.hits = { resources: hitsOut.resources || [] };
    }
    cache.vp = vp;
    cache.key = nextKey;
    record(perf.static, performance.now() - t0);
  }

  // --- sprite warm-up & non-blocking zoom settle -----------------------------------------------------------------
  // Cold terrain/urban sprite generation at near/close zooms is sliced into bounded millisecond budgets so neither
  // zoom settles nor idle pre-warming can ever freeze mouse hover or 60 fps animations.
  function warmCellsFor(cx, cy, s) {
    const hw = (cam.w / 2 + CACHE_MARGIN) / s, hh = (cam.h / 2 + CACHE_MARGIN) / s;
    const { r0, r1, c0, c1 } = w.grid.range(cx - hw, cy - hh, cx + hw, cy + hh);
    const cells = [];
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const i = r * w.grid.cols + c;
        if (!w.water[i]) cells.push(i);
      }
    }
    return cells;
  }

  let settleWarm = { sig: "", cells: null, idx: 0 };
  function stepSettleWarm(cx, cy, s, budgetMs) {
    const sig = `${Math.round(cx * 2)},${Math.round(cy * 2)},${s.toFixed(5)}|${dpr}`;
    if (settleWarm.sig !== sig) {
      settleWarm = { sig, cells: warmCellsFor(cx, cy, s), idx: 0 };
    }
    if (settleWarm.idx >= settleWarm.cells.length) return true;
    settleWarm.idx = warmTerrainStep(w, settleWarm.cells, settleWarm.idx, budgetMs, {
      Rpx: w.grid.R * s, s, dpr,
    });
    return settleWarm.idx >= settleWarm.cells.length;
  }

  const WARM_STEPS = [1.25, 2.0, 0.8]; // one wheel notch in, one double-click 2x zoom in, and one notch out
  const warm = { handle: 0, timer: 0, jobs: [], sig: "" };
  const idle = typeof requestIdleCallback === "function"
    ? (fn) => requestIdleCallback(fn, { timeout: 2000 })
    : (fn) => setTimeout(() => fn({ timeRemaining: () => 8, didTimeout: false }), 250);
  const cancelIdle = typeof cancelIdleCallback === "function" ? cancelIdleCallback : clearTimeout;
  const warmSig = () => `${cam.x},${cam.y},${cam.scale}|${cacheKey()}`;
  function scheduleWarm() {
    if (warm.handle) { cancelIdle(warm.handle); warm.handle = 0; }
    if (warm.timer) { clearTimeout(warm.timer); warm.timer = 0; }
    warm.jobs = [];
    warm.sig = warmSig();
    const needOverview = !overview.vp || overview.key !== overviewKey();
    if (!state.lens) {
      for (const f of WARM_STEPS) {
        const s = cam.clampScale(cam.scale * f);
        if (Math.abs(s / cam.scale - 1) < 0.05 || w.grid.R * s <= GLYPHS_MIN_RPX) continue;
        const cells = warmCellsFor(cam.x, cam.y, s);
        if (cells.length) warm.jobs.push({ cells, idx: 0, s, dpr });
      }
    }
    if (warm.jobs.length || needOverview) warm.handle = idle(runWarm);
  }
  function runWarm(deadline) {
    warm.handle = 0;
    if (document.hidden || cam.moving || gestureZoom || settlePending || warm.sig !== warmSig()) { warm.jobs = []; return; }
    const needOverview = !overview.vp || overview.key !== overviewKey();
    if (performance.now() - lastPointerAt < 220) {
      warm.timer = setTimeout(() => { warm.timer = 0; if (warm.jobs.length || needOverview) warm.handle = idle(runWarm); }, 240);
      return;
    }
    const t0 = performance.now();
    try {
      if (needOverview && deadline.timeRemaining() > 5) ensureOverview();
      while (warm.jobs.length && performance.now() - t0 < 3.5 && deadline.timeRemaining() > 3) {
        const job = warm.jobs[0];
        job.idx = warmTerrainStep(w, job.cells, job.idx, 3.5 - (performance.now() - t0), {
          Rpx: w.grid.R * job.s, s: job.s, dpr: job.dpr,
        });
        if (job.idx >= job.cells.length) warm.jobs.shift();
      }
      record(perf.warm, performance.now() - t0);
    } catch (err) {
      console.warn("sprite warm-up failed", err);
      warm.jobs = [];
    }
    if (warm.jobs.length || (!overview.vp || overview.key !== overviewKey())) warm.handle = idle(runWarm);
  }

  function record(list, ms) {
    list.push(ms);
    if (list.length > 60) list.shift();
  }

  function drawHover() {
    if (!hctx) return;
    hctx.setTransform(1, 0, 0, 1, 0, 0);
    if (hoverDirty) {
      hctx.clearRect(hoverDirty.x, hoverDirty.y, hoverDirty.w, hoverDirty.h);
      hoverDirty = null;
    }
    const inspecting = (hexInspector?.cell ?? -1) >= 0;
    const cell = inspecting ? hexInspector.cell : state.hoverCell;
    if (!(cell >= 0)) return;
    const s = cam.scale;
    const k = cache.vp ? s / cache.vp.s : 1;
    const snap = Math.abs(k - 1) < 1e-4;
    const tx = snap ? Math.round(dpr * (cam.w / 2 - cam.x * s)) : dpr * (cam.w / 2 - cam.x * s);
    const ty = snap ? Math.round(dpr * (cam.h / 2 - cam.y * s)) : dpr * (cam.h / 2 - cam.y * s);
    hctx.setTransform(dpr * s, 0, 0, dpr * s, tx, ty);
    hexPath(hctx, w.grid, cell);
    hctx.lineJoin = "round";
    if (inspecting) {
      hctx.strokeStyle = "#111923";
      hctx.lineWidth = 5 / s;
      hctx.stroke();
    }
    hctx.strokeStyle = "rgba(255,240,200,.9)";
    hctx.lineWidth = (inspecting ? 3 : 2) / s;
    hctx.stroke();
    const pad = Math.ceil(w.grid.R * s * dpr + 4 * dpr + 4);
    const cx = Math.round(w.grid.cx(cell) * dpr * s + tx);
    const cy = Math.round(w.grid.cy(cell) * dpr * s + ty);
    const x = Math.max(0, cx - pad), y = Math.max(0, cy - pad);
    const x1 = Math.min(hoverCanvas.width, cx + pad), y1 = Math.min(hoverCanvas.height, cy + pad);
    if (x1 > x && y1 > y) hoverDirty = { x, y, w: x1 - x, h: y1 - y };
  }

  function draw(moving) {
    const t0 = performance.now();
    const v = cam.view();
    const c = cache.vp;
    const ratio = c ? cam.scale / c.s : 1;
    // During an eased zoom, pinch or flight, blit the existing cache scaled at 60 fps and pre-warm destination
    // sprites in small slices so landing is nearly free. Evaluating cacheKey at `c.s` while zooming keeps minRpx
    // crossings from forcing synchronous mid-zoom static renders before the camera settles.
    const settling = moving || gestureZoom;
    const zoomMoving = settling && (!!cam.flight || !!cam.zoomTarget || gestureZoom || Math.abs(ratio - 1) > 1e-3);
    const sameKey = c && cache.key === cacheKey(zoomMoving ? c.s : cam.scale);
    const covers = sameKey && v.x0 >= c.x0 && v.y0 >= c.y0 && v.x1 <= c.x1 && v.y1 <= c.y1;
    if (zoomMoving && !gestureZoom && !state.lens) {
      if (cam.flight && w.grid.R * cam.flight.s1 > GLYPHS_MIN_RPX) {
        stepSettleWarm(cam.flight.x1, cam.flight.y1, cam.flight.s1, 4.5);
      } else if (cam.zoomTarget && t0 - lastWheelAt > 65 && w.grid.R * cam.zoomTarget.scale > GLYPHS_MIN_RPX) {
        const z = cam.zoomTarget;
        const [wx, wy] = cam.toWorld(z.sx, z.sy);
        stepSettleWarm(wx - (z.sx - cam.w / 2) / z.scale, wy - (z.sy - cam.h / 2) / z.scale, z.scale, 4.5);
      }
    }
    if (!sameKey) {
      settlePending = false;
      settleWarm.sig = "";
      renderStatic(null);
      if (!settling) scheduleWarm();
    } else if (!zoomMoving && (!covers || Math.abs(ratio - 1) > 1e-3)) {
      const pan = !covers && Math.abs(ratio - 1) <= 1e-3 && !gestureZoom
        ? [v.x0 < c.x0 ? -1 : v.x1 > c.x1 ? 1 : 0, v.y0 < c.y0 ? -1 : v.y1 > c.y1 ? 1 : 0] : null;
      if (!pan && !state.lens && w.grid.R * cam.scale > GLYPHS_MIN_RPX && !stepSettleWarm(cam.x, cam.y, cam.scale, 8.5)) {
        settlePending = true;
      } else {
        settlePending = false;
        settleWarm.sig = "";
        renderStatic(pan);
        if (!settling) scheduleWarm();
      }
    } else {
      settlePending = false;
    }

    const vp = cache.vp;
    const k = cam.scale / vp.s;
    const [dx, dy] = cam.toScreen(vp.x0, vp.y0);
    const snap = Math.abs(k - 1) < 1e-4;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (snap) {
      const rx = Math.round(dx * dpr), ry = Math.round(dy * dpr);
      if (rx > 0 || ry > 0 || rx + cache.cv.width < canvas.width || ry + cache.cv.height < canvas.height) {
        ctx.fillStyle = OCEAN_BG;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(cache.cv, rx, ry);
    } else {
      const cw = vp.cssW * k, ch = vp.cssH * k;
      const uncovered = dx > 0.5 || dy > 0.5 || dx + cw < cam.w - 0.5 || dy + ch < cam.h - 0.5;
      ctx.fillStyle = uncovered ? FOG_OUTER_BG : OCEAN_BG;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = true;
      if (uncovered || k < 0.7) {
        const ov = ensureOverview();
        const ok = cam.scale / ov.vp.s;
        const [odx, ody] = cam.toScreen(ov.vp.x0, ov.vp.y0);
        ctx.drawImage(ov.cv, odx, ody, ov.vp.cssW * ok, ov.vp.cssH * ok);
      }
      const patchAlpha = k < 0.7 ? Math.max(0, Math.min(1, (k - 0.3) / 0.4)) : 1;
      if (patchAlpha > 0.01) {
        if (patchAlpha < 1) ctx.globalAlpha = patchAlpha;
        ctx.drawImage(cache.cv, dx, dy, cw, ch);
        if (patchAlpha < 1) ctx.globalAlpha = 1;
      }
    }

    const s = cam.scale;
    const tx = snap ? Math.round(dpr * (cam.w / 2 - cam.x * s)) : dpr * (cam.w / 2 - cam.x * s);
    const ty = snap ? Math.round(dpr * (cam.h / 2 - cam.y * s)) : dpr * (cam.h / 2 - cam.y * s);
    ctx.setTransform(dpr * s, 0, 0, dpr * s, tx, ty);
    drawOverlay(ctx, cam, w, state, performance.now(), { skipHover: !!hctx });
    if (state.highlight) drawHighlight(ctx, cam, w, state, { resourceHits: cache.hits.resources, items: resources?.items, cityById });
    if (overlays.length) drawOverlays(ctx, cam, overlays, app, { dpr, zMax: 100 });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // Plates of cities beside an open dock stay clear of it (desktop docks only; phones use a bottom sheet), and every
    // plate stays below the top bar.
    const d = isMobile() ? null : dockState();
    const tbh = topbarH();
    state.bannerBounds = d && d.open ? { x0: d.l, x1: cam.w - d.r, y0: tbh } : { y0: tbh };
    state.moving = settling || settlePending;
    state.zooming = zoomMoving || (settlePending && Math.abs(ratio - 1) > 1e-3);
    hits = drawBanners(ctx, cam, w, state, nation.yields, nation);
    if (overlays.length) drawOverlays(ctx, cam, overlays, app, { dpr, zMin: 100 });
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawHover();
    record(perf.frame, performance.now() - t0);
    // Time to the first frame (ms since navigation start; also a performance mark), for app.stats().
    if (perf.firstFrame == null) {
      perf.firstFrame = performance.now();
      performance.mark?.("sg4x:first-frame");
      void import("./render/snapshot.js").then((m) => { snapshot = m; }, () => {});
    }
  }

  function frame(now) {
    queued = false;
    const dt = lastFrame ? (now - lastFrame) / 1000 : 1 / 60;
    syncCamOffset();
    const moving = cam.step(dt);
    draw(moving);
    lastFrame = moving ? now : 0;
    const camSig = `${cam.x},${cam.y},${cam.scale}`;
    if (camSig !== lastCamSig) {
      lastCamSig = camSig;
      emitCamera();
    }
    // The link follows a flight's destination (written right away), and otherwise the camera itself, debounced so
    // it catches up once a pan or zoom settles. Re-scheduling on every flight frame would hold it back until landing.
    const f = cam.flight;
    const urlCamSig = f ? `f${f.x1},${f.y1},${f.s1}` : camSig;
    if (urlCamSig !== lastUrlCamSig) {
      lastUrlCamSig = urlCamSig;
      url.schedule();
    }
    if (moving || settlePending) requestDraw();
    else if (selectionAnimates() && !document.hidden && !animTimer) {
      // Keep the selected state's border highlight animating, at a gentle frame rate.
      animTimer = setTimeout(() => { animTimer = 0; requestDraw(); }, SELECT_ANIM_MS);
    }
  }
  // render/map.js says whether the selected state's border pulses (off with prefers-reduced-motion).
  function selectionAnimates() {
    if (typeof mapRender.isAnimating === "function") return !!mapRender.isAnimating(state);
    return state.selectedState != null && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  function requestDraw() {
    if (!ready) return;
    if (!queued) {
      queued = true;
      requestAnimationFrame(frame);
    }
  }

  // --- view ----------------------------------------------------------------------------------------------------
  // Home view: the land's bounding box framed in the visible area (below the top bar, above the mobile dock), with
  // extra room left and right so the coastal town banners (~120 px, centred on the town) are not clipped.
  const HOME_M = 250; // fallback frame if the world has no owned cells: world.json margin, 250 units = 2.5 km
  const HOME_PAD_X = 92;
  const HOME_PAD_Y = 26;
  const landBox = (() => {
    const g = w.grid, own = w.raw.owner;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < g.size; i++) {
      if (!(own[i] >= 0)) continue;
      const x = g.cx(i), y = g.cy(i);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (!Number.isFinite(x0)) return { x0: HOME_M, y0: HOME_M, x1: world.width - HOME_M, y1: world.height - HOME_M };
    return { x0: x0 - g.R, y0: y0 - g.R, x1: x1 + g.R, y1: y1 + g.R };
  })();
  // Portrait phones: the whole island would be a thin strip between big bands of sea, so start closer in.
  const isPortraitPhone = () => cam.w <= 700 && cam.h > cam.w * 1.15;
  const PORTRAIT_ZOOM = 1.3; // at least: the island fills the width (homeView zooms further until the frame fills the height)
  // The scale that frames the whole land in the visible area (URL zoom levels are relative to it).
  const fitIn = (a, padFrac = 0.1) => {
    const padX = Math.min(HOME_PAD_X, (a.x1 - a.x0) * padFrac);
    const s = Math.min((a.x1 - a.x0 - 2 * padX) / (landBox.x1 - landBox.x0), (a.y1 - a.y0 - 2 * HOME_PAD_Y) / (landBox.y1 - landBox.y0));
    return s > 0 && Number.isFinite(s) ? s : cam.scale || 1;
  };
  const fitScale = () => fitIn(visibleArea(false, false));
  // The furthest zoom-out allowed: a bit beyond the home view (Singapore with a strip of Johor and Batam), and always
  // far enough that the whole island fits beside open docks (an advisor dashboard at 1024 px leaves ~560 px of map).
  function updateMinScale(fs = fitScale()) {
    const base = fs * (isPortraitPhone() ? 0.9 : 0.6);
    const d = dockState();
    const docked = d.open ? fitIn(visibleArea(false, d), 0.08) * 0.9 : Infinity;
    cam.minScale = Math.min(base, docked);
  }
  // Centre and scale of the home view.
  function homeView() {
    const fs = fitScale();
    const a = visibleArea(false, false);
    const cx = (landBox.x0 + landBox.x1) / 2;
    let s = fs, cy = (landBox.y0 + landBox.y1) / 2;
    if (cam.h > cam.w * 1.15) {
      // A portrait screen (phone or tablet) starts close enough that the map frame fills the visible height (no empty
      // bands above and below the island; Tuas and Pulau Tekong are a swipe away); a phone at least PORTRAIT_ZOOM
      // times the whole-island fit.
      const fill = (a.y1 - a.y0) / world.height;
      s = Math.min(Math.max(fs * (isPortraitPhone() ? PORTRAIT_ZOOM : 1), fill), fs * 4);
      const half = (a.y1 - a.y0) / 2 / s; // half the visible height, in map units
      cy = 2 * half <= world.height ? Math.min(world.height - half, Math.max(half, cy)) : world.height / 2;
    }
    // Put the land's centre in the middle of the visible area, not of the whole canvas.
    return { x: cx - ((a.x0 + a.x1) / 2 - cam.w / 2) / s, y: cy - ((a.y0 + a.y1) / 2 - cam.h / 2) / s, s, fs };
  }
  function home() {
    if (!(cam.w > 160 && cam.h > 160)) return false; // hidden or still being laid out
    const h = homeView();
    cam.stop();
    cam.scale = h.s;
    cam.fitScale = h.fs;
    updateMinScale(h.fs);
    cam.x = h.x;
    cam.y = h.y;
    return true;
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, MAX_MAP_DPR);
    const cw = Math.max(1, innerWidth), ch = Math.max(1, innerHeight);
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
    if (hoverCanvas) {
      hoverCanvas.width = canvas.width;
      hoverCanvas.height = canvas.height;
      hoverDirty = null;
    }
    cam.resize(cw, ch);
    // Keep refitting until the user has moved the map (the first layout may be tiny or hidden).
    if (!userMoved || !(cam.scale > 0)) home();
    else updateMinScale();
    requestDraw();
    events.emit("resize", { w: cam.w, h: cam.h, dpr });
  }

  function moved() {
    userMoved = true;
    dockFramed = false;
    hideTooltip();
    url.schedule();
  }

  // The part of the screen not covered by the top bar, the docks (app.ui.dock) and an open panel / bottom sheet
  // (css px). Open docks always count (an extension's dashboard covers the map whether or not a panel is open);
  // only the home fit calls visibleArea(false, false), so URL zoom levels stay comparable.
  const panelShown = () => !!panelEl && !panelEl.hidden;
  const NO_DOCKS = { l: 0, r: 0, open: false };
  const dockState = () => (ui
    ? { l: ui.dockWidth("left") || 0, r: ui.dockWidth("right") || 0, open: !!(ui.isDockOpen("left") || ui.isDockOpen("right")) }
    : NO_DOCKS);

  // Docks opening, closing or changing width change the usable map area. Unless something is already flying the
  // camera (an extension framing its own view right after docking), keep the map readable:
  //  * from the home view (or a view this function framed), fit the whole land into what is left, and go back home
  //    when the last dock closes;
  //  * otherwise keep whatever was in the middle of the usable area in the middle (on phones this lifts the map
  //    above the bottom sheet).
  let lastDocks = NO_DOCKS;
  let urlApplyHasAt = false;
  function onDocksChanged() {
    const prevD = lastDocks, now = dockState();
    lastDocks = now;
    if (prevD.l === now.l && prevD.r === now.r && prevD.open === now.open) return;
    updateMinScale();
    // Restoring an explicit #at= link already carries the camera from when that dock was open.
    if (url.isApplying() && urlApplyHasAt) { syncCamOffset(); return; }
    if (cam.moving || !(cam.w > 160 && cam.h > 160) || !(cam.scale > 0)) return;
    const panel = panelShown();
    const a = visibleArea(panel, now);
    const acx = (a.x0 + a.x1) / 2, acy = (a.y0 + a.y1) / 2;
    if (!userMoved || dockFramed) {
      if (now.open) {
        const h = homeView();
        const fit = fitIn(a, 0.08);
        let s = cam.clampScale(Math.min(h.s, fit));
        const cx = (landBox.x0 + landBox.x1) / 2;
        let cy = (landBox.y0 + landBox.y1) / 2;
        const fill = phoneFill(a, s);
        if (fill) {
          s = fill;
          cy = world.height / 2;
        }
        syncCamOffset();
        cam.flyTo(cx - (acx - cam.w / 2) / s, cy - (acy - cam.h / 2) / s, s, 450);
        userMoved = true;
        dockFramed = true;
      } else if (dockFramed) {
        const h = homeView();
        cam.flyTo(h.x, h.y, h.s, 450);
        userMoved = false;
        dockFramed = false;
      }
    } else {
      const p = visibleArea(panel, prevD);
      const [wx, wy] = cam.toWorld((p.x0 + p.x1) / 2, (p.y0 + p.y1) / 2);
      const s = cam.scale;
      cam.flyTo(wx - (acx - cam.w / 2) / s, wy - (acy - cam.h / 2) / s, s, 350);
    }
    requestDraw();
  }
  // Phones: the camera keeps the middle of the visible strip on the map, not the canvas centre, which a bottom sheet
  // covers (camera.js clamp). Desktop keeps the canvas centre.
  function syncCamOffset() {
    let ox = 0, oy = 0;
    if (isMobile()) {
      const a = visibleArea();
      ox = (a.x0 + a.x1) / 2 - cam.w / 2;
      oy = (a.y0 + a.y1) / 2 - cam.h / 2;
    }
    cam.offset.x = ox;
    cam.offset.y = oy;
  }
  // Phones: the strip of map above a bottom sheet is short and wide, so a wide box fitted into it would leave bands of
  // the off-map backdrop above and below the map's frame. The scale at which the frame fills the strip's height, when
  // `s` is smaller (else null); the caller then puts the frame's middle in the strip's middle, as the portrait home
  // view does (the island's ends may run off the sides, a swipe away).
  function phoneFill(a, s) {
    if (!isMobile()) return null;
    const fill = (a.y1 - a.y0) / world.height;
    return s < fill ? cam.clampScale(fill) : null;
  }
  // `docks`: true = the docks as they are now, false = none, or a dockState()-shaped object.
  function visibleArea(panelOpen = panelShown(), docks = true) {
    const d = docks === true ? dockState() : docks || NO_DOCKS;
    const tbh = topbarH();
    if (isMobile()) {
      const sheet = panelOpen || d.open;
      const tall = d.open && document.querySelector(".adv-dock.adv-sheet-tall");
      const y1 = tall ? Math.max(tbh + 40, cam.h * 0.12) : sheet ? Math.max(tbh + 80, cam.h * 0.45) : Math.max(tbh + 80, cam.h - 56);
      return { x0: 0, y0: tbh, x1: Math.max(160, cam.w), y1 };
    }
    const dl = d.l, dr = d.r;
    const pw = panelOpen ? (cachedPanelW || panelEl?.offsetWidth || PANEL_W) : 0;
    const x1 = Math.max(160, cam.w - dr - pw);
    return { x0: Math.max(0, Math.min(dl, x1 - 160)), y0: tbh, x1, y1: Math.max(tbh + 160, cam.h) };
  }

  // Fly so that world point (x, y) lands in the middle of the visible area at scale s.
  function flyToVisible(x, y, s, ms = 750) {
    updateMinScale();
    s = cam.clampScale(s);
    hideTooltip();
    const a = besideLegend(visibleArea());
    const vx = (a.x0 + a.x1) / 2, vy = (a.y0 + a.y1) / 2;
    cam.flyTo(x - (vx - cam.w / 2) / s, y - (vy - cam.h / 2) / s, s, ms);
    userMoved = true;
    dockFramed = false;
    requestDraw();
  }
  // On a short screen (a phone held sideways) a lens legend stands over a large part of the visible map, so a point
  // flown to lands in the part left free beside it or above it, whichever is larger.
  function besideLegend(a) {
    const el = document.getElementById("legend");
    if (isMobile() || cam.h > 500 || !el || el.hidden) return a;
    const r = el.getBoundingClientRect();
    if (!r.width || r.left >= a.x1 || r.right <= a.x0 || r.top >= a.y1 || r.bottom <= a.y0) return a;
    const left = { ...a, x1: Math.max(a.x0, r.left) }, above = { ...a, y1: Math.max(a.y0, r.top) };
    const size = (b) => (b.x1 - b.x0) * (b.y1 - b.y0);
    return size(left) >= size(above) ? left : above;
  }

  function focusCity(city) {
    const s = Math.min(cam.maxScale, Math.max(cam.scale, 0.8));
    flyToVisible(w.grid.cx(city.cell), w.grid.cy(city.cell), s);
  }

  const stateBoxes = new Map();
  function stateBox(idx) {
    if (stateBoxes.has(idx)) return stateBoxes.get(idx);
    const g = w.grid;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < g.size; i++) {
      if (w.raw.owner[i] !== idx) continue;
      const x = g.cx(i), y = g.cy(i);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    const box = Number.isFinite(x0) ? { x0: x0 - g.R, y0: y0 - g.R, x1: x1 + g.R, y1: y1 + g.R } : null;
    stateBoxes.set(idx, box);
    return box;
  }

  // Frame a rectangle (map units, 10 m) in the visible area, with extra css-px padding on each side. Returns the
  // target scale.
  function fitBounds(x0, y0, x1, y1, { padLeft = 24, padRight = 24, padTop = 24, padBottom = 24, maxScale = cam.maxScale, ms = 750 } = {}) {
    hideTooltip();
    updateMinScale();
    const a = visibleArea();
    const ax0 = a.x0 + padLeft, ax1 = a.x1 - padRight, ay0 = a.y0 + padTop, ay1 = a.y1 - padBottom;
    const bw = Math.max(1e-6, x1 - x0), bh = Math.max(1e-6, y1 - y0);
    let s = Math.min(Math.max(20, ax1 - ax0) / bw, Math.max(20, ay1 - ay0) / bh);
    s = cam.clampScale(Math.min(maxScale, s));
    let vx = (ax0 + ax1) / 2, vy = (ay0 + ay1) / 2;
    let cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const fill = phoneFill(a, s);
    if (fill) {
      s = fill;
      const hw = (a.x1 - a.x0) / 2 / s;
      vx = (a.x0 + a.x1) / 2;
      vy = (a.y0 + a.y1) / 2;
      cx = 2 * hw < world.width ? Math.min(world.width - hw, Math.max(hw, cx)) : world.width / 2;
      cy = world.height / 2;
    }
    syncCamOffset();
    cam.flyTo(cx - (vx - cam.w / 2) / s, cy - (vy - cam.h / 2) / s, s, ms);
    userMoved = true;
    dockFramed = false;
    requestDraw();
    return s;
  }

  function focusState(idx) {
    const b = stateBox(idx);
    if (!b) return;
    const a = visibleArea(true);
    const pad = 36;
    const s = Math.min((a.x1 - a.x0 - 2 * pad) / (b.x1 - b.x0), (a.y1 - a.y0 - 2 * pad) / (b.y1 - b.y0));
    flyToVisible((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, Math.min(2.2, Math.max(fitScale(), s * 0.85))); // a little context around it
  }

  // --- lens ------------------------------------------------------------------------------------------------------
  let pendingLens = null; // Lens requested by the current URL while the catalogue is pending or unavailable.
  let retryingLenses = false;
  const dock = initLensDock({
    lenses: lensFile, sources, w,
    onGroceryCoverage: () => pedia.open("Town coverage", "groceries"),
    onPick: (lens) => {
      pendingLens = null;
      setLens(lens);
    },
    onBand: (band) => setBand(band),
    onRetry: async () => {
      if (retryingLenses) return;
      retryingLenses = true;
      try {
        if (!await loadData("lenses")) toast("Lens data is still unavailable — try again in a moment");
      } finally {
        retryingLenses = false;
      }
    },
  });

  function setLens(lens) {
    const changed = lens !== state.lens;
    state.lens = lens;
    state.band = null;
    applyLens(w, lens, null);
    dock.render(lens, null);
    if (lens && !sources.length) void loadData("sources", { priority: "low" });
    describeCanvas();
    requestDraw();
    url.schedule();
    if (changed) events.emit("lens", lens);
  }

  function setBand(band) {
    if (!state.lens) return;
    state.band = band;
    applyLens(w, state.lens, band, true);
    requestDraw(); // the cache key includes the band, so the static layer re-renders
  }

  // --- selection -------------------------------------------------------------------------------------------------
  const announceEl = document.getElementById("announce");
  const announce = (text) => {
    announceEl.textContent = "";
    setTimeout(() => (announceEl.textContent = text), 30);
  };
  const stateName = (idx) => states?.[idx]?.name || w.raw.states[idx]?.name || "Region";

  const hasSelection = () => !!(state.selectedCity || state.selectedState != null || state.pickedConstituency);

  function describeCanvas() {
    const parts = ["Hex map of Singapore", state.lens ? `coloured by the ${state.lens.name} lens` : "showing terrain"];
    if (state.selectedCity) parts.push(`${state.selectedCity.name} selected`);
    else if (state.selectedState != null) parts.push(`${stateName(state.selectedState)} selected`);
    else if (state.pickedConstituency) parts.push(`${state.pickedConstituency.name} constituency outlined`);
    canvas.setAttribute("aria-label", parts.join(", "));
  }

  const panelCtx = () => ({
    w, nation, states, cities, citiesFile: citiesDoc, statesFile: statesDoc,
    onClose: () => clearSelection(),
    onPedia: (page = "Yields") => pedia.open(page), // the region panel opens the Regions page
    onState: (idx) => selectState(idx, { fly: true }),
    onCity: (city) => selectCity(city, { fly: true }),
    onConstituency: focusConstituency,
  });

  // government.json is fetched after the first frame, so a town opened from a link is drawn before it, without its
  // section of constituencies. When the file arrives that section is added: the rest of the panel is not drawn again
  // (nothing flickers, no scroll or focus is lost) and the City View's wrapper of app.panels.city is not gone through.
  // Only a town's quick panel on screen has the section (the City View shows its own screen instead).
  function fillTownSection() {
    if (panelShown() && panelEl.dataset.kind === "city" && state.selectedCity) {
      fillConstituencySection(panelEl, state.selectedCity, panelCtx());
    }
  }

  function selectCity(city, { fly = true, fit } = {}) {
    if (!city) return clearSelection();
    state.selectedCity = city;
    state.selectedState = null;
    if (innerWidth < 1150 && modes.mode === "advisor") modes.setMode(null);
    app.panels.city(city, { ...panelCtx(), fit });
    if (fly && city.cell != null) focusCity(city);
    announce(`${city.name} selected. ${city.full || ""}`);
    afterSelect();
  }

  function selectState(idx, { fly = false } = {}) {
    if (idx == null || !w.raw.states[idx]) return clearSelection();
    state.selectedCity = null;
    state.selectedState = idx;
    if (innerWidth < 1150 && modes.mode === "advisor") modes.setMode(null);
    app.panels.state(idx, panelCtx());
    if (fly) focusState(idx);
    announce(`${stateName(idx)} selected.`);
    afterSelect();
  }

  function clearSelection() {
    const had = hasSelection();
    state.selectedCity = null;
    state.selectedState = null;
    app.panels.close();
    if (had) announce("Selection closed.");
    afterSelect();
  }

  let lastSelSig = "";
  function afterSelect() {
    dropPlaceHighlight();
    state.pickedConstituency = null; // it goes with its outline: its panel is closed or replaced
    hideTooltip();
    describeCanvas();
    requestDraw();
    url.schedule();
    const sig = state.selectedCity ? `c${state.selectedCity.id}` : state.selectedState != null ? `s${state.selectedState}` : "";
    if (sig !== lastSelSig) {
      lastSelSig = sig;
      events.emit("select", state.selectedCity ? { kind: "city", city: state.selectedCity }
        : state.selectedState != null ? { kind: "state", index: state.selectedState, state: states?.[state.selectedState] ?? null, info: w.raw.states[state.selectedState] }
          : null);
    }
  }

  installSheetSwipe(() => clearSelection());

  // --- places from the search: subzones, wonders, stations, resource sites ---------------------------------------
  // Picking one selects its town (without flying there), outlines its hexes and frames them. The outline stays until
  // the selection changes.
  let placeHighlight = null;
  function dropPlaceHighlight() {
    if (placeHighlight && state.highlight === placeHighlight) {
      state.highlight = null;
      requestDraw();
    }
    placeHighlight = null;
  }
  const subzoneCells = (k) => {
    const out = [];
    for (let i = 0; i < w.grid.size; i++) if (w.raw.county[i] === k && w.raw.owner[i] >= 0) out.push(i);
    return out;
  };
  // Outline these hexes and frame them in what the open panel leaves of the map (the part beside it, or above the sheet).
  function outline(cells, maxScale = 1.6) {
    const h = { cells: new Set(cells) };
    placeHighlight = h;
    state.highlight = h;
    const b = highlightBounds(w, h);
    if (b) fitBounds(b.x0, b.y0, b.x1, b.y1, { padTop: 48, padBottom: 48, padLeft: 48, padRight: 48, maxScale });
    requestDraw();
  }
  // Returns whether the place lies in a town, whose panel it then opens (a fish farm at sea lies in none).
  function focusPlace(r) {
    const item = r.subzone || r.wonder || r.station || r.resource;
    if (!item) return false;
    if (r.resource && !state.showResources && w.resources) {
      state.showResources = true;
      const rb = document.getElementById("btn-res");
      if (rb) { rb.classList.add("active"); rb.setAttribute("aria-pressed", "true"); }
    }
    const town = cityById.get(r.subzone ? item.pa : item.cbsa) || null;
    let cells = r.subzone ? subzoneCells(item.index)
      : r.wonder && Array.isArray(item.cells) && item.cells.length ? item.cells : [item.cell];
    cells = cells.filter((c) => Number.isInteger(c) && c >= 0 && c < w.grid.size);
    if (town) selectCity(town, { fly: false, fit: false });
    else if (hasSelection()) clearSelection();
    const what = r.subzone ? `subzone ${item.geoid}`
      : r.wonder ? "wonder"
      : r.resource ? (item.type_name || "resource site")
      : `${item.kind || "MRT"} station ${(item.codes || []).join(" ")}`.trim();
    announce(`${item.name}, ${what}${town ? `, in ${town.name}` : ""}.`);
    if (!cells.length) {
      // A subzone smaller than a hex holds no hex centre: show its town instead.
      if (town) focusCity(town);
      return Boolean(town);
    }
    // A wonder or resource on a single hex is framed closer (hexes 80 px from centre to corner).
    const single = (r.wonder || r.resource) && !(Array.isArray(item.cells) && item.cells.length);
    outline(cells, single ? 80 / w.grid.R : 1.6);
    return Boolean(town);
  }
  // A constituency belongs to no town, so picking one (in the search, in a town's panel, or through app.focusConstituency
  // for the extensions) clears the selection and opens a panel of its own, with its hexes outlined and framed beside it
  // (above the sheet on a phone). The lens is left as it is, and the address does not record it. Nothing happens before
  // government.json has arrived.
  function focusConstituency(record) {
    if (!w.government || !record) return;
    clearSelection();
    // Picked before the advisors close, as selectCity selects its town first: the advisors, closing a moment later, fly
    // the camera back to where it was when they opened unless something is selected, and would undo the frame below.
    state.pickedConstituency = record;
    if (innerWidth < 1150 && modes.mode === "advisor") modes.setMode(null);
    app.panels.constituency(record, panelCtx());
    announce(`${record.name}, constituency, ${seatsText(record)}.`);
    describeCanvas();
    outline(w.government.cellsOf(record.id));
  }

  // --- URL state -------------------------------------------------------------------------------------------------
  // #state= names a region: its code ("CR", "ner"), its short name ("Central", "north-east") or its full name
  // ("Central Region", "North East Region"). Links keep the form they were opened with; the app itself writes the code.
  const regionKey = (s) => String(s ?? "").toLowerCase().replace(/[\s_+-]+/g, " ").trim();
  function stateFromHash(ref) {
    const t = String(ref ?? "").trim();
    if (!t) return -1;
    const k = stateIndex(w, t);
    if (k >= 0) return k;
    const key = regionKey(t);
    return w.raw.states.findIndex((st, i) => [st.abbr, st.fips, states?.[i]?.name, st.name].some((v) => v && regionKey(v) === key));
  }
  let stateHashRef = null; // {idx, raw}: the form of the #state value the current selection came from
  const url = createHashState({
    // A flight is not "busy": read() reports its destination. Pans and wheel zooms are, until they settle.
    busy: () => cam.moving && !cam.flight && !held.size,
    read() {
      const sel = state.selectedCity ? { city: state.selectedCity.id }
        : state.selectedState != null ? {
          state: stateHashRef && stateHashRef.idx === state.selectedState ? stateHashRef.raw : w.raw.states[state.selectedState]?.fips,
        } : {};
      // Only persist real lenses.json IDs (never synthetic adv-* Advisor lenses), or pending URL lens while unavailable.
      const lensId = state.lens?.id && lensById.has(state.lens.id) ? state.lens.id : (!lensFile.available ? pendingLens : null);
      return {
        lens: lensId,
        ...sel,
        // at = [x, y in map units (10 m), log2(scale / home-fit scale)]; during a flight, where it will land.
        at: userMoved ? (cam.flight ? [cam.flight.x1, cam.flight.y1, Math.log2(cam.flight.s1 / fitScale())]
          : [cam.x, cam.y, Math.log2(cam.scale / fitScale())]) : null,
      };
    },
    apply(p, { initial }) {
      urlApplyHasAt = Boolean(p.at);
      pendingLens = !lensFile.available && p.lens ? p.lens : null;
      const lens = p.lens ? lensById.get(p.lens) || null : null;
      if (lens !== state.lens || state.band) setLens(lens);
      if (lens) dock.remember(lens.id);
      const city = p.city ? cities.find((c) => c.id === p.city) : null;
      const sIdx = p.state ? stateFromHash(p.state) : -1;
      stateHashRef = sIdx >= 0 ? { idx: sIdx, raw: p.state } : null;
      if (city) {
        if (city !== state.selectedCity) selectCity(city, { fly: !p.at, fit: !p.at });
      } else if (sIdx >= 0) {
        if (sIdx !== state.selectedState) selectState(sIdx, { fly: !p.at });
      } else if (hasSelection() || placeHighlight) clearSelection();
      if (p.at) {
        const [rawX, rawY, z] = p.at;
        const s = cam.clampScale(fitScale() * 2 ** z);
        syncCamOffset();
        const [x, y] = cam.clampDestination(rawX, rawY, s);
        if (initial) {
          cam.stop();
          cam.x = x;
          cam.y = y;
          cam.scale = s;
        } else cam.flyTo(x, y, s, 650);
        userMoved = true;
      } else if (!initial && !city && sIdx < 0) {
        const h = homeView();
        cam.flyTo(h.x, h.y, h.s, 650);
        userMoved = false;
      }
      requestDraw();
    },
  });

  // --- top bar, search, share, help ------------------------------------------------------------------------------
  url.register("almanac", pedia.hashPage);
  const setBtn = (id, html) => {
    const b = document.getElementById(id);
    if (b) b.innerHTML = html;
    return b;
  };
  setBtn("btn-share", `${icon("share", "🔗", { size: 15 })}<span class="lbl">Share</span>`);
  // Embedded in a page that cannot download files or carry #key=value links (a claude.ai artifact sets
  // window.SG4X_EMBED): the share popover would offer neither, so its button goes.
  if (window.SG4X_EMBED === true) document.getElementById("btn-share")?.style.setProperty("display", "none");
  setBtn("btn-help", icon("help", "?", { size: 15 }));
  setBtn("btn-pedia", `${icon("pedia", "📖", { size: 16 })}<span class="lbl">Almanac</span>`);
  const searchIc = document.querySelector(".search-ic");
  if (searchIc) searchIc.innerHTML = icon("search", "🔍", { size: 14 });

  const search = initSearch({
    cities,
    retryData: (name) => name === "government" && lensFile.available === false
      ? Promise.all([loadData(name), loadData("lenses")]) : loadData(name),
    states: w.raw.states.map((s, i) => ({ name: states?.[i]?.name || s.name, abbr: s.abbr, fips: s.fips, population: states?.[i]?.population })),
    subzones: world.counties || [],
    townName: (id) => cityById.get(id)?.name || "",
    onPick(r) {
      let opened = true;
      if (r.kind === "city") selectCity(r.city, { fly: true });
      else if (r.kind === "state") selectState(r.index, { fly: true });
      else if (r.kind === "constituency") focusConstituency(r.constituency);
      else opened = focusPlace(r);
      // A pick from the keyboard (focusPreview) takes focus to the heading of the panel it opened, so that the next Tab
      // goes on in the panel, not from the top bar (issue #38): a subzone, a wonder, a station or a site opens its town's.
      // A close from the keyboard comes back to the search box. In the City View the town's dock takes focus itself. A
      // place in no town (a fish farm at sea) opens no panel, and focus goes back to the search box, ready for another
      // search.
      if (!r.focusPreview) return;
      if (opened) focusHeading(document.getElementById("search-input"));
      else search.focus();
    },
  });
  if (resources) search.setData("resources", resources);
  else search.setUnavailable("resources");
  // Wonders, stations and constituencies join the search when their files arrive (EAGER_DATA, through app.loadData). A
  // government file that arrives but cannot be used (w.government stays unset) is not handed over.
  events.on("data", ({ name, data }) => { if (name !== "government") search.setData(name, data); });

  const toastEl = document.getElementById("toast");
  let toastTimer = 0;
  const toast = (msg) => {
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastEl.hidden = true), 1800);
  };
  ui = createUi(app, {
    toast,
    // A dock opened, closed or changed width: the usable map area changed.
    onLayout: () => { onDocksChanged(); requestDraw(); events.emit("resize", { w: cam.w, h: cam.h, dpr, docks: true }); },
  });

  // Renders the current view (minus panels) into an offscreen canvas for the share image.
  function renderShareMap(target, W, H) {
    const a = visibleArea();
    const [cx, cy] = cam.toWorld((a.x0 + a.x1) / 2, (a.y0 + a.y1) / 2);
    const vw = (a.x1 - a.x0) / cam.scale, vh = (a.y1 - a.y0) / cam.scale;
    // Lay the frame out at about the on-screen size and render it at a higher pixel ratio, so banners and labels
    // keep the proportions they have on screen instead of shrinking on a 1600 px canvas.
    const k = Math.min(2, Math.max(1, W / Math.max(1, a.x1 - a.x0)));
    const cssW = W / k, cssH = H / k;
    const snap = new Camera(world.width, world.height);
    snap.resize(cssW, cssH);
    snap.minScale = 1e-6;
    snap.maxScale = 1e6;
    // The image (about 2:1) is wider than most screens. "Contain" framing would pad it with wide bands of
    // off-world fog, "cover" would crop a lot of the view: zoom in from contain until the frame is no wider than
    // the world plus a little (the whole island still fits at home; the vignette sinks the rest into deep
    // water), but never past cover.
    const sContain = Math.min(cssW / vw, cssH / vh), sCover = Math.max(cssW / vw, cssH / vh);
    // ...and, zoomed out, keep the whole height of the land (with the northern banners) in the frame.
    const sNoFog = Math.min(cssW / (world.width * 1.2), (cssH - 16) / (landBox.y1 - landBox.y0));
    snap.scale = Math.min(sCover, Math.max(sContain, sNoFog));
    // Keep the frame (nearly) inside the world rectangle: it may overhang by a tenth of its size, which the
    // vignette turns into open water, so a coastal selection is not shoved against the image edge.
    const fw = cssW / snap.scale, fh = cssH / snap.scale;
    const inside = (c, f, W) => {
      const m = f * 0.1;
      return f >= W + 2 * m ? W / 2 : Math.min(W - f / 2 + m, Math.max(f / 2 - m, c));
    };
    snap.x = inside(cx, fw, world.width);
    snap.y = inside(cy - 14 / snap.scale, fh, world.height); // nudged up: banners stand above their cities
    // The picture has no top bar and no dock: plates may use its whole width and height, and none is cut by its
    // bottom edge (the caption strip starts there).
    const shot = { ...state, hoverCell: -1, moving: false, zooming: false, bannerBounds: { y1: cssH } };
    const c = target.getContext("2d");
    c.fillStyle = OCEAN_BG;
    c.fillRect(0, 0, W, H);
    // Map first, then a vignette that sinks any off-world fog at the frame edges into deep water, then banners.
    const s = snap.scale;
    if (typeof snapshot?.renderToCanvas === "function") {
      snapshot.renderToCanvas(target, snap, w, shot, nation, {
        banners: false, dpr: k, scale: s, x: snap.x, y: snap.y, app, overlays: overlays.filter((o) => o.snapshot && (o.z ?? 0) < 100),
        staticLayers: staticLayers.filter((l) => l.snapshot !== false),
      });
    } else {
      const v = snap.view();
      drawStatic(c, { x0: v.x0, y0: v.y0, x1: v.x1, y1: v.y1, s, dpr: k, cssW, cssH }, w, {
        lens: state.lens, showResources: state.showResources, layers: staticLayers.filter((l) => l.snapshot !== false), app, snapshot: true,
      });
      c.setTransform(k * s, 0, 0, k * s, k * (cssW / 2 - snap.x * s), k * (cssH / 2 - snap.y * s));
      drawOverlay(c, snap, w, shot, 0);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    shareVignette(c, W, H, snap, k);
    c.setTransform(k, 0, 0, k, 0, 0);
    drawBanners(c, snap, w, shot, nation.yields, nation);
    c.setTransform(1, 0, 0, 1, 0, 0);
    return true;
  }

  // Edge treatment for the share image (device px). Where the frame reaches past the world rectangle, the flat
  // off-world fog fades into deep water; elsewhere a light vignette frames the picture.
  function shareVignette(c, W, H, snap, k) {
    const deep = (a) => `rgba(9,24,42,${a})`;
    const [wx0, wy0] = snap.toScreen(0, 0).map((v) => v * k);
    const [wx1, wy1] = snap.toScreen(world.width, world.height).map((v) => v * k);
    const fade = 70; // px the fade reaches into the world
    const band = (x0, y0, x1, y1, rx, ry, rw, rh) => {
      const g = c.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, deep(0.92));
      g.addColorStop(1, deep(0));
      c.fillStyle = g;
      c.fillRect(rx, ry, rw, rh);
    };
    if (wx0 > -fade) band(0, 0, wx0 + fade, 0, 0, 0, Math.max(0, wx0 + fade), H);
    if (wx1 < W + fade) band(W, 0, wx1 - fade, 0, wx1 - fade, 0, W - (wx1 - fade), H);
    if (wy0 > -fade) band(0, 0, 0, wy0 + fade, 0, 0, W, Math.max(0, wy0 + fade));
    if (wy1 < H + fade) band(0, H, 0, wy1 - fade, 0, wy1 - fade, W, H - (wy1 - fade));
    const r = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.55, W / 2, H / 2, Math.hypot(W, H) / 2);
    r.addColorStop(0, deep(0));
    r.addColorStop(1, deep(0.38));
    c.fillStyle = r;
    c.fillRect(0, 0, W, H);
  }

  const shareInfo = () => ({
    renderMap: renderShareMap,
    lens: state.lens, // the legend's end values come from app/share.js legendValue (S$, metres, ≈ for estimates)
    selection: state.selectedCity ? { kind: "city", name: state.selectedCity.name }
      : state.selectedState != null ? { kind: "state", name: stateName(state.selectedState) }
      : state.pickedConstituency ? { kind: "constituency", name: state.pickedConstituency.name } : null,
  });
  const slug = (s) => String(s).toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const share = initShare({
    button: document.getElementById("btn-share"),
    getInfo: shareInfo,
    beforeCopy: () => url.flush(),
    fileName: () => {
      const sel = shareInfo().selection;
      return `singapore-${state.lens?.id || "terrain"}${sel ? "-" + slug(sel.name) : ""}.png`;
    },
    onToast: toast,
  });

  function focusPanel() {
    const p = document.getElementById("city-panel");
    if (!p || p.hidden) return;
    if (!p.hasAttribute("tabindex")) p.tabIndex = -1;
    p.focus({ preventScroll: true });
  }

  // A row picked from a report opens the place's panel. From the keyboard, focus goes to the panel's heading, as after a
  // pick in the search (issue #38); with the mouse, to the panel itself. A close from the keyboard comes back to the
  // report's button (how.from).
  const fromReport = (how) => {
    if (how?.keyboard) focusHeading(how.from ?? null);
    else { focusPanel(); setWayBack(how?.from); }
  };

  // National reports under the top-bar stats.
  const reports = initYieldReports({
    nation, states, cities, lenses: lensFile.lenses, lensVintage: lensFile.vintage, rules: citiesDoc?.rules ?? null,
    onState: (idx, how) => { selectState(idx, { fly: true }); fromReport(how); },
    onCity: (city, how) => { selectCity(city, { fly: true }); fromReport(how); },
    onLens: (id) => {
      const lens = lensById.get(id);
      if (!lens) return;
      if (lens !== state.lens) setLens(lens);
      dock.remember(lens.id);
    },
  });

  document.getElementById("btn-help").onclick = () => help.toggle();
  document.getElementById("btn-pedia").onclick = () => pedia.open();

  // --- resources toggle ------------------------------------------------------------------------------------------
  const resBtn = document.getElementById("btn-res");
  if (resBtn) {
    resBtn.hidden = !w.resources;
    resBtn.innerHTML = `${icon("resources", "⛏️", { size: 15 })}<span>Resources</span>`;
    const sync = () => {
      resBtn.classList.toggle("active", state.showResources);
      resBtn.setAttribute("aria-pressed", String(state.showResources));
    };
    resBtn.onclick = () => {
      state.showResources = !state.showResources;
      sync();
      hexInspector?.render();
      requestDraw();
    };
    sync();
  }

  // Map layer switches (app.ui.addMapToggle), in a menu next to the Resources toggle; kept in the hash (layers=).
  const mapToggles = createMapToggles({
    dock: document.getElementById("lens-dock"), after: resBtn,
    hash: { register: url.register, update: url.schedule, value: url.value, isSettled: url.isSettled },
    onChange: () => requestDraw(),
  });
  ui.addMapToggle = mapToggles.add;
  ui.mapToggles = mapToggles.list;
  ui.setMapToggle = mapToggles.set;
  ui.resetMapToggles = mapToggles.reset;

  // Clicking the top-left emblem returns the whole page to its clean default home view.
  function resetView() {
    help.close();
    pedia.close();
    share.close();
    reports.close();
    search.reset();
    dock.closePicker(false);
    mapToggles.close(false);
    hideTooltip();
    events.emit("reset", {});
    stateHashRef = null;
    if (hasSelection() || placeHighlight) clearSelection();
    if (state.highlight) state.highlight = null;
    if (modes.mode) modes.setMode(null);
    if (state.lens || state.band) setLens(null);
    pendingLens = null;
    if (state.resourceFilter) state.resourceFilter = null;
    if (!!w.resources !== state.showResources) resBtn?.click();
    mapToggles.reset();
    userMoved = false;
    dockFramed = false;
    syncCamOffset();
    const h = homeView();
    updateMinScale(h.fs);
    cam.fitScale = h.fs;
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    const atHome = Math.hypot(cam.x - h.x, cam.y - h.y) * h.s < 2 && Math.abs(cam.scale / h.s - 1) < 0.01;
    if (reduced || atHome) {
      cam.stop();
      cam.x = h.x;
      cam.y = h.y;
      cam.scale = h.s;
    } else {
      cam.flyTo(h.x, h.y, h.s, 650);
    }
    describeCanvas();
    announce("Default map view.");
    requestDraw();
    url.flush();
  }
  document.getElementById("btn-home")?.addEventListener("click", resetView);

  // --- input -----------------------------------------------------------------------------------------------------
  const hitCity = (mx, my) => hits.find((h) => mx >= h.x && mx <= h.x + h.w && my >= h.y && my <= h.y + h.h)?.city;
  const cellAt = (mx, my) => w.grid.cellAt(...cam.toWorld(mx, my));
  // The resource icon under a screen point (css px), from where the cached static layer placed the icons.
  function hitResource(mx, my) {
    if (!state.showResources || !cache.vp) return null;
    const k = cam.scale / cache.vp.s; // the cache is blitted scaled while a zoom settles
    for (const p of cache.hits.resources) {
      const [sx, sy] = cam.toScreen(p.x, p.y);
      const r = p.r * k + 1;
      if ((mx - sx) ** 2 + (my - sy) ** 2 <= r * r) return p.item;
    }
    return null;
  }
  // The topmost registered static layer item under a screen point (css px): {layer, item} or null. Layers are asked
  // from the highest z down, only when drawn at the current zoom, with the pointer in map units (10 m).
  function hitLayer(mx, my) {
    if (!staticLayers.length) return null;
    const Rpx = w.grid.R * cam.scale;
    let xy = null;
    for (let k = staticLayers.length - 1; k >= 0; k--) {
      const l = staticLayers[k];
      if (typeof l.hit !== "function" || !layerActive(l, Rpx)) continue;
      xy ??= cam.toWorld(mx, my);
      let item = null;
      try {
        item = l.hit(xy[0], xy[1], Rpx);
      } catch (err) {
        layerError(l, "hit", err);
      }
      if (item != null) return { layer: l, item };
    }
    return null;
  }
  let lastHover = { cell: -1, city: null, resource: null, layer: null, item: null };
  function emitHover(cell, city, resource, x = null, y = null, lh = null) {
    const layer = lh?.layer.id ?? null, item = lh?.item ?? null;
    if (cell === lastHover.cell && city === lastHover.city && resource === lastHover.resource && layer === lastHover.layer && item === lastHover.item) return;
    // x, y: screen css px of the pointer (null when it left the map); layer / item: a static layer's hit, or null
    lastHover = { cell, city, resource, x, y, layer, item };
    events.emit("hover", lastHover);
  }
  // "camera" events: at most every 100 ms while moving, plus once when the camera settles.
  let camEmitAt = 0, camTimer = 0;
  function emitCamera() {
    const now = performance.now();
    const fire = () => {
      camEmitAt = performance.now();
      camTimer = 0;
      events.emit("camera", { x: cam.x, y: cam.y, scale: cam.scale, Rpx: w.grid.R * cam.scale, moving: cam.moving });
    };
    if (now - camEmitAt >= 100) {
      clearTimeout(camTimer);
      fire();
    } else if (!camTimer) camTimer = setTimeout(fire, 100 - (now - camEmitAt));
    if (!cam.moving) {
      clearTimeout(camTimer);
      camTimer = setTimeout(fire, 120); // trailing event with the settled view
    }
  }
  const pointers = new Map(); // pointerId -> {x, y}
  let drag = null; // {moved}
  let pinch = null; // {dist, cx, cy}
  let lastTap = null; // {t, x, y}
  let pendingTap = 0;

  function hover(mx, my) {
    const city = hitCity(mx, my);
    const cell = cellAt(mx, my);
    if (cell !== state.hoverCell) {
      const prevCity = state.hoverCell >= 0 ? w.cityByCell.get(state.hoverCell) : null;
      const nextCity = cell >= 0 ? w.cityByCell.get(cell) : null;
      state.hoverCell = cell;
      const bannerChanges = prevCity !== nextCity && (w.grid.R * cam.scale > 24 || state.bannerFocus != null);
      if (hctx && !bannerChanges) drawHover();
      else requestDraw();
    }
    const lh = city ? null : hitLayer(mx, my);
    let tip = null;
    if (lh && typeof lh.layer.tooltip === "function") {
      try {
        tip = lh.layer.tooltip(lh.item);
      } catch (err) {
        layerError(lh.layer, "tooltip", err);
      }
    }
    if (city) showCityTooltip(mx, my, city);
    else if (tip != null && tip !== "") showHtmlTooltip(mx, my, tip);
    else if (cell >= 0) showCellTooltip(mx, my, w, cell, state.lens, state.showResources);
    else hideTooltip();
    if (events.has("hover")) emitHover(cell, city || w.cityByCell.get(cell) || null, hitResource(mx, my), mx, my, lh);
  }

  let hoverRaf = 0, hoverX = 0, hoverY = 0, lastHoverAt = 0;
  function moveHover(mx, my) {
    if (cam.moving) return;
    hoverX = mx;
    hoverY = my;
    const now = performance.now();
    if (now - lastHoverAt >= 16 && !hoverRaf) {
      lastHoverAt = now;
      hover(mx, my);
      return;
    }
    if (!hoverRaf) {
      hoverRaf = requestAnimationFrame(() => {
        hoverRaf = 0;
        lastHoverAt = performance.now();
        if (!cam.moving && !drag && !pinch) hover(hoverX, hoverY);
      });
    }
  }

  // A tooltip a tap opened stays until the next touch; tapping the same lens hex a second time dismisses it cleanly.
  let tappedLensCell = -1;
  let dismissedLensCell = -1;
  document.addEventListener("pointerdown", (e) => {
    lastPointerAt = performance.now();
    if (e.pointerType !== "mouse") {
      const tipEl = document.getElementById("tooltip");
      dismissedLensCell = tipEl && !tipEl.hidden && tappedLensCell >= 0 ? tappedLensCell : -1;
      tappedLensCell = -1;
      hideTooltip();
    } else {
      tappedLensCell = -1;
      dismissedLensCell = -1;
    }
  }, true);
  // A press on the map while a popover is open (the Map menu, the lens picker, Share, a report) only closes it (each
  // closes itself on a press outside): it is not also a click on the map. A drag still pans.
  const popoverOpen = () => mapToggles.isOpen || dock.pickerOpen || share.isOpen || reports.isOpen;
  canvas.addEventListener("pointerdown", (e) => {
    lastPointerAt = performance.now();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
    cam.stop();
    if (pointers.size === 1) drag = { moved: 0, dismiss: popoverOpen() };
    else if (pointers.size === 2) {
      drag = { moved: 99 }; // a two-finger gesture is never a tap
      const [a, b] = [...pointers.values()];
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      hideTooltip();
    }
  });
  canvas.addEventListener("pointermove", (e) => {
    lastPointerAt = performance.now();
    const p = pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === "mouse") moveHover(e.clientX, e.clientY);
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    if (pinch && pointers.size >= 2) {
      // Two pointers: zoom about their midpoint and pan with it.
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      if (pinch.dist > 0 && dist > 0) cam.zoomAt(cx, cy, dist / pinch.dist);
      gestureZoom = true;
      cam.panBy(cx - pinch.cx, cy - pinch.cy);
      pinch = { dist, cx, cy };
      moved();
      requestDraw();
      return;
    }
    if (drag) {
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.moved > 4) {
        canvas.classList.add("dragging");
        cam.panBy(dx, dy);
        moved();
        requestDraw();
      }
    }
  });
  canvas.addEventListener("pointerup", (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (gestureZoom && pointers.size < 2) { gestureZoom = false; requestDraw(); } // render the settled zoom
    if (pointers.size > 0) return;
    canvas.classList.remove("dragging");
    const wasTap = drag && drag.moved <= 4 && !drag.dismiss;
    drag = null;
    if (!wasTap) return;
    const mx = e.clientX, my = e.clientY;
    const now = performance.now();
    if (lastTap && now - lastTap.t < DOUBLE_MS && Math.hypot(mx - lastTap.x, my - lastTap.y) < 12) {
      // Double click / double tap: zoom in, never select.
      clearTimeout(pendingTap);
      lastTap = null;
      cam.zoomBy(mx, my, 2);
      moved();
      requestDraw();
      return;
    }
    lastTap = { t: now, x: mx, y: my };
    // Resolve the target from the release position now; act once we know it was not a double click.
    const cell = cellAt(mx, my);
    const banner = hitCity(mx, my);
    const lh = banner ? null : hitLayer(mx, my); // a layer's site wins over the city tile under it, not its banner
    const city = banner || w.cityByCell.get(cell);
    const owner = cell >= 0 ? w.raw.owner[cell] : -1;
    const resource = hitResource(mx, my);
    const prevDismissedCell = dismissedLensCell;
    dismissedLensCell = -1;
    clearTimeout(pendingTap);
    pendingTap = setTimeout(() => {
      // Extensions (e.g. a mode) may take the click: a "mapclick" handler that returns true consumes it.
      const ev = {
        cell, city: city || null, resource, state: owner >= 0 ? owner : null, x: mx, y: my, pointerType: e.pointerType,
        layer: lh?.layer.id ?? null, item: lh?.item ?? null,
      };
      // A static layer's click(item, ev) returning true consumes the click (e.g. opening its own card). It goes
      // before the "mapclick" handlers, except while a mode (City View, advisors) is active: the mode owns clicks.
      const layerClick = () => {
        if (!lh || typeof lh.layer.click !== "function") return false;
        try {
          return lh.layer.click(lh.item, ev) === true;
        } catch (err) {
          layerError(lh.layer, "click", err);
          return false;
        }
      };
      // Touch has no hover, so a tap on a layer's item or resource shows its tooltip instead of selecting what lies under it.
      const layerTip = () => {
        if (ev.pointerType === "mouse") return false;
        if (lh && typeof lh.layer.tooltip === "function") {
          let tip = null;
          try {
            tip = lh.layer.tooltip(lh.item);
          } catch (err) {
            layerError(lh.layer, "tooltip", err);
          }
          if (tip != null && tip !== "") {
            showHtmlTooltip(mx, my, tip);
            return true;
          }
        }
        if (!banner && resource && (!modes.mode || modes.mode !== "city")) {
          showResourceTooltip(mx, my, resource, w);
          return true;
        }
        return false;
      };
      if (!modes.mode && (layerClick() || layerTip())) return;
      if (events.emit("mapclick", ev)) return;
      if (modes.mode && (layerClick() || layerTip())) return;
      // On touch with an active map lens, tapping a land hex (outside banners) inspects its lens value; tapping the
      // same hex a second time dismisses the tooltip cleanly.
      if (ev.pointerType !== "mouse" && !banner && state.lens && owner >= 0) {
        if (prevDismissedCell === cell) return;
        tappedLensCell = cell;
        showCellTooltip(mx, my, w, cell, state.lens, state.showResources);
        return;
      }
      if (city) selectCity(city);
      else if (owner >= 0) {
        // On phones the bottom sheet would hide the state, so bring it into the visible part of the map.
        if (owner !== state.selectedState) selectState(owner, { fly: isMobile() });
      } else if (hasSelection()) clearSelection();
    }, DOUBLE_MS);
    // A click changes what is on screen (a panel, a mode, a flight), so drop the tooltip until the pointer moves again.
    hideTooltip();
  });
  canvas.addEventListener("pointercancel", (e) => {
    pointers.delete(e.pointerId);
    pinch = null;
    if (gestureZoom) { gestureZoom = false; requestDraw(); }
    drag = null;
    canvas.classList.remove("dragging");
  });
  canvas.addEventListener("pointerleave", () => {
    if (pointers.size) return;
    const prevCity = state.hoverCell >= 0 ? w.cityByCell.get(state.hoverCell) : null;
    state.hoverCell = -1;
    hideTooltip();
    if (hctx && !prevCity) drawHover();
    else requestDraw();
    if (events.has("hover")) emitHover(-1, null, null);
  });
  canvas.addEventListener("wheel", (e) => {
    lastWheelAt = lastPointerAt = performance.now();
    e.preventDefault();
    const delta = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    cam.zoomBy(e.clientX, e.clientY, Math.exp(-Math.max(-300, Math.min(300, delta)) * 0.0022));
    moved();
    requestDraw();
  }, { passive: false });
  canvas.addEventListener("dblclick", (e) => e.preventDefault()); // handled in pointerup

  // Keyboard: held arrows / WASD pan smoothly; +/- zoom with easing.
  const PAN_SPEED = 750; // px per second
  const PAN_KEYS = {
    ArrowLeft: [-1, 0], a: [-1, 0], ArrowRight: [1, 0], d: [1, 0], ArrowUp: [0, -1], w: [0, -1], ArrowDown: [0, 1], s: [0, 1],
  };
  const held = new Set();
  const updatePan = () => {
    let x = 0, y = 0;
    for (const k of held) { x += PAN_KEYS[k][0]; y += PAN_KEYS[k][1]; }
    cam.pan.x = Math.sign(x) * PAN_SPEED;
    cam.pan.y = Math.sign(y) * PAN_SPEED;
    if (x || y) { moved(); requestDraw(); }
  };
  hexInspector = initHexInspector({
    w, state, cam, visibleArea: () => besideLegend(visibleArea()), moved, redraw: requestDraw,
    onOpen() { held.clear(); updatePan(); },
  });
  if (hexInspector) {
    events.on("camera", hexInspector.onCamera);
    events.on("lens", hexInspector.render);
    events.on("data", ({ name }) => { if (name === "government") hexInspector.render(); });
    events.on("mode", () => { hexInspector.close(); });
    events.on("reset", () => { hexInspector.close(); });
  }
  const typing = (t) => t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
  const UI_CHROME = "#city-panel, .cv-dock, .adv-dock, #pedia, #pedia-panel, #help, #help-modal, #lens-picker, #share-pop, #yield-report, #map-layers-pop, #hex-inspector";
  // Focus on a control inside any panel, dock, modal or popover keeps arrow and single-letter keys for that UI.
  const ownsArrows = (t) => t && t !== document.body && (t.getAttribute?.("role") === "slider" || t.closest?.(UI_CHROME));
  const inChrome = (t) => t && t !== document.body && t !== canvas && Boolean(t.closest?.(UI_CHROME));

  // Esc closes the topmost thing: help, search, share, a top-bar report, lens picker, Almanac, then the panel.
  function escape() {
    if (help.isOpen) return help.close();
    if (search.isOpen) return search.close();
    if (share.isOpen) return share.close();
    if (reports.isOpen) return reports.close();
    if (dock.pickerOpen) return dock.closePicker();
    if (mapToggles.isOpen) return mapToggles.close();
    if (pedia.isOpen) return pedia.close();
    if (hexInspector?.cancel()) return;
    // With focus in the panel, the panel goes first, even beside a mode (the advisors), and focus goes back to where it
    // was opened from (issue #38). With focus elsewhere it is left where it is.
    if (panelShown() && panelEl.contains(document.activeElement)) return closeToWayBack(clearSelection);
    if (modes.escape()) return; // the active mode (e.g. the City view) goes before the panels
    if (events.emit("escape", {})) return;
    if (state.band) { dock.clearBand(); return; }
    if (hasSelection()) return clearSelection();
  }

  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const modalOpen = help.isOpen || pedia.isOpen || share.isOpen || dock.pickerOpen || mapToggles.isOpen || Boolean(hexInspector?.isOpen);
    if ((e.metaKey || e.ctrlKey) && !e.altKey && k === "k") {
      e.preventDefault();
      if (modalOpen) return;
      if (modes.mode === "table") document.getElementById("rt-q")?.focus();
      else search.focus();
      return;
    }
    if (k === "Escape") { escape(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
    if (k.length === 1 && !help.characterShortcuts) return;
    if (k === "?") {
      if (pedia.isOpen || share.isOpen || dock.pickerOpen || mapToggles.isOpen) return;
      e.preventDefault();
      help.toggle();
      return;
    }
    if (help.isOpen || pedia.isOpen || modes.mode === "table") return;
    if (k === "/") {
      e.preventDefault();
      if (!modalOpen) search.focus();
    } else if (inChrome(e.target)) {
      return;
    } else if (PAN_KEYS[k] && !(k.startsWith("Arrow") && ownsArrows(e.target))) {
      e.preventDefault();
      held.add(k);
      updatePan();
    } else if (k === "+" || k === "=") { cam.zoomBy(cam.w / 2, cam.h / 2, 1.5); moved(); requestDraw(); }
    else if (k === "-" || k === "_") { cam.zoomBy(cam.w / 2, cam.h / 2, 1 / 1.5); moved(); requestDraw(); }
    else if (k === "l") {
      pendingLens = null;
      const all = [null, ...lensFile.lenses];
      const step = e.shiftKey ? -1 : 1;
      setLens(all[(all.indexOf(state.lens) + step + all.length) % all.length]);
    } else if (k === "r" && w.resources) resBtn?.click();
  });
  window.addEventListener("keyup", (e) => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (held.delete(k)) updatePan();
  });
  window.addEventListener("blur", () => { held.clear(); updatePan(); });
  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", () => !document.hidden && resize());

  // --- extension API ---------------------------------------------------------------------------------------------
  // The `app` object handed to ext/*/install(app) and exposed as window.__app. See the README of this API in
  // app/api.js and the summary below; names here are a stable contract with the extensions in ext/.
  function publishGovernment(data) {
    if (!usable(data)) {
      search.setUnavailable("government", false);
      return;
    }
    // Constituency lookups join the boundaries from the lens to the Government document.
    const lens = lensById.get("constituency");
    if (lens) {
      w.government = prepareGovernment(data, lens);
      search.setData("government", w.government.doc);
      fillTownSection();
    } else if (lensFile.available !== null) search.setUnavailable("government", !lensFile.available);
  }

  function publishLenses(doc) {
    lensFile.available = Boolean(doc);
    if (doc) {
      const { groups, land_hexes, sources: catalogueSources, storage, version, vintage } = doc;
      Object.assign(lensFile, { groups, land_hexes, sources: catalogueSources, storage, version, vintage });
      for (const entry of doc.lenses) {
        if (typeof entry?.id !== "string") continue;
        // A bad row must not break the map when its deferred values are first read.
        if (entry.categories != null && (!Array.isArray(entry.categories) || entry.categories.some((c) => !c))) continue;
        const lens = lazyLens(entry, w);
        lensFile.lenses.push(lens);
        lensById.set(lens.id, lens);
      }
    }
    dock.refreshCatalogue();
    if (doc && pendingLens) {
      const lens = lensById.get(pendingLens);
      pendingLens = null;
      if (lens) {
        setLens(lens);
        dock.remember(lens.id);
      } else url.schedule();
    }
    pedia.refreshLenses();
    if (app.data.government) publishGovernment(app.data.government);
  }

  const initialFiles = { world, cities: citiesFile, nation, lenses: null, resources, states: statesFile };
  let lastLoadToast = 0;
  const loadData = createDataLoader(initialFiles, (name, data) => {
    if (name === "sources") {
      sources.splice(0, sources.length, ...data);
      pedia.refreshSources();
      dock.refreshSources();
    } else if (name === "lenses") {
      publishLenses(data);
    } else if (!Object.hasOwn(initialFiles, name)) {
      app.data[name] = data;
    }
    if (name === "government") publishGovernment(data);
    events.emit("data", { name, data });
  }, (name) => {
    if (name === "lenses") publishLenses(null);
    search.setUnavailable(name);
    const now = performance.now();
    if (now - lastLoadToast > 4000) {
      lastLoadToast = now;
      checkReleaseSkew(import.meta.url).then((skewed) => {
        toast(skewed ? `A newer release is live — reload the page to load ${name}.json` : `Could not load ${name}.json — try again in a moment`);
      });
    }
  });
  function registerStaticLayer(l) {
    if (!l || !l.id || typeof l.draw !== "function") throw new Error("registerStaticLayer({id, z, draw(ctx, vp, w, o)})");
    const k = staticLayers.findIndex((x) => x.id === l.id);
    if (k >= 0) staticLayers.splice(k, 1);
    staticLayers.push(l);
    staticLayers.sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
    if (ready && layerActive(l, w.grid.R * cam.scale)) {
      scheduleWarm();
      requestDraw();
    }
    return () => unregisterStaticLayer(l);
  }
  function unregisterStaticLayer(idOrLayer) {
    const k = staticLayers.findIndex((x) => x === idOrLayer || x.id === idOrLayer);
    if (k < 0) return false;
    staticLayers.splice(k, 1);
    requestDraw();
    return true;
  }
  Object.assign(app, {
    // data. Optional files arrive via loadData(name) (and the "data" event); see docs/DATA_CONTRACTS.md.
    // cities / states are the rows of cities.json / states.json; citiesFile / statesFile the whole files (vintage,
    // sources, rules: the rule texts to quote). Each lens has per-cell `values`, expanded on first use.
    data: {
      world, cities, states, nation, lenses: lensFile, resources, sources, counties: null,
      citiesFile: citiesDoc,
      statesFile: statesDoc,
    },
    loadData,
    loadCounties: () => loadData("counties"),
    w, cam, state, cityById, lensById,
    // drawing
    requestDraw,
    invalidate() { cache.key = null; overview.key = null; invalidateHighlight(); requestDraw(); },
    registerOverlay(o) {
      if (!o || typeof o.draw !== "function") throw new Error("registerOverlay({id, z, space, draw})");
      const k = overlays.findIndex((x) => x.id === o.id && o.id != null);
      if (k >= 0) overlays.splice(k, 1);
      overlays.push(o);
      overlays.sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
      requestDraw();
      return () => app.unregisterOverlay(o.id ?? o);
    },
    unregisterOverlay(idOrOverlay) {
      const k = overlays.findIndex((x) => x === idOrOverlay || x.id === idOrOverlay);
      if (k >= 0) overlays.splice(k, 1);
      requestDraw();
    },
    // static map layers (drawn into the cached map; see render/map.js Z for the slots)
    registerStaticLayer,
    unregisterStaticLayer,
    staticLayers: () => [...staticLayers],
    layerZ: LAYER_Z,
    hitLayer: (mx, my) => {
      const h = hitLayer(mx, my);
      return h ? { layer: h.layer.id, item: h.item } : null;
    },
    setHighlight(h) { state.highlight = h || null; requestDraw(); },
    highlightBounds: (h = state.highlight) => highlightBounds(w, h),
    setResourceFilter(f) { state.resourceFilter = f || null; requestDraw(); },
    setShowResources(on) {
      if (!!on !== state.showResources && w.resources) resBtn?.click();
    },
    // selection, lenses, camera
    selectCity(city, { fly = true, fit } = {}) {
      if (typeof city === "string") city = cityById.get(city) || null;
      return city ? selectCity(city, { fly, fit }) : clearSelection();
    },
    selectState(ref, { fly = true } = {}) {
      const idx = stateIndex(w, ref);
      return idx >= 0 ? selectState(idx, { fly }) : clearSelection();
    },
    clearSelection,
    focusConstituency, // a record of government.json: its panel, with its hexes outlined and framed; no town selected; nothing before the file is there
    setLens(ref) {
      const lens = ref == null ? null : typeof ref === "string" ? lensById.get(ref) || null : ref;
      if (lens !== state.lens) setLens(lens);
      // A mode's own lens (an advisor colouring the map) shows on the lens button but does not take a quick slot.
      if (lens && !modes.mode) dock.remember(lens.id);
    },
    setBand,
    flyTo(x, y, scale = cam.scale, ms = 750) { flyToVisible(x, y, scale, ms); },
    fitBounds,
    home() { const h = homeView(); cam.flyTo(h.x, h.y, h.s, 750); userMoved = false; requestDraw(); },
    resetView,
    visibleArea: () => visibleArea(),
    isMobile,
    // hit testing (screen css px)
    cellAt,
    hitResource,
    hitCity: (mx, my) => hitCity(mx, my) || null,
    hexInspector: hexInspector && { start: hexInspector.start, close: hexInspector.close },
    // events
    on: events.on, off: events.off, emit: events.emit,
    // modes + URL
    registerMode: modes.registerMode,
    setMode: modes.setMode,
    hasMode: modes.hasMode,
    hash: { register: url.register, update: url.schedule, soon: url.soon, flush: url.flush, value: url.value },
    // DOM hosts; panels can be replaced by an extension (e.g. the City view)
    ui,
    // focusHeading(from): focus on the open panel's heading, with `from` as where a close from the keyboard goes back to
    panels: { city: openCityPanel, state: openStatePanel, constituency: openConstituencyPanel, close: closeCityPanel, element: panelEl, focusHeading },
    // the built-in modules, for poking at things from the console
    search, share, help, lensDock: dock, reports, pedia, shareInfo, url, perf,
    stats() {
      const avg = (a) => (a.length ? a.reduce((p, q) => p + q, 0) / a.length : 0);
      return {
        firstFrame: perf.firstFrame, staticAvg: avg(perf.static), staticLast: perf.static.at(-1),
        frameAvg: avg(perf.frame), frameLast: perf.frame.at(-1),
      };
    },
  });
  Object.defineProperties(app, {
    mode: { get: () => modes.mode, enumerable: true }, // name of the active mode or null
    modeParams: { get: () => modes.modeParams, enumerable: true },
  });
  window.__app = app;

  // --- go --------------------------------------------------------------------------------------------------------
  renderTopbar(nation, { rules: citiesDoc?.rules || null });
  resize();
  setLens(null);
  const lensesReady = loadData("lenses");
  const link = new URLSearchParams(location.hash.slice(1));
  const needsExtensions = [...link.keys()].some((key) => !["lens", "city", "state", "at"].includes(key));
  const showMap = () => {
    url.applyCurrent(true);
    ready = true;
    requestDraw();
    document.getElementById("loading")?.remove();
  };
  // Bare map and core links only need their own data. Other links keep their extension handlers for the initial fit.
  if (!needsExtensions) {
    if (link.has("lens")) await lensesReady;
    showMap();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
  }
  for (const name of EAGER_DATA) void loadData(name, { priority: "low" });
  await installExtensions(app);
  if (needsExtensions) {
    await lensesReady;
    showMap();
  }
  url.settle();
}

main().catch((err) => {
  console.error(err);
  const el = document.getElementById("loading");
  if (!el) return;
  el.classList.add("error");
  const devMode = location.protocol === "file:" || new URLSearchParams(location.search).get("dev") === "1";
  // A reader of the published page gets a public recovery control; a developer gets build instructions only in explicit dev mode.
  const msg = devMode
    ? `Could not load the map data (${err.message}). Run "python -m pipeline all" and serve web/ over HTTP.`
    : `Could not load the map data (${err.message}). Reload the page to try again.`;
  el.textContent = "";
  const span = document.createElement("span");
  span.textContent = `${msg} `;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "Reload";
  btn.onclick = () => location.reload();
  el.append(span, btn);
});
