// Top-bar search over towns, regions, constituencies, subzones, wonders, MRT/LRT stations and resource sites: exact
// codes and prefix matches first, then word-prefix, then substring; ties go to regions, towns, constituencies,
// wonders, stations, resources, then subzones, and among those to the larger population. A constituency is found by
// its name, alone or followed by its kind as it is written ("Aljunied GRC"): its members are people, not places.
import { esc, popShort } from "../format.js";
import { icon, glyph } from "../ui/icon.js";
import { seatsText } from "./government.js";

const ASCII_RE = /^[\x20-\x7e]*$/;
const norm = (s) => {
  const t = String(s || "");
  if (ASCII_RE.test(t)) return t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  return t
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
};
const code = (s) => {
  const t = String(s || "");
  if (ASCII_RE.test(t)) return t.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return t
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
};
const MAX = 8;
const SEARCH_DATA = { infrastructure: "stations", wonders: "wonders", government: "constituencies", resources: "resource sites" };
const KIND_ORDER = { state: 0, city: 1, constituency: 2, wonder: 3, station: 4, resource: 5, subzone: 6 };
// The two kinds of constituency (government.json) as they are written after a name: the short form, then the words.
const WRITTEN_KIND = { group: ["GRC", "group representation constituency"], single: ["SMC", "single member constituency"] };

// Common Singapore initialisms and place names mapped to URA planning areas, subzones, and wonders.
const TOWN_ALIASES = {
  AM: { codes: ["amk"], text: "AMK" },
  CK: { codes: ["cck"], text: "CCK" },
  TP: { codes: ["tpy"], text: "TPY Bidadari" },
  BD: { codes: ["bdk"], text: "BDK East Coast Siglap" },
  JW: { codes: ["jwp"], text: "Boon Lay Nanyang" },
  JE: { codes: ["je"], text: "JLD Jurong Lake District" },
  BP: { codes: ["bpj"], text: "BPJ" },
  BT: { codes: ["bkt"], text: "BKT Holland" },
  BM: { codes: ["bkm"], text: "Tiong Bahru Redhill Telok Blangah Mount Faber" },
  BK: { codes: ["bkb"], text: "BKB" },
  SE: { codes: ["skg"], text: "SKG Fernvale" },
  PG: { codes: ["pgl"], text: "PGL Northshore Coney Island SIT Singapore Institute of Technology" },
  WD: { codes: ["wdl"], text: "WDL Causeway Marsiling RP Republic Polytechnic" },
  YS: { codes: ["ysh"], text: "YSH Khatib" },
  HG: { codes: ["hgg"], text: "HGG Kovan" },
  TM: { codes: ["tmp"], text: "TMP Simei SUTD Singapore University of Technology and Design" },
  PR: { codes: ["psr"], text: "PSR Loyang" },
  DT: { codes: ["cbd"], text: "CBD Central Business District Raffles Place Marina Bay Shenton Way" },
  OR: { codes: ["orc"], text: "乌节 Orchard Road Somerset" },
  OT: { codes: [], text: "Chinatown 牛车水 Pearl's Hill" },
  RC: { codes: [], text: "Little India 小印度 Kampong Glam Bugis Jalan Besar LASALLE NAFA" },
  MU: { codes: ["smu"], text: "Bras Basah Civic District SMU Singapore Management University" },
  QT: { codes: ["onenorth"], text: "one-north Dover Buona Vista Holland Village" },
  SI: { codes: [], text: "Sentosa 圣淘沙 St John's Island Lazarus Island Kusu Island" },
  NE: { codes: [], text: "Pulau Ubin 乌敏岛 Pulau Tekong" },
  WI: { codes: [], text: "Jurong Island Pulau Bukom Pulau Semakau" },
  CC: { codes: [], text: "MacRitchie Lower Peirce Upper Peirce Upper Seletar Reservoir" },
};
const SUBZONE_ALSO = {
  NESZ01: { text: "Pulau Ubin, Pulau Tekong" },
  DTSZ12: { code: "mbs", text: "MBS, Marina Bay Sands" },
  MUSZ03: { code: "smu", text: "SMU, Singapore Management University" },
  TMSZ05: { code: "sutd", text: "SUTD, Singapore University of Technology and Design" },
  PGSZ06: { code: "sit", text: "SIT, Singapore Institute of Technology" },
};
const WONDER_ALIASES = {
  "uni-nus": { codes: ["nus"], text: "NUS Kent Ridge" },
  "uni-ntu": { codes: ["ntu"], text: "NTU Jurong" },
  "whs-botanic-gardens": { codes: ["sbg"], text: "UNESCO Botanic Gardens" },
  "nr-central-catchment": { codes: ["macritchie"], text: "MacRitchie TreeTop Walk Peirce Seletar" },
};
const WONDER_ICON = {
  natural: ["w-natural", "🌳"], university: ["w-university", "🎓"], heritage: ["w-heritage", "🌿"],
  culture: ["w-culture", "🍜"], monument: ["w-monument", "🏛️"], transport: ["w-transport", "✈️"],
};

