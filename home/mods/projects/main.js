// projects mod 的观测器泵(T8):每 SAMPLE_MS 采样 → 连续两次一致才提交 →
// 动作队列逐条换算成 soloport-cli 命令经 callCli 执行;「已退出」有 EXIT_GRACE_MS 宽限。
// 树的渲染在 T9:本文件先把数据源(this.rows = model.view 的产物)与降级状态
// (this.error 中文提示、this.degraded 只读)立起来,供 T9 侧栏与顶部提示消费。
// T11 的续接回填也在这里起任务(startBackfills):open.js 续接并认领后只登记待办,
// agent 侧的 120 秒轮询由泵 ownerless 地 spawn,不挂在点击处理器上。
//
// T25:本文件也是 projects mod 的 overlay 入口 —— 同一个默认导出 View 既当布局块(项目树),
// 也当所有弹层(agent 菜单 / 项目菜单 / 会话菜单 / 确认 / 重命名 / 建 worktree)。
// init 先读 props():带 menu/dialog 键的副本是弹层(按 overlayRoute 建该层的实例状态,
// 不再起泵),其余是布局块(原行为不变);render 再按同一份 props 分派到各模块的渲染函数。
// 旧弹层载体(gpui-kit 的 Window 对话框 API)在 herdr 0.1.20 的 mod 沙箱里静默无效,已全部换成
// herdr 的 openOverlay(关闭只关自己那层:closeOverlay(props().overlay))。
//
// mod 纪律:不持有 cx(每个回调自带);cx.timer 只在 init() 注册;不用 setTimeout;
// 无顶层 await;run() 恒返回 null;checking() 为真时不启动任何定时器
// (herdr-app check 会真跑 init(),写文件前判 checking() —— 本任务不写文件,只在 init 门处拦截)。

import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, focused, layout, panes, props, shared, spaces, terminals, theme } from "herdr";
import { callCli, cliErrorText } from "./cli.js";
import { view } from "./model.js";
import { isRail } from "./layout.js";
import { staleSessionIds, startSpinnerLoop } from "./rows.js";
import { renderTree } from "./tree.js";
import { backfillExternal, takeBackfillJobs } from "./backfill.js";
import { startWorktreeFlow } from "./confirm-dialogs.js";
import { openNewSession } from "./new-session.js";
import { createAgentMenu, openAgentMenu, renderAgentMenu } from "./new-session.js";
import { createMenuOverlay, renderMenuOverlay } from "./menus.js";
import { createConfirmDialog, renderConfirmDialog } from "./confirm-dialogs.js";
import { createRenameDialog, renderRenameDialog } from "./rename-dialog.js";
import { createWorktreeDialog, renderWorktreeDialog, runWorktreeCreate } from "./worktree-dialog.js";
import {
  COMMAND_RETRIES,
  EXIT_GRACE_MS,
  SAMPLE_MS,
  collectTabs,
  diffTabs,
  identityOf,
  matchProject,
  sessionLiveHolds
} from "./observer.js";

/** T17 controller 写出的新建会话信号键;这里只读,靠 at 变化去重。 */
const NEW_SESSION_KEY = "projects.newSession";

/** worktree 流程信号键(菜单写 open、输入层写 create、主侧任务收尾写 result;open/create 由主副本泵消费,result 只给弹层 render 读,T1)。 */
const WORKTREE_SIGNAL_KEY = "projects.worktreeSignal";
/** 会话启动信号键(agent 菜单写;本 mod 主副本泵消费后跑 openNewSession,J-019)。 */
const SESSION_START_KEY = "projects.sessionStartSignal";
/** 信号快泵周期:只读信号键,补偿观测器泵 1s 节拍的交互延迟(J-019 架构的配套值)。 */
const SIGNAL_PUMP_MS = 120;

/**
 * 宿主给的 props(弹层带 overlay 与分派键,布局块是 {})。
 * 分派键取 init 形参或 props() 任一份;overlay id 只承诺在 props() 里(herdr.d.ts),
 * 所以形参里缺 overlay 时从 props() 补上 —— 关闭弹层要靠它只关自己那层。
 */
