// 观测器(T8):把 herdr 的活终端事实翻译成应用记录的采样归并与动作队列。
// 本文件是纯函数集合:不 import "herdr",入参是 panes()/terminals()/spaces() 的原样返回值,
// 出错不抛、缺字段的条目跳过(T8 契约函数节)。状态机与重试在 main.js 的泵里。
// 唯一例外:经 ./cli.js 复用 normalizeAgentId(cli.js 自持 herdr 依赖,归一函数本身是纯函数)。
//
// 身份判定(逐 tab,取第一个 pane;契约逐字,落地在 identityOf):
//   app 非空 → agent = app;program.agent 为真 → agent = programKey;其余记 shell(agentId = null)。
//   归一(C1 修复轮裁决):结果过 normalizeAgentId——herdr 的 OSC app 上报串与 CLI 插件 id 在
//   claude/antigravity/kimi 上不一致(claude-code/agy/kimi-code),写记录 agentId 与 adopt 判断前
//   一律先归一;未知 app 原样保留(允许启动,不导入/续接)。
//   LiveTab 形状没有 agent 位(spec.md「不得改形状」),collectTabs 在 program.agent 为假时
//   把 programKey/programName 置空串,让「program.agent 为真 → agent = programKey」在纯函数里可算。

import { normalizeAgentId } from "./cli.js";

export const SAMPLE_MS = 1000;        // 采样周期
export const EXIT_GRACE_MS = 4000;    // 「已退出」宽限,契约定死 3–5 秒之间取值
export const COMMAND_RETRIES = 3;     // 连续失败轮数上限,超过降级只读
export const CREATE_MATCH_MS = 10000; // 新建记录等待 bind-terminal 落上的认领窗口(防重复建记录)

/**
 * 观测器视图模型(spec.md 数据结构节,形状不得改)。
 * @typedef {Object} LiveTab
 * @property {string} tab
 * @property {string} terminal
 * @property {string} title
 * @property {string} cwd
 * @property {string | null} branch
 * @property {string | null} app
 * @property {string} programKey   仅当 program.agent 为真时取 program.key,否则空串(见文件头)
 * @property {string} programName  同上
 * @property {'' | 'working' | 'blocked' | 'done' | 'idle' | null} status
 * @property {string} [claimedSessionId]  terminals()[].labels["soloport.session"],命中即复用记录
 */

/**
 * @typedef {{
 *   kind: 'create', tab: LiveTab
 * } | {
 *   kind: 'adopt', tab: LiveTab, sessionId: string
 * } | {
 *   kind: 'exit', sessionId: string
 * } | {
 *   kind: 'move', sessionId: string, projectId: string
 * } | {
 *   kind: 'newProject', path: string
 * }} TabAction
 */

/** @returns {'' | 'working' | 'blocked' | 'done' | 'idle' | null} */
function statusOf(value) {
  return value === "working" || value === "blocked" || value === "done" || value === "idle" ? value : null;
}

/** program.agent 为真才有 programKey/programName(见文件头身份判定);缺表给空串。 */
function programFields(program) {
  const agent = program != null && program.agent === true;
  return {
    programKey: agent && typeof program.key === "string" ? program.key : "",
    programName: agent && typeof program.name === "string" ? program.name : ""
  };
}

/** 读终端 labels 里的续接认领标签;无则 undefined。 */
function claimOf(terminal) {
  const value = terminal && terminal.labels ? terminal.labels["soloport.session"] : undefined;
  return typeof value === "string" && value !== "" ? value : undefined;
}

/**
 * 身份判定(契约逐字):app 非空 → app;否则 programKey 非空(agent 才非空)→ programKey;否则 shell。
 * 归一(C1):结果过 normalizeAgentId,使写记录的 agentId、adopt/match 判断与 CLI 插件 id 同一体系;
 * 全部调用点(写 create/adopt、比 records.agentId、视图标题门)因此拿到的是归一后的身份。
 */
export function identityOf(tab) {
  if (!tab) return null;
  return normalizeAgentId(tab.app, tab.programKey);
}

/**
 * park 哨兵条目(I2):collectTabs 对 park 终端的补条目——pane 已消失,cwd 拿不到恒为空串。
 * 只承担「不误判退出」与认领/身份解析,不是新会话:不出 newProject/create(park 期间不得标已退出)。
 */
