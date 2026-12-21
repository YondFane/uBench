import { useEffect, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { localizeMessage, tx } from "../../lib/i18n";
import { capacityReading, usagePercent, type Resources } from "../../lib/task-usage";
import { Icon } from "./Icons";

type Readings = Omit<Resources, "cpu"> & { cpu: number | null };

export function ResourceReadings({ directory }: { directory: string }) {
  const [sample, show] = useState<Readings | null>(null);
  const [error, fail] = useState("");
  useEffect(() => {
    if (!isTauri()) return;
    let previous: Resources["cpu"] = null;
    let timer: ReturnType<typeof setTimeout>;
    let disposed = false,
      busy = false;
    async function poll() {
      clearTimeout(timer);
      if (document.hidden) {
        previous = null;
        return;
      }
      if (disposed || busy) return;
      busy = true;
      try {
        const data = await invoke<Resources>("workbench_resources", {
          directory: directory || null,
        });
        if (disposed || document.hidden) return;
        show({ cpu: usagePercent(data.cpu, previous), memory: data.memory, disk: data.disk });
        previous = data.cpu;
        fail("");
      } catch (reason) {
        previous = null;
        if (!disposed) {
          fail(localizeMessage(reason));
          show(null);
        }
      } finally {
        busy = false;
        if (!disposed && !document.hidden) timer = setTimeout(poll, 2000);
      }
    }
    void poll();
    document.addEventListener("visibilitychange", poll);
    return () => {
      disposed = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [directory]);
  const cpu = sample?.cpu == null ? "—" : sample.cpu + "%";
  const readings = [
    ["cpu", "CPU", null],
    ["ram", tx("内存"), capacityReading(sample?.memory ?? null)],
    ["disk", tx("磁盘可用"), capacityReading(sample?.disk ?? null, true)],
  ] as const;
  return (
    <div className="wb-readings" role="group" aria-label={tx("工作区资源")}>
      {readings.map(([icon, label, capacity]) => {
        const value = icon === "cpu" ? cpu : (capacity?.value ?? "—");
        const unit = " GB";
        const full = label + " " + (capacity ? value + " / " + capacity.total + unit : value);
        return (
          <span
            key={icon}
            role="img"
            aria-label={full}
            title={full + "\n" + (error || tx("CPU 和内存为整机占用，磁盘按当前目录所在卷计算。"))}
          >
            <Icon name={icon} size={14} />
            <span className="wb-metric-name">{label}</span>
            <span>
              {value}
              {capacity && (
                <>
                  <span className="wb-total"> / {capacity.total}</span>
                  {unit}
                </>
              )}
            </span>
          </span>
        );
      })}
    </div>
  );
}
