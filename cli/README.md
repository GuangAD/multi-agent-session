# soloport CLI

不依赖 Electron 的独立命令行:项目与会话记录、五家历史会话导入、续接参数、worktree 建删列。
一次调用一个进程,读完写完即退出;运行期零第三方依赖,只用 Node 标准库。

## 运行要求

- Node ≥ 22(`engines` 声明;入口自检 `process.versions.node`,低于阈值以 `NODE_TOO_OLD` 退 2)
- 产物是 `dist/*.js`,由机器上 PATH 里的 `node` 执行,不打包运行时
- worktree 组需要 PATH 里有 `git`(经 `execFile("git", …)` 调用;git 不在时以 `GIT_MISSING` 退 1)

## 构建与测试

```bash
corepack pnpm -C cli build      # tsc 产出 dist/(仅构建期需要 devDependencies)
corepack pnpm -C cli test       # vitest 全量:模块内单测 + 端到端
corepack pnpm -C cli test e2e   # 只跑端到端(src/e2e/flow.test.ts)
corepack pnpm -C cli typecheck  # tsc --noEmit
```

端到端测试对 `dist/main.js` 起真子进程:每个用例独立临时目录,`SOLOPORT_STORE` 与
`SOLOPORT_AGENT_HOME` 指进临时目录,只断言 stdout/stderr/退出码与磁盘结果,不 import 被测模块内部。

## 环境变量

| 变量 | 作用 | 缺省 |
|---|---|---|
| `SOLOPORT_STORE` | 记录文件 `store.json` 的路径 | `%APPDATA%\soloport\store.json`(非 Windows:`~/.config/soloport/store.json`) |
| `SOLOPORT_AGENT_HOME` | agent 存储根,扫描/导入从这里找 `.claude`、`.codex` 等目录 | 当前用户 home |

锁文件与损坏留档与 store 同目录:`<store>.lock`、`<store>.corrupt-<时间戳>`(坏文件改名留档后从空库重建)。

## 出参封套

- 成功:一行 JSON 写 stdout,退出码 0 —— `{"ok":true,"data":{…}}`
- 失败:一行 JSON 写 stderr,运行失败退 1、用法错误退 2 —— `{"ok":false,"error":{"code":"…","message":"…","detail":"…"}}`
- `--help`:纯文本写 stdout(唯一不写 JSON 的出口);stdout 在命令失败时保证为空
- 错误码封闭集合:`USAGE`、`NODE_TOO_OLD`、`STORE_CORRUPT`、`STORE_LOCKED`、`STORE_IO`、`PROJECT_NOT_FOUND`、`PROJECT_EXISTS`、`SESSION_NOT_FOUND`、`AGENT_UNKNOWN`、`AGENT_NO_SCAN`、`IMPORT_FAILED`、`WORKTREE_NAME_INVALID`、`WORKTREE_EXISTS`、`WORKTREE_BRANCH_TAKEN`、`WORKTREE_DIRTY`、`WORKTREE_GIT`、`WORKTREE_PATH_OUTSIDE`、`GIT_MISSING`

## 八组命令

用法 `node cli/dist/main.js <group> <action> [参数...]`。`scan` / `import` / `resume` 是单命令组,
可省略 action(`scan --project <路径> --agent <id>` 直接派发);其余组必须写 action。

| 组 | 命令 | data 出参 |
|---|---|---|
| project | `list`;`add --path <目录>`;`rename --id --name`;`remove --id`;`set-space --id --space`(空串清空) | `{projects}` / `{project}` / `{projectId, sessionIds}` / `{project}` |
| session | `list [--project <id>]`;`get --id`;`create --project <id> [--agent <id>] [--worktree <路径> --branch <分支> --base <起点>]`;`rename --id --title`;`remove --id` | `{sessions}` / `{session}` / `{sessionId}` |
| record | `claim --id --terminal`;`bind-terminal --id --terminal`;`set-external --id --external [--title <标题>]`;`set-state --id live\|exited`;`set-project --id --project`;`set-agent --id --agent`(空串退回 shell);`touch --id` | 均为 `{session}` |
| scan | `scan --project <目录绝对路径> --agent <id>`(只读,不碰 store) | `{candidates}` |
| import | `import --project <项目id> --agent <id>`(全量导入,按 `(agentId, externalSessionId)` 去重) | `{imported, skipped}` |
| resume | `resume --agent <id> [--external <id>] [--command <命令>]`(纯翻译,不启动任何程序) | `{program, args, unsupportedResume}` |
| worktree | `create --project <id> --name <名称> [--base <起点>]`;`remove --project <id> --name <名称> [--force]`;`list --project <id>`;`is-root --project <id>` | `{path, branch}` / `{removed, forced}` / `{worktrees}` / `{isRoot}` |
| settings | `get`;`set --key --value`(键:`defaultAgentId` / `closePromptDismissed`) | `{settings}` |

### `--project` 的两种语义

- `scan --project`:项目**目录绝对路径**(续接回填手上就是路径),只读、不写记录
- `import --project` / `worktree --project`:store 里的**项目 id**,项目路径从记录读

### 并发与损坏

写命令在文件锁内「重读 → 改 → 写回」(`store.json.lock`,内容为持有者 pid + 时间戳);等锁上限
5s,超时以 `STORE_LOCKED` 退 1。记录文件损坏时坏文件改名 `*.corrupt-<时间戳>` 留档,再从空库继续。
