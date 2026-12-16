// Draws the boxes, the lines between them, and the details of the selected one.
import { PathBuilder, div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { drawOnce, place } from "./place.js";

// Not the theme's yellow or blue: those mean working and done.
const FAMILY = new Map([["opus", "ansi1"], ["sonnet", "ansi5"], ["haiku", "ansi6"], ["fable", "ansi2"]]);
export const modelColor = (family, t) => t[FAMILY.get(family) ?? "muted"];

const statusColor = (status, t) => (status === "working" ? t.working : status === "done" ? t.done : t.idle);

/** `onClick(node, cx)` gets the node of the clicked box. With `scroll`, it shrinks to the room there is and scrolls. */
export function chart({ tree, selected }, width, t, scroll, onClick) {
  const placed = place(tree, width);
  const canvas = div().relative().flex_none().w_full().h(placed.height)
    .children(lines(placed, t))
    .children(placed.boxes.flatMap((at) => {
      const { node } = at;
      const box = (node.folded ? doneBox(node, t) : agentBox(node, t)).id(`box-${node.id}`)
        .absolute().left(at.x).top(at.y).w(at.width).h(at.height).rounded(10).border(2).bg(t.popover).overflow_hidden().cursor_pointer()
        .on_click((_event, cx) => onClick(node, cx));
      if (node.id !== selected.id) return [box];
      return [div().absolute().left(at.x - 3).top(at.y - 3).w(at.width + 6).h(at.height + 6).rounded(13).bg(`${t.accent}59`), box];
    }));
  if (!scroll) return canvas;
  return div().id("subagents-chart").w_full().h(placed.height).min_h(0).overflow_y_scrollbar().child(canvas);
}

function agentBox({ name, initials, family, task, status, text, reply, branch }, t) {
  const color = statusColor(status, t);
  return v_flex().px(9).gap(5).justify_center().border_color(color).text_size(12).line_height("15px")
    .child(h_flex().gap(9).items_center()
      .child(div().flex_none().size(32).rounded(16).flex().items_center().justify_center().bg(modelColor(family, t)).text_color(t.surface).font_bold().child(initials))
      .child(v_flex().flex_1().min_w(0)
        .child(div().truncate().text_size(13).line_height("17px").font_semibold().child(name))
        .when(Boolean(task), (el) => el.child(div().truncate().child(task)))
        .child(h_flex().gap(5).items_center().text_color(status === "working" || status === "done" ? color : t.muted)
          .child(div().flex_none().size(6).rounded(3).bg(color).when(status === "working", (el) => el.loop("opacity", { from: 0.25, to: 1, period: 1400 })))
          .child(div().flex_1().min_w(0).truncate().child(text)))))
    .when(Boolean(reply.start || reply.end || branch), (el) => el.child(v_flex().text_color(t.muted)
      .when(Boolean(reply.start || reply.end), (el) => el.child(cut(reply.start, reply.end)))
      .when(Boolean(branch), (el) => el.child(branchLine(branch, t)))));
}

/** One line of text. When it doesn't fit, only `start` is cut. */
const cut = (start, end) => h_flex().min_w(0)
  .child(div().min_w(0).truncate().child(start))
  .when(Boolean(end), (el) => el.child(div().flex_none().child(end)));

const branchLine = ({ name, worktree }, t) => h_flex().min_w(0).gap(4).items_center()
  .child(svg("mods/subagents/branch.svg").flex_none().w(10).h(12).text_color(t.muted))
  .child(div().flex_1().min_w(0).child(cut(name ?? "worktree", name && worktree ? " · worktree" : "")));

const doneBox = ({ folded }, t) => h_flex().items_center().justify_center().border_color(t.input).text_size(12).text_color(t.muted)
  .hover((s) => s.text_color(t.foreground)).child(`✓ ${folded} done`);

/** One element per look, not per line. Where lines overlap, the working one wins. */
function lines({ mode, boxes, lines, width, height }, t) {
  const nodes = new Map(boxes.map(({ node }) => [node.id, node]));
  const statusOf = ({ to }) => (nodes.get(to).folded ? "done" : nodes.get(to).status);
  const looks = { working: [t.working, true], done: [t.done, false], quiet: [t.idle, false], stopped: [t.idle, true] };
  const order = Object.keys(looks), paths = new Map();
  const ranked = [...lines].sort((a, b) => order.indexOf(statusOf(a)) - order.indexOf(statusOf(b)));
  // In percent, so they match the boxes at any zoom.
  const x = (value) => `${(value / width) * 100}%`, y = (value) => `${(value / height) * 100}%`;
  // Curves only share their start. Square ones share whole parts, and dashes need nothing under them.
  for (const line of mode === "chart" ? ranked : drawOnce(ranked)) {
    const status = statusOf(line), [, dashed] = looks[status];
    if (!paths.has(status)) paths.set(status, dashed ? PathBuilder.stroke(2).dash_array([6, 5]) : PathBuilder.stroke(2));
    const path = paths.get(status), [[x1, y1], ...rest] = line.points;
    path.move_to(x(x1), y(y1));
    if (mode === "chart") {
      const [[x2, y2]] = rest, middle = (y1 + y2) / 2;
      path.cubic_bezier_to(x(x2), y(y2), x(x1), y(middle), x(x2), y(middle));
    } else for (const [x2, y2] of rest) path.line_to(x(x2), y(y2));
  }
  return order.filter((status) => paths.has(status)).reverse()
    .map((status) => window.paint_path(paths.get(status).build(), looks[status][0]).absolute().top(0).left(0).size_full());
}

export function details({ name, task, facts }, t) {
  return v_flex().flex_none().mx(12).mb(12).px(12).py(9).gap(3).rounded(8).bg(t.chrome)
    .child(h_flex().gap(8)
      .child(div().flex_none().max_w("60%").truncate().font_semibold().child(name))
      .child(div().flex_1().min_w(0).truncate().child(task)))
    .child(h_flex().flex_wrap().gap_x(18).gap_y(2).text_size(12).text_color(t.muted).children(facts.map((fact) => div().max_w_full().truncate().child(typeof fact === "string" ? fact : branchLine(fact, t)))));
}
