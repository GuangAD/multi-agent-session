// 随包 home 的只读校验:逐文件解析 + 字段表检查,所有问题汇总进 errors,不抛。
// 契约:T19「数据结构 / 函数 / 方法」+ T20 的 validateLayoutMods 落点;消费方是 settings validate-home。
// 布局校验只在 layouts/ 存在时做(T19 阶段还没有 layouts,T20 才写)。

import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'

export interface HomeError {
  file: string
  field: string
  message: string
}

export interface HomeReport {
  ok: boolean
  errors: HomeError[]
}

export const REQUIRED_THEMES = [
  'graphite',
  'ink',
  'moss',
  'atom-one-dark',
  'github-dark',
  'github-dark-hc',
  'paper',
  'vscode-light',
  'github-light'
] as const

export const THEME_FIELDS = ['background', 'foreground', 'selection', 'cursor'] as const

// T21 分发脚本替换这个占位串;仓库自测时它不是磁盘路径,T20 前也没有 layouts/。
export const HC_PLACEHOLDER = '${HC}'

const CTRL_N_COMMAND = 'soloport-controller.ctrl-n'
const HEX = /^#[0-9a-fA-F]{6}$/
const LAYOUT_FILE = 'layouts/soloport.json'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isHex(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value)
}

function addError(errors: HomeError[], file: string, field: string, message: string): void {
  errors.push({ file, field, message })
}

async function readJson(
  dir: string,
  relative: string,
  errors: HomeError[]
): Promise<unknown | undefined> {
  try {
    const text = await readFile(join(dir, relative), 'utf8')
    return JSON.parse(text) as unknown
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    addError(errors, relative, 'JSON', `不可解析:${detail}`)
    return undefined
  }
}

function checkSettings(settings: unknown, dir: string, errors: HomeError[]): void {
  const file = 'settings.json'
  if (!isRecord(settings)) {
    addError(errors, file, 'settings.json', '必须是 JSON 对象')
    return
  }
  const core = settings['core']
  if (typeof core !== 'string' || core.trim() === '') {
    addError(errors, file, 'core', '必须是指向 hc.exe 的非空字符串')
  } else if (core !== HC_PLACEHOLDER && !existsSync(isAbsolute(core) ? core : resolve(dir, core))) {
    addError(errors, file, 'core', `指向的文件不存在:${core}`)
  }
  // 默认主题必须显式写进随包 settings.json:herdr 的 Person.theme 缺省会落到它自己的
  // DEFAULT_DARK(graphite),只有写了这一键才会用随包的 github-dark(完成标准 3)。
  if (settings['theme'] !== 'github-dark') {
    addError(errors, file, 'theme', '固定为 github-dark(随包默认主题)')
  }
  if (settings['appearance'] !== 'dark') {
    addError(errors, file, 'appearance', '固定为 dark')
  }
}

function checkShared(shared: unknown, errors: HomeError[]): void {
  const file = 'shared.json'
  if (!isRecord(shared)) {
    addError(errors, file, 'shared.json', '必须是 JSON 对象')
    return
  }
  const panels = shared['workspace.panels']
  if (!Array.isArray(panels) || panels.length !== 2 || !panels.includes('files') || !panels.includes('changes')) {
    addError(errors, file, 'workspace.panels', '必须恰为 ["files","changes"]')
  }
  if (shared['frame.welcomed'] !== 'finished') {
    addError(errors, file, 'frame.welcomed', '必须为 finished(欢迎页不再遮挡)')
  }
}

function checkKeys(keys: unknown, errors: HomeError[]): void {
  const file = 'keys.json'
  if (!isRecord(keys)) {
    addError(errors, file, 'keys.json', '必须是 JSON 对象')
    return
  }
  const global = keys['global']
  if (!isRecord(global)) {
    addError(errors, file, 'global', '必须是 JSON 对象')
    return
  }
  const binding = global['ctrl-n']
  if (typeof binding !== 'string' || binding === '') {
    addError(errors, file, 'global.ctrl-n', '必须绑定到 soloport-controller 命令')
  } else if (binding !== CTRL_N_COMMAND) {
    addError(errors, file, 'global.ctrl-n', `必须绑定到 ${CTRL_N_COMMAND},实际 ${binding}`)
  }
}

