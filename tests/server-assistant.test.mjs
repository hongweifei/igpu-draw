// 服务端助手工具测试：参数校验、内容库信息工具与账号范围隔离。
// 运行：node --test tests/server-assistant.test.mjs（使用独立临时 IGPU_DRAW_DATA）

import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const tempDir = await mkdtemp(path.join(os.tmpdir(), "igpu-draw-assistant-"));
process.env.IGPU_DRAW_DATA = tempDir;

const tools = await import("../server/assistant/tools/index.mjs");
const { validateArguments, parseArguments } = await import("../server/assistant/tools/validate.mjs");
const { buildSystemPrompt, cleanSnapshot } = await import("../server/assistant/prompt.mjs");
const { insertResult } = await import("../server/results/store.mjs");
const { closeDatabase } = await import("../server/core/database.mjs");
const { withScope } = await import("../server/core/scopes.mjs");

after(async () => {
  closeDatabase();
  await rm(tempDir, { recursive: true, force: true });
});

function fakeResult(overrides = {}) {
  const createdAt = overrides.createdAt ?? "2026-12-16T12:00:00.000Z";
  return {
    id: randomUUID(),
    nodeId: "local",
    createdAt,
    finishedAt: createdAt,
    durationMs: 1200,
    timings: {},
    channel: "npu",
    channelLabel: "VigenFlow",
    presetId: "flux2-klein-4b",
    presetLabel: "FLUX.2 Klein 4B",
    recipe: "flux2-klein-4b",
    mode: "generations",
    modeLabel: "文生图",
    prompt: "a cat on a windowsill",
    negativePrompt: "",
    width: 512,
    height: 512,
    steps: 4,
    cfgScale: 1,
    seed: 42,
    seedMode: "fixed",
    sampler: "",
    scheduler: "",
    batchSize: 1,
    strength: 0.5,
    referenceCount: 0,
    hasMask: false,
    loras: [],
    favorite: false,
    nsfw: false,
    private: false,
    images: [{ file: "image-0.png", mime: "image/png", width: 512, height: 512, bytes: 10, sha256: "a" }],
    videos: [],
    ...overrides,
  };
}

function libraryCall(args) {
  return {
    id: `call_${Math.random()}`,
    name: "library_search",
    arguments: JSON.stringify(args),
  };
}

function collectEvents() {
  const events = [];
  const send = (event, data) => events.push({ event, data });
  return { events, send };
}

test("tool registry exposes info and client tools with capability gates", () => {
  const all = tools.allTools(true, true).map((item) => item.function.name);
  for (const name of [
    "read", "web_search", "fetch_url", "library_search",
    "generate_image", "write_prompt", "set_model", "set_parameters",
    "manage_loras", "manage_references", "update_results", "delete_results",
    "use_result", "navigate",
  ]) {
    assert.ok(all.includes(name), `缺少工具 ${name}`);
  }
  const limited = tools.allTools(false, false).map((item) => item.function.name);
  assert.ok(!limited.includes("read"));
  assert.ok(!limited.includes("web_search"));
  assert.ok(!limited.includes("fetch_url"));
  assert.ok(limited.includes("library_search"));
  assert.ok(limited.includes("set_parameters"));
  assert.equal(tools.isServerTool("library_search", { webEnabled: false, readEnabled: false }), true);
  assert.equal(tools.isServerTool("read", { webEnabled: true, readEnabled: false }), false);
  assert.equal(tools.isServerTool("set_parameters", { webEnabled: true, readEnabled: true }), false);
});

test("schema validation rejects bad types, extra fields and empty parameter updates", () => {
  const setParams = tools.allTools(true, true)
    .map((item) => item.function)
    .find((item) => item.name === "set_parameters");
  assert.equal(validateArguments(setParams.parameters, { width: 1024, height: 1024 }).ok, true);
  assert.equal(validateArguments(setParams.parameters, { width: "1024" }).ok, false);
  assert.equal(validateArguments(setParams.parameters, { width: 512, unknown: true }).ok, false);
  assert.equal(validateArguments(setParams.parameters, {}).ok, false);
  assert.equal(validateArguments(setParams.parameters, { mode: "edit" }).ok, false);
  assert.equal(validateArguments(setParams.parameters, { steps: 1.5 }).ok, false);
  assert.equal(validateArguments(setParams.parameters, { seed: -1 }).ok, false);
  assert.deepEqual(parseArguments({ arguments: "" }), { ok: true, value: {} });
  assert.equal(parseArguments({ arguments: "{bad" }).ok, false);
  assert.equal(parseArguments({ arguments: "[1,2]" }).ok, false);
});

