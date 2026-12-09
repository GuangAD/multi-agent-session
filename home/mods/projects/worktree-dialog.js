// 建 worktree 会话的名称输入(T12 契约开发步骤 3;T25 起改由 openOverlay 的 dialog 弹层承载)。
// 流程(T1 起双向闭环):菜单「建 worktree 会话…」→ open 信号 → 主侧 startWorktreeFlow
// (worktree is-root 复核 + 预取)→ openOverlay 出本弹层 → 填名称 / 起点分支
// (起点分支必填:CLI 的 --worktree 分支要求 --base,见修复轮 1 的 C2)
// → 提交写 create 信号(reqAt=at)、弹层保持打开进「创建中…」禁用按钮、不阻塞侧栏
// → 主侧 runWorktreeCreate(is-root 再复核 → worktree create)→ 弹 agent 菜单(选中后经
// projects.sessionStartSignal 建 worktree 会话记录)+ 收尾写 result 信号
// → 本弹层读 result 收尾:成功关弹层,失败错误常驻可改可重试;Esc 强关后只由 toast 报告。
//
// T25 载体:openOverlay({ mod: "projects", kind: "dialog", width: 460, height: 340,
//   props: { dialog: "worktree", projectId, path, spaceId, worktrees, branches } }),
// 视图状态由 main.js 的 init 经 createWorktreeDialog() 建在 overlay 实例上:两个 InputState 与焦点
// 句柄都在 init 里建(InputState.new 不能在 render 里)。worktree 列表与分支候选由 openWorktreeDialog
// 在主副本侧预取、随 props 下传(弹层副本的 init 任务里 exec 实测挂死,2026-12-08 落盘探针)。
// 关闭只关自己这层(closeOverlay(props().overlay));Esc 归宿主。
//
// mod 纪律:无 npm、不持有 cx、cx.timer 不用、无 setTimeout(等待用 cx.sleep 派生的 awaitTab)、
// 无顶层 await、run() 恒返回 null;记录只经 ./cli.js 的 callCli 写;不读写 agent 存储、不自己存 JSON。
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, Popup } from "gpui-base";
import { checking, closeOverlay, notify, openOverlay, setShared, shared, theme } from "herdr";
import { callCli, cliErrorText } from "./cli.js";
import { openAgentMenu } from "./new-session.js";

/** 弹层尺寸(设计值):两个输入 + 提示行 + 错误行 + 两个按钮。 */
const DIALOG_WIDTH = 460;
const DIALOG_HEIGHT = 340;
/** 分支下拉(同 herdr 设置字体选择):内容宽同输入区,可见高 150,超出滚动。 */
const BRANCH_LIST_W = 424;
const BRANCH_LIST_H = 150;
/** worktree 流程信号的 shared 键(弹层写 create、主侧任务收尾写 result;create 由主副本泵消费、result 只给本弹层 render 读,T1 双向闭环)。 */
const WORKTREE_SIGNAL_KEY = "projects.worktreeSignal";

/**
 * 错误 → 中文一行。CLI 错误按 ./cli.js 的中文表;WORKTREE_ 开头的码与 GIT_MISSING 把 git 原文(detail)透出
 * (与 confirm-dialogs.js 的同名私有函数同规则;两文件互不 import,故各写一份)。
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

/** 主题 token 在 herdr 侧是 Record<string, string>,gpui 侧 bg/border 要 Color(`#${string}`):
 *  在这里一次断言收口,新文件不新增类型面诊断(既有文件各自的同类噪声不动)。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** 已有 worktree 列表(占用提示的数据源);读不到按空表 —— 没有提示,create 自己会报错。 */
async function listWorktrees(projectId) {
  try {
    const data = await callCli(["worktree", "list", "--project", projectId]);
    return Array.isArray(data?.worktrees) ? data.worktrees : [];
  } catch (error) {
    console.log(`projects: 读不到 worktree 列表:${errorText(error)}`);
    return [];
  }
}

/**
 * 用途:起点分支的候选列表(CLI `worktree branches`,当前分支 HEAD 排最前)。
 * 怎么用:openWorktreeDialog 在主副本侧按项目 id 取一次,随 props 下传弹层;空表 = 下拉不出候选,输入框照旧手输。
 * 出错时:不抛;git 缺失/非仓库根这类 CLI 错误只记日志 —— 手填路径仍然是完整可用的退路。
 * 为什么在主侧取:弹层副本的 init 任务里 exec 实测挂死(2026-12-08 落盘探针),callCli 依赖 exec,取数必须留在主副本。
 * @param {string} projectId store 项目 id(worktree 组的 --project 语义是 id,项目路径在 CLI 侧从记录读)
 * @returns {Promise<string[]>}
 */
