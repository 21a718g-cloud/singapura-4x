// Extension loader. Each entry is a folder under web/js/ext/ whose index.js exports install(app) (sync or async).
// `app` is the API object built in main.js (also window.__app). A missing folder is fine: it is reported with
// console.info and skipped, so an extension can be left out without breaking the app. A failing install() is logged
// as an error and does not stop the others. Modules are fetched in parallel and installed in list order.
// layers/: static map layers (roads, MRT and LRT, ports and airports, wonders, commuter routes) and their toggles.
// roundtable/: the council seated around a place on the map (mode "table"); it reads the advisors' list, so it comes after them.
const MODULES = ["./cityView/index.js", "./advisors/index.js", "./layers/index.js", "./roundtable/index.js"];

export async function installExtensions(app, list = MODULES) {
  const loaded = await Promise.all(
    list.map((spec) => import(spec).then((m) => ({ spec, m }), (err) => ({ spec, err }))),
  );
  const results = [];
  for (const { spec, m, err } of loaded) {
    if (err) {
      console.info(`extension ${spec} not loaded (${err.message || err})`);
      continue;
    }
    if (typeof m.install !== "function") {
      console.info(`extension ${spec} has no install(app); skipped`);
      continue;
    }
    try {
      await m.install(app);
      results.push(spec);
    } catch (e) {
      console.error(`extension ${spec} failed to install`, e);
    }
  }
  const installed = results;
  app.extensions = installed;
  app.emit?.("extensions", installed);
  return installed;
}
