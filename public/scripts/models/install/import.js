// 本地模型文件导入表单与上传。
import { postJson } from "../../core/api.js";
import { setStatus } from "../../core/dom.js";
import { isAdmin } from "../../core/session.js";
import { showToast } from "../../core/toast.js";
import { create, makeButton } from "../../core/ui.js";
import { formatBytes } from "../../core/format.js";
import {
  fileNameFromAddress,
  localPathHint,
  localPathPlaceholder,
  MODEL_CATEGORIES,
  roots,
  statusText,
} from "../shared.js";
import {
  MODEL_FILE_PATTERN,
  rootField,
  scheduleBaseReload,
  uploadModelFile,
} from "./shared.js";

export function buildImportInstall(roots) {

  const details = create("details", "resource-install");
  details.dataset.install = "import";
  details.append(create("summary", "", "导入本地模型"));
  const form = create("form", "resource-install-form");
  form.noValidate = true;
  form.append(rootField(roots));

  const categoryField = create("label", "field");
  categoryField.append(create("span", "field-label", "模型类别"));
  const category = create("select");
  category.name = "category";
  for (const [value, label] of MODEL_CATEGORIES) {
    const option = create("option", "", label);
    option.value = value;
    category.append(option);
  }
  categoryField.append(category);
  form.append(categoryField);

  const targetField = create("label", "field wide");
  targetField.append(create("span", "field-label", "目标路径"));
  const target = create("input");
  target.type = "text";
  target.name = "path";
  target.placeholder = "diffusion_models/model.safetensors";
  target.required = true;
  targetField.append(target);
  form.append(targetField);

  const fileField = create("label", "field wide");
  fileField.append(create("span", "field-label", "选择文件"));
  const fileInput = create("input");
  fileInput.type = "file";
  fileInput.name = "file";
  fileInput.accept = ".safetensors,.ckpt,.pt,.pth,.gguf,.bin";
  fileField.append(fileInput);
  form.append(fileField);

  const sourceField = create("label", "field wide");
  sourceField.append(create("span", "field-label", "或填写本机绝对路径"));
  const source = create("input");
  source.type = "text";
  source.name = "source";
  source.placeholder = localPathPlaceholder("model.safetensors");
  sourceField.append(source);
  form.append(sourceField);

  form.append(
    create(
      "p",
      "hint resource-form-note",
      "浏览器上传会把文件流式写入模型目录；本机路径在同一磁盘优先建立硬链接，速度更快。支持 safetensors、ckpt、gguf 等格式，safetensors 会校验文件头。",
    ),
  );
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
  const fileName = () => {
    const file = fileInput.files?.[0];
    return file === undefined ? "" : file.name;
  };
  const setTargetFor = (name) => {
    if (name === "") {
      return;
    }
    if (automatic || target.value.trim() === "") {
      target.value = `${category.value}/${name}`;
      automatic = true;
    }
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
  category.addEventListener("change", () => {
    setTargetFor(fileName() || fileNameFromAddress(source.value) || fileNameFromAddress(target.value));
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

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (submit.disabled) {
      return;
    }
    const root = form.querySelector("[name=root]").value;
    const relative = target.value.trim();
    if (relative === "" || !MODEL_FILE_PATTERN.test(relative)) {
      statusText("目标路径需要以受支持的模型扩展名结尾");
      return;
    }
    const sourcePath = source.value.trim();
    if (sourcePath !== "") {
      submit.disabled = true;
      submit.textContent = "正在加入任务…";
      statusText("正在添加本机导入任务…");
      postJson("/api/models/import", { root, path: relative, source: sourcePath })
        .then((task) => {
          if (isAdmin()) {
            statusText(`导入任务已加入下载管理器 · ${task.phase}`);
            setStatus("模型导入已加入下载管理器", relative);
          } else {
            statusText("导入任务已开始，完成后刷新模型清单");
            setStatus("模型导入已开始", relative);
          }
          showToast("模型导入已开始", { detail: relative, kind: "success" });
          source.value = "";
          automatic = true;
          scheduleBaseReload();
        })
        .catch((error) => {
          statusText(`导入失败：${error.message}`);
          setStatus("模型导入失败", error.message);
          showToast("模型导入失败", { detail: error.message, kind: "error" });
        })
        .finally(() => {
          submit.disabled = false;
          submit.textContent = "开始导入";
        });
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
    upload = uploadModelFile({
      root,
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
        setStatus("模型已导入", result.path);
        showToast("模型导入完成", { detail: result.path, kind: "success" });
        fileInput.value = "";
        target.value = "";
        source.value = "";
        automatic = true;
        scheduleBaseReload();
      })
      .catch((error) => {
        if (error.name === "AbortError") {
          statusText("已取消导入");
          setStatus("模型导入已取消", "");
          return;
        }
        statusText(`导入失败：${error.message}`);
        setStatus("模型导入失败", error.message);
        showToast("模型导入失败", { detail: error.message, kind: "error" });
      })
      .finally(finish);
  });
  details.append(form);
  return details;
}
