// 推理引擎面板：查看各引擎装在哪、是否在运行，并执行安装、启动与停止。

import { getJson, postJson } from "./api.js";
import { el, setStatus } from "./dom.js";
import { refreshStatus } from "./status.js";
import { state } from "./store.js";
import { create, makeButton } from "./ui.js";

function stateBadge(engine) {
  if (engine.running) {
    return { text: "运行中", kind: "running" };
  }
  if (engine.installed) {
    return { text: "已安装", kind: "installed" };
  }
  return { text: "未安装", kind: "missing" };
}

function buildEngineItem(engine) {
  const item = create("article", "engine-item");

  const head = create("div", "engine-head");
  const view = stateBadge(engine);
  head.append(
    create("strong", "", engine.label),
    create("span", `engine-state ${view.kind}`, view.text),
    create("span", "engine-port", `端口 ${engine.port}`),
  );
  item.append(head, create("p", "hint", engine.note));

  if (engine.acceleration !== undefined) {
    const profile = engine.acceleration;
    const attention = {
      pytorch: "PyTorch SDPA + AOTriton Flash",
      ck: "Comfy Kitchen INT8",
      auto: "自动选择",
    }[profile.attention] ?? profile.attention;
    const extras = [
      attention,
      profile.fast ? "FP16 累加" : "",
      profile.triton ? "Triton 后端" : "",
      profile.easyCache?.enabled
        ? `${profile.easyCache.kind === "lazy" ? "LazyCache" : "EasyCache"} ${profile.easyCache.threshold}`
        : "",
      profile.asyncOffload !== null ? `异步显存 ${profile.asyncOffload} 流` : "异步显存默认",
    ].filter((value) => value !== "");
    const line = create("p", "engine-acceleration", `加速：${extras.join(" · ")}`);
    line.title = `缓存：${profile.cache}\n日志：${profile.log}`;
    item.append(line);
  }

  const where = create(
    "p",
    "engine-path",
    engine.installed ? `${engine.source}：${engine.directory}` : `未找到 ${engine.marker}`,
  );
  item.append(where);

  const actions = create("div", "engine-actions");
  if (engine.running) {
    const stop = makeButton("停止", "ghost small", () => {
      stop.disabled = true;
      postJson(`/api/engines/${engine.id}/stop`, {})
        .then(async () => {
          await Promise.all([refreshEngines(), refreshStatus()]);
        })
        .catch((error) => setStatus("引擎操作失败", error.message));
    });
    actions.append(stop);
  } else {
    const start = makeButton("用当前模型启动", "ghost small", () => {
      start.disabled = true;
      postJson(`/api/engines/${engine.id}/start`, { preset: state.presetId })
        .then(async () => {
          setStatus(`${engine.label} 已启动`, "");
          await Promise.all([refreshEngines(), refreshStatus()]);
        })
        .catch((error) => {
          setStatus("引擎启动失败", error.message);
          refreshEngines();
        });
    });
    start.disabled = !engine.installed;
    actions.append(start);
  }
  if (engine.installable) {
    const install = makeButton(engine.installed ? "重新安装" : "安装", "ghost small", () => {
      install.disabled = true;
      setStatus(`${engine.label} 正在安装`, "下载与校验在后台进行");
      postJson(`/api/engines/${engine.id}/install`, {})
        .then(() => {
          void watchInstall(engine.id);
          return refreshEngines();
        })
        .catch((error) => {
          setStatus("引擎安装失败", error.message);
          refreshEngines();
        });
    });
    install.title = engine.installLabel ?? "";
    actions.append(install);
  }
  item.append(actions);
  return item;
}

// 轮询引擎视图，inspect 返回 true 时结束并刷新面板。
async function pollEngineView(intervalMs, attempts, inspect) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, intervalMs);
    });
    const payload = await getJson("/api/engines").catch(() => null);
    if (payload === null) {
      continue;
    }
    if (inspect(payload)) {
      await refreshEngines();
      return;
    }
  }
}

