// 接缝 agents.antigravity.scan 的 fixture 回放(T3 契约完成标准 1:五家 fixture 各一份)
// 期望值来源:旧实现 src/main/agents/plugins/antigravity/antigravity.test.ts 用例 4 的断言字面(只读手抄):
//   · 标题 = 开场 <USER_REQUEST> 里的文本;时间线取最后一条记录(10:01:00.000Z 的后续用户输入)
//   · history 里给后续提示配了 beta-app 的行——取错提示(用最后一条而不是开场那条)就会关联到 beta-app
//   · 候选 id = brain 目录名(Orca antigravityConversationIdFromTranscriptPath),不在 fixture 内容里
// 经注册表链路走(agentById → 插件 scan):注册表不自带清单,先装载真实插件清单 plugins/index。
// homeDir 指到临时目录,不读本机 ~/.gemini。
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentById } from '../../agent-registry.js'
import '../index.js'

// Why:fixture 与本测试文件同目录,用 import.meta.dirname 定位,不读 process.cwd()(vitest 根一变即断)。
const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__')
const TRANSCRIPT_FIXTURE = 'antigravity-transcript-opening-prompt.jsonl'
const HISTORY_FIXTURE = 'antigravity-history.jsonl'

const PROJECT_ALPHA = 'D:\\工作区\\alpha-app'
// 目录名即会话 id;与 history/cache 无关,关联走开场 prompt 的 hash + 时间邻近
const CONVERSATION_ID = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff'

const homes: string[] = []

async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'cli-scan-antigravity-'))
  homes.push(home)
  await mkdir(join(home, '.gemini', 'antigravity-cli', 'brain'), { recursive: true })
  return home
}

// 布局:~/.gemini/antigravity-cli/brain/<会话 id>/.system_generated/logs/{transcript,transcript_full}.jsonl;
// history.jsonl 在该 agent 根下(brain 的上一级)
async function putTranscript(
  home: string,
  conversationId: string,
  fileName: string,
  content: string
): Promise<string> {
  const dir = join(home, '.gemini', 'antigravity-cli', 'brain', conversationId, '.system_generated', 'logs')
  await mkdir(dir, { recursive: true })
  const filePath = join(dir, fileName)
  await writeFile(filePath, content, 'utf8')
  return filePath
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
})

describe('antigravity 插件 scan(fixture 回放,经注册表)', () => {
  it('transcript + history 样本 → id/title/cwd/activityAt 与 fixture 内容逐字一致', async () => {
    const home = await makeHome()
    const transcript = await readFile(join(FIXTURE_DIR, TRANSCRIPT_FIXTURE), 'utf8')
    // 同一会话的另一落盘形态:候选只能出现一条。两份显式设成同一 mtime,把「mtime 相同 → full 作
    // tiebreak」这条分支钉死(旧实现用例 4 同布局,期望值也是 full 那份)
    const fullPath = await putTranscript(home, CONVERSATION_ID, 'transcript_full.jsonl', transcript)
    const plainPath = await putTranscript(home, CONVERSATION_ID, 'transcript.jsonl', transcript)
    const sameMoment = new Date('2026-05-01T09:59:59.000Z')
    await utimes(plainPath, sameMoment, sameMoment)
    await utimes(fullPath, sameMoment, sameMoment)
    await writeFile(
      join(home, '.gemini', 'antigravity-cli', 'history.jsonl'),
      await readFile(join(FIXTURE_DIR, HISTORY_FIXTURE), 'utf8'),
      'utf8'
    )

    const scan = agentById('antigravity')?.scan
    if (!scan) {
      throw new Error('antigravity 插件未挂 scan:清单 plugins/index 未装载或插件包缺扫描器')
    }
    const candidates = await scan(PROJECT_ALPHA, { homeDir: home })

    // 期望值手抄旧实现用例 4 的字面:标题 = 开场 <USER_REQUEST> 里的文本;
    // 时间线取最后一条记录(10:01:00.000Z 的后续用户输入),不是开场那条
    expect(candidates).toEqual([
      {
        externalSessionId: CONVERSATION_ID,
        externalTitle: '校准终端字体度量',
        filePath: fullPath,
        cwd: 'D:\\工作区\\alpha-app',
        activityAt: '2026-05-01T10:01:00.000Z'
      }
    ])
  })
})
