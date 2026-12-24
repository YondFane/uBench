import { tx } from "../i18n.ts";
import type { ActivityKind } from "./types.ts";

export const activityLabel = (kind: ActivityKind) =>
  ({
    started: tx("进程已启动"),
    session: tx("会话已建立"),
    turn: tx("已开始本轮请求"),
    thinking: tx("思考中"),
    input: tx("等待输入"),
    plan: tx("计划已更新"),
    command: tx("正在执行命令"),
    commandDone: tx("命令已结束"),
    files: tx("正在修改文件"),
    filesDone: tx("文件修改完成"),
    tool: tx("正在调用工具"),
    toolDone: tx("工具调用已结束"),
    message: tx("收到回复"),
    itemFailed: tx("操作未成功"),
    failed: tx("本轮请求失败"),
    warning: tx("收到诊断信息"),
    complete: tx("本轮请求结束"),
  })[kind];