function checkPrograms(programs: unknown, errors: HomeError[]): void {
  const file = 'programs.json'
  if (!isRecord(programs)) {
    addError(errors, file, 'programs.json', '必须是 JSON 对象')
    return
  }
  const table = programs['programs']
  if (!isRecord(table)) {
    addError(errors, file, 'programs', '必须是 JSON 对象')
    return
  }
  const pi = table['pi']
  if (!isRecord(pi)) {
    addError(errors, file, 'programs.pi', '必须是 JSON 对象')
  } else if (pi['tint'] !== false) {
    addError(errors, file, 'programs.pi.tint', '必须为 false(保留品牌全彩图标)')
  }
}

function checkTheme(name: string, theme: unknown, errors: HomeError[]): void {
  const file = `themes/${name}.json`
  if (!isRecord(theme)) {
    addError(errors, file, 'theme', '必须是 JSON 对象')
    return
  }
  for (const field of THEME_FIELDS) {
    if (!isHex(theme[field])) {
      addError(errors, file, field, '必须是 #rrggbb 色值')
    }
  }
  const ansi = theme['ansi']
  if (!Array.isArray(ansi)) {
    addError(errors, file, 'ansi', '必须是 16 项 #rrggbb 数组')
  } else {
    if (ansi.length !== 16) {
      addError(errors, file, 'ansi', `必须恰好 16 项,实际 ${ansi.length} 项`)
    }
    ansi.forEach((value, index) => {
      if (!isHex(value)) {
        addError(errors, file, `ansi[${index}]`, '必须是 #rrggbb 色值')
      }
    })
  }
  const colors = theme['colors']
  if (colors !== undefined) {
    if (!isRecord(colors)) {
      addError(errors, file, 'colors', '必须是 JSON 对象')
    } else {
      for (const [key, value] of Object.entries(colors)) {
        if (!isHex(value)) {
          addError(errors, file, `colors.${key}`, '必须是 #rrggbb 色值')
        }
      }
    }
  }
}

/**
 * 用途:校验布局里引用的 mod 是否都随包存在(herdr 加载不到的 mod 会让窗口空白)。
 * 怎么用:T20 写出 layouts/soloport.json 后由 validateHome 调用;递归遍历所有 mod 引用。
 * 出错时:不抛;每个缺失的 mod 一条错误,file 固定为 layouts/soloport.json。
 */
export function validateLayoutMods(layout: unknown, modsDir: string): HomeError[] {
  const errors: HomeError[] = []
  const visited = new Set<object>()

  function walk(node: unknown): void {
    if (visited.has(node as object)) return
    if (Array.isArray(node)) {
      visited.add(node)
      for (const item of node) walk(item)
      return
    }
    if (!isRecord(node)) return
    visited.add(node)
    for (const [key, value] of Object.entries(node)) {
      if (key === 'mod' && typeof value === 'string') {
        if (!existsSync(join(modsDir, value))) {
          addError(errors, LAYOUT_FILE, 'content.mod', `布局引用了不存在的 mod:${value}`)
        }
      } else {
        walk(value)
      }
    }
  }

  walk(layout)
  return errors
}

/**
 * 用途:校验一个 herdr home 是否满足产品要求。
 * 怎么用:只读;`dir` 可以是安装目录下的 home,也可以是测试临时目录。
 * 出错时:不抛;所有问题都进 errors(每项带文件名与字段名)。
 */
export async function validateHome(dir: string): Promise<HomeReport> {
  const errors: HomeError[] = []

  const settings = await readJson(dir, 'settings.json', errors)
  if (settings !== undefined) checkSettings(settings, dir, errors)

  const shared = await readJson(dir, 'shared.json', errors)
  if (shared !== undefined) checkShared(shared, errors)

  const keys = await readJson(dir, 'keys.json', errors)
  if (keys !== undefined) checkKeys(keys, errors)

  const programs = await readJson(dir, 'programs.json', errors)
  if (programs !== undefined) checkPrograms(programs, errors)

  for (const name of REQUIRED_THEMES) {
    const theme = await readJson(dir, `themes/${name}.json`, errors)
    if (theme !== undefined) checkTheme(name, theme, errors)
  }

  if (existsSync(join(dir, 'layouts'))) {
    const layout = await readJson(dir, LAYOUT_FILE, errors)
    if (layout !== undefined) {
      errors.push(...validateLayoutMods(layout, join(dir, 'mods')))
    }
  }

  return { ok: errors.length === 0, errors }
}
