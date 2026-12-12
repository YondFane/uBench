type Chunk = { fileName: string; imports: readonly string[]; isEntry: boolean };

export function panelRetryScopes(chunks: Chunk[], panels: Chunk[]) {
  const graph = new Map(chunks.map((chunk) => [chunk.fileName, chunk.imports]));
  const startup = new Set(chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
  for (const file of startup) {
    for (const child of graph.get(file) ?? []) startup.add(child);
  }

  // Only remap lazy imports. The main app, React and their shared state must stay singletons.
  // 只改写延迟加载的依赖，确保应用入口、React 和共享状态始终使用同一实例。
  const lazy = new Set(panels.map((chunk) => chunk.fileName));
  const scopes: Record<string, Record<string, string>> = {};
  for (const file of lazy) {
    const children = (graph.get(file) ?? []).filter(
      (name) => graph.has(name) && !startup.has(name),
    );
    if (!children.length) continue;
    for (const child of children) lazy.add(child);
    for (let attempt = 1; attempt <= 3; attempt++) {
      const suffix = "?retry=" + attempt;
      scopes["/" + file + suffix] = Object.fromEntries(
        children.map((name) => ["/" + name, "/" + name + suffix]),
      );
    }
  }
  return scopes;
}
