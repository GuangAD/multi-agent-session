// 随包 home 校验的模块内单测:临时目录上造完整 home,再逐一破坏契约不变量。
// 期望值来源:T19 契约「测试规格」三条 + 数据结构 REQUIRED_THEMES / THEME_FIELDS。

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const TEST_THEME_NAMES = [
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

const TEST_ANSI = [
  '#000000', '#ff0000', '#00ff00', '#ffff00', '#0000ff', '#ff00ff', '#00ffff', '#ffffff',
  '#111111', '#ee1111', '#11ee11', '#eeee11', '#1111ee', '#ee11ee', '#11eeee', '#eeeeee'
]

function writeJson(dir: string, relative: string, value: unknown): void {
  writeFileSync(join(dir, relative), `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function themeFile(): Record<string, unknown> {
  return {
    background: '#0d1117',
    foreground: '#e6edf3',
    selection: '#264f78',
    cursor: '#e6edf3',
    ansi: [...TEST_ANSI],
    colors: { chrome: '#010409', surface: '#0d1117', accent: '#2f81f7' }
  }
}

function makeHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'soloport-home-'))
  writeJson(dir, 'settings.json', { core: '${HC}', appearance: 'dark', theme: 'github-dark' })
  writeJson(dir, 'shared.json', { 'workspace.panels': ['files', 'changes'], 'frame.welcomed': 'finished' })
  writeJson(dir, 'keys.json', { global: { 'ctrl-n': 'soloport-controller.ctrl-n' } })
  writeJson(dir, 'programs.json', { programs: { pi: { tint: false } } })
  mkdirSync(join(dir, 'themes'))
  for (const name of TEST_THEME_NAMES) {
    writeJson(dir, join('themes', `${name}.json`), themeFile())
  }
  return dir
}

let homeDir: string | undefined

afterEach(() => {
  if (homeDir !== undefined) {
    rmSync(homeDir, { recursive: true, force: true })
    homeDir = undefined
  }
})

function reportErrors(report: { ok: boolean; errors: unknown[] }): string {
  return JSON.stringify(report.errors)
}

describe('validateHome', () => {
  it('完整合法 home 通过,九套主题常量与 T16 白名单逐字一致', async () => {
    homeDir = makeHome()
    const { REQUIRED_THEMES, THEME_FIELDS, validateHome } = await import('./validate.js')

    // 期望值来源:契约测试规格 #1「ok:true,errors:[]」+ 数据结构常量
    expect(REQUIRED_THEMES).toEqual([...TEST_THEME_NAMES])
    expect(THEME_FIELDS).toEqual(['background', 'foreground', 'selection', 'cursor'])
    await expect(validateHome(homeDir)).resolves.toEqual({ ok: true, errors: [] })
  })

  it('删掉 themes/moss.json:失败且错误指出该文件', async () => {
    homeDir = makeHome()
    rmSync(join(homeDir, 'themes', 'moss.json'))
    const { validateHome } = await import('./validate.js')

    // 期望值来源:契约测试规格 #2「ok:false,错误含 moss」
    const report = await validateHome(homeDir)
    expect(report.ok).toBe(false)
    // 精确断言:错误必须指向缺失的那个文件,而不是恰好整段文本里出现 moss
    expect(report.errors.some((e) => e.file === 'themes/moss.json')).toBe(true)
    expect(reportErrors(report)).toContain('moss')
  })

  it('某主题的 ansi 改成 15 项:失败且错误指出 ansi 字段', async () => {
    homeDir = makeHome()
    const { validateHome } = await import('./validate.js')
    const themePath = join(homeDir, 'themes', 'github-dark.json')
    const theme = JSON.parse(readFileSync(themePath, 'utf8')) as { ansi: string[] }
    theme.ansi = theme.ansi.slice(0, 15)
    writeFileSync(themePath, JSON.stringify(theme), 'utf8')

    // 期望值来源:契约测试规格 #3「ok:false,错误含 ansi」+ spec 主题文件形状
    const report = await validateHome(homeDir)
    expect(report.ok).toBe(false)
    // 精确断言:错误必须落在主题文件的 ansi 字段
    expect(report.errors.some((e) => e.file === 'themes/github-dark.json' && e.field === 'ansi')).toBe(true)
    expect(reportErrors(report)).toContain('ansi')
  })
  it('settings.json 缺 theme:失败且错误指出 theme(Critical 修复守卫)', async () => {
    homeDir = makeHome()
    const settingsPath = join(homeDir, 'settings.json')
    const settings = JSON.parse(readFileSync(settingsPath, 'utf8')) as Record<string, unknown>
    delete settings['theme']
    writeFileSync(settingsPath, JSON.stringify(settings), 'utf8')
    const { validateHome } = await import('./validate.js')

    const report = await validateHome(homeDir)
    expect(report.ok).toBe(false)
    expect(report.errors.some((e) => e.file === 'settings.json' && e.field === 'theme')).toBe(true)
  })

  it('layouts 里引用了不存在的 mod:失败且错误落在 content.mod', async () => {
    homeDir = makeHome()
    mkdirSync(join(homeDir, 'layouts'))
    // 数组形态也算一条:布局是 rows/columns 的嵌套数组
    writeJson(homeDir, 'layouts/soloport.json', [{ mod: 'definitely-missing-mod' }])
    const { validateHome } = await import('./validate.js')

    const report = await validateHome(homeDir)
    expect(report.ok).toBe(false)
    expect(report.errors.some((e) => e.file === 'layouts/soloport.json' && e.field === 'content.mod')).toBe(true)
  })
})
