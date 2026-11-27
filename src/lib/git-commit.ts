import { changeStatus } from "./git-changes";
import type { GitChange } from "./git-snapshot";

export type GitCommitVersion = "staged" | "working";

export interface GitCommitChoice {
  change: GitChange;
  version: GitCommitVersion;
}

export interface GitCommitResult {
  oid: string;
  index_error?: string;
}

export interface GitCommitDraft {
  expanded: boolean;
  message: string;
  choices: ReadonlyMap<string, GitCommitChoice>;
  result?: GitCommitResult;
  error?: string;
}

export const emptyGitCommitDraft: GitCommitDraft = {
  expanded: false,
  message: "",
  choices: new Map(),
};

export function gitCommitVersion(mode: string): GitCommitVersion | null {
  return mode === "staged" || mode === "working" ? mode : null;
}

export function canSelectGitChange(change: GitChange, version: GitCommitVersion) {
  return !change.path.endsWith("/") && changeStatus(change, version).state !== "conflict";
}

export function reconcileGitChoices(
  choices: GitCommitDraft["choices"],
  changes: GitChange[],
): GitCommitDraft["choices"] {
  if (!choices.size) return choices;
  const byPath = new Map(changes.map((change) => [change.path, change]));
  const retained = new Map(
    [...choices].filter(([path, choice]) => {
      const current = byPath.get(path);
      return (
        current &&
        current.original === choice.change.original &&
        current.index === choice.change.index &&
        current.working === choice.change.working
      );
    }),
  );
  return choices.size === retained.size ? choices : retained;
}