function overlayProps(propsArg) {
  const arg = propsArg && typeof propsArg === "object" && !Array.isArray(propsArg) ? propsArg : null;
  const value = props();
  const host = value && typeof value === "object" && !Array.isArray(value) ? value : null;
  const base = arg !== null && (arg.menu !== undefined || arg.dialog !== undefined) ? arg : host;
  if (base === null) return arg;
  if (base.overlay === undefined && host !== null && host.overlay !== undefined) {
    return { ...base, overlay: host.overlay };
  }
  return base;
}

/**
 * 弹层分派表(T25;键名与形状钉在 .review/T25-report.md):
 * props.menu = "agent" | "project" | "session" → 菜单;props.dialog = "confirm" | "rename" | "worktree"
 * → 对话框;没有这两个键(null 或 {})就是布局块的项目树。
 * @returns {{create: (p: any, cx: import("gpui-kit").AsyncContext) => any, render: (state: any, cx: import("gpui-kit").Context) => any} | null}
 */
function overlayRoute(p) {
  if (p === null) return null;
  switch (p.menu) {
    case "agent":
      return { create: createAgentMenu, render: renderAgentMenu };
    case "project":
    case "session":
      return { create: createMenuOverlay, render: renderMenuOverlay };
    default:
      break;
  }
  switch (p.dialog) {
    case "confirm":
      return { create: createConfirmDialog, render: renderConfirmDialog };
    case "rename":
      return { create: createRenameDialog, render: renderRenameDialog };
    case "worktree":
      return { create: createWorktreeDialog, render: renderWorktreeDialog };
    default:
      return null;
  }
}

/** shared 值守卫:形状必须是 { projectId: 非空字符串, at: 有限数字 }。 */
function validNewSessionSignal(value) {
  const signal = value && typeof value === "object" && !Array.isArray(value)
    ? /** @type {any} */ (value)
    : null;
  if (signal === null) return null;
  if (typeof signal.projectId !== "string" || signal.projectId === "") return null;
  if (typeof signal.at !== "number" || !Number.isFinite(signal.at)) return null;
  return signal;
}

/** 采样签名:逐 tab 拼字段,用于「连续两次采样一致才提交」的比较。 */
function sampleKey(sample) {
  const parts = [];
  for (const tab of sample.values()) {
    parts.push(
      [
        tab.tab,
        tab.terminal,
        tab.title,
        tab.cwd,
        tab.branch ?? "",
        tab.app ?? "",
        tab.programKey,
        tab.programName,
        tab.status ?? "",
        tab.claimedSessionId ?? ""
      ].join("\u0001")
    );
  }
  parts.sort();
  return parts.join("\u0002");
}

/** 动作去重键:同类同目标的动作在队列里只留一条(载荷随最新采样刷新,次序保持 newProject 先于 create)。 */
function actionKey(action) {
  switch (action.kind) {
    case "create":
      return `create:${action.tab.tab}`;
    case "adopt":
      return `adopt:${action.sessionId}`;
    case "exit":
      return `exit:${action.sessionId}`;
    case "move":
      return `move:${action.sessionId}:${action.projectId}`;
    case "newProject":
      return `newProject:${action.path}`;
    default:
      return String(action.kind);
  }
}

/** 强调条判据:聚焦终端绑定的活记录(应用记录 terminalId ↔ focused().terminal);展示性读数,非身份判定。 */
function focusedSessionIdOf(records, focus) {
  if (!focus || typeof focus.terminal !== "string" || focus.terminal === "") return null;
  const list = Array.isArray(records) ? records : [];
  const hit = list.find((r) => r && r.state === "live" && r.terminalId === focus.terminal);
  return hit ? hit.id : null;
}

