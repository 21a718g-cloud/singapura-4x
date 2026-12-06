// The coverage report contains the source counts, denominators and ranking for each category.
import { esc, int, num, pct } from "../format.js";
import { mountTownWalking } from "./townWalking.js";

const categories = ["groceries", "clinics", "childcare", "eldercare", "bus"];
const countLabels = { groceries: "Supermarket licences", clinics: "Clinic sites", childcare: "Childcare centres",
  eldercare: "Eldercare sites", bus: "Observed bus stops" };
const denominatorLabels = { groceries: "Residents", clinics: "Residents", childcare: "Residents aged 0–4",
  eldercare: "Residents aged 65+", bus: "Inventory stops" };

function sourceLinks(method) {
  return method.sources.map(source => {
    if (!/^https:\/\//i.test(source.url)) throw new Error("Invalid coverage source URL");
    return `<a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.label)}</a>`;
  }).join(" · ");
}

function rankedFigure(value) {
  if (!Number.isFinite(value)) return "Unranked";
  if (value === 0) return "0";
  return value < 0.01 ? "&lt;0.01" : num(value, 2);
}

function countFigure(count) {
  return Number.isFinite(count) ? int(count) : "No figure";
}

function accessText(access) {
  if (!access || !Number.isFinite(access.share) || !Number.isFinite(access.covered) ||
      !Number.isFinite(access.residents) || access.residents <= 0) return "";
  return `<p>An estimated <b>${pct(access.share, 1)}</b> of residents (${int(access.covered)} of ${int(access.residents)})
    live within 500 m straight-line of a mapped site. Sites in neighbouring towns count.</p>`;
}

function townDetail(town, data, key) {
  if (!town) return "";
  const method = data.methods[key], metric = town.metrics[key], ranking = data.rankings[key];
  const figure = ranking.values[town.code];
  return `<section class="coverage-town" aria-label="Selected town"><h3 tabindex="-1" data-coverage-heading>${esc(town.name)}</h3>
    <p class="muted">${int(town.population)} residents</p>
    <ul class="coverage-counts" aria-label="Source counts for this town">${categories.map(k =>
      `<li><button type="button" class="coverage-link" data-coverage-metric="${k}" aria-pressed="${k === key}">${countLabels[k]} · ${countFigure(town.metrics[k].count)}</button></li>`).join("")}</ul>
    <p><b>${esc(method.label)}</b><br>${esc(metric.detail)}</p>
    <p>${denominatorLabels[key]} · ${countFigure(metric.denominator)}<br>Rate · <b>${rankedFigure(figure)}${Number.isFinite(figure) ? ` ${esc(ranking.unit)}` : ""}</b></p>
    ${accessText(metric.access)}
    <p><a href="${esc(new URL("./town-service-locations.csv", import.meta.url).href)}" download="town-service-locations.csv">Download facility locations by town (CSV)</a></p>
    ${town.code === "TH" ? '<p><button type="button" class="coverage-link" data-coverage-pilot>Read the detailed Tengah study</button></p>' : ""}</section>`;
}

function table(towns, data, key) {
  const ranking = data.rankings[key];
  return `<table class="coverage-table"><caption>Rate in ${esc(ranking.unit)}</caption>
    <thead><tr><th scope="col">Town</th><th scope="col">${countLabels[key]}</th>
    <th scope="col">${denominatorLabels[key]}</th><th scope="col">Rate</th></tr></thead><tbody>
    ${towns.map(t => `<tr><th scope="row"><button type="button" class="coverage-link" data-coverage-code="${esc(t.code)}">${esc(t.name)}</button></th>
      <td>${countFigure(t.metrics[key].count)}</td><td>${countFigure(t.metrics[key].denominator)}</td><td>${rankedFigure(ranking.values[t.code])}</td></tr>`).join("")}
    </tbody></table>`;
}

// Include ties at fifth place, but a shared maximum is never a distinct low-coverage group.
function lowestTowns(ordered, value, format) {
  if (!ordered.length) return { rows: [], note: "No towns qualify for this comparison." };
  const cutoff = value(ordered[Math.min(4, ordered.length - 1)]);
  const maximum = value(ordered[ordered.length - 1]);
  const topTie = ordered.filter(t => value(t) === maximum);
  if (topTie.length > 1 && topTie.length === ordered.length) {
    return { rows: [], note: `Every ranked town has the same rate (${format(maximum)}).` };
  }
  if (cutoff === maximum && topTie.length > 1) {
    return { rows: ordered.filter(t => value(t) < maximum),
      note: `The remaining ${int(topTie.length)} towns share the highest rate (${format(maximum)}).` };
  }
  return { rows: ordered.filter(t => value(t) <= cutoff),
    note: ordered.length > 5 ? "The list includes every town tied at fifth place." : "" };
}

function reachRanking(towns, key) {
  const share = t => t.metrics[key].access.share;
  const ordered = towns.filter(t => t.population >= 1000 && t.metrics[key].access?.residents > 0 &&
    Number.isFinite(share(t))).sort((a, b) => share(a) - share(b) || a.name.localeCompare(b.name, "en"));
  const lowest = lowestTowns(ordered, share, v => pct(v, 1));
  return `<details class="pd-more" data-coverage-reach><summary>Lowest 500 m reach</summary>
    <p>Share of each town’s estimated residents of all ages within 500 m straight-line of a mapped site.
    Sites across a town boundary count. The comparison includes towns with at least 1,000 published residents
    and a positive modelled population.</p>
    <p class="muted">${int(ordered.length)} towns ranked. ${lowest.note}</p>
    ${lowest.rows.length ? `<table class="coverage-table"><caption>Estimated residents within 500 m</caption>
      <thead><tr><th scope="col">Town</th><th scope="col">Within 500 m</th><th scope="col">Modelled residents</th><th scope="col">Share</th></tr></thead>
      <tbody>${lowest.rows.map(t => {
        const a = t.metrics[key].access;
        return `<tr><th scope="row"><button type="button" class="coverage-link" data-coverage-code="${esc(t.code)}">${esc(t.name)}</button></th>
          <td>${int(a.covered)}</td><td>${int(a.residents)}</td><td>${pct(a.share, 1)}</td></tr>`;
      }).join("")}</tbody></table>` : ""}</details>`;
}

export function mountTownCoverage(slot, data, state, onTown) {
  if (data.version !== 1 || !Array.isArray(data.towns) || !data.towns.length ||
      !categories.every(k => data.methods?.[k] && Array.isArray(data.rankings?.[k]?.ids))) {
    throw new Error("Invalid town coverage report");
  }
  const towns = [...data.towns].sort((a, b) => a.name.localeCompare(b.name, "en"));
  const byCode = new Map(towns.map(t => [t.code, t]));
  slot.innerHTML = `<p>Compare mapped services and bus stops across all ${int(towns.length)} planning areas. Checked ${esc(data.checked)}.</p>
    <div class="coverage-controls"><label>Category<select data-coverage-category>${categories.map(k =>
      `<option value="${k}">${esc(data.methods[k].label)}</option>`).join("")}</select></label>
    <label>Town<select data-coverage-town><option value="">All towns</option>${towns.map(t =>
      `<option value="${esc(t.code)}">${esc(t.name)}</option>`).join("")}</select></label></div>
    <div data-coverage-detail></div>
    <details class="pd-more" data-walking-panel><summary>Compare 500 m walking and straight-line reach</summary>
      <div data-walking-results></div></details>
    <div data-coverage-comparison></div>
    <details class="pd-more"><summary>Geography and the 500 m estimate</summary>
      <p>${esc(data.geography)}</p><p>${esc(data.spatialMethod)}</p></details>
    <p><a href="${esc(new URL("./town-coverage.csv", import.meta.url).href)}" download="town-coverage.csv">Download the 55-town comparison (CSV)</a>
    · <a href="${esc(new URL("./town-coverage.json", import.meta.url).href)}" download="town-coverage.json">Download all town counts, rankings and sources</a></p>`;
  const category = slot.querySelector("[data-coverage-category]");
  const choice = slot.querySelector("[data-coverage-town]");
  category.value = state.category;
  choice.value = byCode.has(state.town) ? state.town : "";
  const updateWalking = mountTownWalking(slot.querySelector("[data-walking-panel]"), towns, data.methods);
  function updateTown() {
    updateWalking(choice.value, category.value);
    slot.querySelector("[data-coverage-detail]").innerHTML = townDetail(byCode.get(choice.value), data, category.value);
  }
  function updateCategory() {
    state.category = category.value;
    const key = category.value, method = data.methods[key], ranking = data.rankings[key];
    const ordered = ranking.ids.map(id => byCode.get(id));
    const noStops = key === "bus" ? towns.filter(t => t.metrics.bus.denominator === 0) : [];
    const lowest = lowestTowns(ordered, t => ranking.values[t.code], v => `${rankedFigure(v)} ${esc(ranking.unit)}`);
    slot.querySelector("[data-coverage-comparison]").innerHTML = `
      <section data-coverage-ranking><h3 class="grp">Lowest coverage · ${esc(method.label)}</h3>
      <p>${esc(ranking.measure)} ${esc(ranking.eligibility)}</p>
      <p class="muted">${int(ordered.length)} of ${int(towns.length)} towns ranked. ${lowest.note}</p>
      ${lowest.rows.length ? table(lowest.rows, data, key) : ""}</section>
      ${key === "bus" ? "" : reachRanking(towns, key)}
      ${noStops.length ? `<p><b>No stops in the inventory</b><br>${noStops.map(t =>
        `<button type="button" class="coverage-link" data-coverage-code="${esc(t.code)}">${esc(t.name)}</button>`).join(" · ")}</p>` : ""}
      <details class="pd-more" data-coverage-all><summary>Compare all ${int(towns.length)} towns</summary>
      ${table(towns, data, key)}</details>
      <section><h3 class="grp">Sources and scope</h3>
      ${ranking.measure !== method.measure ? `<p>${esc(method.measure)}</p>` : ""}<p>${esc(method.scope)}</p>
      <p>${sourceLinks(method)}</p>
      ${key === "bus" ? `<p><a href="${esc(new URL("./town-bus-pairs.csv", import.meta.url).href)}" download="town-bus-pairs.csv">Download all directional town-to-town bus flows (CSV)</a></p>` : ""}</section>`;
    updateTown();
  }
  category.onchange = updateCategory;
  choice.onchange = () => { state.town = choice.value || null; updateTown(); onTown(); };
  slot.onclick = event => {
    const metric = event.target.closest("[data-coverage-metric]");
    if (metric) {
      category.value = metric.dataset.coverageMetric;
      updateCategory();
      slot.querySelector(`[data-coverage-metric="${category.value}"]`).focus();
      return;
    }
    const town = event.target.closest("[data-coverage-code]");
    if (!town) return;
    choice.value = town.dataset.coverageCode;
    choice.onchange();
    const heading = town.closest("[data-walking-panel]") ? "[data-walking-heading]" : "[data-coverage-heading]";
    slot.querySelector(heading)?.focus();
  };
  updateCategory();
}
