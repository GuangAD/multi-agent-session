// 菜单动作的确认与命令回调(T12;T25 起确认框改由本 mod 自己的 overlay dialog 承载,
// spec 模块契约 menu.actions 的破坏性半边)。
// 触点:项目/会话菜单把「删除会话 / 移除项目 / 建 worktree 会话 / 导入历史会话」委托到这里;
// 破坏性三项先 openOverlay 一层 dialog(props.dialog = "confirm"),用户点「确认」后由那层
// 直接执行动作(brief 第 5 节第 30、31、63 条,plan.md T12 行)。
//
// T25 变更:旧载体是出厂 confirm mod + run("projects.<命令>") + nextCommand() 命令循环;
// gpui-kit 的 Window 对话框 API 在 herdr 0.1.20 的 mod 沙箱里静默无效后,确认框也改成自绘 overlay:
//   打开 = openOverlay({ mod: "projects", kind: "dialog", width, height,
//                        props: { dialog: "confirm", title, detail, action, args } })
//   确认 = 起任务(owner: null)执行 action,再 closeOverlay(props().overlay);取消/Esc = 不动作。
//   命令面不再经 shared 暂存参数,也没有 nextCommand 循环(外部命令入口随之收掉,
//   keys.json 里本来就没有 projects.* 的绑定)。
//   action 三条:deleteSession{args:{sessionId}} / removeProject{args:{projectId}} /
//   createWorktree{args:{projectId}}(后者确认后先 worktree is-root 再弹 worktree-dialog.js 的输入层)。
//   导入历史会话不走 confirm(它不破坏任何东西),由项目菜单就地执行。
//
// 删会话顺序(brief 第 5 节第 12 条):终端在跑先 terminal.kill → 记录带 worktree 时 worktree remove
// (脏改动被拒:透 git 原文并中止,不删记录)→ session remove --id。
//
// mod 纪律:无 npm、不持有 cx(cx 只作参数/事件处理器的 Context)、cx.timer 不用、无 setTimeout、
// 无顶层 await、run() 恒返回 null;记录只经 ./cli.js 的 callCli 写;不读写 agent 存储、不自己存 JSON。
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import {
  checking,
  closeOverlay,
  knownAgents,
  notify,
  openOverlay,
  run,
  terminals,
  theme
} from "herdr";
import { callCli, cliErrorText, normalizeAgentId } from "./cli.js";
import { openWorktreeDialog } from "./worktree-dialog.js";

// 确认文案常量(前两条为契约数据结构节原文;建 worktree 那条同样写明不动 agent 存储与磁盘)。
// 修复轮 1 在「移除项目」原文末尾补一句终端影响:该命令现在先关掉项目下的活终端(见 killProjectTerminals)。
export const CONFIRM_DELETE_SESSION_DETAIL = "将删除该会话的记录。agent 的对话本体不会被删除,之后仍可从「导入」找回。";
export const CONFIRM_REMOVE_PROJECT_DETAIL = "将移除该项目及其下的会话记录。磁盘文件与 agent 对话不受影响。该项目下正在运行的终端会被关闭。";
export const CONFIRM_CREATE_WORKTREE_DETAIL = "将在该项目的 .worktree 下新建一份工作副本,并在其中开一个会话。磁盘文件与 agent 对话不受影响。";

/** 确认框尺寸(设计值):标题 + 一段说明(最多两三行)+ 取消/确认两按钮。 */
const DIALOG_WIDTH = 460;
const DIALOG_HEIGHT = 200;

/** 正在导入历史会话的项目集合:模块代码被所有副本共享,菜单据此显示「导入中…」并禁用重复点击。 */
const importing = new Set();

/**
 * 用途:某个项目是否正在导入历史会话(菜单禁用态与重复点击防护的唯一判据)。
 * @param {string} projectId
 * @returns {boolean}
 */
export function isImporting(projectId) {
  return importing.has(projectId);
}

