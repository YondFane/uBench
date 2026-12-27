import { useRef, useState } from "react";
import { tx } from "./i18n";
import {
  redisEncode,
  redisError,
  type RedisCollectionChange,
  type RedisDocument,
  type RedisBlob,
  type RedisKey,
  type RedisRequest,
} from "./redis";

interface Draft {
  key: RedisBlob;
  field?: RedisBlob;
  text: string;
  saved: string;
  version: string | null;
  fresh: boolean;
  addField?: boolean;
  id: number;
  separator: string;
  collection?: RedisCollectionChange;
  savedScore?: string;
}
let nextDocument = 1;

export const redisDocumentId = () => nextDocument++;

export function useRedisDocument(
  db: number,
  request: RedisRequest,
  setError: (message: string) => void,
) {
  const [selection, setSelection] = useState<RedisKey | null>(null);
  const [data, setData] = useState<RedisDocument | null>(null);
  const [offset, setOffset] = useState(0);
  const [fieldData, setFieldData] = useState<{ field: RedisBlob; document: RedisDocument } | null>(
    null,
  );
  const [memberPattern, setMemberPattern] = useState("*");
  const [draft, setDraft] = useState<Draft | null>(null);
  const dirty =
    !!draft &&
    (draft.fresh || draft.text !== draft.saved || draft.collection?.score !== draft.savedScore);
  const dirtyNow = useRef(dirty);
  dirtyNow.current = dirty;

  function clearField() {
    setDraft(null);
    setFieldData(null);
  }
  function clearDocument() {
    setSelection(null);
    setData(null);
    setOffset(0);
    clearField();
  }
  async function read(
    item: RedisKey,
    field?: RedisBlob,
    at = 0,
    cursor = "0",
    pattern = memberPattern,
  ) {
    const document = await request<RedisDocument>({
      op: "read",
      key: item.key.data,
      field: field?.data ?? null,
      cursor,
      offset: at,
      pattern,
    });
    setSelection(item);
    if (field) setFieldData({ field, document });
    else {
      setData(document);
      setFieldData(null);
      setOffset(at);
      setMemberPattern(pattern);
    }
    setDraft(
      document.value?.text !== null &&
        document.value?.text !== undefined &&
        (document.version || field)
        ? {
            key: item.key,
            field,
            text: document.value.text,
            saved: document.value.text,
            version: document.version ?? null,
            fresh: document.version === null,
            id: redisDocumentId(),
            separator: document.value.text.match(/\r\n|\r|\n/)?.[0] ?? "\n",
          }
        : null,
    );
    return document;
  }
  function createValue(adding: boolean, newKey: string, newKind: string, newField: string) {
    const blob = (text: string): RedisBlob => ({
      text,
      data: redisEncode(text),
      size: new TextEncoder().encode(text).length,
      truncated: false,
    });
    const key = adding ? selection!.key : blob(newKey);
    const kind = adding ? "hash" : newKind;
    const field = kind === "hash" ? blob(newField) : undefined;
    if (key.size > 4096 || (field && field.size > 4096)) {
      setError(tx("Key 或字段名超过 4096 字节。"));
      return false;
    }
    if (!adding) {
      setSelection({ key, kind, ttl: -1 });
      setData({
        kind,
        ttl: -1,
        db,
        size: field ? undefined : 0,
        ...(field ? { items: [], cursor: "0" } : {}),
      });
      setOffset(0);
      setMemberPattern("*");
    }
    setFieldData(field ? { field, document: { kind: "hash", ttl: data?.ttl ?? -1, db } } : null);
    setDraft({
      key,
      field,
      text: "",
      saved: "",
      version: null,
      fresh: true,
      addField: adding,
      id: redisDocumentId(),
      separator: "\n",
      ...(["list", "set", "zset"].includes(kind)
        ? {
            collection: {
              kind: kind as RedisCollectionChange["kind"],
              action: "create" as const,
              ...(kind === "zset" ? { score: "0" } : {}),
              ...(kind === "list" ? { position: "tail" as const } : {}),
            },
            savedScore: kind === "zset" ? "0" : undefined,
          }
        : {}),
    });
    return true;
  }

  async function saveValue(snapshot: Draft): Promise<RedisKey> {
    if (!snapshot.fresh && !snapshot.version) throw new Error("REDIS_CONFLICT");
    const value = await request<{ version: string }>({
      op: "save",
      db,
      key: snapshot.key.data,
      field: snapshot.field?.data ?? null,
      value: redisEncode(snapshot.text),
      expected: snapshot.version,
      add_field: snapshot.fresh && !!snapshot.addField,
    });
    setDraft((current) =>
      current?.id === snapshot.id
        ? { ...current, saved: snapshot.text, version: value.version, fresh: false }
        : current,
    );
    const blob = {
      data: redisEncode(snapshot.text),
      text: snapshot.text,
      size: new TextEncoder().encode(snapshot.text).length,
      truncated: false,
    };
    if (snapshot.field) {
      setFieldData({
        field: snapshot.field,
        document: {
          kind: "hash",
          ttl: data?.ttl ?? -1,
          db,
          value: blob,
          version: value.version,
        },
      });
      setData((current) => {
        if (!current) return current;
        const items = [...(current.items ?? [])];
        const index = items.findIndex(
          (item, index) => index % 2 === 0 && item.data === snapshot.field!.data,
        );
        const previewBytes = new TextEncoder().encode(snapshot.text).slice(0, 64 * 1024);
        let binary = "";
        for (let index = 0; index < previewBytes.length; index += 8192)
          binary += String.fromCharCode(...previewBytes.subarray(index, index + 8192));
        const preview = {
          ...blob,
          data: btoa(binary),
          text: new TextDecoder().decode(previewBytes),
          truncated: blob.size > 64 * 1024,
        };
        if (index >= 0) items[index + 1] = preview;
        else if (snapshot.fresh && memberPattern === "*" && items.length < 2000)
          items.push(snapshot.field!, preview);
        return {
          ...current,
          items,
          size: current.size === undefined ? undefined : current.size + (snapshot.fresh ? 1 : 0),
        };
      });
    } else
      setData((current) =>
        current ? { ...current, value: blob, size: blob.size, version: value.version } : current,
      );
    let savedTtl = data?.ttl ?? -1;
    if (snapshot.field && data?.size === undefined) {
      try {
        const collection = await request<RedisDocument>({
          op: "read",
          key: snapshot.key.data,
          field: null,
          cursor: "0",
          offset: 0,
          pattern: memberPattern,
        });
        setData(collection);
        savedTtl = collection.ttl;
      } catch (error) {
        setError(redisError(error));
      }
    }
    return {
      key: snapshot.key,
      kind: snapshot.field ? "hash" : "string",
      ttl: savedTtl,
    };
  }
  async function deleteField(key: RedisBlob, field: string) {
    const expected = fieldData?.document.version;
    if (!expected || fieldData?.field.data !== field || selection?.key.data !== key.data)
      throw new Error("REDIS_CONFLICT");
    await request({ op: "delete_field", db, key: key.data, field, expected });
  }
  return {
    selection,
    data,
    fieldData,
    offset,
    memberPattern,
    setMemberPattern,
    draft,
    setDraft,
    dirty,
    dirtyNow,
    read,
    createValue,
    saveValue,
    deleteField,
    clearDocument,
    clearField,
  };
}
