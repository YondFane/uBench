import type { Frame } from "./types.ts";
import { redact } from "./context.ts";
export function compactFrames(
  frames: Frame[],
  max = 12000,
  partial: ReadonlySet<Frame["stream"]> = new Set(),
) {
  // A secret can cross IPC packets or be interrupted by the other stream.
  // 敏感内容可能跨越多个 IPC 数据包，也可能与另一条流的输出交错。
  const clean = new Map<Frame, string>();
  for (const stream of ["stdout", "stderr"] as const) {
    const chunks = frames.filter((frame) => frame.stream === stream);
    const last = chunks.at(-1);
    if (!last) continue;
    const raw = chunks.map((f) => f.text).join("");
    // Never reveal the suffix of a credential whose key has rolled out of the buffer.
    // 凭据名称滚出缓冲区后，不能泄露剩余的值。
    const boundary = partial.has(stream) ? raw.indexOf("\n") + 1 : 0;
    if (partial.has(stream) && !boundary) continue;
    const sanitized = redact(raw.slice(boundary));
    if (sanitized === raw) {
      for (const chunk of chunks) clean.set(chunk, chunk.text);
    } else {
      // Preserve timestamps when masks are self-contained, otherwise replay the sanitized stream once.
      // 单帧内能完成脱敏时保留时间戳，跨帧时将脱敏后的流一次性回放。
      const masked = chunks.map((f) => redact(f.text));
      if (masked.join("") === sanitized) chunks.forEach((chunk, i) => clean.set(chunk, masked[i]));
      else clean.set(last, sanitized);
    }
  }
  const result: Frame[] = [];
  let remaining = max;
  for (let i = frames.length - 1; i >= 0 && remaining > 0 && result.length < 160; i--) {
    const frame = frames[i];
    const text = clean.get(frame)?.slice(-remaining);
    if (!text) continue;
    result.unshift({ ...frame, text });
    remaining -= text.length;
  }
  return result;
}
