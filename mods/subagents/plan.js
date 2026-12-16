// Draws the plan limits: one bar per window, or a message.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { GAP, PAD, labelWidth } from "./bars.js";
import { head, textButton } from "./head.js";

const TOTAL = 70; // Room for "100% used".
const INSET = 250; // The least bar width that fits the line below it.
const BESIDE = 340; // The least panel width with the Copy button beside the command.

/** `view` comes from limits(), plus `copied`. `onCopy(id, command, cx)` gets a click on Copy. */
export function plan({ message, command, copied, rows = [], note = "", hint }, width, t, font, last, onCopy) {
  const say = (text) => div().pt(4).text_color(t.muted).child(text);
  return v_flex().flex_none().pb(rows.length ? 6 : 12).child(head("Plan limits", note, t, last))
    .child(v_flex().px(PAD)
      .children(rows.map((row) => bar(row, width, t)))
      .when(Boolean(message), (el) => el.child(say(message)))
      .when(Boolean(hint), (el) => el.child(say(hint).when(rows.length > 0, (el) => el.pt(0).pb(6).text_size(12).line_height("16px"))))
      .when(Boolean(command), (el) => el.child(copyBox("copy-install", command, copied, width, t, font, onCopy))));
}

function bar({ name, used, warn, left, right }, width, t) {
  const label = labelWidth(width), track = width - 2 * (PAD + GAP) - label - TOTAL, color = warn ? t.blocked : t.muted;
  return v_flex()
    .child(h_flex().h(26).gap(GAP).items_center()
      .child(div().flex_none().w(label).truncate().child(name))
      .child(div().id(`limit-${name}`).flex_1().min_w(0).h(18).rounded(4).overflow_hidden().bg(t.chrome)
        .role("meter").accessibility_label(`${name}: ${used === null ? left : `${used}% used`}`)
        .when(used !== null, (el) => el.child(div().h_full().w(`${used}%`).bg(color))))
      .child(div().flex_none().w(TOTAL).text_right().font_semibold().when(warn, (el) => el.text_color(color)).child(used === null ? "" : `${used}% used`)))
    .child(h_flex().flex_wrap().justify_between().gap_x(14).mb(6).text_size(12).line_height("16px").text_color(t.muted)
      .when(track >= INSET, (el) => el.pl(label + GAP).pr(TOTAL + GAP))
      .child(h_flex().max_w_full().gap(5).items_center()
        .when(warn, (el) => el.text_color(color).child(svg("mods/subagents/warning.svg").flex_none().size(12).text_color(color)))
        .child(div().min_w(0).child(left)))
      .when(Boolean(right), (el) => el.child(div().child(right))));
}

/** Something to paste elsewhere, such as a command. It wraps between words only, so that no option is split. */
export function copyBox(id, command, copied, width, t, font, onCopy) {
  const beside = width >= BESIDE;
  return (beside ? h_flex().items_start() : v_flex().items_end()).gap(8).mt(8).p(8).rounded(6).bg(t.chrome)
    .child(h_flex().when(beside, (el) => el.flex_1().min_w(0)).when(!beside, (el) => el.w_full()).flex_wrap().gap_x(7).px(2).py(3)
      .font_family(font).text_size(12).line_height("18px").children(command.split(" ").map((word) => div().max_w_full().child(word))))
    .child(textButton(id, copied ? "Copied" : "Copy", t, (_event, cx) => onCopy(id, command, cx)));
}
