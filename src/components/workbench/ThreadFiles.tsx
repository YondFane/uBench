import { useDesk } from "./Bridge";
import { useActions } from "./Common";
import { ThreadExplorer } from "./ThreadExplorer";
import { FileWorkspace, type FileWorkspaceProps } from "./ThreadReader";
export function ThreadFiles(props: FileWorkspaceProps) {
  const { host } = useDesk();
  const { copy } = useActions();
  return (
    <FileWorkspace
      {...props}
      Explorer={ThreadExplorer}
      mac={host.mac}
      openFile={host.openFile}
      copy={copy}
    />
  );
}
