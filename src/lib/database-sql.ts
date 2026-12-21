import type { DatabaseKind, DatabaseResult } from "./database";

export interface SqlToken {
  from: number;
  to: number;
  text: string;
  kind: "word" | "quoted" | "comment" | "symbol";
}
export interface SqlStatement {
  from: number;
  to: number;
  sql: string;
  readonly: boolean;
}

export function sqlTokens(text: string, kind: DatabaseKind): SqlToken[] {
  if (text.length > 262144) throw new Error("DB_INPUT_LIMIT");
  const tokens: SqlToken[] = [];
  let at = 0;
  const fail = () => {
    throw new Error("DB_SQL_UNSUPPORTED");
  };
  while (at < text.length) {
    if (/\s/.test(text[at])) {
      at++;
      continue;
    }
    const from = at;
    let type: SqlToken["kind"] = "symbol";
    if (
      (text.startsWith("--", at) && (kind !== "mysql" || /\s/.test(text[at + 2] ?? " "))) ||
      (kind === "mysql" && text[at] === "#")
    ) {
      type = "comment";
      at = text.indexOf("\n", at);
      if (at < 0) at = text.length;
    } else if (text.startsWith("/*", at)) {
      if (text[at + 2] === "!" || text.slice(at + 2, at + 4).toUpperCase() === "M!") fail();
      type = "comment";
      at += 2;
      let depth = 1;
      while (at < text.length && depth) {
        if (kind === "postgresql" && text.startsWith("/*", at)) {
          depth++;
          at += 2;
        } else if (text.startsWith("*/", at)) {
          depth--;
          at += 2;
        } else at++;
        if (depth > 256) fail();
      }
      if (depth) fail();
    } else {
      const dollar =
        kind === "postgresql" && text[at] === "$"
          ? /^\$(?:[\p{L}_][\p{L}\p{N}_]*)?\$/u.exec(text.slice(at))?.[0]
          : undefined;
      if (dollar) {
        type = "quoted";
        const end = text.indexOf(dollar, at + dollar.length);
        if (end < 0) fail();
        at = end + dollar.length;
      } else if (kind === "oracle" && /^[qQ]'/.test(text.slice(at, at + 2))) {
        type = "quoted";
        const delimiter = text[at + 2];
        const close =
          ({ "[": "]", "(": ")", "{": "}", "<": ">" } as Record<string, string>)[delimiter] ??
          delimiter;
        if (!delimiter || /\s/.test(delimiter)) fail();
        const end = text.indexOf(close + "'", at + 3);
        if (end < 0) fail();
        at = end + 2;
      } else if (["'", '"', "`"].includes(text[at])) {
        type = "quoted";
        const quote = text[at++];
        let closed = false;
        while (at < text.length) {
          if (
            text[at] === "\\" &&
            (kind === "mysql" || (kind === "postgresql" && /^[eE]$/.test(text[from - 1] ?? "")))
          ) {
            at += 2;
          } else if (text[at++] === quote) {
            if (text[at] === quote) at++;
            else {
              closed = true;
              break;
            }
          }
        }
        if (!closed) fail();
      } else if (/\d/.test(text[at]) || (text[at] === "." && /\d/.test(text[at + 1] ?? ""))) {
        type = "quoted";
        const numeric = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(text.slice(at));
        at += numeric![0].length;
      } else if (/[\p{L}\p{N}_$]/u.test(String.fromCodePoint(text.codePointAt(at)!))) {
        type = "word";
        while (
          at < text.length &&
          /[\p{L}\p{N}_$]/u.test(String.fromCodePoint(text.codePointAt(at)!))
        )
          at += text.codePointAt(at)! > 65535 ? 2 : 1;
      } else at++;
    }
    tokens.push({ from, to: at, text: text.slice(from, at), kind: type });
    if (tokens.length > 65536) fail();
  }
  return tokens;
}