export default class ProjectsSidebar extends View {
  init(propsArg, cx) {
    this.overlay = null;        // T25:弹层副本的层状态;null = 布局块(项目树)
    this.overlayRender = null;  // 该弹层的渲染函数(overlayRoute 给的;render 每帧重读 props() 复核)
    const first = overlayProps(propsArg);
    const route = overlayRoute(first);
    if (route !== null) {
      // 弹层副本:不建泵、不装命令循环、不持有 cx(状态自包含;cx 只用于 init 里的 handle/spawn)
      this.overlay = route.create(first, cx);
      this.overlayRender = route.render;
      return;
    }
    this.committed = new Map();   // 上次已提交样本(diffTabs 的 prev);泵保证:消失的 tab 在退出落地前仍留在 prev,保证动作持续出队
    this.lastRaw = null;          // 上一轮原始样本(连续两次一致才提交)
    this.queue = new Map();       // 待执行动作,按签名去重
    this.pendingExit = new Map(); // sessionId → 首次判退时刻(「已退出」宽限期计时)
    this.records = [];            // CLI 快照:session list 的 {sessions}
    this.projects = [];           // CLI 快照:project list 的 {projects}
    this.newProjects = new Map(); // 本轮新建项目 path → project(newProject 成功后供 create 解析归属)
    this.rows = null;             // model.view 产物(T9 的数据源)
    this.error = null;            // 最近一条中文错误(侧栏顶部提示由 T9 渲染)
    this.degraded = false;        // 连续 COMMAND_RETRIES 轮失败后只读:不再写记录,采样与视图继续
    this.hover = { project: null, session: null }; // 行内锚点悬停状态(T9 渲染态,不持 cx)
    this.reportSeen = new Map();  // 「状态未上报」首见时刻表(行 id → epoch ms),render 随泵刷新
    this.failRounds = 0;
    this.busy = false;
    // 启动时把已有信号的 at 记下:shared 是持久化的,旧信号不该在新进程里弹一次菜单。
    this.newSessionAt = validNewSessionSignal(shared(NEW_SESSION_KEY))?.at ?? null;
    // worktree 信号同理:启动时把已有 at 记为已消费(shared 持久化,旧信号不重放)。
    this.worktreeAt = validNewSessionSignal(shared(WORKTREE_SIGNAL_KEY))?.at ?? null;
    this.sessionStartAt = validNewSessionSignal(shared(SESSION_START_KEY))?.at ?? null;
    if (checking()) return; // herdr-app check 期间:init 直接返回,不定时器、不 exec
    cx.timer.every(SAMPLE_MS, (cx) => this.pump(cx));
    // 信号快泵(J-019 延迟补偿):弹层只写信号、消费靠轮询,观测器泵 1s 的节拍用户可感知;
    // 120ms 只读三个信号键(shared() 是内存快照读,近乎零成本),菜单/提交即时生效。
    cx.timer.every(SIGNAL_PUMP_MS, (cx) => this.consumeSignals(cx));
    // working spinner 帧循环(T22):80ms 一帧,有 working 会话才推帧;只布局副本起,弹层副本共享帧。
    startSpinnerLoop(cx, this);
  }

  /** 三个信号键的统一消费入口(快泵每 SIGNAL_PUMP_MS 调一次;消费幂等,靠 at 去重)。 */
  consumeSignals(cx) {
    this.consumeWorktreeSignal(cx);
    this.consumeSessionStartSignal(cx);
    this.consumeNewSession();
  }

  async pump(cx) {
    if (this.busy) return;
    this.busy = true;
    try {
      this.startBackfills(cx);
      const raw = collectTabs(panes(), terminals(), spaces());
      // 连续两次采样一致才提交(spec 处理策略);不一致只记下样本,下一轮再看
      if (this.lastRaw !== null && sampleKey(this.lastRaw) !== sampleKey(raw)) {
        this.lastRaw = raw;
        return;
      }
      this.lastRaw = raw;

      // CLI 快照(读):失败只记错误,本轮不写,下一轮重试;视图退回上次快照
      let snapshotFailed = false;
      try {
        const data = await callCli(["session", "list"]);
        this.records = Array.isArray(data?.sessions) ? data.sessions : [];
      } catch (error) {
        snapshotFailed = true;
        this.error = cliErrorText(error);
      }
      try {
        const data = await callCli(["project", "list"]);
        this.projects = Array.isArray(data?.projects) ? data.projects : [];
      } catch (error) {
        snapshotFailed = true;
        this.error = cliErrorText(error);
      }
      if (snapshotFailed) {
        // CLI 不可用(含 Node 缺失/CLI 未构建):保持只读视图,下一轮继续重试解析 CLI 路径(评审裁定)
        this.rows = view(this.records, this.projects, raw);
        cx.notify();
        return;
      }

      const now = Date.now();
      const actions = diffTabs({
        prev: this.committed,
        next: raw,
        records: this.records,
        projects: this.projects,
        now
      });
      this.mergeActions(actions, now);
      const round = await this.runQueue();

      // 提交样本:消失的 tab 若还有活记录绑定,留在 committed,保证退出动作持续可出队
      this.committed = this.commitSample(raw);

      if (!this.degraded) {
        this.failRounds = round.failed ? this.failRounds + 1 : 0;
        if (this.failRounds >= COMMAND_RETRIES) {
          this.degraded = true;
          this.error = `连续 ${COMMAND_RETRIES} 轮写入记录失败,已暂停同步并切换只读;请检查记录存储后重开窗口重试`;
        }
      }
      this.rows = view(this.records, this.projects, raw);
      cx.notify();
    } catch (error) {
      this.error = `观测器本轮采样失败:${(error && error.message) || String(error)}`;
    } finally {
      this.busy = false;
    }
  }

