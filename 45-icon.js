// DOM icons: the SVG set from icons.js, with the emoji as a fallback when an id is missing.
import { svgIcon, hasIcon } from "../icons.js";
import { esc } from "../format.js";

const looksLikeId = (s) => /^[a-z]+(-|$)/.test(s);

// icon("l-income", "💵") → inline <svg> (currentColor) or an emoji <span>.
// icon("brand") is the emblem: the red hex in its own colours, as in the favicon and the top bar.
export function icon(id, fallback = "•", { size = 16, title = "" } = {}) {
  if (id && hasIcon(id)) return svgIcon(id, { size, title });
  const a11y = title ? `role="img" aria-label="${esc(title)}"` : `aria-hidden="true"`;
  return `<span class="emoji" ${a11y} style="font-size:${Math.round(size * 0.9)}px">${esc(fallback || "•")}</span>`;
}

// For data objects (yields, lenses, resource types, district plaques and badges, citizen groups): the data files carry
// an SVG id in `icon` and, where they have one, the emoji in `emoji`; usaciv's v1 files put the emoji in `icon`.
// A bare string works too: an icon id, or an emoji.
export function glyph(o, size = 16, title = "") {
  if (!o) return icon(null, "•", { size, title });
  if (typeof o === "string") return icon(o, looksLikeId(o) ? "•" : o, { size, title });
  const id = o.icon && hasIcon(o.icon) ? o.icon : null;
  const emoji = o.emoji ?? (o.icon && !looksLikeId(o.icon) ? o.icon : "•");
  return icon(id, emoji, { size, title });
}
