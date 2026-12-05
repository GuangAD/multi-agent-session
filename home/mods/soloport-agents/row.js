// 行渲染(T15):契约函数节的 renderAgentRow / statusDot,以及 helpers 子行。
// 本期唯一实质改动是把状态点叠到图标右下角(brief 第 5 节第 58 条):图标容器 relative(),
// 点 absolute().right(-2).bottom(-2),直径 DOT_PX(契约常量;= ICON_PX 的 0.45 取整)。
// 状态点形状照契约钉死:working 实心圆 + working 色(**不用动画**)、blocked 方块感叹号 + blocked 色、
// done 实心圆 + done 色、idle 空心圆(1.5 边框)+ idle 色。
// 焦点:行与子行只用 on_click 聚焦(run("pane.focus") / run("terminal.peek")),
// 不建 Input、不取 focus_handle —— 点侧栏不夺终端键盘焦点(brief 第 7 节 I2 第 18 条)。
// 折叠箭头用文本字形 ▸ / ▾:图标资产归 T19/T20,本期不扩大资产面。
// 移植来源:herdr 出厂 mods/sheet-side/agents.js 的 appIcon / mark / row / subRow(MIT),按契约裁剪。
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import { run, theme } from "herdr";
import { appIcon, ICON_PX } from "./icons.js";

export const DOT_PX = 7;   // 状态点直径(契约常量)
const ROW_H = 30;          // agent 行高(出厂 agents 行同款)
const HELPER_H = 26;       // helpers 子行高
const HELPER_ICON_PX = 14; // 子行图标小 1px(出厂 subRow 同款)
const HELPER_INDENT = 28;  // 子行缩进(契约:pl(28))

/**
 * Agents 区视图模型(spec.md「数据结构」节,形状不得改)。
 * @typedef {Object} AgentRowView
 * @property {string} address
 * @property {string} title
 * @property {string} programName
 * @property {string | null} icon
 * @property {boolean} tint
 * @property {"working" | "blocked" | "done" | "idle"} status
 * @property {boolean} focused
 * @property {string | null} machine
 */

/**
 * helpers 子行的渲染输入(main.js 由 terminals() 的活子终端拼出)。
 * @typedef {Object} HelperRowView
 * @property {string} address
 * @property {string} title
 * @property {string | null} icon
 * @property {boolean} tint
 * @property {"working" | "blocked" | "done" | "idle" | null} status
 * @property {string[]} lines   树线(照出厂 subRow 的 lead 数组:├ / └ / │ / 空串)
 * @property {boolean} listed   该终端自己也在 agents() 里(点击改为 pane.focus)
 * @property {boolean} selected 它的终端正被 show / peek 到面板里
 */

/** 主题 token 在 herdr 侧是 Record<string,string>,gpui 侧 bg/border 要 Color(`#${string}`):
 *  在这里一次断言收口,新文件不新增类型面诊断(同 home/mods/projects/rename-dialog.js 的 palette())。 */
function palette() {
  return /** @type {Record<string, any>} */ (theme());
}

/**
 * 用途:状态点(spec 模块契约 agents.statusDot):叠在图标右下角。
 * 怎么用:纯函数,放进 relative() 的图标容器;颜色只取 theme() token,形状按状态四选一。
 * 出错时:不抛;不认识的状态按 idle 画(空心圆),不猜别的颜色。
 * @param {"working" | "blocked" | "done" | "idle"} status
 */
export function statusDot(status) {
  const t = palette();
  const dot = div().absolute().right(-2).bottom(-2).size(DOT_PX).flex_none();
  if (status === "blocked") {
    // 方块 + 感叹号:比圆点更刺眼,给「需要你」用;底色是主题的 blocked,字色取 chrome(与之反差)。
    return dot.rounded(2).bg(t.blocked).items_center().justify_center()
      .text_size(6).text_color(t.chrome).child("!");
  }
  if (status === "working") return dot.rounded_full().bg(t.working);
  if (status === "done") return dot.rounded_full().bg(t.done);
  return dot.rounded_full().border(1.5).border_color(t.idle);
}

/** 图标 + 右下角状态点:状态点的定位锚就是这个 relative 容器。 */
function iconBox(row, size, t) {
  return div().relative().flex_none()
    .child(appIcon(row, size, t))
    .child(statusDot(row.status));
}

