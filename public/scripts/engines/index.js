// 推理引擎面板：查看各引擎装在哪、是否在运行，并执行安装、启动与停止。

import { getJson, postJson } from "../core/api.js";
import { delay } from "../core/async.js";
import { el, setStatus } from "../core/dom.js";
import { showSettings } from "../settings/index.js";
import { isAdmin } from "../core/session.js";
import { refreshStatus } from "../generation/status.js";
import { state } from "../core/store.js";
import { create, makeButton } from "../core/ui.js";

const versionChecks = new Map();
let checkingVersions = false;
// /api/engines 上报当前服务端平台；缺失时路径示例保持中立。
let enginePlatform = null;

function pathPlaceholder() {
  if (enginePlatform === "win32") {
    return "C:\\Users\\<账号>\\comfy\\ComfyUI";
  }
  if (enginePlatform === "darwin") {
    return "~/comfy/ComfyUI";
  }
  if (enginePlatform === "linux") {
    return "~/comfy/ComfyUI";
  }
  return "引擎目录";
}

function stateBadge(engine) {
  if (engine.supported === false) {
    return { text: "当前平台不支持", kind: "missing" };
  }
  if (engine.compatible === false) {
    return { text: "硬件不匹配", kind: "missing" };
  }
  if (engine.running) {
    return { text: "运行中", kind: "running" };
  }
  if (engine.installed) {
    return { text: "已安装", kind: "installed" };
  }
  return { text: "未安装", kind: "missing" };
}

function buildPathConfig(engine) {
  const row = create("div", "engine-path-config");
  const input = create("input");
  input.type = "text";
  input.placeholder = `引擎目录，例如 ${pathPlaceholder()}`;
  input.setAttribute("aria-label", `${engine.label} 目录`);
  input.value = engine.source === "配置指定" ? engine.directory : "";
  const button = makeButton(engine.installed ? "更改路径" : "设置路径", "ghost small", async () => {
    const value = input.value.trim();
    if (value === "") {
      setStatus("请填写引擎目录", engine.label);
      input.focus();
      return;
    }
    button.disabled = true;
    try {
      const result = await postJson(`/api/engines/${engine.id}/configure`, { path: value });
      setStatus("引擎路径已更新", result.directory);
      document.dispatchEvent(new CustomEvent("model-files-changed"));
      document.dispatchEvent(new CustomEvent("model-catalog-changed"));
      await refreshEngines();
    } catch (error) {
      setStatus("引擎路径设置失败", error.message);
      button.disabled = false;
    }
  });
  row.append(input, button);
  return row;
}

function buildEngineItem(engine) {
  const item = create("article", "engine-item");

  const head = create("div", "engine-head");
  const view = stateBadge(engine);
  head.append(
    create("strong", "", engine.label),
    create("span", `engine-state ${view.kind}`, view.text),
    create("span", "engine-port", engine.onDemand ? "按需运行" : `端口 ${engine.port}`),
  );
  item.append(head, create("p", "hint", engine.note));
  if (!engine.installed && engine.installHint !== null && engine.installHint !== "") {
    item.append(create("p", "hint", engine.installHint));
  }

  if (engine.installed) {
    const line = create("p", "engine-version");
    line.append(create("span", "", engine.version === "" ? "版本未识别" : `版本 ${engine.version}`));
    const check = versionChecks.get(engine.id);
    if (check !== undefined) {
      if (check.error !== null && check.error !== undefined) {
        const failed = create("span", "engine-state missing", "检查失败");
        failed.title = check.error;
        line.append(failed);
      } else if (check.managed !== "") {
        line.append(create("span", "engine-version-meta", `由 ${check.managed} 管理`));
      } else if (check.latest !== "") {
        line.append(create("span", "engine-version-meta", `最新 ${check.latest}`));
        line.append(
          create(
            "span",
            `engine-state ${check.updateAvailable ? "pending" : "installed"}`,
            check.updateAvailable ? "可更新" : "已是最新",
          ),
        );
      }
    }
    item.append(line);
  }

  if (engine.acceleration !== undefined && engine.compatible !== false && engine.installed) {
    const profile = engine.acceleration;
    const attention = {
      pytorch: "PyTorch SDPA",
      ck: "Comfy Kitchen INT8",
      auto: "自动选择",
    }[profile.attention] ?? profile.attention;
    const extras = [
      profile.backendLabel ?? "",
      attention,
      profile.fast ? "FP16 累加" : "",
      profile.triton ? "Triton 后端" : "",
      profile.easyCache?.enabled
        ? `${profile.easyCache.kind === "lazy" ? "LazyCache" : "EasyCache"} ${profile.easyCache.threshold}`
        : "",
      profile.asyncOffload !== null && profile.asyncOffload !== undefined
        ? `异步显存 ${profile.asyncOffload} 流`
        : profile.easyCache !== undefined ? "异步显存默认" : "",
    ].filter((value) => typeof value === "string" && value !== "");
    const line = create("p", "engine-acceleration", `加速：${extras.join(" · ")}`);
    if (profile.cache !== undefined) {
      line.title = `缓存：${profile.cache}\n日志：${profile.log}`;
    }
    item.append(line);
  }

  const where = create(
    "p",
    "engine-path",
    engine.installed ? `${engine.source}：${engine.directory}` : `未找到 ${engine.marker}`,
  );
  item.append(where);
  const targetMismatch = engine.supported !== false && engine.compatible !== false && engine.acceleration?.compatible === false;
  if (targetMismatch) {
    item.append(create("p", "hint", "已安装的运行时与当前显卡不匹配，请重新安装对应版本。"));
  }

  if (engine.supported === false) {
    item.append(create("p", "hint", "该引擎没有当前平台的官方运行时。"));
    return item;
  }
  if (engine.compatible === false) {
    item.append(create("p", "hint", "当前硬件不满足该引擎的厂商要求，已跳过安装与启动。"));
    return item;
  }

  if (!engine.installed) {
    item.append(buildPathConfig(engine));
  }

  const actions = create("div", "engine-actions");
  if (engine.onDemand) {
    actions.append(create("span", "hint", "生成时按需调用，不常驻端口"));
    item.append(actions);
    return item;
  }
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
    start.disabled = !engine.installed || targetMismatch;
    actions.append(start);
  }
  if (engine.installable) {
    const check = versionChecks.get(engine.id);
    const update = check?.updateAvailable === true;
    const install = makeButton(
      update ? "更新" : engine.installed ? "重新安装" : "安装",
      update ? "primary small" : "ghost small",
      () => startInstall(engine, install),
    );
    install.title = engine.installLabel ?? "";
    actions.append(install);
  }
  item.append(actions);
  return item;
}

