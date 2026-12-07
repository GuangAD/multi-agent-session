// T21 分发组装:把 CLI 的 JS 产物 + herdr 两个二进制 + 随包 home/ 拼成一份可双击运行的目录。
// 契约:docs/plans/2026-12-03-herdr-migration/tasks/T21.md「实现方式 / 函数」;
// spec「技术选型与约束 / 安装器」「模块契约 dist.assemble」「模块契约 dist.makeInstaller」。
// 只用 node 标准库(运行期零第三方依赖),不打包 Node:产物由机器上 PATH 里的 node >= 22 执行。

import { existsSync } from 'node:fs'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const productDir = join(repoRoot, 'dist', 'Soloport')
const binDir = join(productDir, 'bin')
const cliSourceDir = join(repoRoot, 'cli')
const cliBuiltFile = join(cliSourceDir, 'dist', 'main.js')
const homeSourceDir = join(repoRoot, 'home')
const launcherSource = join(repoRoot, 'Soloport.cmd')
const iconSource = join(repoRoot, 'resources', 'icon.ico')

// 只排除开发件:herdr-app check 再生的大声明文件与 jsconfig 不进安装包。
const HOME_EXCLUDED_FILES = new Set(['gpui-kit.d.ts', 'jsconfig.json'])
const HOME_REQUIRED_FILES = ['settings.json', 'shared.json', 'keys.json', 'programs.json']

// 本机 herdr-app 与 herdr-core 各装各的目录(不在同一个安装目录),所以用两个变量指路。
// 任何一个未设或缺目标文件都算缺项;硬链接/软链接一律不要,直接拷实体。
function sourceBinaries() {
  const problems = []
  const appDir = process.env.HERDR_APP_DIR
  const coreDir = process.env.HERDR_CORE_DIR
  if (!appDir) problems.push('HERDR_APP_DIR 未设置(应指向含 herdr-app.exe 的 herdr-app 安装目录)')
  if (!coreDir) problems.push('HERDR_CORE_DIR 未设置(应指向含 hc.exe 的 herdr-core 安装目录)')

  const entries = []
  if (appDir) {
    const appExe = join(appDir, 'herdr-app.exe')
    if (existsSync(appExe)) entries.push({ from: appExe, to: join(binDir, 'herdr-app.exe') })
    else problems.push(`缺少二进制:${appExe}`)
  }
  if (coreDir) {
    const binaries = [
      { source: 'hc.exe', target: 'hc.exe', kind: 'file' },
      // conpty/ 是 hc.exe 的终端运行时依赖(conpty.dll + x64/),必须随 hc.exe 一起走;
      // THIRD-PARTY-NOTICES/ 是 ConPTY 的许可证原文目录(herdr-core 安装包自带),一并交付。
      { source: 'conpty', target: 'conpty', kind: 'dir' },
      { source: 'THIRD-PARTY-NOTICES', target: 'THIRD-PARTY-NOTICES', kind: 'dir' }
    ]
    for (const binary of binaries) {
      const from = join(coreDir, binary.source)
      if (!existsSync(from)) {
        problems.push(`缺少${binary.kind === 'dir' ? '运行时目录' : '文件'}:${from}`)
      } else {
        entries.push({ from, to: join(binDir, binary.target), recursive: binary.kind === 'dir' })
      }
    }
  }
  return { entries, problems }
}

// home/ 的四个 json 是 herdr 的随包配置入口;缺一个就说明 T19 没跑完。
function checkHome() {
  const problems = []
  for (const name of HOME_REQUIRED_FILES) {
    const file = join(homeSourceDir, name)
    if (!existsSync(file)) problems.push(`缺少 home 配置:${file}`)
  }
  if (!existsSync(homeSourceDir)) problems.push(`缺少 home 目录:${homeSourceDir}`)
  if (!existsSync(launcherSource)) problems.push(`缺少启动器:${launcherSource}`)
  // 图标随包(T22):快捷方式与「应用和功能」的图标来源;缺了安装器仍能装,但显示 herdr 图标
  if (!existsSync(iconSource)) problems.push(`缺少图标:${iconSource}`)
  return problems
}

function fail(title, problems) {
  console.error(`[dist] ${title}`)
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exitCode = 1
  // 退出交给调用处终止;这里直接结束,免得继续写出半成品。
  process.exit(1)
}