function isParkSentinel(tab) {
  return !(typeof tab.cwd === "string" && tab.cwd !== "");
}

/**
 * 用途:把一次采样结果归并成「tab → LiveTab」,并联 panes 与 terminals。
 * 怎么用:纯函数;同 tab 多个 pane 取第一个有终端的 pane(分屏时会话取第一个 pane,brief 第 28 条);
 * park 的终端不在 panes() 但在 terminals()(labels["herdr.tab"] 还在):补一条存活条目,
 * 只承担「不被误判退出」与认领解析,cwd/title 拿不到就置空 —— 不变量「park 掉的会话不被标已退出」。
 * 出错时:不抛;缺字段的条目跳过。
 * @param {unknown[]} panesList
 * @param {unknown[]} terminalsList
 * @param {unknown[]} spacesList  观测器单机(spec 非目标:不做多机器),此参数按契约签名保留
 * @returns {Map<string, LiveTab>}
 */
export function collectTabs(panesList, terminalsList, spacesList) {
  void spacesList;
  const byTab = new Map();
  const panes = Array.isArray(panesList) ? panesList : [];
  const terminals = Array.isArray(terminalsList) ? terminalsList : [];
  const liveByAddress = new Map();
  for (const t of terminals) {
    if (t && typeof t.address === "string" && t.address !== "") liveByAddress.set(t.address, t);
  }
  const seenTerminals = new Set();
  for (const p of panes) {
    if (!p || typeof p.tab !== "string" || p.tab === "") continue;
    if (typeof p.terminal !== "string" || p.terminal === "") continue; // mod pane 等无终端条目
    if (typeof p.cwd !== "string" || p.cwd === "") continue;          // 缺 cwd 的条目跳过
    if (byTab.has(p.tab)) continue;                                    // 同 tab 取第一个 pane
    seenTerminals.add(p.terminal);
    const terminal = liveByAddress.get(p.terminal);
    const claimed = claimOf(terminal);
    byTab.set(p.tab, {
      tab: p.tab,
      terminal: p.terminal,
      title: typeof p.title === "string" ? p.title : "",
      cwd: p.cwd,
      branch: typeof p.branch === "string" ? p.branch : null,
      app: typeof p.app === "string" ? p.app : null,
      ...programFields(p.program),
      status: statusOf(p.status),
      ...(claimed !== undefined ? { claimedSessionId: claimed } : {})
    });
  }
  // park 侧补条目:进程还活着(state "live")、labels 里还有 herdr.tab;pane 已不在
  for (const t of terminals) {
    if (!t || t.state !== "live" || typeof t.address !== "string" || t.address === "") continue;
    if (seenTerminals.has(t.address)) continue;
    const tabId = t.labels && typeof t.labels["herdr.tab"] === "string" ? t.labels["herdr.tab"] : "";
    if (tabId === "" || byTab.has(tabId)) continue; // 无标签(非本应用开的)或缺字段:跳过
    const claimed = claimOf(t);
    byTab.set(tabId, {
      tab: tabId,
      terminal: t.address,
      title: typeof t.name === "string" ? t.name : "",
      cwd: "",
      branch: null,
      app: typeof t.report === "string" && t.report !== "" ? t.report : null,
      ...programFields(t.program),
      status: statusOf(t.status),
      ...(claimed !== undefined ? { claimedSessionId: claimed } : {})
    });
  }
  return byTab;
}

/** 项目路径比较键:反斜杠归一成正斜杠、去尾斜杠;盘符路径(Windows)折叠大小写,与 CLI 侧同规则。 */
function pathKey(path) {
  const unified = String(path).replace(/\\/g, "/").replace(/\/+$/, "") || "/";
  return /^[a-z]:\//i.test(unified) ? unified.toLowerCase() : unified;
}

/**
 * cwd → 已登记项目:精确命中项目目录,或命中其 worktree 目录(<项目>/.worktree/<名称>/…,
 * worktree 会话的 cwd 在工作副本里,归属仍是主项目);都不中返回 null(项目外)。
 * @param {string} cwd
 * @param {Array<{id: string, path: string, name: string}>} projects
 * @returns {{id: string, path: string, name: string} | null}
 */