async function listBranches(projectId) {
  if (typeof projectId !== "string" || projectId === "") return [];
  try {
    const data = await callCli(["worktree", "branches", "--project", projectId]);
    const list = Array.isArray(data?.branches)
      ? data.branches.filter((b) => typeof b === "string" && b !== "")
      : [];
    return list;
  } catch (error) {
    console.log(`projects: 读不到分支列表:${errorText(error)}`);
    return [];
  }
}

/** 名称是否与已有 worktree 的分支撞车(只提示、不禁用输入;提交前再判一次)。 */
function branchTaken(state) {
  const name = state.name.trim();
  if (name === "") return false;
  return state.worktrees.some((entry) => entry && typeof entry.branch === "string" && entry.branch === name);
}

/** 小标签(与出厂 prompt mod 的 label 同形,文案中文)。 */
function fieldLabel(text, t) {
  return div().pt(14).pb(6).text_size(11.5).text_color(t.dim).child(text);
}

/** 弹层按钮:disabled 时灰显且点击不生效(提交期间显示「创建中…」)。 */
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

/** 重绘本层;这一层若已被宿主关掉(Esc),notify 会抛,不该冒到宿主的 errors。 */
function repaint(cx) {
  try {
    cx.notify();
  } catch {
    // 弹层已关:结果只由 toast 报告
  }
}

/** 关掉本弹层一次并记账:任务结束时不再关第二次(Esc 已被宿主关掉时按 id 再关也是空操作)。 */
function closeSelf(state) {
  if (state.closed) return;
  state.closed = true;
  if (typeof state.overlay === "string" && state.overlay !== "") closeOverlay(state.overlay);
}

/**
 * 提交:名称非空、分支没被占用才动手。J-019:输入层是弹层副本,提交后的 CLI 流程(exec)
 * 只能由主副本执行——校验通过即写 create 信号(reqAt=at)交主副本泵,弹层不关、置 busy
 * 进「创建中…」;收尾(T1)由 renderDialog 开头的 consumeResultIfMine 读 result 信号:
 * 成功关层、失败错误常驻可改可重试。
 * @param {any} state
 * @param {import("gpui-kit").Context} cx 事件处理器的 Context(只在本函数内用)
 */
function submit(state, cx) {
  if (state.busy || state.loading) return;
  const name = state.name.trim();
  if (name === "") {
    state.error = "名称不能为空";
    cx.notify();
    return;
  }
  if (state.base.trim() === "") {
    state.error = "起点分支不能为空(填当前分支名即可)";
    cx.notify();
    return;
  }
  if (branchTaken(state)) {
    state.error = `分支「${name}」已被占用:换个名称,或先处理那份工作副本`;
    cx.notify();
    return;
  }
  const at = Date.now();
  state.submittedAt = at; // 记本次提交时间戳:render 只认 reqAt 匹配的 result 信号
  state.busy = true;
  state.error = null;
  setShared(WORKTREE_SIGNAL_KEY, {
    action: "create",
    projectId: state.projectId,
    path: state.path,
    spaceId: state.spaceId,
    name,
    base: state.base.trim(),
    at
  });
  cx.notify(); // 不关弹层:保持打开进「创建中…」,收尾交给 consumeResultIfMine(T1)
}
/**
 * 用途:render 期间纯读结果信号(reqAt 匹配自己才认);成功关层、失败恢复可改可重试(T1)。
 * 怎么用:renderDialog 开头调用;shared() 是内存快照读,弹层副本安全(J-019);setShared
 * 会让所有副本同步重渲,主侧任务收尾写 result 的那一帧本函数必然被调到。
 * 出错时:信号缺失/不匹配 → 无动作,维持「创建中」;Esc 强关后本层已被宿主销毁,不再 render。
 * @param {any} state createWorktreeDialog 建的状态
 */
function consumeResultIfMine(state) {
  const s = /** @type {any} */ (shared(WORKTREE_SIGNAL_KEY));
  if (!s || s.action !== "result" || s.reqAt !== state.submittedAt) return;
  if (s.ok) {
    closeSelf(state); // 成功即关(agent 菜单主侧已弹)
    return;
  }
  state.busy = false; // 失败:错误常驻、可改可重试
  state.error = s.message || "创建失败";
  state.submittedAt = null; // 防同一帧重复消费
}

