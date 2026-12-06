// 主题卡(T16):白名单过滤 + 5 色横条 + 名称;点选即 run("app.theme")。
//
// 契约:spec 模块契约 settings.renderThemeCard 的生产面,ThemeCard 形状逐字按
// 「数据结构」节的 { name, light, swatches: string[] }(5 个色值),不自造字段。
// 持久化只走 run("app.theme", { name })(T16 决策 1):herdr 自己把它写进布局 look 与
// layouts/.state/<layout>.json 的 theme 槽(当前外观那一半),
// 本 mod 不写 CLI 的 settings set —— CLI 的 settings 组只认 defaultAgentId /
// closePromptDismissed 两键(T2),契约里「settings set appTheme」一句按落点裁决掉。
// 选中态从 settings()?.theme 派生(决策 3):不在白名单内(含布局把 theme 写成
// {light,dark} 投影)按 DEFAULT_THEME 兜底;卡片不持有本地选中态,主题一换下一帧重读。
//
// mod 纪律:无 npm、不持有 cx、不用 setTimeout、无顶层 await、run() 恒返回 null;
// 本文件全是纯渲染与纯取值,不做 IO(唯二的外部读是 themes() 与 settings(),都只读)。
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings, theme, themes } from "herdr";

/**
 * 单张主题卡(spec 数据结构 ThemeCard,形状不得改)。
 * @typedef {{ name: string, light: boolean, swatches: string[] }} ThemeCard
 */

/** 契约常量:随包的 9 套主题;只渲染这些,顺序仍按 themes() 给的顺序(实现方式节)。 */
export const THEME_WHITELIST = [
  "graphite",
  "ink",
  "moss",
  "atom-one-dark",
  "github-dark",
  "github-dark-hc",
  "paper",
  "vscode-light",
  "github-light"
];

/** 主题名不在白名单(或 settings() 还没给)时的选中兜底(契约常量)。 */
export const DEFAULT_THEME = "github-dark";

/** 色条五色:背景 / 前景 / 强调 / ANSI 红 / ANSI 蓝(T16 决策 3)。 */
const SWATCH_KEYS = ["background", "foreground", "accent", "ansi1", "ansi4"];

/** 主题 token 在 herdr 侧是 Record<string, string>,gpui 侧要 Color(`#${string}`):
 *  在这里一次断言收口,不新增类型面诊断(同 rename-dialog.js 的 palette() 口径)。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/**
 * 一个色值收成 gpui 认的 `#${string}`:不是以 # 开头的字符串(缺色、写坏、非字符串)
 * 一律用 fallback(主题背景)兜底 —— 契约「出错时:色值缺失时用 theme() 的 background 兜底」。
 * @param {unknown} value
 * @param {string} fallback
 * @returns {`#${string}`}
 */
function hex(value, fallback) {
  const text = typeof value === "string" && value.startsWith("#") ? value : fallback;
  return /** @type {`#${string}`} */ (text);
}

/**
 * 用途:按 themes() 顺序取白名单里的主题,折成主题卡(契约「处理策略」:只列随包的 9 套)。
 * 怎么用:main.js 每次 render 调用;不需要缓存(themes() 是内存里的活数据)。
 * 出错时:不抛;themes() 形状不对按空表,cards 缺色的那一格由 renderThemeCard 兜底。
 * @returns {ThemeCard[]}
 */
export function buildThemeCards() {
  const all = themes();
  const list = Array.isArray(all) ? all : [];
  const fallback = theme().background;
  /** @type {ThemeCard[]} */
  const cards = [];
  for (const entry of list) {
    if (!entry || typeof entry.name !== "string") continue;
    if (!THEME_WHITELIST.includes(entry.name)) continue;
    const colors = entry.colors && typeof entry.colors === "object" ? entry.colors : {};
    cards.push({
      name: entry.name,
      light: entry.light === true,
      // 恒给 5 格(形状 string[] 不随缺色变短):缺色那格先用主题背景占位
      swatches: SWATCH_KEYS.map((key) => (typeof colors[key] === "string" ? colors[key] : fallback))
    });
  }
  return cards;
}

/**
 * 用途:当前生效的主题名(卡片高亮用)。取 settings()?.theme,不在白名单内即 DEFAULT_THEME。
 * 怎么用:render 每次重读,不缓存 —— run("app.theme") 之后下一帧自动对齐。
 * 出错时:不抛;settings() 无 theme 或形状不对一律 DEFAULT_THEME。
 * @returns {string}
 */
export function currentThemeName() {
  const value = settings()?.theme;
  return typeof value === "string" && THEME_WHITELIST.includes(value) ? value : DEFAULT_THEME;
}

/**
 * 用途:渲染一张主题卡(5 色横条 + 名称),选中时描强调色边框并打勾。
 * 怎么用:纯渲染,点击回调由调用方给(本文件不知道 app.theme;写入在 main.js 的 applyTheme)。
 * @param {ThemeCard} card
 * @param {boolean} selected
 * @param {() => void} onPick
 * @returns {unknown}
 * 出错时:不抛;card 缺 swatches 时横条退化成背景色,缺 name 时名称留空。
 */
export function renderThemeCard(card, selected, onPick) {
  const t = palette();
  const safe = card && typeof card === "object" ? card : /** @type {ThemeCard} */ ({ name: "", light: false, swatches: [] });
  const name = typeof safe.name === "string" ? safe.name : "";
  const swatches = Array.isArray(safe.swatches) ? safe.swatches : [];
  const picked = selected === true;
  // app.theme 只写「当前外观」那一半(herdr 的 with_theme 按明暗分槽):浅色卡在深色外观下点了
  // 不会有任何反应,所以灰显并挡住点击,不让它变成静默空操作(评审 I1)。
  const dark = settings()?.dark !== false;
  // 明暗不符才灰显:浅色卡只在浅色窗口可用、深色卡只在深色窗口可用
  const offAppearance = typeof safe.light === "boolean" && safe.light === dark;
  return v_flex().id(`settings-theme-${name}`).flex_1().min_w(0).gap(6).p(8).rounded(9)
    .border(1).border_color(picked ? t.accent : t.border)
    .bg(picked ? t.selected : t.raised)
    .when(offAppearance, (el) => el.opacity(0.45))
    .when(!offAppearance, (el) => el.cursor_pointer().hover((style) => style.bg(t.hover)))
    .tooltip(offAppearance
      ? `${name}(${safe.light === true ? "浅色" : "深色"}主题):切换外观后生效`
      : safe.light === true ? `${name}(浅色主题)` : `${name}(深色主题)`)
    .on_click(() => {
      if (offAppearance) return;
      onPick();
    })
    .child(h_flex().w_full().min_w(0).h(12).gap(1).rounded(4).overflow_hidden()
      .children(swatches.map((color) => div().flex_1().h_full().bg(hex(color, t.background)))))
    .child(h_flex().w_full().min_w(0).gap(4).items_center()
      .child(div().flex_1().min_w(0).truncate().text_size(12)
        .text_color(picked ? t.foreground : t.muted).child(name))
      .when(picked, (el) => el.child(div().text_size(10).text_color(t.accent).child("✓"))));
}
