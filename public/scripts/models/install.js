// 基础模型安装：本地导入、直链下载、仓库安装与表单。

import { postJson } from "../core/api.js";
import { isAdmin } from "../core/session.js";
import { submitDownloadRequest } from "../core/requests.js";
import { el, setStatus } from "../core/dom.js";
import { showToast } from "../core/toast.js";
import { create, makeButton } from "../core/ui.js";
import {
  badge,
  fileNameFromAddress,
  formatBytes,
  inferRepositoryRelative,
  inputField,
  localPathHint,
  localPathPlaceholder,
  MODEL_CATEGORIES,
  pathFromAddress,
  roots,
  statusText,
} from "./shared.js";

const MODEL_FILE_PATTERN = /\.(safetensors|ckpt|pt|pth|gguf|bin)$/i;

export function focusInstall(kind) {
  let target = el.modelBody.querySelector(`[data-install="${kind}"]`);
  if (target === null) {
    document.dispatchEvent(new CustomEvent("model-section", { detail: "install" }));
    target = el.modelBody.querySelector(`[data-install="${kind}"]`);
  }
  if (target === null) {
    return;
  }
  target.open = true;
  target.scrollIntoView({ block: "center", behavior: "smooth" });
}

function scheduleBaseReload() {
  setTimeout(() => {
    document.dispatchEvent(new CustomEvent("model-base-stale"));
  }, 1500);
}

function installKnown(sourceId, label, button, root) {
  button.disabled = true;
  statusText(`正在加入安装任务：${label}`);
  postJson("/api/models/install", { id: sourceId, root })
    .then((task) => {
      statusText(`${label} 已加入下载管理器 · ${task.phase}`);
      setStatus("模型安装已加入下载管理器", label);
      scheduleBaseReload();
    })
    .catch((error) => {
      button.disabled = false;
      statusText(`安装失败：${error.message}`);
      setStatus("模型安装失败", error.message);
    });
}

function installCustom(form, submit) {
  const root = form.querySelector("[name=root]").value;
  const pathInput = form.querySelector("[name=path]");
  const urlInput = form.querySelector("[name=url]");
  const shaInput = form.querySelector("[name=sha256]");
  const bytesInput = form.querySelector("[name=bytes]");
  const target = pathInput.value.trim();
  const url = urlInput.value.trim();
  if (target === "" || url === "") {
    statusText("请填写目标路径与下载地址");
    return;
  }
  submit.disabled = true;
  statusText("正在加入安装任务…");
  postJson("/api/models/install", {
    root,
    path: target,
    url,
    sha256: shaInput.value.trim(),
    bytes: bytesInput.value.trim(),
  })
    .then(() => {
      statusText("自定义模型已加入下载管理器");
      setStatus("模型安装已加入下载管理器", target);
      form.reset();
      scheduleBaseReload();
    })
    .catch((error) => {
      statusText(`安装失败：${error.message}`);
      setStatus("模型安装失败", error.message);
    })
    .finally(() => {
      submit.disabled = false;
    });
}

function installRepository(form, submit) {
  const root = form.querySelector("[name=root]").value;
  const provider = form.querySelector("[name=provider]").value;
  const repo = form.querySelector("[name=repo]").value.trim();
  const revision = form.querySelector("[name=revision]").value.trim();
  const repoFile = form.querySelector("[name=repoFile]").value.trim();
  const target = form.querySelector("[name=path]").value.trim();
  if (repo === "" || repoFile === "" || target === "") {
    statusText("请填写仓库、仓库文件路径与目标路径");
    return;
  }
  submit.disabled = true;
  statusText("正在加入仓库安装任务…");
  postJson("/api/models/install", { root, provider, repo, revision, repoFile, path: target })
    .then(() => {
      statusText("仓库模型已加入下载管理器");
      setStatus("仓库模型安装已加入下载管理器", repo);
      form.reset();
      scheduleBaseReload();
    })
    .catch((error) => {
      statusText(`安装失败：${error.message}`);
      setStatus("模型安装失败", error.message);
    })
    .finally(() => {
      submit.disabled = false;
    });
}

function rootField(roots, label = "目标模型目录") {
  const field = create("label", "field");
  field.append(create("span", "field-label", label));
  const select = create("select");
  select.name = "root";
  for (const root of roots) {
    const option = create("option", "", `${root.label}${root.available ? "" : " · 未找到"}`);
    option.value = root.id;
    option.disabled = !root.available;
    select.append(option);
  }
  field.append(select);
  return field;
}

export function installSource(source, requirement) {
  const otherRoot = roots().find(
    (root) => root.id !== requirement.root && source.installedByRoot?.[root.id] === true,
  );
  if (otherRoot !== undefined) {
    return `从${otherRoot.label}安装`;
  }
  return "下载模型";
}

export function buildRequirement(requirement, sources) {
  const row = create("div", "model-card-requirement");
  const copy = create("div", "model-card-requirement-info");
  copy.append(create("span", "model-card-requirement-role", `${requirement.role} · ${requirement.rootLabel}`));
  copy.append(create("code", "resource-path", requirement.path));
  const location =
    requirement.present && requirement.foundLabel !== ""
      ? `${requirement.foundLabel}：${requirement.foundDirectory}`
      : requirement.rootDirectory;
  if (location !== "") {
    copy.append(create("span", "resource-meta", location));
  }
  row.append(copy);

  row.append(
    requirement.present
      ? badge(requirement.directory === true ? "已安装 · 目录" : `已安装 · ${formatBytes(requirement.bytes)}`, "ready")
      : badge("缺失", "missing"),
  );

  if (!requirement.present) {
    if (!requirement.rootAvailable) {
      row.append(create("span", "hint", "模型目录未找到"));
      return row;
    }
    const source = requirement.sourceId === null ? null : sources.get(requirement.sourceId);
    if (source === undefined || source === null) {
      row.append(create("span", "hint", isAdmin() ? "没有可自动安装的来源" : "可导入模型文件"));
    } else if (!isAdmin()) {
      const request = makeButton("申请下载", "ghost tiny", async () => {
        request.disabled = true;
        request.textContent = "提交中…";
        try {
          await submitDownloadRequest({
            kind: "model",
            action: "model-install",
            payload: { id: source.id, root: requirement.root, label: source.label },
          });
          request.textContent = "已提交申请";
          statusText(`下载申请已提交：${source.label}`);
          setStatus("模型下载申请已提交", source.label);
        } catch (error) {
          request.disabled = false;
          request.textContent = "申请下载";
          statusText(error.message);
          setStatus("模型下载申请未提交", error.message);
        }
      });
      request.title = source.url;
      row.append(request);
    } else {
      const install = makeButton(
        installSource(source, requirement),
        "ghost tiny",
        () => installKnown(source.id, source.label, install, requirement.root),
      );
      install.title = source.url;
      row.append(install);
    }
    if (requirement.directory === true) {
      row.append(create("span", "hint", "OpenVINO 模型需要转换后的目录，使用 optimum-cli 生成后放入该位置"));
    }
  }
  return row;
}

function uploadModelFile({ root, relative, file, onProgress }) {
  const xhr = new XMLHttpRequest();
  const query = new URLSearchParams({ root, path: relative });
  xhr.open("POST", `/api/models/import-upload?${query.toString()}`);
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
