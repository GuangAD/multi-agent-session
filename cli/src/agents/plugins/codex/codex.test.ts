// 接缝 scanCodex 坏样本回放(T3 契约测试规格第 3 条)
// 期望值来源:旧实现 codex.test.ts 的反样本语义(崩溃时被截断的行跳过,其余候选照出),
// 字面取自 __fixtures__/codex-rollout-c-0.162.1.jsonl 的实际内容(session_meta 的 id/cwd、
// 首条 UserMessage 兜底标题、task_complete 行的最后时间戳)。
// 经注册表链路走(scanCandidates 按 id 取插件 scan,T11 续接回填同款调用);homeDir 指到临时目录。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scanCandidates } from '../../scan-candidates.js'
import '../index.js'

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__')
const FIXTURE_C = 'codex-rollout-c-0.162.1.jsonl'
// rollout 文件名 = rollout-<本地时间戳>-<thread id>(Orca codex-rollout-thread-id 规则)
const ROLLOUT_NAME_C = 'rollout-2026-11-06T12-31-26-01a1b0d7-abd0-79c3-980f-fc2e27480098.jsonl'

// 手算自 fixture 实际内容(session_meta 首行 + 尾行 task_complete 的 timestamp)
const C_ID = '01a1b0d7-abd0-79c3-980f-fc2e27480098'
const C_CWD =
  '/Users/example/orca/workspaces/orca/qa-codex-exec-import-qg/codex-exec-import/run/workspace'
const C_TITLE =
  'Importer QA C. Use the actual apply_patch tool once, not a shell patch command, to add codex-...'
const C_ACTIVITY_AT = '2026-11-06T12:31:38.787Z'

const homes: string[] = []

async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'cli-scan-codex-'))
  homes.push(home)
  await mkdir(join(home, '.codex', 'sessions', '2026', '11', '06'), { recursive: true })
  return home
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
})

describe('scanCodex(坏 jsonl 行)', () => {
  it('fixture 混入一行截断 JSON → 跳过该行,其余候选照出且字段不变', async () => {
    const home = await makeHome()
    const fixture = await readFile(join(FIXTURE_DIR, FIXTURE_C), 'utf8')
    // 在 session_meta 之后插入崩溃截断行(有行首、没行尾),再接 fixture 原文其余部分
    const lines = fixture.split('\n')
    const broken = lines
      .toSpliced(1, 0, '{"type":"event_msg","payload":{"type":"user_message","mess')
      .join('\n')
    const filePath = join(home, '.codex', 'sessions', '2026', '11', '06', ROLLOUT_NAME_C)
    await writeFile(filePath, broken, 'utf8')

    const candidates = await scanCandidates({ agentId: 'codex', projectPath: C_CWD, homeDir: home })

    expect(candidates).toEqual([
      {
        externalSessionId: C_ID,
        externalTitle: C_TITLE,
        filePath,
        cwd: C_CWD,
        activityAt: C_ACTIVITY_AT
      }
    ])
  })
})