test("collectClientActions keeps validation errors visible and merges duplicates", () => {
  const actions = tools.collectClientActions([
    { id: "a", name: "set_parameters", arguments: JSON.stringify({ width: 1024, height: 1024 }) },
    { id: "b", name: "set_parameters", arguments: JSON.stringify({ width: 1024, height: 1024 }) },
    { id: "c", name: "set_parameters", arguments: "{bad" },
    { id: "d", name: "set_parameters", arguments: JSON.stringify({ width: "x" }) },
    { id: "e", name: "read", arguments: JSON.stringify({ path: "README.md" }) },
  ]);
  assert.equal(actions[0].label, "设置生成参数");
  assert.deepEqual(actions[0].arguments, { width: 1024, height: 1024 });
  assert.match(actions[2].error, /JSON/);
  assert.match(actions[3].error, /整数/);
  assert.match(actions[4].error, /不可用/);
  const merged = tools.mergeActions([actions[0]], [actions[1]]);
  assert.equal(merged.length, 1);
  const capped = tools.mergeActions(
    Array.from({ length: tools.MAX_CLIENT_ACTIONS }, (_, index) => ({
      id: `x${index}`,
      name: "set_parameters",
      label: "设置生成参数",
      arguments: { steps: index + 1 },
    })),
    [{ id: "overflow", name: "set_parameters", label: "设置生成参数", arguments: { steps: 100 } }],
  );
  assert.equal(capped.length, tools.MAX_CLIENT_ACTIONS + 1);
  assert.match(capped.at(-1).error, /最多执行/);
});

test("library_search only reads current account scope and supports filters", async () => {
  const aliceCat = fakeResult({ prompt: "alice cat portrait", favorite: true });
  const alicePrivate = fakeResult({ prompt: "alice private secret", private: true, createdAt: "2026-12-15T08:00:00.000Z" });
  const aliceOtherDay = fakeResult({ prompt: "alice mountain", createdAt: "2026-12-10T08:00:00.000Z", channel: "comfyui", channelLabel: "ComfyUI" });
  const bobCat = fakeResult({ prompt: "bob cat hidden" });
  insertResult(aliceCat, { userId: "alice", key: "alice" });
  insertResult(alicePrivate, { userId: "alice", key: "alice" });
  insertResult(aliceOtherDay, { userId: "alice", key: "alice" });
  insertResult(bobCat, { userId: "bob", key: "bob" });

  const shared = await withScope({ userId: "alice", key: "alice" }, async () => {
    const { events, send } = collectEvents();
    const search = await tools.executeServerTool(
      libraryCall({ query: "alice cat" }),
      send,
      { contextWindow: 32000 },
    );
    assert.equal(search.step.total, 1);
    assert.equal(search.payload.items[0].id, aliceCat.id);
    assert.equal(search.payload.items[0].favorite, true);
    assert.ok(events.some((item) => item.event === "library" && item.data.phase === "done"));

    const favorite = await tools.executeServerTool(
      libraryCall({ favorite_only: true }),
      () => {},
      { contextWindow: 32000 },
    );
    assert.deepEqual(favorite.payload.items.map((item) => item.id), [aliceCat.id]);

    const privateScope = await tools.executeServerTool(
      libraryCall({ scope: "private" }),
      () => {},
      { contextWindow: 32000 },
    );
    assert.deepEqual(privateScope.payload.items.map((item) => item.id), [alicePrivate.id]);

    const channel = await tools.executeServerTool(
      libraryCall({ channel: "comfyui" }),
      () => {},
      { contextWindow: 32000 },
    );
    assert.deepEqual(channel.payload.items.map((item) => item.id), [aliceOtherDay.id]);

    const dateRange = await tools.executeServerTool(
      libraryCall({ date_from: "2026-12-16T00:00:00.000Z", date_to: "2026-12-16T23:59:59.999Z" }),
      () => {},
      { contextWindow: 32000 },
    );
    assert.deepEqual(dateRange.payload.items.map((item) => item.id), [aliceCat.id]);

    const detail = await tools.executeServerTool(
      libraryCall({ result_id: alicePrivate.id }),
      () => {},
      { contextWindow: 32000 },
    );
    assert.equal(detail.payload.items[0].id, alicePrivate.id);

    return { bobId: bobCat.id };
  });

  await withScope({ userId: "alice", key: "alice" }, async () => {
    const foreign = await tools.executeServerTool(
      libraryCall({ result_id: shared.bobId }),
      () => {},
      { contextWindow: 32000 },
    );
    assert.match(foreign.payload.error, /不存在|不属于/);
    const all = await tools.executeServerTool(libraryCall({ limit: 20 }), () => {}, { contextWindow: 32000 });
    assert.ok(all.payload.items.every((item) => item.id !== shared.bobId));
  });

  await withScope({ userId: "bob", key: "bob" }, async () => {
    const search = await tools.executeServerTool(libraryCall({ query: "cat" }), () => {}, { contextWindow: 32000 });
    assert.deepEqual(search.payload.items.map((item) => item.id), [bobCat.id]);
  });
});

