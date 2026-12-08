// 新建会话菜单与开终端(T10;T25 起菜单改由 openOverlay 的 popup 弹层承载)。
// 流程:菜单(一层 popup 弹层,数字键 1–9 直接选中)→ resolveSpace(T10 的 space-resolve.js)
// → run("tab.new", {space, folder, argv}) → 唯一名反查新 tab 的 terminal
// → J-014:立刻 CLI session create 建一条 shell 记录(agentId:null、state:live)
//   + record claim 绑定 + hc label 贴 soloport.session=<id>;
//   观测器首次识别到 agent 时 record set-agent 复用这条记录,不新建。
//
// T25 载体:openOverlay({ mod: "projects", kind: "popup", width, height, props: { menu: "agent", … } }),
// 本弹层的视图状态由 main.js 的 init 经 createAgentMenu() 建在 overlay 实例上,
// render 经 main.js 的 props().menu === "agent" 分派到 renderAgentMenu()。
// 关闭只关自己这层(closeOverlay(props().overlay));Esc 归宿主关最上层弹层。
//
// agent 列表来自 knownAgents(),结果写 shared("projects.agents") 作缓存:下次打开先用旧值再刷新。
//
// mod 纪律:无 npm、不持有 cx(cx 只作为参数在单次 spawn 体内用)、cx.timer 不在本文件、
// 不用 setTimeout(用 cx.sleep)、无顶层 await、run() 恒返回 null;不读写 agent 存储、不自己存 JSON。

import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  checking,
  closeOverlay,
  hc,
  knownAgents,
  notify,
  openOverlay,
  run,
  setShared,
  shared,
  theme
} from "herdr";
import { callCli, cliErrorText } from "./cli.js";
import { awaitTab, resolveSpace, uniqueName } from "./space-resolve.js";

export const AGENTS_KEY = "projects.agents"; // 共享键(spec 共享键表)
/** 会话启动信号的 shared 键(agent 菜单写、主副本泵消费,J-019)。 */
const SESSION_START_KEY = "projects.sessionStartSignal";
const MENU_WIDTH = 240;
const MENU_ROW_H = 30;
const MENU_CHROME_H = 70;                    // 标题行 + 分隔线 + 页脚 + 内边距(gap 已含在行高估算里)
const AGENT_LIMIT = 9;                       // 数字键 1–9

/** 把 knownAgents()/shared 缓存里的一条归一成 KnownAgent(spec 数据结构节的形状)。 */
function normalizeAgent(raw) {
  if (!raw || typeof raw.key !== "string" || raw.key === "") return null;
  if (!Array.isArray(raw.run)) return null;
  const run = raw.run.filter((part) => typeof part === "string");
  if (run.length === 0) return null;
  return {
    key: raw.key,
    name: typeof raw.name === "string" && raw.name !== "" ? raw.name : raw.key,
    icon: typeof raw.icon === "string" && raw.icon !== "" ? raw.icon : null,
    tint: raw.tint === true,
    run,
    installed: raw.installed === true
  };
}

/** shared(AGENTS_KEY) 的旧值:形状不对或不是数组时按空表(不抛)。 */
function cachedAgents() {
  const value = shared(AGENTS_KEY);
  if (!Array.isArray(value)) return [];
  return value.map(normalizeAgent).filter((agent) => agent !== null);
}

/** 已安装在前、未安装在后(菜单显示序与数字键序同一条)。 */
function orderedAgents(agents) {
  const list = Array.isArray(agents) ? agents : [];
  return [...list.filter((agent) => agent.installed), ...list.filter((agent) => !agent.installed)];
}

/**
 * 弹层高度(px):可见行数 × 30 + 70。
/** 分隔行占高(1px 线 + 上下 4px 外边距 + 容器 gap):给「新建空终端」那一条算高度用。 */
const MENU_SEPARATOR_H = 10;

