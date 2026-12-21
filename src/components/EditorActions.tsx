import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { fileBytes, isDirty, openFilePath, type OpenFile } from "../lib/file-document";
import { localizeMessage, tx } from "../lib/i18n";
import { Btn, Field, Sheet } from "./workbench/Common";
import type { useFileDocument } from "../lib/useFileDocument";

type Tool = { id: string; name: string };

export function EditorActions({
  file,
  editor,
  close,
  copied,
}: {
  file: OpenFile;
  editor: ReturnType<typeof useFileDocument>;
  close: () => void;
  copied?: () => void;
}) {
  const [tools, setTools] = useState<Tool[]>();
  const [name, setName] = useState(() => "copy-" + (file.path.split(/[\\/]/).at(-1) ?? ""));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let disposed = false;
    invoke<Tool[]>("directory_tools").then(
      (value) => {
        if (!disposed) setTools(value);
      },
      (reason) => {
        if (!disposed) {
          setTools([]);
          setError(localizeMessage(reason));
        }
      },
    );
    return () => {
      disposed = true;
    };
  }, []);
  async function perform(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      setError(localizeMessage(reason));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function duplicate(target: string | null) {
    const current = editor.flushEdits().document;
    if (current?.id !== file.id) return;
    const path = await invoke<string | null>("file_save_copy", {
      directory: current.directory,
      path: current.path,
      name: target,
      expected: current.version,
      text: current.kind === "text" ? fileBytes(current) : null,
    });
    if (path === null) return;
    close();
    if (path) {
      copied?.();
      if (editor.flushEdits().document?.id === current.id)
        await editor.open(current.directory, path);
    }
  }
  return (
    <Sheet title={tx("文件操作")} subtitle={file.path} busy={busy} close={close}>
      <div className="wb-row">
        <Btn
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              await navigator.clipboard.writeText(openFilePath(file));
              close();
            })
          }
        >
          {tx("复制文件路径")}
        </Btn>
        <Btn disabled={busy} onClick={() => void perform(() => duplicate(null))}>
          {tx("导出当前文件")}
        </Btn>
      </div>
      <form
        className="wb-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void perform(() => duplicate(name));
        }}
      >
        <Field label={tx("同目录副本名称")}>
          <input
            data-autofocus
            value={name}
            name="copy"
            disabled={busy}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <p className="wb-muted">{tx("副本和导出包含当前编辑，不覆盖已有文件。")}</p>
        <div className="wb-row">
          <Btn type="submit" tone="primary" disabled={busy || !name.trim()}>
            {tx("创建并打开副本")}
          </Btn>
        </div>
      </form>
      <strong>{tx("用外部编辑器打开")}</strong>
      {isDirty(file) && (
        <p className="wb-muted">{tx("外部编辑器会打开磁盘上的版本，不包含未保存的编辑。")}</p>
      )}
      <div className="wb-row">
        {tools?.map((tool) => (
          <Btn
            key={tool.id}
            disabled={busy}
            onClick={() =>
              void perform(async () => {
                await invoke("directory_open", {
                  directory: file.directory,
                  file: file.path,
                  target: tool.id,
                });
                close();
              })
            }
          >
            {tool.name}
          </Btn>
        ))}
        {tools && !tools.length && (
          <span className="wb-muted">{tx("未检测到支持的外部编辑器。")}</span>
        )}
      </div>
      {error && (
        <p role="alert" className="wb-error">
          {error}
        </p>
      )}
    </Sheet>
  );
}
