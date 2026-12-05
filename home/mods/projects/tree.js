// 树组装(T9):renderTree 把 model.view(T8)的行模型渲染成侧栏「项目」区。
// spec 模块契约 projects.renderTree 的生产面:标题行「项目」+ 项目数 + 项目块列表(rail 分派);
// 空态中文(契约:记录为空给中文空态);折叠/展开的读写都在 rows.js 的 renderProject 内
// (契约 renderProject 注释:「折叠与展开只读 shared,点击时 setShared」),本文件只组装。
import { div } from "gpui-kit";
import { v_flex } from "gpui-base";
import { theme } from "herdr";
import { renderProject, PROJECT_GAP } from "./rows.js";
import { renderRailProject } from "./rail.js";

/**
 * 用途:渲染整棵项目树(spec 模块契约 projects.renderTree)。
 * 怎么用:main.js 每次 render 调用;data 是 model.view 的 {projects, sessions};
 * opts:{ rail, focusedSessionId, staleIds, hover }(main.js 每帧算好的展示性读数)。
 * 出错时:不抛;data 缺形状按空树(中文空态),rail 下空态只有留白(rail 无文字)。
 */
export function renderTree(cx, data, opts) {
  const t = theme();
  const safe = data && typeof data === "object" ? data : {};
  const projects = Array.isArray(safe.projects) ? safe.projects : [];
  const sessions = safe.sessions instanceof Map ? safe.sessions : new Map();
  const outer = opts && typeof opts === "object" ? opts : {};
  const rail = outer.rail === true;
  if (projects.length === 0) {
    if (rail) return v_flex().size_full();
    return v_flex().size_full().px(8).pt(12)
      .child(div().text_size(11.5).text_color(t.dim)
        .child("还没有项目。在项目目录的终端里跑起 agent,会自动登记到这里。"));
  }
  const wrap = v_flex().size_full().min_h(0);
  if (!rail) {
    wrap.child(v_flex().flex_none().h(28).px(8).mb(1).items_center().gap(6)
      .text_size(11.5).font_weight(600).text_color(t.dim)
      .child("项目")
      .child(div().opacity(0.8).child(String(projects.length))));
  }
  wrap.child(v_flex().id("projects-scroll").flex_1().min_h(0)
    .when(!rail, (el) => el.px(8))
    .overflow_y_scrollbar().mode("hover")
    .child(v_flex().gap(PROJECT_GAP).pb(8)
      .children(projects.map((p) => {
        const rows = p && typeof p.id === "string" ? sessions.get(p.id) ?? [] : [];
        return (rail ? renderRailProject : renderProject)(cx, p, rows, outer);
      }))));
  return wrap;
}