/**
 * 弹层高度(px):可见行数 × 30 + 70,再加「新建空终端」一行与它上面的分隔线。
 * 缓存为空(本进程还没检测过 agent)时按满 AGENT_LIMIT 行算 —— 否则检测结果晚到会被裁掉。
 */
function menuHeight(agents) {
  const rows = agents.length === 0 ? AGENT_LIMIT : Math.min(agents.length, AGENT_LIMIT);
  return rows * MENU_ROW_H + MENU_CHROME_H + MENU_ROW_H + MENU_SEPARATOR_H;
}

/** 按 code 出中文提示;本文件自己的 code(非 CLI 错误码)直接用消息本身。 */
const OWN_CODES = new Set(["SPACE_LOOKUP_TIMEOUT"]);

function errorText(error) {
  if (!error || typeof error.code !== "string" || error.code === "" || OWN_CODES.has(error.code)) {
    return (error && error.message) || String(error);
  }
  return cliErrorText(error);
}

/** 读项目记录(CLI 唯一真值):菜单与开终端都要 path 与 spaceId,行模型里没有这两位。 */
async function loadProject(projectId) {
  const data = await callCli(["project", "list"]);
  const projects = Array.isArray(data?.projects) ? data.projects : [];
  const hit = projects.find((project) => project && project.id === projectId);
  if (!hit) {
    const error = new Error("项目记录不存在:可能已被移除");
    error.code = "PROJECT_NOT_FOUND";
    throw error;
  }
  return hit;
}

/**
 * 用途:J-014 的「建终端即建 shell 记录」:session create(--project,不带 --agent)
 * → record claim 写 terminalId → hc label 贴认领标签。
 * 怎么用:新 tab 反查到 terminal 后立刻调用;贴标签失败只记日志,不影响记录与终端。
 * 出错时:create/claim 失败上抛(调用方提示「终端已打开但记录未登记」);贴标签失败吞掉。
 */
async function registerShellSession(projectId, terminal, worktree) {
  const args = ["session", "create", "--project", projectId];
  if (worktree) args.push("--worktree", worktree.path, "--branch", worktree.branch, "--base", worktree.base);
  const created = await callCli(args);
  const sessionId = created && created.session && typeof created.session.id === "string"
    ? created.session.id
    : "";
  if (sessionId === "") throw new Error("CLI 没有返回会话 id");
  await callCli(["record", "claim", "--id", sessionId, "--terminal", terminal]);
  try {
    await hc(["label", terminal, `soloport.session=${sessionId}`]);
  } catch (error) {
    console.log(`projects: 贴认领标签失败:${String(error)}`);
  }
}

/**
 * 用途:在指定目录(worktree 会话用其工作副本目录,普通会话用项目目录)开一个新终端并启动
 * agent(spec 函数契约 openNewSession)。
 * 怎么用:argv 用 agent.run;新 tab 反查到 terminal 后立刻建 shell 记录并 claim/贴标签(J-014),
 * 观测器识别到 agent 时 set-agent 复用同一条,不新建。worktree 非空时会话记录携带 worktree 三项
 * (session create --worktree/--branch/--base),终端的 folder 也落在工作副本目录。
 * cx 是主副本泵 spawn 的 AsyncContext(J-019:本函数含 exec,只能在主副本任务里跑)。
 * 出错时:不抛;失败时 notify 一行中文(终端可能已经打开,记录未登记也照实说)。
 */
