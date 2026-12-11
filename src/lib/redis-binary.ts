import type { RedisBlob } from "./redis.ts";

const PREVIEW_LIMIT = 64 * 1024;
const CELL_LIMIT = 4 * 1024;
const FIELD_LIMIT = 256;
const NAME_LIMIT = 4096;
const primitiveTypes: Record<string, string> = {
  B: "byte",
  C: "char",
  D: "double",
  F: "float",
  I: "int",
  J: "long",
  S: "short",
  Z: "boolean",
};
const boxedTypes = new Map([
  ["java.lang.Byte", "B"],
  ["java.lang.Character", "C"],
  ["java.lang.Double", "D"],
  ["java.lang.Float", "F"],
  ["java.lang.Integer", "I"],
  ["java.lang.Long", "J"],
  ["java.lang.Short", "S"],
  ["java.lang.Boolean", "Z"],
]);
interface JavaDescriptor {
  version: number;
  className: string | null;
  serialVersionUid: string | null;
  fields: { name: string; type: string }[];
  partial: boolean;
}
interface JavaPreview {
  java: JavaDescriptor;
  decoded: string | null;
}
export interface RedisBinaryInfo {
  text: string;
  bytes: number;
  limited: boolean;
  java: JavaDescriptor | null;
  decoded: string | null;
}

function javaPreview(bytes: Uint8Array, complete: boolean): JavaPreview {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const result: JavaDescriptor = {
    version: view.getUint16(2),
    className: null,
    serialVersionUid: null,
    fields: [],
    partial: true,
  };
  const preview: JavaPreview = { java: result, decoded: null };
  let offset = 4;
  const take = (length: number) => {
    if (offset + length > bytes.length) throw new Error("Incomplete descriptor");
    const start = offset;
    offset += length;
    return start;
  };
  const byte = () => bytes[take(1)];
  const readModifiedUtf = (length: number) => {
    const end = take(length) + length;
    let index = end - length;
    let value = "";
    // Java metadata uses modified UTF-8, including UTF-16 surrogate pairs. Java 元数据使用修订版 UTF-8，含 UTF-16 代理对。
    while (index < end) {
      const first = bytes[index++];
      if (first > 0 && first < 0x80) value += String.fromCharCode(first);
      else if ((first & 0xe0) === 0xc0 && index < end) {
        const second = bytes[index++];
        const code = ((first & 0x1f) << 6) | (second & 0x3f);
        if ((second & 0xc0) !== 0x80 || (code < 0x80 && code !== 0))
          throw new Error("Invalid modified UTF-8");
        value += String.fromCharCode(code);
      } else if ((first & 0xf0) === 0xe0 && index + 1 < end) {
        const second = bytes[index++],
          third = bytes[index++];
        const code = ((first & 0x0f) << 12) | ((second & 0x3f) << 6) | (third & 0x3f);
        if ((second & 0xc0) !== 0x80 || (third & 0xc0) !== 0x80 || code < 0x800)
          throw new Error("Invalid modified UTF-8");
        value += String.fromCharCode(code);
      } else throw new Error("Invalid modified UTF-8");
    }
    return value;
  };
  const utf = () => {
    const length = view.getUint16(take(2));
    if (length > NAME_LIMIT) throw new Error("Descriptor string limit");
    return readModifiedUtf(length);
  };
  const fieldType = (descriptor: string): string => {
    let depth = 0;
    while (descriptor[depth] === "[") depth++;
    const value = descriptor.slice(depth);
    const type =
      (value.length === 1 ? primitiveTypes[value] : undefined) ??
      (value.startsWith("L") && value.endsWith(";") ? value.slice(1, -1).replaceAll("/", ".") : "");
    if (!type || depth > 255) throw new Error("Invalid field type");
    return type + "[]".repeat(depth);
  };
  const scalar = (code: string) => {
    switch (code) {
      case "B":
        return view.getInt8(take(1));
      case "C":
        return String.fromCharCode(view.getUint16(take(2)));
      case "D":
        return view.getFloat64(take(8));
      case "F":
        return view.getFloat32(take(4));
      case "I":
        return view.getInt32(take(4));
      case "J":
        return view.getBigInt64(take(8));
      case "S":
        return view.getInt16(take(2));
      case "Z": {
        const value = byte();
        if (value > 1) throw new Error("Invalid boolean");
        return value === 1;
      }
    }
    throw new Error("Invalid scalar type");
  };
  const display = (value: string | number | bigint | boolean) => {
    if (Object.is(value, -0)) return "-0";
    if (typeof value === "string" && (value === "" || /[\x00-\x1f\x7f-\x9f]/.test(value)))
      return JSON.stringify(value);
    return String(value);
  };
  const finished = () => complete && offset === bytes.length;
  try {
    if (result.version !== 5) return preview;
    while (bytes[offset] === 0x79) offset++;
    const root = bytes[offset];
    if (root === 0x74 || root === 0x7c) {
      offset++;
      result.className = "java.lang.String";
      const length = root === 0x74 ? BigInt(view.getUint16(take(2))) : view.getBigUint64(take(8));
      if (length > BigInt(bytes.length - offset)) return preview;
      const value = readModifiedUtf(Number(length));
      result.partial = !finished();
      if (finished()) preview.decoded = display(value);
      return preview;
    }
    if ([0x73, 0x75, 0x76, 0x7e].includes(root)) offset++;
    if (byte() !== 0x72) return preview;
    result.className = utf();
    result.serialVersionUid = view.getBigInt64(take(8)).toString();
    const flags = byte();
    const count = view.getUint16(take(2));
    // Keep the first class descriptor without constructing objects or invoking hooks.
    // 保留首个类描述，不构造对象或执行回调。
    const strings = new Map<number, string>();
    let handle = 0x7e0001;
    for (let index = 0; index < Math.min(count, FIELD_LIMIT); index++) {
      const code = String.fromCharCode(byte());
      const name = utf();
      let type = primitiveTypes[code];
      if (code === "L" || code === "[") {
        const token = byte();
        let descriptor: string | undefined;
        if (token === 0x74) {
          descriptor = utf();
          strings.set(handle++, descriptor);
        } else if (token === 0x71) descriptor = strings.get(view.getUint32(take(4)));
        if (!descriptor || descriptor[0] !== code) throw new Error("Invalid field reference");
        type = fieldType(descriptor);
      }
      if (!type) throw new Error("Invalid field type");
      result.fields.push({ name, type });
    }
    result.partial = count > FIELD_LIMIT;
    const code = boxedTypes.get(result.className);
    if (
      complete &&
      root === 0x73 &&
      flags === 0x02 &&
      code &&
      count === 1 &&
      result.fields[0].name === "value" &&
      result.fields[0].type === primitiveTypes[code] &&
      byte() === 0x78
    ) {
      // Number wrappers share an empty Serializable superclass. 检查数值包装类型共有的空 Serializable 父类。
      if (code !== "C" && code !== "Z") {
        if (byte() !== 0x72 || utf() !== "java.lang.Number") return preview;
        take(8);
        if (byte() !== 0x02 || view.getUint16(take(2)) !== 0 || byte() !== 0x78) return preview;
      }
      if (byte() !== 0x70) return preview;
      const value = scalar(code);
      if (finished()) preview.decoded = display(value);
    }
  } catch {
    // Keep already-read metadata when a page ends or the descriptor is unsupported. 分页结束或描述不受支持时，保留已读取的元数据。
  }
  return preview;
}

