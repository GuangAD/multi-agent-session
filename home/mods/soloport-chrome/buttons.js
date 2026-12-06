// 自绘标题栏(T17):一行 34px 的标题条 + 窗口按钮 + 供布局拖动用的空白区。
// 窗口拖动没有 herdr 命令面:commands.rs 只有 window.close/minimize/maximize;出厂做法是在布局节点
// 写 "window_drag": true(titlebar.rs / window.rs 把按下转成 window.start_window_move)。所以本 mod
// 只画一个不带事件处理器的中间区域,让布局的 window_drag 收到按下;按钮各自 stop_propagation,
// 不把交互元素卷进拖动区。
//
// 平台口径按 window()?.buttons 与 platform:Windows/Linux 的 titlebar:none 会返回 buttons:true,
// 画「─ ▢ ✕」;macOS 三灯是系统画的(buttons:false),这里只留出左侧位置,不叠自绘按钮。
// 颜色只取 theme() token;Record→Color 的断言只在 palette() 一处收口,不新增类型面诊断。
// 焦点纪律:按钮不用 Input、不建 focus_handle、不 focus(),不夺终端键盘焦点。

import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, theme, window } from "herdr";

/** 契约钉死的标题栏行高。 */
export const TITLEBAR_H = 34;

function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/** 自有控件:按下即停传播,布局的 window_drag 不会把按钮按下当成拖窗。 */
function own(element) {
  return element
    .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
    .on_mouse_down("right", (_event, cx) => cx.stop_propagation());
}

function windowButton(id, label, tooltip, action, t, danger) {
  return own(
    div()
      .id(id)
      .size(26)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_size(14)
      .text_color(t.muted)
      .tooltip(tooltip)
      .hover((style) => danger
        ? style.bg(t.blocked).text_color(t.solid_foreground)
        : style.bg(t.hover).text_color(t.foreground))
      .on_click(action)
      .child(label)
  );
}

/**
 * 用途:渲染标题栏(spec chrome.requestClose 的按钮入口)。
 * 怎么用:传入 main.js 的 requestClose;最小化/最大化直接 run 全局命令,关闭先走确认链。
 * @param {() => Promise<void>} requestClose
 */
export function titleBar(requestClose) {
  const t = palette();
  const w = window();
  const mac = w?.platform === "macos";
  const drawButtons = w?.buttons === true;
  // macOS 系统三灯固定在左上;留出位置,标题与拖动区都从灯右边开始。
  const leftPad = mac && !w?.fullscreen ? 76 : 10;

  const close = (_event, cx) => {
    // cx 只作这次任务的入口,不存到视图上;等待 CLI 读设置期间不持有事件帧的 cx。
    cx.spawn(async () => {
      await requestClose();
    });
  };

  const controls = drawButtons
    ? h_flex().id("soloport-chrome-buttons").flex_none().gap(2).pr(6)
        .child(windowButton("chrome-minimize", "─", "最小化", () => run("window.minimize"), t, false))
        .child(windowButton("chrome-maximize", "▢", "最大化或还原", () => run("window.maximize"), t, false))
        .child(windowButton("chrome-close", "✕", "关闭窗口", close, t, true))
    : h_flex().flex_none().w(0);

  return h_flex()
    .id("soloport-chrome")
    .h(TITLEBAR_H)
    .w_full()
    .flex_none()
    .items_center()
    .pl(leftPad)
    .bg(t.chrome)
    .border_b(1)
    .border_color(t.border)
    .text_size(12.5)
    // 中间区保持纯布局:没有 on_mouse_down / on_click,布局节点的 window_drag 才能接到拖动。
    .child(h_flex().id("soloport-chrome-drag").h_full().flex_1().min_w(0).items_center()
      .child(div().truncate().font_medium().text_color(t.muted).child("Soloport")))
    .child(controls);
}