  /**
   * 续接回填(T11):open.js 续接并认领成功后只登记待办,由泵起任务(agent 侧的 120 秒轮询不挂在
   * 点击处理器上)。owner: null —— 任务不属于本视图,侧栏重挂也不打断已开始的回填。
   * 降级只读(评审 I3 修复轮 1):与 runQueue 的 degraded 门同语义 —— 降级期间不起回填任务,也就不会
   * 每 2 秒发 `record set-external`。degraded 只在重开窗口时清除,待办留着只会无界堆积,故取走并丢弃
   * (下次续接会重新登记一条)。
   */
  startBackfills(cx) {
    if (this.degraded) {
      const dropped = takeBackfillJobs();
      if (dropped.length > 0) {
        console.log(`projects: 只读降级中,丢弃 ${dropped.length} 条续接回填待办`);
      }
      return;
    }
    for (const job of takeBackfillJobs()) {
      cx.spawn(async (acx) => {
        await backfillExternal(job.session, job.params, acx);
      }, { owner: null });
    }
  }

  /** 动作入队(去重、刷新载荷)与「已退出」宽限计时;条件恢复的会话撤销计时与排队动作。 */
  mergeActions(actions, now) {
    const exiting = new Set();
    for (const action of actions) {
      this.queue.set(actionKey(action), action); // Map 同键覆盖:保持原插入序,载荷取最新
      if (action.kind === "exit") exiting.add(action.sessionId);
    }
    // 撤销(不变量):宽限期内同一终端回到该记录的 agent 身份(或记录已不再是 live)→ 丢弃计时与动作
    for (const sessionId of [...this.pendingExit.keys()]) {
      const record = this.records.find((r) => r && r.id === sessionId);
      const revoked =
        !record ||
        record.state !== "live" ||
        sessionLiveHolds(this.lastRaw instanceof Map ? this.lastRaw : new Map(), record);
      if (revoked && !exiting.has(sessionId)) {
        this.pendingExit.delete(sessionId);
        this.queue.delete(`exit:${sessionId}`);
      }
    }
    for (const sessionId of exiting) {
      if (!this.pendingExit.has(sessionId)) this.pendingExit.set(sessionId, now);
    }
  }

  /**
   * 已提交样本:本次样本 + 需要留住的旧 tab。
   * 留住规则:旧 committed 里有、本次没有的 tab,只要还有活记录绑在它上面就保留 ——
   * 终端被杀/关闭后 pane 与 park 补条目都会消失,保留让退出动作在宽限期内持续可出队;
   * 记录退出落地后不再有活记录绑定,保留条目自然消失。
   */
  commitSample(raw) {
    const merged = new Map(raw);
    for (const [tabId, tab] of this.committed) {
      if (merged.has(tabId)) continue;
      const stillBound = this.records.some(
        (r) =>
          r &&
          r.state === "live" &&
          (r.terminalId === tab.terminal || (tab.claimedSessionId && r.id === tab.claimedSessionId))
      );
      if (stillBound) merged.set(tabId, tab);
    }
    return merged;
  }

