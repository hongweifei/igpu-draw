// 安装表单共用：来源识别、提交处理、上传与需求汇总。
import { postJson } from "../../core/api.js";
import { submitDownloadRequest } from "../../core/requests.js";
import { isAdmin } from "../../core/session.js";
import { el, setStatus } from "../../core/dom.js";
import { create, makeButton } from "../../core/ui.js";
import { formatBytes } from "../../core/format.js";
import { badge, roots, statusText } from "../shared.js";

export const MODEL_FILE_PATTERN = /\.(safetensors|ckpt|pt|pth|gguf|bin)$/i;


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

export function scheduleBaseReload() {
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

export function installCustom(form, submit) {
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

export function installRepository(form, submit) {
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

export function rootField(roots, label = "目标模型目录") {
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

function installSource(source, requirement) {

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

export function uploadModelFile({ root, relative, file, onProgress }) {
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
