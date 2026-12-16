// 本地数据库：账号、配置、工作流、生成结果、下载历史与 LoRA 元数据。
//
// 使用 Node 内置的 node:sqlite。所有连接与查询都是同步的，单进程服务直接
// 在一个连接上执行；写入透过事务保证原子性。图片、视频、模型权重与 LoRA
// 文件仍保存在文件系统，数据库只保存索引与元数据。

import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DB_PATH } from "./paths.mjs";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    password_salt TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL DEFAULT 'member',
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS documents (
    scope_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    ordinal INTEGER NOT NULL DEFAULT 0,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (scope_id, kind, name)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS documents_kind ON documents(scope_id, kind, ordinal);

  CREATE TABLE IF NOT EXISTS machine_settings (
    key TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS results (
    id TEXT PRIMARY KEY,
    scope_id TEXT NOT NULL,
    node_id TEXT NOT NULL DEFAULT 'local',
    created_at TEXT NOT NULL,
    finished_at TEXT NOT NULL,
    duration_ms INTEGER NOT NULL,
    timings TEXT NOT NULL DEFAULT '{}',
    channel TEXT NOT NULL,
    channel_label TEXT NOT NULL,
    preset_id TEXT NOT NULL,
    preset_label TEXT NOT NULL,
    recipe TEXT NOT NULL,
    mode TEXT NOT NULL,
    mode_label TEXT NOT NULL,
    prompt TEXT NOT NULL,
    negative_prompt TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    steps INTEGER NOT NULL,
    cfg_scale REAL NOT NULL,
    seed INTEGER NOT NULL,
    seed_mode TEXT NOT NULL,
    sampler TEXT NOT NULL,
    scheduler TEXT NOT NULL,
    batch_size INTEGER NOT NULL,
    strength REAL NOT NULL,
    reference_count INTEGER NOT NULL,
    has_mask INTEGER NOT NULL,
    loras TEXT NOT NULL,
    favorite INTEGER NOT NULL,
    nsfw INTEGER NOT NULL,
    private INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS results_scope_created ON results(scope_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS result_media (
    result_id TEXT NOT NULL REFERENCES results(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    position INTEGER NOT NULL,
    file TEXT NOT NULL,
    mime TEXT NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    PRIMARY KEY (result_id, kind, position)
  ) STRICT;

  CREATE TABLE IF NOT EXISTS downloads (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    subject TEXT NOT NULL,
    label TEXT NOT NULL,
    source TEXT NOT NULL,
    target TEXT NOT NULL,
    detail TEXT NOT NULL,
    phase TEXT NOT NULL,
    status TEXT NOT NULL,
    received INTEGER NOT NULL,
    total INTEGER NOT NULL,
    error TEXT,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER,
    meta TEXT NOT NULL,
    retry TEXT,
    result TEXT,
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX IF NOT EXISTS downloads_created ON downloads(created_at DESC);

  CREATE TABLE IF NOT EXISTS lora_metadata (
    path TEXT PRIMARY KEY,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE IF NOT EXISTS gateway_keys (
    id TEXT PRIMARY KEY,
    key_hash TEXT NOT NULL UNIQUE,
    token TEXT NOT NULL DEFAULT '',
    scope_id TEXT NOT NULL,
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  ) STRICT;

  CREATE TABLE IF NOT EXISTS node_grants (
    node_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (node_id, user_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS node_grants_user ON node_grants(user_id, node_id);

  CREATE TABLE IF NOT EXISTS download_requests (
    id TEXT PRIMARY KEY,
    scope_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    action TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL,
    payload TEXT NOT NULL,
    status TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    task_id TEXT,
    error TEXT,
    created_at INTEGER NOT NULL,
    decided_at INTEGER,
    decided_by TEXT
  ) STRICT;
  CREATE INDEX IF NOT EXISTS download_requests_scope_status ON download_requests(scope_id, status, created_at DESC);
  CREATE INDEX IF NOT EXISTS download_requests_status_created ON download_requests(status, created_at DESC);
  CREATE INDEX IF NOT EXISTS gateway_keys_scope ON gateway_keys(scope_id, created_at);

  CREATE TABLE IF NOT EXISTS gateway_route_stats (
    scope_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    route_id TEXT NOT NULL,
    node_id TEXT NOT NULL DEFAULT '',
    requests INTEGER NOT NULL DEFAULT 0,
    successes INTEGER NOT NULL DEFAULT 0,
    failures INTEGER NOT NULL DEFAULT 0,
    total_ms INTEGER NOT NULL DEFAULT 0,
    last_ms INTEGER NOT NULL DEFAULT 0,
    prompt_tokens INTEGER NOT NULL DEFAULT 0,
    completion_tokens INTEGER NOT NULL DEFAULT 0,
    total_tokens INTEGER NOT NULL DEFAULT 0,
    media_count INTEGER NOT NULL DEFAULT 0,
    last_ok INTEGER NOT NULL DEFAULT 1,
    last_error TEXT,
    last_used_at INTEGER NOT NULL,
    PRIMARY KEY (scope_id, route_id)
  ) STRICT;
  CREATE TABLE IF NOT EXISTS resource_files (
    root_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    path TEXT NOT NULL,
    category TEXT NOT NULL,
    extra INTEGER NOT NULL,
    source_directory TEXT NOT NULL,
    bytes INTEGER NOT NULL,
    modified_ms INTEGER NOT NULL,
    format TEXT NOT NULL,
    metadata TEXT NOT NULL,
    scanned_at INTEGER NOT NULL,
    PRIMARY KEY (root_id, path)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS resource_files_kind_root_nocase ON resource_files(kind, root_id, path COLLATE NOCASE);
  CREATE INDEX IF NOT EXISTS resource_files_kind_category_nocase ON resource_files(kind, root_id, category, path COLLATE NOCASE);

  CREATE TABLE IF NOT EXISTS resource_scans (
    kind TEXT NOT NULL,
    key TEXT NOT NULL,
    scanned_at INTEGER NOT NULL,
    PRIMARY KEY (kind, key)
  ) STRICT;
`;

const SCHEMA_VERSION = 10;
let connection = null;
let transactionDepth = 0;

function ensureDefaultUser(database) {
  const row = database.prepare("SELECT COUNT(*) AS count FROM users").get();
  if (row.count > 0) {
    return;
  }
  const now = Date.now();
  database.prepare(
    "INSERT INTO users (id, name, name_key, password_salt, password_hash, role, disabled, created_at) VALUES (?, ?, ?, '', '', 'admin', 0, ?)",
  ).run("local", "本地用户", "本地用户", now);
}

function ensureGatewayStatsColumns(database) {
  const columns = database.prepare("PRAGMA table_info(gateway_route_stats)").all();
  const additions = [
    ["node_id", "TEXT NOT NULL DEFAULT ''"],
    ["prompt_tokens", "INTEGER NOT NULL DEFAULT 0"],
    ["completion_tokens", "INTEGER NOT NULL DEFAULT 0"],
    ["total_tokens", "INTEGER NOT NULL DEFAULT 0"],
    ["media_count", "INTEGER NOT NULL DEFAULT 0"],
  ];
  for (const [name, definition] of additions) {
    if (!columns.some((column) => column.name === name)) {
      database.exec(`ALTER TABLE gateway_route_stats ADD COLUMN ${name} ${definition}`);
    }
  }
  database.exec("CREATE INDEX IF NOT EXISTS gateway_route_stats_node ON gateway_route_stats(scope_id, node_id)");
}

function ensureGatewayKeyColumns(database) {
  const columns = database.prepare("PRAGMA table_info(gateway_keys)").all();
  if (!columns.some((column) => column.name === "token")) {
    database.exec("ALTER TABLE gateway_keys ADD COLUMN token TEXT NOT NULL DEFAULT ''");
  }
}

function ensureAccountColumns(database) {
  const columns = database.prepare("PRAGMA table_info(users)").all();
  if (!columns.some((column) => column.name === "role")) {
    database.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'member'");
  }
  if (!columns.some((column) => column.name === "disabled")) {
    database.exec("ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0");
  }
  const admins = database.prepare(
    "SELECT COUNT(*) AS count FROM users WHERE role = 'admin'",
  ).get();
  if (admins.count === 0) {
    const target = database.prepare(
      "SELECT id FROM users ORDER BY disabled, created_at, rowid LIMIT 1",
    ).get();
    if (target !== undefined) {
      database.prepare(
        "UPDATE users SET role = 'admin', disabled = 0 WHERE id = ?",
      ).run(target.id);
    }
  }
}

function ensureMachineDocuments(database) {
  const placeholders = "'custom-model', 'workflow'";
  const rows = database.prepare(`
    SELECT kind, name, ordinal, data, updated_at
    FROM documents
    WHERE kind IN (${placeholders}) AND scope_id <> '@machine'
    ORDER BY updated_at, rowid
  `).all();
  if (rows.length === 0) {
    return;
  }
  const insert = database.prepare(`
    INSERT OR IGNORE INTO documents (scope_id, kind, name, ordinal, data, updated_at)
    VALUES ('@machine', ?, ?, ?, ?, ?)
  `);
  for (const row of rows) {
    insert.run(row.kind, row.name, row.ordinal, row.data, row.updated_at);
  }
  database.prepare(`DELETE FROM documents WHERE kind IN (${placeholders}) AND scope_id <> '@machine'`).run();
}

function open() {
  if (connection !== null) {
    return connection;
  }
  mkdirSync(path.dirname(DB_PATH), { recursive: true });
  const database = new DatabaseSync(DB_PATH);
  const version = database.prepare("PRAGMA user_version").get().user_version;
  if (version > SCHEMA_VERSION) {
    throw new Error(`数据库版本 ${version} 高于当前服务支持的版本 ${SCHEMA_VERSION}`);
  }
  if (version < 2) {
    database.exec(`
      DROP INDEX IF EXISTS resource_files_kind_root;
      DROP INDEX IF EXISTS resource_files_kind_category;
      DROP INDEX IF EXISTS resource_files_search;
    `);
  }
  database.exec("PRAGMA journal_mode = WAL");
  database.exec("PRAGMA synchronous = NORMAL");
  database.exec("PRAGMA foreign_keys = ON");
  database.exec("PRAGMA busy_timeout = 5000");
  database.exec(SCHEMA);
  const resultColumns = database.prepare("PRAGMA table_info(results)").all();
  if (!resultColumns.some((column) => column.name === "timings")) {
    database.exec("ALTER TABLE results ADD COLUMN timings TEXT NOT NULL DEFAULT '{}'");
  }
  if (!resultColumns.some((column) => column.name === "node_id")) {
    database.exec("ALTER TABLE results ADD COLUMN node_id TEXT NOT NULL DEFAULT 'local'");
  }
  database.exec(`
    CREATE INDEX IF NOT EXISTS results_scope_node_created
    ON results(scope_id, node_id, created_at DESC)
  `);
  ensureGatewayKeyColumns(database);
  ensureGatewayStatsColumns(database);
  ensureAccountColumns(database);
  ensureDefaultUser(database);
  ensureMachineDocuments(database);
  database.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  connection = database;
  return connection;
}

export function db() {
  return open();
}

export function transaction(operation) {
  const database = open();
  if (transactionDepth > 0) {
    return operation(database);
  }
  transactionDepth += 1;
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = operation(database);
    database.exec("COMMIT");
    return result;
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  } finally {
    transactionDepth -= 1;
  }
}
