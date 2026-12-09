// serve 组:常驻服务生命周期(T3 契约 serve.start)。start 阻塞至自退/端口占用退出;
// 进程内的库打开(openDb + migrateIfNeeded)由 main.ts 的启动钩子先做,与一次性命令同一对调用,
// serve 监听开始前库一定已可读(SOLOPORT_SERVE_PORT 可覆盖端口,测试隔离用)。
import { SERVE_HOST, servePort, startServe } from '../serve/server.js'
import { defineCommand } from './index.js'

defineCommand({
  group: 'serve',
  action: 'start',
  about: '常驻服务:监听 127.0.0.1 回环 TCP,JSONL 帧协议,空闲 5 分钟自退',
  run: async () => {
    // 不返回:空闲自退后 startServe 解析,命令收尾;端口被占按 STORE_IO 封套退 1(stdout 零输出)
    await startServe({ host: SERVE_HOST, port: servePort() })
  }
})
