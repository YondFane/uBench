import { javaError } from "./java-build.ts";
import { tx } from "./i18n.ts";

export function frontendError(reason: unknown) {
  const text = String(reason);
  if (text.includes("FRONTEND_NODE_INVALID")) return tx("请选择可执行的 node 或 node.exe 文件。");
  if (text.includes("FRONTEND_OUTSIDE_PROJECT"))
    return tx("工作目录必须位于当前项目内，不能经过链接目录。");
  if (text.includes("FRONTEND_PACKAGE_INVALID"))
    return tx("无法解析 package.json，请检查文件格式。");
  if (text.includes("FRONTEND_PACKAGE_MISSING"))
    return tx("当前目录未找到 package.json，请选择前端项目目录。");
  if (text.includes("FRONTEND_MANAGER_MISSING")) return tx("未找到包管理器，请安装后重启 uBench。");
  if (text.includes("FRONTEND_PROJECT_INVALID")) return tx("前端项目路径无效，请检查项目目录。");
  if (text.includes("FRONTEND_START_FAILED")) return tx("前端任务启动失败，请检查运行环境后重试。");
  if (text.includes("FRONTEND_SCRIPT_INVALID")) return tx("运行脚本无效，请重新打开项目。");
  return javaError(reason);
}
