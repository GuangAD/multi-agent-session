// T14 分支栏与两个弹层:当前分支 + 可搜索的切换列表、新建分支的名字输入
// (brief 第 7 节 I2 第 15 条)。
// Why 自绘而不用户出厂 confirm / prompt:nextCommand() 只回命令名、不回参数(T12 已踩过),
// 分支名必须随确认回传,所以照 home/mods/projects/rename-dialog.js 的做法自绘:
// window.open_dialog(renderFn, { escape_dismissable: false, backdrop_dismissable: false })
// + InputState + cx.spawn(async () => …, { owner: null })。
// 弹层是独立 view:它的 cx.notify() 只重绘弹层,所以动作完成后只把「该刷新」标记交给部件
// (part.forceRefresh),由部件的 500ms 定时器带部件自己的 cx 去强制刷新。
// 先取数据再开层(契约):分支列表先在任务里取到,再 open_dialog;取不到只 toast,不开空层。
// mod 纪律:不持有 cx、无 setTimeout、无顶层 await、run() 恒返回 null;import 只到 gpui-kit /
// gpui-base / herdr 与自身相对路径。
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { checking, notify, theme } from "herdr";
import { createBranch, listBranches, switchBranch } from "./git-ops.js";

/** 主题 token 在 herdr 侧是 Record<string, string>,gpui 侧 bg/border 要 Color(`#${string}`):
 *  在这里一次断言收口,新文件不新增类型面诊断(与 rename-dialog.js 的 palette() 同款)。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** 弹层方法挂在**全局** `window` 上(gpui-kit 的 `declare var window: Window`),不在 herdr 导出里:
 *  herdr 的 `window()` 是读数函数,从 herdr 导入同名符号会遮蔽全局 window(评审 C1)。 */
function dialogs() {
  return /** @type {any} */ (globalThis.window);
}

/** 失败原因 → 一行中文里的原文(git 的 stderr 已由 git-ops.js 包进 message)。 */
function errorText(error) {
  return String(error?.message ?? error);
}

