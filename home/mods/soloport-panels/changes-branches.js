// T14 分支栏与两个弹层:当前分支 + 可搜索的切换列表、新建分支的名字输入
// (brief 第 7 节 I2 第 15 条)。
// Why 自绘而不用户出厂 confirm / prompt:nextCommand() 只回命令名、不回参数(T12 已踩过),
// 分支名必须随确认回传,所以照 home/mods/projects/rename-dialog.js 的做法自绘:
// openOverlay 的 dialog 弹层 + InputState + cx.spawn(async () => …, { owner: null })。
//
// T26 载体:openOverlay({ mod: "soloport-panels", kind: "dialog", width, height, modal: true,
//   props: { dialog: "branch", current } | { dialog: "new-branch" } }),
// 视图状态由 main.js 的 init 经 createBranchDialog() / createNewBranchDialog() 建在 overlay 实例上
// (焦点句柄、输入值、候选列表、加载态都在 init 里建),render 经 props().dialog 分派到对应渲染函数。
// 弹层不闭包捕获调用方状态:目录与机器由 location() 现读,分支列表在 init 的任务里取。
// 关闭只关自己这层(closeOverlay(props().overlay));动作执行前先关层;Esc 归宿主。
// 旧载体(gpui-kit 的 Window 对话框 API)在 herdr 0.1.20 的 mod 沙箱里静默无效,已弃用。
//
// 刷新:弹层动作写的是磁盘(git 写),不再给部件留标记 —— 部件的 watchFolder 挂在仓库根上报脏、
// 另有 10 秒兜底轮询,它用自己的 cx 刷新(弹层是独立 view,拿它的 cx.notify() 通知部件是错的)。
//
// mod 纪律:不持有 cx、无 setTimeout、无顶层 await、run() 恒返回 null;import 只到 gpui-kit /
// gpui-base / herdr 与自身相对路径。
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { checking, closeOverlay, notify, openOverlay, theme } from "herdr";
import { createBranch, listBranches, switchBranch } from "./git-ops.js";
import { location } from "./files-tree.js";

/** 弹层尺寸(设计值):标题 + 搜索框 + 列表(约 8 行)+ 两行余量;列表自己撑满剩下的高度并滚动。 */
const BRANCH_DIALOG_WIDTH = 420;
const BRANCH_DIALOG_HEIGHT = 340;
/** 新建分支输入层:标题 + 一行说明 + 一个输入 + 取消/新建两按钮(与 rename 弹层同形)。 */
const NEW_BRANCH_DIALOG_WIDTH = 420;
const NEW_BRANCH_DIALOG_HEIGHT = 240;

/** 主题 token 在 herdr 侧是 Record<string, string>,gpui 侧 bg/border 要 Color(`#${string}`):
 *  在这里一次断言收口,新文件不新增类型面诊断(与 rename-dialog.js 的 palette() 同款)。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** 失败原因 → 一行中文里的原文(git 的 stderr 已由 git-ops.js 包进 message)。 */
function errorText(error) {
  return String(error?.message ?? error);
}

/** 重绘本层;这一层若已被宿主关掉(Esc),notify 会抛,不该冒到宿主的 errors。 */
function repaint(cx) {
  try {
    cx.notify();
  } catch {
    // 弹层已关:读取结果只由 toast 报告
  }
}

/** 关掉本层的 overlay id(拿不到就不动作:不猜、不去关别人那层)。 */
function closeLayer(state) {
  if (typeof state.overlay === "string" && state.overlay !== "") closeOverlay(state.overlay);
}

/** 关掉本弹层一次并记账:取消按钮用;动作路径直接记账 + closeLayer(动作归属于已关掉的弹层)。 */
function closeSelf(state) {
  if (state.closed) return;
  state.closed = true;
  closeLayer(state);
}

/** 弹层按钮:disabled 时灰显且点击不生效。 */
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

/**
 * 用途:顶部分支栏(当前分支 + 下拉箭头),点击弹切换列表。
 * 怎么用:onClick 只开弹层(不取 focus handle,点面板不夺终端键盘焦点)。
 * @param {Record<string, any>} t 主题 token
 * @param {string} branch 当前分支名("" 表示 detached 或非仓库)
 * @param {() => void} onClick
 */
export function renderBranchBar(t, branch, onClick) {
  return h_flex().id("panels-changes-branch").h(24).flex_none().px(8).gap(5).items_center().rounded(6)
    .bg(t.raised).cursor_pointer().hover((style) => style.bg(t.hover))
    .on_click(() => onClick())
    .child(div().text_size(10.5).text_color(t.dim).child("分支"))
    .child(div().max_w(150).min_w(0).truncate().text_size(11.5).text_color(t.foreground).child(branch || "无"))
    .child(svg("mods/soloport-panels/chevron-down.svg").size(10).flex_none().text_color(t.dim));
}

/** 搜索框里过滤后的分支(不区分大小写的子串匹配)。 */
function filtered(state) {
  const query = state.query.trim().toLowerCase();
  return state.branches.filter((name) => query === "" || name.toLowerCase().includes(query));
}

