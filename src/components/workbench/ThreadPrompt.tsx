import { useState } from "react";
import { tx } from "../../lib/i18n";
import type { Approval, ThreadStore } from "../../lib/workbench/threads";
import { Icon } from "./Icons";

export function ThreadPrompt({
  request: r,
  store,
  run,
}: {
  request: Approval;
  store: ThreadStore;
  run: string;
}) {
  const [values, set] = useState(() => r.questions.map(() => ""));
  const [pending, busy] = useState(false);
  const reply = async (allow: boolean) => {
    busy(true);
    try {
      await store.reply(run, r.token, allow, values);
    } finally {
      busy(false);
    }
  };
  const input = r.action === "question";
  return (
    <section className="tw-request" aria-live="polite">
      <strong>
        <Icon name={input ? "sparkle" : "shield"} size={15} />
        {input
          ? tx("需要补充信息")
          : r.action === "command"
            ? tx("允许执行这条命令？")
            : r.action === "files"
              ? tx("允许修改这些文件？")
              : tx("允许本轮使用以下权限？")}
      </strong>
      {r.reason && <p>{r.reason}</p>}
      {r.detail && <pre tabIndex={0}>{r.detail}</pre>}
      {r.questions.map((q, index) => {
        const update = (v: string) => set(values.map((old, i) => (i === index ? v : old)));
        return (
          <fieldset key={index} disabled={pending}>
            <legend>{q.question}</legend>
            {q.options.map((option, i) => (
              <button
                key={i}
                aria-pressed={values[index] === option}
                onClick={() => update(option)}
              >
                {option}
              </button>
            ))}
            <input
              autoComplete="off"
              aria-label={q.question}
              value={values[index]}
              maxLength={1024}
              onChange={(e) => update(e.target.value)}
              placeholder={tx("输入回答")}
            />
          </fieldset>
        );
      })}
      <div>
        <button disabled={pending} onClick={() => void reply(false)}>
          {input ? tx("跳过问题") : tx("拒绝请求")}
        </button>
        <button
          className="tw-decision"
          disabled={pending || values.some((v) => !v.trim())}
          onClick={() => void reply(true)}
        >
          {input
            ? tx("提交回答")
            : r.action === "permissions"
              ? tx("仅本轮允许")
              : tx("仅允许一次")}
        </button>
      </div>
    </section>
  );
}