/** 关掉本弹层一次并记账:任务结束时不再关第二次(可能关到别人那层)。 */
function closeSelf(state) {
  if (state.closed) return;
  state.closed = true;
  dialogs().close_dialog();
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
 * 怎么用:onClick 拿点击事件的 cx 去取分支;不取 focus handle(点面板不夺终端键盘焦点)。
 * @param {Record<string, any>} t 主题 token
 * @param {string} branch 当前分支名("" 表示 detached 或非仓库)
 * @param {(cx: any) => void} onClick
 */
export function renderBranchBar(t, branch, onClick) {
  return h_flex().id("panels-changes-branch").h(24).flex_none().px(8).gap(5).items_center().rounded(6)
    .bg(t.raised).cursor_pointer().hover((style) => style.bg(t.hover))
    .on_click((_event, cx) => onClick(cx))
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
function branchRow(part, state, name, t) {
  const current = name === state.current;
  return h_flex().id(`panels-changes-branch-${name}`).h(28).flex_none().px(8).gap(6).items_center().rounded(6)
    .when(current, (el) => el.bg(t.selected))
    .hover((style) => style.bg(t.hover)).cursor_pointer()
    .on_click((_event, cx) => pick(part, state, name, cx))
    .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(current ? t.foreground : t.muted).child(name))
    .when(current, (el) => el.child(div().text_size(10.5).text_color(t.dim).child("当前")));
}

/**
 * 用途:切到某个分支(点击行或搜索框回车)。
 * 怎么用:失败把 git 原文留在弹层里(不关层,换一个分支还能继续);成功后关层、toast、
 *   并把 part.forceRefresh 交给部件的定时器去强制刷新。
 */
function pick(part, state, name, cx) {
  if (state.busy) return;
  if (name === state.current) {
    closeSelf(state);
    return;
  }
  state.busy = true;
  state.error = null;
  cx.notify();
  const cwd = part.root, on = part.on, context = part.context;
  cx.spawn(async () => {
    try {
      await switchBranch(cwd, name, on);
    } catch (error) {
      state.error = errorText(error);
      state.busy = false;
      cx.notify();
      return;
    }
    if (part.current(context)) part.forceRefresh = true;
    notify({ title: "已切换分支", body: name, level: "success" });
    closeSelf(state);
  }, { owner: null });
}

/** 分支弹层内容:标题 + 搜索框 + 分支列表 + 错误行;每次重绘重跑,状态全在 state 上。 */
function renderBranchDialog(part, state) {
  const t = palette();
  const list = filtered(state);
  return v_flex().id("panels-changes-branch-dialog")
    .track_focus(state.handle)
    .on_key_down((event, cx) => {
      if (event.key !== "escape" || state.busy) return;
      closeSelf(state);
      cx.stop_propagation();
    })
    .w_full().min_h(0).p(16)
    .bg(t.popover).text_color(t.foreground)
    .child(h_flex().items_center()
      .child(div().flex_1().text_size(15).font_semibold().child("切换分支"))
      .child(div().text_size(11).text_color(t.dim).child("Esc")))
    .child(div().h(12))
    .child(Input.new(state.input).h(34).px(10).rounded(9).border_1()
      .border_color(t.input).bg(t.background).text_size(12.8).text_color(t.foreground))
    .child(v_flex().id("panels-changes-branch-list").pt(8).max_h(260).overflow_y_scrollbar()
      .children(list.map((name) => branchRow(part, state, name, t)))
      .when(list.length === 0, (el) => el.child(div().p(8).text_size(12).text_color(t.dim).child("没有匹配的分支"))))
    .when(state.error !== null, (el) => el.child(div().pt(8).text_size(11.5).text_color(t.blocked).child(String(state.error))));
}

/** 在任务里取到分支列表后再开层(先取数据再开层;取不到只 toast)。 */
function showBranchDialog(part, cx, branches) {
  const state = {
    branches,
    current: part.branch,
    query: "",
    busy: false,
    error: null,
    closed: false,
    handle: cx.focus_handle(),
    input: InputState.new({ placeholder: "搜索分支" })
  };
  state.input.on("change", (_event, icx) => {
    state.query = state.input.value();
    icx.notify();
  });
  state.input.on("submit", (_event, ecx) => {
    const first = filtered(state).find((name) => name !== state.current);
    if (first !== undefined) pick(part, state, first, ecx);
  });
  dialogs().open_dialog(() => renderBranchDialog(part, state), { escape_dismissable: false, backdrop_dismissable: false });
  state.handle.focus();
  state.input.focus();
}

/**
 * 用途:打开分支切换弹层(顶部分支栏点击)。
 * 怎么用:part 是 Changes 部件(取 cwd / on / branch);cx 是点击事件的 Context。
 * 出错时:不抛;列分支失败 toast「无法读取分支」,不开层。
 */
export function openBranchPopup(part, cx) {
  if (checking()) return; // herdr-app check 会真跑渲染链路:不弹层
  if (!part.root) return;
  const cwd = part.root, on = part.on, context = part.context;
  cx.spawn(async (cx) => {
    let branches;
    try {
      branches = await listBranches(cwd, on);
    } catch (error) {
      notify({ title: "无法读取分支", body: errorText(error), level: "error" });
      return;
    }
    if (!part.current(context)) return;
    showBranchDialog(part, cx, branches);
  });
}

/** 提交新建分支:名字非空才动手;成功后关层、toast、交 part.forceRefresh 刷新。 */
function submitCreate(part, state, cx) {
  if (state.busy) return;
  const name = state.value.trim();
  if (name === "") {
    state.error = "分支名不能为空";
    cx.notify();
    return;
  }
  state.busy = true;
  state.error = null;
  cx.notify();
  const cwd = part.root, on = part.on, context = part.context;
  cx.spawn(async () => {
    try {
      await createBranch(cwd, name, on);
    } catch (error) {
      state.error = errorText(error);
      state.busy = false;
      cx.notify();
      return;
    }
    if (part.current(context)) part.forceRefresh = true;
    notify({ title: "已新建分支", body: name, level: "success" });
    closeSelf(state);
  }, { owner: null });
}

/** 新建分支弹层内容:标题 + 一个输入 + 错误行 + 取消/新建。 */
function renderCreateDialog(part, state) {
  const t = palette();
  return v_flex().id("panels-changes-new-branch-dialog")
    .track_focus(state.handle)
    .on_key_down((event, cx) => {
      if (event.key !== "escape" || state.busy) return;
      closeSelf(state);
      cx.stop_propagation();
    })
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
      .child(dialogButton("panels-changes-new-branch-cancel", "取消", false, state.busy, t, () => closeSelf(state)))
      .child(dialogButton("panels-changes-new-branch-ok", state.busy ? "新建中…" : "新建", true, state.busy, t,
        (ecx) => submitCreate(part, state, ecx))));
}

/**
 * 用途:打开新建分支弹层(工具条「新建分支」)。
 * 怎么用:part 是 Changes 部件;cx 是点击事件的 Context。
 * 出错时:不抛;名字空就地提示,git 失败把原文留在弹层里。
 */
export function openCreateBranchDialog(part, cx) {
  if (checking()) return;
  if (!part.root) return;
  const state = {
    value: "",
    busy: false,
    error: null,
    closed: false,
    handle: cx.focus_handle(),
    input: InputState.new({ placeholder: "新分支名" })
  };
  state.input.on("change", (_event, icx) => {
    state.value = state.input.value();
    icx.notify();
  });
  state.input.on("submit", (_event, ecx) => submitCreate(part, state, ecx));
  dialogs().open_dialog(() => renderCreateDialog(part, state), { escape_dismissable: false, backdrop_dismissable: false });
  state.handle.focus();
  state.input.focus();
}
