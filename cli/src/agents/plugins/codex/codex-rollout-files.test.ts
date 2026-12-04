// codex rollout 明文/.zst 双形态取舍(T3 契约测试规格第 4 条)
// 期望值来源:旧实现 codex-rollout-files.ts 的取舍规则(plainWins:明文不新于非空 .zst →
// 明文没有 .zst 缺的内容,读 .zst)与旧实现 codex.test.ts 第 13 条的字面
// (__fixtures__/codex-rollout-c-0.162.1.jsonl 实际内容:同 id 两形态只产出 1 条候选,取 .zst 那份)。
// 经注册表链路走(scanCandidates 按 id 取插件 scan,T11 续接回填同款调用);homeDir 指到临时目录。
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { scanCandidates } from '../../scan-candidates.js'
import '../index.js'

const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__')
const FIXTURE_C = 'codex-rollout-c-0.162.1.jsonl'
const ROLLOUT_NAME_C = 'rollout-2026-11-06T12-31-26-01a1b0d7-abd0-79c3-980f-fc2e27480098.jsonl'

const C_ID = '01a1b0d7-abd0-79c3-980f-fc2e27480098'
const C_CWD =
  '/Users/example/orca/workspaces/orca/qa-codex-exec-import-qg/codex-exec-import/run/workspace'
const C_TITLE =
  'Importer QA C. Use the actual apply_patch tool once, not a shell patch command, to add codex-...'
const C_ACTIVITY_AT = '2026-11-06T12:31:38.787Z'

const homes: string[] = []

async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'cli-scan-zst-'))
  homes.push(home)
  await mkdir(join(home, '.codex', 'sessions', '2026', '11', '06'), { recursive: true })
  return home
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
})

describe('scanCodex(同 id 明文与 .zst)', () => {
  it('同一 id 同时有明文与 .zst → 只产出 1 条候选,读 .zst(明文过时不作数)', async () => {
    const home = await makeHome()
    const fixture = await readFixture(FIXTURE_C)
    // 明文只剩 session_meta(归档后重建、还没追加任何行),完整历史在 .zst 里:取舍规则读 .zst
    const stalePlain = `${fixture.split('\n').find((line) => line.includes('"type":"session_meta"')) ?? ''}\n`
    const plainPath = join(home, '.codex', 'sessions', '2026', '11', '06', ROLLOUT_NAME_C)
    await writeFile(plainPath, stalePlain, 'utf8')
    const compressedPath = join(home, '.codex', 'sessions', '2026', '11', '06', `${ROLLOUT_NAME_C}.zst`)
    await writeFile(compressedPath, zstdCompressSync(Buffer.from(fixture, 'utf8')))
    // 归档保留 mtime:明文 12:00 旧于 .zst 的 12:40 → 明文没有 .zst 缺的内容,读 .zst
    await utimes(plainPath, new Date('2026-11-06T12:00:00.000Z'), new Date('2026-11-06T12:00:00.000Z'))
    await utimes(
      compressedPath,
      new Date('2026-11-06T12:40:00.000Z'),
      new Date('2026-11-06T12:40:00.000Z')
    )

    const candidates = await scanCandidates({ agentId: 'codex', projectPath: C_CWD, homeDir: home })

    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toEqual({
      externalSessionId: C_ID,
      externalTitle: C_TITLE,
      filePath: compressedPath,
      cwd: C_CWD,
      activityAt: C_ACTIVITY_AT
    })
  })
})

async function readFixture(name: string): Promise<string> {
  return readFile(join(FIXTURE_DIR, name), 'utf8')
}
