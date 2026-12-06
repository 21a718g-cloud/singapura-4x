import * as tooltip from "./tooltip.js";

export function initHexInspector({ w, state, cam, visibleArea, onOpen, redraw, moved }) {
  const panel = document.getElementById("hex-inspector");
  const launcher = document.getElementById("btn-hex-inspector");
  const title = document.getElementById("hex-inspector-title");
  const help = document.getElementById("hex-inspector-help");
  const reading = document.getElementById("hex-inspector-reading");
  const confirmButton = panel?.querySelector('[data-hex="confirm"]');
  // A document or tooltip module already loaded from an earlier release may lack the inspector.
  if (!panel || !launcher || !title || !help || !reading || !confirmButton || typeof tooltip.cellDetails !== "function") {
    if (launcher) launcher.hidden = true;
    return null;
  }
  const { grid } = w;
  let cell = -1, choice = null, afterFlight = false;

  function render() {
    if (cell < 0) return;
    const canChoose = !choice || choice.eligible(cell);
    confirmButton.disabled = !canChoose;
    reading.dataset.cell = cell;
    const lines = [`<b>Hex ${cell}</b>`, ...tooltip.cellDetails(w, cell, state.lens, state.showResources)];
    if (!canChoose) lines.push("Choose a land hex in a town to set home.");
    const html = lines.join("<br>");
    if (reading.innerHTML !== html) reading.innerHTML = html;
  }

  function keepInView() {
    const area = visibleArea();
    const r = panel.getBoundingClientRect();
    const [x, y] = cam.toScreen(grid.cx(cell), grid.cy(cell));
    const pad = Math.min(32, grid.R * cam.scale + 8);
    if (x + pad > r.left && x - pad < r.right && y + pad > r.top && y - pad < r.bottom) {
      if (area.x1 - r.right >= (area.x1 - area.x0) / 2) area.x0 = Math.max(area.x0, r.right);
      else if (r.bottom + 2 * pad < area.y1) area.y0 = Math.max(area.y0, r.bottom);
    }
    const targetX = Math.max(area.x0 + pad, Math.min(area.x1 - pad, x));
    const targetY = Math.max(area.y0 + pad, Math.min(area.y1 - pad, y));
    if (Math.abs(targetX - x) <= 1 && Math.abs(targetY - y) <= 1) return;
    cam.panBy(targetX - x, targetY - y);
    moved();
  }

  function start(pick = null) {
    const { x0, y0, x1, y1 } = visibleArea();
    const centre = grid.cellAt(...cam.toWorld((x0 + x1) / 2, (y0 + y1) / 2));
    choice = pick;
    cell = pick?.cell ?? (centre >= 0 ? centre : w.landCells[0]);
    title.textContent = pick ? "Choose home hex" : "Inspect hex";
    help.textContent = pick ? "Use the arrows to move. Press Enter or Set home to choose."
      : "Use the arrow keys or direction buttons to move to a nearby hex.";
    confirmButton.hidden = !pick;
    panel.hidden = false;
    launcher.setAttribute("aria-expanded", "true");
    onOpen();
    tooltip.hideTooltip();
    render();
    panel.focus({ preventScroll: true });
    afterFlight = Boolean(cam.flight);
    if (!afterFlight) keepInView();
    redraw();
  }

  function close() {
    if (cell < 0) return false;
    cell = -1;
    choice = null;
    afterFlight = false;
    panel.hidden = true;
    launcher.setAttribute("aria-expanded", "false");
    reading.replaceChildren();
    delete reading.dataset.cell;
    redraw();
    return true;
  }

  function cancel() {
    const pick = choice;
    if (!close()) return false;
    if (pick) pick.cancel();
    else launcher.focus({ preventScroll: true });
    return true;
  }

  function move(key) {
    const odd = (Math.floor(cell / grid.cols) & 1) === 1;
    const dir = { ArrowLeft: 3, ArrowRight: 0, ArrowUp: odd ? 4 : 5, ArrowDown: odd ? 2 : 1 }[key];
    const next = grid.neighbour(cell, dir);
    if (next < 0) return;
    cell = next;
    render();
    keepInView();
    redraw();
  }

  function confirm() {
    if (!choice?.eligible(cell)) return;
    const save = choice.confirm, selected = cell;
    close();
    save(selected);
  }

  launcher.addEventListener("click", () => cell < 0 ? start() : cancel());
  panel.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Enter" && e.target === panel && choice) {
      e.preventDefault();
      confirm();
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      move(e.key);
    }
  });
  panel.addEventListener("click", (e) => {
    const action = e.target.closest("[data-hex]")?.dataset.hex;
    if (action === "close") cancel();
    else if (action === "confirm") confirm();
    else if (action) move(action);
  });
  launcher.hidden = false;

  return {
    start, close, cancel, render,
    get cell() { return cell; },
    get isOpen() { return cell >= 0; },
    onCamera({ moving }) {
      if (moving || !afterFlight) return;
      afterFlight = false;
      keepInView();
      redraw();
    },
  };
}
