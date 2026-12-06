// A dated field study of Tengah. The main map and the pilot have different source dates.
import { esc, int } from "../format.js";

function sourceLinks(ids, sources) {
  return ids.map((id) => {
    const s = sources[id];
    if (!s || !/^https:\/\//i.test(s.url)) throw new Error("Invalid Tengah study source");
    return `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a>`;
  }).join(" · ");
}

function serviceSection(section, sources) {
  const rows = section.sites.map((s) => {
    const location = [s.address, s.postal, s.subzone].filter(Boolean).map(esc).join(" · ");
    return `<li><strong>${esc(s.name)}</strong> · ${esc(s.kind)}<br>${location}
      ${s.details?.length ? `<br>${s.details.map(esc).join(" · ")}` : ""}
      ${s.sources?.length ? `<br>${sourceLinks(s.sources, sources)}` : ""}</li>`;
  }).join("");
  return `<section><h3 class="grp">${esc(section.title)}</h3><p>${esc(section.finding)}</p>
    ${rows ? `<details class="pd-more"><summary>${esc(section.listLabel)} (${int(section.sites.length)})</summary>
      <ul class="pd-list">${rows}</ul></details>` : ""}
    <p><b>Remaining gap.</b> ${esc(section.gap)}</p><p>${sourceLinks(section.sources, sources)}</p></section>`;
}

function busSection(bus, sources) {
  const periods = bus.periods.map((p) => {
    const body = p.peers.map((r) => `<tr><th scope="row">${esc(r.town)}</th>
      <td class="num">${int(r.outbound)}</td><td class="num">${int(r.inbound)}</td></tr>`).join("");
    return `<details class="pd-more"><summary>${esc(p.label)} · ${int(p.days)} days · ${int(p.outbound + p.inbound + p.internal)} legs</summary>
      <p>${int(p.outbound)} outbound, ${int(p.inbound)} inbound and ${int(p.internal)} within Tengah.
      An internal leg counts once in the total.</p>
      <table><caption>Bus legs between towns, summed over these ${int(p.days)} days</caption>
      <thead><tr><th scope="col">Other town</th><th scope="col">From Tengah</th><th scope="col">To Tengah</th></tr></thead>
      <tbody>${body}</tbody></table></details>`;
  }).join("");
  return `<section><h3 class="grp">Bus flows · ${esc(bus.monthLabel)}</h3><p>${esc(bus.finding)}</p>
    ${periods}<p>${esc(bus.reconciliation)}</p><p><b>Remaining gap.</b> ${esc(bus.gap)}</p>
    <p>${sourceLinks(bus.sources, sources)}</p></section>`;
}

export function renderTengahPilot(study) {
  if (study.version !== 1 || study.town !== "TH" || study.sections?.length !== 4) throw new Error("Invalid Tengah study");
  const services = study.sections.map((s) => serviceSection(s, study.sources)).join("");
  const routes = study.walks;
  const trips = routes.samples.map((r) => `<li><strong>${esc(r.from)} → ${esc(r.to)}</strong><br>
    ${int(r.straight_m)} m straight-line · ${int(r.walk_m)} m by walking route</li>`).join("");
  return `<p>${esc(study.scope)}</p>${services}${busSection(study.bus, study.sources)}
    <section><h3 class="grp">Sample walking routes</h3><ul class="pd-list">${trips}</ul>
    <p>${esc(routes.gap)}</p><p>${sourceLinks(routes.sources, study.sources)}</p></section>
    <p><a href="${new URL("./tengah-pilot.json", import.meta.url).href}" download="tengah-pilot.json">Download the study data and source links</a></p>`;
}
