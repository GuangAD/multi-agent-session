// 侧栏宽度探测(T9):rail 阈值与 sidebar 节点查找。
// isRail 每次 render 重读 layout()(main.js 每帧传入当前根),不缓存,窗口缩放后下一帧自动跟随;
// 取不到 id === "sidebar" 的节点时按 DEFAULT_SIDEBAR_PX(出厂 main.json 的初始 268px)计,
// 268 > RAIL_PX,即「按非 rail 处理」(契约 renderTree 失败与退出、执行纪律 2)。
import { layout } from "herdr";

export const RAIL_PX = 160;            // 侧栏窄于此值切图标列(brief 第 59 条)
export const DEFAULT_SIDEBAR_PX = 268; // layout() 缺 sidebar 节点时的兜底宽度(契约处理策略)

const MAX_DEPTH = 32; // 布局树防御深度上限:异常嵌套(自引用/超深)不再递归

/** 深度优先找 id 命中的布局节点;layout() 是 unknown,逐层只认普通对象与数组。 */
export function findSidebarNode(root, id) {
  let found = null;
  const visit = (node, depth) => {
    if (found !== null || depth > MAX_DEPTH) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (!node || typeof node !== "object") return;
    if (node.id === id) {
      found = node;
      return;
    }
    for (const value of Object.values(node)) {
      if (value !== null && typeof value === "object") visit(value, depth + 1);
    }
  };
  visit(root, 0);
  return found;
}

/** 侧栏当前宽度(逻辑 px);缺节点或 size.px 非有限数值时按 DEFAULT_SIDEBAR_PX 计。 */
export function sidebarWidth(root) {
  const node = findSidebarNode(root, "sidebar");
  const px = node && typeof node.size === "object" && node.size !== null ? node.size.px : undefined;
  return typeof px === "number" && Number.isFinite(px) ? px : DEFAULT_SIDEBAR_PX;
}

/**
 * 用途:算侧栏当前是否处于 rail 模式(契约 renderTree 函数节)。
 * 怎么用:main.js 每次 render 以刚读的 layout() 根调用;不缓存。
 * 出错时:取不到 sidebar 节点时按非 rail 处理(root 缺省时才自行读 layout())。
 */
export function isRail(root) {
  const tree = root === undefined ? layout() : root;
  return sidebarWidth(tree) < RAIL_PX;
}
