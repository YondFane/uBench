import { useEffect } from "react";
import { createRoot } from "react-dom/client";
import { mockIPC } from "@tauri-apps/api/mocks";
import { isTauri } from "@tauri-apps/api/core";
import { FileEditor, UnsavedDialog } from "../src/components/FileEditor";
import { useFileDocument } from "../src/lib/useFileDocument";
import { SettingsProvider, useSettings } from "../src/lib/SettingsContext";
import { defaults, settingsKey } from "../src/lib/settings";
import { tx } from "../src/lib/i18n";
import "../src/styles.css";

const samples: Record<string, string> = {
  "application.yml": `# Service configuration / 服务配置
server:
  port: 8080
  address: "127.0.0.1"
spring:
  application:
    name: "uTerm 中文项目"
  datasource:
    url: "jdbc:postgresql://127.0.0.1:5432/uterm?applicationName=workspace&connectTimeout=10&socketTimeout=30&options=-c%20statement_timeout%3D5000"
    enabled: true
`,
  "APP.PROPERTIES": `# Application settings / 应用设置
server.port=8080
spring.application.name=uTerm 中文项目
message=Hello \\u4e16\\u754c
service.endpoint=https://example.invalid/api/workspaces/uterm/projects/configuration?locale=zh-CN&include=properties,metadata,descriptions&limit=200
multiline=first \\
  second
`,
  "src/WORKSPACE.TS": `// Workspace / 工作区
interface Workspace {
  name: string;
  active: boolean;
}

export function describe(workspace: Workspace): string {
  const label = "中文项目 / uTerm workspace";
  if (workspace.active) {
    return label + ": " + workspace.name + " — a deliberately long line to check horizontal scrolling without changing the source or breaking code alignment";
  }
  return "Inactive";
}
`,
  "portal-service/src/main/java/com/core/PortalUser.java": `package com.core;

import com.fasterxml.jackson.annotation.JsonSetter;
import com.fasterxml.jackson.databind.JsonNode;
import io.swagger.annotations.ApiModel;
import io.swagger.annotations.ApiModelProperty;
import lombok.Data;

import java.io.Serializable;

@Data
@ApiModel(description = "门户用户")
public class PortalUser implements Serializable {
    private static final long serialVersionUID = 1024L;

    @ApiModelProperty(value = "用户 ID")
    private Integer userId;

    /** Mobile number for lookup. 手机号码，用于查找已有成员。 */
    @ApiModelProperty(value = "手机号")
    private String mobileNumber;

    @ApiModelProperty(value = "用户名")
    private String username;

    // Accept both numbers and strings. 兼容数字和字符串两种输入格式。
    @JsonSetter("mobileNumber")
    public void setMobileNumber(JsonNode value) {
        this.mobileNumber = value == null ? null : value.textValue();
    }
}`,
  "plain.unknown": "Plain text\n  Keep wrapping for prose and unknown file types.\n",
};
if (!localStorage.getItem(settingsKey))
  localStorage.setItem(settingsKey, JSON.stringify({ ...defaults, language: "en" }));
const versions = new Map<string, number>();
const reply = (command: string, args: Record<string, unknown>) => {
  if (command === "git_branch") return "release";
  if (command === "git_file_status")
    return {
      root: "/file-code-qa",
      truncated: false,
      changes: [
        {
          path: Object.keys(samples).find((name) => name.endsWith(".java")),
          index: "M",
          working: "M",
          original: null,
        },
      ].filter((item) => !args.path || item.path === args.path),
    };
  if (command === "git_line_blame")
    return {
      ranges: [{ start: 1, count: 32, commit: "2345abc" }],
      commits: {
        "2345abc": {
          author: "Lin",
          timestamp: new Date(Date.now() - 172800000).toISOString(),
          subject: "Handle phone numbers / 兼容手机号格式",
        },
      },
    };
  if (command === "git_diff")
    return {
      text:
        '@@ -20,2 +20,2 @@\n @ApiModelProperty(value = "手机号")\n-    private String ' +
        (args.mode === "working" ? "phone" : "phoneNumber") +
        ";\n+    private String mobileNumber;\n",
      truncated: false,
      full_file: true,
    };
  if (command === "file_read") {
    const path = String(args.path);
    return {
      kind: "text",
      text: samples[path],
      version: String(versions.get(path) ?? 1),
      line_ending: "\n",
      bom: false,
      readonly: false,
      notice: null,
    };
  }
  if (command === "file_save") {
    const path = String(args.path);
    samples[path] = String(args.text);
    const version = (versions.get(path) ?? 1) + 1;
    versions.set(path, version);
    return String(version);
  }
  return null;
};
Object.assign(globalThis, { __fileCodeQaReply: reply });
if (!isTauri()) {
  mockIPC(reply);
  Object.assign(globalThis, { isTauri: true });
}

function Preview() {
  const editor = useFileDocument();
  const { settings, save } = useSettings();
  useEffect(() => {
    void editor.open("/file-code-qa", "application.yml");
  }, []);
  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh" }}>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, padding: 8 }}>
        <select
          aria-label="QA file"
          onChange={(event) => void editor.open("/file-code-qa", event.target.value)}
        >
          {Object.keys(samples).map((path) => (
            <option key={path}>{path}</option>
          ))}
        </select>
        <select
          aria-label="QA theme"
          value={settings.interfaceTheme}
          onChange={(event) =>
            save(
              { ...settings, interfaceTheme: event.target.value as typeof settings.interfaceTheme },
              false,
            )
          }
        >
          {(["black", "sand", "ocean", "moss", "paper", "sky"] as const).map((theme) => (
            <option key={theme}>{theme}</option>
          ))}
        </select>
        <button
          onClick={() =>
            save({ ...settings, language: settings.language === "en" ? "zh-Hans" : "en" }, false)
          }
        >
          English / 中文
        </button>
        <button
          onClick={() =>
            save(
              { ...settings, appearance: settings.appearance === "dark" ? "light" : "dark" },
              false,
            )
          }
        >
          Light / Dark
        </button>
        <span>{tx("文件语言")}</span>
      </div>
      <div style={{ position: "relative", flex: 1, minHeight: 0 }}>
        <FileEditor editor={editor} projectDirectory="/file-code-qa" />
      </div>
      <UnsavedDialog editor={editor} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  <SettingsProvider>
    <Preview />
  </SettingsProvider>,
);
