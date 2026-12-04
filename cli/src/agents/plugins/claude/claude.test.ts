// 接缝 agents.claude.scan 的 fixture 回放(T3 契约测试规格第 1 条)
// 期望值来源:__fixtures__/4b0c9d2e-….jsonl 的实际内容(手抄):
//   · 文件名即 claude 的会话 id;标题取 custom-title 的 customTitle(压过 ai-title 与 agent-name)
//   · 最后一条带 timestamp 的记录是 09:00:30.000Z;cwd 为 agent 侧原始记录,不预归一化
// 经注册表链路走(agentById → 插件 scan):注册表不自带清单,先装载真实插件清单 plugins/index。
// homeDir 指到临时目录,不读本机 ~/.claude。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentById } from '../../agent-registry.js'
import '../index.js'

// Why:fixture 与本测试文件同目录,用 import.meta.dirname 定位,不读 process.cwd()(vitest 根一变即断)。
const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__')
// 真实回放件:文件名即 claude 的会话 id
const FIXTURE_NAME = '4b0c9d2e-7a55-4c31-9a4f-2f1f5f4a8d10.jsonl'
const FIXTURE_CWD = 'D:\\我的项目\\my app.v2'
// 手算编码目录名(非字母数字逐字符换 '-'):D:\我的项目\my app.v2 → D-------my-app-v2
const FIXTURE_BUCKET = 'D-------my-app-v2'

const homes: string[] = []

async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'cli-scan-claude-'))
  homes.push(home)
  await mkdir(join(home, '.claude', 'projects', FIXTURE_BUCKET), { recursive: true })
  return home
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
})

describe('claude 插件 scan(fixture 回放,经注册表)', () => {
  it('真实 jsonl 样本 → id/title/cwd/activityAt 与 fixture 内容逐字一致', async () => {
    const home = await makeHome()
    const fixture = await readFile(join(FIXTURE_DIR, FIXTURE_NAME), 'utf8')
    const filePath = join(home, '.claude', 'projects', FIXTURE_BUCKET, FIXTURE_NAME)
    await writeFile(filePath, fixture, 'utf8')

    const scan = agentById('claude')?.scan
    if (!scan) {
      throw new Error('claude 插件未挂 scan:清单 plugins/index 未装载或插件包缺扫描器')
    }
    const candidates = await scan(FIXTURE_CWD, { homeDir: home })

    expect(candidates).toEqual([
      {
        externalSessionId: '4b0c9d2e-7a55-4c31-9a4f-2f1f5f4a8d10',
        externalTitle: '终端渲染字体度量校准',
        filePath,
        cwd: FIXTURE_CWD,
        activityAt: '2026-11-19T09:00:30.000Z'
      }
    ])
  })
})
