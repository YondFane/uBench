import { Suspense, lazy, useEffect, useState } from "react";
import type { AiPage } from "../../lib/workbench/types";
import { tx } from "../../lib/i18n";
import { useDesk } from "./Bridge";
import { TaskCenter, Parallel } from "./Tasks";

const views = {
  tasks: TaskCenter,
  parallel: Parallel,
  checks: lazy(() => import("./Checks")),
  diagnosis: lazy(() => import("./Diagnosis")),
  memory: lazy(() => import("./Memory")),
  tools: lazy(() => import("./Tools")),
  review: lazy(() => import("./Review")),
  delivery: lazy(() => import("./Delivery")),
};

export default function Desk() {
  const { page } = useDesk();
  const [opened, setOpened] = useState<AiPage[]>([page]);
  useEffect(() => {
    setOpened((prev) => (prev.includes(page) ? prev : [...prev, page]));
  }, [page]);
  return (
    <>
      {(opened.includes(page) ? opened : [...opened, page]).map((id) => {
        const View = views[id];
        return (
          <div key={id} className={`wb-page wb-page-${id}`} hidden={page !== id}>
            <Suspense fallback={<span role="status">{tx("正在加载…")}</span>}>
              <View />
            </Suspense>
          </div>
        );
      })}
    </>
  );
}