export function matchProject(cwd, projects) {
  if (typeof cwd !== "string" || cwd === "" || !Array.isArray(projects)) return null;
  const key = pathKey(cwd);
  const exact = projects.find((p) => p && typeof p.path === "string" && pathKey(p.path) === key);
  if (exact) return exact;
  let hit = null;
  let hitLen = -1;
  for (const p of projects) {
    if (!p || typeof p.path !== "string" || p.path === "") continue;
    const base = pathKey(p.path);
    if (key.startsWith(`${base}/.worktree/`) && base.length > hitLen) {
      hit = p;
      hitLen = base.length;
    }
  }
  return hit;
}

/**
 * 一条记录在给定样本里是否「活着」:绑定 tab 可见(claim 命中或 terminalId 命中),
 * 且 agent 记录要求 tab 身份与记录一致;shell 记录只要 tab 在就活(被接管走 adopt,不走退出)。
 * park 的终端在 collectTabs 里有补条目 → 条件成立,不会误判退出(spec 不变量)。
 * @param {Map<string, LiveTab>} tabs
 * @param {{id: string, agentId: string | null, terminalId?: string}} record
 */
function liveHolds(tabs, record) {
  let tab = null;
  for (const t of tabs.values()) {
    if (!t) continue;
    if (record && t.claimedSessionId === record.id) { tab = t; break; }
    if (record && typeof record.terminalId === "string" && record.terminalId !== "" && t.terminal === record.terminalId) {
      tab = t;
      break;
    }
  }
  if (!tab) return false;
  if (record.agentId === null || record.agentId === undefined) return true;
  return identityOf(tab) === record.agentId;
}

/**
 * 用途:把「上次样本」与「本次样本」的差,连同记录快照,翻成动作队列。
 * 怎么用:纯函数,不产生副作用;连续两次采样一致由调用方保证(去抖在泵里)。
 * 出错时:不抛。
 *
 * 不变量(契约):一个 tab 只对应一条活会话;claimedSessionId 命中即复用,不新建;
 * 被接管过的记录在 agent 退出后标「已退出」,再次识别到 agent 则新建记录(brief 第 36 条);
 * shell 记录首次被 agent 接管时更新该记录(brief 第 35 条);
 * 「已退出」在宽限期内可被同一终端的新 agent 撤销 —— 宽限计时与撤销在泵里(pendingExit),
 * 这里只保证:条件恢复后退出动作不再出现,泵据此撤销。
 * @param {{
 *   prev: Map<string, LiveTab>, next: Map<string, LiveTab>,
 *   records: Array<object>, projects: Array<object>, now: number
 * }} p
 * @returns {TabAction[]}
 */
