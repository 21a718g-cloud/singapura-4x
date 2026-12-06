// Loaded when the Town coverage report opens. Fetch the walking data only when a reader expands it.
import { esc, int, num, pct } from "../format.js";

const reportURL = new URL("./town-walking.json", import.meta.url);
const csvURL = new URL("./town-walking.csv", import.meta.url);
const networkURL = new URL("./walking-network.zip", import.meta.url);
const measures = [
  ["Straight line", "straight", "straightShare"],
  ["Walking network", "walking", "share"],
  ["Modelled over 500 m", "over", "loss"],
  ["Route unresolved", "unknown", "uncertainty"],
];

function percentage(value, points = false) {
  if (!Number.isFinite(value)) return "No estimate";
  const unit = points ? " pp" : "%";
  if (value > 0 && value < 0.0005) return `&lt;0.1${unit}`;
  return points ? `${num(value * 100, 1)} pp` : pct(value, 1);
}

const unresolvedLabels = {
  unresolved_origin: "The resident hex centre could not be connected to the walking network.",
  unresolved_site: "A nearby site could not be connected or has uncertain public access.",
  unresolved_connection: "The mapped network does not connect the origin to a nearby site.",
};

function oneMapSample(sample) {
  if (sample === undefined) return "";
  const destination = sample?.destination ? `<b>${esc(sample.destination)}</b>${sample.destinationTown ? ` (${esc(sample.destinationTown)})` : ""}` : "the selected site";
  let result = "<p>No OneMap sample route was available.</p>";
  if (sample?.status === "routed" && Number.isFinite(sample.distance)) {
    const offsets = [];
    if (Number.isFinite(sample.startOffset)) offsets.push(`The returned route starts ${int(sample.startOffset)} m from the hex centre.`);
    if (Number.isFinite(sample.endOffset)) offsets.push(`It ends ${int(sample.endOffset)} m from the recorded site position.`);
    result = `<p>${destination} · <b>${int(sample.distance)} m on the route OneMap returned</b>${Number.isFinite(sample.straight) ? `, ${int(sample.straight)} m straight-line` : ""}.</p>
      ${sample.distance === 0 ? "<p>OneMap attached both requested points to the same network position. It did not measure a walking distance between the requested locations.</p>" : ""}
      ${offsets.length ? `<p>${offsets.join(" ")}</p>` : ""}`;
  } else if (sample?.destination) {
    result = `<p>No OneMap walking route was returned for ${destination}.</p>`;
  }
  return `<div data-walking-sample><h5>OneMap sample walk</h5>
    <p>From the town’s most populated modelled hex to the nearest eligible listed site by straight line.</p>${result}</div>`;
}

function townFigures(report, code, key) {
  const town = report.towns[code];
  if (!town) return "";
  const metric = town.metrics[key];
  if (!metric.residents) return `<h4 tabindex="-1" data-walking-heading>${esc(town.name)}</h4><p>No modelled residents for this estimate.</p>`;
  const median = Number.isFinite(metric.medianWalk) && metric.distanceResidents > 0
    ? `<p>Median modelled walk to the nearest site · <b>${int(metric.medianWalk)} m</b>.
      A distance was available for ${int(metric.distanceResidents)} of ${int(metric.residents)} estimated residents.</p>`
    : Object.hasOwn(metric, "medianWalk") ? "<p>No modelled walking distance was available for the median.</p>" : "";
  const earlier = metric.publishedStraightShare;
  const correction = Number.isFinite(earlier) && Math.abs(earlier - metric.straightShare) > 1e-6
    ? `<p>The earlier town estimate was ${percentage(earlier)} within 500 m straight-line. The walking comparison uses corrected site coordinates.</p>` : "";
  const reasons = Object.entries(metric.unresolvedReasons || {}).filter(([reason, count]) => unresolvedLabels[reason] && count > 0);
  const unresolved = reasons.length ? `<details class="pd-more"><summary>Why ${int(metric.unknown)} residents have unresolved routes</summary>
    <ul>${reasons.map(([reason, count]) => `<li>${int(count)} · ${unresolvedLabels[reason]}</li>`).join("")}</ul></details>` : "";
  return `<h4 tabindex="-1" data-walking-heading>${esc(town.name)}</h4><p>Of ${int(metric.residents)} modelled residents of all ages</p>
    <table class="coverage-table"><thead><tr><th scope="col">500 m measure</th>
    <th scope="col">Residents</th><th scope="col">Share</th></tr></thead><tbody>
    ${measures.map(([label, count, share]) => `<tr><th scope="row">${label}</th><td>${int(metric[count])}</td>
      <td>${percentage(metric[share])}</td></tr>`).join("")}</tbody></table>${median}${correction}${unresolved}${oneMapSample(metric.oneMap)}`;
}

function comparisonTable(report, codes, key, caption, showMedian = false) {
  return `<table class="coverage-table"><caption>${caption}</caption><thead><tr><th scope="col">Town</th>
    <th scope="col">Straight line</th><th scope="col">Walking${showMedian ? "<br><small>Share, median</small>" : ""}</th><th scope="col">Loss</th>
    <th scope="col">Unresolved</th></tr></thead><tbody>${codes.map(code => {
      const town = report.towns[code], metric = town.metrics[key];
      const distance = showMedian ? `<br><small>${Number.isFinite(metric.medianWalk) ? `${int(metric.medianWalk)} m` : "No median"}</small>` : "";
      return `<tr><th scope="row"><button type="button" class="coverage-link" data-coverage-code="${esc(code)}">${esc(town.name)}</button></th>
        <td>${percentage(metric.straightShare)}</td><td>${percentage(metric.share)}${distance}</td><td>${percentage(metric.loss, true)}</td>
        <td>${percentage(metric.uncertainty)}</td></tr>`;
    }).join("")}</tbody></table>`;
}

