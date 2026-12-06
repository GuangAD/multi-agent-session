// T13/T14 面板 mod 入口(spec 模块清单:home/mods/soloport-panels/ 一个 mod 两个部件)。
// 按 props().part 分发:files = 文件树 + 预览 + VS Code 打开(T13),
// changes = 变更列表 + drill-down diff + 分支与提交(T14);其余 part 一律返回空块,不占位、不报错。
// 两个部件各自建自己的状态与定时器(构造由本 init 调用,是活的宿主调用)。
//
// T26:本文件也是三个弹层的 overlay 入口 —— 同一个默认导出 View 既当布局块(Files / Changes 面板),
// 也当弹层(丢弃确认 / 分支切换 / 新建分支)。init 先读 props():带 dialog 键的副本是弹层
// (按 overlayRoute 建该层的实例状态,不建部件、不起定时器),其余是布局块(原行为不变);
// render 再按同一份 props 分派。旧弹层载体(gpui-kit 的 Window 对话框 API)在 herdr 0.1.20 的 mod
// 沙箱里静默无效,已换成 herdr 的 openOverlay(关闭只关自己那层:closeOverlay(props().overlay))。
//
// mod 纪律:不持有 cx、cx.timer 只在部件构造里注册、不用 setTimeout、无顶层 await、run() 恒返回 null。
import { View, div } from "gpui-kit";
import { props } from "herdr";
import FilesPart from "./files-tree.js";
import ChangesPart, { createDiscardDialog, renderDiscardDialog } from "./changes-list.js";
import {
  createBranchDialog,
  createNewBranchDialog,
  renderBranchDialog,
  renderNewBranchDialog
} from "./changes-branches.js";

/**
 * 宿主给的 props(弹层带 overlay 与 dialog 分派键,布局块是 { part, bare? })。
 * 分派键取 init 形参或 props() 任一份;overlay id 只承诺在 props() 里(herdr.d.ts),
 * 所以形参里缺 overlay 时从 props() 补上 —— 关闭弹层要靠它只关自己那层。
 * @param {any} [propsArg] init 的形参
 * @returns {any} 该副本的 props;两份都读不到时 null
 */
function overlayProps(propsArg) {
  const arg = propsArg && typeof propsArg === "object" && !Array.isArray(propsArg) ? propsArg : null;
  const value = props();
  const host = value && typeof value === "object" && !Array.isArray(value) ? value : null;
  const base = arg !== null && arg.dialog !== undefined ? arg : host;
  if (base === null) return null;
  if (base.overlay === undefined && host !== null && host.overlay !== undefined) {
    return { ...base, overlay: host.overlay };
  }
  return base;
}

/**
 * 弹层分派表(T26;键名与形状钉在 .review/T26-report.md):
 * props.dialog = "discard" | "branch" | "new-branch" → 三个弹层;
 * 没有这个键的就是布局块(Files / Changes 面板)。
 * @param {any} p overlayProps() 的结果
 * @returns {{create: (p: any, cx: import("gpui-kit").AsyncContext) => any, render: (state: any, cx: import("gpui-kit").Context) => any} | null}
 */
function overlayRoute(p) {
  if (p === null) return null;
  switch (p.dialog) {
    case "discard":
      return { create: createDiscardDialog, render: renderDiscardDialog };
    case "branch":
      return { create: createBranchDialog, render: renderBranchDialog };
    case "new-branch":
      return { create: createNewBranchDialog, render: renderNewBranchDialog };
    default:
      return null;
  }
}

export default class Panels extends View {
  /**
   * @param {any} propsArg 宿主给的 props(布局块:{ part, bare? };弹层:{ dialog, …, overlay })
   * @param {import("gpui-kit").AsyncContext} cx
   */
  init(propsArg, cx) {
    this.overlay = null;        // T26:弹层副本的层状态;null = 布局块(Files / Changes 面板)
    this.overlayRender = null;  // 该弹层的渲染函数(overlayRoute 给的;render 每帧重读 props() 复核)
    const first = overlayProps(propsArg);
    const route = overlayRoute(first);
    if (route !== null) {
      // 弹层副本:不建部件、不注册定时器、不持有 cx(状态自包含;cx 只用于 init 里的 handle/spawn)
      this.overlay = route.create(first, cx);
      this.overlayRender = route.render;
      return;
    }
    const part = props()?.part;
    if (part === "files") this.files = new FilesPart(cx);
    if (part === "changes") this.changes = new ChangesPart(cx);
  }

  render(cx) {
    if (this.overlay !== null) {
      // T26:弹层副本每次 render 重读 props() 分派;读不到时用建状态那份
      const route = overlayRoute(overlayProps());
      if (route !== null) return route.render(this.overlay, cx);
      return this.overlayRender(this.overlay, cx);
    }
    if (this.files) return this.files.render(cx);
    if (this.changes) return this.changes.render(cx);
    return div().size_full();
  }
}
