import test from "node:test";
import assert from "node:assert/strict";
import { history, isolateHistory, undo } from "@codemirror/commands";
import { EditorSelection, EditorState } from "@codemirror/state";
import {
  checkNoteBlockSize,
  externalNoteUrl,
  linkedNoteId,
  noteBlockChange,
} from "../src/lib/note-blocks.ts";

function edit(doc, anchor, head, block) {
  const state = EditorState.create({ doc, selection: { anchor, head } });
  return state.update(noteBlockChange(state, block)).state;
}

test("line blocks preserve indentation, checklist state and the next unselected line", () => {
  const doc = "  ## Title\n  - [X] Done\n\n  * Item\nNever selected";
  const end = doc.indexOf("Never selected");
  const numbered = edit(doc, end, 2, { kind: "ordered" });
  assert.equal(numbered.doc.toString(), "  1. Title\n  2. Done\n\n  3. Item\nNever selected");
  assert.ok(numbered.selection.main.anchor > numbered.selection.main.head);
  assert.equal(edit(doc, 16, 16, { kind: "task" }).doc.toString(), doc.replace("[X]", "[x]"));
  assert.equal(edit(doc, 3, 3, { kind: "text" }).doc.toString(), doc.replace("## ", ""));
  const blank = edit("", 0, 0, { kind: "h3" });
  assert.equal(blank.doc.toString(), "### ");
  assert.equal(blank.selection.main.head, 4);
});

test("templates preserve selected content, place the cursor and undo as one edit", () => {
  const source = "Start ```raw``` end";
  const start = source.indexOf("`");
  const end = source.indexOf(" end");
  let state = EditorState.create({
    doc: source,
    selection: EditorSelection.create([
      EditorSelection.range(start, end),
      EditorSelection.cursor(source.length),
    ]),
    extensions: [history(), EditorState.allowMultipleSelections.of(true)],
  });
  const code = noteBlockChange(state, { kind: "code", language: "json" });
  state = state.update({ ...code, annotations: isolateHistory.of("full") }).state;
  assert.equal(state.doc.toString(), "Start \n\n````json\n```raw```\n````\n\n end");
  assert.equal(state.sliceDoc(state.selection.main.from, state.selection.main.to), "```raw```");
  assert.equal(state.selection.ranges.length, 2);
  assert.ok(undo({ state, dispatch: (transaction) => (state = transaction.state) }));
  assert.equal(state.doc.toString(), source);
  const table = edit("First\nSecond", 0, 6, { kind: "table", headers: ["Col 1", "Col 2"] });
  assert.equal(
    table.doc.toString(),
    "First\n\n| Col 1 | Col 2 |\n| --- | --- |\n|  |  |\n|  |  |\n\nSecond",
  );
  assert.equal(table.sliceDoc(table.selection.main.from, table.selection.main.to), "Col 1");
  const details = edit("a\nb", 0, 3, { kind: "details", title: "More" });
  assert.equal(details.doc.toString(), "> [!DETAILS] More\n>\n> a\n> b");
  const annotation = edit("", 0, 0, { kind: "annotation", placeholder: "Remember" });
  assert.equal(annotation.doc.toString(), "> [!NOTE]\n>\n> Remember");
  assert.equal(
    annotation.sliceDoc(annotation.selection.main.from, annotation.selection.main.to),
    "Remember",
  );
});

test("links keep the selection in place and enforce schemes and serialized size", () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const internal = "ubench-note:" + id;
  assert.equal(linkedNoteId("uterm-note:" + id), id);
  assert.equal(linkedNoteId(internal), id);
  assert.equal(linkedNoteId(internal + "/extra"), null);
  assert.equal(
    externalNoteUrl("https://example.test/视频(1)"),
    "https://example.test/%E8%A7%86%E9%A2%91%281%29",
  );
  for (const url of [
    "file:///tmp/media",
    "data:audio/ogg;base64,AAAA",
    "javascript:alert(1)",
    "//example.test",
    "https://example.test/\nignored",
  ])
    assert.equal(externalNoteUrl(url), null);
  const withLink = edit("Keep this", 0, 4, { kind: "link", label: "[Draft]*", href: internal });
  assert.equal(withLink.doc.toString(), "Keep this\n\n[\\[Draft\\]\\*](" + internal + ")");
  const state = EditorState.create({ doc: "中".repeat(699_049) + "x\n" });
  assert.doesNotThrow(() => checkNoteBlockSize(state, state.changes([]), "\n", true));
  assert.throws(() => checkNoteBlockSize(state, state.changes([]), "\r\n", true), RangeError);
  assert.throws(
    () =>
      checkNoteBlockSize(state, noteBlockChange(state, { kind: "divider" }).changes, "\n", true),
    RangeError,
  );
});
