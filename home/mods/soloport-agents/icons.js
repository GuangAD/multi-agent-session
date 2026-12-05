// 程序图标(T15):按程序表的 tint 选 svg()(单色,描文本色)或 image()(全彩),
// 无图标或空路径时用首字母方块兜底(brief 第 5 节第 66 条、T15 完成标准 3)。
// 图标路径原样取自 program.icon —— herdr 把它定义成 herdr home 文件夹(~/.config/herdr-app)里的
// 相对路径(herdr.d.ts: Program.icon 的例子是 "icons/nvim.svg"),基准与 svg()/image() 的资产根同一处,
// 本文件不拼前缀、不读写文件、不探测资产是否存在。
// 兜底不崩:首字母取 programName 的首字符(中文名取首字,英文名取首字母大写),与
// home/mods/projects/icons.js 的中性方块同形。
import { image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

export const ICON_PX = 15; // 行图标尺寸(契约常量;状态点直径是它的 0.45 取整 = 7)

/**
 * 用途:一行的程序图标(AgentRowView 的 icon / tint 两个字段决定画法)。
 * 怎么用:renderAgentRow 与 helpers 子行调用;纯函数,不读文件、不抛。
 * 出错时:icon 缺失或空串时返回首字母方块,永不返回 null(调用方总是拿到一个元素)。
 * @param {{ icon?: string | null, programName?: string, tint?: boolean }} row
 * @param {number} size 目标 px(行 15、子行 14)
 * @param {Record<string, any>} t 主题 token(调用方已收口)
 */
export function appIcon(row, size, t) {
  const icon = row && typeof row.icon === "string" && row.icon !== "" ? row.icon : null;
  if (icon === null) return letterSquare(row, size, t);
  return row.tint === true
    ? svg(icon).size(size).flex_none().text_color(t.foreground)
    : image(icon).size(size).flex_none();
}

/** 首字母方块:无图标的兜底(不新增资产,只画一行字)。 */
function letterSquare(row, size, t) {
  const name = row && typeof row.programName === "string" ? row.programName : "";
  const letter = [...name][0]?.toUpperCase() ?? "?";
  return h_flex().size(size).flex_none().rounded(4).bg(t.hover)
    .items_center().justify_center().text_size(Math.round(size * 0.62))
    .text_color(t.muted)
    .child(letter);
}