/**
 * 错误 → 中文一行。CLI 错误按 ./cli.js 的中文表;WORKTREE_ 开头的码把 git 原文(detail)原样透出,
 * 不吞成通用文案(纪律:失败一律 toast 出 error.message/detail)。
 * @param {any} error
 * @returns {string}
 */
function errorText(error) {
  const code = error && typeof error.code === "string" ? error.code : "";
  const detail = error && typeof error.detail === "string" ? error.detail : "";
  if (code === "GIT_MISSING" || code.startsWith("WORKTREE_")) {
    const message = (error && error.message) || "git 操作失败";
    return detail !== "" ? `${message}(${detail})` : message;
  }
  return cliErrorText(error);
}

/** 失败 toast(标题中文,正文取 errorText)。 */
function toastError(title, error) {
  notify({ title, body: errorText(error), level: "error" });
}

/** 主题 token 在 herdr 侧是 Record<string, string>,gpui 侧 bg/border 要 Color(`#${string}`):
 *  在这里一次断言收口,新文件不新增类型面诊断(既有文件各自的同类噪声不动)。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** 弹层按钮:disabled 时灰显且点击不生效(与 rename-dialog.js / worktree-dialog.js 同形)。 */
function dialogButton(id, text, primary, disabled, t, onClick) {
  const color = disabled ? t.dim : primary ? t.solid_foreground : t.foreground;
  return h_flex().id(id).h(32).px(14).flex_none().items_center().rounded(8)
    .border_1().border_color(primary && !disabled ? t.solid : t.input)
    .bg(primary && !disabled ? t.solid : t.raised)
    .text_size(12.5).text_color(color)
    .when(!disabled, (el) => el.cursor_pointer().hover((style) => style.opacity(0.88)))
    .on_click((_event, cx) => {
      if (disabled) return;
      onClick(cx);
    })
    .child(text);
}

/** 关掉本弹层一次并记账:任务结束时不再关第二次(Esc 已被宿主关掉时按 id 再关也是空操作)。 */
function closeSelf(state) {
  if (state.closed) return;
  state.closed = true;
  if (typeof state.overlay === "string" && state.overlay !== "") closeOverlay(state.overlay);
}

/** 记录读盘:右键菜单与命令都要项目目录/名称,行模型里没有(与 new-session.js 的私有同名函数同义)。 */
async function loadProject(projectId) {
  const data = await callCli(["project", "list"]);
  const projects = Array.isArray(data?.projects) ? data.projects : [];
  return projects.find((project) => project && project.id === projectId) ?? null;
}

/** 终端地址是否仍在跑:kill 之前判一次,记录里的 terminalId 可能早已失效。 */
function isLiveTerminal(terminalId) {
  return terminals().some((terminal) => terminal && terminal.address === terminalId && terminal.state === "live");
}

/**
 * worktree 的目录名 = `<项目>/.worktree/<名>` 的最后一段(CLI 的 remove 只收 name)。
 * 路径拿不到名字时退回分支名(create 以名称建分支,两者通常相同)。
 */
function worktreeName(worktree) {
  const path = String(worktree && typeof worktree.path === "string" ? worktree.path : "").replace(/\\/g, "/").replace(/\/+$/, "");
  const base = path.slice(path.lastIndexOf("/") + 1);
  if (base !== "") return base;
  return worktree && typeof worktree.branch === "string" ? worktree.branch : "";
}

// —— 三个 confirm 打开点 ——

/**
 * 用途:删会话的确认弹窗(契约完成标准 2)。
 * 怎么用:菜单项「删除会话…」调用;确认后这层执行 deleteSession(sessionId),取消什么都不做。
 * @param {string} sessionId
 * @param {string} title 显示用会话标题(可为空)
 */
export function openDeleteSessionConfirm(sessionId, title) {
  if (checking()) return; // herdr-app check 会真跑渲染链路:不弹层
  const name = typeof title === "string" && title !== "" ? title : "该会话";
  openOverlay({
    mod: "projects",
    kind: "dialog",
    width: DIALOG_WIDTH,
    height: DIALOG_HEIGHT,
    props: {
      dialog: "confirm",
      title: `删除会话「${name}」?`,
      detail: CONFIRM_DELETE_SESSION_DETAIL,
      action: "deleteSession",
      args: { sessionId }
    }
  });
}

