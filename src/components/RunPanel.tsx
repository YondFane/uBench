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
import type { RunTab } from "../lib/run-tabs";
export function RunPanel({
  tab,
  visible,
  register,
  onSelectTask,
}: {
  tab: RunTab;
  visible: boolean;
  onSelectTask: (key: string, taskId: string | null) => void;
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
  };
  return (
    <div
      className="run-workspace"
      hidden={!visible}
      role="tabpanel"
      id={`run-content-${tab.key}`}
      aria-labelledby={`run-tab-${tab.key}`}
    >
      <Suspense fallback={null}>
        {tab.language === "java" ? (
          <JavaBuildPanel {...props} />
        ) : tab.language === "python" ? (
          <PythonRunPanel {...props} />
        ) : (
          <Suspense fallback={null}>
            <FrontendRunPanel {...props} />
          </Suspense>
        )}
      </Suspense>
    </div>
  );
}
