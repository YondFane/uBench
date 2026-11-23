import { fileIconType } from "../lib/file-type-icon";

const glyphs = {
  file: ["neutral", "M3.5 2h5l4 4v8h-9zM8.5 2v4h4"],
  directory: ["neutral", "M1.5 4.5h5l1.5 1.5h6.5v7h-13z"],
  java: [
    "orange",
    "M3 8.5h8v2.2c0 2-1.2 3.3-3.3 3.3H6.3C4.2 14 3 12.7 3 10.7zM11 9h1.1a1.5 1.5 0 0 1 0 3H11M6 6.5c-2.8-2 2.8-2.2 1-4.5M9.2 6.5c-1.8-1.7 1.7-1.7 1.2-3.4",
  ],
  python: [
    "blue",
    "M8 2H5a2 2 0 0 0-2 2v2h5M5 4h.01M5 11v-1a2 2 0 0 1 2-2h2a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8M3 6a2 2 0 0 0-2 2v1a2 2 0 0 0 2 2h2v1a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2v-2H8m3 2h.01M11 5h2a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2",
  ],
  typescript: [
    "blue",
    "M1.5 4.5h6m-3 0v7m9-6.3c-.5-.5-1.2-.7-2-.7-3.5 0-3.6 3.2-.1 3.5 3.5.3 3.3 3.5-.2 3.5-.9 0-1.8-.3-2.4-.9",
  ],
  javascript: [
    "gold",
    "M6 4.5v5.1a1.9 1.9 0 0 1-3.8 0m11.3-4.4c-.5-.5-1.2-.7-2-.7-3.5 0-3.6 3.2-.1 3.5 3.5.3 3.3 3.5-.2 3.5-.9 0-1.8-.3-2.4-.9",
  ],
  vue: ["green", "m2 4 6 9 6-9M5.5 4 8 8l2.5-4"],
  html: ["orange", "m5 4.5-3.5 3.5L5 11.5m6-7L14.5 8 11 11.5M9 3l-2 10"],
  stylesheet: ["purple", "m2 5 6-3 6 3-6 3zm0 3 6 3 6-3m-12 3 6 3 6-3"],
  markdown: ["blue", "M2.5 2h7l4 4v8h-11zM9.5 2v4h4M5 11.5v-4l3 2.5 3-2.5v4"],
  text: ["neutral", "M3.5 4h9m-9 4h9m-9 4h6.5"],
  sql: ["teal", "M2 3.5h12v9H2zM2 6.5h12m-12 3h12M6 6.5v6"],
  json: [
    "gold",
    "M6 2.5H5c-1 0-1.5.5-1.5 1.5V6c0 1.4-.7 2-2 2 1.3 0 2 .6 2 2v2c0 1 .5 1.5 1.5 1.5h1m4-11h1c1 0 1.5.5 1.5 1.5V6c0 1.4.7 2 2 2-1.3 0-2 .6-2 2v2c0 1-.5 1.5-1.5 1.5h-1",
  ],
  config: ["purple", "M2.5 4h4m3 0h4M2.5 8h7m3 0h1M2.5 12H4m3 0h6.5M7 2.5v3m4 1v3M5 10.5v3"],
  maven: ["orange", "M2.5 11.5V5.5m0 1.5c2-2.5 5.5-1.5 5.5 1.2v3.3M8 7c2-2.5 5.5-1.5 5.5 1.2v3.3"],
  docker: ["blue", "M2 5.5h12v6.5H2zm2-1.5h8M5 7.5v2.5m3-2.5v2.5m3-2.5v2.5"],
  git: [
    "neutral",
    "M5 4.5v7m0-3h4a2 2 0 0 0 2-2v-1M6.5 3a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm0 10a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Zm6-9a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z",
  ],
  script: ["green", "M1.5 3.5h13v9h-13zM4.5 6l2 2-2 2m4 0h3"],
  image: ["teal", "M2 3h12v10H2zm0 9 4-4 3 3 2-2 3 3M10.5 6h.01"],
  pdf: ["red", "M3 2h5.5l4 4v8H3zM8.5 2v4h4M5.2 11.7l2.3-4 2.3 4"],
  certificate: ["neutral", "M4 7V5a4 4 0 0 1 8 0v2M3 7h10v7H3zM8 10v1.5"],
  archive: ["gold", "M3.5 2h9v12h-9zM7 2v2h2v2H7v2h2v2H7v2h2"],
} as const;

export function FileTypeIcon({
  filename,
  directory = false,
}: {
  filename: string;
  directory?: boolean;
}) {
  const type = directory ? "directory" : fileIconType(filename);
  const [tone, path] = glyphs[type];
  return (
    <svg
      className="file-type-icon"
      data-file-icon={type}
      data-tone={tone}
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={path} />
    </svg>
  );
}
