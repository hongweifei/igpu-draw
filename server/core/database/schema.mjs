// 数据库结构：所有表、索引与当前结构版本。
//
// 表结构变更通过 migrations.mjs 的补列与数据迁移完成，这里只声明目标结构。

export const SCHEMA_VERSION = 10;

export const SCHEMA = `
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
