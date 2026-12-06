import { takePreloaded } from "./preload.js";

function usableCounties(data) {
  const { columns, fields, rows } = data || {};
  return Array.isArray(columns) && ["geoid", "name", "state"].every((key) => columns.includes(key))
    && Array.isArray(fields) && fields.length === columns.length && fields.every((field, i) => field?.key === columns[i])
    && Array.isArray(rows) && rows.length > 0 && rows.every((row) => Array.isArray(row) && row.length === columns.length);
}

function usableCitizens(data) {
  const { cities, groups } = data || {};
  return cities && typeof cities === "object" && !Array.isArray(cities) && Object.keys(cities).length > 0
    && ["workforce", "age", "commute", "education", "language"].every((key) => {
      const entries = groups?.[key];
      return Array.isArray(entries) && entries.length > 0 && entries.every((entry) => entry?.key && entry.label);
    });
}

// The data files' texts are written in plain words for readers (pipeline.check --wording checks them) and the app
// quotes them as written.
export async function loadJSON(name, optional = false, init = undefined) {
  try {
    const pre = !init ? takePreloaded(name) : undefined;
    let data;
    if (pre !== undefined) {
      data = await pre;
    } else {
      const r = await fetch(new URL(`../../data/${name}.json`, import.meta.url), init);
      if (!r.ok) throw new Error(`data/${name}.json: HTTP ${r.status}`);
      data = await r.json();
    }
    if (name === "sources" && !Array.isArray(data)) throw new Error("Invalid source catalogue");
    if (name === "lenses" && !Array.isArray(data?.lenses)) throw new Error("Invalid lens catalogue");
    if (name === "trade" && (!data || typeof data !== "object" || Array.isArray(data) || !Array.isArray(data.routes) || (data.zones != null && !Array.isArray(data.zones)))) {
      throw new Error("Invalid trade catalogue");
    }
    if (name === "counties" && !usableCounties(data)) throw new Error("Invalid subzone data");
    if (name === "citizens" && !usableCitizens(data)) throw new Error("Invalid citizen mix");
    return data;
  } catch (err) {
    if (optional) return null;
    throw err;
  }
}

// Detect when a pinned /_release/<sha>/ module outlived the server's retained release directories.
export async function checkReleaseSkew(moduleUrl = import.meta.url) {
  const match = /\/_release\/([^/]+)\//.exec(String(moduleUrl || ""));
  if (!match || typeof fetch !== "function") return false;
  try {
    const r = await fetch(new URL("/release.json", moduleUrl), { cache: "no-store" });
    if (!r.ok) return false;
    const doc = await r.json();
    return Boolean(doc?.asset_root && !String(doc.asset_root).includes(`_release/${match[1]}/`));
  } catch {
    return false;
  }
}

// Cache raw documents separately from the prepared map objects exposed to extensions.
export function createDataLoader(initialFiles, publish, unavailable) {
  const requests = new Map();
  for (const [name, data] of Object.entries(initialFiles)) {
    if (data != null) requests.set(name, Promise.resolve(data));
  }
  return function loadData(name, opts) {
    if (!/^[a-z0-9_-]+$/.test(String(name))) return Promise.reject(new Error(`loadData: bad name "${name}"`));
    if (!requests.has(name)) {
      const init = opts?.priority ? { priority: opts.priority } : undefined;
      const request = loadJSON(name, true, init).then((data) => {
        if (data == null) {
          requests.delete(name);
          unavailable(name);
        } else {
          publish(name, data);
        }
        return data;
      }).catch((err) => {
        requests.delete(name);
        throw err;
      });
      requests.set(name, request);
    }
    return requests.get(name);
  };
}
