import { tx } from "../lib/i18n";
import { redisDisplay, type RedisBlob, type RedisDocument } from "../lib/redis";
import { RedisCollectionValue } from "./RedisBinaryPreview";
import { useUiLanguage } from "../lib/useUiLanguage";
import { memo } from "react";

export const RedisMembers = memo(function RedisMembers({
  data,
  selectedField,
  offset,
  writable,
  busy,
  openMember,
  onField,
}: {
  data: RedisDocument;
  selectedField?: string;
  offset: number;
  writable: boolean;
  busy: boolean;
  openMember: (
    item: RedisBlob,
    index: number,
    deleting: boolean,
    origin: HTMLButtonElement,
  ) => void;
  onField: (item: RedisBlob, origin: HTMLButtonElement) => void;
}) {
  useUiLanguage();
  return (
    <div className="redis-members">
      <table>
        <thead>
          <tr>
            <th>
              {data.kind === "hash" ? tx("字段名") : data.kind === "list" ? tx("索引") : tx("成员")}
            </th>
            {data.kind !== "set" && <th>{data.kind === "zset" ? tx("分数") : tx("值预览")}</th>}
            {data.kind !== "hash" && <th className="redis-member-actions">{tx("操作")}</th>}
          </tr>
        </thead>
        <tbody>
          {(data.items ?? [])
            .filter((_, index) => data.kind === "list" || data.kind === "set" || index % 2 === 0)
            .map((item, index) => (
              <tr
                key={`${index}:${item.data}`}
                data-selected={selectedField === item.data || undefined}
              >
                <td>
                  {data.kind === "hash" ? (
                    <button
                      disabled={busy || item.truncated}
                      onClick={(event) => {
                        const origin = event.currentTarget;
                        onField(item, origin);
                      }}
                    >
                      {redisDisplay(item) || tx("空 Key")}
                    </button>
                  ) : data.kind === "list" ? (
                    offset + index
                  ) : (
                    <RedisCollectionValue value={item} expandRaw />
                  )}
                </td>
                {data.kind !== "set" && (
                  <td>
                    {data.kind === "zset" ? (
                      <pre>{redisDisplay(data.items![index * 2 + 1])}</pre>
                    ) : (
                      <RedisCollectionValue
                        value={data.kind === "list" ? item : data.items![index * 2 + 1]}
                        expandRaw={data.kind === "list"}
                      />
                    )}
                  </td>
                )}
                {data.kind !== "hash" && (
                  <td className="redis-member-actions">
                    <button
                      disabled={
                        busy ||
                        !writable ||
                        item.truncated ||
                        item.text === null ||
                        (data.kind === "list" && !data.pageVersion)
                      }
                      onClick={(event) => openMember(item, index, false, event.currentTarget)}
                    >
                      {tx("编辑成员")}
                    </button>
                    <button
                      className="redis-danger"
                      disabled={
                        busy ||
                        !writable ||
                        item.truncated ||
                        (data.kind === "list" && !data.pageVersion)
                      }
                      onClick={(event) => openMember(item, index, true, event.currentTarget)}
                    >
                      {tx("删除成员")}
                    </button>
                  </td>
                )}
              </tr>
            ))}
        </tbody>
      </table>
      {!data.items?.length && <p className="muted redis-list-empty">{tx("本批次无匹配")}</p>}
    </div>
  );
});
