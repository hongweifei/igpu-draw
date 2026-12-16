// 运行设置：集中管理机器级运行参数，替代分散的环境变量配置。

import { getJson, postJson } from "../core/api.js";
import { create, field } from "../core/ui.js";
import { registerSettingsSection } from "../settings/index.js";

const body = document.getElementById("runtimeBody");
const status = document.getElementById("runtimeStatus");
const saveButton = document.getElementById("runtimeSave");
const resetButton = document.getElementById("runtimeReset");

let view = null;
let settings = null;
let busy = false;

function setStatus(text) {
  status.textContent = text;
}

function getPath(target, key) {
  return key.split(".").reduce((value, part) => value?.[part], target);
}

function setPath(target, key, value) {
  const parts = key.split(".");
  let cursor = target;
  for (const part of parts.slice(0, -1)) {
    cursor = cursor[part];
  }
  cursor[parts[parts.length - 1]] = value;
}

function textInput(path, { type = "text", placeholder = "", hint = "", min, max, step } = {}) {
  const input = create("input");
  input.type = type;
  input.autocomplete = "off";
  input.placeholder = placeholder;
  if (min !== undefined) {
    input.min = String(min);
  }
  if (max !== undefined) {
    input.max = String(max);
  }
  if (step !== undefined) {
    input.step = String(step);
  }
  const current = getPath(settings, path);
  input.value = current === null || current === undefined ? "" : String(current);
  input.addEventListener("input", () => setPath(settings, path, input.value));
  return field(placeholder, input, hint);
}

function labeledInput(label, path, options = {}) {
  const wrapper = textInput(path, options);
  wrapper.querySelector(".field-label").textContent = label;
  return wrapper;
}

function selectInput(label, path, options, hint = "") {
  const select = create("select");
  for (const [value, text] of options) {
    const option = create("option", "", text);
    option.value = value;
    select.append(option);
  }
  select.value = String(getPath(settings, path) ?? "");
  select.addEventListener("change", () => setPath(settings, path, select.value));
  return field(label, select, hint);
}

function switchInput(label, path) {
  const wrapper = create("label", "field checkbox-field");
  wrapper.append(create("span", "field-label", label));
  const toggle = create("span", "switch");
  const checkbox = create("input");
  checkbox.type = "checkbox";
  checkbox.checked = getPath(settings, path) === true;
  checkbox.addEventListener("change", () => setPath(settings, path, checkbox.checked));
  const track = create("span", "switch-track");
  track.append(create("span", "switch-thumb"));
  toggle.append(checkbox, track);
  wrapper.append(toggle);
  return wrapper;
}

function group(title, hint, fields) {
  const section = create("section", "runtime-group");
  const head = create("div", "runtime-group-head");
  head.append(create("strong", "", title));
  if (hint !== "") {
    head.append(create("span", "hint", hint));
  }
  const grid = create("div", "field-grid");
  for (const item of fields) {
    grid.append(item);
  }
  section.append(head, grid);
  return section;
}

