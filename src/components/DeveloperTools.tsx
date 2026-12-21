import { useEffect, useRef, useState, useLayoutEffect } from "react";
import { ServiceWorkspace } from "./ServiceWorkspace";
import { LogCenter } from "./LogCenter";
import { useServiceLibrary } from "../lib/service-runtime";
import type { Service } from "../lib/service-groups";
import type { useRunTasks } from "../lib/useRunTasks";
import type { Workspace } from "../lib/workspace";
import type { OpenFile } from "../lib/file-document";
import { displayLocalPath } from "../lib/file-target";
import { tx } from "../lib/i18n";
import { useUiLanguage } from "../lib/useUiLanguage";
import { useDialogBackdrop } from "../lib/useDialogBackdrop";
import { ToolbarIcon } from "./SidebarIcon";
import { ApiWorkspace } from "./ApiWorkspace";
import "./developer-tools.css";

export type ToolPage = "api" | "services" | "logs";
interface Props {
  page: ToolPage | null;
  logRequest?: { scope: string; group?: string; service?: string; trace?: string };
  addressRequest?: { url: string };
  embedded?: boolean;
  suspended?: boolean;
  close: () => void;
  directory?: string;
  file: OpenFile | null;
  switchPage: (page: ToolPage) => void;
  runTasks: ReturnType<typeof useRunTasks>;
  workspace: Workspace | null;
  configure: (service: Service) => void;
  source: (root: string, path: string, line: number) => void;
}

function ServiceTools({
  page,
  logRequest,
  switchPage,
  workspace,
  runTasks,
  directory,
  configure,
  source,
  request,
}: Props & { request: (value: { url: string }) => void }) {
  const library = useServiceLibrary(workspace?.selectedWorkspace ?? "local");
  const [filter, setFilter] = useState<{ group?: string; service?: string; trace?: string }>();
  const scope = workspace?.selectedWorkspace ?? "local";
  useLayoutEffect(() => {
    if (logRequest?.scope === scope) setFilter(logRequest);
  }, [logRequest, scope]);
  return (
    <>
      <ServiceWorkspace
        active={page === "services"}
        directory={directory}
        library={library}
        runTasks={runTasks}
        workspace={workspace}
        configure={configure}
        openUrl={(url) => {
          request({ url });
          switchPage("api");
        }}
        logs={(group, service) => {
          setFilter({ group, service });
          switchPage("logs");
        }}
      />
      <LogCenter
        active={page === "logs"}
        workspace={workspace}
        runTasks={runTasks}
        book={library.snapshot}
        filter={filter}
        source={source}
        openUrl={(url) => {
          request({ url });
          switchPage("api");
        }}
      />
    </>
  );
}

export function DeveloperTools(props: Props) {
  const { page, close, directory, file, switchPage } = props;
  const [address, setAddress] = useState<{ url: string }>();
  const { addressRequest } = props;
  useLayoutEffect(() => {
    if (addressRequest) setAddress(addressRequest);
  }, [addressRequest]);
  useUiLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const backdrop = useDialogBackdrop(close);
  const active = !!page && !props.suspended;
  useEffect(() => {
    const panel = dialog.current;
    if (!panel || !active) return;
    if (!panel.open) {
      if (props.embedded) panel.show();
      else panel.showModal();
    }
    panel.querySelector<HTMLButtonElement>('header button[aria-pressed="true"]')?.focus();
    return () => {
      if (panel.open) panel.close();
    };
  }, [active, props.embedded]);
  return (
    <dialog
      className="developer-tools"
      data-embedded={props.embedded || undefined}
      onKeyDown={(e) => {
        if (props.embedded && e.key === "Escape" && !e.defaultPrevented) {
          e.preventDefault();
          close();
        }
      }}
      ref={dialog}
      {...backdrop}
      aria-label={tx("开发工具")}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <div className="flow-tabs">
          <button onClick={() => switchPage("api")} aria-pressed={page === "api"}>
            <ToolbarIcon name="api" />
            {tx("API 调试")}
          </button>
          <button onClick={() => switchPage("services")} aria-pressed={page === "services"}>
            <ToolbarIcon name="services" />
            {tx("服务组")}
          </button>
          <button onClick={() => switchPage("logs")} aria-pressed={page === "logs"}>
            <ToolbarIcon name="logs" />
            {tx("聚合日志")}
          </button>
        </div>
        {directory && (
          <span className="flow-root" title={displayLocalPath(directory)}>
            {displayLocalPath(directory).split(/[\\/]/).at(-1)}
          </span>
        )}
        <button type="button" className="dialog-close" aria-label={tx("关闭")} onClick={close}>
          <ToolbarIcon name="close" plain />
        </button>
      </header>
      <ApiWorkspace directory={directory} file={file} active={page === "api"} address={address} />
      <ServiceTools
        {...props}
        key={props.workspace?.selectedWorkspace ?? "local"}
        request={setAddress}
      />
    </dialog>
  );
}
