import { setTimeout as delay } from "node:timers/promises";
import { createServer } from "vite";

// These SSR fixtures load immutable modules and never need filesystem events.
// 这些 SSR 测试加载固定模块，不需要监听文件系统事件。
export function createTestServer(options = {}) {
  return createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: "custom",
    ...options,
  });
}

export async function waitForPanel(act, ready) {
  const deadline = performance.now() + 10000;
  while (!ready()) {
    if (performance.now() >= deadline) throw new Error(`Panel did not load: ${ready}`);
    await act(async () => delay(10));
  }
}