  /**
   * 逐条执行队列;exit 动作不到宽限不出手。单条失败只影响该条(留在队列下轮重试)并记 this.error。
   * 降级(I1):degraded 为真时真停写——入口与逐条派发前都检查,不执行任何 CLI 写命令;
   * degraded 只在显式恢复路径(若有)或重启时清除,不在每轮无条件重置(否则会在界面仍显示
   * 只读时静默恢复写入,状态与行为相反)。
   */
  async runQueue() {
    if (this.degraded) return { failed: false, executed: 0 };
    let failed = false;
    let executed = 0;
    for (const [key, action] of [...this.queue]) {
      if (this.degraded) break; // 逐条派发前再查:中途降级立即停写,余下条目留在队列
      if (action.kind === "exit") {
        const since = this.pendingExit.get(action.sessionId);
        if (since === undefined || Date.now() - since < EXIT_GRACE_MS) continue;
      }
      try {
        await this.runAction(action);
        this.queue.delete(key);
        if (action.kind === "exit") this.pendingExit.delete(action.sessionId);
        executed += 1;
      } catch (error) {
        failed = true;
        this.error = cliErrorText(error);
      }
    }
    if (executed > 0) {
      // 写入成功后重拉快照(契约开发步骤 4),下一轮 diff 面对新真值
      try {
        const sessions = await callCli(["session", "list"]);
        this.records = Array.isArray(sessions?.sessions) ? sessions.sessions : [];
        const projects = await callCli(["project", "list"]);
        this.projects = Array.isArray(projects?.projects) ? projects.projects : [];
      } catch (error) {
        failed = true;
        this.error = cliErrorText(error);
      }
    }
    return { failed, executed };
  }

  /** create 的归属解析:CLI 快照 + 本轮新建项目(含 PROJECT_EXISTS 后按路径解析回来的)。 */
  resolveProject(tab) {
    const known = [...this.projects, ...this.newProjects.values()];
    return matchProject(tab.cwd, known);
  }

  /** 单个动作 → soloport-cli 命令(逐条 exec;失败抛出,由 runQueue 记错误并保留重试)。 */
  async runAction(action) {
    switch (action.kind) {
      case "newProject": {
        try {
          const data = await callCli(["project", "add", "--path", action.path]);
          this.newProjects.set(action.path, data.project);
        } catch (error) {
          if (error.code !== "PROJECT_EXISTS") throw error;
          // 已存在不算失败:重拉清单,按路径解析出现有项目 id
          const data = await callCli(["project", "list"]);
          const hit = (Array.isArray(data?.projects) ? data.projects : []).find(
            (p) => matchProject(action.path, [p]) !== null
          );
          if (!hit) throw error;
          this.newProjects.set(action.path, hit);
        }
        return;
      }
      case "create": {
        const project = this.resolveProject(action.tab);
        if (!project) {
          const error = new Error("找不到会话所属项目");
          error.code = "PROJECT_NOT_FOUND";
          throw error;
        }
        const agent = identityOf(action.tab);
        const created = await callCli([
          "session",
          "create",
          "--project",
          project.id,
          ...(agent !== null ? ["--agent", agent] : [])
        ]);
        // 建完立刻绑定终端;绑定失败整条算失败,下轮由 diffTabs 的「刚建记录」认领窗口续上,不重复建
        await callCli([
          "record",
          "bind-terminal",
          "--id",
          created.session.id,
          "--terminal",
          action.tab.terminal
        ]);
        return;
      }
      case "adopt": {
        const record = this.records.find((r) => r && r.id === action.sessionId);
        if (!record) return; // 记录已被删除等:无事可写
        if (record.terminalId !== action.tab.terminal) {
          await callCli([
            "record",
            "bind-terminal",
            "--id",
            record.id,
            "--terminal",
            action.tab.terminal
          ]);
        }
        if (record.state !== "live") {
          await callCli(["record", "set-state", "--id", record.id, "--state", "live"]);
        }
        const agent = identityOf(action.tab);
        if ((record.agentId ?? null) !== agent) {
          await callCli(["record", "set-agent", "--id", record.id, "--agent", agent ?? ""]);
        }
        await callCli(["record", "touch", "--id", record.id]);
        return;
      }
      case "move":
        await callCli([
          "record",
          "set-project",
          "--id",
          action.sessionId,
          "--project",
          action.projectId
        ]);
        return;
      case "exit": {
        const record = this.records.find((r) => r && r.id === action.sessionId);
        if (record && record.state === "live") {
          await callCli(["record", "set-state", "--id", record.id, "--state", "exited"]);
        }
        return;
      }
      default:
        return;
    }
  }

