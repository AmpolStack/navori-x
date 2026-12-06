import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import type { NavoriConfig } from "../config/config.ts";
import { renderManagedFile } from "../../engines/shared/render-managed-file.ts";
import { createTmpDir, writeFileAtomic } from "../primitives/atomic.ts";
import { readCliVersion } from "../render/bundled-assets.ts";

/** One `skillGroups.<id>` entry. */
export interface SkillGroupSpec {
  source: string;
  skills: string[];
  /** Engine roots to materialize into; absent keeps the shared `.agents/skills`. */
  targets?: string[];
  ref?: string;
}

/** Source roots scanned for a skill, neutral layout first and provider roots after it. */
const SKILL_SOURCE_ROOTS = [
  "",
  ".claude/skills",
  ".agents/skills",
  ".opencode/skills",
  ".grok/skills",
  ".cursor/skills",
] as const;

/** Destination root for each engine; unknown engines keep the shared `.agents/skills`. */
const SKILL_TARGET_ROOTS: Readonly<Record<string, string>> = {
  claude: ".claude/skills",
  codex: ".agents/skills",
  pi: ".agents/skills",
  "agents-md": ".agents/skills",
  antigravity: ".agents/skills",
  opencode: ".opencode/skills",
  grok: ".grok/skills",
  cursor: ".cursor/skills",
  copilot: ".agents/skills",
};

const LEGACY_SKILL_ROOT = ".agents/skills";

/** What a materialization wrote and what it refused to overwrite. */
export interface MaterializedSkillGroup {
  /** Commit SHA the group was resolved at; the caller persists it as `ref`. */
  ref: string;
  /** Repo-relative `SKILL.md` paths written, sorted. */
  written: string[];
  /** Files kept because the user edited their managed block. */
  skipped: { path: string; reason: string }[];
}

/** Why a group could not be materialized. */
export class SkillGroupError extends Error {
  readonly code:
    | "invalid-group"
    | "invalid-source"
    | "invalid-skill"
    | "invalid-target"
    | "missing-skill"
    | "unsafe-file"
    | "git";

  constructor(
    code:
      | "invalid-group"
      | "invalid-source"
      | "invalid-skill"
      | "invalid-target"
      | "missing-skill"
      | "unsafe-file"
      | "git",
    message: string,
  ) {
    super(message);
    this.name = "SkillGroupError";
    this.code = code;
  }
}

const KEBAB = /^[a-z0-9][a-z0-9-]*$/;
const GIT_TIMEOUT_MS = 120_000;

