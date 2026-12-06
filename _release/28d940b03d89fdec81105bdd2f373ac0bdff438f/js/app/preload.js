// Start the six startup map files in RTT 2 before the rest of the static ES module graph finishes linking.
// Each promise is consumed at most once by loadJSON() in data.js; a no-op .catch() prevents an early
// unhandledrejection event when a file fails before main() reaches Promise.all, while preserving the rejection.
const preloaded = new Map();

function startPreload(name) {
  const p = fetch(new URL(`../../data/${name}.json`, import.meta.url)).then((r) => {
    if (!r.ok) throw new Error(`data/${name}.json: HTTP ${r.status}`);
    return r.json();
  });
  p.catch(() => {});
  preloaded.set(name, p);
}

if (typeof document !== "undefined" && document.getElementById("map") && typeof fetch === "function") {
  for (const name of ["world", "cities", "nation", "lenses", "resources", "states"]) {
    startPreload(name);
  }
}

export function takePreloaded(name) {
  const p = preloaded.get(name);
  if (p !== undefined) preloaded.delete(name);
  return p;
}
