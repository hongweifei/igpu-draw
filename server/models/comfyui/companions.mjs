// 组件接入建议：查找所选模型文件所属的 ComfyUI 工作流模板，并列出同模板的
// CLIP、VAE 与 LoRA 文件，供“从模型文件接入”表单自动匹配。

import { findModelInRoot, rootById, safeModelPath } from "../roots.mjs";
import { MODEL_PROFILES } from "../model-profiles.mjs";
import { sourceForPath } from "../sources.mjs";
import { comfyuiHomeForRoot, lowerType } from "./paths.mjs";
import { readTemplateSource } from "./templates.mjs";

function companionView(root, model, sourceId = null) {
  const found = findModelInRoot(root, model.relative);
  return {
    relative: model.relative,
    loader: model.relative.split("/").slice(1).join("/"),
    name: model.name,
    directory: lowerType(model.directory),
    installed: found !== null,
    installedPath: found?.file ?? "",
    sourceId: sourceId ?? sourceForPath(model.relative)?.id ?? null,
  };
}

function profileGroups(root, target) {
  const groups = [];
  for (const profile of MODEL_PROFILES) {
    if (!profile.pattern.test(target)) {
      continue;
    }
    const models = profile.companions.map((item) =>
      companionView(root, {
        relative: item.relative,
        name: item.name,
        directory: item.directory,
      }, item.sourceId ?? null));
    const roleView = (role) => {
      const index = profile.companions.findIndex((item) => item.role === role);
      return index === -1 ? null : models[index];
    };
    groups.push({
      title: profile.title,
      tutorialUrl: profile.tutorialUrl ?? null,
      models,
      clip: roleView("CLIP"),
      clip2: roleView("CLIP2"),
      vae: roleView("VAE"),
      loras: [],
      defaults: profile.defaults,
      textWorkflow: profile.workflow,
      referenceWorkflow: profile.referenceWorkflow,
      inpaintWorkflow: profile.inpaintWorkflow,
      guide: profile.guide ?? null,
      ready: models.every((item) => item.installed),
    });
  }
  return groups;
}

export function comfyuiCompanions(relative) {
  const root = rootById("comfyui");
  const { relative: target } = safeModelPath(root, relative, { allowLora: true });
  const home = comfyuiHomeForRoot(root);
  if (home === null) {
    return { relative: target, groups: [] };
  }
  const source = readTemplateSource(home);
  const groups = profileGroups(root, target);
  for (const template of source.templates) {
    if (!template.models.some((model) => model.relative === target)) {
      continue;
    }
    const models = template.models.map((model) => companionView(root, model));
    const clips = models.filter((model) => ["text_encoders", "clip"].includes(model.directory));
    const vaes = models.filter((model) => model.directory === "vae");
    const loras = models.filter((model) => model.directory === "loras");
    const clip = clips[0] ?? null;
    const clip2 = clips[1] ?? null;
    const vae = vaes[0] ?? null;
    groups.push({
      title: template.title,
      tutorialUrl: template.tutorialUrl,
      models,
      clip,
      clip2,
      vae,
      loras,
      defaults: template.defaults ?? {},
      textWorkflow: template.textWorkflow ?? null,
      ready: clip !== null && vae !== null && clip.installed && vae.installed,
    });
  }
  return { relative: target, groups };
}
