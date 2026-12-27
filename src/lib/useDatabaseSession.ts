import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  databaseError,
  databaseStatus,
  type DatabaseConfig,
  type DatabaseResult,
} from "./database";

export interface ActiveQuery {
  tab: number;
  command: string;
  index: number;
  count: number;
  start: number;
}

export function useDatabaseSession({
  config,
  initialPassword,
  hasDrafts,
  onExpired,
  onCatalog,
  onClear,
}: {
  config: DatabaseConfig;
  initialPassword: string;
  hasDrafts: boolean;
  onExpired: () => void;
  onCatalog: (result: DatabaseResult) => void;
  onClear: () => void;
}) {
  const [handle, setHandle] = useState<string | null>(null);
  const current = useRef<string | null>(null);
  const mounted = useRef(true);
  const [password, setPassword] = useState(initialPassword);
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const cancelled = useRef(false);
  const [pending, setPending] = useState(false);
  const [writable, setWritable] = useState(false);
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [transactionView, setTransactionView] = useState(false);
  const [querying, setQuerying] = useState<ActiveQuery | null>(null);
  useEffect(() => {
    if (initialPassword) setPassword(initialPassword);
  }, [initialPassword]);
  useEffect(() => {
    databaseStatus(config.id, { connected: !!handle, busy, dirty: hasDrafts || pending });
    void invoke("database_guard", { id: config.id, dirty: hasDrafts }).catch((reason) =>
      setError(databaseError(reason)),
    );
  }, [config.id, handle, busy, hasDrafts, pending]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (current.current)
        void invoke("database_disconnect", { handle: current.current, discard: true }).catch(
          () => {},
        );
      void invoke("database_guard", { id: config.id, dirty: false }).catch(() => {});
      databaseStatus(config.id, { connected: false, busy: false, dirty: false });
    };
  }, []);
  async function run(action: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    cancelled.current = false;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (reason) {
      if (mounted.current) setError(databaseError(cancelled.current ? "DB_CANCELLED" : reason));
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function request(value: Record<string, unknown>): Promise<DatabaseResult> {
    if (!current.current) throw new Error("DB_DISCONNECTED");
    const requestedHandle = current.current;
    const transaction =
      writable && ["query", "table", "preview", "apply", "explain"].includes(String(value.op));
    try {
      const result = await invoke<DatabaseResult>("database_request", {
        handle: requestedHandle,
        request: value,
      });
      if (!mounted.current || current.current !== requestedHandle) throw new Error("DB_CANCELLED");
      if (transaction) setPending(value.op === "apply" || (result.pending ?? true));
      if (value.op === "commit" || value.op === "rollback") setPending(false);
      return result;
    } catch (reason) {
      if (!mounted.current || current.current !== requestedHandle) throw reason;
      if (String(reason).includes("DB_PRODUCTION_EXPIRED")) onExpired();
      if (transaction && !String(reason).includes("DB_PRODUCTION_")) setPending(true);
      if (/DB_(TIMEOUT|DISCONNECTED|WRITE_UNKNOWN)/.test(String(reason))) {
        try {
          await invoke("database_disconnect", { handle: requestedHandle, discard: true });
        } finally {
          if (mounted.current && current.current === requestedHandle) {
            clearConnection();
          }
        }
      }
      throw reason;
    }
  }
  function clearConnection() {
    current.current = null;
    setHandle(null);
    setPending(false);
    setWritable(false);
    setTransactionView(false);
    onClear();
  }
  async function connect() {
    const result = await invoke<{ handle: string; info: { version: string } }>("database_connect", {
      config,
      password: password || null,
    });
    if (!mounted.current) {
      await invoke("database_disconnect", { handle: result.handle, discard: true });
      return;
    }
    current.current = result.handle;
    setHandle(result.handle);
    setInfo(result.info.version);
    setPassword("");
    setWritable(false);
    setPending(false);
    onCatalog(await request({ op: "browse", view: "catalogs" }));
  }
  async function disconnect(discard: boolean) {
    if (current.current) await invoke("database_disconnect", { handle: current.current, discard });
    clearConnection();
  }
  async function setMode(enabled: boolean, confirmation?: string, purpose?: string) {
    const value = await request({ op: "writable", enabled, confirmation, purpose });
    setWritable(enabled);
    return value;
  }
  function cancelQuery() {
    if (!querying || cancelled.current || !current.current) return;
    cancelled.current = true;
    void disconnect(true)
      .then(() => setError(databaseError("DB_CANCELLED")))
      .catch((reason) => {
        cancelled.current = false;
        setError(databaseError(reason));
      });
  }

  return {
    handle,
    password,
    setPassword,
    busy,
    pending,
    writable,
    error,
    setError,
    info,
    querying,
    setQuerying,
    transactionView,
    setTransactionView,
    run,
    request,
    connect,
    disconnect,
    cancelQuery,
    setMode,
    isCancelled: () => cancelled.current,
  };
}