const unsafe = new Set(
  "INSERT UPDATE DELETE MERGE REPLACE UPSERT INTO CREATE ALTER DROP TRUNCATE GRANT REVOKE CALL EXEC EXECUTE COPY LOAD LOCK UNLOCK SET RESET VACUUM ANALYZE COMMIT ROLLBACK SAVEPOINT RELEASE DO HANDLER OUTFILE DUMPFILE".split(
    " ",
  ),
);
export function sqlStatements(text: string, kind: DatabaseKind): SqlStatement[] {
  const tokens = sqlTokens(text, kind);
  const statements: SqlStatement[] = [];
  let start = 0;
  let depth = 0;
  let current: SqlToken[] = [];
  const finish = (to: number) => {
    const significant = current.filter((token) => token.kind !== "comment");
    if (significant.length) {
      const words = significant
        .filter((token) => token.kind === "word")
        .map((token) => token.text.toUpperCase());
      if (
        words[0] === "DELIMITER" ||
        (kind === "oracle" && ["DECLARE", "BEGIN"].includes(words[0]) && words.length > 1) ||
        (kind === "oracle" &&
          words[0] === "CREATE" &&
          words.some((word) => ["PROCEDURE", "FUNCTION", "TRIGGER", "PACKAGE"].includes(word)))
      )
        throw new Error("DB_SQL_UNSUPPORTED");
      const readonly =
        ["SELECT", "WITH"].includes(words[0]) &&
        !words.some((word) => unsafe.has(word)) &&
        !words.includes("FOR") &&
        !significant.some(
          (token, index) =>
            (token.text === ":" && significant[index + 1]?.text === "=") ||
            (kind === "mysql" && token.kind === "quoted" && /\\['"]/.test(token.text)),
        );
      const from = start + text.slice(start, to).search(/\S/);
      statements.push({ from, to, sql: text.slice(from, to).trimEnd(), readonly });
    }
    start = to + 1;
    current = [];
  };
  for (const token of tokens) {
    if (token.kind === "symbol") {
      if (token.text === "(") depth++;
      if (token.text === ")") depth--;
      if (depth < 0 || depth > 256) throw new Error("DB_SQL_UNSUPPORTED");
      if (token.text === ";" && depth === 0) {
        finish(token.from);
        continue;
      }
    }
    current.push(token);
  }
  if (depth) throw new Error("DB_SQL_UNSUPPORTED");
  finish(text.length);
  if (statements.length > 100) throw new Error("DB_INPUT_LIMIT");
  return statements;
}

export function sqlExecution(
  text: string,
  kind: DatabaseKind,
  scope: "current" | "selection" | "all",
  from: number,
  to = from,
): SqlStatement[] {
  if (scope === "selection")
    return sqlStatements(text.slice(from, to), kind).map((statement) => ({
      ...statement,
      from: statement.from + from,
      to: statement.to + from,
    }));
  const statements = sqlStatements(text, kind);
  if (scope === "all") return statements;
  return [
    statements.find((statement) => from >= statement.from && from <= statement.to) ??
      statements.find((statement) => statement.from >= from) ??
      statements.at(-1),
  ].filter((statement): statement is SqlStatement => !!statement);
}

export type QueryTable = { catalog: string; schema: string; name: string };

function identifier(token: SqlToken | undefined, kind: DatabaseKind) {
  if (!token) return;
  const quote = kind === "mysql" ? "`" : '"';
  if (token.kind === "quoted" && token.text.startsWith(quote))
    return token.text.slice(1, -1).replaceAll(quote + quote, quote);
  if (token.kind !== "word") return;
  if (kind === "postgresql") return token.text.toLowerCase();
  if (kind === "oracle") return token.text.toUpperCase();
  return token.text;
}

// Only resolve a direct outer FROM. CTEs, derived tables and functions may shadow real tables.
// 只识别外层 FROM 直接引用的表，避免将同名的公用表表达式、派生表或函数误认为真实表。
function queryTable(sql: string, kind: DatabaseKind, database: string): QueryTable | undefined {
  const tokens = sqlTokens(sql, kind).filter((t) => t.kind !== "comment");
  if (tokens[0]?.text.toUpperCase() !== "SELECT") return;
  let depth = 0;
  for (let i = 1; i < tokens.length; i++) {
    const word = tokens[i].text.toUpperCase();
    if (word === "(") depth++;
    if (word === ")") depth--;
    if (depth || word !== "FROM") continue;
    if (tokens[i - 1].text.toUpperCase() === "DISTINCT") continue;
    if (["ONLY", "LATERAL"].includes(tokens[i + 1]?.text.toUpperCase())) return;
    const first = identifier(tokens[i + 1], kind);
    if (!first) return;
    const qualified = tokens[i + 2]?.text === ".";
    const name = qualified ? identifier(tokens[i + 3], kind) : first;
    const next = tokens[i + (qualified ? 4 : 2)];
    if (!name || [".", "(", "@"].includes(next?.text)) return;
    return {
      catalog: kind === "mysql" ? (qualified ? first : database) : "",
      schema: kind !== "mysql" && qualified ? first : "",
      name,
    };
  }
}

export function sqlGenerationContext(
  text: string,
  kind: DatabaseKind,
  database: string,
  selection?: { from: number; to: number },
) {
  const { from = 0, to = from } = selection ?? {};
  try {
    const statements = sqlExecution(text, kind, from === to ? "current" : "selection", from, to);
    if (statements.length !== 1) return;
    const sql = statements[0].sql;
    return { sql, table: queryTable(sql, kind, database) };
  } catch {
    // An unfinished draft can still open the prompt without guessing its table.
    // 草稿尚未写完时仍可打开提示框，不猜测表名。
    return;
  }
}

export function queryTableColumns(metadata: DatabaseResult, table: QueryTable) {
  const headers = metadata.columns?.map((c) => c.name.toUpperCase()) ?? [];
  const nameAt = headers.indexOf("COLUMN_NAME");
  const typeAt = headers.indexOf("TYPE_NAME");
  const match = [
    ["TABLE_CAT", table.catalog],
    ["TABLE_SCHEM", table.schema],
    ["TABLE_NAME", table.name],
  ].map(([key, value]) => ({ index: headers.indexOf(key), value }));
  const columns: { name: string; type?: string }[] = [];
  for (const row of metadata.rows ?? []) {
    if (match.some(({ index, value }) => value && index >= 0 && row[index] !== value)) continue;
    const name = row[nameAt];
    const type = row[typeAt];
    if (typeof name === "string" && name)
      columns.push({ name, ...(typeof type === "string" && type ? { type } : {}) });
    if (columns.length === 150) break;
  }
  return columns;
}

export function formatDatabaseSql(text: string, kind: DatabaseKind): string {
  const tokens = sqlTokens(text, kind);
  let output = "";
  let depth = 0;
  let previous: SqlToken | undefined;
  for (const token of tokens) {
    const upper = token.kind === "word" ? token.text.toUpperCase() : token.text;
    const clause =
      depth === 0 &&
      /^(SELECT|FROM|WHERE|GROUP|ORDER|HAVING|LIMIT|OFFSET|JOIN|LEFT|RIGHT|INNER|OUTER|UNION|VALUES|SET|RETURNING)$/.test(
        upper,
      );
    const line =
      (previous?.kind === "comment" && !previous.text.startsWith("/*")) ||
      previous?.text === ";" ||
      clause ||
      (depth === 0 && previous?.text === ",");
    const adjacent =
      previous &&
      previous.to === token.from &&
      !(previous.text === "-" && token.text === "-") &&
      ![",", ";"].includes(previous.text);
    const gap =
      !output || adjacent || [",", ";", ")", "."].includes(token.text) || previous?.text === "("
        ? ""
        : line
          ? "\n"
          : " ";
    output += gap + token.text;
    if (token.text === "(") depth++;
    if (token.text === ")") depth--;
    previous = token;
  }
  return output.trim();
}
