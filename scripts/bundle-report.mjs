import { appendFileSync } from "node:fs";
import { build } from "vite";
import { gzipSync } from "node:zlib";
import { relative } from "node:path";

const { output } = await build({ logLevel: "error", build: { write: false } });
const entry = output.find(
  (file) => file.type === "chunk" && file.isEntry && file.facadeModuleId?.endsWith("/index.html"),
);
if (!entry) throw Error("Missing application entry");

const chunks = new Map(
  output.filter((file) => file.type === "chunk").map((file) => [file.fileName, file]),
);
function route(name) {
  const included = new Set();
  function visit(file) {
    if (!file || included.has(file)) return;
    included.add(file);
    for (const id of file.imports) visit(chunks.get(id));
  }
  visit(entry);
  if (name) {
    const target = [...chunks.values()].find((c) =>
      c.facadeModuleId?.replaceAll("\\", "/").endsWith("/src/" + name + ".tsx"),
    );
    if (!target) throw Error("Missing window entry " + name);
    visit(target);
  }
  const files = [...included];
  const fullApp = files.some((file) =>
    Object.keys(file.modules).some((id) => id.replaceAll("\\", "/").endsWith("/src/App.tsx")),
  );
  return {
    files: files.map((f) => f.fileName),
    bytes: files.reduce((n, f) => n + Buffer.byteLength(f.code), 0),
    gzipBytes: files.reduce((n, f) => n + gzipSync(f.code).length, 0),
    fullApp,
  };
}
const routes = { bootstrap: route(), main: route("main-window"), reader: route("reader-window") };
if (routes.reader.fullApp || !routes.main.fullApp)
  throw Error("Window dependency boundary changed");
if (process.env.GITHUB_STEP_SUMMARY) {
  const rows = Object.entries(routes).map(
    ([name, r]) => `| ${name} | ${r.files.length} | ${r.bytes} | ${r.gzipBytes} |`,
  );
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    [
      "### Window JavaScript",
      "",
      "| Window | Static chunks | Bytes | Gzip bytes |",
      "| --- | ---: | ---: | ---: |",
      ...rows,
      "",
    ].join("\n"),
  );
}

// Rendered module lengths precede minification. Only whole chunks have exact transfer sizes.
// 模块长度来自压缩前的渲染结果，只有完整代码块可精确计算传输大小。
const modules = Object.entries(entry.modules)
  .map(([id, info]) => ({
    path: id.includes("node_modules/")
      ? id.split("node_modules/").at(-1)
      : id.startsWith("\0")
        ? id.slice(1)
        : relative(process.cwd(), id).replaceAll("\\", "/"),
    renderedLength: info.renderedLength,
  }))
  .sort((a, b) => b.renderedLength - a.renderedLength);
console.log(
  JSON.stringify(
    {
      routes,
      file: entry.fileName,
      bytes: Buffer.byteLength(entry.code),
      gzipBytes: gzipSync(entry.code).length,
      staticImports: entry.imports,
      dynamicImports: entry.dynamicImports,
      renderedLengthBeforeMinification: modules.reduce((sum, file) => sum + file.renderedLength, 0),
      modules,
    },
    null,
    2,
  ),
);
