// The words for a constituency and the lookups behind them: which constituency holds a hex, which hexes and towns a
// constituency has, who sits for it and how fresh that list is. Pure: no DOM, no fetch and no clock (`today` is passed
// in). Months come from a fixed English list, as in web/js/ext/advisors/core/fmt.js, because the browser's own date
// formatting answers by the machine it runs on. `namesOnly` is the one place that says what a lens of constituencies
// may show: their names, and no figure by constituency.
// It also words the Cabinet and the ministries' budgets, the file's `cabinet` and `ministries`, for the Government
// advisor. `usable` does not ask for them, so that the screens of the constituencies open a file with or without them:
// `officesUsable` is the gate for these.

import { NO_DATA } from "../format.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const NUMBER_WORDS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const STALE_AFTER_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const SINGAPORE_MS = 8 * 60 * 60 * 1000; // UTC+8 all year: Singapore keeps no daylight saving

const dateParts = (date) => date.split("-").map(Number); // "2026-12-01" -> [2026, 12, 1]
// "3 December 2026" from "2026-12-03": no leading zero and no weekday.
const dayText = (date) => {
  const [year, month, day] = dateParts(date);
  return `${day} ${MONTHS[month - 1]} ${year}`;
};

const NOTES = ["hex", "listed", "not_listed", "party"]; // the sentences of the file's `notes`
const isText = (v) => typeof v === "string" && v.trim() !== "";
const matches = (pattern, v) => typeof v === "string" && pattern.test(v);
// A day on the calendar: "2026-02-30" is none (a browser may read it as 2 March, or as no date at all).
const isDay = (v) => matches(/^\d{4}-\d{2}-\d{2}$/, v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().startsWith(v);

/**
 * True when `doc` (web/data/government.json) has everything this module and the panels read from it: version 1, an
 * election month, the day the members were checked, an https address for the official list of members, its four notes
 * as text, and for every constituency an id, a name, a kind, a number of seats, its members (a name and a party as
 * text each), a number of vacant seats and a list of towns. A file that does not is ignored whole (main.js), whatever
 * is wrong with it: nothing else decides whether it is used.
 */
export function usable(doc) {
  const constituency = (c) => isText(c?.id) && isText(c.name) && (c.kind === "single" || c.kind === "group")
    && Number.isInteger(c.seats) && c.seats >= 1
    && Array.isArray(c.members) && c.members.every((m) => isText(m?.name) && isText(m.party))
    && Number.isInteger(c.vacant) && c.vacant >= 0
    && Array.isArray(c.towns);
  return doc?.version === 1
    && matches(/^\d{4}-(0[1-9]|1[0-2])$/, doc.election?.month)
    && isDay(doc.checked)
    && matches(/^https:\/\/\S+$/, doc.official?.members)
    && NOTES.every((key) => isText(doc.notes?.[key]))
    && Array.isArray(doc.constituencies) && doc.constituencies.every(constituency);
}

/**
 * doc: web/data/government.json. lens: the expanded `constituency` lens, where `values[cell]` indexes `categories` and
 * a hex in no constituency has no index. A category the document does not have (a browser may hold an older copy of
 * either file) belongs to no constituency.
 * Gives {doc (the document given, for electionText, isStale and staleText), of(cell) -> record | null, byId (a Map),
 * cellsOf(id) -> cells in rising order (a frozen list, which callers share), ofTown(townId) -> records in the
 * document's order}; an id or a town that nothing has gives an empty list.
 */
export function prepareGovernment(doc, lens) {
  const byId = new Map(doc.constituencies.map((c) => [c.id, c]));
  const of = (cell) => byId.get(lens.categories[lens.values[cell]]?.id) ?? null;
  const cells = new Map([...byId.keys()].map((id) => [id, []]));
  for (let cell = 0; cell < lens.values.length; cell++) {
    const record = of(cell);
    if (record) cells.get(record.id).push(cell);
  }
  for (const list of cells.values()) Object.freeze(list);
  return {
    doc,
    of,
    byId,
    cellsOf: (id) => cells.get(id) ?? Object.freeze([]),
    ofTown: (townId) => doc.constituencies.filter((c) => c.towns.includes(townId)),
  };
}

/**
 * True for a lens of the `government` group. Its legend and its share card name the categories and count nothing: a
 * count of hexes by constituency would be a figure by constituency, and this map gives none.
 */
export const namesOnly = (lens) => lens?.group === "government";

const seats = (n) => `${NUMBER_WORDS[n - 1] ?? n} ${n === 1 ? "seat" : "seats"}`;

/** "one seat", "four seats": words for one to ten, digits above. */
export const seatsText = (record) => seats(record.seats);

const andList = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0]);

