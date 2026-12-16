// 运行设置：集中保存机器级运行参数，通过设置中心维护，不依赖环境变量。
//
// 配置保存在 SQLite 的 machine_settings 中；服务启动后读取一次并缓存，
// 保存或恢复默认时替换缓存。路径留空表示使用内置默认位置。

import path from "node:path";
import { DATA_DIR, ROOT } from "./paths.mjs";
import { HttpError } from "./http.mjs";
import { deleteMachineSetting, readMachineSetting, writeMachineSetting } from "./machine-settings.mjs";
import { DEFAULT_GITHUB_MIRRORS, normalizeGithubMirror } from "./github-mirrors.mjs";
import { expandHome } from "./platform.mjs";

const SETTING_KEY = "runtime";
const COMFYUI_BACKENDS = new Set(["auto", "cuda", "rocm", "xpu", "mps", "cpu"]);
const ATTENTION_MODES = new Set(["auto", "ck", "pytorch"]);
const CACHE_KINDS = new Set(["easy", "lazy"]);
const SD_BACKENDS = new Set(["vulkan", "rocm", "cpu"]);
const VENDORS = new Set(["", "amd", "nvidia", "intel", "apple"]);

function defaults() {
  return {
    registration: true,
    nodeLink: { url: "", token: "" },
    directories: { engines: "", ryzenaiModels: "", modelCache: "" },
    network: {
      downloadConcurrency: 2,
      civitaiHost: "",
      hfEndpoint: "",
      hfMirror: "https://hf-mirror.com",
      hfToken: "",
      githubMirrors: DEFAULT_GITHUB_MIRRORS.join(","),
    },
    comfyui: {
      backend: "auto",
      attention: "auto",
      fast: false,
      triton: false,
      asyncOffload: null,
      easyCache: {
        enabled: false,
        kind: "easy",
        threshold: 0.2,
        startPercent: 0.15,
        endPercent: 0.95,
      },
    },
    openvino: { device: "GPU", python: "" },
    sdCpp: { backend: "vulkan", maxVram: "10", cacheMode: "easycache" },
    thenoise: { target: "" },
    hardware: { cpuVendor: "", gpuVendor: "", gpuName: "" },
  };
}

let cached = null;

