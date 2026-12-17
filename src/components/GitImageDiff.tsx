import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tx, localizeMessage } from "../lib/i18n";

export function GitImageDiff({
  directory,
  request,
  patch,
}: {
  directory: string;
  request: string;
  patch: string;
}) {
  const [images, setImages] = useState<Array<string | null>>();
  const [sizes, setSizes] = useState<string[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setImages(undefined);
    setSizes([]);
    setError("");
    invoke<Array<string | null>>("git_review_image", { directory, request: JSON.parse(request) })
      .then((result) => {
        if (active) setImages(result);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [directory, request, patch]);
  if (error)
    return (
      <>
        <p className="inspector-message" role="alert">
          {localizeMessage(error)}
        </p>
        <pre className="git-image-patch">{patch}</pre>
      </>
    );
  if (!images) return <p className="inspector-message">{tx("正在读取…")}</p>;
  return (
    <div className="git-image-pair">
      {images.map((src, i) => {
        const label = i ? tx("修改后") : tx("修改前");
        return (
          <figure key={label}>
            <figcaption>
              {label} <span>{sizes[i]}</span>
            </figcaption>
            {src ? (
              <img
                src={src}
                alt={label}
                onLoad={(e) => {
                  const el = e.currentTarget;
                  const size = el.naturalWidth + " × " + el.naturalHeight;
                  setSizes((prev) => {
                    const next = [...prev];
                    next[i] = size;
                    return next;
                  });
                }}
                onError={() => setError(tx("图片格式不支持预览。"))}
              />
            ) : (
              <span>—</span>
            )}
          </figure>
        );
      })}
    </div>
  );
}