/** 一个分支行:当前分支带「当前」标与选中底;点击切换。 */
function branchRow(state, name, t) {
  const current = name === state.current;
  return h_flex().id(`panels-changes-branch-${name}`).h(28).flex_none().px(8).gap(6).items_center().rounded(6)
    .when(current, (el) => el.bg(t.selected))
    .hover((style) => style.bg(t.hover)).cursor_pointer()
    .on_click((_event, cx) => pick(state, name, cx))
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(current ? t.foreground : t.muted).child(name))
    .when(current, (el) => el.child(div().text_size(10.5).text_color(t.dim).child("当前")));
}

/**
 * 用途:切到某个分支(点击行或搜索框回车)。
 * 怎么用:动作执行前先关本层(任务 owner: null,不随弹层关掉);成功后 toast,
 *   失败把 git 原文 toast 出来(层已关,不再留在层里)。
 */
function pick(state, name, cx) {
  if (state.closed) return;
  if (name === state.current) {
    closeSelf(state);
    return;
  }
  const { cwd, on } = location();
  state.closed = true;
  cx.spawn(async () => {
    try {
      await switchBranch(cwd, name, on);
    } catch (error) {
      notify({ title: "切换分支失败", body: errorText(error), level: "error" });
      return;
    }
    notify({ title: "已切换分支", body: name, level: "success" });
  }, { owner: null });
  closeLayer(state);
}

/**
 * 用途:渲染分支切换弹层(由 main.js 的 render 按 props.dialog === "branch" 分派)。
 * 怎么用:内容函数每次重绘重跑,状态全在 state 上。
 * @param {any} state createBranchDialog 建的状态
 */
export function renderBranchDialog(state) {
  const t = palette();
  const list = filtered(state);
  return v_flex().id("panels-changes-branch-dialog")
    .track_focus(state.handle)
    .w_full().h_full().min_h(0).p(16)
    .bg(t.popover).text_color(t.foreground)
    .child(h_flex().items_center()
      .child(div().flex_1().text_size(15).font_semibold().child("切换分支"))
      .child(div().text_size(11).text_color(t.dim).child("Esc")))
    .child(div().h(12))
    .child(Input.new(state.input).h(34).px(10).rounded(9).border_1()
      .border_color(t.input).bg(t.background).text_size(12.8).text_color(t.foreground))
    .child(v_flex().id("panels-changes-branch-list").flex_1().min_h(0).pt(8).overflow_y_scrollbar()
      .children(list.map((name) => branchRow(state, name, t)))
      .when(state.error !== "", (el) => el.child(div().p(8).text_size(12).text_color(t.blocked).child(`无法读取分支:${state.error}`)))
      .when(state.error === "" && !state.loading && list.length === 0, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child("没有匹配的分支"))));
}

/**
 * 用途:为一层分支切换弹层建状态(由 main.js 的 init 按 props.dialog === "branch" 调用)。
 * 怎么用:焦点句柄与搜索输入在 init 里建;分支列表在 init 的任务里取,取完 loading 落回 false
 *   并重绘(候选行随之出现)。取不到不关层:把 git 原文写在列表区,用户可 Esc 退出。
 * @param {any} p 宿主给的 props(dialog/current/overlay)
 * @param {import("gpui-kit").AsyncContext} cx init 给的 AsyncContext
 */
export function createBranchDialog(p, cx) {
  const state = {
    current: p && typeof p.current === "string" ? p.current : "",
    branches: [],
    loading: true,
    error: "",
    query: "",
    closed: false,
    overlay: p && typeof p.overlay === "string" ? p.overlay : "",
    handle: null,
    input: null
  };
  state.handle = cx.focus_handle();
  state.input = InputState.new({ placeholder: "搜索分支" });
  state.input.on("change", (_event, icx) => {
    state.query = state.input.value();
    icx.notify();
  });
  state.input.on("submit", (_event, ecx) => {
    const first = filtered(state).find((name) => name !== state.current);
    if (first !== undefined) pick(state, first, ecx);
  });
  state.handle.focus();
  state.input.focus();
  if (checking()) {
    state.loading = false;
    return state;
  }
  cx.spawn(async (acx) => {
    // Why 重试:弹层 init 时核心可能还没把 spaces/panes 报上来,location() 会给 null,
    // git 就会在应用目录里跑并报 "not a git repository"(真机实测)。等目录出来再读列表。
    let spot = location();
    for (let i = 0; i < 10 && (spot.cwd === null || spot.cwd === ""); i += 1) {
      await acx.sleep(100);
      spot = location();
    }
    const { cwd, on } = spot;
    if (cwd === null || cwd === "") {
      state.error = "未选择目录:先在终端里打开一个项目目录再切换分支";
      state.loading = false;
      repaint(acx);
      return;
    }
    let branches;
    try {
      branches = await listBranches(cwd, on);
    } catch (error) {
      // Why 不关层:读失败(临时不可读、不是仓库)不该让弹层凭空消失;把原文留在列表区,
      // 用户看得见原因,关不掉的动作也能自己 Esc 退出。
      state.error = errorText(error);
      state.loading = false;
      repaint(acx);
      return;
    }
    state.branches = branches;
    state.error = "";
    state.loading = false;
    repaint(acx);
  });
  return state;
}

