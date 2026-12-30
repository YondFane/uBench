import { useEffect, useState, type ReactNode } from "react";
import { highlightTree } from "@lezer/highlight";
import { useInterfaceLight } from "../../lib/SettingsContext";
import { tx } from "../../lib/i18n";

type Source = { path: string; text: string; at?: { start: number; end: number } };

export function ThreadSource({ path, text, at }: Source) {
  const light = useInterfaceLight();
  const [rendered, setRendered] = useState<
    Source & { light: boolean; css?: string; body?: ReactNode; error?: string }
  >();
  useEffect(() => {
    let disposed = false;
    const current = { path, text, at, light };
    async function load() {
      const { fileLanguage, fileSyntaxSupport, fileCodeHighlightStyle, fileHighlightLimit } =
        await import("../../lib/file-code");
      if (disposed || text.length >= fileHighlightLimit) return;
      const mode = fileLanguage(path);
      if (!mode) return;
      const support = await mode.load();
      if (disposed) return;
      const tree = fileSyntaxSupport(mode, support).language.parser.parse(text);
      const style = fileCodeHighlightStyle(light);
      let count = 0;
      function section(start: number, end: number) {
        const nodes: ReactNode[] = [];
        let pos = start;
        highlightTree(
          tree,
          style,
          (from, to, classes) => {
            if (++count > 12000) return;
            if (from > pos) nodes.push(text.slice(pos, from));
            nodes.push(
              <span key={from} className={classes}>
                {text.slice(from, to)}
              </span>,
            );
            pos = to;
          },
          start,
          end,
        );
        if (pos < end) nodes.push(text.slice(pos, end));
        return nodes;
      }
      const body = at ? (
        <>
          {section(0, at.start)}
          <mark>{at.start === at.end ? " " : section(at.start, at.end)}</mark>
          {section(at.end, text.length)}
        </>
      ) : (
        section(0, text.length)
      );
      if (count <= 12000) setRendered({ ...current, css: style.module?.getRules(), body });
    }
    void load().catch((reason) => {
      if (!disposed) setRendered({ ...current, error: String(reason) });
    });
    return () => {
      disposed = true;
    };
  }, [path, text, at, light]);
  const result =
    rendered?.path === path &&
    rendered.text === text &&
    rendered.light === light &&
    rendered.at === at
      ? rendered
      : undefined;
  return (
    <>
      {result?.error && (
        <div role="alert" className="tw-doc-message">
          {tx("语法高亮未加载：{p0}", { p0: result.error })}
        </div>
      )}
      {result?.css && <style>{result.css}</style>}
      <pre className="tw-source">
        {result?.body ??
          (at ? (
            <>
              {text.slice(0, at.start)}
              <mark>{text.slice(at.start, at.end) || " "}</mark>
              {text.slice(at.end)}
            </>
          ) : (
            text
          ))}
      </pre>
    </>
  );
}
