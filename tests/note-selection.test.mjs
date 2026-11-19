import assert from "node:assert/strict";
import test from "node:test";
import { EditorSelection, EditorState } from "@codemirror/state";
import { noteSelectionChange } from "../src/lib/note-selection.ts";

test("formatting changes only selected JSON whitespace", () => {
  const before = "Prefix\n";
  const json = '{"n":9007199254740993,"n":-0,"s":"x, \\"y\\"","a":[{},[],1e999]}';
  const after = "\nSuffix";
  const state = EditorState.create({
    doc: before + json + after,
    selection: EditorSelection.range(before.length, before.length + json.length),
  });
  const result = state.update(noteSelectionChange(state, "json")).state;
  assert.equal(
    result.sliceDoc(),
    before +
      '{\n  "n": 9007199254740993,\n  "n": -0,\n  "s": "x, \\"y\\"",\n  "a": [\n    {},\n    [],\n    1e999\n  ]\n}' +
      after,
  );
  assert.equal(result.selection.main.from, before.length);
  assert.equal(result.selection.main.to, result.doc.length - after.length);
});

test("invalid and excessively expanded JSON leave the selection intact", () => {
  const invalid = EditorState.create({ doc: "{bad}", selection: EditorSelection.range(0, 5) });
  assert.throws(() => noteSelectionChange(invalid, "json"), SyntaxError);
  assert.equal(invalid.sliceDoc(), "{bad}");

  const nested = "[".repeat(1500) + "0" + "]".repeat(1500);
  const large = EditorState.create({
    doc: nested,
    selection: EditorSelection.range(0, nested.length),
  });
  assert.throws(() => noteSelectionChange(large, "json"), RangeError);
});

test("case conversion keeps the selection after Unicode length changes", () => {
  const initial = EditorState.create({
    doc: "Straße / ABC 中文123",
    extensions: [EditorState.allowMultipleSelections.of(true)],
    selection: EditorSelection.create([EditorSelection.range(6, 0), EditorSelection.range(9, 18)]),
  });
  const upper = initial.update(noteSelectionChange(initial, "upper")).state;
  assert.equal(upper.sliceDoc(), "STRASSE / ABC 中文123");
  assert.equal(upper.selection.ranges[0].anchor, 7);
  assert.equal(upper.selection.ranges[0].head, 0);
  const lower = upper.update(noteSelectionChange(upper, "lower")).state;
  assert.equal(lower.sliceDoc(), "strasse / abc 中文123");
  assert.ok(noteSelectionChange(EditorState.create({ doc: "AbC" }), "lower").changes.empty);
});
