import { paths as sdPaths } from "../backends/sd-cpp.mjs";
import { runtimeStatus } from "../backends/status.mjs";
import { catalogView } from "../models/catalog.mjs";
import { withReadiness } from "../models/readiness.mjs";
import { get } from "./define.mjs";
import { activeNodeId, activeNodeMeta } from "../nodes/active.mjs";
import { nodeCacheEntry, refreshStaleNodes } from "../nodes/catalog-cache.mjs";

export const routes = [
  get(/^\/api\/catalog$/, async () => {
    await refreshStaleNodes();
    const activeId = activeNodeId();
    const activeNode = activeNodeMeta();
    const view = await withReadiness(catalogView(sdPaths()));
    const result = {
      ...view,
      presets: view.presets.filter((preset) => (preset.nodeId ?? "local") === activeId),
      activeNode,
    };
    if (activeId !== "local") {
      const info = nodeCacheEntry(activeId)?.info ?? null;
      if (info?.hardware !== undefined && info.hardware !== null) {
        result.hardware = info.hardware;
      }
      if (info?.backend !== undefined && info.backend !== null) {
        result.backend = info.backend;
      }
    }
    return result;
  }),
  get(/^\/api\/status$/, () => runtimeStatus()),
];