/**
 * 真正建 worktree 目录与分支(create 信号的执行体,由主副本泵 spawn 调用,J-019):
 * is-root 再判一次(打开输入层之后仓库可能已变)→ worktree create → 弹 agent 菜单
 * (worktree 上下文随菜单带出;用户选中后经 projects.sessionStartSignal 回主侧
 * openNewSession 开终端、建 worktree 会话记录)。弹层里手选「Esc」时目录留存、无会话记录,
 * 结果由 toast 兜底报告。
 * 收尾(T1):finally 写 result 信号(reqAt=提交时 at)交弹层 render 读——成功弹层自己关,
 * 失败错误常驻弹层内可改可重试;失败 toast 保留,两类收尾互不依赖。
 * 出错时:不抛;失败 toast 中文(已建目录写在正文里,便于收尾),result.ok=false。
 * @param {{projectId: string, path: string, spaceId: string | null, name: string, base: string, at: number}} payload create 信号载荷(at 即提交时间戳,收尾作 reqAt 回传)
 * @param {import("gpui-kit").AsyncContext} cx
 */
export async function runWorktreeCreate(payload, cx) {
  const name = payload.name;
  const base = payload.base;
  const reqAt = payload.at; // T1:提交时载荷的 at,收尾作 reqAt 回传(弹层按键匹配)
  let folder = "";
  let ok = false;
  let message = "";
  try {
    const root = await callCli(["worktree", "is-root", "--project", payload.projectId]); // 回归修复:此行被 7f359bc4 误删
    if (root?.isRoot !== true) {
      throw Object.assign(new Error("项目目录不是 git 仓库根,无法建工作副本"), { code: "WORKTREE_NOT_ROOT" });
    }
    const created = await callCli([
      "worktree",
      "create",
      "--project",
      payload.projectId,
      "--name",
      name,
      "--base",
      base
    ]);
    folder = created && typeof created.path === "string" ? created.path : "";
    const branch = created && typeof created.branch === "string" && created.branch !== "" ? created.branch : name;
    // J-019:开终端、建记录的 CLI 流程由 agent 菜单信号链在主侧执行——这里只建目录/分支,
    // 然后弹出 agent 菜单(主侧任务里 openOverlay 正常,T17 同通道);选中后经
    // projects.sessionStartSignal 回主侧 openNewSession(worktree 版)。
    openAgentMenu({
      projectId: payload.projectId,
      path: folder,
      worktree: { path: folder, branch, base }
    });
    ok = true;
  } catch (error) {
    message = errorText(error);
    const tail = folder !== "" ? `;工作副本已建在 ${folder}` : "";
    notify({ title: "建 worktree 会话失败", body: `${message}${tail}`, level: "error" });
  } finally {
    // 结果回传(T1):同键覆盖 create 信号;快泵对 result 直接跳过,只有弹层 render 读它收尾。
    setShared(WORKTREE_SIGNAL_KEY, {
      action: "result",
      projectId: payload.projectId,
      reqAt,
      ok,
      message,
      at: Date.now()
    });
  }
}

/**
 * 用途:起点分支输入 + 可筛选下拉(交互同 herdr 设置的字体选择:聚焦展开、输入即筛、点选回填)。
 * 怎么用:trigger 就是原输入框(Input.new(state.baseInput)),state.picking 时经 Popup 在其下方
 * 锚出候选列表;筛选词即输入框当前值(state.base),HEAD 分支(branches[0],CLI 排最前)带「当前」标记。
 * 出错退化:branches 为空(没读到)时列表只出提示行,输入框手输路径不变。
 * @param {any} state createWorktreeDialog 建的状态
 * @param {Record<string, any>} t palette() 的主题 token
 */
function branchField(state, t) {
  const trigger = Input.new(state.baseInput).h(36).px(10).rounded(9).border_1()
    .border_color(t.input).bg(t.background)
    .text_size(12.8).text_color(t.foreground);
  return Popup.new("projects-worktree-branch", trigger)
    .when(state.picking, (el) => el.content(branchList(state, t)));
}

/**
 * 用途:分支候选列表本体(branchField 的 Popup content)。
 * 怎么用:mouse_down_out 收起(不影响点选与输入);滚轮 stop_propagation 让列表先滚;
 * 空候选出提示行,手输路径不变。
 * @param {any} state createWorktreeDialog 建的状态
 * @param {Record<string, any>} t palette() 的主题 token
 */

