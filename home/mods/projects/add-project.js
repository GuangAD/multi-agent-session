// 添加项目(T10,spec 模块契约 projects.openAgentMenu 的同批交付面):项目区标题行的「+」。
// 流程:pickFolder() 取目录 → 归一化(正斜杠、去尾斜杠)→ CLI project add
// → 已存在(PROJECT_EXISTS)不重复添加,改为聚焦已有项目(展开 + 写选中键)。
//
// mod 纪律:不写记录文件(一切经 ./cli.js 的 callCli)、不自己存 JSON、不持有 cx。

import { notify, pickFolder, setShared } from 'herdr'
import { callCli, cliErrorText } from './cli.js'
import { matchProject } from './observer.js'
import { setCollapsed } from './rows.js'

/** 归一化:反斜杠改正斜杠、去尾斜杠;盘符根(D:/)保留一个斜杠(CLI 侧同规则的前提)。 */
export function normalizePath(path) {
  const unified = String(path ?? '').replace(/\\/g, '/')
  const trimmed = unified.replace(/\/+$/, '')
  if (trimmed === '') return '/'
  return /^[a-z]:$/i.test(trimmed) ? `${trimmed}/` : trimmed
}

/** 聚焦一个已有项目:展开它、把它写成选中项目(选中键由侧栏与 controller 消费)。 */
function focusProject(projectId) {
  if (typeof projectId !== 'string' || projectId === '') return
  setCollapsed(projectId, false)
  setShared('soloport.selectedProject', projectId)
}

/**
 * 用途:添加一个项目目录(spec 函数契约 addProject)。
 * 怎么用:pickFolder() 取目录 → 归一化 → CLI project add;已存在时 CLI 报 PROJECT_EXISTS
 * (带已有项目 id 作 detail),用它聚焦该项目;缺 detail 时按路径在 project list 里找回。
 * 新项目由观测器下一轮快照带进树里。
 * 出错时:用户取消返回(不提示);CLI 失败 toast 一行中文,不抛。
 */
export async function addProject() {
  let picked
  try {
    picked = await pickFolder({ prompt: '添加项目' })
  } catch (error) {
    notify({
      title: '无法打开目录选择器',
      body: (error && error.message) || String(error),
      level: 'error'
    })
    return
  }
  if (picked === null) return // 用户取消:不提示
  const path = normalizePath(picked)
  try {
    const data = await callCli(['project', 'add', '--path', path])
    focusProject(data && data.project ? data.project.id : '')
    return
  } catch (error) {
    if (!error || error.code !== 'PROJECT_EXISTS') {
      notify({ title: '无法添加项目', body: cliErrorText(error), level: 'error' })
      return
    }
    // CLI 把已有项目 id 放在 detail(PROJECT_EXISTS 的既有约定):直接用它,省一次快照
    if (typeof error.detail === 'string' && error.detail !== '') {
      focusProject(error.detail)
      return
    }
  }
  // 已存在:不重复添加,聚焦已有项目(不信任 CLI 回传,按路径从快照里解析 id)
  try {
    const data = await callCli(['project', 'list'])
    const projects = Array.isArray(data?.projects) ? data.projects : []
    const hit = matchProject(path, projects)
    if (hit === null) {
      notify({
        title: '项目已存在',
        body: '这条路径已有项目记录,但没能定位到它;请稍后重试',
        level: 'warning'
      })
      return
    }
    focusProject(hit.id)
  } catch (error) {
    notify({ title: '无法读取项目列表', body: cliErrorText(error), level: 'error' })
  }
}
