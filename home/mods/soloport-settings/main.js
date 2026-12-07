// T16 设置弹窗:herdr 原生 Settings 之外的产品设置入口,主题选择做成可视化卡片。
//
// 落点:spec 模块契约 settings.renderThemeCard(卡片的纯渲染在 theme-cards.js,这里只组装)、
// 函数契约 openSettings()。载体是 overlay mod(T16 决策 2):
//   openSettings() → openOverlay({ mod: "soloport-settings", kind: "dialog", width: 520, height: 420 });
// 本视图从 props() 取 overlay id,关闭按钮 closeOverlay(props().overlay);Esc 归宿主
// (dialog 的 Esc 关最上层弹层,自己再处理一次会关到别人那层)。
//
// 三块内容:
//   1. 主题卡 — buildThemeCards() 按 themes() 顺序取白名单 9 套;选中即 run("app.theme", { name });
//      选中态从 settings()?.theme 派生(决策 3),不落本地状态。
//   2. 产品设置 — product-settings.js 的两个控件,写 CLI store(决策 4)。
//   3. 关闭按钮 — 只关自己这一层。
//
// mod 纪律:无 npm、不持有 cx、cx.timer 不用、不用 setTimeout、无顶层 await、run() 恒返回 null;
// import 只有 gpui-kit / gpui-base / herdr 与自身相对路径(跨 mod 复用只能拷文件:herdr 不支持跨 mod 导入,
// 故 cli.js 是 home/mods/projects/cli.js 的剪裁副本)。
import { View, div } from "gpui-kit";
import { Scrollbar, h_flex, v_flex } from "gpui-base";
import { checking, closeOverlay, notify, openOverlay, props, run, settings, theme } from "herdr";
import { patchHerdrSettings, readHerdrSettings } from "./herdr-settings.js";
import { renderFontSettings } from "./font-settings.js";
import { buildThemeCards, currentThemeName, renderThemeCard } from "./theme-cards.js";
import { loadAgentOptions, loadProductSettings, renderProductSettings } from "./product-settings.js";

/** 每行 3 张卡:520px 弹窗去掉内边距与两道 8px 间距正好三列(9 套 = 3×3)。 */
const THEMES_PER_ROW = 3;

/** 契约生产面之一:单张主题卡由 theme-cards.js 渲染(settings.renderThemeCard)。
 *  这里再导出一次,让本 mod 的对外面在一处就能看全(契约只认名字,不认文件)。 */
export { renderThemeCard };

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
 * 用途:选中一套主题 —— 唯一写入口是 run("app.theme", { name })(决策 1):herdr 自己把
 * 主题名写进它的 settings.json,重启后仍是它;本 mod 不写 CLI 的 settings set。
 *
 * 2026-12-07 用户裁决:浅色主题在深色外观下 app.theme 写不进可见半边,点了没反应。
 * 所以对浅色主题额外写 settings.json 的 appearance:"light" + theme:name,并提示重启生效。
 * 深色主题维持原路(run app.theme 即时生效)。
 *
 * 怎么用:卡片点击回调;run() 是同步命令;写文件是异步任务,用 spawn。
 * 出错时:不抛;命令/写失败只 toast 一行中文,界面值不动(选中态仍由 settings() 派生)。
 * @param {string} name
 * @param {boolean} light 该卡是否浅色主题
 * @param {import("gpui-kit").Context} cx
 */
function applyTheme(name, light, cx) {
  try {
    run("app.theme", { name });
  } catch (error) {
    notify({ title: "切换主题失败", body: String(error), level: "error" });
    return;
  }
  if (!light) return;
  // 浅色主题:app.theme 只写 dark 槽,可见外观没变;写 settings.json 让重启后进入浅色外观。
  cx.spawn(async () => {
    const ok = await patchHerdrSettings({ appearance: "light", theme: name });
    notify({
      title: ok ? "已选择浅色主题" : "浅色主题写入失败",
      body: ok ? `${name}:重启 Soloport 后以浅色外观显示` : "无法写入 herdr 的 settings.json,请检查安装目录权限",
      level: ok ? "info" : "error"
    });
  }, { owner: null });
}

/**
 * 用途:打开设置弹窗(spec 函数契约 openSettings;T20 布局的 overlay 入口也用它)。
 * 怎么用:项目区标题行齿轮(tree.js)与布局入口调用;弹窗内容由本文件的默认导出视图渲染。
 * 出错时:不抛;check 里不弹(herdr-app check 会真跑 init/渲染链路)。
 */
export function openSettings() {
  if (checking()) return;
  openOverlay({ mod: "soloport-settings", kind: "dialog", width: 520, height: 620 });
}

/**
 * 用途:白名单主题按每行 THEMES_PER_ROW 张铺开(9 套 = 3 行)。
 * 怎么用:render 每次调用;卡片点击直接 applyTheme(主题写入不经过视图状态)。
 * @param {{ name: string, light: boolean, swatches: string[] }[]} cards
 * @param {string} selected
 * @returns {any[]} 行元素(renderThemeCard 按契约返回 unknown,children() 认不得 unknown)
 */
function themeRows(cards, selected, cx) {
  /** @type {any[]} */
  const rows = [];
  for (let index = 0; index < cards.length; index += THEMES_PER_ROW) {
    rows.push(h_flex().w_full().min_w(0).gap(8)
      // renderThemeCard 按契约返回 unknown,children() 收不得:在这里一次断言(不改卡片签名)
      .children(/** @type {any[]} */ (cards.slice(index, index + THEMES_PER_ROW).map((card) =>
        renderThemeCard(card, card.name === selected, () => applyTheme(card.name, card.light === true, cx))))));
  }
  return rows;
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
      herdrSettings: null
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
      // 字体字号区要显示 herdr 的当前值(settings() 只读且不暴露 font 字段,直接读文件)。
      const herdr = await readHerdrSettings();
      this.state.herdrSettings = herdr.data;
      acx.notify();
    });
  }

  render(cx) {
    const t = palette();
    const cards = buildThemeCards();
    const selected = currentThemeName();
    return v_flex().id("soloport-settings").size_full().p(18).gap(2)
      .bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().child("设置"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      // 滚动条独立成列(不压内容):settings-scroll 只扫描不画 bar,bar 作为兄弟节点放在同一相对容器。
      .child(div().id("settings-scroll-wrap").relative().flex_1().min_h(0)
        .child(v_flex().id("settings-scroll").size_full().pt(8).pr(8)
          .overflow_y_scroll()
          .child(div().text_size(11.5).font_medium().text_color(t.dim).child("主题"))
          .child(cards.length === 0
            ? v_flex().pt(6).child(div().text_size(11.5).text_color(t.dim)
              .child("没有找到随包主题:themes/ 下缺文件时只剩 herdr 自带的那几套"))
            : v_flex().w_full().min_w(0).pt(6).gap(8).children(themeRows(cards, selected, cx)))
          .child(renderProductSettings(this.state))
          .child(renderFontSettings(this.state.herdrSettings, cx))
          .child(div().h(12).flex_none()))
        .child(Scrollbar.vertical("settings-scroll").absolute().right(0).top(0).bottom(0)))
      .child(h_flex().flex_none().pt(10).justify_end()
        .child(h_flex().id("settings-close").h(32).px(14).items_center().rounded(8)
          .bg(t.solid).text_color(t.solid_foreground).text_size(12.5).font_medium()
          .cursor_pointer().hover((style) => style.opacity(0.88))
          .on_click(() => closeSelf())
          .child("关闭")));
  }
}
