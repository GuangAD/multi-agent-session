// T16 设置弹窗:herdr 原生 Settings 之外的产品设置入口。
//
// 落点:spec 模块契约 settings.renderProductSettings、函数契约 openSettings()。
// 载体是 overlay mod(T16 决策 2):openSettings() → openOverlay({ mod: "soloport-settings", kind: "dialog" })。
// 本视图从 props() 取 overlay id,关闭按钮 closeOverlay(props().overlay);Esc 归宿主
// (dialog 的 Esc 关最上层弹层,自己再处理一次会关到别人那层)。
//
// 内容(2026-12-07 用户裁决,两次收窄后的最终形态):只剩产品设置两项(默认 agent、
// 关闭窗口时不再提示),写 CLI store(决策 4)。主题/外观/字体字号全部走 herdr 原生
// Settings(Ctrl+,)——主题卡可视化选择与字体 ± 控件曾在本弹窗,均按用户裁决移除。
//
// mod 纪律:无 npm、不持有 cx、cx.timer 不用、不用 setTimeout、无顶层 await、run() 恒返回 null;
// import 只有 gpui-kit / gpui-base / herdr 与自身相对路径(跨 mod 复用只能拷文件:herdr 不支持跨 mod 导入,
// 故 cli.js 是 home/mods/projects/cli.js 的剪裁副本)。
import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, openOverlay, props, theme } from "herdr";
import { loadAgentOptions, loadProductSettings, renderProductSettings } from "./product-settings.js";


/** 主题 token 是 Record<string, string>,gpui 侧要 Color:一处断言收口(同 rename-dialog.js)。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/**
 * 用途:关掉本弹层一次。overlay id 只从 props() 拿(宿主在 openOverlay 时注入),
 * 拿不到就不动作 —— 不猜、不去关别人那层。
 * 出错时:不抛。
 */
function closeSelf() {
  const overlay = props()?.overlay;
  if (typeof overlay === "string" && overlay !== "") closeOverlay(overlay);
}

/**
 * 用途:选中一套主题 —— 唯一写入口是 run("app.theme", { name })(决策 1):herdr 自己把
 * 主题名写进它的 settings.json,重启后仍是它;本 mod 不写 CLI 的 settings set。
 * 怎么用:卡片点击回调;run() 是同步命令,不需要 spawn。
 * 出错时:不抛;命令失败(未知主题名等)只 toast 一行中文,界面值不动(选中态仍由 settings() 派生)。
 * @param {string} name
 */

/**
 * 用途:打开设置弹窗(spec 函数契约 openSettings;T20 布局的 overlay 入口也用它)。
 * 怎么用:项目区标题行齿轮(tree.js)与布局入口调用;弹窗内容由本文件的默认导出视图渲染。
 * 出错时:不抛;check 里不弹(herdr-app check 会真跑 init/渲染链路)。
 */
export function openSettings() {
  if (checking()) return;
  openOverlay({ mod: "soloport-settings", kind: "dialog", width: 520, height: 360 });
}


export default class SettingsDialog extends View {
  /**
   * @param {any} _props overlay 的 props(本 mod 只认宿主注入的 overlay,不吃别的)
   * @param {import("gpui-kit").Context} cx
   */
  init(_props, cx) {
    /** 产品设置与下拉的界面状态:唯一真值在 CLI store,这里是它的投影。
     *  product/agents 为 null 表示还没读回来(界面显示「正在读取」)。 */
    this.state = {
      product: null,
      productError: null,
      agents: null,
      agentsFailed: false,
      agentListOpen: false,
    };
    if (checking()) return; // herdr-app check 会真跑 init:不 exec(读 CLI 留到活宿主)
    cx.spawn(async (acx) => {
      const loaded = await loadProductSettings();
      this.state.product = loaded.settings;
      this.state.productError = loaded.error;
      acx.notify();
      const agents = await loadAgentOptions();
      this.state.agents = agents.options;
      this.state.agentsFailed = agents.failed;
      acx.notify();
    });
  }

  render() {
    const t = palette();
    return v_flex().id("soloport-settings").size_full().p(18).gap(2)
      .bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().child("设置"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      // 2026-12-07 用户裁决:主题卡也去掉,主题与外观全部走 herdr 原生 Settings(Ctrl+,)。
      // 内容只剩产品设置两项;无滚动必要,scroll 容器一并简化掉。
      .child(renderProductSettings(this.state))
      .child(h_flex().flex_none().pt(10).justify_end()
        .child(h_flex().id("settings-close").h(32).px(14).items_center().rounded(8)
          .bg(t.solid).text_color(t.solid_foreground).text_size(12.5).font_medium()
          .cursor_pointer().hover((style) => style.opacity(0.88))
          .on_click(() => closeSelf())
          .child("关闭")));
  }
}
