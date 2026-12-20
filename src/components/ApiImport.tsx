import { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { localizeMessage, tx } from "../lib/i18n";
import { apiError } from "../lib/api-request";
import {
  importCurl,
  importHttp,
  importOpenApi,
  importSpring,
  type ImportedRequest,
  type ImportMode,
} from "../lib/api-import";
import type { FileData, OpenFile } from "../lib/file-document";

const modes: Record<ImportMode, string> = {
  curl: "cURL",
  http: ".http",
  openapi: "OpenAPI",
  spring: "Spring Controller",
};
const examples = {
  curl: "curl 'http://localhost:8080/users' -H 'Accept: application/json'",
  http: "### Example\nGET http://localhost:8080/users\nAccept: application/json",
  openapi: "openapi: 3.0.0\npaths:\n  /users:\n    get:\n      summary: Users",
  spring:
    '@RestController\n@RequestMapping("/users")\nclass Users {\n  @GetMapping("/{id}")\n  User get(@PathVariable String id) { … }\n}',
};
function detect(path: string): ImportMode {
  return /\.java$/i.test(path)
    ? "spring"
    : /\.(?:ya?ml|json)$/i.test(path)
      ? "openapi"
      : /\.(?:http|rest)$/i.test(path)
        ? "http"
        : "curl";
}
export function ApiImport({
  directory,
  file,
  open,
}: {
  directory?: string;
  file?: OpenFile | null;
  open: (entry: ImportedRequest) => void;
}) {
  const [mode, setMode] = useState<ImportMode>(file ? detect(file.path) : "curl");
  const [input, setInput] = useState("");
  const [items, setItems] = useState<ImportedRequest[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  function edit(text: string, mode: ImportMode) {
    sequence.current++;
    setInput(text);
    setMode(mode);
    setError("");
    setItems([]);
    setBusy(false);
  }
  async function preview(text: string, format: ImportMode) {
    edit(text, format);
    if (!text.trim()) return;
    const ticket = sequence.current;
    setBusy(true);
    try {
      if (text.length > 1024 * 1024) throw Error("API_SIZE");
      const results =
        format === "curl"
          ? [importCurl(text)]
          : format === "http"
            ? importHttp(text)
            : format === "spring"
              ? importSpring(text)
              : importOpenApi(await invoke<string>("api_openapi_yaml", { text }));
      if (results.length === 0) throw Error("API_IMPORT");
      if (ticket === sequence.current) setItems(results);
    } catch (e) {
      if (ticket === sequence.current) setError(apiError(e));
    } finally {
      if (ticket === sequence.current) setBusy(false);
    }
  }
  async function pick() {
    if (!directory) return;
    setBusy(true);
    try {
      const path = await invoke<string | null>("api_select_file", { directory });
      if (!path) return;
      const data = await invoke<FileData>("file_read", { directory, path });
      if (data.kind !== "text") throw Error("API_IMPORT");
      await preview(data.text, detect(path));
    } catch (e) {
      setError(localizeMessage(apiError(e)));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="api-import">
      <div className="flow-line">
        <select
          aria-label={tx("导入格式")}
          value={mode}
          onChange={(e) => edit(input, e.target.value as ImportMode)}
          disabled={busy}
        >
          {Object.entries(modes).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <button disabled={!directory || busy} onClick={() => void pick()}>
          {tx("选择项目文件")}
        </button>
        {file?.kind === "text" && (
          <button
            disabled={busy}
            title={file.path}
            onClick={() => void preview(file.text, detect(file.path))}
          >
            {tx("读取当前编辑器")}
          </button>
        )}
        <button
          className="primary"
          disabled={!input.trim() || busy}
          onClick={() => void preview(input, mode)}
        >
          {tx("解析请求")}
        </button>
      </div>
      <textarea
        spellCheck={false}
        aria-label={tx("粘贴请求定义")}
        value={input}
        onChange={(e) => edit(e.target.value, mode)}
        placeholder={examples[mode]}
      />
      {error && (
        <p className="flow-error" role="alert">
          {error}
        </p>
      )}
      <small>{tx("选择请求后在新标签打开。请核对地址与参数，导入时不会发送请求。")}</small>
      <div className="api-templates">
        {items.map((item, i) => (
          <button key={i} onClick={() => open(item)}>
            <b className="api-method" data-method={item.draft.method}>
              {item.draft.method}
            </b>
            <span>
              {item.name !== item.draft.url && <strong>{item.name}</strong>}
              <code>{item.draft.url}</code>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