export async function openNewSession(p, cx) {
  const agent = p && p.agent;
  const worktree = p && p.worktree && typeof p.worktree.path === "string" && p.worktree.path !== ""
    ? p.worktree
    : null;
  // agent 缺省 = 「新建空终端」(T22 F3):argv 不传,herdr 就起干净 shell;记录照 J-014 建 shell 记录。
  const argv = agent && Array.isArray(agent.run) && agent.run.length > 0 ? agent.run : null;
  let project;
  try {
    project = await loadProject(p.projectId);
  } catch (error) {
    notify({ title: "新建会话失败", body: errorText(error), level: "error" });
    return;
  }
  const path = typeof project.path === "string" && project.path !== ""
    ? project.path
    : (p && typeof p.path === "string" ? p.path : "");
  let terminal;
  let spaceId;
  try {
    spaceId = await resolveSpace(
      { projectId: project.id, path, spaceId: project.spaceId ?? null },
      cx
    );
    const tabName = uniqueName("tab");
    const folder = worktree ? worktree.path : path;
    run("tab.new", argv === null
      ? { name: tabName, space: spaceId, folder }
      : { name: tabName, space: spaceId, folder, argv });
    const tab = await awaitTab(cx, spaceId, tabName);
    if (tab === null) {
      notify({
        title: "新建会话未完成",
        body: "新终端可能已经打开,但没能定位它的地址;这条会话暂未登记",
        level: "warning"
      });
      return;
    }
    // I1:唯一名只是反查手段,不能留在标签栏——反查到就清回 herdr 的自动数字名。
    // 放在建记录之前:记录建成功或失败,这条清名都已经执行;清名失败只记日志,
    // 不把「已经开好的终端」当成新建失败。
    try {
      run("tab.rename", { id: tab.tabId, name: "" });
    } catch (error) {
      console.log(`projects: 标签页名未清回:${String(error)}`);
    }
    terminal = tab.terminal;
  } catch (error) {
    notify({ title: "新建会话失败", body: errorText(error), level: "error" });
    return;
  }
  try {
    await registerShellSession(project.id, terminal, worktree);
  } catch (error) {
    notify({
      title: "会话记录未登记",
      body: `终端已打开,但记录登记失败:${errorText(error)}`,
      level: "error"
    });
  }
}

/** 菜单项图标:programs.json 给的图标路径,单色描文本色或全彩;缺图标留等宽空位。 */
function menuIcon(agent, t) {
  if (agent.icon === null) return div().w(14).flex_none();
  return agent.tint
    ? svg(agent.icon).size(14).flex_none().text_color(t.foreground)
    : image(agent.icon).size(14).flex_none();
}

/** 一行 agent:已安装数字键提示、未安装灰显(仍可点:可能刚装好还没刷新)。 */
function menuRow(state, agent, index, t) {
  const installed = agent.installed === true;
  return h_flex().id(`agent-${agent.key}`).h(MENU_ROW_H).px(9).gap(9).rounded(7).items_center().flex_none()
    .text_color(installed ? t.foreground : t.dim)
    .hover((style) => style.bg(t.selected))
    .on_click((_event, cx) => startFromMenu(state, agent, cx))
    .child(menuIcon(agent, t))
    .child(div().flex_1().min_w(0).truncate().child(agent.name))
    .child(div().flex_none().text_size(11).text_color(t.dim)
      .child(installed ? String(index + 1) : "未安装"));
}

/** 重绘本层;这一层若已被宿主关掉(Esc),notify 会抛,不该冒到宿主的 errors。 */
function repaint(cx) {
  try {
    cx.notify();
  } catch {
    // 弹层已关:结果只由 toast 报告
  }
}

/** 关掉本层弹层一次:只关自己的 overlay id(宿主在 openOverlay 时注入)。 */
function closeSelf(state) {
  if (typeof state.overlay === "string" && state.overlay !== "") closeOverlay(state.overlay);
}

/**
 * 用途:选中一个 agent 行:写会话启动信号交主副本泵执行(J-019),弹层即刻关闭。
 * 怎么用:agent 传 normalizeAgent 归一的一条菜单条目;worktree 上下文(若有)随信号带出。
 * 为什么只写信号:菜单是弹层副本,任务/回调里 exec 实测挂死(2026-12-08 落盘探针),
 * 开终端与建记录的 CLI 流程由主副本泵的 main.js consumeSessionStartSignal 在主侧执行,
 * 错误由主侧 notify 全局 toast 报告,不依赖本弹层存活。
 * @param {any} state 本层弹层的状态(createAgentMenu 建)
 * @param {any} agent normalizeAgent 归一的一条菜单条目
 * @param {import("gpui-kit").Context} cx 事件处理器给的 Context(本函数不再使用,签名保持)。
 */