function objectOf(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

function textOf(value, fallback = "", maximum = 500) {
  if (typeof value !== "string") {
    return fallback;
  }
  return value.trim().slice(0, maximum);
}

function boolOf(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

function numberIn(value, fallback, minimum, maximum, integer = false) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  const clamp = Math.min(maximum, Math.max(minimum, number));
  return integer ? Math.round(clamp) : clamp;
}

function pathOf(value, fallback = "") {
  const text = textOf(value, "", 1000);
  if (text === "") {
    return fallback;
  }
  return path.resolve(expandHome(text));
}

function urlOf(value, fallback, label) {
  const text = textOf(value, fallback, 500).replace(/\/+$/, "");
  if (text === "") {
    return "";
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new HttpError(400, `${label}不是合法的 URL`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new HttpError(400, `${label}只支持 http 或 https`);
  }
  return text;
}

function mirrorListOf(value, fallback, label) {
  const text = typeof value === "string" ? value.trim() : "";
  const parts = (text === "" ? fallback : text).split(/[\s,]+/).filter((part) => part !== "");
  const normalized = [];
  for (const part of parts) {
    const mirror = normalizeGithubMirror(part);
    if (mirror === "") {
      throw new HttpError(400, `${label}只支持合法的 http 或 https 地址`);
    }
    normalized.push(mirror);
  }
  if (normalized.length === 0) {
    throw new HttpError(400, `请至少填写一个${label}`);
  }
  return [...new Set(normalized)].join(",");
}

function hostOf(value, fallback) {
  const text = textOf(value, fallback, 200).toLowerCase();
  if (text === "") {
    return "";
  }
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/.test(text)) {
    throw new HttpError(400, "Civitai 主机只填写域名或域名加端口");
  }
  return text;
}

function enumOf(value, values, fallback) {
  return values.has(value) ? value : fallback;
}

function normalize(raw) {
  const base = defaults();
  const input = objectOf(raw);
  const nodeLink = objectOf(input.nodeLink);
  const directories = objectOf(input.directories);
  const network = objectOf(input.network);
  const comfyui = objectOf(input.comfyui);
  const easyCache = objectOf(comfyui.easyCache);
  const openvino = objectOf(input.openvino);
  const sdCpp = objectOf(input.sdCpp);
  const thenoise = objectOf(input.thenoise);
  const hardware = objectOf(input.hardware);

  const linkUrl = urlOf(nodeLink.url, "", "协调端地址");
  const linkToken = textOf(nodeLink.token, "", 500);
  if ((linkUrl === "") !== (linkToken === "")) {
    throw new HttpError(400, "反向连接需要同时填写协调端地址与连接令牌，或两项都留空");
  }

  const cpuVendor = enumOf(textOf(hardware.cpuVendor, "", 40).toLowerCase(), VENDORS, "");
  const gpuVendor = enumOf(textOf(hardware.gpuVendor, "", 40).toLowerCase(), VENDORS, "");

  const asyncOffload = comfyui.asyncOffload === "" || comfyui.asyncOffload === null || comfyui.asyncOffload === undefined
    ? null
    : numberIn(comfyui.asyncOffload, 0, 0, 100, true);

  return {
    registration: boolOf(input.registration, base.registration),
    nodeLink: { url: linkUrl, token: linkToken },
    directories: {
      engines: pathOf(directories.engines, ""),
      ryzenaiModels: pathOf(directories.ryzenaiModels, ""),
      modelCache: pathOf(directories.modelCache, ""),
    },
    network: {
      downloadConcurrency: numberIn(network.downloadConcurrency, base.network.downloadConcurrency, 1, 16, true),
      civitaiHost: hostOf(network.civitaiHost, ""),
      hfEndpoint: urlOf(network.hfEndpoint, "", "Hugging Face 端点"),
      hfMirror: urlOf(network.hfMirror, "https://hf-mirror.com", "Hugging Face 镜像"),
      hfToken: textOf(network.hfToken, "", 500),
      githubMirrors: mirrorListOf(network.githubMirrors, DEFAULT_GITHUB_MIRRORS.join(","), "GitHub 镜像"),
    },
    comfyui: {
      backend: enumOf(textOf(comfyui.backend, "auto", 40).toLowerCase(), COMFYUI_BACKENDS, "auto"),
      attention: enumOf(textOf(comfyui.attention, "auto", 40).toLowerCase(), ATTENTION_MODES, "auto"),
      fast: boolOf(comfyui.fast, false),
      triton: boolOf(comfyui.triton, false),
      asyncOffload,
      easyCache: {
        enabled: boolOf(easyCache.enabled, false),
        kind: enumOf(textOf(easyCache.kind, "easy", 40).toLowerCase(), CACHE_KINDS, "easy"),
        threshold: numberIn(easyCache.threshold, base.comfyui.easyCache.threshold, 0, 3),
        startPercent: numberIn(easyCache.startPercent, base.comfyui.easyCache.startPercent, 0, 1),
        endPercent: numberIn(easyCache.endPercent, base.comfyui.easyCache.endPercent, 0, 1),
      },
    },
    openvino: {
      device: textOf(openvino.device, "GPU", 80) || "GPU",
      python: textOf(openvino.python, "", 500),
    },
    sdCpp: {
      backend: enumOf(textOf(sdCpp.backend, "vulkan", 40).toLowerCase(), SD_BACKENDS, "vulkan"),
      maxVram: textOf(sdCpp.maxVram, "10", 40) || "10",
      cacheMode: textOf(sdCpp.cacheMode, "easycache", 80),
    },
    thenoise: {
      target: textOf(thenoise.target, "", 80).toLowerCase(),
    },
    hardware: {
      cpuVendor,
      gpuVendor,
      gpuName: textOf(hardware.gpuName, "", 200),
    },
  };
}

export function runtimeSettings() {
  if (cached === null) {
    const stored = readMachineSetting(SETTING_KEY, null);
    cached = normalize(stored === null ? {} : stored);
  }
  return cached;
}

export function runtimeSettingsView() {
  return {
    settings: runtimeSettings(),
    defaults: {
      directories: {
        engines: path.join(ROOT, "engines"),
        ryzenaiModels: path.join(DATA_DIR, "ryzenai-models"),
      },
    },
  };
}

export function saveRuntimeSettings(body) {
  const value = normalize(body);
  writeMachineSetting(SETTING_KEY, value);
  cached = value;
  return runtimeSettingsView();
}

export function resetRuntimeSettings() {
  deleteMachineSetting(SETTING_KEY);
  cached = null;
  return runtimeSettingsView();
}

export function enginesRoot() {
  const configured = runtimeSettings().directories.engines;
  return configured !== "" ? configured : path.join(ROOT, "engines");
}

export function ryzenaiModelsRoot() {
  const configured = runtimeSettings().directories.ryzenaiModels;
  return configured !== "" ? configured : path.join(DATA_DIR, "ryzenai-models");
}

export function modelCacheRoot() {
  const configured = runtimeSettings().directories.modelCache;
  return configured !== "" ? configured : null;
}