test("library_search reports invalid arguments and date ranges without throwing", async () => {
  const invalid = await tools.executeServerTool(
    libraryCall({ limit: 999 }),
    () => {},
    { contextWindow: 32000 },
  );
  assert.match(invalid.payload.error, /不能大于/);
  const badDate = await tools.executeServerTool(
    libraryCall({ date_from: "not-a-date" }),
    () => {},
    { contextWindow: 32000 },
  );
  assert.match(badDate.payload.error, /时间格式/);
  const reversed = await tools.executeServerTool(
    libraryCall({ date_from: "2026-12-17", date_to: "2026-12-16" }),
    () => {},
    { contextWindow: 32000 },
  );
  assert.match(reversed.payload.error, /不能晚于/);
  const before = await tools.executeServerTool(
    libraryCall({ date_from: "2026-02-30" }),
    () => {},
    { contextWindow: 32000 },
  );
  assert.match(before.payload.error, /日期不合法/);
});

test("read tool executes in-process and rejects bad parameters", async () => {
  const { events, send } = collectEvents();
  const result = await tools.executeServerTool(
    { id: "read_1", name: "read", arguments: JSON.stringify({ path: "package.json", limit: 5 }) },
    send,
    { contextWindow: 32000 },
  );
  assert.equal(result.step.kind, "text");
  assert.match(result.payload.content, /"name": "igpu-draw"/);
  assert.ok(events.some((item) => item.event === "read" && item.data.phase === "done"));
  const bad = await tools.executeServerTool(
    { id: "read_2", name: "read", arguments: JSON.stringify({ path: "package.json", extra: true }) },
    () => {},
    { contextWindow: 32000 },
  );
  assert.match(bad.payload.error, /不支持/);
});

test("snapshot sanitizer bounds input and prompt includes current time and ids", () => {
  const snapshot = cleanSnapshot({
    preset: {
      id: "flux2-klein-4b",
      label: "FLUX.2 Klein 4B",
      channel: "npu",
      channelLabel: "VigenFlow",
      width: 512,
      height: 512,
      sizeMultiple: 16,
      fixedBatch: true,
      referenceLimit: 4,
      loraLimit: 2,
      extra: "drop",
    },
    presets: Array.from({ length: 80 }, (_, index) => ({
      id: `p${index}`,
      label: `Preset ${index}`,
      channel: "npu",
    })),
    params: { prompt: "x".repeat(5000), width: 512, height: 512, seed: 42, seedMode: "fixed", count: 1 },
    loras: {
      limit: 2,
      selected: [{ id: "lora-a", label: "Lora A", trigger: "abc", weight: 0.8 }],
      available: Array.from({ length: 200 }, (_, index) => ({ id: `l${index}`, label: `L${index}`, trigger: "" })),
    },
    library: { scope: "private", total: 12 },
  });
  assert.equal(snapshot.presets.length, 60);
  assert.equal(snapshot.params.prompt.length, 2000);
  assert.equal(snapshot.loras.available.length, 120);
  assert.equal(snapshot.preset.extra, undefined);
  assert.equal(snapshot.preset.loraLimit, 2);
  const prompt = buildSystemPrompt({
    snapshot,
    media: { images: 1, videos: 0 },
    expectedMedia: 1,
    input: { text: true, image: true, video: false },
    style: "natural",
    webEnabled: true,
    readEnabled: true,
    now: new Date(2026, 11, 17, 9, 30),
  });
  assert.match(prompt, /2026-12-17 09:30/);
  assert.match(prompt, /library_search/);
  assert.match(prompt, /delete_results/);
  assert.match(prompt, /flux2-klein-4b/);
  assert.match(prompt, /lora-a/);
  assert.match(prompt, /当前账号/);
  assert.match(prompt, /中文/);
});