// 安装期间轮询进度，装好了刷新列表。
async function watchInstall(engineId) {
  await pollEngineView(1000, 600, (payload) => {
    const install = payload.installs?.[engineId];
    if (install === undefined) {
      return false;
    }
    if (install.running) {
      const percent = install.total > 0 ? Math.round((install.received / install.total) * 100) : 0;
      setStatus("引擎安装中", `${install.phase}${install.total > 0 ? ` · ${percent}%` : ""}`);
      return false;
    }
    if (install.error !== null && install.error !== undefined) {
      setStatus("引擎安装失败", install.error);
    } else if (install.done) {
      setStatus("引擎安装完成", "");
    }
    return true;
  });
}

// 权重准备期间轮询进度，准备完刷新列表。
async function watchPrepare(directory, label) {
  await pollEngineView(2000, 3600, (payload) => {
    const job = payload.prepares?.[directory];
    if (job === undefined) {
      return false;
    }
    if (job.running) {
      const percent = job.total > 0 ? Math.round((job.received / job.total) * 100) : 0;
      const file = job.file === null ? "" : ` · ${job.file}`;
      setStatus("权重准备中", `${job.phase}${file}${job.total > 0 ? ` · ${percent}%` : ""}`);
      return false;
    }
    if (job.error !== null && job.error !== undefined) {
      setStatus("权重准备失败", job.error);
    } else if (job.done) {
      setStatus("权重准备完成", label);
    }
    return true;
  });
}

// 权重清单：哪些权重目录已经准备好，哪些还没准备。
function buildWeightsBlock(models, prepares) {
  const block = create("div", "engine-weights");
  block.append(create("p", "hint", "模型权重"));

  for (const entry of models) {
    const row = create("div", "engine-weight");

    const name = create("span", "engine-weight-name", entry.models.join("、"));
    name.title = entry.directory;
    row.append(name);

    const badge = create(
      "span",
      `engine-state ${entry.ready ? "installed" : "pending"}`,
      entry.ready ? "已就绪" : "未准备",
    );
    row.append(badge);

    const job = prepares[entry.directory];
    if (job !== undefined && job.running) {
      const percent = job.total > 0 ? Math.round((job.received / job.total) * 100) : 0;
      row.append(create("span", "engine-weight-progress", `${job.phase}${job.total > 0 ? ` · ${percent}%` : ""}`));
    }

    if (!entry.ready && (job === undefined || !job.running)) {
      const prepare = makeButton("准备权重", "ghost small", () => {
        prepare.disabled = true;
        setStatus("正在准备权重", entry.models.join("、"));
        postJson("/api/engines/vigenflow/prepare", { model: entry.model })
          .then(() => watchPrepare(entry.directory, entry.models.join("、")))
          .catch((error) => {
            setStatus("权重准备失败", error.message);
            refreshEngines();
          });
      });
      row.append(prepare);
    }

    block.append(row);
  }
  return block;
}

export async function refreshEngines() {
  let payload;
  try {
    payload = await getJson("/api/engines");
  } catch (error) {
    setStatus("引擎状态读取失败", error.message);
    return;
  }
  el.engineList.innerHTML = "";
  for (const engine of payload.engines ?? []) {
    const item = buildEngineItem(engine);
    el.engineList.append(item);
    const install = payload.installs?.[engine.id];
    if (install !== undefined && install.running) {
      const percent = install.total > 0 ? Math.round((install.received / install.total) * 100) : 0;
      item.append(create("p", "engine-progress", `${install.phase}${install.total > 0 ? ` · ${percent}%` : ""}`));
    }
    if (engine.id === "vigenflow") {
      item.append(buildWeightsBlock(payload.weights ?? [], payload.prepares ?? {}));
    }
  }
}

export async function openEnginePanel() {
  el.engineOverlay.hidden = false;
  await refreshEngines();
}

export function closeEnginePanel() {
  el.engineOverlay.hidden = true;
}