function startFromMenu(state, agent, cx) {
  setShared(SESSION_START_KEY, {
    projectId: state.projectId,
    path: state.path,
    worktree: state.worktree ?? null,
    agent: { key: agent.key, run: agent.run },
    at: Date.now()
  });
  closeSelf(state);
}

/**
 * 用途:菜单里的「新建空终端」(T22 F3;D6 的一层菜单本该有这一项)。
 * 怎么用:与 startFromMenu 同一条信号路径,只是 agent 为 null —— openNewSession 于是不给 argv。
 * 出错时:不抛;主侧 openNewSession 自己 notify。
 * @param {any} state 本层弹层的状态(createAgentMenu 建)
 * @param {import("gpui-kit").Context} cx 点击给的 Context(本函数不再使用,签名保持)
 */
function startEmptyFromMenu(state, cx) {
  setShared(SESSION_START_KEY, {
    projectId: state.projectId,
    path: state.path,
    worktree: state.worktree ?? null,
    agent: null,
    at: Date.now()
  });
  closeSelf(state);
}

/** 数字键 1–9:序号即 orderedAgents 里的位置(与行尾提示一致)。
 *  @param {import("gpui-kit").Context} cx
 */
function chooseByKey(state, event, cx) {
  if (event.modifiers.control || event.modifiers.platform || event.modifiers.alt) return;
  const digit = /^[1-9]$/.test(event.key) ? Number(event.key) : 0;
  if (digit === 0) return;
  const agent = orderedAgents(state.agents)[digit - 1];
  if (!agent) return;
  startFromMenu(state, agent, cx);
}

/**
 * 用途:渲染一层 agent 菜单(由 main.js 的 render 按 props.menu === "agent" 分派)。
 * 怎么用:每次弹层重绘重跑;状态全在 state 上,不读模块级可变对象;
 * 键盘焦点由 createAgentMenu 建的 handle 承担。
 * @param {any} state createAgentMenu 建的状态
 */
export function renderAgentMenu(state) {
  const t = theme();
  const events = orderedAgents(state.agents).slice(0, AGENT_LIMIT);
  return v_flex().id("projects-agent-menu").w(MENU_WIDTH).flex_none()
    .bg(t.popover).rounded(10).border(1).border_color(t.border).p(5).gap(1).text_size(12.5)
    .track_focus(state.handle)
    .on_key_down((event, cx) => chooseByKey(state, event, cx))
    .child(div().px(9).pt(3).pb(5).text_size(11).text_color(t.dim).child("选择 agent"))
    .children(events.map((agent, index) => menuRow(state, agent, index, t)))
    .when(events.length === 0 && state.loading, (el) => el
      .child(div().px(9).py(5).text_color(t.dim).child("正在检测已安装 agent…")))
    .when(events.length === 0 && !state.loading && !state.failed, (el) => el
      .child(div().px(9).py(5).text_color(t.dim).child("没有可启动的 agent")))
    .when(state.failed, (el) => el
      .child(div().px(9).py(5).text_color(t.dim).child("无法检测已安装 agent")))
    .child(div().h(1).mx(4).my(4).bg(t.border))
    .child(h_flex().id("new-empty").h(MENU_ROW_H).px(9).gap(9).rounded(7).items_center().flex_none()
      .text_color(t.foreground)
      .hover((style) => style.bg(t.selected))
      .on_click((_event, cx) => startEmptyFromMenu(state, cx))
      .child(div().w(14).flex_none().text_color(t.dim).child("›_"))
      .child(div().flex_1().min_w(0).truncate().child("新建空终端")))
    .child(div().h(1).mx(4).my(4).bg(t.border))
    .child(div().px(9).pb(2).text_size(11).text_color(t.dim).child("按 1–9 直接选中,Esc 关闭"));
}

