// LoRA 导入：浏览器上传或本机路径写入 LoRA 目录。

import { postJson } from "../core/api.js";
import { setStatus } from "../core/dom.js";
import { showToast } from "../core/toast.js";
import { create, makeButton } from "../core/ui.js";
import { formatBytes } from "../core/format.js";
import { fileNameFromAddress, localPathHint, localPathPlaceholder, statusText } from "./shared.js";

const LORA_PATTERN = /\.safetensors$/i;

function uploadLora({ relative, file, onProgress }) {
  const xhr = new XMLHttpRequest();
  const query = new URLSearchParams({ path: relative });
  xhr.open("POST", `/api/loras/import-upload?${query.toString()}`);
  xhr.setRequestHeader("Content-Type", "application/octet-stream");
  xhr.upload.addEventListener("progress", (event) => {
    if (event.lengthComputable && event.total > 0) {
      onProgress(Math.min(100, (event.loaded / event.total) * 100));
    }
  });
  const promise = new Promise((resolve, reject) => {
    xhr.addEventListener("load", () => {
      let payload = {};
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(payload);
        return;
      }
      reject(new Error(payload.error ?? `导入失败（${xhr.status}）`));
    });
    xhr.addEventListener("error", () => reject(new Error("上传连接中断")));
    xhr.addEventListener("abort", () => {
      const error = new Error("上传已取消");
      error.name = "AbortError";
      reject(error);
    });
  });
  xhr.send(file);
  return { promise, abort: () => xhr.abort() };
}

export function buildLoraImport(onImported) {
  const details = create("details", "resource-install lora-import");
  details.append(create("summary", "", "导入 LoRA"));
  const form = create("form", "resource-install-form");
  form.noValidate = true;

  const targetField = create("label", "field wide");
  targetField.append(create("span", "field-label", "目标路径"));
  const target = create("input");
  target.type = "text";
  target.name = "path";
  target.placeholder = "style/my-lora.safetensors";
  target.required = true;
  targetField.append(target);
  form.append(targetField);

  const fileField = create("label", "field wide");
  fileField.append(create("span", "field-label", "选择文件"));
  const fileInput = create("input");
  fileInput.type = "file";
  fileInput.name = "file";
  fileInput.accept = ".safetensors";
  fileField.append(fileInput);
  form.append(fileField);

  const sourceField = create("label", "field wide");
  sourceField.append(create("span", "field-label", "或填写本机绝对路径"));
  const source = create("input");
  source.type = "text";
  source.name = "source";
  source.placeholder = localPathPlaceholder("my-lora.safetensors");
  sourceField.append(source);
  form.append(sourceField);

  form.append(create(
    "p",
    "hint resource-form-note",
    "只接受 safetensors。浏览器上传会流式写入 LoRA 目录；本机路径在同一磁盘优先建立硬链接。目标路径是相对于 LoRA 目录的路径。",
  ));
  form.append(create("p", "hint resource-form-note", localPathHint()));

  const progress = create("div", "resource-import-progress");
  progress.hidden = true;
  const progressLabel = create("span", "resource-import-label", "");
  const track = create("div", "resource-progress-track");
  const fill = create("span", "resource-progress-fill");
  track.append(fill);
  progress.append(progressLabel, track);
  form.append(progress);

  const actions = create("div", "resource-form-actions");
  const cancel = makeButton("取消上传", "ghost small", () => {});
  cancel.type = "button";
  cancel.hidden = true;
  const submit = create("button", "primary small", "开始导入");
  submit.type = "submit";
  actions.append(cancel, submit);
  form.append(actions);

  let automatic = true;
  let upload = null;
  const fileName = () => fileInput.files?.[0]?.name ?? "";
  const setTargetFor = (name) => {
    if (name === "" || !(automatic || target.value.trim() === "")) {
      return;
    }
    target.value = name;
    automatic = true;
  };
  const setProgress = (percent, text) => {
    progress.hidden = false;
    fill.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    progressLabel.textContent = text;
  };
  const finish = () => {
    upload = null;
    submit.disabled = false;
    submit.textContent = "开始导入";
    cancel.hidden = true;
    progress.hidden = true;
    fill.style.width = "0%";
  };

  fileInput.addEventListener("change", () => {
    if (fileName() !== "") {
      source.value = "";
      setTargetFor(fileName());
      statusText(`已选择：${fileName()}`);
    }
  });
  source.addEventListener("input", () => {
    if (source.value.trim() !== "") {
      fileInput.value = "";
      setTargetFor(fileNameFromAddress(source.value));
    }
  });
  target.addEventListener("input", () => {
    automatic = target.value.trim() === "";
  });
  cancel.addEventListener("click", () => {
    if (upload !== null) {
      setProgress(0, "正在取消上传…");
      upload.abort();
    }
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submit.disabled) {
      return;
    }
    const relative = target.value.trim().replace(/\\/g, "/");
    if (relative === "" || !LORA_PATTERN.test(relative)) {
      statusText("目标路径需要以 .safetensors 结尾");
      return;
    }
    const sourcePath = source.value.trim();
    if (sourcePath !== "") {
      submit.disabled = true;
      submit.textContent = "导入中…";
      statusText("正在导入 LoRA…");
      try {
        const result = await postJson("/api/loras/import", { path: relative, source: sourcePath });
        statusText(`已导入 ${result.path} · ${formatBytes(result.bytes)}`);
        setStatus("LoRA 已导入", result.path);
        showToast("LoRA 导入完成", { detail: result.path, kind: "success" });
        form.reset();
        automatic = true;
        details.open = false;
        onImported(result);
      } catch (error) {
        statusText(`导入失败：${error.message}`);
        setStatus("LoRA 导入失败", error.message);
        showToast("LoRA 导入失败", { detail: error.message, kind: "error" });
      } finally {
        submit.disabled = false;
        submit.textContent = "开始导入";
      }
      return;
    }
    const file = fileInput.files?.[0];
    if (file === undefined) {
      statusText("请选择文件或填写本机路径");
      return;
    }
    submit.disabled = true;
    submit.textContent = "上传中…";
    cancel.hidden = false;
    setProgress(0, "准备上传…");
    upload = uploadLora({
      relative,
      file,
      onProgress: (percent) => {
        if (percent >= 99.5) {
          setProgress(100, "上传完成，正在校验并写入…");
          submit.textContent = "校验中…";
        } else {
          setProgress(percent, `上传 ${percent.toFixed(0)}%`);
        }
      },
    });
    upload.promise
      .then((result) => {
        statusText(`已导入 ${result.path} · ${formatBytes(result.bytes)}`);
        setStatus("LoRA 已导入", result.path);
        showToast("LoRA 导入完成", { detail: result.path, kind: "success" });
        form.reset();
        automatic = true;
        details.open = false;
        onImported(result);
      })
      .catch((error) => {
        if (error.name === "AbortError") {
          statusText("已取消导入");
          setStatus("LoRA 导入已取消", "");
          return;
        }
        statusText(`导入失败：${error.message}`);
        setStatus("LoRA 导入失败", error.message);
        showToast("LoRA 导入失败", { detail: error.message, kind: "error" });
      })
      .finally(finish);
  });

  details.append(form);
  return details;
}
