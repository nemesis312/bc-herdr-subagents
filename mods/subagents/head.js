// Draws the first line of a section, and small buttons.
import { div, svg } from "gpui-kit";
import { Button, h_flex } from "gpui-base";

/** `last` are elements for its right end, such as buttons. */
export const head = (title, note, t, last = []) => h_flex().h(36).flex_none().px(12).gap(12).items_center()
  .child(div().flex_none().font_medium().child(title))
  .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(t.muted).child(note))
  .children(last);

/** `name` is for screen readers, where the label alone doesn't say enough. A Button also works from the keyboard.
 *  Its lines are only as high as its letters unless it says otherwise: 19.4 is what Herdr gives to other text of 12. */
export const textButton = (id, label, t, onClick, name = label) => Button.new(id).flex_none().px(8).py(2).rounded(5).text_size(12).line_height("19.4px").cursor_pointer()
  .bg(t.selected).hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.hover)).accessibility_label(name).on_click(onClick).child(label);

/** The icons of this mod are drawn for `size`. */
export const iconButton = (id, icon, size, label, t, onClick) => div().id(id).size(28).flex_none().flex().items_center().justify_center().rounded(6).cursor_pointer()
  .text_color(t.muted).hover((s) => s.bg(t.hover).text_color(t.foreground))
  .role("button").accessibility_label(label).tooltip(label).on_click(onClick).child(svg(`mods/subagents/${icon}.svg`).size(size));