// A team of one party names it once, after the names; a mixed team gives each name its own party.
function teamText(members) {
  const party = members[0].party;
  const shared = members.every((m) => m.party === party);
  const items = members.map((m) => (shared ? m.name : `${m.name} (${m.party})`));
  // A comma inside a name would blur "A, B and C", so such a team is told apart by semicolons.
  const text = members.some((m) => m.name.includes(",")) ? items.join("; ") : andList(items);
  return shared ? `${text} (${party})` : text;
}

/**
 * "Tan Ah Kow (AAA)"; "One A, Two B and Three C (BBB)". A vacancy follows ("...; one seat vacant") and stands alone
 * when no member is left. Names are given as written: escaping is the caller's job.
 */
export function membersText({ members, vacant }) {
  const said = [];
  if (members.length) said.push(teamText(members));
  if (vacant) said.push(`${seats(vacant)} vacant`);
  return said.join("; ");
}

/** "general election of May 2025". The month is the poll's: a team returned unopposed was returned earlier, on Nomination Day. */
export function electionText(doc) {
  const [year, month] = dateParts(doc.election.month);
  return `general election of ${MONTHS[month - 1]} ${year}`;
}

// Calendar days since 1970-01-01 on Singapore's clock.
const singaporeDay = (ms) => Math.floor((ms + SINGAPORE_MS) / DAY_MS);

// Days from `day` ("2026-12-01") to `today` (a Date), counted on Singapore's calendar. A bare date parses as midnight
// UTC, which is a whole number of days. The members' list and the Cabinet each count their ninety days from here.
const daysSince = (day, today) => singaporeDay(today.getTime()) - Date.parse(day) / DAY_MS;

/** True once `today` (a Date) falls more than 90 calendar days, counted in Singapore, after the day the list was checked. */
export function isStale(doc, today) {
  return daysSince(doc.checked, today) > STALE_AFTER_DAYS;
}

/** "Members were last checked on 1 December 2026 and may be out of date." It says what was checked: the members, not the boundaries. */
export function staleText(doc) {
  return `Members were last checked on ${dayText(doc.checked)} and may be out of date.`;
}

// The Cabinet and the ministries' budgets: the file's `cabinet` and `ministries`, as the Government advisor says them.

const CABINET_KEYS = ["read", "updated", "official", "members"];
const PERSON_KEYS = ["name", "title"]; // a person of the Cabinet, and a minister of a ministry
const MINISTRIES_KEYS = ["year", "status", "total", "rows"];
const ROW_KEYS = ["name", "budgeted_as", "ministers", "operating", "development", "total", "share"];
const STATUSES = ["actual", "revised", "estimated"]; // how the Ministry of Finance's file says a year's figures stand
const OFFICE_NOTES = ["cabinet", "ministers", "budget"]; // the sentences that the offices add to the file's `notes`

// An object with exactly these keys and no others, as the builder's check holds every object of the file: a key that
// these screens do not know would ride along unseen, so a file that has one is ignored.
const hasKeys = (v, keys) => v !== null && typeof v === "object" && Object.keys(v).length === keys.length
  && keys.every((key) => Object.hasOwn(v, key));
const isPerson = (p) => hasKeys(p, PERSON_KEYS) && isText(p.name) && isText(p.title);
const arePeople = (list) => Array.isArray(list) && list.every(isPerson);
const isAmount = (v) => v === null || Number.isFinite(v); // a type the file does not give is null, never 0
const isRow = (r) => hasKeys(r, ROW_KEYS) && isText(r.name) && (r.budgeted_as === null || isText(r.budgeted_as))
  && arePeople(r.ministers) && isAmount(r.operating) && isAmount(r.development)
  && Number.isFinite(r.total) && Number.isFinite(r.share);
const isCabinet = (c) => hasKeys(c, CABINET_KEYS) && isDay(c.read) && isDay(c.updated)
  && matches(/^https:\/\/\S+$/, c.official) && arePeople(c.members);
const isMinistries = (m) => hasKeys(m, MINISTRIES_KEYS) && Number.isInteger(m.year) && STATUSES.includes(m.status)
  && Number.isFinite(m.total) && Array.isArray(m.rows) && m.rows.every(isRow);

/**
 * True when `doc` (web/data/government.json) has the Cabinet and the ministries as the builder writes them: the
 * `cabinet` (two days, the https address of the page and its people, each a name and a title as text) and the
 * `ministries` (the year, how its figures stand, the total, and every row: a name, the name it was budgeted under or
 * null, its ministers, two amounts that are numbers or null, a total and a share that are numbers), each object with
 * exactly its keys and no others, and the file's three notes on them as text. `usable` asks for none of this, and this
 * asks nothing of the constituencies: the two gates are independent.
 */
