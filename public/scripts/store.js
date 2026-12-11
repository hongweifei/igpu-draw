// 应用状态与本地持久化。

export const STORAGE_KEY = "igpu-draw-settings";
export const ASSISTANT_KEY = "igpu-draw-assistant";
export const THEME_KEY = "igpu-draw-theme";

export const MODES = {
  generations: { label: "文生图", mask: false },
  edits: { label: "图生图", mask: false },
  inpaint: { label: "局部重绘", mask: true },
};

export const INSPECTOR_TABS = ["compose", "params", "models", "loras"];

export const state = {
  catalog: { presets: [], channels: [], backend: {} },
  presetId: "",
  mode: "generations",
  references: [],
  maskBase64: "",
  maskPainted: false,
  loras: [],
  loraCatalog: { items: [] },
  loraChannel: "",
  loraModel: "",
  samplers: [],
  schedulers: [],
  sampler: "",
  scheduler: "",
  busy: false,
  jobKind: null,
  loaded: {},
  results: 0,
  seedUsed: null,
  brush: 48,
  erasing: false,
  inspectorHidden: false,
  inspectorOpen: false,
  inspectorTab: "compose",
};

// 从目录里取出当前选中的模型。
export function currentPreset() {
  return state.catalog.presets.find((preset) => preset.id === state.presetId) ?? null;
}

export function readStored(key) {
  const raw = localStorage.getItem(key);
  if (raw === null) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    localStorage.removeItem(key);
    return null;
  }
}

export function writeStored(key, value) {
  localStorage.setItem(key, JSON.stringify(value));
}