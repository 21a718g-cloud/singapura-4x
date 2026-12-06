import { compact, esc, int, num, pct, mark, noteFor, yieldValue, NO_DATA } from "../format.js";
import { icon, glyph } from "./icon.js";

// The national stats, from nation.json: population (SingStat, June of the data year), the five yields (nation.json
// yields[]: label, emoji / icon, colour, unit and the recipe in `description`) and unemployment (GHS 2025). Each
// is a button that opens its report (ui/yieldReport.js, wired in main.js): data-report is the report's key.
// opts.rules: cities.json `rules` (the rule texts quoted in the tooltips), when loaded.
export function renderTopbar(nation, { rules = null } = {}) {
  const n = nation?.nation || {};
  const year = nation?.year;
  const fin = Number.isFinite;
  const stats = [];
  const tp = n.total_population;
  const tpFull = tp && fin(tp.total)
    ? `; total population ${compact(tp.total)} (${int(tp.total)}: ${int(tp.citizens)} citizens, ${int(tp.permanent_residents)} PRs, ${int(tp.non_residents)} non-residents)`
    : "";
  stats.push({
    key: "population", name: "Population", color: "#e8dcc0", ic: icon("pop", "👥", { size: 17 }), value: n.population,
    text: compact(n.population),
    full: fin(n.population) ? `${int(n.population)} residents${year ? `, ${year}` : ""}${tpFull}` : "no data",
    about: noteFor(n, "population") || rules?.population || "",
  });
  for (const y of nation?.yields || []) {
    const path = `yields.${y.key}`;
    const v = n.yields?.[y.key] ?? y.total ?? null;
    const m = mark(n, path);
    const exact = y.unit === "ha" ? num(v, 1) : int(v);
    stats.push({
      key: y.key, name: y.label || y.key, color: y.color || "#e8dcc0", ic: glyph(y, 17), value: v,
      text: (m && fin(v) ? `${m}` : "") + yieldValue(y, v),
      full: fin(v) ? `${m ? `${m} ` : ""}${exact}${y.unit ? ` ${y.unit}` : ""}` : "no data",
      about: [y.description, noteFor(n, path)].filter(Boolean).join(" "),
    });
  }
  if (n.unemployment !== undefined) {
    stats.push({
      key: "unemployment", name: "Unemployment (2025 GHS)", color: "#e8dcc0", ic: icon("unemployment", "😐", { size: 17 }), value: n.unemployment,
      text: fin(n.unemployment) ? `${pct(n.unemployment)} ('25)` : NO_DATA,
      full: fin(n.unemployment) ? `${pct(n.unemployment)} (June 2025 General Household Survey — resident rate)` : "no data",
      about: rules?.unemployment || "Resident unemployment rate from SingStat's June 2025 General Household Survey (GHS 2025).",
    });
  }
  const items = stats.map((d) => {
    const tip = `${d.name}: ${d.full}.${d.about ? ` ${d.about}` : ""} Click for the report.`;
    return `<button type="button" class="yield" data-report="${esc(d.key)}" aria-expanded="false" aria-haspopup="dialog" aria-controls="yield-report"
      title="${esc(tip)}" aria-label="${esc(d.name)}: ${esc(d.full)}. Open the report">
      <span class="ico" style="color:${esc(d.color)}">${d.ic}</span><span style="color:${esc(d.color)}">${esc(d.text || NO_DATA)}</span><span class="caret" aria-hidden="true"></span></button>`;
  });
  const el = document.getElementById("yields");
  el.innerHTML = items.join("");
  // When the bar is too narrow for every yield, the row scrolls on its own (search and buttons always fit);
  // fades on the edges show there is more.
  const check = () => el.classList.toggle("clipped", el.scrollWidth > el.clientWidth + 1);
  if (typeof ResizeObserver === "function") new ResizeObserver(check).observe(el);
  else requestAnimationFrame(check);
  watchBarOverflow(el);
  watchBarOverflow(document.getElementById("topbar"));
  // The data year, said in the data's own terms: nation.json vintage ("SingStat residents June 2026; Census of
  // Population 2020; ..."), its first two parts on the bar and all of it in the tooltip.
  const turn = document.getElementById("turn");
  if (turn) {
    const vintage = String(nation?.vintage || "");
    const short = vintage.split(/;\s*/).filter(Boolean).slice(0, 2).join(" · ");
    turn.innerHTML = `${year != null ? `Turn <b>${esc(year)}</b>` : ""}${year != null && short ? " · " : ""}${esc(short)}`;
    turn.title = vintage ? `The data: ${vintage}` : "";
  }
}

// Phones scroll the whole bar sideways. Mark which ends have more to show (.more-l / .more-r) so CSS can fade
// them: without a cue the yields look cut off after the second or third value.
function watchBarOverflow(bar) {
  if (!bar || bar.dataset.overflowWatch) return;
  bar.dataset.overflowWatch = "1";
  let raf = 0;
  const update = () => {
    raf = 0;
    const max = bar.scrollWidth - bar.clientWidth;
    bar.classList.toggle("more-l", max > 1 && bar.scrollLeft > 1);
    bar.classList.toggle("more-r", max > 1 && bar.scrollLeft < max - 1);
  };
  const queue = () => { if (!raf) raf = requestAnimationFrame(update); };
  bar.addEventListener("scroll", queue, { passive: true });
  addEventListener("resize", queue);
  if (typeof ResizeObserver === "function") {
    const ro = new ResizeObserver(queue);
    ro.observe(bar);
    for (const child of bar.children) ro.observe(child);
  }
  // Extensions add top-bar buttons later.
  if (typeof MutationObserver === "function") new MutationObserver(queue).observe(bar, { childList: true, subtree: true });
  queue();
}
