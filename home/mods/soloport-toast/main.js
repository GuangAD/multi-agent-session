// T18 通知呈现:克隆出厂 toast 的「点击执行 action 并关闭」语义,样式与出厂不同。
// 每次 notify() 都由 herdr 先判过「用户没盯该会话」才发到本 mod(herdr.d.ts notify 注释、
// brief 第 5 节第 60 条),这里不再二次判断,也无法从 props() 反查聚焦会话。
// init() 发起一次系统通知投递;渲染始终先画出窗口内 toast,投递成功才关覆盖层,失败加一行提示。
// mod 纪律:无 npm、不持有 cx(cx 只在 init() 里起一次任务)、不用 setTimeout、无顶层 await、run() 无返回值。
// 颜色只取 theme() token;Record → Color 的断言只在 palette() 一处收口,不新增类型面诊断。

import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, props, run, theme } from "herdr";
import { deliver } from "./deliver.js";

/**
 * @typedef {import("./deliver-windows.js").ToastProps} ToastProps
 */

/** 图标缺失时的状态点配色(token 名,照出厂 DOT 表)。 */
const DOT = { error: "blocked", warning: "working", success: "done", info: "accent" };

function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** herdr 的 notify() 保证 title 是字符串;空串兜底为中文,不改写 body。 */
function titleOf(p) {
  return typeof p.title === "string" && p.title !== "" ? p.title : "通知";
}

/**
 * 用途:窗口内 toast 渲染(系统通知失败时的留存形态)。
 * 怎么用:render() 调 renderToast(p);failed=true 时追加「系统通知不可用」。
 * 出错时:不抛;on_click 先执行 action,再关闭本覆盖层(与出厂一致)。
 * @param {ToastProps} p
 * @param {boolean} [failed]
 * @returns {unknown}
 */
export function renderToast(p, failed = false) {
  const t = palette();
  const dot = t[DOT[p.level] ?? "accent"];
  const overlay = p.overlay;
  return h_flex()
    .id("toast")
    .size_full()
    .rounded(12)
    .border_1()
    .border_color(t.border)
    .bg(t.surface)
    .shadow_lg()
    .px(16)
    .py(12)
    .gap(12)
    .items_center()
    .cursor_pointer()
    .hover((s) => s.bg(t.raised))
    .on_click(() => {
      if (p.action?.name) run(p.action.name, p.action.args ?? {});
      if (typeof overlay === "string") closeOverlay(overlay);
    })
    .child(div().w(3).h(36).rounded(2).flex_none().bg(dot))
    .child(p.icon ? image(p.icon).w(20).h(20).flex_none() : div().size(10).rounded(5).flex_none().bg(dot))
    .child(
      v_flex()
        .flex_1()
        .min_w(0)
        .overflow_hidden()
        .gap(2)
        .child(div().truncate().font_semibold().text_size(13).text_color(t.foreground).child(titleOf(p)))
        .when(typeof p.body === "string" && p.body !== "", (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(p.body)))
        .when(failed, (el) => el.child(div().text_size(11).text_color(t.blocked).child("系统通知不可用")))
    );
}

export default class SoloportToast extends View {
  init(_props, cx) {
    this.failed = false;
    // herdr-app check 会真跑 init():不在这里发起任何系统通知。
    if (checking()) return;
    const p = props() ?? {};
    cx.spawn(async () => {
      try {
        if (await deliver(p)) {
          if (typeof p.overlay === "string") closeOverlay(p.overlay);
          return;
        }
      } catch {
        // deliver 自身不抛;closeOverlay 异常也按投递失败处理,保留窗口内 toast。
      }
      this.failed = true;
      cx.notify();
    });
  }

  render() {
    // renderToast 按契约回 unknown;gpui 的 render 要具体 Element,在此一处收口。
    return /** @type {import("gpui-kit").NativeElement} */ (renderToast(props() ?? {}, this.failed === true));
  }
}
