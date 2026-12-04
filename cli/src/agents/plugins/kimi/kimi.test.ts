// 接缝 agents.kimi.scan 的 fixture 回放(T3 契约完成标准 1:五家 fixture 各一份)
// 期望值来源:旧实现 src/main/agents/plugins/kimi/kimi.test.ts 用例 2、3 的断言字面(只读手抄):
//   · 会话 id = 目录名且保留 session_ 前缀(Orca kimiSessionIdFromStatePath:kimi --session 期望它)
//   · 标题取 state.title,缺了取 state.lastPrompt;cwd 取索引行的 workDir;时间戳两种形态各一
//   · 只在 state.json 侧存在、索引里没有行的会话解析不出 cwd,不产出候选
// 经注册表链路走(agentById → 插件 scan):注册表不自带清单,先装载真实插件清单 plugins/index。
// homeDir 指到临时目录,不读本机 ~/.kimi-code。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentById } from '../../agent-registry.js'
import '../index.js'

// Why:fixture 与本测试文件同目录,用 import.meta.dirname 定位,不读 process.cwd()(vitest 根一变即断)。
const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__')
const INDEX_FIXTURE = 'kimi-session-index.jsonl'
const STATE_ISO_FIXTURE = 'kimi-state-iso.json'
const STATE_EPOCH_FIXTURE = 'kimi-state-epoch-ms.json'

const PROJECT_ALPHA = 'D:\\工作区\\alpha-app'
// 目录名即会话 id,前缀属于 id 本身(Orca kimiSessionIdFromStatePath)
const SESSION_ALPHA = 'session_01a1f9ad-1111-7001-9001-00000000000a'
const SESSION_BETA = 'session_01a1f9ad-2222-7002-9002-00000000000b'
// 只在 state.json 侧存在、索引里没有行 → 解析不出 cwd,不产出候选(构造反例)
const SESSION_NO_INDEX = 'session_01a1f9ad-3333-7003-9003-00000000000c'

const homes: string[] = []

async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'cli-scan-kimi-'))
  homes.push(home)
  await mkdir(join(home, '.kimi-code', 'sessions'), { recursive: true })
  return home
}

// 布局:~/.kimi-code/sessions/<工作区目录>/<session_ 目录>/state.json,索引在 ~/.kimi-code/session_index.jsonl。
// Why 工作区目录名随便取:Orca 明确「Derive the index from the discovered layout rather than trusting paths
// embedded in state.json」——cwd 的唯一靠山是索引行,不是目录名。
async function putSession(
  home: string,
  workspaceDirName: string,
  sessionDirectoryName: string,
  stateJson: string
): Promise<string> {
  const dir = join(home, '.kimi-code', 'sessions', workspaceDirName, sessionDirectoryName)
  await mkdir(dir, { recursive: true })
  const statePath = join(dir, 'state.json')
  await writeFile(statePath, stateJson, 'utf8')
  return statePath
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
})

describe('kimi 插件 scan(fixture 回放,经注册表)', () => {
  it('state.json 与 session_index 双源样本 → id/title/cwd/activityAt 与 fixture 内容逐字一致', async () => {
    const home = await makeHome()
    const stateAlpha = await putSession(
      home,
      'alpha-app',
      SESSION_ALPHA,
      await readFixture(STATE_ISO_FIXTURE)
    )
    const stateBeta = await putSession(
      home,
      'beta-app',
      SESSION_BETA,
      await readFixture(STATE_EPOCH_FIXTURE)
    )
    // 半截反例的正面形态:state.json 完好、索引无行 —— 两源缺一,候选没有 cwd,不许出现
    await putSession(home, 'gamma-app', SESSION_NO_INDEX, await readFixture(STATE_EPOCH_FIXTURE))
    await writeFile(
      join(home, '.kimi-code', 'session_index.jsonl'),
      await readFixture(INDEX_FIXTURE),
      'utf8'
    )

    const scan = agentById('kimi')?.scan
    if (!scan) {
      throw new Error('kimi 插件未挂 scan:清单 plugins/index 未装载或插件包缺扫描器')
    }
    const candidates = await scan(PROJECT_ALPHA, { homeDir: home })

    // 前缀是 id 的一部分(去掉它 kimi --session 找不到会话),不是可丢的装饰
    expect(candidates[0]?.externalSessionId.startsWith('session_')).toBe(true)

    // 期望值手抄旧实现用例 3 的字面(逐条来自 fixture 实际内容,按 activityAt 倒序):
    //   beta:无 title → 取 lastPrompt;时间戳是 epoch 毫秒 1794450600456 = 2026-11-12T02:30:00.456Z
    //   alpha:title 压过 lastPrompt;时间戳是 ISO 串 2026-11-05T09:40:00.789Z(updatedAt 晚于 createdAt)
    expect(candidates).toEqual([
      {
        externalSessionId: SESSION_BETA,
        externalTitle: '把侧栏的排序改成按活动时间倒序',
        filePath: stateBeta,
        cwd: 'D:\\工作区\\beta-app',
        activityAt: '2026-11-12T02:30:00.456Z'
      },
      {
        externalSessionId: SESSION_ALPHA,
        externalTitle: '终端渲染字体度量校准',
        filePath: stateAlpha,
        cwd: 'D:\\工作区\\alpha-app',
        activityAt: '2026-11-05T09:40:00.789Z'
      }
    ])
  })
})

async function readFixture(name: string): Promise<string> {
  return readFile(join(FIXTURE_DIR, name), 'utf8')
}
