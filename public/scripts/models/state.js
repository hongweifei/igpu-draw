// 模型管理器共享的可变状态。
//
// 各页签只读取自己需要的数据，刷新序号用于丢弃过期请求。

export const modelState = {
  activeTab: "base",
  baseSection: "library",
  libraryFilter: "all",
  baseView: null,
  comfyView: null,
  comfyQuery: "",
  comfyType: "",
  comfyInstalledOnly: false,
  comfyLimit: 60,
  platform: null,
  customView: null,
  customEditing: null,
  customDraft: null,
  customIntent: null,
  customFieldSeq: 0,
  workflows: [],
  loraView: null,
  loraFilter: "",
  loraScope: "all",
  loraStatus: "all",
  baseRequest: 0,
  loraRequest: 0,
  pendingFocus: null,
};
