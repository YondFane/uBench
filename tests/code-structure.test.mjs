import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

test("file structure handles Java records, overloaded declarations and draft coordinates", async () => {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const { currentStructureSymbol, readCodeStructure, structureRange } =
      await server.ssrLoadModule("/src/lib/code-structure.ts");
    const java = [
      "record Order(String name, int count) {",
      "  static int min = 1, max = 10;",
      "  Order { }",
      "  int total(int price) { return price * count; }",
      "  int total(int price, int tax) { return price * count + tax; }",
      "  enum State { NEW, PAID; }",
      "}",
    ].join("\r\n");
    const { symbols, source } = await readCodeStructure("C:\\Work\\Order.JAVA", java);
    assert.equal(symbols[0].name, "Order");
    assert.deepEqual(
      symbols[0].children.map(({ name, signature }) => name + signature),
      [
        "name",
        "count",
        "min",
        "max",
        "Order",
        "total(int price)",
        "total(int price, int tax)",
        "State",
      ],
    );
    assert.deepEqual(
      symbols[0].children.at(-1).children.map(({ name }) => name),
      ["NEW", "PAID"],
    );
    assert.equal(
      currentStructureSymbol(symbols, source.toString().indexOf("+ tax")).signature,
      "(int price, int tax)",
    );
    assert.deepEqual(structureRange(source, symbols[0].children[5]), {
      start: { line: 3, character: 6 },
      end: { line: 3, character: 11 },
    });

    const py = await readCodeStructure(
      "view.pyi",
      "class View:\n    size: int\n    async def load(self):\n        value = 3\n        def next_item(): ...\n",
    );
    assert.deepEqual(
      py.symbols[0].children.map(({ kind, name }) => [kind, name]),
      [
        ["field", "size"],
        ["method", "load"],
      ],
    );
    assert.deepEqual(
      py.symbols[0].children[1].children.map(({ name }) => name),
      ["next_item"],
    );

    const js = await readCodeStructure(
      "View.tsx",
      "export interface Data { id: string; }\nexport const render = (v: Data) => <b>{v.id}</b>, size = 5;",
    );
    assert.deepEqual(
      js.symbols.map(({ kind, name }) => [kind, name]),
      [
        ["interface", "Data"],
        ["function", "render"],
        ["field", "size"],
      ],
    );
    assert.equal(js.symbols[1].signature, "(v: Data)");
  } finally {
    await server.close();
  }
});