function branchList(state, t) {
  const query = state.base.trim().toLowerCase();
  const head = state.branches.length > 0 ? state.branches[0] : "";
  const matches = query === ""
    ? state.branches.slice(0, 200)
    : state.branches.filter((b) => b.toLowerCase().includes(query)).slice(0, 200);
  const emptyHint = state.branches.length === 0
    ? "读不到分支列表,直接输入分支名"
    : "没有匹配的分支";
  const choose = (branch, cx) => {
    state.baseInput.set_value(branch);
    state.base = branch;
    state.picking = false;
    cx.notify();
  };
  const item = (branch) =>
    div().id(`projects-worktree-branch-${branch}`).px(10).py(5).rounded(6).cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click((_event, cx) => choose(branch, cx))
      .child(h_flex().gap(6).items_center()
        .child(div().text_size(12.8).text_color(t.foreground).child(branch))
        .when(branch === head, (el) => el
          .child(div().text_size(11).text_color(t.dim).child("当前"))));
  return v_flex()
    .id("projects-worktree-branch-list")
    .w(BRANCH_LIST_W)
    .on_mouse_down_out((_event, cx) => {
      state.picking = false;
      cx.notify();
    })
    .rounded(8).border_1().border_color(t.border).bg(t.background)
    .on_scroll_wheel((_event, cx) => cx.stop_propagation())
    .child(div().id("projects-worktree-branch-scroll").h(BRANCH_LIST_H).p(4)
      .overflow_y_scrollbar()
      .children(matches.length === 0
        ? [div().px(10).py(5).text_size(12).text_color(t.dim).child(emptyHint)]
        : matches.map(item)));
}
/** 弹层内容:两个输入 + 分支占用提示;内容函数在每次重绘时重跑,状态全在 state 上。 */
function renderDialog(state) {
  consumeResultIfMine(state); // T1:先读 result 信号收尾(成功已关层,失败错误常驻),再渲染
  const t = palette();
  const occupied = branchTaken(state);
  const hint = occupied
    ? `分支「${state.name.trim()}」已被占用:换个名称,或先处理那份工作副本`
    : "工作副本会建在 <项目>/.worktree/<名称>,分支同名称";
  const canSubmit = !state.busy && !state.loading && state.name.trim() !== ""
    && state.base.trim() !== "" && !occupied;
  return v_flex().id("projects-worktree-dialog")
    .track_focus(state.handle)
    .w_full().min_h(0).p(18).gap(2)
    .bg(t.popover).text_color(t.foreground)
    .child(h_flex().items_center()
      .child(div().flex_1().text_size(15).font_semibold().child("建 worktree 会话"))
      .child(div().text_size(11).text_color(t.dim).child("Esc")))
    .child(fieldLabel("名称", t))
    .child(Input.new(state.nameInput).h(36).px(10).rounded(9).border_1()
      .border_color(occupied ? t.blocked : t.input).bg(t.background)
      .text_size(12.8).text_color(t.foreground))
    .child(div().pt(5).text_size(11.5).text_color(occupied ? t.blocked : t.dim).child(hint))
    .child(fieldLabel("起点分支(必填:当前分支名)", t))
    .child(branchField(state, t))
    .when(state.error !== null, (el) => el
      .child(div().pt(8).text_size(11.5).text_color(t.blocked).child(String(state.error))))
    .child(h_flex().pt(16).gap(8).justify_end()
      .child(dialogButton("projects-worktree-cancel", "取消", false, state.busy, t, () => closeSelf(state)))
      .child(dialogButton(
        "projects-worktree-create",
        state.busy ? "创建中…" : "创建",
        true,
        !canSubmit,
        t,
        (cx) => submit(state, cx)
      )));
}

/**
 * 用途:打开「建 worktree 会话」的名称输入弹层(契约开发步骤 3)。
 * 怎么用:确认那层的任务里(is-root 判过之后)调用;经 openOverlay 开一层 dialog(props.dialog = "worktree"),
 * 状态与输入框由 createWorktreeDialog 在实例上建。分支候选在本函数(主副本侧)预取后经 props 下传:
 * 弹层副本的 init 任务里 exec 实测挂死(2026-12-08 落盘探针),而主副本的 exec
 * 通道(rail/observer 的 callCli 同路)一直正常 —— 数据取数留在主侧,弹层只渲染。
 * 出错时:不抛;预取失败按空表下传(弹层内手输路径仍在)。
 * @param {{id?: string, path?: string, spaceId?: string | null}} project 项目记录
 */
