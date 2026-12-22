import { memo, useEffect, useRef, useState } from "react";
import { localizeMessage, tx } from "../../lib/i18n";
import { redact } from "../../lib/workbench/context";
import type { ProjectStore } from "../../lib/workbench/store";
import type { GitReview, Task } from "../../lib/workbench/types";
import { useDesk } from "./Bridge";
import { Btn, Field, Sheet } from "./Common";
import { Icon } from "./Icons";

type Preview = Awaited<ReturnType<ProjectStore["previewManual"]>>;
type Decision = { task: Task; snapshot: GitReview; finish: boolean };

export const MergePatch = memo(function MergePatch({ patch }: { patch: string }) {
  // Keep the full large diff selectable without mounting a node per line.
  // 大差异保留全文供复制，避免逐行创建大量节点。
  const lines = patch.split("\n", 2501);
  return (
    <pre className="wb-output wb-patch wb-delivery-patch" tabIndex={0}>
      {lines.length > 2500
        ? patch
        : lines.map((line, index) => (
            <span
              key={index}
              className={line.startsWith("+") ? "wb-green" : line.startsWith("-") ? "wb-red" : ""}
            >
              {index ? "\n" : ""}
              {line}
            </span>
          ))}
    </pre>
  );
});

export function useDelivery(task?: Task, snapshot?: GitReview) {
  const { store, host, go, page } = useDesk();
  const [decision, setDecision] = useState<Decision>();
  const [preview, setPreview] = useState<Preview>();
  const [message, write] = useState("");
  const [error, fail] = useState("");
  const [busy, working] = useState(false);
  const current = useRef({ host, task, page });
  current.current = { host, task, page };
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, [store]);

  const open = (finish = false) => {
    if (!task || !snapshot || busy || decision) return;
    fail("");
    setPreview(undefined);
    write(redact(task.goal.split("\n")[0]).trim().slice(0, 120));
    setDecision({ task, snapshot, finish });
  };
  useEffect(() => {
    if (!decision || decision.finish) return;
    let cancelled = false;
    void store
      .previewManual(decision.task, decision.snapshot.token, store.flowOptions)
      .then((value) => {
        if (!cancelled) setPreview(value);
      })
      .catch((reason) => {
        if (!cancelled) fail(localizeMessage(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [decision, store]);

  const close = () => {
    setDecision(undefined);
    setPreview(undefined);
  };
  const submit = async () => {
    if (busy || !decision || (!decision.finish && !preview)) return;
    const { id } = decision.task;
    const active = () =>
      alive.current &&
      current.current.host.active &&
      current.current.host.directory === store.directory &&
      current.current.task?.id === id &&
      current.current.page === page;
    working(true);
    try {
      if (!active() || task !== decision.task || snapshot?.token !== decision.snapshot.token)
        throw Error(tx("变更已更新，请重新审查。"));
      if (decision.finish) {
        await store.finishOnly(task, snapshot.token, message);
        close();
        host.changed();
        store.tell(tx("已结束任务，保留任务分支。"));
        return;
      }
      close();
      const apply = await preview!.confirm(message, host.platform);
      if (!active() || current.current.host.busy) throw Error(tx("请在任务中心确认合入。"));
      current.current.host.protect(async () => {
        try {
          if (!active()) throw Error(tx("上下文已改变。请重新确认。"));
          const { verification } = await apply();
          void verification.catch(store.showError);
        } catch (reason) {
          store.showError(reason);
        }
      });
    } catch (reason) {
      if (decision.finish && alive.current) fail(localizeMessage(reason));
      else store.showError(reason);
    } finally {
      working(false);
    }
  };
  const stale =
    !!decision && (task !== decision.task || snapshot?.token !== decision.snapshot.token);
  const finish = decision?.finish;
  const pending = !!decision?.snapshot.pending.length;
  const notice = stale ? tx("变更已更新，请重新审查。") : error;
  const dialog = decision && (
    <Sheet
      wide={!finish}
      title={finish ? tx("仅确认完成") : tx("人工确认合入")}
      subtitle={decision.task.goal.split("\n")[0]}
      busy={busy}
      close={close}
      footer={
        <>
          <Btn data-autofocus disabled={busy} onClick={close}>
            {tx("取消")}
          </Btn>
          <span className="wb-fill" />
          {notice && page !== "review" && (
            <Btn
              icon="review"
              onClick={() => {
                close();
                go("review", decision.task.id);
              }}
            >
              {tx("审查变更")}
            </Btn>
          )}
          <Btn
            icon={finish ? "check" : "branches"}
            tone="primary"
            disabled={
              busy ||
              host.busy ||
              !!notice ||
              (!finish && !preview) ||
              ((!finish || pending) && !message.trim())
            }
            onClick={() => void submit()}
          >
            {finish ? tx("仅确认完成") : tx("确认并合入")}
          </Btn>
        </>
      }
    >
      <div className="wb-row wb-wrap wb-delivery-branches">
        <Icon name="branches" />
        <strong>{decision.task.branch}</strong>
        <code>{decision.snapshot.tip.slice(0, 8)}</code>
        {!finish && (
          <>
            <Icon name="arrow" />
            <strong>{decision.task.target}</strong>
            <code>{preview?.expected.slice(0, 8)}</code>
          </>
        )}
      </div>
      {notice ? (
        <div className="wb-error-text" role="alert">
          {notice}
        </div>
      ) : !finish && !preview ? (
        <p>{tx("正在加载…")}</p>
      ) : (
        <>
          {finish ? (
            <p>
              {pending
                ? tx("将全部未提交文件保存为任务分支上的检查点。保留工作目录，不合入、不推送。")
                : tx("结束任务，不合入当前项目。独立工作目录和分支均会保留。")}
            </p>
          ) : (
            <>
              {decision.task.result?.status === "blocked" && (
                <div className="wb-caution">
                  <strong>{tx("AI 审查未通过，请先核对意见和差异。")}</strong>
                  <p>{decision.task.result.review}</p>
                </div>
              )}
              <div className="wb-row wb-wrap">
                <code>{preview?.check}</code>
                <small>
                  {preview?.passed
                    ? tx("本次验收已通过，合入后重新运行。")
                    : tx("确认后先验收，通过后合入并再次运行。")}
                </small>
              </div>
              <small>
                {tx("检查可运行项目脚本。未提交文件会自动创建检查点，仅合入本地分支。")}
              </small>
            </>
          )}
          {(!finish || pending) && (
            <Field label={tx("提交信息")}>
              <input maxLength={480} value={message} onChange={(e) => write(e.target.value)} />
            </Field>
          )}
          <strong>{finish ? tx("代码变更") : tx("最终合入差异")}</strong>
          {finish ? (
            <pre className="wb-output wb-delivery-patch" tabIndex={0}>
              {decision.snapshot.files.map((c) => c.path).join("\n")}
            </pre>
          ) : (
            preview && <MergePatch patch={preview.patch} />
          )}
        </>
      )}
    </Sheet>
  );
  return { open, dialog, busy };
}