/**
 * opts: {cities (cities.json rows), states ([{name, abbr, fips, population?}], world.json order),
 *        subzones (world.json counties: [{geoid, name, pa}]), townName(id) → the town's name,
 *        onPick(result), retryData(name) → the shared data-loader promise}
 * result: {kind: "city", city} | {kind: "state", index} | {kind: "subzone", subzone: {geoid, name, pa, index}}
 *       | {kind: "wonder", wonder} | {kind: "station", station} | {kind: "resource", resource}
 *       | {kind: "constituency", constituency: a record of government.json}
 * Every result also carries focusPreview: true when the row was picked from the keyboard (Enter, or a click with no
 * pointer), so that the panel the pick opens can take focus.
 */
export function initSearch(opts) {
  const input = document.getElementById("search-input");
  const box = document.getElementById("search-results");
  const list = document.getElementById("search-options");
  const status = document.getElementById("search-status");
  const retry = document.getElementById("search-retry");
  if (!input || !box || !list || !status || !retry) return {
    focus() {}, close() {}, reset() {}, query: () => [], setData() {}, setUnavailable() {}, get isOpen() { return false; },
  };
  // The longest placeholder that fits the box as it is laid out (the box shrinks on narrow screens).
  const PLACEHOLDERS = ["Search towns, places & stations", "Search towns & places", "Search"];
  let measure = null;
  const setPlaceholder = () => {
    try {
      const cs = getComputedStyle(input);
      measure ??= document.createElement("canvas").getContext("2d");
      measure.font = `${cs.fontSize} ${cs.fontFamily}`;
      const room = input.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 2;
      input.placeholder = room > 0 ? PLACEHOLDERS.find((t) => measure.measureText(t).width <= room) || "Search" : PLACEHOLDERS[0];
    } catch {
      input.placeholder = "Search";
    }
  };
  if (typeof ResizeObserver === "function") new ResizeObserver(setPlaceholder).observe(input);
  else {
    requestAnimationFrame(setPlaceholder);
    addEventListener("resize", setPlaceholder);
  }
  const townName = (id) => (id ? opts.townName?.(id) || "" : "");

  const entries = [];
  let baseIndexed = false;
  const deferredData = new Map();
  const indexedKeys = new Set();
  const entryKey = (e) => {
    if (!e) return "";
    if (e.kind === "city") return `city:${e.city?.id ?? ""}`;
    if (e.kind === "state") return `state:${e.index ?? ""}`;
    if (e.kind === "subzone") return `subzone:${e.subzone?.geoid ?? ""}`;
    if (e.kind === "wonder") return `wonder:${e.wonder?.id ?? ""}`;
    if (e.kind === "station") return `station:${e.station?.id ?? ""}`;
    if (e.kind === "resource") return `resource:${e.resource?.id ?? ""}`;
    if (e.kind === "constituency") return `constituency:${e.constituency?.id ?? ""}`;
    return `${e.kind}:${e.name || ""}`;
  };
  const add = (e) => {
    const k = entryKey(e);
    if (indexedKeys.has(k)) return;
    indexedKeys.add(k);
    entries.push({ codes: [], pop: 0, hasPop: false, ...e, n: norm(e.name), full: norm(e.fullText || "") });
  };

  function indexData(name, data) {
    if (!data || loaded.has(name)) return false;
    if (name === "wonders" && Array.isArray(data.wonders)) {
      loaded.add(name);
      for (const wd of data.wonders) {
        if (!wd?.name) continue;
        const town = townName(wd.cbsa);
        const al = WONDER_ALIASES[wd.id] || { codes: [], text: "" };
        const autoAcronym = /\buniversity\b/i.test(wd.name)
          ? wd.name.split(/\s+/).filter((w) => /^[A-Z]/.test(w)).map((w) => w[0].toLowerCase()).join("")
          : "";
        add({
          kind: "wonder", wonder: wd, name: wd.name,
          fullText: `${wd.short || ""} ${town} ${al.text}`,
          codes: [...(al.codes || []), autoAcronym].map(code).filter(Boolean),
          sub: `Wonder${town ? ` · ${town}` : ""}`, label: wd.name,
        });
      }
      return true;
    }
    if (name === "infrastructure" && Array.isArray(data.stations)) {
      loaded.add(name);
      for (const st of data.stations) {
        if (!st?.name || st.status !== "open") continue; // built but not open (Marina South) is not a station yet
        const town = townName(st.cbsa);
        const codes = Array.isArray(st.codes) ? st.codes : [];
        const zh = st.name_zh ? String(st.name_zh).trim() : "";
        add({
          kind: "station", station: st, name: st.name,
          fullText: `${codes.join(" ")} ${zh} ${town}`,
          codes: [...codes.map(code), code(st.id), zh ? code(zh) : ""].filter(Boolean),
          sub: `${st.kind || "MRT"} station${zh ? ` · ${zh}` : ""}${codes.length ? ` · ${codes.join(" ")}` : ""}${town ? ` · ${town}` : ""}`,
          label: st.name,
        });
      }
      return true;
    }
    if (name === "resources" && Array.isArray(data.items)) {
      loaded.add(name);
      const typeById = new Map((data.types || []).map((t) => [t.id, t]));
      for (const it of data.items) {
        if (!it?.name) continue;
        const t = typeById.get(it.type) || null;
        const town = townName(it.cbsa);
        add({
          kind: "resource", resource: it, typeObj: t, name: it.name,
          fullText: `${t?.name || ""} ${it.operator || ""} ${town}`,
          sub: `${t?.name || "Resource"}${town ? ` · ${town}` : it.offshore ? " · At sea" : ""}`,
          label: it.name,
        });
      }
      return true;
    }
    if (name === "government" && Array.isArray(data.constituencies)) {
      loaded.add(name);
      for (const c of data.constituencies) {
        if (!c?.name) continue;
        add({
          kind: "constituency", constituency: c, name: c.name,
          fullText: (WRITTEN_KIND[c.kind] || []).map((written) => `${c.name} ${written}`).join(" "),
          sub: `Constituency · ${seatsText(c)}`, label: c.name,
        });
      }
      return true;
    }
    return false;
  }

  function ensureEntries() {
    if (!baseIndexed) {
      baseIndexed = true;
      for (const c of opts.cities || []) {
        const al = TOWN_ALIASES[c.id] || { codes: [], text: "" };
        add({
          kind: "city", city: c, name: c.name,
          fullText: `${c.full || ""} ${(c.states || []).join(" ")} ${al.text}`,
          codes: (al.codes || []).map(code).filter(Boolean),
          pop: c.population || 0, hasPop: c.population != null,
          sub: c.full || "", label: c.name, townCode: code(c.id),
        });
      }
      (opts.states || []).forEach((s, index) => {
        if (!s) return;
        add({ kind: "state", index, name: s.name, fullText: s.abbr, codes: [code(s.abbr), code(s.fips)].filter(Boolean),
          pop: s.population || 0, hasPop: s.population != null, sub: `Region${s.fips ? ` · ${s.fips}` : ""}`, label: s.name });
      });
      (opts.subzones || []).forEach((z, index) => {
        if (!z || !z.name) return;
        const town = townName(z.pa);
        const alias = SUBZONE_ALSO[z.geoid];
        const also = alias?.text || "";
        add({ kind: "subzone", subzone: { geoid: z.geoid, name: z.name, pa: z.pa, index }, name: z.name, fullText: `${town} ${also}`,
          codes: [code(z.geoid), alias?.code].filter(Boolean), sub: `Subzone of ${town || z.pa}${z.geoid ? ` · ${z.geoid}` : ""}${also ? ` · ${also}` : ""}`, label: z.name });
      });
    }
    if (deferredData.size) {
      for (const [name, data] of deferredData) if (!indexData(name, data)) setUnavailable(name, false);
      deferredData.clear();
    }
  }

  const loaded = new Set();
  // The loader can retry a failed request. A successfully cached document without usable records stays unavailable.
  const failed = new Map();
  function setUnavailable(name, retryable = true) {
    if (!Object.hasOwn(SEARCH_DATA, name) || loaded.has(name) || failed.get(name) === retryable) return;
    failed.set(name, retryable);
    if (!box.hidden) updateStatus();
  }

  function setData(name, data) {
    if (!Object.hasOwn(SEARCH_DATA, name) || !data || loaded.has(name)) return;
    failed.delete(name);
    if (!baseIndexed) {
      deferredData.set(name, data);
      return;
    }
    if (!indexData(name, data)) return setUnavailable(name, false);
    if (!box.hidden && input.value.trim()) {
      const hadResults = results.length > 0;
      const activeKey = sel >= 0 && results[sel] ? entryKey(results[sel]) : null;
      results = query(input.value);
      sel = activeKey ? results.findIndex((r) => entryKey(r) === activeKey) : (!hadResults && results.length ? 0 : -1);
      render();
    }
  }

  let results = [];
  let sel = -1;

  function score(e, q, qc) {
    if (qc && e.codes.includes(qc)) return 0;
    if (e.n.startsWith(q)) return e.n === q ? 0 : 1;
    if (qc && e.townCode && e.townCode === qc) return 1; // a planning-area code ("am")
    if ((" " + e.n).includes(" " + q)) return 2;
    if ((" " + e.full).includes(" " + q)) return 3;
    if (e.n.includes(q)) return 4;
    if (e.full.includes(q)) return 5;
    return -1;
  }

  function query(text) {
    const q = norm(text), qc = code(text);
    if (!q) return [];
    ensureEntries();
    const out = [];
    for (const e of entries) {
      const s = score(e, q, qc);
      if (s >= 0) out.push([s, e]);
    }
    out.sort((a, b) => a[0] - b[0] || KIND_ORDER[a[1].kind] - KIND_ORDER[b[1].kind] || b[1].pop - a[1].pop
      || a[1].name.length - b[1].name.length || a[1].name.localeCompare(b[1].name));
    return out.slice(0, MAX).map((x) => x[1]);
  }

  function position() {
    const r = input.getBoundingClientRect();
    const width = Math.min(Math.max(r.width, 320), window.innerWidth - 16);
    box.style.top = r.bottom + 6 + "px";
    box.style.left = Math.max(8, Math.min(window.innerWidth - width - 8, r.left)) + "px";
    box.style.width = width + "px";
  }

  function kindIcon(e) {
    if (e.kind === "state") return icon("terrain", "🗺️", { size: 16 });
    if (e.kind === "city") return icon("pop", "🏙️", { size: 16 });
    if (e.kind === "subzone") return icon("map", "▦", { size: 16 });
    if (e.kind === "station") return icon("t-rail", "🚇", { size: 16 });
    if (e.kind === "constituency") return icon("l-constituency", "🏛️", { size: 16 });
    if (e.kind === "resource") return glyph(e.typeObj || { icon: "resources", emoji: "⛏️" }, 16);
    // The port is a gateway too, but its glyph is the harbour's, not the plane's.
    const [id, emoji] = e.wonder?.rule === "container_port" ? ["d-seaport", "⚓"]
      : WONDER_ICON[e.wonder?.kind] || ["w-landmark", "🏛️"];
    return icon(id, emoji, { size: 16 });
  }

  function popLabel(e) {
    if (e.pop > 0) return popShort(e.pop);
    if ((e.kind === "city" || e.kind === "state") && e.hasPop) return "0 residents";
    return "";
  }

  function updateStatus() {
    const pending = Object.keys(SEARCH_DATA).filter((name) => !loaded.has(name) && !failed.has(name));
    const labels = (names) => Array.from(names, (name) => SEARCH_DATA[name]).join(", ");
    const messages = [];
    if (failed.size) messages.push(`Could not load ${labels(failed.keys())}.`);
    if (pending.length) messages.push(`Still loading ${labels(pending)}…`);
    if (!messages.length && !results.length && input.value.trim()) {
      messages.push(`No town, place or station matches “${input.value.trim()}”`);
    }
    const message = messages.join(" ");
    if (status.textContent !== message) status.textContent = message;
    status.hidden = !message;
    const canRetry = Array.from(failed.values()).includes(true);
    if (!canRetry && document.activeElement === retry) input.focus();
    retry.hidden = !canRetry;
  }

  function retryMissing() {
    const names = [...failed.keys()].filter((name) => failed.get(name));
    if (!names.length) return;
    for (const name of names) failed.delete(name);
    input.focus();
    updateStatus();
    for (const name of names) {
      // A good government file can still be waiting on constituency boundaries. Its publisher marks it ready.
      opts.retryData(name).catch(() => setUnavailable(name));
    }
  }

  function render() {
    list.innerHTML = results
      .map((e, i) => `<div class="sr-item ${i === sel ? "sel" : ""}" role="option" id="sr-${i}" aria-selected="${i === sel}" data-i="${i}">
        <span class="sr-ic">${kindIcon(e)}</span>
        <span class="sr-main"><b>${esc(e.label)}</b><span class="sr-sub">${esc(e.sub)}</span></span>
        <span class="sr-pop">${esc(popLabel(e))}</span></div>`)
      .join("");
    box.hidden = !input.value.trim();
    input.setAttribute("aria-expanded", String(!box.hidden));
    if (sel >= 0) input.setAttribute("aria-activedescendant", `sr-${sel}`);
    else input.removeAttribute("aria-activedescendant");
    if (!box.hidden) { updateStatus(); position(); }
  }

  function selectResult(i) {
    const next = list.children[i];
    if (i !== sel && next) {
      const previous = list.children[sel];
      previous?.classList.remove("sel");
      previous?.setAttribute("aria-selected", "false");
      sel = i;
      next.classList.add("sel");
      next.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", next.id);
    }
    return next;
  }

  function choose(i, focusPreview) {
    const e = results[i];
    if (!e) return;
    close();
    input.value = "";
    input.blur();
    if (e.kind === "city") opts.onPick({ kind: "city", city: e.city, focusPreview });
    else if (e.kind === "state") opts.onPick({ kind: "state", index: e.index, focusPreview });
    else if (e.kind === "subzone") opts.onPick({ kind: "subzone", subzone: e.subzone, focusPreview });
    else if (e.kind === "wonder") opts.onPick({ kind: "wonder", wonder: e.wonder, focusPreview });
    else if (e.kind === "station") opts.onPick({ kind: "station", station: e.station, focusPreview });
    else if (e.kind === "resource") opts.onPick({ kind: "resource", resource: e.resource, focusPreview });
    else if (e.kind === "constituency") opts.onPick({ kind: "constituency", constituency: e.constituency, focusPreview });
  }

  let touchingBox = false;
  let blurTimer = 0;
  let touchClearTimer = 0;

  function close() {
    clearTimeout(blurTimer);
    clearTimeout(touchClearTimer);
    touchingBox = false;
    box.hidden = true;
    status.textContent = "";
    retry.hidden = true;
    results = [];
    sel = -1;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function readInput() {
    results = query(input.value);
    sel = results.length ? 0 : -1;
    render();
  }
  input.addEventListener("input", readInput);
  function onFocus() {
    ensureEntries();
    if (input.value.trim()) readInput();
  }
  input.addEventListener("focus", (e) => {
    if (e.relatedTarget !== retry) onFocus();
  });
  // The browser can accept Tab and text before the startup files settle and these listeners are installed.
  if (document.activeElement === input) onFocus();
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!results.length) return;
      const i = sel < 0 ? (e.key === "ArrowDown" ? 0 : results.length - 1)
        : (sel + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
      selectResult(i)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (results.length && sel >= 0) choose(sel, true);
      else if (!results.length && !box.hidden && !e.repeat) retryMissing();
    } else if (e.key === "Tab" && !e.shiftKey && !box.hidden && !retry.hidden) {
      e.preventDefault();
      retry.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (!box.hidden && input.value) { input.value = ""; close(); }
      else { close(); input.blur(); }
    }
  });
  function closeOnBlur() {
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      if (document.activeElement !== input && !box.contains(document.activeElement) && !touchingBox) close();
    }, 150);
  }
  input.addEventListener("blur", closeOnBlur);
  retry.addEventListener("blur", closeOnBlur);
  retry.addEventListener("click", retryMissing);
  retry.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      // The popup is outside the toolbar. Continue forward from the field, or return to it on Shift+Tab.
      if (e.shiftKey) e.preventDefault();
      input.focus();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      input.focus();
      close();
    }
  });
  // Keep focus in the input for mouse clicks/scrollbar drags, while letting touch events generate click in WebKit.
  box.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse") {
      e.preventDefault();
    } else {
      touchingBox = true;
      clearTimeout(blurTimer);
      clearTimeout(touchClearTimer);
    }
  });
  const clearTouchBox = () => {
    if (!touchingBox) return;
    clearTimeout(touchClearTimer);
    touchClearTimer = setTimeout(() => { touchingBox = false; }, 350);
  };
  window.addEventListener("pointerup", clearTouchBox);
  window.addEventListener("pointercancel", clearTouchBox);
  document.addEventListener("pointerdown", (e) => {
    if (!box.hidden && e.target !== input && !box.contains(e.target)) close();
  });
  box.addEventListener("click", (e) => {
    const it = e.target.closest(".sr-item");
    if (it) choose(+it.dataset.i, e.detail === 0);
  });
  box.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    const it = e.target.closest(".sr-item");
    if (it) selectResult(+it.dataset.i);
  });
  window.addEventListener("resize", () => !box.hidden && position());

  return {
    focus() {
      input.focus();
      input.select();
    },
    close() {
      close();
      input.blur();
    },
    reset() {
      input.value = "";
      close();
      if (document.activeElement === input) input.blur();
    },
    query,
    setData, setUnavailable,
    get isOpen() { return document.activeElement === input || !box.hidden; },
  };
}
