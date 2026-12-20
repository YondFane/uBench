import type { DatabaseResult } from "./database.ts";

const hidden = "••••••";
export function sensitiveField(name: string) {
  const key = name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  return /password|passwd|passphrase|pwd|credential|secret|token|apikey|accesskey|privatekey|authorization|cookie|email|mailbox|phone|mobile|idcard|identitynumber|nationalid|creditcard|cardnumber|bankcard|socialsecurity|^ssn$|密码|密钥|令牌|邮箱|邮件地址|电话|手机|身份证|证件号|银行卡/.test(
    key,
  );
}

// Replace complete values in the source, keeping duplicate keys and exact number literals.
// 在原文中替换完整的值，保留重复键及精确数字。
export function maskDatabaseJson(source: string, onInvalid?: () => void): string {
  if (!source) return source;
  try {
    JSON.parse(source);
    const tokens = source.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\],:]|[^\s"{}\[\],:]+/g);
    let start = 0;
    let output = "";
    let previous = "";
    let maskNext = false;
    let nesting = 0;
    for (const item of tokens) {
      const token = item[0];
      const open = token === "{" || token === "[";
      if (maskNext || nesting) {
        if (maskNext) output += source.slice(start, item.index) + JSON.stringify(hidden);
        if (open) nesting++;
        if (token === "}" || token === "]") nesting--;
        maskNext = false;
        start = item.index + token.length;
      } else if (token === ":") maskNext = sensitiveField(JSON.parse(previous));
      previous = token;
    }
    return output + source.slice(start);
  } catch {
    onInvalid?.();
    return JSON.stringify(hidden);
  }
}

function plainText(cell: string, type: string) {
  if (/^jsonb?$/i.test(type)) return false;
  // PostgreSQL arrays and severity prefixes are not JSON. Keep ambiguous or partial payloads masked.
  // PostgreSQL 数组与日志级别前缀不是 JSON。格式不明或不完整的载荷仍需遮盖。
  if (/^(?:_(?!jsonb?$)\w+|(?:text|varchar|int\d*|bigint|numeric|bool)\[\]|array)$/i.test(type))
    return /^\s*\{[^{}[\]:\\]*\}\s*$/.test(cell);
  return /^\s*\[(?:TRACE|DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL)\](?:\s+[^[{]*)?$/i.test(cell);
}

export function maskDatabaseResult(
  result: DatabaseResult | null,
  onInvalid?: () => void,
): DatabaseResult | null {
  if (!result?.rows) return result;
  const sensitive = result.columns?.map((column) => sensitiveField(column.name));
  return {
    ...result,
    rows: result.rows.map((row) =>
      row.map((cell, index) => {
        if (cell === null) return null;
        if (sensitive?.[index]) return hidden;
        if (typeof cell !== "string" || !/^\s*[\[{]/.test(cell)) return cell;
        return plainText(cell, result.columns?.[index]?.type ?? "")
          ? cell
          : maskDatabaseJson(cell, onInvalid);
      }),
    ),
  };
}
