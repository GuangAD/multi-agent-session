-- Soloport store · SQLite schema 设计稿(v1,2026-12-08)
-- 对应 Phase 1;字段与 cli/src/store/load.ts 的 JSON 形状逐字段对齐,迁移对拍以此为基准。
-- 原则:NULL = 「字段未设置」(与 JSON 中 undefined 缺省同义);时间戳保持 ISO TEXT(字典序=时间序)。

PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 2000;
PRAGMA foreign_keys = ON;

-- ───────────────────────── projects ─────────────────────────

CREATE TABLE projects (
  id        TEXT PRIMARY KEY,                 -- UUID(CLI 生成)
  path      TEXT NOT NULL,                    -- 项目目录绝对路径
  name      TEXT NOT NULL DEFAULT '',         -- 显示名(normalize 缺省空串)
  space_id  TEXT                              -- herdr space 指针;NULL = 未设置
);

-- project add 按路径查重;resolveSpace 按路径反查
CREATE UNIQUE INDEX idx_projects_path ON projects(path);

-- ───────────────────────── sessions ─────────────────────────

CREATE TABLE sessions (
  id                   TEXT PRIMARY KEY,       -- UUID(CLI 生成)
  project_id           TEXT NOT NULL REFERENCES projects(id),
  agent_id             TEXT,                   -- NULL = shell 会话(J-014);否则为归一后的插件 id
  title                TEXT NOT NULL DEFAULT '',
  title_named          INTEGER,                -- 用户手动改过名:1 是 / 0 否;NULL = 未设置(旧记录)
  external_title       TEXT,                   -- agent 侧标题(回填写回)
  created_at           TEXT NOT NULL,          -- ISO 字符串,与 JSON 同形
  last_opened_at       TEXT,                   -- 最近一次打开
  activity_at          TEXT,                   -- 回填新鲜度判定 + 视图排序后备
  origin               TEXT NOT NULL DEFAULT 'created'
                       CHECK (origin IN ('created', 'imported', 'adopted')),
  external_session_id  TEXT,                   -- agent 侧会话 id(续接原料,J-007)
  state                TEXT NOT NULL DEFAULT 'live'
                       CHECK (state IN ('live', 'exited')),
  terminal_id          TEXT,                   -- 认领绑定的 herdr 终端地址
  worktree_path        TEXT,                   -- worktree 三项:三者同有同无(归一保证)
  worktree_branch      TEXT,
  worktree_base_branch TEXT
);

-- session list:默认 created_at 倒序(byCreatedDesc);同项目过滤走复合索引
CREATE INDEX idx_sessions_created ON sessions(created_at DESC, id);
CREATE INDEX idx_sessions_project_created ON sessions(project_id, created_at DESC, id);
-- record claim / liveHolds 按终端反查
CREATE INDEX idx_sessions_terminal ON sessions(terminal_id) WHERE terminal_id IS NOT NULL;
-- 回填按 external_session_id 去重/认领
CREATE INDEX idx_sessions_external ON sessions(external_session_id) WHERE external_session_id IS NOT NULL;
-- worktree 占用检查(项目内 branch 是否被既有 worktree 会话占用)
CREATE INDEX idx_sessions_worktree ON sessions(project_id, worktree_path) WHERE worktree_path IS NOT NULL;

-- ───────────────────────── settings ─────────────────────────
-- 裁决(2026-12-08):settings 不入库,保持独立 JSON 文件(settings.json,与 store 同目录)。
-- 理由:配置型小状态、读写极低频、与「记录」性质不同;独立文件便于查看与备份。
-- store.sqlite 只承载 projects / sessions 两张记录表。
-- 迁移时:store.json 的 settings 对象拆出 → 写入 settings.json(现有两键:
-- 'defaultAgentId'(string)、'closePromptDismissed'(boolean),逐字段搬运)。

PRAGMA user_version = 1;