/**
 * 用途:移除项目的确认弹窗(契约完成标准 2;brief 第 31 条:文案写明不动 agent 存储与磁盘)。
 * @param {string} projectId
 * @param {string} name 显示用项目名(可为空)
 */
export function openRemoveProjectConfirm(projectId, name) {
  if (checking()) return;
  const label = typeof name === "string" && name !== "" ? name : "该项目";
  openOverlay({
    mod: "projects",
    kind: "dialog",
    width: DIALOG_WIDTH,
    height: DIALOG_HEIGHT,
    props: {
      dialog: "confirm",
      title: `移除项目「${label}」?`,
      detail: CONFIRM_REMOVE_PROJECT_DETAIL,
      action: "removeProject",
      args: { projectId }
    }
  });
}

/**
 * 用途:建 worktree 会话的确认弹窗(契约完成标准 2)。确认后先 worktree is-root
 * 再弹名称/起点分支输入(worktree-dialog.js),真正建目录在输入提交之后。
 * @param {string} projectId
 * @param {string} name 显示用项目名(可为空)
 */
export function openCreateWorktreeConfirm(projectId, name) {
  if (checking()) return;
  const label = typeof name === "string" && name !== "" ? name : "该项目";
  openOverlay({
    mod: "projects",
    kind: "dialog",
    width: DIALOG_WIDTH,
    height: DIALOG_HEIGHT,
    props: {
      dialog: "confirm",
      title: `在「${label}」建 worktree 会话?`,
      detail: CONFIRM_CREATE_WORKTREE_DETAIL,
      action: "createWorktree",
      args: { projectId }
    }
  });
}

// —— 三条确认动作的实现 ——

/**
 * 用途:删一条会话记录(契约完成标准 2、开发步骤 5)。
 * 怎么用:确认框的「确认」调用。顺序固定:终端在跑先 terminal.kill → 记录带 worktree 时
 * worktree remove --project --name(脏改动被拒 = 透 git 原文并中止,不删记录)→ session remove --id。
 * 出错时:不抛;每一步失败 toast 中文并中止后续步骤(不留半删状态)。
 * @param {string} sessionId
 */
async function deleteSession(sessionId) {
  if (typeof sessionId !== "string" || sessionId === "") {
    notify({ title: "删除会话失败", body: "命令参数不全:缺少会话 id", level: "error" });
    return;
  }
  let session = null;
  try {
    const data = await callCli(["session", "get", "--id", sessionId]);
    session = data && data.session ? data.session : null;
  } catch (error) {
    toastError("删除会话失败", error);
    return;
  }
  if (session === null) {
    notify({ title: "删除会话失败", body: "会话记录不存在:可能已被删除", level: "error" });
    return;
  }

  const terminalId = typeof session.terminalId === "string" ? session.terminalId : "";
  if (terminalId !== "" && isLiveTerminal(terminalId)) {
    try {
      run("terminal.kill", { terminal: terminalId });
    } catch (error) {
      // kill 失败不阻断:目录/记录的删除仍可完成,残留终端由观测器下一轮标「已退出」
      console.log(`projects: terminal.kill 失败:${String(error)}`);
    }
  }

  const worktree = session.worktree && typeof session.worktree === "object" ? session.worktree : null;
  if (worktree !== null) {
    const name = worktreeName(worktree);
    if (name === "") {
      notify({ title: "删除会话失败", body: "会话记录里的工作副本路径没有目录名,已中止(记录未删)", level: "error" });
      return;
    }
    try {
      await callCli(["worktree", "remove", "--project", session.projectId, "--name", name]);
    } catch (error) {
      if (error && error.code === "WORKTREE_DIRTY") {
        const detail = typeof error.detail === "string" && error.detail !== "" ? error.detail : error.message;
        // 文案按事实写:契约顺序是「先关终端再 worktree remove」,所以中止时终端已停、记录与工作副本仍在。
        // Why:只写「记录未删」会让用户以为终端也还在;写清楚才能看懂为什么侧栏留下一条已退出的会话。
        notify({
          title: "工作副本有未提交改动,已中止删除",
          body: `会话记录未删,终端已停止;工作副本与磁盘文件保留。处理完以下改动后再删一次:git:${detail}`,
          level: "error"
        });
        return;
      }
      toastError("删除会话失败(工作副本未能删除)", error);
      return;
    }
  }

  try {
    await callCli(["session", "remove", "--id", sessionId]);
  } catch (error) {
    toastError("删除会话失败", error);
    return;
  }
  notify({ title: "已删除会话", body: "记录已删除;agent 对话与磁盘文件不受影响,可从「导入」找回", level: "success" });
}

