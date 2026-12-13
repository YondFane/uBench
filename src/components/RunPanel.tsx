import { useCallback, lazy, Suspense } from "react";
const JavaBuildPanel = lazy(() =>
  import("./JavaBuildPanel").then((module) => ({ default: module.JavaBuildPanel })),
);
const PythonRunPanel = lazy(() =>
  import("./PythonRunPanel").then((module) => ({ default: module.PythonRunPanel })),
);
const FrontendRunPanel = lazy(() =>
  import("./FrontendRunPanel").then((module) => ({ default: module.FrontendRunPanel })),
);
import type { FrontendPackages } from "../lib/useRunCapabilities";
import type { RunTab } from "../lib/run-tabs";
import type { useRunTasks } from "../lib/useRunTasks";
import type { RunDockControls } from "./RunDock";
export function RunPanel({
  tab,
  frontendPackages,
  rescanFrontend,
  scanningFrontend,
  visible,
  register,
  onSelectTask,
  runTasks,
  dock,
}: {
  tab: RunTab;
  frontendPackages?: FrontendPackages | null;
  rescanFrontend: () => void;
  scanningFrontend: boolean;
  visible: boolean;
  dock: RunDockControls;
  onSelectTask: (key: string, taskId: string | null) => void;
  runTasks: ReturnType<typeof useRunTasks>;
  register: (key: string, prepare: (() => Promise<boolean>) | null) => void;
}) {
  const registerClose = useCallback(
    (prepare: (() => Promise<boolean>) | null) => register(tab.key, prepare),
    [register, tab.key],
  );
  const onTaskSelected = useCallback(
    (id: string | null) => onSelectTask(tab.key, id),
    [onSelectTask, tab.key],
  );
  const props = {
    directory: tab.directory,
    onTaskSelected,
    visible,
    embedded: true,
    requestedTask: tab.taskId,
    restartRequest: tab.restartRequest,
    close: () => {},
    registerClose,
    dock,
  };
  return (
    <div className="run-workspace" hidden={!visible}>
      <Suspense fallback={null}>
        {tab.language === "java" ? (
          <JavaBuildPanel {...props} />
        ) : tab.language === "python" ? (
          <PythonRunPanel {...props} />
        ) : (
          <Suspense fallback={null}>
            <FrontendRunPanel
              {...props}
              runTasks={runTasks}
              packages={frontendPackages}
              rescan={rescanFrontend}
              scanning={scanningFrontend}
            />
          </Suspense>
        )}
      </Suspense>
    </div>
  );
}
