// rail 模式(T9):侧栏窄于 RAIL_PX(160px)时只渲染图标与状态点,无文字(brief 第 59 条、D4)。
// 项目 = 首字母方块 + 聚合状态点;会话 = 程序图标 + 状态点。点击语义与展开态一致(契约完成标准 3):
// 点项目行只折叠不切会话;会话行点击留锚(T11 接)。状态未上报在 rail 无文字位,以 tooltip 承载。
// 「显示更多」折叠不进 rail:图标列本身就是压缩形态,截断会藏会话(见 T9 报告偏离 2)。
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme } from "herdr";
import { agentIcon, statusDot } from "./icons.js";
import { AVATAR_PX, isCollapsed, letterAvatar, setCollapsed } from "./rows.js";

const CELL_W = 30; // 图标列单元格宽:侧栏 140px 时减去留白仍放得下
const CELL_H = 28;

/** rail 会话行:程序图标 + 右下角状态点;点击留锚(T11)。 */
export function renderRailSessionRow(cx, row, opts, t) {
  void cx;
  const safe = row && typeof row === "object" ? row : {};
  const state = opts && typeof opts === "object" ? opts : {};
  const stale = state.stale === true;
  const title = String(safe.title ?? "");
  return h_flex().id(`session-${safe.id}`).relative().w(CELL_W).h(CELL_H).rounded(6)
    .items_center().justify_center().cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click(() => {
      // T11 接续接:聚焦活终端或续接重开;本任务只留锚点
    })
    .tooltip(stale ? `${title} · 状态未上报` : title)
    .child(agentIcon(safe, 16, t))
    .when(safe.status !== null && safe.status !== undefined, (el) => el.child(
      statusDot(t, safe.status, 7).absolute().right(2).bottom(2)
    ));
}

/**
 * 用途:rail 分支的项目块(首字母方块 + 聚合状态点,收起时不画会话行)。
 * 怎么用:tree.js 按 opts.rail 分派;签名与 renderProject 一致(cx, p, rows, opts)。
 * 出错时:不抛;缺字段行兜底,与展开态同源。
 */
export function renderRailProject(cx, p, rows, opts) {
  const t = theme();
  const safe = p && typeof p === "object" ? p : { id: "", name: "", color: "", count: 0, status: null };
  const list = Array.isArray(rows) ? rows : [];
  const outer = opts && typeof opts === "object" ? opts : {};
  const staleIds = outer.staleIds instanceof Set ? outer.staleIds : new Set();
  const collapsed = isCollapsed(safe.id);
  const focused = typeof outer.focusedSessionId === "string" &&
    list.some((row) => row && row.id === outer.focusedSessionId);
  const container = v_flex().flex_none().items_center().gap(1)
    .child(h_flex().id(`project-${safe.id}`).relative().w(CELL_W).h(CELL_H).rounded(6)
      .items_center().justify_center().cursor_pointer()
      .when(focused, (el) => el.child(
        div().absolute().left(0).top(0).bottom(0).w(2).bg(t.accent)
      ))
      .hover((s) => s.bg(t.hover))
      .on_click(() => setCollapsed(safe.id, !collapsed))
      .tooltip(`${String(safe.name ?? "")}(${safe.count ?? 0})`)
      .child(letterAvatar(String(safe.name ?? ""), safe.color, t, AVATAR_PX))
      .when(safe.status !== null && safe.status !== undefined, (el) => el.child(
        statusDot(t, safe.status, 7).absolute().right(1).bottom(1)
      )));
  if (!collapsed) {
    for (const row of list) {
      container.child(renderRailSessionRow(cx, row, { stale: staleIds.has(row.id) }, t));
    }
  }
  return container;
}
