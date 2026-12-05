// T13 面板 mod 入口(spec 模块清单:home/mods/soloport-panels/ 一个 mod 两个部件)。
// 按 props().part 分发:本任务只实现 files(文件树 + 预览 + VS Code 打开);
// 其余 part(含 T14 的 changes)一律返回空块,不占位、不报错。
// mod 纪律:不持有 cx、cx.timer 只在部件构造里注册、不用 setTimeout、无顶层 await、run() 恒返回 null。
import { View, div } from "gpui-kit";
import { props } from "herdr";
import FilesPart from "./files-tree.js";

export default class Panels extends View {
  init(_props, cx) {
    const part = props()?.part;
    if (part === "files") this.files = new FilesPart(cx);
  }

  render(cx) {
    return this.files ? this.files.render(cx) : div().size_full();
  }
}
