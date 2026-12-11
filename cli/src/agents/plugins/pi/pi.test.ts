// 接缝 agents.pi.scan 的 fixture 回放(T3 契约完成标准 1:五家 fixture 各一份)
// 期望值来源:旧实现 src/main/agents/plugins/pi/pi.test.ts 用例 1 的断言字面(只读手抄):
//   · 首行 type=session 的 id 与 cwd、首条 role=user 消息文本(文件里没有会话名字段,标题只能取它)、
//     最后一条记录的 timestamp;桶名按 pi 的编码手算(':' 与 '\' 逐个换 '-',首尾各包 '--')
//   · 桶内会话子目录(<时间戳>_<uuid>/<agentId>/…)是子代理跑批,不是独立会话,扫描不得递归
// 经注册表链路走(agentById → 插件 scan):注册表不自带清单,先装载真实插件清单 plugins/index。
// homeDir 指到临时目录,不读本机 ~/.pi。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { agentById } from '../../agent-registry.js'
import '../index.js'

// Why:fixture 与本测试文件同目录,用 import.meta.dirname 定位,不读 process.cwd()(vitest 根一变即断)。
const FIXTURE_DIR = join(import.meta.dirname, '__fixtures__')
const FIXTURE_NAME = 'pi-session-2026-11-20T11-30-31-486Z.jsonl'
// fixture 首行 provenance:本机样本脱敏成 D:\工作区\alpha-app;桶名按 pi 的编码手算
const FIXTURE_CWD = 'D:\\工作区\\alpha-app'
const PI_BUCKET = '--D--工作区-alpha-app--'
// pi 的会话文件名形态:<ISO 时间戳(冒号换 '-')>_<uuid>.jsonl
const FIXTURE_SESSION_FILE = '2026-11-20T11-30-31-486Z_01a1f8b8-edbc-7347-85f0-1df6cdbb3fc9.jsonl'

const homes: string[] = []

async function makeHome(): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), 'cli-scan-pi-'))
  homes.push(home)
  await mkdir(join(home, '.pi', 'agent', 'sessions'), { recursive: true })
  return home
}

async function putTranscript(
  home: string,
  bucket: string,
  fileName: string,
  content: string
): Promise<string> {
  const dir = join(home, '.pi', 'agent', 'sessions', bucket)
  await mkdir(dir, { recursive: true })
  const filePath = join(dir, fileName)
  await writeFile(filePath, content, 'utf8')
  return filePath
}

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })))
})

describe('pi 插件 scan(fixture 回放,经注册表)', () => {
  it('真实 transcript 样本 → id/title/cwd/activityAt 与 fixture 内容逐字一致', async () => {
    const home = await makeHome()
    const fixture = await readFile(join(FIXTURE_DIR, FIXTURE_NAME), 'utf8')
    const filePath = await putTranscript(home, PI_BUCKET, FIXTURE_SESSION_FILE, fixture)
    // pi 还把子代理跑批写在桶内的会话子目录(<桶>/<时间戳>_<uuid>/<agentId>/run-0/session.jsonl):
    // 那不是独立会话,扫描不得递归(旧实现用例 1 同布局,候选只能有一条)
    await putTranscript(
      home,
      join(PI_BUCKET, '2026-11-20T11-45-33-562Z_01a1f8c6-b179-71d0-b12e-28c7acdc4c55', 'run-child'),
      'session.jsonl',
      fixture
    )

    const scan = agentById('pi')?.scan
    if (!scan) {
      throw new Error('pi 插件未挂 scan:清单 plugins/index 未装载或插件包缺扫描器')
    }
    const candidates = await scan(FIXTURE_CWD, { homeDir: home })

    // 期望值手抄旧实现用例 1 的字面(逐条来自 fixture 实际内容):
    //   首行 type=session 的 id = 01a1f8b8-edbc-7347-85f0-1df6cdbb3fc9,cwd = D:\工作区\alpha-app
    //   首条 role=user 消息文本 = 当前安装的pnpm版本与项目不符，能否正常运行呢(短于 96 字符,不截断)
    //   它前面那行是 role=system 的 harness 系统提示:取错角色就会拿到它
    //   第二条 role=user 消息文本 = 升级到 pnpm 9 并锁定 CI 版本(T6+:latestTitle 取最后一条用户消息)
    //   最后一条记录的 timestamp = 2026-11-20T11:38:54.796Z(首行 timestamp 是 11:30:31.486Z,不动)
    expect(candidates).toEqual([
      {
        externalSessionId: '01a1f8b8-edbc-7347-85f0-1df6cdbb3fc9',
        externalTitle: '当前安装的pnpm版本与项目不符，能否正常运行呢',
        latestTitle: '升级到 pnpm 9 并锁定 CI 版本',
        filePath,
        cwd: 'D:\\工作区\\alpha-app',
        activityAt: '2026-11-20T11:38:54.796Z'
      }
    ])
  })
})
