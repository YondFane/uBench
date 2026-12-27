import { memo, useEffect, useState, type ReactNode, type Ref } from "react";
import { tx } from "../../lib/i18n";
import { GitPanel } from "../DeferredPanels";
import type { GitPanelHandle } from "../GitPanel";
import { ResourceContext, useOptionalDesk } from "./Bridge";

export type ThreadDiff = {
  diffTarget?: HTMLElement | null;
  gitRef?: Ref<GitPanelHandle>;
};

export const ThreadChanges = memo(function ThreadChanges({
  directory,
  revision,
  visible,
  id,
  diffTarget,
  gitRef,
  empty,
  onCount,
}: ThreadDiff & {
  directory: string;
  revision: number;
  id: string;
  visible: boolean;
  empty: (plain: boolean) => ReactNode;
  onCount: (count: number) => void;
}) {
  const desk = useOptionalDesk();
  const host = desk?.host;
  const git = host?.threadGit;
  const [visited, setVisited] = useState(visible);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (visible) setVisited(true);
  }, [visible]);
  return (
    <div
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
              onExpandedChange={setExpanded}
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
