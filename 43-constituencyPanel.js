// The constituency panel: one electoral division (a record of government.json). Who sits for it, with where the names
// come from and for which election, and the towns it covers. It carries no figure (no count of hexes, no area, no count
// of towns) and no colour of a party: its stripe is the interface's own.
import { esc } from "../format.js";
import { seatsText, membersText, electionText, isStale, staleText } from "../app/government.js";
import { showPanel, opensPanel } from "./infoPanel.js";

export const KIND_TEXT = { group: "Group representation constituency", single: "Single-member constituency" };

/**
 * Opens the panel for a constituency.
 * ctx: {w (w.government is the prepared file), cities (the towns, cities.json rows), onClose, onPedia(page), onCity(city)}
 */
export function openConstituencyPanel(record, ctx) {
  const doc = ctx.w.government.doc;
  const byId = new Map((ctx.cities || []).map((c) => [c.id, c]));
  const towns = record.towns.map((id) => byId.get(id)).filter(Boolean);
  const chips = towns.map((t) => `<button class="chip" data-city="${esc(t.id)}" title="Open ${esc(t.name)}">${esc(t.name)}</button>`);

  // One row per member: the name, then the party word in the muted style; a vacancy is the last row, muted.
  const rows = record.members.map((m) => `<div class="stat-row"><span class="sl">${esc(m.name)}</span><span class="muted">${esc(m.party)}</span></div>`);
  if (record.vacant) rows.push(`<div class="stat-row"><div class="muted">${esc(membersText({ members: [], vacant: record.vacant }))}</div></div>`);
  // Where the names are from and what the party word is; once the list is old, that it may be out of date and where the
  // official list is.
  const stale = isStale(doc, new Date());
  const note = `From the Elections Department's results. ${doc.notes.party}${stale ? ` ${staleText(doc)}` : ""}`;
  const link = stale
    ? `<div class="chips"><a class="chip" href="${esc(doc.official.members)}" target="_blank" rel="noopener noreferrer">Parliament's list of current members</a></div>`
    : "";

  showPanel({
    kind: "constituency",
    kindLabel: "Constituency",
    stripe: "var(--ink-dim)", // neutral: not the lens's colour for this constituency, which could be read as a party's
    title: record.name,
    sub: `${esc(KIND_TEXT[record.kind])} · ${esc(seatsText(record))}`,
    sections: [
      { title: `Members · ${esc(electionText(doc))}`, html: `${rows.join("")}<p class="cp-note">${esc(note)}</p>${link}` },
      towns.length && { title: "Towns", html: `<div class="chips">${chips.join("")}</div><p class="cp-note">${esc(doc.notes.hex)}</p>` },
    ],
    foot: doc.vintage ? `Sources: ${esc(doc.vintage)}.` : "", // usable() does not ask for a vintage
    onClose: ctx.onClose,
    onPedia: () => ctx.onPedia?.("Sources"),
    wire(panel) {
      panel.querySelectorAll("[data-city]").forEach((b) => opensPanel(b, () => ctx.onCity(byId.get(b.dataset.city))));
    },
  });
}
