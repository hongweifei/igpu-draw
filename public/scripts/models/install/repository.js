// 从 ModelScope / Hugging Face 仓库安装模型的表单。
import { create } from "../../core/ui.js";
import { inputField } from "../form.js";
import { inferRepositoryRelative } from "../shared.js";
import { installRepository, rootField } from "./shared.js";

export function buildRepositoryInstall(roots) {

  const details = create("details", "resource-install");
  details.dataset.install = "download";
  details.append(create("summary", "", "从 ModelScope / Hugging Face 仓库安装"));
  const form = create("form", "resource-install-form");
  form.noValidate = true;
  form.append(rootField(roots));

  const providerField = create("label", "field");
  providerField.append(create("span", "field-label", "仓库来源"));
  const provider = create("select");
  provider.name = "provider";
  for (const [value, label] of [["modelscope", "ModelScope"], ["huggingface", "Hugging Face"]]) {
    const option = create("option", "", label);
    option.value = value;
    provider.append(option);
  }
  providerField.append(provider);
  form.append(providerField);

  const fields = [
    ["repo", "仓库名称", "text", "组织/仓库", true],
    ["revision", "分支或版本（可选）", "text", "master / main", false],
    ["repoFile", "仓库内文件路径", "text", "split_files/diffusion_models/model.safetensors", true],
    ["path", "目标路径", "text", "diffusion_models/model.safetensors", true],
  ];
  for (const [name, label, type, placeholder, required] of fields) {
    form.append(inputField(label, name, { type, placeholder, required }));
  }
  const repoFileInput = form.querySelector("[name=repoFile]");
  const pathInput = form.querySelector("[name=path]");
  let automatic = true;
  repoFileInput.addEventListener("input", () => {
    const suggested = inferRepositoryRelative(repoFileInput.value);
    if (suggested !== "" && (automatic || pathInput.value.trim() === "")) {
      pathInput.value = suggested;
      automatic = true;
    }
  });
  pathInput.addEventListener("input", () => {
    automatic = pathInput.value.trim() === "";
  });

  const hint = create("p", "hint resource-form-note", "仓库来源适用于任意模型；目标路径必须落在所选模型目录内。");
  form.append(hint);
  const actions = create("div", "resource-form-actions");
  const submit = create("button", "primary small", "加入下载");
  submit.type = "submit";
  actions.append(submit);
  form.append(actions);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    installRepository(form, submit);
  });
  details.append(form);
  return details;
}
