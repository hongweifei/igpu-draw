// OpenVINO 模型转换表单。
import { postJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { showToast } from "../../core/toast.js";
import { create } from "../../core/ui.js";
import { inputField } from "../form.js";
import { statusText } from "../shared.js";

export function buildOpenvinoConvert() {

  const details = create("details", "resource-install");
  details.dataset.install = "openvino";
  details.append(create("summary", "", "转换 OpenVINO 模型"));
  const form = create("form", "resource-install-form");
  form.noValidate = true;

  const fields = [
    ["repo", "Hugging Face 模型", "text", "Qwen/Qwen-Image-2.1", true],
    ["directory", "输出目录名", "text", "Qwen-Image-2.1-int8", true],
    ["task", "转换任务", "text", "stable-diffusion", true],
  ];
  for (const [name, label, type, placeholder, required] of fields) {
    form.append(inputField(label, name, {
      type,
      placeholder,
      required,
      value: name === "task" ? "stable-diffusion" : "",
    }));
  }

  const formatField = create("label", "field");
  formatField.append(create("span", "field-label", "权重格式"));
  const format = create("select");
  format.name = "weightFormat";
  for (const value of ["fp16", "int8", "int4"]) {
    const option = create("option", "", value.toUpperCase());
    option.value = value;
    format.append(option);
  }
  format.value = "int8";
  formatField.append(format);
  form.append(formatField);

  const trustField = create("label", "field checkbox-field");
  trustField.append(create("span", "field-label", "信任模型仓库的远程代码"));
  const trust = create("input");
  trust.type = "checkbox";
  trust.name = "trustRemoteCode";
  trustField.append(trust);
  form.append(trustField);

  form.append(
    create(
      "p",
      "hint resource-form-note",
      "使用引擎自带的 genai-cli 转换 Hugging Face Diffusers 模型，任务进入统一下载管理器。首次转换会安装 PyTorch 与 Diffusers；转换会下载源模型并生成 OpenVINO IR，耗时取决于模型体积。",
    ),
  );

  const actions = create("div", "resource-form-actions");
  const submit = create("button", "primary small", "加入转换任务");
  submit.type = "submit";
  actions.append(submit);
  form.append(actions);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    submit.disabled = true;
    statusText("正在加入 OpenVINO 转换任务…");
    postJson("/api/models/openvino/convert", {
      repo: form.elements.repo.value.trim(),
      directory: form.elements.directory.value.trim(),
      task: form.elements.task.value.trim(),
      weightFormat: form.elements.weightFormat.value,
      trustRemoteCode: form.elements.trustRemoteCode.checked,
    })
      .then((task) => {
        statusText(`OpenVINO 转换已加入下载管理器 · ${task.phase}`);
        setStatus("OpenVINO 模型转换中", form.elements.directory.value.trim());
        form.reset();
        form.elements.task.value = "stable-diffusion";
        form.elements.weightFormat.value = "int8";
      })
      .catch((error) => {
        statusText(`OpenVINO 转换失败：${error.message}`);
        setStatus("OpenVINO 转换失败", error.message);
        showToast("OpenVINO 转换失败", { detail: error.message, kind: "error" });
      })
      .finally(() => {
        submit.disabled = false;
      });
  });
  details.append(form);
  return details;
}
