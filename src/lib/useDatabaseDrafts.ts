import { useRef, useState } from "react";
import { type DatabaseChange, type DatabaseResult, databaseError } from "./database";
import { databaseChangeCell, databaseDraftRows } from "./database-data";
import { tx } from "./i18n";

export function useDatabaseDrafts() {
  const [changes, setChanges] = useState<DatabaseChange[]>([]);
  const changesRef = useRef(changes);
  changesRef.current = changes;
  const changeId = useRef(1);
  function acceptChanges(next: DatabaseChange[]) {
    if (next.length > 100 || new TextEncoder().encode(JSON.stringify(next)).length > 786432)
      throw new Error("DB_INPUT_LIMIT");
    changesRef.current = next;
    setChanges(next);
  }
  function gridActions(
    result: DatabaseResult | null,
    editable: boolean,
    setError: (message: string) => void,
  ) {
    function changeCell(row: number, column: number, value: string | null) {
      if (!result || !editable) return;
      acceptChanges(
        databaseChangeCell(result, changesRef.current, row, column, value, changeId.current++),
      );
    }
    function removeRow(row: number) {
      if (!result || !editable) return;
      const entry = databaseDraftRows(result, changesRef.current)[row];
      if (!entry) return;
      if (entry.change?.kind === "insert")
        acceptChanges(changesRef.current.filter((change) => change.id !== entry.change!.id));
      else if (entry.change?.kind === "delete")
        acceptChanges(
          Object.keys(entry.change.values).length
            ? changesRef.current.map((change) =>
                change.id === entry.change!.id ? { ...change, kind: "update" } : change,
              )
            : changesRef.current.filter((change) => change.id !== entry.change!.id),
        );
      else {
        if (result.partial?.some((cell) => cell[0] === row)) {
          setError(tx("此行包含截断值，无法安全编辑或删除。"));
          return;
        }
        acceptChanges([
          ...changesRef.current.filter((change) => change.row !== row),
          {
            id: entry.change?.id ?? changeId.current++,
            kind: "delete",
            row,
            original: result.rows?.[row],
            values: entry.change?.values ?? {},
          },
        ]);
      }
    }

    function edit(action: () => void) {
      if (!result || !editable) return;
      try {
        action();
      } catch (reason) {
        setError(databaseError(reason));
      }
    }
    return {
      change: changeCell,
      remove: (row: number) => edit(() => removeRow(row)),
      add: () =>
        edit(() =>
          acceptChanges([
            ...changesRef.current,
            { id: changeId.current++, kind: "insert", values: {} },
          ]),
        ),
    };
  }
  return {
    changes,
    readChanges: () => changesRef.current,
    clearChanges: () => acceptChanges([]),
    gridActions,
  };
}
