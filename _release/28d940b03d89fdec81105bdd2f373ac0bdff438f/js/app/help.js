// The controls (keyboard and mouse, or touch) and what the map is.
import { icon } from "../ui/icon.js";
import { esc, int, TOUCH } from "../format.js";

const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || "");
// Embedded as a claude.ai artifact (the page sets window.SG4X_EMBED): address-bar deep links are unavailable there.
const EMBED = typeof window !== "undefined" && window.SG4X_EMBED === true;
const MOD = isMac ? "⌘" : "Ctrl";
const SHORTCUTS_KEY = "sg4x.characterShortcuts";

const MIT_LICENCE_FALLBACK = `MIT License

Copyright (c) 2026 Andrej Karpathy

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

// A touch screen has no keys and no hover: its own list.
const TOUCH_ROWS = [
  ["Move", [
    [["Drag"], "Pan the map"],
    [["Pinch"], "Zoom in and out"],
    [["Double-tap"], "Zoom in on a spot"],
    [["Singapore icon"], "Back to the default map view"],
  ]],
  ["Explore", [
    [["Tap a town"], "Open the town screen"],
    [["Tap land"], "Open that region (or inspect a hex when a lens is on)"],
    [["Tap a station or a site"], "Show what it is"],
    [["Inspect hex"], "Read a hex and move to its neighbours"],
    [["Search"], "Find towns, regions, subzones, constituencies, wonders and MRT stations"],
    [["Lens button"], "Colour the map by one figure"],
    [["Legend"], "Drag along the scale to show only that range"],
  ]],
  ["Panels", [
    [["✕"], "Close help, search, the Almanac or the panel"],
  ]],
];

const ROWS = [
  ["Move", [
    [["Drag", "←↑→↓", "WASD"], "Pan the map"],
    [["Scroll", "+", "–"], "Zoom in and out"],
    [["Double-click"], "Zoom in on a spot"],
    [["Two fingers"], "Pinch to zoom, drag to pan (touch)"],
    [["Singapore icon"], "Back to the default map view"],
  ]],
  ["Explore", [
    [["Click a town"], "Open the town screen"],
    [["Click land"], "Open that region"],
    [["Inspect hex", "←↑→↓"], "Read a hex and move to its neighbours while the inspector is open"],
    [["/", `${MOD} K`], "Search towns, regions, subzones, constituencies, wonders and MRT stations"],
    [["L", "Shift L"], "Next / previous lens"],
    [["Legend"], "Hover or drag the scale to show only that range"],
    [["R"], "Show or hide resources"],
  ]],
  ["Panels", [
    [["?"], "This help"],
    [["Esc"], "Close the current panel or inspector"],
  ]],
];

/**
 * facts: {towns, subzones, regions, regionNames: [str], hexM (hex radius in metres), vintage (nation.json vintage)},
 * all read from the data files by main.js; a missing fact leaves its sentence out.
 */
export function initHelp(facts = {}) {
  const modal = document.getElementById("help");
  if (!modal) return { open() {}, close() {}, toggle() {}, isOpen: false, characterShortcuts: true };
  const card = modal.querySelector(".help-card");
  let restore = null;
  let built = false;
  let characterShortcuts = true;
  try { characterShortcuts = localStorage.getItem(SHORTCUTS_KEY) !== "off"; } catch { /* use the session default */ }

  function updateShortcutHints() {
    const hint = document.querySelector(".search-kbd");
    if (hint) {
      hint.hidden = !characterShortcuts;
      hint.title = `Press / or ${MOD} K to search`;
    }
    document.getElementById("search-input")?.setAttribute("aria-keyshortcuts",
      characterShortcuts ? "/ Control+k Meta+k" : "Control+k Meta+k");
    const helpButton = document.getElementById("btn-help");
    if (helpButton) helpButton.title = characterShortcuts ? "Help (?)" : "Help";
  }
  updateShortcutHints();

  function ensureBuilt() {
    if (built) return;
    built = true;
    const hasInspector = Boolean(document.querySelector("#btn-hex-inspector:not([hidden])"));
    card.innerHTML = `
      <button class="icon-btn help-close" data-close aria-label="Close help">${icon("close", "✕", { size: 13 })}</button>
      <h2 id="help-title">${icon("help", "?", { size: 22 })}<span>Controls</span></h2>
      <label><input type="checkbox" id="help-character-shortcuts"> Enable single-character keyboard shortcuts</label>
      <div class="help-cols">${(TOUCH ? TOUCH_ROWS : ROWS).map(([title, rows]) => `
        <section><h3>${title}</h3>${rows.filter(([keys]) => hasInspector || keys[0] !== "Inspect hex").map(([keys, what]) => `
          <div class="help-row"><span class="keys">${keys.map((k) => `<kbd>${k}</kbd>`).join("")}</span><span>${what}</span></div>`).join("")}
        </section>`).join("")}</div>
      <section class="help-about"><h3>What this map is</h3>${aboutHtml(facts)}</section>
      <p class="help-foot">Every number traces back to public data: open the <b>Almanac</b> for sources.
        ${EMBED ? "" : "The link in the address bar always reopens this exact view."}
        Based on <b>usaciv</b> by Andrej Karpathy (MIT licence), which draws the United States the same way.</p>
      <details class="help-licence"><summary>The MIT licence of usaciv, which this map keeps</summary>
        <pre class="help-licence-text">${esc(MIT_LICENCE_FALLBACK)}</pre></details>`;
    const shortcutToggle = card.querySelector("#help-character-shortcuts");
    shortcutToggle.checked = characterShortcuts;
    shortcutToggle.addEventListener("change", () => {
      characterShortcuts = shortcutToggle.checked;
      try { localStorage.setItem(SHORTCUTS_KEY, characterShortcuts ? "on" : "off"); } catch { /* keep the session setting */ }
      updateShortcutHints();
    });
    const pre = card.querySelector(".help-licence-text");
    fetch(new URL("../../LICENSE.txt", import.meta.url), { priority: "low" }).then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((t) => { if (pre && t.trim()) pre.textContent = t.trim(); })
      .catch(() => {}); // embedded full MIT licence text stays
  }

  const close = () => {
    if (modal.hidden) return;
    modal.hidden = true;
    if (restore && document.contains(restore)) restore.focus();
    restore = null;
  };
  modal.addEventListener("click", (e) => {
    if (e.target === modal || e.target.closest("[data-close]")) close();
  });
  modal.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const list = [...card.querySelectorAll('button:not([disabled]), input:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => el.offsetParent !== null);
    if (!list.length) return;
    e.preventDefault();
    const k = list.indexOf(document.activeElement);
    const next = k < 0 ? list[0] : list[(k + (e.shiftKey ? -1 : 1) + list.length) % list.length];
    next?.focus();
  });

  return {
    open() {
      if (!modal.hidden) return;
      ensureBuilt();
      restore = document.activeElement;
      modal.hidden = false;
      card.querySelector("[data-close]").focus();
    },
    close,
    toggle() { modal.hidden ? this.open() : close(); },
    get isOpen() { return !modal.hidden; },
    get characterShortcuts() { return characterShortcuts; },
  };
}

function aboutHtml({ towns, subzones, regions, regionNames = [], hexM, vintage } = {}) {
  const fin = Number.isFinite;
  const parts = [];
  if (fin(towns)) {
    const regionText = fin(regions)
      ? `, grouped in ${int(regions)} regions${regionNames.length ? ` (${regionNames.map(esc).join(", ")})` : ""}`
      : "";
    parts.push(`Singapore's <b>${int(towns)} towns</b> are URA's Master Plan 2019 planning areas${regionText}` +
      `${fin(subzones) ? ` and split into ${int(subzones)} subzones` : ""}. A town's banner shows its five yields.`);
  }
  if (fin(hexM)) {
    parts.push(`Each hex is ${int(hexM)} m from its centre to a corner (${int(hexM * Math.sqrt(3))} m across the flats), ` +
      "drawn from its main Master Plan 2025 land use and its land cover.");
  }
  parts.push("It is a dated snapshot of public data" + (vintage ? ` (${esc(vintage)})` : "") +
    ", not a game: nothing is simulated or forecast, and a missing figure is shown as missing (– or “no data”), " +
    "never as zero.");
  parts.push("The frame holds the main island and the islands around it, with a strip of Johor and Batam. " +
    "Pedra Branca and Singapore's other far islets lie outside it and are not drawn.");
  return parts.map((p) => `<p class="help-p">${p}</p>`).join("");
}
