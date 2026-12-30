import { useSyncExternalStore } from "react";

const prefix = "uterm.desktop.navigation.enabled.v1";
const changed = "ubench-navigation-trust-changed";
const key = (root: string, scope: string) => JSON.stringify([prefix, root, scope]);

function subscribe(notify: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.includes(prefix)) notify();
  };
  window.addEventListener(changed, notify);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(changed, notify);
    window.removeEventListener("storage", onStorage);
  };
}

// Keep older grants limited to the language the user approved.
// 旧版授权仅适用于用户当时批准的语言。
export function navigationTrust(root: string) {
  try {
    const project = localStorage.getItem(key(root, "project"));
    if (project !== null) return project === "true" ? "project" : "revoked";
    const java = localStorage.getItem(key(root, "java")) === "true";
    const python = localStorage.getItem(key(root, "python")) === "true";
    if (java && python) return "project";
    return java ? "java" : python ? "python" : "unknown";
  } catch {
    return "unavailable";
  }
}

export function useNavigationTrust(root: string | null) {
  return useSyncExternalStore(subscribe, () => (root ? navigationTrust(root) : "unknown"));
}

export function setNavigationTrust(root: string, enabled: boolean) {
  localStorage.setItem(key(root, "project"), String(enabled));
  window.dispatchEvent(new window.Event(changed));
}

function projectList() {
  try {
    const roots = new Set<string>();
    for (let i = 0; i < localStorage.length; i++) {
      const name = localStorage.key(i);
      if (!name?.includes(prefix)) continue;
      try {
        const parts = JSON.parse(name);
        if (Array.isArray(parts) && parts[0] === prefix && typeof parts[1] === "string")
          roots.add(parts[1]);
      } catch {
        continue;
      }
    }
    const entries = [...roots].sort().map((root) => [root, navigationTrust(root)]);
    return JSON.stringify(
      entries.filter(([, scope]) => ["project", "java", "python"].includes(scope)),
    );
  } catch {
    return null;
  }
}

export function useTrustedProjects(): [string, string][] | null {
  const list = useSyncExternalStore(subscribe, projectList);
  return list === null ? null : JSON.parse(list);
}
