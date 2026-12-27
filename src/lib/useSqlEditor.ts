import { useRef, useEffect, useState, useMemo, type RefObject } from "react";
import { databaseError, type DatabaseConfig, type DatabaseObject } from "./database";
import { formatDatabaseSql } from "./database-sql";
import { tx } from "./i18n";
import { EditorView, keymap } from "@codemirror/view";
import { EditorState, Prec } from "@codemirror/state";
import { history as editorHistory, isolateHistory } from "@codemirror/commands";
import {
  sql as sqlLanguage,
  MySQL,
  PostgreSQL,
  PLSQL,
  type SQLNamespace,
} from "@codemirror/lang-sql";

export function useSqlEditor(
  config: DatabaseConfig,
  controls: RefObject<EditorView | null>,
  setError: (message: string) => void,
  execute: (all: boolean) => void,
) {
  const [completion, setCompletion] = useState<SQLNamespace>(Object.create(null));
  const [editor, setEditor] = useState<typeof import("../components/FileEditor") | null>(null);
  const executeKey = useRef(execute);
  executeKey.current = execute;
  const syntax = useMemo(
    () => [
      sqlLanguage({
        dialect:
          config.kind === "mysql" ? MySQL : config.kind === "postgresql" ? PostgreSQL : PLSQL,
        schema: completion,
        defaultSchema: config.database,
        upperCaseKeywords: true,
      }),
      editorHistory({ minDepth: 20 }),
      Prec.highest(
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              executeKey.current(false);
              return true;
            },
          },
          {
            key: "Mod-Shift-Enter",
            run: () => {
              executeKey.current(true);
              return true;
            },
          },
        ]),
      ),
      EditorState.transactionFilter.of((transaction) => {
        if (transaction.newDoc.length <= 262144) return transaction;
        queueMicrotask(() => setError(tx("SQL 超过 262,144 字符限制。")));
        return [];
      }),
    ],
    [config.kind, config.database, completion],
  );
  useEffect(() => {
    let disposed = false;
    void import("../components/FileEditor")
      .then((module) => {
        if (!disposed) setEditor(module);
      })
      .catch(() => setError(tx("编辑器加载失败，请重新打开工作台。")));
    return () => {
      disposed = true;
    };
  }, []);
  function updateCompletion(
    namespace: string,
    objects: (DatabaseObject & { fields?: string[] })[],
  ) {
    setCompletion((previous) => {
      const root = previous as Record<string, Record<string, string[]>>;
      const group: Record<string, string[]> = Object.assign(
        Object.create(null),
        objects.some((target) => target.fields !== undefined) ? (root[namespace] ?? {}) : {},
      );
      for (const target of objects.slice(0, 500))
        group[target.name] = target.fields ?? root[namespace]?.[target.name] ?? [];
      return Object.assign(
        Object.create(null),
        Object.fromEntries(
          Object.entries(root)
            .filter(([name]) => name !== namespace)
            .slice(-7),
        ),
        { [namespace]: group },
      );
    });
  }
  function formatSql() {
    try {
      const view = controls.current;
      if (!view) return;
      const selection = view.state.selection.main;
      const from = selection.empty ? 0 : selection.from,
        to = selection.empty ? view.state.doc.length : selection.to;
      view.dispatch({
        changes: {
          from,
          to,
          insert: formatDatabaseSql(view.state.doc.toString(), config.kind, from, to),
        },
        annotations: isolateHistory.of("full"),
      });
    } catch (reason) {
      setError(databaseError(reason));
    }
  }
  function revealError(errorAt?: number) {
    const view = controls.current;
    if (!view || errorAt === undefined) return;
    const at = Math.min(view.state.doc.length, errorAt);
    view.dispatch({
      selection: { anchor: at },
      effects: EditorView.scrollIntoView(at, { y: "center" }),
    });
    view.focus();
  }

  return {
    editor,
    syntax,
    updateCompletion,
    clearCompletion: () => setCompletion(Object.create(null)),
    formatSql,
    revealError,
  };
}
