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
  writeJson(dir, 'shared.json', { layout: 'soloport', 'workspace.panels': ['files', 'changes'], 'frame.welcomed': 'finished' })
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

// 布局夹具:骨架照 home/layouts/soloport.json(panel → panel-body(stack) → files/changes);
// sheet-* 是出厂 mod(走 SHIPPED_MODS 白名单),
// 根节点 toast 指向随包 mods/soloport-toast(走磁盘存在检查,由 makeLayoutHome 建同名的空 mod 目录)。
function layoutFixture(): Record<string, unknown> {
  return {
    id: 'root',
    type: 'row',
    toast: 'soloport-toast',
    children: [
      {
        id: 'sidebar',
        type: 'column',
        children: [{ id: 'sheet-left-margin', type: 'row', hidden: true, children: [] }]
      },
      {
        id: 'sheet',
        type: 'row',
        children: [
          { id: 'tabs', type: 'block', content: { mod: 'sheet-tabs' } },
          {
            id: 'panel',
            type: 'column',
            children: [
              {
                id: 'panel-body',
                type: 'stack',
                active: 'files',
                children: [
                  { id: 'files', type: 'block', content: { mod: 'files' } },
                  { id: 'changes', type: 'block', content: { mod: 'changes' } }
                ]
              }
            ]
          }
        ]
      },
      { id: 'content', type: 'block', content: { mod: 'sheet-side' } },
      { id: 'pane', type: 'block', content: { mod: 'sheet-pane' } }
    ]
  }
}

function findLayoutNode(node: Record<string, unknown>, id: string): Record<string, unknown> | undefined {
  if (node['id'] === id) return node
  const children = node['children']
  if (!Array.isArray(children)) return undefined
  for (const child of children) {
    const found = findLayoutNode(child as Record<string, unknown>, id)
    if (found !== undefined) return found
  }
  return undefined
}

function makeLayoutHome(layout: unknown): string {
  const dir = makeHome()
  mkdirSync(join(dir, 'layouts'))
  mkdirSync(join(dir, 'mods', 'soloport-toast'), { recursive: true })
  writeJson(dir, 'layouts/soloport.json', layout)
  return dir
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
  it('shared.json 的 layout 不是 soloport:失败且错误指出 layout(T22 首启守卫)', async () => {
    homeDir = makeHome()
    const sharedPath = join(homeDir, 'shared.json')
    const shared = JSON.parse(readFileSync(sharedPath, 'utf8')) as Record<string, unknown>
    shared['layout'] = 'main'
    writeFileSync(sharedPath, JSON.stringify(shared), 'utf8')
    const { validateHome } = await import('./validate.js')

    // 期望值来源:T20 完成标准 1(产品布局 soloport 生效)+ T22 首启验收;缺这键时 herdr 会停在出厂 main
    const report = await validateHome(homeDir)
    expect(report.ok).toBe(false)
    expect(report.errors.some((e) => e.file === 'shared.json' && e.field === 'layout')).toBe(true)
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

  it('布局引用出厂 mod(sheet-side)且必需 id 齐全:通过', async () => {
    homeDir = makeLayoutHome(layoutFixture())
    const { validateHome } = await import('./validate.js')

    // 期望值来源:T20 契约完成标准 2(被依赖的 id 一个不少)与完成标准 3(布局引用的 mod 都存在);
    // 出厂 mod 在 herdr-app 安装包里而不是 home/mods/ 下,同样算存在(SHIPPED_MODS 白名单)。
    await expect(validateHome(homeDir)).resolves.toEqual({ ok: true, errors: [] })
  })

  it('根节点 toast 未指向 soloport-toast:失败且错误落在 toast', async () => {
    const layout = layoutFixture()
    layout['toast'] = 'soloport-missing-toast'
    homeDir = makeLayoutHome(layout)
    const { validateHome } = await import('./validate.js')

    // 期望值来源:T20 契约完成标准 1(根节点 toast 指向 soloport-toast)+ brief 第 4 节第 8 条;
    // 夹具其余引用与 id 都合法,所以只该有 toast 这一条错。
    const report = await validateHome(homeDir)
    expect(report.ok).toBe(false)
    expect(report.errors).toHaveLength(1)
    expect(report.errors[0]?.file).toBe('layouts/soloport.json')
    expect(report.errors[0]?.field).toBe('toast')
    expect(report.errors[0]?.message).toContain('soloport-toast')
    expect(report.errors[0]?.message).toContain('soloport-missing-toast')
  })

  it('布局缺根节点 toast:失败且错误落在 toast', async () => {
    const layout = layoutFixture()
    delete layout['toast']
    homeDir = makeLayoutHome(layout)
    const { validateHome } = await import('./validate.js')

    // 期望值来源:T20 契约完成标准 1(根节点 toast 必须存在并指向 soloport-toast);
    // 夹具其余引用与 id 都合法,所以只该有 toast 这一条错。
    const report = await validateHome(homeDir)
    expect(report.ok).toBe(false)
    expect(report.errors).toHaveLength(1)
    expect(report.errors[0]?.file).toBe('layouts/soloport.json')
    expect(report.errors[0]?.field).toBe('toast')
    expect(report.errors[0]?.message).toContain('(缺失)')
  })

  it('缺必需的 id(把 sheet 改名):失败且错误落在 id', async () => {
    const layout = layoutFixture()
    const sheet = findLayoutNode(layout, 'sheet')
    // 只改名不删节点:子树里的 tabs/panel/files/changes 仍在,只缺 sheet 一个 id
    expect(sheet).toBeDefined()
    if (sheet !== undefined) sheet['id'] = 'soloport-sheet'
    homeDir = makeLayoutHome(layout)
    const { validateHome } = await import('./validate.js')

    // 期望值来源:T20 契约完成标准 2 + brief 第 4 节第 8 条(出厂 mod 按 id 找这些节点)
    const report = await validateHome(homeDir)
    expect(report.ok).toBe(false)
    expect(report.errors).toHaveLength(1)
    expect(report.errors[0]?.file).toBe('layouts/soloport.json')
    expect(report.errors[0]?.field).toBe('id')
    expect(report.errors[0]?.message).toContain('sheet')
  })
})
