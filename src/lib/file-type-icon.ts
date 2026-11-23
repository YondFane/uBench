const specialNames = new Map(
  Object.entries({
    "pom.xml": "maven",
    dockerfile: "docker",
    "compose.yml": "docker",
    "compose.yaml": "docker",
    "docker-compose.yml": "docker",
    "docker-compose.yaml": "docker",
    ".gitignore": "git",
    ".gitattributes": "git",
    ".gitmodules": "git",
    ".env": "config",
    readme: "text",
    license: "text",
    changelog: "text",
  } as const),
);

const extensions = new Map(
  Object.entries({
    java: "java",
    py: "python",
    pyi: "python",
    ts: "typescript",
    tsx: "typescript",
    js: "javascript",
    jsx: "javascript",
    mjs: "javascript",
    cjs: "javascript",
    vue: "vue",
    html: "html",
    htm: "html",
    css: "stylesheet",
    scss: "stylesheet",
    sass: "stylesheet",
    less: "stylesheet",
    md: "markdown",
    markdown: "markdown",
    mdown: "markdown",
    txt: "text",
    log: "text",
    sql: "sql",
    json: "json",
    jsonc: "json",
    yaml: "config",
    yml: "config",
    toml: "config",
    ini: "config",
    properties: "config",
    conf: "config",
    xml: "config",
    sh: "script",
    bash: "script",
    zsh: "script",
    bat: "script",
    cmd: "script",
    ps1: "script",
    png: "image",
    jpg: "image",
    jpeg: "image",
    svg: "image",
    gif: "image",
    webp: "image",
    pdf: "pdf",
    pem: "certificate",
    crt: "certificate",
    cer: "certificate",
    zip: "archive",
  } as const),
);

export function fileIconType(filename: string) {
  const name = filename.toLowerCase();
  const special = specialNames.get(name);
  if (special) return special;
  if (name.startsWith("dockerfile.")) return "docker";
  if (name.startsWith(".env.")) return "config";
  if (name.endsWith(".tar.gz")) return "archive";
  const dot = name.lastIndexOf(".");
  return (dot > 0 ? extensions.get(name.slice(dot + 1)) : undefined) ?? "file";
}