function previewBytes(value: RedisBlob, limit: number) {
  // Slice base64 before decoding so extra preview work stays bounded. 解码前截取 Base64，限制额外预览处理量。
  const binary = atob(value.data.slice(0, Math.ceil(limit / 3) * 4));
  return Uint8Array.from(binary.slice(0, limit), (char) => char.charCodeAt(0));
}

export function redisJavaCell(value: RedisBlob): JavaPreview | null {
  if (value.text !== null || !value.data.startsWith("rO0AB")) return null;
  const bytes = previewBytes(value, CELL_LIMIT);
  return bytes.length >= 4 && bytes[3] === 5
    ? javaPreview(bytes, !value.truncated && value.size === bytes.length)
    : null;
}

/** Builds a bounded, read-only view of received bytes; offset skips stream-header detection on later pages. 为已接收字节生成有界只读预览；后续分页不识别流头。 */
export function redisBinaryInfo(value: RedisBlob, offset = 0): RedisBinaryInfo {
  const bytes = previewBytes(value, PREVIEW_LIMIT);
  const limited = value.truncated || value.size > bytes.length;
  const java =
    offset === 0 && bytes.length >= 4 && bytes[0] === 0xac && bytes[1] === 0xed
      ? javaPreview(bytes, !limited && value.size === bytes.length)
      : null;
  const text = new TextDecoder("utf-8")
    .decode(bytes)
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "·");
  return {
    text,
    bytes: bytes.length,
    limited,
    java: java?.java ?? null,
    decoded: java?.decoded ?? null,
  };
}