/**
 * 用途:渲染一条 agent 行(含叠加状态点)。
 * 怎么用:纯渲染;rail 模式传 { rail: true } 只画图标与点、不画文字(侧栏窄于 160px)。
 * 点行聚焦它的终端 pane(pane.focus),不取键盘焦点、不建输入控件。
 * 出错时:不抛;无图标时用首字母方块兜底;缺 pane 时点击不动作。
 * @param {AgentRowView & { pane?: string }} a
 * @param {{ rail: boolean }} opts
 */
export function renderAgentRow(a, opts) {
  const t = palette();
  const row = a && typeof a === "object" ? a : /** @type {any} */ ({});
  const rail = Boolean(opts && opts.rail);
  const focused = row.focused === true;
  const status = row.status;
  const address = typeof row.address === "string" ? row.address : "";
  const title = typeof row.title === "string" ? row.title : "";
  const machine = typeof row.machine === "string" && row.machine !== "" ? row.machine : null;
  const hint = [title, machine].filter(Boolean).join(" · ");
  const focus = () => {
    if (typeof row.pane === "string" && row.pane !== "") run("pane.focus", { pane: row.pane });
  };

  if (rail) {
    // rail:一个居中的小格,只有图标与点(文字位没有了,标题交给 tooltip)。
    return h_flex().flex_none().justify_center()
      .child(h_flex().id(`agents-row-${address}`).w(36).h(26).rounded(6).flex_none()
        .items_center().justify_center()
        .when(focused, (el) => el.bg(t.selected))
        .hover((s) => s.bg(t.hover)).cursor_pointer()
        .tooltip(hint).on_click(focus)
        .child(iconBox(row, ICON_PX, t)));
  }

  return h_flex().id(`agents-row-${address}`).h(ROW_H).px(8).gap(7).rounded(7).flex_none().items_center()
    .when(focused, (el) => el.bg(t.selected))
    .hover((s) => s.bg(t.hover)).cursor_pointer()
    .tooltip(hint).on_click(focus)
    .child(iconBox(row, ICON_PX, t))
    // idle 且没被选中:标题压暗(出厂同款),working / blocked / done 提亮到 foreground。
    .child(div().flex_1().min_w(0).truncate()
      .text_color(status === "idle" && !focused ? t.muted : t.foreground)
      .child(title))
    .when(machine !== null, (el) => el.child(div().text_size(10).text_color(t.dim).child(machine)));
}

/**
 * 用途:helpers 子行(出厂 subRow 的移植):树线 + 图标 + 状态点 + 标题。
 * 怎么用:main.js 在父 agent 行之后按折叠态调用;树线是文本字形 ├ / └ / │(照 lead 数组)。
 * 状态点同样叠在图标右下角(出厂把 mark 放行尾;T15 的统一视觉是叠图标)。
 * 出错时:不抛;无图标用首字母方块;点击按「它自己是否也是 agent」分派 pane.focus / terminal.peek。
 * @param {string} parent 父 agent 的 address(元素 id 去重)
 * @param {HelperRowView} helper
 */
export function renderHelperRow(parent, helper) {
  const t = palette();
  const row = helper && typeof helper === "object" ? helper : /** @type {any} */ ({});
  const address = typeof row.address === "string" ? row.address : "";
  const title = typeof row.title === "string" ? row.title : "";
  const lines = Array.isArray(row.lines) ? row.lines : [];
  const selected = row.selected === true;
  const listed = row.listed === true;
  const mark = row.status === null || row.status === undefined ? [] : [statusDot(row.status)];

  return h_flex().id(`agents-helper-${parent}-${address}`).h(HELPER_H).pl(HELPER_INDENT).pr(8)
    .rounded(7).flex_none().items_center()
    .when(selected, (el) => el.bg(t.selected))
    .hover((s) => s.bg(t.hover)).cursor_pointer()
    .tooltip(title)
    .on_click(() => {
      if (address === "") return;
      run(listed ? "pane.focus" : "terminal.peek", { terminal: address });
    })
    .children(lines.map((line) => div().w(9).flex_none().text_size(11)
      .text_color(t.input).child(line === "" ? " " : line)))
    .child(div().mr(6).relative().flex_none()
      .child(appIcon(row, HELPER_ICON_PX, t))
      .children(mark))
    .child(div().flex_1().min_w(0).truncate()
      .text_color(selected ? t.foreground : t.muted)
      .child(title));
}
