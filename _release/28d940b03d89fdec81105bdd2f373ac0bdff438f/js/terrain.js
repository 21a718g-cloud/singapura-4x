// Terrain tables for Singapore. world.json ships its own `tables` (water / relief / cover / landuse); these are the
// fallbacks used when a field or an entry is missing (merged by id, so a missing colour or name never breaks
// rendering), and the v1 `terrain` codes, which are translated into the v2 arrays.
// Ids are fixed by docs/DESIGN.md ("Fixed ids").
import { parseHex } from "./color.js";

// v1 terrain codes (pipeline/build/world.py before v2). Only used to derive water/relief from old files.
export const V1_TERRAIN = [
  { id: 0, name: "Ocean", water: 1 }, { id: 1, name: "Coast", water: 2 }, { id: 2, name: "Lake", water: 3 },
  { id: 3, name: "Lowlands" }, { id: 4, name: "Plains" }, { id: 5, name: "High plains" }, { id: 6, name: "Plateau" },
  { id: 7, name: "Hills", relief: 1 }, { id: 8, name: "Mountains", relief: 2 }, { id: 9, name: "Alpine", relief: 3 },
];

export const DEFAULT_TABLES = {
  water: [
    { id: 0, name: "Land" },
    { id: 1, name: "Sea", color: "#1d6e84", rule: "Open sea: the straits and their shipping channels, away from the shore." },
    { id: 2, name: "Coast", color: "#26869b", rule: "Shallow water next to the shore." },
    { id: 3, name: "Reservoir", color: "#2e6a6a", rule: "Hex centre inside a reservoir or lake." },
  ],
  relief: [
    { id: 0, name: "Flat", rule: "Level or gently rolling ground: most of the island." },
    { id: 1, name: "Hills", rule: "Rolling hills a few tens of metres high." },
    { id: 2, name: "High hills", rule: "The highest ground: the Bukit Timah massif and its peers (Bukit Timah Hill is 163.6 m)." },
    { id: 3, name: "Peaks", rule: "Unused in Singapore." },
  ],
  cover: [
    { id: 0, key: "none", name: "Unknown" },
    { id: 1, key: "forest_deciduous", name: "Deciduous forest", color: "#4f7a35" },
    { id: 2, key: "forest_evergreen", name: "Tropical forest", color: "#2d6433" },
    { id: 3, key: "forest_mixed", name: "Mixed forest", color: "#436d36" },
    { id: 4, key: "scrub", name: "Scrub & secondary growth", color: "#7f9c4b" },
    { id: 5, key: "grassland", name: "Grassland", color: "#98b85b" },
    { id: 6, key: "pasture", name: "Pasture", color: "#a8b862" },
    { id: 7, key: "cropland", name: "Farmland", color: "#aebb63" },
    { id: 8, key: "wetland", name: "Wetland", color: "#4d8a6b" },
    { id: 9, key: "urban", name: "Built-up", color: "#b8b2a5" },
    { id: 10, key: "barren", name: "Bare ground & sand", color: "#d8c9a0" },
    { id: 11, key: "ice", name: "Ice & snow", color: "#e8eef2" },
    { id: 12, key: "mangrove", name: "Mangrove", color: "#476c3c" },
  ],
  // The dominant MP2019 land-use group of a cell. Colours are what the ground looks like from above at the far
  // zoom (pale concrete for HDB estates, terracotta for landed homes, cool grey for offices, greens for parks).
  landuse: [
    { id: 0, key: "none", name: "No land use" },
    { id: 1, key: "hdb", name: "HDB estate", color: "#c9c3b2" },
    { id: 2, key: "condo", name: "Condominiums & private flats", color: "#bcc2ad" },
    { id: 3, key: "landed", name: "Landed homes", color: "#c4a084" },
    { id: 4, key: "shophouse", name: "Shophouses & low-rise mixed use", color: "#d0a27c" },
    { id: 5, key: "commercial", name: "Offices & malls", color: "#a9b0b9" },
    { id: 6, key: "hotel", name: "Hotels", color: "#b9aaa8" },
    { id: 7, key: "white", name: "Mixed-use sites", color: "#b2b4b9" },
    { id: 8, key: "business_park", name: "Business park", color: "#a9b8a5" },
    { id: 9, key: "light_industry", name: "Light industry", color: "#bab19d" },
    { id: 10, key: "heavy_industry", name: "Heavy industry", color: "#a29c90" },
    { id: 11, key: "port", name: "Seaport", color: "#aca596" },
    { id: 12, key: "airport", name: "Airport", color: "#adb68f" },
    { id: 13, key: "utility", name: "Utilities", color: "#a3a89c" },
    { id: 14, key: "education", name: "Schools & campuses", color: "#bcb88e" },
    { id: 15, key: "health", name: "Hospitals & health", color: "#cbc8bf" },
    { id: 16, key: "civic", name: "Civic & community", color: "#c7baa2" },
    { id: 17, key: "worship", name: "Places of worship", color: "#cbab8a" },
    { id: 18, key: "sports", name: "Sports & recreation", color: "#91b56b" },
    { id: 19, key: "park", name: "Parks & open space", color: "#82b05b" },
    { id: 20, key: "nature", name: "Nature reserve", color: "#2b6131" },
    { id: 21, key: "cemetery", name: "Cemetery", color: "#9dad78" },
    { id: 22, key: "agriculture", name: "Farmland", color: "#a8b766" },
    { id: 23, key: "reserve", name: "Reserve site", color: "#a7b27f" },
    { id: 24, key: "special_use", name: "Special use", color: "#93a17a" },
    { id: 25, key: "transport", name: "Transport facilities", color: "#a9a49c" },
    { id: 26, key: "road", name: "Road", color: "#9ea490" },
    { id: 27, key: "beach", name: "Beach", color: "#e3d3a2" },
    { id: 28, key: "waterbody", name: "Waterbody", color: "#4e93a3" },
  ],
};

