import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { javaError, type JavaComponentsStatus } from "./java-build";

type ComponentAction = "install" | "import" | "cancel";

export function useJavaComponents(navigation = false, changed?: () => void, onIdle?: () => void) {
  const componentCommand = navigation ? "navigation_components" : "java_components";
  const [componentStatus, setComponentStatus] = useState<JavaComponentsStatus | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [progress, setProgress] = useState<{ id: string; received: number; total: number } | null>(
    null,
  );
  const mounted = useRef(true);
  const statusRequestVersion = useRef(0);
  // Cancellation can finish before installation; keep controls busy until both replies settle.
  // 取消请求可能比安装先完成，需要等待两个响应都结束后再解除控件忙态。
  const pendingOperations = useRef(0);
  const cancelled = useRef(false);
  const [cancelling, setCancelling] = useState(false);
  const onComponentsChanged = useRef(changed);
  onComponentsChanged.current = changed;
  async function refreshStatus(clearError = false) {
    const request = ++statusRequestVersion.current;
    if (clearError) setError("");
    try {
      const next = await invoke<JavaComponentsStatus>(componentCommand, {
        action: "status",
        id: null,
      });
      if (mounted.current && request === statusRequestVersion.current) setComponentStatus(next);
    } catch (reason) {
      if (mounted.current && request === statusRequestVersion.current) setError(javaError(reason));
    }
  }
  useEffect(() => {
    mounted.current = true;
    let disposed = false;
    const stops: (() => void)[] = [];
    void refreshStatus();
    for (const promise of [
      listen<{ id: string; received: number; total: number }>(
        "java-component-progress",
        (event) => {
          if (!disposed && navigation === ["jdtls", "pyright"].includes(event.payload.id))
            setProgress(event.payload);
        },
      ),
      listen("java-components-changed", () => {
        if (!disposed) {
          void refreshStatus();
          if (!pendingOperations.current) onIdle?.();
          onComponentsChanged.current?.();
        }
      }),
    ])
      void promise
        .then((stop) => (disposed ? stop() : stops.push(stop)))
        .catch((reason) => {
          if (!disposed) setError(javaError(reason));
        });
    return () => {
      disposed = true;
      mounted.current = false;
      statusRequestVersion.current++;
      stops.forEach((stop) => stop());
    };
  }, []);
  async function runComponentAction(action: ComponentAction, id?: string) {
    if (action === "cancel" ? cancelled.current : pendingOperations.current) return;
    cancelled.current = action === "cancel";
    setCancelling(cancelled.current);
    pendingOperations.current++;
    statusRequestVersion.current++;
    setBusy(true);
    setError("");
    if (action !== "cancel") setProgress(null);
    try {
      const result = await invoke<JavaComponentsStatus>(componentCommand, {
        action,
        id: id ?? null,
      });
      if (mounted.current && action !== "cancel" && !result.picker_cancelled) {
        onComponentsChanged.current?.();
        if (!cancelled.current) return result;
      }
    } catch (reason) {
      if (mounted.current) setError(javaError(reason));
    } finally {
      pendingOperations.current--;
      if (mounted.current) {
        setBusy(pendingOperations.current > 0);
        if (!pendingOperations.current) {
          cancelled.current = false;
          setCancelling(false);
        }
        // An action reply may already be stale after another action; read a versioned snapshot.
        // 另一操作可能已使当前响应过期，因此重新读取带请求版本校验的状态快照。
        void refreshStatus();
        if (action !== "cancel") onIdle?.();
      }
    }
  }
  const installationPending = busy || componentStatus?.busy === true;
  return {
    componentStatus,
    busy,
    cancelling,
    error,
    setError,
    progress,
    refreshStatus,
    runComponentAction,
    installationPending,
  };
}