/**
 * 用途:移除项目前关掉它下面所有活终端。
 * Why:终端留着就成「未认领 tab」,观测器下一轮按目录自动收养、把项目重建出来(用户看到「删不掉」;
 * brief 第 5 节第 39/40 条)。kill 失败只记日志:项目记录的移除不该被一条坏终端挡住。
 * @param {string} projectId
 */
async function killProjectTerminals(projectId) {
  let sessions = [];
  try {
    const data = await callCli(["session", "list", "--project", projectId]);
    sessions = Array.isArray(data?.sessions) ? data.sessions : [];
  } catch (error) {
    console.log(`projects: 移除项目前读会话失败(继续移除):${cliErrorText(error)}`);
    return;
  }
  for (const session of sessions) {
    if (!session || session.state !== "live") continue;
    const terminalId = typeof session.terminalId === "string" ? session.terminalId : "";
    if (terminalId === "") continue;
    try {
      run("terminal.kill", { terminal: terminalId });
    } catch (error) {
      console.log(`projects: terminal.kill 失败(继续移除项目):${String(error)}`);
    }
  }
}

/**
 * 用途:移除一个项目及其下的会话记录(契约完成标准 2;brief 第 31 条:不动磁盘与 agent 存储)。
 * 怎么用:先关掉该项目下所有活终端(不杀就会被观测器自动收养并重建项目),再 project remove --id。
 * @param {string} projectId
 */
async function removeProject(projectId) {
  if (typeof projectId !== "string" || projectId === "") {
    notify({ title: "移除项目失败", body: "命令参数不全:缺少项目 id", level: "error" });
    return;
  }
  await killProjectTerminals(projectId);
  let removed = null;
  try {
    const data = await callCli(["project", "remove", "--id", projectId]);
    removed = data || {};
  } catch (error) {
    toastError("移除项目失败", error);
    return;
  }
  const count = Array.isArray(removed.sessionIds) ? removed.sessionIds.length : 0;
  notify({
    title: "已移除项目",
    body: `同时移除 ${count} 条会话记录;磁盘目录与 agent 对话不受影响`,
    level: "success"
  });
}

/**
 * 用途:导入历史会话的 agent 清单(契约:agent 名取自 T8 AGENT_APP_ALIASES 归一后的 id)。
 * 怎么用:knownAgents() 给程序表里的全部 agent(含未安装的),逐个过 normalizeAgentId 归一、去重;
 * 五家之外的程序条目由 CLI 自己拒绝(AGENT_NO_SCAN),调用方跳过。
 * 出错时:knownAgents() 的失败上抛,由调用方 toast。
 * @returns {Promise<string[]>}
 */
