// 侧栏行模型(T8 生产,T9 消费):把记录快照与活终端表合成 ProjectRow / SessionRow。
// 行形状逐字照 tasks/T9.md 的两个 typedef(依 T8 契约函数节授权提取),不得改形状。
// 纯函数:不 import "herdr";标题权威在此落地;
// 孤儿记录(projectId 已不存在)不进视图(T8 契约)。

import { identityOf } from "./observer.js";

/**
 * tasks/T9.md 的 ProjectRow(逐字)。
 * @typedef {Object} ProjectRow
 * @property {string} id
 * @property {string} name
 * @property {string} color
 * @property {number} count
 * @property {string | null} status
 */

/**
 * tasks/T9.md 的 SessionRow(逐字)。
 * 标题权威:记录 titleNamed 为真 → 用记录 title;否则用该 tab 的活 agent 标题
 * (terminals()[].title);既无改名又无活 agent 时退回记录 title。
 * 已退出记录(I3)不借活终端:一律用记录自己的 title(同终端后来起新 agent 不得镜像标题)。
 * @typedef {Object} SessionRow
 * @property {string} id
 * @property {string} title
 * @property {string | null} agentId
 * @property {string | null} icon
 * @property {boolean} tint
 * @property {string | null} branch
 * @property {boolean} worktree
 * @property {'live' | 'exited'} state
 * @property {'working' | 'blocked' | 'done' | 'idle' | null} status
 */

// 项目头像色板:与出厂 spaces 部件同一组主题色名,按添加顺序循环分配(纯函数可判定)
const PROJECT_COLORS = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];

/** 记录的最近活动代理:记录没有退出时间,排序用它代替(brief 第 48 条「已退出按退出时间倒序」取最近代理)。 */
function recentStamp(record) {
  return String(record.lastOpenedAt ?? record.activityAt ?? record.createdAt ?? "");
}

/** 记录对应的活终端条目:认领命中优先,其次 terminalId 命中;都没有返回 null。 */
function matchTab(tabs, record) {
  for (const tab of tabs.values()) {
    if (!tab) continue;
    if (tab.claimedSessionId === record.id) return tab;
    if (typeof record.terminalId === "string" && record.terminalId !== "" && tab.terminal === record.terminalId) {
      return tab;
    }
  }
  return null;
}

/**
 * 用途:把记录快照与活终端表合成侧栏要的行模型。
 * 怎么用:纯函数;标题权威在此落地(见 SessionRow 注释,逐字规则);
 * 行排序按 brief 第 48 条:活会话在前(按创建/最近活动),已退出在后(按最近代理倒序)。
 * 出错时:不抛;孤儿记录不进视图。
 * @param {Array<object>} records  CLI `session list` 的 {sessions}
 * @param {Array<object>} projects CLI `project list` 的 {projects}
 * @param {Map<string, import('./observer.js').LiveTab>} tabs
 * @returns {{projects: ProjectRow[], sessions: Map<string, SessionRow[]>}}
 */
export function view(records, projects, tabs) {
  const rowsByProject = new Map();
  const projectRows = [];
  const recordList = Array.isArray(records) ? records : [];
  const projectList = Array.isArray(projects) ? projects : [];
  const knownProjects = new Set(projectList.map((p) => (p && typeof p.id === "string" ? p.id : "")));
  for (let index = 0; index < projectList.length; index++) {
    const project = projectList[index];
    if (!project || typeof project.id !== "string") continue;
    rowsByProject.set(project.id, []);
    projectRows.push({
      id: project.id,
      name: typeof project.name === "string" ? project.name : "",
      color: PROJECT_COLORS[index % PROJECT_COLORS.length],
      count: 0,
      status: null
    });
  }

  const entriesByProject = new Map();
  for (const record of recordList) {
    if (!record || typeof record.id !== "string" || !knownProjects.has(record.projectId)) continue; // 孤儿记录不进视图
    const bucket = rowsByProject.get(record.projectId);
    if (!bucket) continue;
    // 已退出记录不借壳(I3):set-state exited 不清 terminalId,同终端后来起新 agent 时,
    // 继续按 terminalId 借活 tab 的标题/status/branch 会镜像出「已退出却亮 working、标题与活行重复」
    // 的幽灵行。活 tab 的标题/status/branch 只借给 state==='live' 且匹配(claim 或 terminalId)的记录;
    // exited 一律用记录自己的 title 与「已退出」态(status/branch 置空)。续接场景不受影响:
    // 认领后记录先 set-state live 再进视图。
    const exited = record.state === "exited";
    const tab = exited ? null : matchTab(tabs, record);
    const agentId = record.agentId ?? null;
    // 标题权威(逐字):titleNamed 为真 → 记录 title;否则活 agent 标题(tab 存在且身份与记录一致);
    // 都没有 → 记录 title。shell 记录没有「活 agent 标题」,用记录 title(「shell」)。
    const agentLive = agentId !== null && tab !== null && identityOf(tab) === agentId;
    const title =
      exited || record.titleNamed === true
        ? String(record.title ?? "")
        : agentLive && typeof tab.title === "string" && tab.title !== ""
          ? tab.title
          : String(record.title ?? "");
    const row = /** @type {SessionRow} */ ({
      id: record.id,
      title,
      agentId,
      // 品牌图标随包在 mods/projects/icons/<agentId>.svg,全彩(tint false);
      // 缺文件的兜底(未知 agent 首字母方块、shell 的「›_」)由 T9 渲染侧处理
      icon: agentId !== null ? `mods/projects/icons/${agentId}.svg` : null,
      tint: false,
      branch: tab !== null && typeof tab.branch === "string" ? tab.branch : null,
      worktree: record.worktree != null,
      state: record.state === "exited" ? "exited" : "live",
      status: tab !== null ? (tab.status ?? null) : null
    });
    bucket.push(row);
    const entries = entriesByProject.get(record.projectId) ?? [];
    entries.push({ record, row });
    entriesByProject.set(record.projectId, entries);
  }

  // 项目聚合:会话数 + 最紧急状态点(herdr 语义:blocked > done > working > idle)
  const URGENCY = ["blocked", "done", "working", "idle"];
  for (const projectRow of projectRows) {
    const bucket = rowsByProject.get(projectRow.id) ?? [];
    projectRow.count = bucket.length;
    projectRow.status = URGENCY.find((state) => bucket.some((row) => row.status === state)) ?? null;
    // 排序(brief 第 48 条):活在前(最近活动倒序),已退出在后(最近代理倒序)
    const entries = entriesByProject.get(projectRow.id) ?? [];
    entries.sort((left, right) => {
      const liveLeft = left.row.state === "live" ? 0 : 1;
      const liveRight = right.row.state === "live" ? 0 : 1;
      if (liveLeft !== liveRight) return liveLeft - liveRight;
      return recentStamp(right.record).localeCompare(recentStamp(left.record));
    });
    rowsByProject.set(projectRow.id, entries.map((entry) => entry.row));
  }

  return { projects: projectRows, sessions: rowsByProject };
}
