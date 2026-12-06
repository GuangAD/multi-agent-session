// T21 安装器:把 dist/Soloport 交给 NSIS 编成 dist/Soloport-Setup-<版本>.exe。
// 契约:docs/plans/2026-12-03-herdr-migration/tasks/T21.md「函数 / 方法 dist.makeInstaller」;
// spec「技术选型与约束 / 安装器」。构建期依赖只有根 devDependency 的 makensis(不进运行期)。

import { existsSync } from 'node:fs'
import { readFile, rename, rm, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compile } from 'makensis'

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)))
const productDir = join(repoRoot, 'dist', 'Soloport')
const scriptFile = join(repoRoot, 'installer', 'soloport.nsi')

// 分发产物里必须有这些东西,缺一项说明 `pnpm dist` 没跑或没跑完。
const PRODUCT_REQUIRED = [
  'bin/herdr-app.exe',
  'bin/hc.exe',
  'bin/conpty',
  'bin/THIRD-PARTY-NOTICES',
  'home/settings.json',
  'cli/dist/main.js',
  'cli/package.json',
  'Soloport.cmd'
]

function fail(message) {
  console.error(`[make-installer] ${message}`)
  process.exit(1)
}

async function readVersion() {
  const text = await readFile(join(repoRoot, 'package.json'), 'utf8')
  const version = JSON.parse(text).version
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+/.test(version)) {
    fail(`根 package.json 的 version 不是 x.y.z 形态:${String(version)}`)
  }
  return version
}

// NSIS 的 VIProductVersion 只收四段式(如 0.1.0.0),三段版本补一段 0。
function toFourPart(version) {
  const parts = version.split('.').slice(0, 4)
  while (parts.length < 4) parts.push('0')
  return parts.join('.')
}

function checkProduct() {
  if (!existsSync(productDir)) fail('缺少 dist/Soloport/,先跑:corepack pnpm dist')
  const missing = PRODUCT_REQUIRED.filter((entry) => !existsSync(join(productDir, entry)))
  if (missing.length > 0) {
    console.error('[make-installer] 分发产物不完整,先跑:corepack pnpm dist')
    for (const entry of missing) console.error(`  - 缺 dist/Soloport/${entry}`)
    process.exit(1)
  }
}

// 安装段的 `${StrRep}` 要靠 DEV_CORE 在 settings.json 里命中才能把 core 改写成
// $INSTDIR\bin\hc.exe;命中 0 次时 NSIS 不回滚已拷文件,会留下没有卸载入口的半个安装。
// 所以在编译前就把 core 形态钉住,让那条 Abort 分支在正常流程里不可达。
async function checkSettingsCore() {
  const settingsFile = join(productDir, 'home', 'settings.json')
  const expectedCore = join(productDir, 'bin', 'hc.exe')
  let core
  try {
    core = JSON.parse(await readFile(settingsFile, 'utf8')).core
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    fail(`读不了 ${settingsFile}:${detail}`)
  }
  if (core !== expectedCore) {
    console.error(
      '[make-installer] dist/Soloport 的 settings.json 里 core 不是本产物目录的 hc.exe,先重跑:corepack pnpm dist'
    )
    console.error(`  期望:${expectedCore}`)
    console.error(`  实际:${String(core)}`)
    process.exit(1)
  }
}

// 安装器要找真正的 NSIS 编译器:环境变量 MAKENSIS_PATH 优先,否则用包装器默认的
// PATH 上的 makensis;两者都没有就报错退 1 并列出三条途径(不在脚本里偷偷下载 NSIS)。
const COMPILER_HINTS = [
  '① 设 MAKENSIS_PATH 指向 NSIS 的 makensis.exe',
  '② 装 NSIS 3.x 并重开终端让 makensis 进 PATH(winget install NSIS.NSIS)',
  '③ 本机已有 electron-builder 缓存时可直接拿它:%LOCALAPPDATA%\\electron-builder\\Cache\\nsis\\nsis-*\\makensis.exe,用 MAKENSIS_PATH 指过去'
]

function formatBytes(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

async function main() {
  checkProduct()
  await checkSettingsCore()
  if (!existsSync(scriptFile)) fail(`缺少安装器脚本:${scriptFile}`)

  const version = await readVersion()
  const outFile = join(repoRoot, 'dist', `Soloport-Setup-${version}.exe`)
  // 先写到 .tmp 再改名:编译失败不会把上一份能用的 Setup.exe 变成半成品。
  const tmpFile = `${outFile}.tmp`
  // makensis 默认只在 PATH 上找;需要换编译器时用 MAKENSIS_PATH 指到具体 exe。
  const pathToMakensis = process.env.MAKENSIS_PATH
  // settings.json 的 core 要经 NSIS 在安装时改写成 $INSTDIR\bin\hc.exe。
  // JSON 里的值以双反斜杠转义形态存放,所以两个宏都取 JSON 转义后的形状:
  // DEV_CORE 是组装机上的绝对路径(用于在文件里定位),INSTALL_CORE 里的 $INSTDIR 由 NSIS 运行时展开。
  const devCore = JSON.stringify(join(productDir, 'bin', 'hc.exe')).slice(1, -1)
  const installCore = '$INSTDIR\\\\bin\\\\hc.exe'
  console.log(
    `[make-installer] 编译器:${pathToMakensis === undefined ? 'PATH 上的 makensis' : `MAKENSIS_PATH=${pathToMakensis}`}`
  )

  const captured = { status: null, stdout: '', stderr: '' }
  let result
  try {
    result = await compile(scriptFile, {
      pathToMakensis,
      inputCharset: 'UTF8',
      verbose: 4,
      define: {
        VERSION: version,
        VI_VERSION: toFourPart(version),
        APP_ROOT: productDir,
        OUT_FILE: tmpFile,
        DEV_CORE: devCore,
        INSTALL_CORE: installCore
      },
      onClose: (output) => {
        captured.status = output.status
        captured.stdout = output.stdout ?? ''
        captured.stderr = output.stderr ?? ''
      }
    })
  } catch (error) {
    await rm(tmpFile, { force: true })
    console.error('[make-installer] makensis 编译失败,原始输出如下:')
    if (captured.stdout) console.error(captured.stdout)
    if (captured.stderr) console.error(captured.stderr)
    const detail = error instanceof Error ? (error.stack ?? error.message) : String(error)
    console.error(detail)
    if (detail.includes('ENOENT')) {
      console.error(
        '[make-installer] 找不到 makensis:根 devDependency 的 makensis 只是包装器,不捆绑 NSIS。'
      )
      for (const hint of COMPILER_HINTS) console.error(`  ${hint}`)
    }
    process.exit(1)
  }

  if (result.status !== 0) {
    await rm(tmpFile, { force: true })
    console.error(`[make-installer] makensis 退出码 ${result.status},已删掉半成品:`)
    if (captured.stdout) console.error(captured.stdout)
    if (captured.stderr) console.error(captured.stderr)
    process.exit(1)
  }

  if (!existsSync(tmpFile)) {
    fail(`makensis 退出码 0 但没产出 ${tmpFile},原始输出:\n${captured.stdout}`)
  }
  const size = await stat(tmpFile)
  if (size.size === 0) fail(`产物为空文件:${tmpFile}`)
  await rename(tmpFile, outFile)
  if (result.warnings > 0) {
    console.warn(`[make-installer] makensis 有 ${result.warnings} 条警告(不影响编译通过)`)
  }
  console.log(`[make-installer] 产出 dist/Soloport-Setup-${version}.exe(${formatBytes(size.size)})`)
}

await main()