/** 刷新 knownAgents():成功写 shared 缓存,失败只标 failed 并用旧缓存(不抛)。 */
function refreshAgents(state, cx) {
  if (state.loading) return;
  state.loading = true;
  cx.spawn(async (acx) => {
    try {
      const list = await knownAgents();
      const next = (Array.isArray(list) ? list : [])
        .map(normalizeAgent)
        .filter((agent) => agent !== null);
      state.agents = next;
      state.failed = false;
      setShared(AGENTS_KEY, next);
    } catch (error) {
      state.failed = true;
      console.log(`projects: 无法检测已安装 agent:${String(error)}`);
    } finally {
      state.loading = false;
      repaint(acx);
    }
  });
}

/** 行模型没有项目路径(T9 形状不放 path):菜单自己经 project list 补一次。 */
function resolvePath(state, cx) {
  cx.spawn(async (acx) => {
    try {
      const project = await loadProject(state.projectId);
      if (state.path === "" && typeof project.path === "string") state.path = project.path;
    } catch (error) {
      console.log(`projects: 无法读取项目路径:${String(error)}`);
    }
    repaint(acx);
  });
}

/**
 * 用途:打开一层 agent 菜单(spec 函数契约 openAgentMenu)。
 * 怎么用:行内「+」锚点、项目菜单「新建会话」与 T17 的新建会话信号调用;
 * 经 openOverlay 开一层 popup(props.menu = "agent"),弹层状态由 createAgentMenu 在实例上建,
 * 内容由 main.js 的 render 分派到 renderAgentMenu。p.path 已知时直接用,
 * 空串时弹层自己经 project list 补。
 * 出错时:不抛;knownAgents() 失败时用旧缓存并提示「无法检测已安装 agent」。
 * @param {{projectId?: string, path?: string, worktree?: {path: string, branch: string, base: string} | null}} p
 */
export function openAgentMenu(p) {
  if (checking()) return; // herdr-app check 会真跑 init/渲染链路:不弹层、不 exec
  const projectId = p && typeof p.projectId === "string" ? p.projectId : "";
  if (projectId === "") return;
  const path = p && typeof p.path === "string" ? p.path : "";
  const worktree = p && p.worktree && typeof p.worktree.path === "string" ? p.worktree : null;
  openOverlay({
    mod: "projects",
    kind: "popup",
    frame: "none",
    width: MENU_WIDTH,
    height: menuHeight(cachedAgents()),
    props: { menu: "agent", projectId, path, worktree }
  });
}

/**
 * 用途:为一层 agent 菜单弹层建状态(由 main.js 的 init 按 props.menu === "agent" 调用)。
 * 怎么用:overlay id 从宿主注入的 props 取(关闭时只关这一层);焦点句柄在这里建并聚焦;
 * agent 列表先用 shared 缓存(可能为空,界面显示「正在检测…」),刷新与路径补全各起一条任务。
 * @param {any} p 宿主给的 props(menu/projectId/path/overlay)
 * @param {import("gpui-kit").AsyncContext} cx init 给的 AsyncContext
 */
export function createAgentMenu(p, cx) {
  const state = {
    projectId: p && typeof p.projectId === "string" ? p.projectId : "",
    projectId: p && typeof p.projectId === "string" ? p.projectId : "",
    path: p && typeof p.path === "string" ? p.path : "",
    worktree: p && p.worktree && typeof p.worktree.path === "string" ? p.worktree : null,
    overlay: p && typeof p.overlay === "string" ? p.overlay : "",
    agents: cachedAgents(),
    loading: false,
    failed: false,
    handle: cx.focus_handle()
  };
  state.handle.focus();
  if (checking()) return state; // check 只建状态,不 exec
  refreshAgents(state, cx);
  if (state.path === "") resolvePath(state, cx);
  return state;
}

