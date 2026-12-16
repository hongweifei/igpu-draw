// 从直链安装模型的表单。
import { create } from "../../core/ui.js";
import { inputField } from "../form.js";
import { pathFromAddress } from "../shared.js";
import { installCustom, rootField } from "./shared.js";

export function buildCustomInstall(roots) {

  const details = create("details", "resource-install");
  details.dataset.install = "url";
  details.append(create("summary", "", "从直链安装模型"));
  const form = create("form", "resource-install-form");
  form.noValidate = true;
  form.append(rootField(roots));

  const fields = [
    ["path", "目标路径", "text", "diffusion_models/model.safetensors", true],
    ["url", "下载地址", "url", "https://…", true],
    ["sha256", "SHA-256（可选）", "text", "64 位十六进制", false],
    ["bytes", "字节数（可选）", "number", "文件总大小", false],
  ];
  for (const [name, label, type, placeholder, required] of fields) {
    form.append(inputField(label, name, {
      type,
      placeholder,
      required,
      ...(type === "number" ? { min: 1, step: 1 } : {}),
    }));
  }
  const urlInput = form.querySelector("[name=url]");
  const pathInput = form.querySelector("[name=path]");
  let automatic = true;
  const suggestPath = () => {
    const suggested = pathFromAddress(urlInput.value);
    if (suggested !== "" && (automatic || pathInput.value.trim() === "")) {
      pathInput.value = suggested;
      automatic = true;
    }
  };
  urlInput.addEventListener("input", suggestPath);
  pathInput.addEventListener("input", () => {
    automatic = pathInput.value.trim() === "";
  });
  const actions = create("div", "resource-form-actions");
  const submit = create("button", "primary small", "加入下载");
  submit.type = "submit";
  actions.append(submit);
  form.append(actions);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    installCustom(form, submit);
  });
  details.append(form);
  return details;
}
