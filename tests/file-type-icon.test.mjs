import test from "node:test";
import assert from "node:assert/strict";
import { fileIconType } from "../src/lib/file-type-icon.ts";

test("file icons match known names and compound suffixes before ordinary extensions", () => {
  const examples = {
    "POM.XML": "maven",
    "settings.xml": "config",
    Dockerfile: "docker",
    "Dockerfile.dev": "docker",
    "Dockerfile.py": "docker",
    "docker-compose.yaml": "docker",
    "compose.yml": "docker",
    ".gitignore": "git",
    ".gitattributes": "git",
    ".gitmodules": "git",
    ".env": "config",
    ".env.development.JSON": "config",
    "快照.TAR.GZ": "archive",
    "index.d.ts": "typescript",
    "bundle.zip": "archive",
    README: "text",
    LICENSE: "text",
    Makefile: "file",
    ".cache": "file",
    ".sql": "file",
    "example.": "file",
    "example.constructor": "file",
    "pre\\.env": "file",
  };
  for (const [filename, expected] of Object.entries(examples)) {
    assert.equal(fileIconType(filename), expected, filename);
  }
});

test("file icons distinguish the common languages and document types", () => {
  const examples = {
    "Service.java": "java",
    "ServiceInterface.java": "java",
    "main.py": "python",
    "types.pyi": "python",
    "View.tsx": "typescript",
    "module.cjs": "javascript",
    "App.vue": "vue",
    "index.html": "html",
    "styles.scss": "stylesheet",
    "README.MD": "markdown",
    "server.log": "text",
    "迁移.sql": "sql",
    "package.json": "json",
    "application-test.yml": "config",
    "start-app-utf8.bat": "script",
    "diagram.SVG": "image",
    "设计.pdf": "pdf",
    "wx.pem": "certificate",
  };
  for (const [filename, expected] of Object.entries(examples)) {
    assert.equal(fileIconType(filename), expected, filename);
  }
});
