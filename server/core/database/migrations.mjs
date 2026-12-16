// 数据库迁移：建表、补列、索引修正与默认数据初始化。
//
// 只处理结构与内置数据，不触碰业务数据内容；版本号高于服务支持范围时拒绝打开。

import { SCHEMA, SCHEMA_VERSION } from "./schema.mjs";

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

// 打开连接后执行全部迁移步骤，与旧版本保持相同的执行顺序。
export function migrate(database) {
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
}
