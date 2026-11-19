import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { localizeMessage, tx } from "../lib/i18n";
import { externalNoteUrl } from "../lib/note-blocks";
import { noteCodeNames } from "../lib/note-code-language";

export type NoteBlockDialogKind = "page" | "code" | "video" | "audio" | "file";
export type NoteBlockRequest =
  | { kind: "page"; title: string }
  | { kind: "code"; language: string }
  | { kind: "link"; label: string; href: string };

export function NoteBlockDialog({
  kind,
  failure,
  onClose,
  onSubmit,
}: {
  kind: NoteBlockDialogKind;
  failure: string;
  onClose: () => void;
  onSubmit: (request: NoteBlockRequest) => Promise<string | null>;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [showFailure, setShowFailure] = useState(false);
  const titles = {
    page: tx("新建关联笔记"),
    code: tx("插入代码块"),
    video: tx("插入视频链接"),
    audio: tx("插入音频链接"),
    file: tx("插入文件链接"),
  };
  useEffect(() => {
    const dialog = modal.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  async function submit(values: FormData) {
    if (submitting.current) return;
    setError("");
    setShowFailure(false);
    let request: NoteBlockRequest;
    if (kind === "code") {
      request = { kind, language: String(values.get("language") ?? "") };
    } else {
      const title = String(values.get("title") ?? "").trim();
      if (!title || [...title].length > 160 || /\p{Cc}/u.test(title)) {
        setError(
          kind === "page"
            ? tx("笔记标题需包含 1 至 160 个字符，且不能包含控制字符。")
            : tx("链接名称需包含 1 至 160 个字符，且不能包含控制字符。"),
        );
        return;
      }
      if (kind === "page") request = { kind, title };
      else {
        const href = externalNoteUrl(String(values.get("url") ?? ""));
        if (!href) {
          setError(tx("请输入有效的 HTTP 或 HTTPS 地址。"));
          return;
        }
        request = { kind: "link", label: title, href };
      }
    }
    submitting.current = true;
    setPending(true);
    try {
      const problem = await onSubmit(request);
      if (problem) {
        setError(problem);
        setShowFailure(kind === "page");
      } else modal.current?.close();
    } catch (reason) {
      setError(localizeMessage(reason));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }

  return createPortal(
    <dialog
      ref={modal}
      className="name-dialog note-block-dialog"
      aria-labelledby="note-block-title"
      onCancel={(event) => {
        if (submitting.current) event.preventDefault();
      }}
      onClose={onClose}
    >
      <h2 id="note-block-title">{titles[kind]}</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submit(new FormData(event.currentTarget));
        }}
      >
        {kind === "code" ? (
          <label>
            {tx("代码语言")}
            <select name="language" autoFocus>
              <option value="">{tx("纯文本")}</option>
              <option value="log">{tx("日志")}</option>
              {noteCodeNames.map((name) => (
                <option key={name} value={name.toLowerCase()}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <>
            <label>
              {kind === "page" ? tx("笔记标题") : tx("链接名称")}
              <input name="title" maxLength={320} required autoFocus disabled={pending} />
            </label>
            {kind !== "page" && (
              <label>
                {tx("链接地址")}
                <input name="url" inputMode="url" required disabled={pending} />
              </label>
            )}
          </>
        )}
        {error && <p role="alert">{(showFailure && failure) || error}</p>}
        <div>
          <button type="button" disabled={pending} onClick={() => modal.current?.close()}>
            {tx("取消")}
          </button>
          <button type="submit" disabled={pending}>
            {kind === "page" ? tx("新建") : tx("插入")}
          </button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
