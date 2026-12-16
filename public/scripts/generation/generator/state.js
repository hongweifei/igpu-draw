// 当前运行中作业的标识，供提交与取消共用。
export let activeJobId = null;

export function setActiveJobId(value) {
  activeJobId = value;
}
