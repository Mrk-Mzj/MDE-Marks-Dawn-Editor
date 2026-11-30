// The list item a line belongs to, read from the GFM syntax tree: its own
// line (with the marker) or a line of its text further down, indented to the
// item's text (docs/SPEC.md: no lazy continuation). Used by the one-pane mode
// to line such lines up with the item's text, and by Shift+Enter.

import { syntaxTree } from "@codemirror/language";
import type { EditorState, Line } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

export interface ListItemLine {
  /** Nesting depth of the item's list (1 for a top-level list). */
  depth: number;
  /** The item's marker (`-`, `1.`). */
  markFrom: number;
  markTo: number;
  /** Whether the item is a task (`- [ ] `). */
  task: boolean;
  /**
   * Where the item's content starts on its own line: after the marker and the
   * spaces (a task box is part of the content). Further lines of the item are
   * indented to this column, as Markdown reads them.
   */
  contentFrom: number;
  /** Whether the line is a further line of the item, not the line with its marker. */
  continuation: boolean;
  /** On a continuation line: where its text starts, after the indent. */
  indentTo: number;
}

const isSpace = (ch: string) => ch === " " || ch === "\t";

function describe(state: EditorState, item: SyntaxNode, line: Line, indentTo: number): ListItemLine | null {
  const mark = item.firstChild;
  if (!mark || mark.name !== "ListMark") return null;
  const { doc } = state;
  const markLine = doc.lineAt(mark.from);
  // One to four spaces after the marker; more (or none, at the end of the
  // line) and the content starts one column after the marker.
  let contentFrom = mark.to;
  while (contentFrom < markLine.to && isSpace(doc.sliceString(contentFrom, contentFrom + 1))) contentFrom++;
  if (contentFrom - mark.to > 4 || contentFrom === markLine.to) contentFrom = Math.min(mark.to + 1, markLine.to);
  const taskMarker = mark.nextSibling?.name === "Task" ? mark.nextSibling.firstChild : null;
  const task = taskMarker?.name === "TaskMarker" && taskMarker.from === contentFrom;
  let depth = 0;
  for (let p: SyntaxNode | null = item.parent; p; p = p.parent) if (p.name === "BulletList" || p.name === "OrderedList") depth++;
  const continuation = mark.from < line.from;
  return { depth, markFrom: mark.from, markTo: mark.to, task, contentFrom, continuation, indentTo: continuation ? indentTo : line.from };
}

/** Columns of the line's text from its start (tabs to the next multiple of 4). */
function columnOf(text: string, length: number): number {
  let column = 0;
  for (let i = 0; i < length; i++) column = text[i] === "\t" ? column + 4 - (column % 4) : column + 1;
  return column;
}

/**
 * The list item that `line` belongs to, or null: the line with the item's
 * marker, a further line of the item's text (indented to it), or an empty line
 * holding only that indent right below such a line (just made by Shift+Enter).
 */
export function listItemLine(state: EditorState, line: Line): ListItemLine | null {
  const { doc } = state;
  const tree = syntaxTree(state);
  let indent = 0;
  while (indent < line.length && isSpace(line.text[indent])) indent++;
  const textStart = line.from + indent;

  if (indent < line.length) {
    // The innermost block at the start of the text: a list marker, or the
    // paragraph (task) the text belongs to.
    for (let node: SyntaxNode | null = tree.resolveInner(textStart, 1); node; node = node.parent) {
      if (node.name === "ListMark" && node.parent?.name === "ListItem") return describe(state, node.parent, line, textStart);
      if (node.name === "Paragraph" || node.name === "Task") {
        if (node.parent?.name !== "ListItem") return null;
        const item = describe(state, node.parent, line, textStart);
        return item && (item.continuation || item.markFrom >= line.from) ? item : null;
      }
      if (node.name === "ListItem" || node.name === "Blockquote" || node.name === "Document") return null;
    }
    return null;
  }

  // An empty line with an indent, under a line of a list item: it belongs to
  // the innermost such item whose text the indent reaches.
  if (indent === 0 || line.number === 1) return null;
  const above = doc.line(line.number - 1);
  if (above.text.trim() === "") return null;
  const column = columnOf(line.text, indent);
  for (let node: SyntaxNode | null = tree.resolveInner(above.to, -1); node; node = node.parent) {
    if (node.name !== "ListItem") continue;
    const item = describe(state, node, line, textStart);
    if (!item) continue;
    const itemLine = doc.lineAt(item.markFrom);
    if (columnOf(itemLine.text, item.contentFrom - itemLine.from) <= column) return item;
  }
  return null;
}

/** The indent that puts a new line of the item's text under its text: spaces, keeping the quote markers before the item. */
export function itemTextIndent(state: EditorState, item: ListItemLine): string {
  const itemLine = state.doc.lineAt(item.markFrom);
  return state.doc.sliceString(itemLine.from, item.contentFrom).replace(/[^>\t]/g, " ");
}