export async function openWorktreeDialog(project) {
  if (checking()) return; // herdr-app check 会真跑 init 链路:不弹层
  const projectId = project && typeof project.id === "string" ? project.id : "";
  const path = project && typeof project.path === "string" ? project.path : "";
  if (projectId === "" || path === "") {
    notify({ title: "无法建 worktree 会话", body: "项目记录缺少目录", level: "error" });
    return;
  }
  const spaceId = project && typeof project.spaceId === "string" ? project.spaceId : null;
  // 主侧预取(占用提示的 worktree list 与下拉候选的 branches):callCli 走 exec,
  // 弹层副本里 exec 实测挂死(2026-12-08 落盘探针),取数必须留在主副本,结果随 props 下传。
  // 两个只读 CLI 互不依赖,并行起(子进程各 ~150-300ms,串行白等一倍)。
  let worktrees = [];
  let branches = [];
  await Promise.all([
    listWorktrees(projectId)
      .then((list) => { worktrees = list; })
      .catch((error) => console.log(`projects: 读不到 worktree 列表:${errorText(error)}`)),
    callCli(["worktree", "branches", "--project", projectId])
      .then((data) => {
        branches = Array.isArray(data?.branches)
          ? data.branches.filter((b) => typeof b === "string" && b !== "")
          : [];
      })
      .catch((error) => console.log(`projects: 读不到分支列表:${errorText(error)}`))
  ]);
  openOverlay({
    mod: "projects",
    kind: "dialog",
    width: DIALOG_WIDTH,
    height: DIALOG_HEIGHT,
    // modal:点弹层外面不关(旧载体把 backdrop_dismissable 设成 false 的等价物);Esc 归宿主
    modal: true,
    props: { dialog: "worktree", projectId, path, spaceId, worktrees, branches }
  });
}

/**
 * 用途:为一层「建 worktree 会话」弹层建状态(由 main.js 的 init 按 props.dialog === "worktree" 调用)。
 * 怎么用:两个 InputState 与焦点句柄在这里建;worktree 列表与分支候选来自 props(主侧预取下传)。
 * @param {any} p 宿主给的 props(dialog/projectId/path/spaceId/worktrees/branches/overlay)
 * @param {import("gpui-kit").AsyncContext} cx init 给的 AsyncContext
 */
export function createWorktreeDialog(p, cx) {
  const state = {
    projectId: p && typeof p.projectId === "string" ? p.projectId : "",
    path: p && typeof p.path === "string" ? p.path : "",
    spaceId: p && typeof p.spaceId === "string" ? p.spaceId : null,
    overlay: p && typeof p.overlay === "string" ? p.overlay : "",
    name: "",
    base: "",
    // worktrees(占用提示)与 branches(下拉候选)都来自 props:主侧预取下传,
    // 弹层副本的 init 任务里 exec 实测挂死(2026-12-08 落盘探针),取数必须留在主副本。
    branches: Array.isArray(p && p.branches)
      ? p.branches.filter((b) => typeof b === "string" && b !== "")
      : [],
    worktrees: Array.isArray(p && p.worktrees) ? p.worktrees : [],
    picking: false,
    loading: false,
    busy: false,
    submittedAt: null, // 本次提交的 create 信号 at;render 只认 reqAt 匹配的 result(T1)
    error: null,
    closed: false,
    handle: null,
    nameInput: null,
    baseInput: null
  };
  state.nameInput = InputState.new({ placeholder: "例如 feat-login", value: "" });
  state.baseInput = InputState.new({ placeholder: "当前分支名;输入可筛选", value: "" });
  state.nameInput.on("change", (_event, icx) => {
    state.name = state.nameInput.value();
    icx.notify();
  });
  state.baseInput.on("change", (_event, icx) => {
    state.base = state.baseInput.value();
    icx.notify();
  });
  // 聚焦即展开候选(同 herdr 字体选择的「点开即搜」);收起靠点选、点外面(on_mouse_down_out)。
  // 不在 blur 收:点候选会先夺走焦点,blur 收起会变成「还没点上就没了」。
  state.baseInput.on("focus", (_event, icx) => {
    state.picking = true;
    icx.notify();
  });
  state.nameInput.on("submit", (_event, ecx) => submit(state, ecx));
  state.baseInput.on("submit", (_event, ecx) => submit(state, ecx));
  state.handle = cx.focus_handle();
  state.handle.focus();
  state.nameInput.focus();
  // 数据(worktrees/branches)已在 openWorktreeDialog 主侧预取、随 props 到位;副本不取数、不起任务:
  // 弹层副本的 init 任务里 exec 实测挂死(2026-12-08 落盘探针 r2 挂在 exec node -v),任务整体拆除。
  if (checking()) {
    return state;
  }
  return state;
}

/**
 * 用途:渲染「建 worktree 会话」弹层(由 main.js 的 render 按 props.dialog === "worktree" 分派)。
 * @param {any} state createWorktreeDialog 建的状态
 */
export function renderWorktreeDialog(state) {
  return renderDialog(state);
}
