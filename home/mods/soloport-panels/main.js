// T13/T14 面板 mod 入口(spec 模块清单:home/mods/soloport-panels/ 一个 mod 两个部件)。
// 按 props().part 分发:files = 文件树 + 预览 + VS Code 打开(T13),
// changes = 变更列表 + drill-down diff + 分支与提交(T14);其余 part 一律返回空块,不占位、不报错。
// 两个部件各自建自己的状态与定时器(构造由本 init 调用,是活的宿主调用)。
// mod 纪律:不持有 cx、cx.timer 只在部件构造里注册、不用 setTimeout、无顶层 await、run() 恒返回 null。
import { View, div } from "gpui-kit";
import { props } from "herdr";
import FilesPart from "./files-tree.js";
import ChangesPart from "./changes-list.js";

export default class Panels extends View {
  init(_props, cx) {
    const part = props()?.part;
    if (part === "files") this.files = new FilesPart(cx);
    if (part === "changes") this.changes = new ChangesPart(cx);
  }

  render(cx) {
    if (this.files) return this.files.render(cx);
    if (this.changes) return this.changes.render(cx);
    return div().size_full();
  }
}