export function diffTabs(p) {
  const actions = [];
  const prev = p && p.prev instanceof Map ? p.prev : new Map();
  const next = p && p.next instanceof Map ? p.next : new Map();
  const records = p && Array.isArray(p.records) ? p.records : [];
  const projects = p && Array.isArray(p.projects) ? p.projects : [];
  const now = p && typeof p.now === "number" ? p.now : Date.now();

  // Phase A:逐 tab 对照记录,出 adopt / create / move / newProject
  for (const tab of next.values()) {
    const identity = identityOf(tab);
    const project = matchProject(tab.cwd, projects);
    const claimedRecord = tab.claimedSessionId
      ? records.find((r) => r && r.id === tab.claimedSessionId)
      : undefined;
    if (claimedRecord) {
      // 续接认领:命中即复用,不新建(不变量)。只在有差异时写回,避免每轮重复 touch。
      if (
        claimedRecord.terminalId !== tab.terminal ||
        claimedRecord.state !== "live" ||
        (claimedRecord.agentId ?? null) !== identity
      ) {
        actions.push({ kind: "adopt", tab, sessionId: claimedRecord.id });
      }
      if (identity !== null && project && claimedRecord.projectId !== project.id) {
        actions.push({ kind: "move", sessionId: claimedRecord.id, projectId: project.id });
      }
      continue;
    }
    // 该终端上还活着的记录
    const candidates = records.filter(
      (r) => r && r.state === "live" && r.terminalId === tab.terminal
    );
    const matched = candidates.find((r) => (r.agentId ?? null) === identity);
    if (matched) {
      // 身份一致:cd 到另一已登记项目改归属(brief 第 38 条);cwd 需精确命中项目或其 worktree
      if (project && matched.projectId !== project.id) {
        actions.push({ kind: "move", sessionId: matched.id, projectId: project.id });
      }
      continue;
    }
    const shellRecord = candidates.find((r) => r.agentId === null);
    if (shellRecord && identity !== null) {
      // shell 记录首次被 agent 接管:更新原记录,不新建(brief 第 35 条)
      if (project && shellRecord.projectId !== project.id) {
        actions.push({ kind: "move", sessionId: shellRecord.id, projectId: project.id });
      }
      actions.push({ kind: "adopt", tab, sessionId: shellRecord.id });
      continue;
    }
    // 新建记录已建但 bind-terminal 还没落上(上一轮 create 半途失败):窗口内认领,防重复建。
    // 这是 now 入参的用途:与记录 createdAt 比较(CREATE_MATCH_MS 内才算「刚建」)。
    const freshAge = (r) => (typeof r.createdAt === "string" ? now - Date.parse(r.createdAt) : NaN);
    const fresh = records
      .filter(
        (r) =>
          r && r.state === "live" && !r.terminalId && (r.agentId ?? null) === identity &&
          (!project || r.projectId === project.id) &&
          Number.isFinite(freshAge(r)) && freshAge(r) >= 0 && freshAge(r) <= CREATE_MATCH_MS
      )
      .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")))[0];
    if (fresh) {
      actions.push({ kind: "adopt", tab, sessionId: fresh.id });
      continue;
    }
    // park 哨兵(I2):只承担「不误判退出」与认领/身份解析,延续不是新会话——不出 create/newProject
    // (否则 cwd:"" 会触发 newProject("")反复失败,单个 parked 终端卡死 3 轮即全局降级只读);
    // move 同理不可达(哨兵 cwd 为空 → matchProject 恒 null);认领/接管路径的 adopt 保留。
    if (identity !== null && !isParkSentinel(tab)) {
      // 项目外识别到 agent:以该目录自动新建项目并归属(brief 第 39 条);newProject 先于 create 进队
      if (!project) actions.push({ kind: "newProject", path: tab.cwd });
      actions.push({ kind: "create", tab });
    }
    // 项目外的空终端完全不产生记录(brief 第 38 条)
  }

  // Phase B:退出。prev 里还绑着该记录的 tab 且当前样本条件已破才出动作
  // ——重启安全(prev 空不误杀);转换轮即出,闪判由泵的 EXIT_GRACE_MS 宽限与撤销机制兜住
  // (条件恢复后动作不再出现,泵据此撤销 pendingExit;spec 不变量)。
  // park 哨兵(I2):绑定只落在哨兵上的记录不出 exit(park 期间不得标已退出,即使身份门对不上——
  // 如 report/program 缺失导致 identity 为 null)。哨兵只在终端仍活(terminal.state === "live")时
  // 由 collectTabs 补出;终端真死/被杀时哨兵消失,exit 照常恢复,不会永久漏标。
  const sentinelHolds = (record) => {
    for (const t of next.values()) {
      if (!t || !isParkSentinel(t)) continue;
      if (t.claimedSessionId === record.id) return true;
      if (
        typeof record.terminalId === "string" && record.terminalId !== "" &&
        t.terminal === record.terminalId
      ) return true;
    }
    return false;
  };
  for (const record of records) {
    if (!record || record.state !== "live") continue;
    if (sentinelHolds(record)) continue;
    const boundInPrev = [...prev.values()].some(
      (t) => t && (t.claimedSessionId === record.id || (typeof record.terminalId === "string" && record.terminalId !== "" && t.terminal === record.terminalId))
    );
    if (boundInPrev && !liveHolds(next, record)) {
      actions.push({ kind: "exit", sessionId: record.id });
    }
  }
  return actions;
}

/**
 * 泵用:一条记录在当前样本里是否满足存活条件(= liveHolds 的导出视图)。
 * 撤销判定用:宽限期内同一终端回到记录的 agent 身份 → 泵丢弃 pendingExit(不变量「可被撤销」)。
 * @param {Map<string, LiveTab>} tabs
 * @param {{id: string, agentId: string | null, terminalId?: string}} record
 */
export function sessionLiveHolds(tabs, record) {
  return liveHolds(tabs, record);
}