function startInstall(engine, button) {
  button.disabled = true;
  setStatus(
    engine.installed ? `${engine.label} 正在更新` : `${engine.label} 正在安装`,
    "下载与校验在后台进行",
  );
  postJson(`/api/engines/${engine.id}/install`, {})
    .then(() => {
      versionChecks.delete(engine.id);
      void watchInstall(engine.id);
      return refreshEngines();
    })
    .catch((error) => {
      button.disabled = false;
      setStatus("引擎安装失败", error.message);
      refreshEngines();
    });
}

// 检查所有已安装引擎的最新发行版。
export async function checkEngineVersions() {
  if (checkingVersions) {
    return;
  }
  checkingVersions = true;
  el.engineCheck.disabled = true;
  setStatus("正在检查引擎版本", "查询最新发行版");
  try {
    const payload = await getJson("/api/engines/versions");
    versionChecks.clear();
    for (const item of payload.engines ?? []) {
      versionChecks.set(item.id, item);
    }
    await refreshEngines();
    const updates = [...versionChecks.values()].filter((item) => item.updateAvailable === true);
    const errors = [...versionChecks.values()].filter((item) => item.error !== null && item.error !== undefined);
    if (updates.length > 0) {
      setStatus("发现引擎更新", `${updates.length} 个引擎可更新`);
    } else if (errors.length > 0) {
      setStatus("部分引擎版本检查失败", errors.map((item) => item.id).join("、"));
    } else {
      setStatus("引擎已是最新", "");
    }
  } catch (error) {
    setStatus("引擎版本检查失败", error.message);
  } finally {
    checkingVersions = false;
    el.engineCheck.disabled = false;
  }
}

// 轮询引擎视图，inspect 返回 true 时结束并刷新面板。
async function pollEngineView(intervalMs, attempts, inspect) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await delay(intervalMs);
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
    if (job?.status === "paused") {
      const resume = makeButton("在下载管理器中继续", "ghost small", () => {
        document.dispatchEvent(new CustomEvent("open-downloads"));
      });
      row.append(resume);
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
  if (typeof payload.platform === "string" && payload.platform !== "") {
    enginePlatform = payload.platform;
  }
  el.engineList.innerHTML = "";
  if (payload.hardware !== undefined) {
    const hardware = payload.hardware;
    const vendor = hardware.vendorLabel ?? hardware.vendor ?? "";
    const name = hardware.name ?? "";
    const model = name === ""
      ? vendor
      : vendor === "" || name.toLowerCase().startsWith(vendor.toLowerCase())
        ? name
        : `${vendor} ${name}`;
    const details = [model, hardware.supports?.npu ? "NPU" : ""]
      .filter((value) => typeof value === "string" && value !== "")
      .join(" · ");
    el.engineList.append(create("p", "hint", `检测到：${details}`));
  }
  for (const engine of payload.engines ?? []) {
    const item = buildEngineItem(engine);
    el.engineList.append(item);
    const install = payload.installs?.[engine.id];
    if (install !== undefined && install.running) {
      const percent = install.total > 0 ? Math.round((install.received / install.total) * 100) : 0;
      item.append(create("p", "engine-progress", `${install.phase}${install.total > 0 ? ` · ${percent}%` : ""}`));
    }
    if (engine.id === "vigenflow" && engine.compatible !== false) {
      item.append(buildWeightsBlock(payload.weights ?? [], payload.prepares ?? {}));
    }
  }
}

export async function openEnginePanel() {
  if (!isAdmin()) {
    setStatus("需要管理员权限", "引擎管理仅限管理员");
    return;
  }
  showSettings("engine");
  await refreshEngines();
}