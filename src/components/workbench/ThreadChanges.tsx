import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { tx } from "../../lib/i18n";
import { GitPanel } from "../DeferredPanels";
import type { GitPanelHandle } from "../GitPanel";
import { ResourceContext, useOptionalDesk } from "./Bridge";

export type PanelPreview = { revealFiles?: () => void; revealTerminal: () => void };
export type ThreadDiff = {
  diffTarget?: HTMLElement | null;
  gitRef?: RefObject<GitPanelHandle | null>;
  onPreview?: (preview?: PanelPreview) => void;
};

export const ThreadChanges = memo(function ThreadChanges({
  directory,
  revision,
  visible,
  id,
  diffTarget,
  gitRef,
  onPreview,
  expanded,
  onExpandedChange,
  empty,
  onCount,
}: ThreadDiff & {
  directory: string;
  revision: number;
  id: string;
  visible: boolean;
  expanded: boolean;
  onExpandedChange: (value: boolean) => void;
  empty: (plain: boolean) => ReactNode;
  onCount: (count: number) => void;
}) {
  const desk = useOptionalDesk();
  const host = desk?.host;
  const git = host?.threadGit;
  const [visited, setVisited] = useState(visible);
  const changes = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = changes.current;
    if (!visible || !expanded || !diffTarget || !gitRef || !onPreview || !panel) return;
    // In narrow panes a full diff also hides the sidebar. Follow the actual container layout.
    // 窄窗格中的完整差异还会遮住侧栏，按容器的实际布局同步侧栏状态。
    let covered: boolean | undefined;
    const sync = () => {
      const hidden = !panel.getClientRects().length;
      if (hidden === covered) return;
      covered = hidden;
      const close = () => gitRef.current?.closeDiff();
      onPreview({ revealFiles: hidden ? close : undefined, revealTerminal: close });
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(panel);
    return () => {
      observer.disconnect();
      onPreview();
    };
  }, [visible, expanded, diffTarget, gitRef, onPreview]);
  useEffect(() => {
    if (visible) setVisited(true);
  }, [visible]);
  return (
    <div
      ref={changes}
      className={directory ? "tw-git" : "tw-history"}
      id={id}
      hidden={!visible}
      role="tabpanel"
      aria-label={tx("变更文件")}
    >
      {!directory ? (
        <p>{tx("工作目录已失效，请选择其他目录新建会话。")}</p>
      ) : (
        (visible || visited) && (
          <ResourceContext.Provider value={undefined}>
            <GitPanel
              key={directory}
              ref={gitRef}
              changesOnly
              explorer={{ empty, onCount }}
              restrictFiles
              active={visible}
              headerActions={null}
              directory={directory}
              refreshRevision={revision}
              expanded={expanded}
              diffTarget={diffTarget}
              diffVisible={visible}
              onExpandedChange={onExpandedChange}
              onOpenFile={host && ((path, line) => host.openFile(path, line, directory))}
              mac={host?.mac}
              light={git?.light}
              disabled={host?.busy}
              commitDrafts={git?.commitDrafts}
              dirtyFiles={git?.dirtyFiles}
              onBusyChange={git?.onBusyChange}
              beforeMutation={
                git &&
                ((action, checkout) => git.beforeMutation(action, checkout ?? { root: directory }))
              }
              onChanged={() => git?.changed(directory)}
            />
          </ResourceContext.Provider>
        )
      )}
    </div>
  );
});