function render() {
  body.replaceChildren();
  if (settings === null) {
    body.append(create("p", "hint", "正在读取运行设置…"));
    return;
  }
  const defaults = view?.defaults?.directories ?? {};
  const form = create("div", "runtime-form");
  form.append(
    group("账号", "注册开关保存后立即生效。", [
      switchInput("允许自助注册", "registration"),
    ]),
    group("本机反向连接", "本机作为反向节点主动连接协调端；保存后立即重新建立连接。", [
      labeledInput("协调端地址", "nodeLink.url", {
        type: "url",
        placeholder: "http://<协调端地址>:8765",
      }),
      labeledInput("连接令牌", "nodeLink.token", {
        placeholder: "igpu_link_...",
        hint: "两项需要同时填写；清空两项即可断开本机反向连接。",
      }),
    ]),
    group("目录", "留空使用内置默认位置。", [
      labeledInput("引擎根目录", "directories.engines", {
        placeholder: defaults.engines ?? "",
      }),
      labeledInput("Ryzen AI 模型目录", "directories.ryzenaiModels", {
        placeholder: defaults.ryzenaiModels ?? "",
      }),
      labeledInput("模型缓存目录", "directories.modelCache", {
        placeholder: "留空使用 Hugging Face / ModelScope 默认缓存",
      }),
    ]),
    group("下载与镜像", "下载队列并发与模型站点地址。", [
      labeledInput("网络下载并发数", "network.downloadConcurrency", {
        type: "number",
        min: 1,
        max: 16,
        step: 1,
      }),
      labeledInput("Civitai 主机", "network.civitaiHost", {
        placeholder: "civitai.red",
        hint: "只填域名或域名加端口，留空按默认主机顺序访问。",
      }),
      labeledInput("Hugging Face 端点", "network.hfEndpoint", {
        type: "url",
        placeholder: "https://huggingface.co",
      }),
      labeledInput("Hugging Face 镜像", "network.hfMirror", {
        type: "url",
        placeholder: "https://hf-mirror.com",
      }),
      labeledInput("Hugging Face 令牌", "network.hfToken", {
        type: "password",
        placeholder: "hf_...",
        hint: "下载受限模型需要先在模型页面接受许可，再填写有下载权限的令牌；令牌只发送到官方端点或上方配置的端点，不发送到公共镜像。远程节点下载时需在该节点的本机运行设置中填写。",
      }),
      labeledInput("GitHub 镜像", "network.githubMirrors", {
        placeholder: "https://ghfast.top/,https://gh-proxy.com/",
        hint: "多个镜像前缀用逗号或空格分隔；下载 GitHub 文件前会并发测速并选择最快的地址，失败时自动回退官方地址。留空使用内置镜像列表。",
      }),
    ]),
    group("ComfyUI", "启动参数保存后在下次启动 ComfyUI 时生效。", [
      selectInput("推理后端", "comfyui.backend", [
        ["auto", "自动检测"],
        ["cuda", "NVIDIA CUDA"],
        ["rocm", "AMD ROCm"],
        ["xpu", "Intel XPU"],
        ["mps", "Apple Metal"],
        ["cpu", "CPU"],
      ]),
      selectInput("注意力实现", "comfyui.attention", [
        ["auto", "自动"],
        ["ck", "ComfyUI CK（SageAttention）"],
        ["pytorch", "PyTorch cross-attention"],
      ], "ComfyUI CK 对应内置 comfy_kitchen 的 SageAttention 注意力路径（启动参数 --use-ck-attention），无需安装独立 SageAttention wheel；也可在 ComfyUI 模型库的加速扩展卡片中一键启用或停用。"),
      switchInput("启用 Fast FP16 累加", "comfyui.fast"),
      switchInput("启用 Triton 后端", "comfyui.triton"),
      labeledInput("异步卸载层数", "comfyui.asyncOffload", {
        type: "number",
        min: 0,
        max: 100,
        step: 1,
        placeholder: "自动",
      }),
      selectInput("缓存策略", "comfyui.easyCache.kind", [
        ["easy", "EasyCache"],
        ["lazy", "LazyCache"],
      ]),
      switchInput("启用 EasyCache", "comfyui.easyCache.enabled"),
      labeledInput("缓存阈值", "comfyui.easyCache.threshold", {
        type: "number",
        min: 0,
        max: 3,
        step: 0.05,
      }),
      labeledInput("缓存起始比例", "comfyui.easyCache.startPercent", {
        type: "number",
        min: 0,
        max: 1,
        step: 0.01,
      }),
      labeledInput("缓存结束比例", "comfyui.easyCache.endPercent", {
        type: "number",
        min: 0,
        max: 1,
        step: 0.01,
      }),
    ]),
    group("OpenVINO", "设备与安装时使用的 Python 命令。", [
      labeledInput("推理设备", "openvino.device", {
        placeholder: "GPU",
      }),
      labeledInput("Python 命令", "openvino.python", {
        placeholder: "留空使用系统 python / python3",
      }),
    ]),
    group("stable-diffusion.cpp", "安装发行版与启动参数。", [
      selectInput("Linux 发行构建", "sdCpp.backend", [
        ["vulkan", "Vulkan"],
        ["rocm", "ROCm"],
        ["cpu", "CPU"],
      ]),
      labeledInput("最大显存（GB）", "sdCpp.maxVram", {
        placeholder: "10",
      }),
      labeledInput("缓存模式", "sdCpp.cacheMode", {
        placeholder: "easycache",
      }),
    ]),
    group("TheNoise", "无法自动识别显卡架构时指定发行包目标。", [
      labeledInput("目标架构", "thenoise.target", {
        placeholder: "gfx1152 / gfx1151 / cuda",
      }),
    ]),
    group("硬件覆盖", "用于自动探测不准确时覆盖硬件厂商与显卡名称。", [
      selectInput("CPU 厂商", "hardware.cpuVendor", [
        ["", "自动检测"],
        ["amd", "AMD"],
        ["intel", "Intel"],
        ["apple", "Apple"],
      ]),
      selectInput("GPU 厂商", "hardware.gpuVendor", [
        ["", "自动检测"],
        ["amd", "AMD"],
        ["nvidia", "NVIDIA"],
        ["intel", "Intel"],
        ["apple", "Apple"],
      ]),
      labeledInput("GPU 名称", "hardware.gpuName", {
        placeholder: "覆盖显卡名称",
      }),
    ]),
  );
  body.append(form);
}

function updateBusy() {
  saveButton.disabled = busy;
  resetButton.disabled = busy;
}

async function load() {
  if (busy) {
    return;
  }
  setStatus("正在读取运行设置…");
  updateBusy();
  try {
    view = await getJson("/api/runtime");
    settings = structuredClone(view.settings);
    render();
    setStatus("运行设置已加载");
  } catch (error) {
    view = null;
    settings = null;
    render();
    setStatus(`读取运行设置失败：${error.message}`);
  }
}

async function save() {
  if (busy || settings === null) {
    return;
  }
  busy = true;
  updateBusy();
  setStatus("正在保存运行设置…");
  try {
    view = await postJson("/api/runtime/save", settings);
    settings = structuredClone(view.settings);
    render();
    setStatus("运行设置已保存");
  } catch (error) {
    setStatus(`保存运行设置失败：${error.message}`);
  } finally {
    busy = false;
    updateBusy();
  }
}

async function reset() {
  if (busy) {
    return;
  }
  busy = true;
  updateBusy();
  setStatus("正在恢复默认运行设置…");
  try {
    view = await postJson("/api/runtime/reset", {});
    settings = structuredClone(view.settings);
    render();
    setStatus("已恢复默认运行设置");
  } catch (error) {
    setStatus(`恢复默认运行设置失败：${error.message}`);
  } finally {
    busy = false;
    updateBusy();
  }
}

export function startRuntimeSettings() {
  saveButton.addEventListener("click", () => void save());
  resetButton.addEventListener("click", () => void reset());
  registerSettingsSection("runtime", () => void load());
  render();
}