  /** T17:收到新的 projects.newSession 信号才弹一次 T10 菜单;同一个 at 不重复弹。 */
  consumeNewSession() {
    const signal = validNewSessionSignal(shared(NEW_SESSION_KEY));
    if (signal === null || signal.at === this.newSessionAt) return;
    this.newSessionAt = signal.at;
    const hit = this.projects.find((project) => project && project.id === signal.projectId);
    const path = hit && typeof hit.path === "string" ? hit.path : "";
    try {
      openAgentMenu({ projectId: signal.projectId, path });
    } catch (error) {
      console.log(`projects: 新建会话信号打开菜单失败:${String(error)}`);
    }
  }


  /**
   * 消费 worktree 流程信号(J-019:弹层副本里 exec 挂死,菜单/输入层只写信号,这里在主副本执行):
   * action "open" → 主侧跑 startWorktreeFlow(is-root 复核 + 预取 + 弹输入层);
   * action "create" → 主侧任务跑 runWorktreeCreate(建 worktree + 开会话,载荷带 at 供收尾回传);
   * action "result" → 直接跳过(T1:结果信号只给弹层 render 读,不 spawn、不更新 worktreeAt)。
   * 同一个 at 只消费一次(shared 持久化,重启不重放)。
   * @param {import("gpui-kit").Context} cx 泵给的 Context(create 的任务从它 spawn)
   */
  consumeWorktreeSignal(cx) {
    const raw = shared(WORKTREE_SIGNAL_KEY);
    const signal = validNewSessionSignal(raw);
    if (signal === null || signal.at === this.worktreeAt) return;
    const payload = /** @type {any} */ (raw);
    if (payload.action === "result") return; // T1 结果信号:不 spawn、不更新 worktreeAt,弹层自己消费
    this.worktreeAt = signal.at;
    if (payload.action === "create") {
      cx.spawn(async (acx) => {
        await runWorktreeCreate({
          projectId: signal.projectId,
          path: typeof payload.path === "string" ? payload.path : "",
          spaceId: typeof payload.spaceId === "string" ? payload.spaceId : null,
          name: typeof payload.name === "string" ? payload.name : "",
          base: typeof payload.base === "string" ? payload.base : "",
          at: signal.at
        }, acx);
      }, { owner: null });
      return;
    }
    startWorktreeFlow(signal.projectId);
  }

  /**
   * 消费会话启动信号(J-019:agent 菜单是弹层副本,选中后不执行只写信号,这里在主副本跑
   * openNewSession——开终端、建记录的全部 CLI 流程都在主侧任务里)。同一 at 只消费一次。
   * @param {import("gpui-kit").Context} cx 泵给的 Context(任务从它 spawn)
   */
  consumeSessionStartSignal(cx) {
    const raw = shared(SESSION_START_KEY);
    const signal = validNewSessionSignal(raw);
    if (signal === null || signal.at === this.sessionStartAt) return;
    const payload = /** @type {any} */ (raw);
    this.sessionStartAt = signal.at;
    cx.spawn(async (acx) => {
      await openNewSession({
        projectId: signal.projectId,
        path: typeof payload.path === "string" ? payload.path : "",
        worktree: payload.worktree ?? null,
        agent: payload.agent ?? null
      }, acx);
    }, { owner: null });
  }
  render(cx) {
    if (this.overlay !== null) {
      // T25:弹层副本每次 render 重读 props() 分派(菜单/对话框);读不到时用建状态那份
      const route = overlayRoute(overlayProps());
      if (route !== null) return route.render(this.overlay, cx);
      return this.overlayRender(this.overlay, cx);
    }
    const t = theme();
    // rail 判定(契约执行纪律 2):每次 render 重读 layout() 找 sidebar 的 size.px,不缓存;取不到按非 rail
    const rail = isRail(layout());
    const now = Date.now();
    const staleIds = staleSessionIds(this.rows ? this.rows.sessions : null, this.reportSeen, now);
    const opts = {
      rail,
      focusedSessionId: focusedSessionIdOf(this.records, focused()),
      staleIds,
      hover: this.hover
    };
    const root = v_flex().size_full().min_h(0);
    if (this.error) {
      // T8 交付的错误/降级提示(中文);降级只读用 blocked 色提醒,其余 dim
      root.child(h_flex().flex_none().px(8).pt(1).items_center()
        .child(div().min_w(0).truncate().text_size(11)
          .text_color(this.degraded ? t.blocked : t.dim)
          .tooltip(this.error)
          .child(this.error)));
    }
    root.child(renderTree(cx, this.rows, opts));
    return root;
  }
}
