// 品牌图标与状态点(T9)。五个品牌 SVG 已从 src/main/agents/plugins/<id>/icon.svg 原样拷入
// icons/(源目录只读,文件头 Ported 注释保留);herdr 的 image() 全彩、svg() 单色描文本色,
// 按行的 tint 选择(brief 第 66 条;model.js 恒给 tint:false → 品牌全彩)。
// 兜底(D4 实测约束,不崩):shell 会话(agentId null)用「›_」字形;未知 agent 用中性首字母方块。
import { div, image, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

export const ICON_DIR = "mods/projects/icons";

// 已拷图标的插件 id 清单(静态事实,与 icons/ 目录一致);不读写 agent 存储、不探测文件。
const ICON_IDS = new Set(["claude", "codex", "antigravity", "pi", "kimi"]);

/** shell 行的兜底字形「›_」(shell 会话无 agent 图标)。 */
function shellGlyph(size, t) {
  return h_flex().w(size).flex_none().items_center().justify_center()
    .text_size(Math.round(size * 0.8)).text_color(t.dim)
    .child("›_");
}

/** 未知 agent 的中性首字母方块(已知五家走品牌图,不会到这里)。 */
function letterBadge(agentId, size, t) {
  const letter = [...String(agentId)][0]?.toUpperCase() ?? "?";
  return h_flex().size(size).flex_none().rounded(4).bg(t.hover)
    .items_center().justify_center().text_size(Math.round(size * 0.62))
    .text_color(t.muted)
    .child(letter);
}

/**
 * 用途:会话行的品牌图标(单行渲染的组成部分,T9/rail 共用)。
 * 怎么用:传 SessionRow 形状的行与目标 px;纯函数,不读文件、不抛。
 * 出错时:agentId 缺失按 shell 兜底;未知 id 按中性方块兜底。
 */
export function agentIcon(row, size, t) {
  const agentId = row && typeof row.agentId === "string" && row.agentId !== "" ? row.agentId : null;
  if (agentId === null) return shellGlyph(size, t);
  if (!ICON_IDS.has(agentId)) return letterBadge(agentId, size, t);
  const path = `${ICON_DIR}/${agentId}.svg`;
  return row.tint === true
    ? svg(path).size(size).flex_none().text_color(t.foreground)
    : image(path).size(size).flex_none();
}

/**
 * 用途:状态点(working/blocked/done/idle),叠在图标右下角或作项目聚合点(D4)。
 * 怎么用:颜色取主题同名词(与 herdr 的 Status 一一对应);调用方负责 absolute 定位。
 * 出错时:status 不认识时退回 t.unknown,不抛。
 */
export function statusDot(t, status, size) {
  return div().size(size).rounded_full().flex_none()
    .border(1.5).border_color(t.chrome)
    .bg(t[status] ?? t.unknown);
}