function requireBuiltCli() {
  if (!existsSync(cliBuiltFile)) {
    fail('CLI 尚未构建,先跑:corepack pnpm -C cli build', [])
  }
}

// 用途：把 CLI 的 JS 产物与依赖声明拷进分发目录。
// 怎么用：先 `corepack pnpm -C cli build`;只拷 `cli/dist/**` 与 `cli/package.json`
//        (engines 随包声明),不拷 node_modules。
// 出错时：缺 dist 时报「先构建 CLI」并退出 1。
async function copyCli() {
  requireBuiltCli()
  const cliTargetDir = join(productDir, 'cli')
  await mkdir(cliTargetDir, { recursive: true })
  await cp(join(cliSourceDir, 'dist'), join(cliTargetDir, 'dist'), { recursive: true })
  await cp(join(cliSourceDir, 'package.json'), join(cliTargetDir, 'package.json'))
}

// settings.json 里的 core 必须指向随包 hc.exe 的绝对路径(brief 4.3 / 5.77)。
// 仓库里的 home/settings.json 保持 `${HC}` 占位不动(T19/T20 的校验口径),只改分发副本。
async function writeSettingsCore() {
  const settingsFile = join(productDir, 'home', 'settings.json')
  const text = await readFile(settingsFile, 'utf8')
  const settings = JSON.parse(text)
  settings.core = join(binDir, 'hc.exe')
  const trailing = text.endsWith('\n') ? '\n' : ''
  await writeFile(settingsFile, `${JSON.stringify(settings, null, 2)}${trailing}`, 'utf8')
}

// 启动器以仓库根的 Soloport.cmd 为唯一来源(两处内容一样:都用 %~dp0),分发时拷一份。
async function copyLauncher() {
  await cp(launcherSource, join(productDir, 'Soloport.cmd'))
  await cp(iconSource, join(productDir, 'icon.ico'))
}

async function copyHome() {
  await cp(homeSourceDir, join(productDir, 'home'), {
    recursive: true,
    filter: (source) => !HOME_EXCLUDED_FILES.has(source.split(/[\\/]/).pop())
  })
}

async function copyBinaries(entries) {
  await mkdir(binDir, { recursive: true })
  for (const entry of entries) {
    await cp(entry.from, entry.to, { recursive: entry.recursive === true })
  }
}

// 用途：组装分发包。
// 怎么用：需要 `HERDR_APP_DIR`(含 herdr-app.exe)与 `HERDR_CORE_DIR`(含 hc.exe)指向她的安装目录;
//        幂等:先清 `dist/Soloport/`(只清自己产出的目录),再整体重写。
// 出错时：缺少二进制或 home 文件时列出缺项并退出 1。
async function assemble() {
  const { entries, problems } = sourceBinaries()
  const allProblems = [...problems, ...checkHome()]
  if (allProblems.length > 0) fail('组装输入不完整,先补齐下面几项:', allProblems)

  await rm(productDir, { recursive: true, force: true })
  await mkdir(productDir, { recursive: true })
  await copyBinaries(entries)
  await copyHome()
  await writeSettingsCore()
  await copyLauncher()
}

async function countFiles(dir) {
  let total = 0
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    total += entry.isDirectory() ? await countFiles(join(dir, entry.name)) : 1
  }
  return total
}

async function reportProduct() {
  const groups = []
  let files = 0
  for (const entry of await readdir(productDir, { withFileTypes: true })) {
    const path = join(productDir, entry.name)
    if (entry.isDirectory()) {
      const count = await countFiles(path)
      files += count
      groups.push({ name: `${entry.name}/`, count })
    } else {
      files += 1
      groups.push({ name: entry.name, count: 1 })
    }
  }
  console.log(`[dist] dist/Soloport/ 组装完成:${files} 个文件`)
  for (const group of groups.sort((a, b) => a.name.localeCompare(b.name))) {
    console.log(`  ${group.name.padEnd(14)} ${group.count} 个文件`)
  }
}

async function main() {
  try {
    // 先查 CLI 产物再清目录:构建缺失不该把上一份能用的 dist 清掉。
    requireBuiltCli()
    await assemble()
    await copyCli()
    await reportProduct()
  } catch (error) {
    await rm(productDir, { recursive: true, force: true })
    console.error('[dist] 组装失败,已清掉半成品 dist/Soloport/:')
    console.error(error instanceof Error ? (error.stack ?? error.message) : String(error))
    process.exitCode = 1
  }
}

await main()
