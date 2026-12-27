import { useState } from "react";
import type { RedisKey, RedisRequest } from "./redis";

export function useRedisScan(request: RedisRequest) {
  const [keys, setKeys] = useState<RedisKey[]>([]);
  const [cursor, setCursor] = useState("0");
  const [scanned, setScanned] = useState(false);
  const [filter, setFilter] = useState("*");
  const [scanPattern, setScanPattern] = useState("*");
  const [emptyBatch, setEmptyBatch] = useState(false);
  const [skippedKeys, setSkippedKeys] = useState(0);

  function resetScan() {
    setKeys([]);
    setCursor("0");
    setScanned(false);
    setEmptyBatch(false);
    setSkippedKeys(0);
  }
  async function scan(restart: boolean, id?: string) {
    const pattern = restart ? filter : scanPattern;
    const response = await request<{ cursor: string; entries: RedisKey[]; skipped?: number }>(
      { op: "scan", cursor: restart ? "0" : cursor, pattern },
      id,
    );
    setKeys((previous) => {
      const entries = new Map((restart ? [] : previous).map((item) => [item.key.data, item]));
      for (const item of response.entries) entries.set(item.key.data, item);
      return [...entries.values()].slice(0, 10000);
    });
    setEmptyBatch(response.entries.length === 0 && !response.skipped);
    setSkippedKeys((previous) => (restart ? 0 : previous) + (response.skipped ?? 0));
    setCursor(response.cursor);
    setScanned(true);
    setScanPattern(pattern);
  }

  function upsertKey(savedKey: RedisKey) {
    setKeys((previous) =>
      previous.some((item) => item.key.data === savedKey.key.data)
        ? previous.map((item) => (item.key.data === savedKey.key.data ? savedKey : item))
        : previous.length < 10000
          ? [...previous, savedKey]
          : previous,
    );
  }
  function removeKey(data: string) {
    setKeys((keys) => keys.filter((item) => item.key.data !== data));
  }
  return {
    keys,
    cursor,
    scanned,
    filter,
    setFilter,
    emptyBatch,
    skippedKeys,
    scan,
    resetScan,
    upsertKey,
    removeKey,
  };
}