/**
 * 用途:打开分支切换弹层(顶部分支栏点击)。
 * 怎么用:current 是面板上的当前分支名(只用于列表里的「当前」标);出错时:不抛。
 * @param {string} current
 */
export function openBranchDialog(current) {
  if (checking()) return; // herdr-app check 会真跑渲染链路:不弹层
  openOverlay({
    mod: "soloport-panels",
    kind: "dialog",
    width: BRANCH_DIALOG_WIDTH,
    height: BRANCH_DIALOG_HEIGHT,
    // modal:点弹层外面不关(旧载体把 backdrop_dismissable 设成 false 的等价物);Esc 归宿主
    modal: true,
    props: { dialog: "branch", current: typeof current === "string" ? current : "" }
  });
}

/** 提交新建分支:名字非空才动手;动作执行前先关层,成功后 toast,失败 toast git 原文。 */
function submitNewBranch(state, cx) {
  if (state.closed) return;
  const name = state.value.trim();
  if (name === "") {
    state.error = "分支名不能为空";
    cx.notify();
    return;
  }
  const { cwd, on } = location();
  state.closed = true;
  cx.spawn(async () => {
    try {
      await createBranch(cwd, name, on);
    } catch (error) {
      notify({ title: "新建分支失败", body: errorText(error), level: "error" });
      return;
    }
    notify({ title: "已新建分支", body: name, level: "success" });
  }, { owner: null });
  closeLayer(state);
}

/**
 * 用途:渲染新建分支弹层(由 main.js 的 render 按 props.dialog === "new-branch" 分派)。
 * 怎么用:内容函数每次重绘重跑,状态全在 state 上;名字空时「新建」禁用。
 * @param {any} state createNewBranchDialog 建的状态
 */
export function renderNewBranchDialog(state) {
  const t = palette();
  const empty = state.value.trim() === "";
  return v_flex().id("panels-changes-new-branch-dialog")
    .track_focus(state.handle)
    .w_full().min_h(0).p(18)
    .bg(t.popover).text_color(t.foreground)
    .child(h_flex().items_center()
      .child(div().flex_1().text_size(15).font_semibold().child("新建分支"))
      .child(div().text_size(11).text_color(t.dim).child("Esc")))
    .child(div().pt(14).pb(6).text_size(11.5).text_color(t.dim).child("分支名(从当前 HEAD 新建并切过去)"))
    .child(Input.new(state.input).h(36).px(10).rounded(9).border_1()
      .border_color(t.input).bg(t.background).text_size(12.8).text_color(t.foreground))
    .when(state.error !== null, (el) => el.child(div().pt(8).text_size(11.5).text_color(t.blocked).child(String(state.error))))
    .child(h_flex().pt(16).gap(8).justify_end()
      .child(dialogButton("panels-changes-new-branch-cancel", "取消", false, state.closed, t, () => closeSelf(state)))
      .child(dialogButton("panels-changes-new-branch-ok", "新建", true, empty || state.closed, t,
        (ecx) => submitNewBranch(state, ecx))));
}

/**
 * 用途:为一层新建分支弹层建状态(由 main.js 的 init 按 props.dialog === "new-branch" 调用)。
 * 怎么用:输入框与焦点句柄在 init 里建;Enter(input submit)与「新建」都走 submitNewBranch。
 * @param {any} p 宿主给的 props(dialog/overlay)
 * @param {import("gpui-kit").AsyncContext} cx init 给的 AsyncContext
 */
export function createNewBranchDialog(p, cx) {
  const state = {
    value: "",
    error: null,
    closed: false,
    overlay: p && typeof p.overlay === "string" ? p.overlay : "",
    handle: null,
    input: null
  };
  state.handle = cx.focus_handle();
  state.input = InputState.new({ placeholder: "新分支名" });
  state.input.on("change", (_event, icx) => {
    state.value = state.input.value();
    icx.notify();
  });
  state.input.on("submit", (_event, ecx) => submitNewBranch(state, ecx));
  state.handle.focus();
  state.input.focus();
  return state;
}

/**
 * 用途:打开新建分支弹层(工具条「新建分支」)。
 * 怎么用:不接收调用方状态;目录与机器在提交时现读(location()),分支名从输入框取。
 * 出错时:不抛;名字空就地提示(git 失败 toast 原文)。
 */
export function openNewBranchDialog() {
  if (checking()) return;
  openOverlay({
    mod: "soloport-panels",
    kind: "dialog",
    width: NEW_BRANCH_DIALOG_WIDTH,
    height: NEW_BRANCH_DIALOG_HEIGHT,
    modal: true,
    props: { dialog: "new-branch" }
  });
}
