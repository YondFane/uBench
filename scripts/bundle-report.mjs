import { build } from "vite";
import { gzipSync } from "node:zlib";
import { relative } from "node:path";

const { output } = await build({ logLevel: "error", build: { write: false } });
const entry = output.find(
  (file) => file.type === "chunk" && file.isEntry && file.facadeModuleId?.endsWith("/index.html"),
);
if (!entry) throw Error("Missing application entry");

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
