// Draws what you typed in the session: the start of each message, or all of it once it's clicked.
import { div } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { head, textButton } from "./head.js";
import { cut, visible } from "./prompts.js";

const LINE = 18; // Of the text, in pixels. Two of them are the height of a preview.

/** `view` comes from history(). `on` has what a click does: onOpen(id, cx), onToggle(cx) and onCopy(id, text, cx). */
export function drawHistory({ message, rows = [], toggle }, t, font, last, on) {
  // The button stays where it is when the list below it grows.
  const buttons = toggle ? [textButton("all-messages", toggle, t, (_event, cx) => on.onToggle(cx), `${toggle} messages`)] : [];
  return v_flex().flex_none().pb(12).child(head("Your messages", "", t, [...buttons, ...last]))
    // The text starts below the heading's, and what is around it is wider.
    .child(v_flex().px(4).gap(2).children(message ? [div().px(8).py(4).text_color(t.muted).child(message)] : rows.map((row) => drawRow(row, t, font, on))));
}

function drawRow({ id, time, pictures, text, note, start, isCode, copied }, t, font, { onOpen, onCopy }) {
  const facts = [time, pictures].filter(Boolean), small = (el) => el.text_size(12).line_height(`${LINE}px`).text_color(t.muted);
  const words = v_flex().flex_1().min_w(0).line_height(`${LINE}px`).when(isCode, (el) => el.font_family(font).text_size(12));
  const beside = small(v_flex().flex_none().items_end()).children(facts);
  const line = (el) => el.w_full().min_w(0).flex().items_start().gap(12).px(8).py(5);
  if (note) return line(h_flex()).child(words.text_color(t.muted).child(note)).child(beside);

  const isOpen = text !== null, name = `message${time && ` from ${time}`}`;
  const button = line(Button.new(`message-${id}`)).rounded(6).cursor_pointer().hover((s) => s.bg(t.hover)).focus((s) => s.bg(t.hover))
    .accessibility_label(`${isOpen ? "Close" : "Open"} ${name}: ${cut(start, 100)}`).on_click((_event, cx) => onOpen(id, cx));
  if (!isOpen) return button.child(words.max_h(2 * LINE).overflow_hidden().child(div().min_w(0).child(start))).child(beside);
  return v_flex().min_w(0).rounded(6).bg(t.chrome).overflow_hidden()
    .child(button.child(words.child(visible(text).replaceAll("\t", "    ")))) // Only what is shown: a tab may have no width.
    // Not inside the button, or a click on Copy would also close it.
    .child(h_flex().gap(8).px(8).pb(8).items_center()
      .child(small(div().flex_1().min_w(0).truncate()).child(facts.join(" · ")))
      .child(textButton(`copy-${id}`, copied ? "Copied" : "Copy", t, (_event, cx) => onCopy(`copy-${id}`, text, cx), copied ? "Copied" : `Copy ${name}`)));
}
