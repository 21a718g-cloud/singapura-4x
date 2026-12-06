// Shareable URL state:  #lens=income&city=AM&state=CR&at=x,y,zoom
//   city = a town id (the URA planning-area code, "AM" = Ang Mo Kio); state = a region (code "CR", short name
//   "Central" or full name "Central Region"; the app writes the code);
//   at = the centre in map units (one unit = 10 m, world.json unit_m; rounded to the unit) and the zoom as
//   log2(scale / home-fit scale), so a link frames the same area on any screen.
// app/api.js createHashState reads and writes it with these two functions.

export function parseHash(hash) {
  const p = new URLSearchParams(String(hash || "").replace(/^#/, ""));
  const out = { lens: p.get("lens") || null, city: p.get("city") || null, state: p.get("state") || null, at: null };
  const rawAt = p.get("at");
  if (rawAt) {
    const parts = rawAt.split(",");
    if (parts.length === 3 && parts.every((s) => s.trim() !== "")) {
      const at = parts.map(Number);
      if (at.every(Number.isFinite)) out.at = at;
    }
  }
  return out;
}

export function formatHash(o) {
  const parts = [];
  if (o.lens) parts.push(`lens=${encodeURIComponent(o.lens)}`);
  if (o.city) parts.push(`city=${encodeURIComponent(o.city)}`);
  if (o.state) parts.push(`state=${encodeURIComponent(o.state)}`);
  if (o.at) parts.push(`at=${Math.round(o.at[0])},${Math.round(o.at[1])},${(+o.at[2]).toFixed(2).replace(/\.?0+$/, "") || "0"}`);
  return parts.length ? "#" + parts.join("&") : "";
}