// Cover ids (fixed by the data contract). 1, 3, 6 and 11 stay in the table but are unused in Singapore.
export const COVER = {
  NONE: 0, DECIDUOUS: 1, EVERGREEN: 2, MIXED: 3, SCRUB: 4, GRASS: 5, PASTURE: 6, CROP: 7, WETLAND: 8, URBAN: 9,
  BARREN: 10, ICE: 11, MANGROVE: 12,
  FOREST: 2, // tropical forest (ESA WorldCover tree cover)
};

// Land-use ids (fixed by docs/DESIGN.md).
export const LANDUSE = Object.freeze({
  NONE: 0, HDB: 1, CONDO: 2, LANDED: 3, SHOPHOUSE: 4, COMMERCIAL: 5, HOTEL: 6, WHITE: 7, BUSINESS_PARK: 8,
  LIGHT_INDUSTRY: 9, HEAVY_INDUSTRY: 10, PORT: 11, AIRPORT: 12, UTILITY: 13, EDUCATION: 14, HEALTH: 15, CIVIC: 16,
  WORSHIP: 17, SPORTS: 18, PARK: 19, NATURE: 20, CEMETERY: 21, AGRICULTURE: 22, RESERVE: 23, SPECIAL_USE: 24,
  TRANSPORT: 25, ROAD: 26, BEACH: 27, WATERBODY: 28,
});

/** Land uses that are buildings (drawn by render/art/urban.js); the rest is open ground drawn by render/art/terrain.js. */
export const BUILT_LANDUSE = new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 25]);

/** Open land uses where forest cover wins: the cell is drawn (and coloured) as forest. */
export const FOREST_LANDUSE = new Set([0, 19, 20, 21, 23, 24]);

/** Open land uses whose tile takes its cover's colour where the cover is built-up (9) or bare (10): reserve and special-use
 *  land is often a cleared site or an old yard, which render/art/terrain.js draws as hard standing or sand from mid zoom;
 *  world.js landRGB can use this (like FOREST_LANDUSE) so the far view, which has no art, agrees. */
export const COVER_LANDUSE = new Set([23, 24]);

/** Is a cover id tree cover (tropical forest or one of the unused forest ids)? */
export const isForestCover = (cv) => cv === 1 || cv === 2 || cv === 3;

const TABLE_KEYS = ["water", "relief", "cover", "landuse"];

// Merge the file's tables over the defaults (by id), so a missing colour or name never breaks rendering.
export function resolveTables(tables) {
  const out = {};
  for (const key of TABLE_KEYS) {
    const byId = new Map(DEFAULT_TABLES[key].map((t) => [t.id, { ...t }]));
    for (const t of Array.isArray(tables?.[key]) ? tables[key] : []) {
      if (t && Number.isInteger(t.id)) byId.set(t.id, { ...(byId.get(t.id) || {}), ...t });
    }
    out[key] = [...byId.values()].sort((a, b) => a.id - b.id);
  }
  return out;
}

// Elevation colour ramp for land without land-cover data (Johor and Batam when the file has no cover there).
const ELEV_STOPS = [
  [-10, "#5f8f3f"], [40, "#5b8a3c"], [120, "#668b40"], [300, "#78894c"], [800, "#8a8862"], [1500, "#958b78"],
].map(([e, c]) => [e, parseHex(c)]);

export function elevColor(elev) {
  if (!Number.isFinite(elev) || elev <= ELEV_STOPS[0][0]) return ELEV_STOPS[0][1];
  for (let k = 1; k < ELEV_STOPS.length; k++) {
    const [e1, c1] = ELEV_STOPS[k];
    if (elev <= e1) {
      const [e0, c0] = ELEV_STOPS[k - 1];
      const t = (elev - e0) / (e1 - e0);
      return [c0[0] + (c1[0] - c0[0]) * t, c0[1] + (c1[1] - c0[1]) * t, c0[2] + (c1[2] - c0[2]) * t];
    }
  }
  return ELEV_STOPS[ELEV_STOPS.length - 1][1];
}

// The deep water of the straits' channels (and the map background around the frame).
export const OCEAN_DEEP = parseHex("#0f4152");
export const OCEAN_DEEP_CSS = "#0f4152";
