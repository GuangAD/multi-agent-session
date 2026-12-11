// 树组装(T9):renderTree 把 model.view(T8)的行模型渲染成侧栏「项目」区。
// spec 模块契约 projects.renderTree 的生产面:标题行「项目」+ 项目数 + 设置齿轮(T16)+ 项目块列表(rail 分派);
// 空态中文(契约:记录为空给中文空态);折叠/展开的读写都在 rows.js 的 renderProject 内
// (契约 renderProject 注释:「折叠与展开只读 shared,点击时 setShared」),本文件只组装。
import { div } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { openOverlay, theme } from 'herdr'
import { addProject } from './add-project.js'
import { renderProject, PROJECT_GAP } from './rows.js'
import { renderRailProject } from './rail.js'

/**
 * 添加项目入口(T10,契约完成标准 4):点一下 pickFolder() → CLI project add。
 * 标题行用「+」(悬停提示),空态用带文字的「+ 添加项目」(没有项目时标题行不存在,不能没有入口)。
 */
function addProjectButton(t, label) {
  return h_flex()
    .id('projects-add')
    .flex_none()
    .h(24)
    .px(8)
    .gap(3)
    .items_center()
    .justify_center()
    .rounded(6)
    .text_size(12)
    .font_weight(600)
    .text_color(t.dim)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip('添加项目')
    .on_click((_e, cx) => {
      cx.spawn(async () => {
        await addProject()
      })
    })
    .child(label)
}

/**
 * 设置入口(T16 契约完成标准 1:项目区标题行的齿轮打开弹窗)。
 * 不改行高:齿轮是与「+」同高(24px)的 24px 方块,标题行本身仍是 h(28);「+」原样留着。
 * Why openOverlay 而不是 run("mod.open"):弹窗的尺寸与种类由 T16 决策 2 钉在
 * openOverlay({ mod, kind, width, height }) 上;herdr 不支持跨 mod 导入,这份 spec 与
 * home/mods/soloport-settings/main.js 的 openSettings() 是同一份,改一处要两处对齐。
 * Why on_click:只有指针按下才开弹层,不抢终端键盘焦点(任务硬约束)。
 */
function settingsButton(t) {
  return h_flex()
    .id('projects-settings')
    .flex_none()
    .h(24)
    .w(24)
    .items_center()
    .justify_center()
    .rounded(6)
    .text_size(13)
    .text_color(t.dim)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip('设置')
    .on_click(() => {
      openOverlay({ mod: 'soloport-settings', kind: 'dialog', width: 520, height: 420 })
    })
    .child('⚙')
}

/**
 * 用途:渲染整棵项目树(spec 模块契约 projects.renderTree)。
 * 怎么用:main.js 每次 render 调用;data 是 model.view 的 {projects, sessions};
 * opts:{ rail, focusedSessionId, staleIds, hover }(main.js 每帧算好的展示性读数)。
 * 出错时:不抛;data 缺形状按空树(中文空态),rail 下空态只有留白(rail 无文字)。
 */
export function renderTree(cx, data, opts) {
  const t = theme()
  const safe = data && typeof data === 'object' ? data : {}
  const projects = Array.isArray(safe.projects) ? safe.projects : []
  const sessions = safe.sessions instanceof Map ? safe.sessions : new Map()
  const outer = opts && typeof opts === 'object' ? opts : {}
  const rail = outer.rail === true
  if (projects.length === 0) {
    if (rail) return v_flex().size_full()
    // 空态(2026-12-07 用户裁决):去掉说明文字,「+ 添加项目」与齿轮一行两端对齐。
    return v_flex()
      .size_full()
      .px(8)
      .pt(12)
      .child(
        h_flex()
          .justify_between()
          .items_center()
          .child(addProjectButton(t, '+ 添加项目'))
          .child(settingsButton(t))
      )
  }
  const wrap = v_flex().size_full().min_h(0)
  if (!rail) {
    wrap.child(
      h_flex()
        .flex_none()
        .h(28)
        .px(8)
        .mb(1)
        .items_center()
        .gap(6)
        .text_size(11.5)
        .font_weight(600)
        .text_color(t.dim)
        .child('项目')
        .child(div().opacity(0.8).child(String(projects.length)))
        .child(div().flex_1())
        .child(settingsButton(t))
        .child(addProjectButton(t, '+'))
    )
  }
  wrap.child(
    v_flex()
      .id('projects-scroll')
      .flex_1()
      .min_h(0)
      .when(!rail, (el) => el.px(8))
      .overflow_y_scrollbar()
      .mode('hover')
      .child(
        v_flex()
          .gap(PROJECT_GAP)
          .pb(8)
          .children(
            projects.map((p) => {
              const rows = p && typeof p.id === 'string' ? (sessions.get(p.id) ?? []) : []
              return (rail ? renderRailProject : renderProject)(cx, p, rows, outer)
            })
          )
      )
  )
  return wrap
}