export function officesUsable(doc) {
  return isCabinet(doc?.cabinet) && isMinistries(doc?.ministries)
    && OFFICE_NOTES.every((key) => isText(doc.notes?.[key]));
}

/** The Cabinet's people in the file's order: {name, title}, the title whole as the Prime Minister's Office gives it. */
export const cabinetRows = (doc) => doc.cabinet.members.map(({ name, title }) => ({ name, title }));

/** "Read from the Prime Minister's Office's list on 3 December 2026; the Office last updated it on 27 July 2026." */
export function readText(doc) {
  const { read, updated } = doc.cabinet;
  return `Read from the Prime Minister's Office's list on ${dayText(read)}; `
    + `the Office last updated it on ${dayText(updated)}.`;
}

/**
 * True once `today` (a Date) falls more than 90 calendar days, counted in Singapore, after the day the Cabinet was
 * read (not the day the Office says it updated the list).
 */
export function cabinetIsStale(doc, today) {
  return daysSince(doc.cabinet.read, today) > STALE_AFTER_DAYS;
}

/** "The Cabinet was last read on 3 December 2026 and may be out of date." */
export function cabinetStaleText(doc) {
  return `The Cabinet was last read on ${dayText(doc.cabinet.read)} and may be out of date.`;
}

/**
 * A row for each ministry of the budget, the largest total first: {key (the name, which the file gives once), name,
 * budgetedAs (the name the budget was voted under when the ministry has been renamed since, else null), ministers
 * ([{name, title}] as the file gives them, none for the Organs of State), operating and development (S$ million; null
 * where the file does not give that type, which is not 0), total (S$ million), share (a fraction of the year's total)}.
 * The file lists the rows in this order, but its check does not hold the order, so it is held here: equal totals keep
 * the file's order, which is by name. The document's own list is left as it is.
 */
export function ministryRows(doc) {
  const total = doc.ministries.total;
  return doc.ministries.rows
    .map((r) => ({
      key: r.name, name: r.name, budgetedAs: r.budgeted_as, ministers: r.ministers,
      operating: r.operating, development: r.development, total: r.total,
      share: Number.isFinite(r.total) && Number.isFinite(total) && total > 0 ? r.total / total : r.share,
    }))
    .sort((a, b) => b.total - a.total);
}

// A whole number of tenths as text: 249 is "24.9". Nothing is left to round, so the float prints as it was meant.
const tenthsText = (tenths) => (tenths / 10).toFixed(1);

/**
 * An amount in S$ million as the advisor says it: whole millions below a thousand ("S$855 million"), then billions to
 * one decimal ("S$24.9 billion"). It is rounded to whole millions first, so 999.6 reads "S$1.0 billion". An amount that
 * is not given (null) is "–" and never "S$0": an amount of 0 is "S$0 million" and a figure.
 */
export function budgetText(millions) {
  if (!Number.isFinite(millions)) return NO_DATA;
  const whole = Math.round(millions);
  if (whole < 1000) return `S$${whole} million`;
  // Round in whole tenths of a billion: S$24,950 million is 24.95, stored a hair under, which toFixed would print 24.9.
  const billions = tenthsText(Math.round(whole / 100));
  return `S$${billions} billion`;
}

/** A share of the year's total (a fraction) as a percentage to one decimal: 0.1816 is "18.2%". Rounded once. No share is "–". */
export function shareText(share) {
  if (!Number.isFinite(share)) return NO_DATA;
  return `${tenthsText(Math.round(Number((share * 1000).toPrecision(12))))}%`;
}

/** "FY2026, estimated": the financial year of the budget and how the Ministry of Finance's file says it stands. */
export const budgetYearText = (doc) => `FY${doc.ministries.year}, ${doc.ministries.status}`;

const UNNAMED_PARTY = "no official page gives its full name";

/**
 * The key to the party words: {id, name, text} for each party that has a member, in the file's order. `name` is the
 * party's full name where an official page spells it out, else null, and `text` is that name or the words that say no
 * page does. A file that gives no parties gives an empty key (`usable` does not ask for them). A party is a label on a
 * member and nothing here counts anything.
 */
export function partyKey(doc) {
  return (doc.parties ?? []).map(({ id, name }) => {
    const full = isText(name) ? name : null;
    return { id, name: full, text: full ?? UNNAMED_PARTY };
  });
}
