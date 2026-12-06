// Ctrl+N 命令接收器(T17):零尺寸常驻副本只收命令、只发共享信号。
// keys.json 的 global.ctrl-n 由 herdr 投递到本 mod 的 nextCommand();nextCommand() 只回命令名,
// 不回参数,所以选中项目只能从 shared("soloport.selectedProject") 现读。没有选中项目则不写信号。
//
// mod 纪律:无 npm、不持有 cx(cx 只在 init() 里起一次循环)、不用 setTimeout、无顶层 await;
// run() 恒返回 null(本 mod 不调用它);不写文件、不读 agent 存储。

import { View, div } from "gpui-kit";
import { checking, nextCommand, setShared, shared } from "herdr";

/** 新建会话信号键(spec 共享键表,形状 { projectId, at })。 */
export const NEW_SESSION_KEY = "projects.newSession";

/** 侧栏写的选中项目键(T9/T10),只在 controller 侧读。 */
const SELECTED_PROJECT_KEY = "soloport.selectedProject";

/** 正常命令名是 ctrl-n;new-session 是防御性别名,兼容将来改名。 */
const NEW_SESSION_COMMANDS = new Set(["ctrl-n", "new-session"]);

/**
 * 用途:把 Ctrl+N 转成侧栏能收到的共享信号(spec controller.forwardNewSession)。
 * 怎么用:命令循环收到 ctrl-n(或别名)时调用;无选中项目时不写共享键、不闪错。
 * 出错时:不抛;shared/setShared 的异常由命令循环就地吞掉。
 * @returns {Promise<void>}
 */
export async function forwardNewSession() {
  const projectId = shared(SELECTED_PROJECT_KEY);
  if (typeof projectId !== "string" || projectId === "") return;
  setShared(NEW_SESSION_KEY, { projectId, at: Date.now() });
}

export default class SoloportController extends View {
  init(_props, cx) {
    // herdr-app check 会真跑 init():不挂一个永远不会收到命令的常驻任务。
    if (checking()) return;
    cx.spawn(async () => {
      for (;;) {
        const name = await nextCommand();
        try {
          if (NEW_SESSION_COMMANDS.has(name)) await forwardNewSession();
        } catch (error) {
          console.log(`soloport-controller: 转发新建会话失败:${String(error)}`);
        }
      }
    });
  }

  render() {
    // 布局里由块显式引用(place:none);零尺寸不得占布局空间。
    return div().size(0);
  }
}
