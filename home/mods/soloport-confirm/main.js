// 出厂 confirm mod 的中文克隆(T22 用户裁决:确认按钮文案中文化;克隆不改出厂文件,上游升级不漂移)。
// 与出厂同形:dialog + props { title, detail, command: { name, args } };Enter 确认 / Esc 取消。
// 差异:①按钮文案「取消 / 确认」;②detail 不占 flex_1(按钮跟内容走,弹窗不留大片空白)。
//
// mod 纪律:无 npm、不持有 cx、无顶层 await;颜色只取 theme() token。

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { run, props, closeOverlay, theme } from "herdr";

export default class SoloportConfirm extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  yes() {
    const p = props();
    closeOverlay(p.overlay);
    run(p.command.name, p.command.args ?? {});
  }

  render(cx) {
    const t = theme();
    const p = props() ?? {};
    const button = (id, label, bg, fg, onClick) =>
      h_flex().id(id).h(32).px(14).items_center().rounded(8).border_1().border_color(id === "no" ? t.input : bg).bg(bg).text_color(fg).cursor_pointer().hover((s) => s.opacity(0.88)).on_click(onClick).child(label);
    return v_flex()
      .id("soloport-confirm")
      .track_focus(this.handle)
      .on_key_down((e, cx) => {
        if (e.key === "enter") this.yes();
        else if (e.key === "escape") closeOverlay(props().overlay);
        else return;
        cx.stop_propagation();
      })
      .size_full()
      .min_h(0)
      .p(18)
      .gap(12)
      .rounded(8)
      .bg(t.popover)
      .text_size(13)
      .child(h_flex().items_center().child(div().flex_1().text_size(15).font_semibold().text_color(t.foreground).child(p.title ?? "确认操作?")).child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(div().min_h(0).overflow_y_scrollbar().text_color(t.muted).child(p.detail ?? ""))
      .child(
        h_flex()
          .justify_end()
          .gap(8)
          .text_size(12)
          .child(button("no", "取消", t.raised, t.foreground, () => closeOverlay(props().overlay)))
          .child(button("yes", "确认", t.solid, t.solid_foreground, () => this.yes())),
      );
  }
}
