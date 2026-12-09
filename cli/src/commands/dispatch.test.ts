import { afterEach, describe, expect, it, vi } from 'vitest'

import { fail, ok } from '../output.js'
import { assertNodeVersion, defineCommand, parseCommandArgs, requireFlag, runCli } from './index.js'

interface CapturedStreams {
  stdout: string
  stderr: string
}

function captureStreams(): CapturedStreams {
  const captured: CapturedStreams = { stdout: '', stderr: '' }
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array): boolean => {
    captured.stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()
    return true
  })
  vi.spyOn(process.stderr, 'write').mockImplementation((chunk: string | Uint8Array): boolean => {
    captured.stderr += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString()
    return true
  })
  return captured
}

interface FailureEnvelope {
  ok: boolean
  error: { code: string; message: string; detail?: string }
}

function parseFailure(stderr: string): FailureEnvelope {
  return JSON.parse(stderr) as FailureEnvelope
}

// 参数外壳探针:只走 parseCommandArgs + requireFlag,不碰记录文件
defineCommand({
  group: 'record',
  action: 'flag-probe',
  about: '参数外壳探针(仅测试用)',
  run: async (args) => {
    const values = parseCommandArgs(args, ['id'])
    return { id: requireFlag(values, 'id') }
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('命令分发与退出码', () => {
  it('已知命令:返回值包成成功封套写 stdout,退出码 0', async () => {
    defineCommand({
      group: 'project',
      action: 'list',
      about: '列出全部项目',
      run: async () => ({ projects: [] })
    })

    const captured = captureStreams()
    // 期望值来源:spec.md「JSON 封套」成功字面 + T1 完成标准 3
    await expect(runCli(['project', 'list'])).resolves.toBe(0)

    expect(captured.stdout).toBe('{"ok":true,"data":{"projects":[]}}\n')
    expect(captured.stderr).toBe('')
  })

  it('处理函数抛错:归一成失败封套写 stderr 一行,stdout 为空,退出码 1;带 code 的错保留 code 与 detail,没给 detail 时字段不出现', async () => {
    defineCommand({
      group: 'session',
      action: 'boom',
      about: '总是抛错',
      run: async () => {
        throw new Error('x')
      }
    })
    defineCommand({
      group: 'session',
      action: 'coded',
      about: '抛带 code 的错',
      run: async () => {
        throw Object.assign(new Error('有未提交改动'), {
          code: 'WORKTREE_DIRTY',
          exitCode: 1,
          detail: '?? a.txt'
        })
      }
    })
    defineCommand({
      group: 'session',
      action: 'bare',
      about: '抛带 code 但不带 detail 的错',
      run: async () => {
        throw Object.assign(new Error('无原文'), { code: 'STORE_LOCKED', exitCode: 1 })
      }
    })

    const captured = captureStreams()
    await expect(runCli(['session', 'boom'])).resolves.toBe(1)

    // 期望值来源:spec.md「JSON 封套」失败字面 + T1 完成标准 2
    expect(captured.stdout).toBe('')
    const lines = captured.stderr.trimEnd().split('\n')
    expect(lines).toHaveLength(1)
    const failure = parseFailure(lines[0] ?? '')
    expect(failure.ok).toBe(false)
    expect(failure.error.code).toBe('STORE_IO')
    expect(failure.error.message).toContain('x')

    const codedCaptured = captureStreams()
    await expect(runCli(['session', 'coded'])).resolves.toBe(1)

    // 期望值来源:spec.md「JSON 封套」带 detail 的失败字面
    expect(codedCaptured.stdout).toBe('')
    expect(parseFailure(codedCaptured.stderr).error).toEqual({
      code: 'WORKTREE_DIRTY',
      message: '有未提交改动',
      detail: '?? a.txt'
    })

    const bareCaptured = captureStreams()
    await expect(runCli(['session', 'bare'])).resolves.toBe(1)

    // 期望值来源:spec.md「JSON 封套」失败字面(detail 缺省时字段不出现)
    expect(bareCaptured.stdout).toBe('')
    expect(parseFailure(bareCaptured.stderr).error).toEqual({
      code: 'STORE_LOCKED',
      message: '无原文'
    })
  })

  it('未知组:退出码 2,USAGE,message 含组名', async () => {
    const captured = captureStreams()
    await expect(runCli(['nope', 'list'])).resolves.toBe(2)

    expect(captured.stdout).toBe('')
    const failure = parseFailure(captured.stderr)
    expect(failure.error.code).toBe('USAGE')
    expect(failure.error.message).toContain('nope')
  })

  it('已知组缺动作:退出码 2,USAGE', async () => {
    const captured = captureStreams()
    await expect(runCli(['project'])).resolves.toBe(2)

    expect(captured.stdout).toBe('')
    const failure = parseFailure(captured.stderr)
    expect(failure.error.code).toBe('USAGE')
    expect(failure.error.message).toContain('project')
  })
})

describe('处理函数返回值即封套', () => {
  it('返回 ok(...) 时原样用,不再包一层', async () => {
    defineCommand({
      group: 'project',
      action: 'enveloped',
      about: '返回 ok 封套',
      run: async () => ok({ projects: [] })
    })

    const captured = captureStreams()
    await expect(runCli(['project', 'enveloped'])).resolves.toBe(0)

    // 期望值来源:spec.md「JSON 封套」成功字面(单层,不出现 data.data)
    expect(captured.stdout).toBe('{"ok":true,"data":{"projects":[]}}\n')
    expect(captured.stderr).toBe('')
  })

  it('普通数据恰好带 ok:true 但没有 data 字段:按普通数据包一层,不吞数据', async () => {
    defineCommand({
      group: 'project',
      action: 'ok-lookalike',
      about: '返回带 ok 字段的普通数据',
      run: async () => ({ ok: true, theme: 'dark' })
    })

    const captured = captureStreams()
    await expect(runCli(['project', 'ok-lookalike'])).resolves.toBe(0)

    // 期望值来源:成功封套必须 ok:true 且带 data 字段,否则是普通数据
    expect(captured.stdout).toBe('{"ok":true,"data":{"ok":true,"theme":"dark"}}\n')
    expect(captured.stderr).toBe('')
  })

  it('普通数据恰好带 ok:false 但没有 error 对象:仍是成功出参,退出码 0', async () => {
    defineCommand({
      group: 'project',
      action: 'fail-lookalike',
      about: '返回带 ok:false 的普通数据',
      run: async () => ({ ok: false, reason: 'x' })
    })

    const captured = captureStreams()
    await expect(runCli(['project', 'fail-lookalike'])).resolves.toBe(0)

    // 期望值来源:失败封套必须 ok:false 且带 error 对象,否则是普通数据
    expect(captured.stdout).toBe('{"ok":true,"data":{"ok":false,"reason":"x"}}\n')
    expect(captured.stderr).toBe('')
  })

  it('返回 fail(...) 时按失败出参:stderr 一行、stdout 空、退出码 1,不能当成功', async () => {
    defineCommand({
      group: 'project',
      action: 'refused',
      about: '返回 fail 封套',
      run: async () => fail('PROJECT_EXISTS', '项目已存在', 'D:/a')
    })

    const captured = captureStreams()
    await expect(runCli(['project', 'refused'])).resolves.toBe(1)

    // 期望值来源:spec.md「JSON 封套」失败字面
    expect(captured.stdout).toBe('')
    expect(captured.stderr).toBe(
      '{"ok":false,"error":{"code":"PROJECT_EXISTS","message":"项目已存在","detail":"D:/a"}}\n'
    )
  })

  it('返回 fail("USAGE",…) 时退出码 2,与抛同类码的错一致', async () => {
    defineCommand({
      group: 'project',
      action: 'usage-refused',
      about: '返回 USAGE 失败封套',
      run: async () => fail('USAGE', '缺少 --path')
    })

    const captured = captureStreams()
    await expect(runCli(['project', 'usage-refused'])).resolves.toBe(2)

    // 期望值来源:T1 完成标准 2(用法错误退 2)+ 契约「失败与退出」的码→退出码对应
    expect(captured.stdout).toBe('')
    expect(captured.stderr).toBe('{"ok":false,"error":{"code":"USAGE","message":"缺少 --path"}}\n')
  })

  it('处理函数没有返回值时 data 为 null', async () => {
    defineCommand({
      group: 'session',
      action: 'silent',
      about: '没有返回值',
      run: async () => {}
    })

    const captured = captureStreams()
    await expect(runCli(['session', 'silent'])).resolves.toBe(0)

    // 期望值来源:Success.data 必现(spec「JSON 封套」),undefined 归一成 null
    expect(captured.stdout).toBe('{"ok":true,"data":null}\n')
    expect(captured.stderr).toBe('')
  })
})

describe('错误载体校验', () => {
  it('code 越出 18 码集合:降级成 STORE_IO + 堆栈,退出码 1', async () => {
    defineCommand({
      group: 'session',
      action: 'bad-code',
      about: '抛越界码',
      run: async () => {
        throw Object.assign(new Error('越界码'), { code: 'NOT_A_CODE', exitCode: 1 })
      }
    })

    const captured = captureStreams()
    await expect(runCli(['session', 'bad-code'])).resolves.toBe(1)

    expect(captured.stdout).toBe('')
    const failure = parseFailure(captured.stderr)
    expect(failure.error.code).toBe('STORE_IO')
    expect(failure.error.message).toBe('越界码')
    expect(failure.error.detail).toContain('越界码')
  })

  it('exitCode 为 0:不当合法载体,降级成 STORE_IO + 退出码 1', async () => {
    defineCommand({
      group: 'session',
      action: 'exit-zero',
      about: '抛 exitCode 0 的错',
      run: async () => {
        throw Object.assign(new Error('退出码 0'), { code: 'STORE_IO', exitCode: 0 })
      }
    })

    const captured = captureStreams()
    await expect(runCli(['session', 'exit-zero'])).resolves.toBe(1)

    expect(captured.stdout).toBe('')
    const failure = parseFailure(captured.stderr)
    expect(failure.error.code).toBe('STORE_IO')
    expect(failure.error.message).toBe('退出码 0')
  })

  it('exitCode 类型不对:降级成 STORE_IO + 堆栈,退出码 1', async () => {
    defineCommand({
      group: 'session',
      action: 'bad-exit-type',
      about: '抛 exitCode 类型不对的错',
      run: async () => {
        throw Object.assign(new Error('退出码类型不对'), { code: 'WORKTREE_DIRTY', exitCode: '1' })
      }
    })

    const captured = captureStreams()
    await expect(runCli(['session', 'bad-exit-type'])).resolves.toBe(1)

    expect(captured.stdout).toBe('')
    const failure = parseFailure(captured.stderr)
    expect(failure.error.code).toBe('STORE_IO')
    expect(failure.error.message).toBe('退出码类型不对')
    expect(failure.error.detail).toContain('退出码类型不对')
  })
})

describe('--help 与注册表', () => {
  it('--help:退出码 0,八组各占一行(组行形状 + 组顺序)', async () => {
    const captured = captureStreams()
    await expect(runCli(['--help'])).resolves.toBe(0)

    // 期望值来源:spec.md「命令面」八组 + T3 契约追加的 serve 组(T3 完成标准 1)
    const groups = [
      'project',
      'session',
      'record',
      'scan',
      'import',
      'resume',
      'worktree',
      'settings',
      'serve'
    ]
    // 组行形状:恰好两个前导空格 + 组名 + 至少一个空格 + 说明(子命令行是四个前导空格,不会被当组行)
    const groupLines = captured.stdout.split('\n').filter((line) => /^ {2}\S/.test(line))
    expect(groupLines).toHaveLength(groups.length)
    for (const [index, group] of groups.entries()) {
      expect(groupLines[index]).toMatch(new RegExp(`^ {2}${group} +\\S`))
    }
    expect(captured.stderr).toBe('')
  })

  it('未知组注册直接抛错,报错信息含组名与合法组清单', () => {
    // 期望值来源:契约「defineCommand 注册一个子命令」+ 评审 Important 4
    expect(() =>
      defineCommand({
        group: 'projct',
        action: 'list',
        about: '组名打错',
        run: async () => ({})
      })
    ).toThrow(/未知命令组:projct\(合法组:.*\bproject\b/)
  })

  it('同一 group+action 注册两次直接抛错', () => {
    // 期望值来源:契约「重复注册同一 group+action 直接抛错」
    const spec = {
      group: 'worktree',
      action: 'create',
      about: '建 worktree',
      run: async () => ({})
    }
    defineCommand(spec)

    expect(() => defineCommand(spec)).toThrow(/重复注册/)
  })
})

describe('Node 版本自检', () => {
  it('主版本低于 22 时以 NODE_TOO_OLD 退出码 2 失败;21.x 抛、22 及以上放行;runCli 接线返回 2', async () => {
    // 期望值来源:T1 完成标准 4
    let caught: { code?: string; exitCode?: number; message?: string } | undefined
    try {
      assertNodeVersion('20.11.0')
    } catch (error) {
      caught = error as { code?: string; exitCode?: number; message?: string }
    }

    expect(caught?.code).toBe('NODE_TOO_OLD')
    expect(caught?.exitCode).toBe(2)
    expect(caught?.message).toContain('22')

    // 边界:21.x 仍算过低,22.0.0 正好放行
    expect(() => assertNodeVersion('21.9.0')).toThrow(/22/)
    expect(() => assertNodeVersion('22.0.0')).not.toThrow()
    expect(() => assertNodeVersion('24.13.0')).not.toThrow()

    // 接线:runCli 最前面调版本闸门,过低时 exit 2 且不进入任何命令。
    // 只在用例内临时替换 process.versions.node,结束原样还原(assertNodeVersion 本身仍收参数测)
    const nodeVersionDescriptor = Object.getOwnPropertyDescriptor(process.versions, 'node')
    const captured = captureStreams()
    try {
      Object.defineProperty(process.versions, 'node', {
        value: '20.11.0',
        configurable: true,
        enumerable: true
      })
      await expect(runCli(['project', 'list'])).resolves.toBe(2)
    } finally {
      if (nodeVersionDescriptor !== undefined) {
        Object.defineProperty(process.versions, 'node', nodeVersionDescriptor)
      }
    }

    expect(captured.stdout).toBe('')
    const failure = parseFailure(captured.stderr)
    expect(failure.error.code).toBe('NODE_TOO_OLD')
    expect(failure.error.message).toContain('22')
    expect(process.versions.node).not.toBe('20.11.0')
  })
})

describe('parseCommandArgs 的 strict 三态', () => {
  it('未知 flag:USAGE,退出码 2,message 指出该 flag', async () => {
    const captured = captureStreams()
    await expect(runCli(['record', 'flag-probe', '--id', 'x', '--nope', 'y'])).resolves.toBe(2)

    // 期望值来源:T2 完成标准 2(坏参数 USAGE 退 2)+ 评审 Minor 10 的 strict 三态
    expect(captured.stdout).toBe('')
    const failure = parseFailure(captured.stderr)
    expect(failure.error.code).toBe('USAGE')
    expect(failure.error.message).toContain('--nope')
  })

  it('多余位置参数:USAGE,退出码 2,message 指出该参数', async () => {
    const captured = captureStreams()
    await expect(runCli(['record', 'flag-probe', '--id', 'x', 'extra'])).resolves.toBe(2)

    expect(captured.stdout).toBe('')
    const failure = parseFailure(captured.stderr)
    expect(failure.error.code).toBe('USAGE')
    expect(failure.error.message).toContain('extra')
  })

  it('缺必填 flag:USAGE,退出码 2,message 指出缺哪个 flag', async () => {
    const captured = captureStreams()
    await expect(runCli(['record', 'flag-probe'])).resolves.toBe(2)

    expect(captured.stdout).toBe('')
    const failure = parseFailure(captured.stderr)
    expect(failure.error.code).toBe('USAGE')
    expect(failure.error.message).toContain('--id')
  })
})

describe('单命令组省略 action(2026-12-04 裁决守卫)', () => {
  // 期望值来源:spec 命令面 `scan --project --agent`(无 action 令牌)+ 2026-12-04 裁决:
  // 组内恰一个命令且 argv[1] 以 '-' 开头 → 该唯一命令直接派发;其余情况两级分发原语义不破
  it('唯一命令组 + flag 令牌 → 派发,argv[1] 起原样作 args;组内出现第二条命令后同串退 USAGE', async () => {
    defineCommand({
      group: 'scan',
      action: 'list',
      about: '守卫探针(仅测试用)',
      run: async (args) => ({ got: args })
    })

    const captured = captureStreams()
    await expect(runCli(['scan', '--project', 'D:/x', '--agent', 'claude'])).resolves.toBe(0)
    expect(captured.stdout).toBe(
      '{"ok":true,"data":{"got":["--project","D:/x","--agent","claude"]}}\n'
    )

    // 反向断言:argv[1] 是裸词(bogus,不以 '-' 开头)→ 不进窄规则,落两级分发查无 'scan bogus'
    // → USAGE 退 2、stdout 空(评审 Minor M1;若窄规则丢掉 startsWith('-') 条件,bogus 会被当 args
    // 直接派发给唯一命令,这里就会拿到退出码 0 而转红)
    const bogus = captureStreams()
    await expect(runCli(['scan', 'bogus'])).resolves.toBe(2)
    expect(bogus.stdout).toBe('')
    expect(parseFailure(bogus.stderr).error.code).toBe('USAGE')

    // 同组再注册一条后,「组内恰有一个」守卫不成立 → 落回两级分发,查不到 'scan --project' → USAGE 退 2
    defineCommand({
      group: 'scan',
      action: 'prune',
      about: '守卫探针第二条(仅测试用)',
      run: async () => ({})
    })
    const second = captureStreams()
    await expect(runCli(['scan', '--project', 'D:/x'])).resolves.toBe(2)
    expect(second.stdout).toBe('')
    expect(parseFailure(second.stderr).error.code).toBe('USAGE')

    // argv[1] 缺失(无 action 也无 flag)仍是「缺少动作」,与 T1 既有守卫同语义
    const third = captureStreams()
    await expect(runCli(['scan'])).resolves.toBe(2)
    expect(parseFailure(third.stderr).error.message).toContain('缺少动作')
  })
})