function git(args: string[], cwd?: string): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf-8",
    timeout: GIT_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error) {
    throw new SkillGroupError("git", `git ${args[0]}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new SkillGroupError("git", `git ${args[0]} exited ${result.status}: ${detail}`);
  }
  return result.stdout.trim();
}

/**
 * The Git URL a group source denotes.
 *
 * Only explicit Git transports are accepted (`github:owner/repo`, `https://`, `ssh://`,
 * `git@host:path` and `file://` for local mirrors/tests). Plain paths are rejected: a checked-in
 * config must not make `add` read an arbitrary filesystem location.
 */
export function skillGroupSourceUrl(source: string): string {
  const github = /^github:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/.exec(source);
  if (github) {
    const repo = github[2]!.endsWith(".git") ? github[2]! : `${github[2]!}.git`;
    return `https://github.com/${github[1]}/${repo}`;
  }
  if (/^(?:https|ssh|file):\/\//.test(source) || /^git@[^:]+:/.test(source)) {
    return source;
  }
  throw new SkillGroupError(
    "invalid-source",
    `unsupported skill group source "${source}": use github:owner/repo, https://, ssh://, git@host:path or file://`,
  );
}

function kebab(value: string): boolean {
  return KEBAB.test(value);
}

/** Refuse symlinks and non-regular files inside a cloned skill directory. */
function copyTree(source: string, destination: string, skip?: string): void {
  mkdirSync(destination, { recursive: true });
  for (const name of readdirSync(source)) {
    if (name === skip) continue;
    const from = join(source, name);
    const to = join(destination, name);
    const metadata = lstatSync(from);
    if (metadata.isSymbolicLink()) {
      throw new SkillGroupError("unsafe-file", `symlink in skill asset: ${from}`);
    }
    if (metadata.isDirectory()) {
      copyTree(from, to);
    } else if (metadata.isFile()) {
      writeFileSync(to, readFileSync(from));
    } else {
      throw new SkillGroupError("unsafe-file", `unsupported file in skill asset: ${from}`);
    }
  }
}

/** Locate one selected skill in the checkout: neutral `skills/` first, then provider roots. */
function locateSkill(root: string, id: string): string | null {
  for (const base of SKILL_SOURCE_ROOTS) {
    for (const candidate of [
      join(root, base, "skills", id, "SKILL.md"),
      join(root, base, id, "SKILL.md"),
      join(root, base, "skills", `${id}.md`),
      join(root, base, `${id}.md`),
    ]) {
      if (existsSync(candidate) && lstatSync(candidate).isFile()) return candidate;
    }
  }
  return null;
}

/** Destination root for a target engine; legacy `.agents/skills` without an explicit target. */
function skillRoot(target: string | undefined): string {
  if (target === undefined) return LEGACY_SKILL_ROOT;
  return SKILL_TARGET_ROOTS[target] ?? LEGACY_SKILL_ROOT;
}

/**
 * Resolve a `skillGroups` entry at `group.ref` (or `HEAD`), materialize only its listed skills
 * into the selected engine roots, and return the pinned commit.
 *
 * Source discovery scans the neutral `skills/` layout first, then `.claude/skills`,
 * `.agents/skills`, `.opencode/skills`, `.grok/skills` and `.cursor/skills`. Without `targets`
 * (or a `targets` argument) the legacy shared root `.agents/skills` is kept.
 *
 * The clone lives in a throwaway directory and is removed in every path. `SKILL.md` goes through
 * `renderManagedFile`, so an external skill joins the managed-block cycle (hash, version, source)
 * and a user-edited block is skipped instead of overwritten. Supporting files are copied beside it.
 *
 * @throws {SkillGroupError} invalid source/skill/target, a missing skill, a symlinked asset or a Git failure.
 */
export function materializeSkillGroup(
  cwd: string,
  groupId: string,
  group: SkillGroupSpec,
  config: NavoriConfig,
  engine = "opencode",
  targets?: readonly string[],
): MaterializedSkillGroup {
  if (!kebab(groupId)) {
    throw new SkillGroupError("invalid-group", `skill group id is not kebab-case: ${groupId}`);
  }
  if (group.skills.length === 0) {
    throw new SkillGroupError("invalid-group", `skill group "${groupId}" lists no skills`);
  }
  const seen = new Set<string>();
  for (const id of group.skills) {
    if (!kebab(id)) {
      throw new SkillGroupError("invalid-skill", `skill id is not kebab-case: ${id}`);
    }
    if (seen.has(id)) {
      throw new SkillGroupError("invalid-skill", `duplicate skill id: ${id}`);
    }
    seen.add(id);
  }

  const requested = targets ?? group.targets;
  for (const target of requested ?? []) {
    if (!(target in SKILL_TARGET_ROOTS)) {
      throw new SkillGroupError(
        "invalid-target",
        `unknown skill group target "${target}": use ${Object.keys(SKILL_TARGET_ROOTS).join(", ")}`,
      );
    }
  }
  const targetList: (string | undefined)[] =
    requested === undefined || requested.length === 0 ? [undefined] : [...requested];

  const url = skillGroupSourceUrl(group.source);
  const work = createTmpDir("navori-skill-group-");
  const root = join(work, "repo");
  try {
    git(["clone", "--quiet", "--depth", "1", url, root]);
    if (group.ref) {
      git(["fetch", "--quiet", "--depth", "1", "origin", group.ref], root);
      git(["checkout", "--quiet", "--detach", "FETCH_HEAD"], root);
    }
    const ref = git(["rev-parse", "HEAD"], root);
    const written: string[] = [];
    const skipped: { path: string; reason: string }[] = [];

    for (const id of group.skills) {
      const asset = locateSkill(root, id);
      if (!asset) {
        throw new SkillGroupError(
          "missing-skill",
          `skill "${id}" was not found in ${group.source} at ${ref}`,
        );
      }
      for (const target of targetList) {
        const destination = join(resolve(cwd, skillRoot(target)), id);
        const skillFile = join(destination, "SKILL.md");
        if (asset.endsWith("SKILL.md")) {
          copyTree(dirname(asset), destination, "SKILL.md");
        } else {
          mkdirSync(destination, { recursive: true });
        }
        const existing = existsSync(skillFile) ? readFileSync(skillFile, "utf8") : null;
        const rendered = renderManagedFile({
          assetPath: asset,
          existingContent: existing,
          managedId: `group-${groupId}-${id}`,
          meta: { source: "@navori/plugin-npx-skills", version: readCliVersion() },
          config,
          commentStyle: "html",
          engine: target ?? engine,
        });
        if (rendered.status === "user-modified-skipped") {
          skipped.push({ path: relative(cwd, skillFile).split("\\").join("/"), reason: "edited" });
          continue;
        }
        if (rendered.status !== "unchanged") {
          writeFileAtomic(skillFile, rendered.content);
        }
        written.push(relative(cwd, skillFile).split("\\").join("/"));
      }
    }
    written.sort();
    return { ref, written, skipped };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The repo-relative `.agents/skills/<id>/SKILL.md` path. */
export function materializedSkillPath(cwd: string, id: string): string {
  return relative(cwd, join(resolve(cwd, ".agents", "skills", id, "SKILL.md")))
    .split("\\")
    .join("/");
}

/** `file://` URL for a local path; exported for tests and local mirrors. */
export function localSourceUrl(path: string): string {
  return pathToFileURL(path).href;
}