function rankReport(report, key) {
  const codes = report.rankings[key];
  const loss = code => report.towns[code].metrics[key].loss;
  if (!codes.length) return "<p>No towns qualify for the ranking.</p>";
  if (codes.length > 1 && loss(codes[0]) === loss(codes.at(-1))) {
    return `<p>All ${int(codes.length)} ranked towns have the same loss (${percentage(loss(codes[0]), true)}).</p>`;
  }
  const cutoff = loss(codes[Math.min(4, codes.length - 1)]);
  const largest = codes.filter(code => loss(code) > 0 && loss(code) >= cutoff);
  if (!largest.length) return "<p>No ranked town has a modelled loss.</p>";
  return comparisonTable(report, largest, key, "Largest losses, including ties at fifth place");
}

function walkingReport(report, code, key, label, allCodes) {
  return `<p>Compare the share of residents within 500 m of a mapped site by straight line and by the walking network.
    Loss counts residents inside the straight-line limit whose modelled walking route exceeds 500 m.
    A route is unresolved when the model cannot establish the distance or public access to a nearby site.
    Both shares use the same residents and sites, including sites across town boundaries.</p>
    <div data-walking-town>${townFigures(report, code, key)}</div>
    <h4>Largest losses · ${esc(label)}</h4><p>Ranked among ${int(report.rankings[key].length)} towns with at least 1,000 published residents
    and a positive modelled population. Loss is measured in percentage points (pp) of modelled residents.</p>
    <div data-walking-ranking>${rankReport(report, key)}</div>
    <details class="pd-more" data-walking-all><summary>Walking estimates for all ${int(allCodes.length)} towns</summary>
    ${comparisonTable(report, allCodes, key, "Share of modelled residents and median available walking distance", true)}</details>
    <p class="muted">Walking network © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>.</p>
    <details class="pd-more"><summary>Walking model and sources</summary>
    <p>Checked ${esc(report.checked)} · Network date ${esc(report.networkDate)}</p><p>${esc(report.method)}</p>
    <p>${report.sources.map(source => `<a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(source.label)}</a>`).join(" · ")}</p>
    <p><a href="${esc(networkURL.href)}" download="walking-network.zip">Download the walking network and attribution (ZIP)</a></p></details>
    <p><a href="${esc(csvURL.href)}" download="town-walking.csv">Download walking estimates (CSV)</a> ·
    <a href="${esc(reportURL.href)}" download="town-walking.json">Download walking data and sources (JSON)</a></p>`;
}

let request;
async function readReport(towns, categories) {
  if (!request) request = fetch(reportURL).then(async response => {
    if (!response.ok) throw new Error("Walking estimates unavailable");
    const report = await response.json();
    if (report.version !== 1 || report.threshold !== 500 || typeof report.method !== "string" ||
        !Array.isArray(report.sources) || !report.sources.every(s => /^https:\/\//i.test(s.url)) ||
        !categories.every(key => Array.isArray(report.rankings?.[key]) &&
          report.rankings[key].every(code => report.towns?.[code]?.metrics?.[key])) ||
        !towns.every(t => categories.every(key => report.towns?.[t.code]?.metrics?.[key]))) {
      throw new Error("Invalid walking estimates");
    }
    return report;
  }).catch(error => { request = undefined; throw error; });
  return request;
}

export function mountTownWalking(panel, towns, methods) {
  const body = panel.querySelector("[data-walking-results]");
  const allCodes = towns.map(t => t.code);
  const categories = Object.keys(methods).filter(k => k !== "bus");
  let key, code, report, loading = false, failed = false, renderedKey;
  async function paint() {
    if (!panel.open || panel.hidden || !panel.isConnected) return;
    if (report) {
      if (key !== renderedKey) {
        body.innerHTML = walkingReport(report, code, key, methods[key].label, allCodes);
        renderedKey = key;
      } else {
        body.querySelector("[data-walking-town]").innerHTML = townFigures(report, code, key);
      }
    } else if (!loading && !failed) {
      loading = true;
      body.innerHTML = '<p role="status">Loading walking estimates…</p>';
      try {
        report = await readReport(towns, categories);
      } catch {
        failed = true;
        body.innerHTML = '<p role="status">Walking estimates could not be loaded.</p><button type="button" class="btn" data-walking-retry>Retry walking estimates</button>';
      } finally {
        loading = false;
      }
      if (report) paint();
    }
  }
  panel.addEventListener("toggle", event => { if (event.target === panel) paint(); });
  body.addEventListener("click", event => {
    if (!event.target.closest("[data-walking-retry]")) return;
    failed = false;
    panel.querySelector("summary").focus();
    paint();
  });
  return (townCode, category) => {
    code = townCode;
    key = category;
    panel.hidden = key === "bus";
    paint();
  };
}