async function importAgentIds() {
  const list = await knownAgents();
  const ids = [];
  for (const entry of Array.isArray(list) ? list : []) {
    if (!entry || typeof entry.key !== "string" || entry.key === "") continue;
    const id = normalizeAgentId(entry.key, null);
    if (typeof id === "string" && id !== "" && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * 用途:把一个项目下各 agent 的历史会话全量导入(完成标准 3),结束 toast
 * 「导入 n 条会话(跳过 m 条已存在)」。
 * 怎么用:项目菜单的「导入历史会话」调用;同一项目同时只跑一份,耗时期间
 * isImporting(projectId) 为真(菜单显示「导入中…」并禁用)。
 * 出错时:不抛;全部失败 → 错误 toast;部分失败 → 成功 toast 带警告正文。
 * @param {string} projectId
 */
export async function importProjectHistory(projectId) {
  if (typeof projectId !== "string" || projectId === "") {
    notify({ title: "导入失败", body: "命令参数不全:缺少项目 id", level: "error" });
    return;
  }
  if (importing.has(projectId)) {
    notify({ title: "正在导入", body: "该项目的历史会话正在导入中,请稍候", level: "info" });
    return;
  }
  importing.add(projectId);
  try {
    let agents;
    try {
      agents = await importAgentIds();
    } catch (error) {
      toastError("导入失败", error);
      return;
    }
    if (agents.length === 0) {
      notify({ title: "导入失败", body: "没有可导入的 agent(程序表为空)", level: "error" });
      return;
    }
    let imported = 0;
    let skipped = 0;
    let failure = null;
    for (const agentId of agents) {
      try {
        const data = await callCli(["import", "--project", projectId, "--agent", agentId]);
        imported += Number(data?.imported) || 0;
        skipped += Number(data?.skipped) || 0;
      } catch (error) {
        const code = error && typeof error.code === "string" ? error.code : "";
        // 没有扫描器的程序条目(自定义 programs.json)不算失败:五家之外不支持导入(brief 第 52 条)
        if (code !== "AGENT_NO_SCAN" && code !== "AGENT_UNKNOWN" && failure === null) failure = error;
      }
    }
    if (failure !== null && imported === 0 && skipped === 0) {
      toastError("导入失败", failure);
      return;
    }
    notify({
      title: `导入 ${imported} 条会话(跳过 ${skipped} 条已存在)`,
      body: failure !== null ? `部分 agent 导入失败:${errorText(failure)}` : undefined,
      level: failure !== null ? "warning" : "success"
    });
  } finally {
    importing.delete(projectId);
  }
}

/**
 * 用途:建 worktree 会话的第一步(契约开发步骤 4):先 worktree is-root 再交名称输入。
 * 怎么用:确认框的「确认」调用;is-root 为真才 openOverlay 出 worktree-dialog.js 的名称/起点分支输入。
 * 出错时:不抛;判不了/非仓库根 → 中文 toast,不弹层。
 * @param {string} projectId
 */
async function startWorktreeFlow(projectId) {
  if (typeof projectId !== "string" || projectId === "") {
    notify({ title: "无法建 worktree 会话", body: "命令参数不全:缺少项目 id", level: "error" });
    return;
  }
  let project;
  let isRoot = false;
  try {
    project = await loadProject(projectId);
    if (project === null) throw Object.assign(new Error("项目记录不存在:可能已被移除"), { code: "PROJECT_NOT_FOUND" });
    const data = await callCli(["worktree", "is-root", "--project", projectId]);
    isRoot = data?.isRoot === true;
  } catch (error) {
    toastError("无法建 worktree 会话", error);
    return;
  }
  if (!isRoot) {
    notify({ title: "不能建 worktree 会话", body: "项目目录不是 git 仓库根(brief 第 5 节第 63、64 条)", level: "warning" });
    return;
  }
  openWorktreeDialog(project);
}

/**
 * 用途:执行确认框里按下的动作(三条)。
 * 怎么用:confirmAndRun 的任务体调用;每条动作自己 toast,未知动作按「未知命令」提示。
 * 出错时:上抛给调用方(toast 一行),不让单条异常吞掉。
 * @param {string} action
 * @param {any} args
 */
async function runConfirmedAction(action, args) {
  const safe = args && typeof args === "object" ? args : {};
  switch (action) {
    case "deleteSession":
      await deleteSession(safe.sessionId);
      return;
    case "removeProject":
      await removeProject(safe.projectId);
      return;
    case "createWorktree":
      await startWorktreeFlow(safe.projectId);
      return;
    default:
      notify({ title: "未知命令", body: `本 mod 不认「${String(action)}」,已忽略`, level: "error" });
  }
}

/**
 * 确认:先起任务(owner: null,任务不属于即将关掉的弹层),再关本层。
/**
 * 确认:起任务(owner:null)执行 action,完成后再关本层。
 * @param {any} state
 * @param {import("gpui-kit").Context} cx 事件处理器的 Context(只在本函数内用)
 */
function confirmAndRun(state, cx) {
  if (state.closed) return;
  const action = state.action;
  const args = state.args;
  state.closed = true;
  // 任务(owner:null)执行完 action 后再关本层。
  // Why closeOverlay 不放在点击处(T22 真机定位,2026-12-07):确认即关会把任务里发起的
  // exec 回执一起带走 —— callCli 永不返回(「移除项目确认后无变化」)且成败 toast 全部被吞。
  // 与 new-session.js 的 startEmptyFromMenu 同款修法;弹层多停留一段 CLI 执行时间(约 1~3 秒)。
  cx.spawn(async () => {
    try {
      await runConfirmedAction(action, args);
    } catch (error) {
      toastError("项目管理命令失败", error);
    }
    if (typeof state.overlay === "string" && state.overlay !== "") closeOverlay(state.overlay);
  }, { owner: null });
}

/**
 * 用途:确认框内容:标题 + 说明 + 取消/确认;内容函数每次重绘重跑,状态全在 state 上。
 * 键盘:Enter 确认(FocusHandle 在外层),Esc 归宿主(dialog 的 Esc 关最上层弹层)。
 * @param {any} state
 */
function renderDialog(state) {
  const t = palette();
  return v_flex().id("projects-confirm-dialog")
    .track_focus(state.handle)
    .on_key_down((event, cx) => {
      if (event.key !== "enter" || state.closed) return;
      confirmAndRun(state, cx);
      cx.stop_propagation();
    })
    .w_full().min_h(0).p(18).gap(2)
    .bg(t.popover).text_color(t.foreground)
    .child(h_flex().items_center()
      .child(div().flex_1().text_size(15).font_semibold().child(state.title))
      .child(div().text_size(11).text_color(t.dim).child("Esc")))
    .child(div().pt(10).min_w(0).text_size(12).text_color(t.dim).child(state.detail))
    .child(h_flex().pt(16).gap(8).justify_end()
      .child(dialogButton("projects-confirm-cancel", "取消", false, state.closed, t, () => closeSelf(state)))
      .child(dialogButton(
        "projects-confirm-ok",
        "确认",
        true,
        state.closed,
        t,
        (cx) => confirmAndRun(state, cx)
      )));
}

/**
 * 用途:为一层确认框弹层建状态(由 main.js 的 init 按 props.dialog === "confirm" 调用)。
 * 怎么用:标题/说明/动作都从宿主注入的 props 取;焦点句柄在这里建并聚焦(Enter 可用)。
 * @param {any} p 宿主给的 props(dialog/title/detail/action/args/overlay)
 * @param {import("gpui-kit").AsyncContext} cx init 给的 AsyncContext
 */
export function createConfirmDialog(p, cx) {
  const state = {
    title: p && typeof p.title === "string" && p.title !== "" ? p.title : "确认操作",
    detail: p && typeof p.detail === "string" ? p.detail : "",
    action: p && typeof p.action === "string" ? p.action : "",
    args: p && p.args && typeof p.args === "object" ? p.args : {},
    overlay: p && typeof p.overlay === "string" ? p.overlay : "",
    closed: false,
    handle: null
  };
  state.handle = cx.focus_handle();
  state.handle.focus();
  return state;
}

/**
 * 用途:渲染确认框(由 main.js 的 render 按 props.dialog === "confirm" 分派)。
 * @param {any} state createConfirmDialog 建的状态
 */
export function renderConfirmDialog(state) {
  return renderDialog(state);
}
