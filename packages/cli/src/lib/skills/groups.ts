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
import {
  formatFrontmatterField,
  parseFrontmatterFields,
  splitFrontmatter,
  splitToolList,
} from "../render/frontmatter.ts";
import { createTmpDir, writeFileAtomic } from "../primitives/atomic.ts";
import { readCliVersion } from "../render/bundled-assets.ts";

/** One `skillGroups.<id>` entry. */
export interface SkillGroupSpec {
  source: string;
  skills?: string[];
  agents?: string[];
  commands?: string[];
  /** Engine roots to materialize into; absent keeps the shared `.agents` roots. */
  targets?: string[];
  ref?: string;
}

/** One source asset materialized (or skipped) by a group. */
export interface MaterializedAsset {
  /** Repo-relative path written. */
  path: string;
  /** Why it was kept instead of overwritten. */
  reason?: string;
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

/** Destination root for agents per engine; engines without Markdown agents are omitted. */
const AGENT_TARGET_ROOTS: Readonly<Record<string, string>> = {
  claude: ".claude/agents",
  opencode: ".opencode/agents",
  grok: ".grok/agents",
  cursor: ".cursor/agents",
};

/** Destination root for commands per engine; Grok/Antigravity have no project command file. */
const COMMAND_TARGET_ROOTS: Readonly<Record<string, string>> = {
  claude: ".claude/commands",
  opencode: ".opencode/commands",
};

/** Provider roots scanned for agents; `.agents` is the shared Markdown root. */
const AGENT_SOURCE_ROOTS = [
  ".claude/agents",
  ".opencode/agents",
  ".grok/agents",
  ".agents/agents",
  ".cursor/agents",
  "agents",
] as const;

/** Provider roots scanned for commands. */
const COMMAND_SOURCE_ROOTS = [".claude/commands", ".opencode/commands"] as const;

/** Hook and MCP files only reported by the scanner, never imported yet. */
const HOOK_SOURCE_ROOTS = [".claude/hooks", ".codex/hooks", ".pi/navori/hooks"] as const;
const MCP_SOURCE_PATHS = [
  ".mcp.json",
  ".agents/mcp_config.json",
  "opencode.json",
  ".codex/config.toml",
] as const;

/** One catalogued source asset. */
export interface SourceAsset {
  /** Asset id (folder or file basename). */
  id: string;
  /** Path inside the cloned source, for the preview. */
  path: string;
  /** Provider root it came from (`""` for the neutral root). */
  root: string;
}

/** Everything `navx add source` can discover in a repository. */
export interface SourceCatalog {
  /** Pinned commit the catalog was read at. */
  ref: string;
  /** Skills selectable for import. */
  skills: SourceAsset[];
  /** Agents detected; import lands in T5.3. */
  agents: SourceAsset[];
  /** Commands detected; import lands in T5.4. */
  commands: SourceAsset[];
  /** Hook directories detected; never imported automatically. */
  hooks: string[];
  /** MCP files detected; never imported automatically. */
  mcp: string[];
}

/** What a materialization wrote and what it refused to overwrite. */
export interface MaterializedSkillGroup {
  /** Commit SHA the group was resolved at; the caller persists it as `ref`. */
  ref: string;
  /** Repo-relative paths written, sorted. */
  written: string[];
  /** Files kept because the user edited their managed block. */
  skipped: { path: string; reason: string }[];
  /** Assets skipped because the target engine has no portable format. */
  warnings: string[];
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

/** Locate one agent/command Markdown file by id in the provider roots. */
function locateMarkdown(
  root: string,
  id: string,
  bases: readonly string[],
  nested?: string,
): string | null {
  for (const base of bases) {
    const candidates = [join(root, base, `${id}.md`)];
    if (nested !== undefined) candidates.push(join(root, base, id, nested));
    for (const candidate of candidates) {
      if (existsSync(candidate) && lstatSync(candidate).isFile()) return candidate;
    }
  }
  return null;
}

/** OpenCode `permissions` derived from Claude's `tools:` list, same intent as the Rust adapter. */
function opencodePermissions(tools: readonly string[]): string {
  const has = (tool: string): boolean => tools.includes(tool);
  const deny = (action: string): string =>
    `  - action: ${action}\n    resource: "*"\n    effect: deny`;
  const rules: string[] = [];
  if (!has("Write") && !has("Edit")) rules.push(deny("edit"));
  if (!has("Bash")) rules.push(deny("shell"));
  if (!has("Agent")) rules.push(deny("subagent"));
  if (!has("WebFetch")) rules.push(deny("webfetch"));
  if (!has("WebSearch")) rules.push(deny("websearch"));
  return rules.join("\n");
}

/** Rewrite an agent's frontmatter for the destination engine; `null` means unsupported. */
function agentForTarget(raw: string, id: string, target: string): string | null {
  if (target === "claude" || target === "cursor") return raw;
  const split = splitFrontmatter(raw);
  const fields = parseFrontmatterFields(split.frontmatter);
  const description = fields.description ?? id;
  const tools = splitToolList(fields.tools ?? "");
  const frontmatter: string[] = [];
  if (target === "opencode") {
    frontmatter.push(formatFrontmatterField("description", description));
    frontmatter.push(
      formatFrontmatterField("mode", id === "orchestrator" ? "primary" : "subagent"),
    );
    if (fields.maxTurns !== undefined) {
      frontmatter.push(formatFrontmatterField("steps", fields.maxTurns));
    }
    const permissions = opencodePermissions(tools);
    if (permissions !== "") {
      frontmatter.push(formatFrontmatterField("permissions", `\n${permissions}`));
    }
  } else if (target === "grok") {
    frontmatter.push(formatFrontmatterField("name", id));
    frontmatter.push(formatFrontmatterField("description", description));
    if (!tools.includes("Write") && !tools.includes("Edit")) {
      frontmatter.push(formatFrontmatterField("readonly", "true"));
    }
  } else {
    return null;
  }
  return `---\n${frontmatter.join("\n")}\n---\n\n${split.body.trimStart()}`;
}

/** Commands are Markdown in Claude/OpenCode; the other engines have no project command file. */
function commandForTarget(raw: string, target: string): string | null {
  return target === "claude" || target === "opencode" ? raw : null;
}

/** Destination root for a target engine; legacy `.agents/skills` without an explicit target. */
function skillRoot(target: string | undefined): string {
  if (target === undefined) return LEGACY_SKILL_ROOT;
  return SKILL_TARGET_ROOTS[target] ?? LEGACY_SKILL_ROOT;
}

/** The engines with an explicit skill root (used by `add source` for target choices). */
export function skillTargetEngines(): string[] {
  return Object.keys(SKILL_TARGET_ROOTS);
}

function dedupeAssets(assets: SourceAsset[]): SourceAsset[] {
  const seen = new Set<string>();
  return assets.filter((asset) => {
    if (seen.has(asset.id)) return false;
    seen.add(asset.id);
    return true;
  });
}

function scanSkills(root: string): SourceAsset[] {
  const assets: SourceAsset[] = [];
  for (const base of SKILL_SOURCE_ROOTS) {
    const skillsDir = join(root, base, "skills");
    if (existsSync(skillsDir)) {
      for (const entry of readdirSync(skillsDir, { withFileTypes: true })) {
        const path = join(skillsDir, entry.name);
        if (entry.isDirectory() && existsSync(join(path, "SKILL.md"))) {
          assets.push({
            id: entry.name,
            path: `${base}/skills/${entry.name}/SKILL.md`,
            root: base,
          });
        } else if (entry.isFile() && entry.name.endsWith(".md")) {
          assets.push({
            id: entry.name.slice(0, -3),
            path: `${base}/skills/${entry.name}`,
            root: base,
          });
        }
      }
    }
    if (base !== "") {
      const providerDir = join(root, base);
      if (existsSync(providerDir)) {
        for (const entry of readdirSync(providerDir, { withFileTypes: true })) {
          const path = join(providerDir, entry.name);
          if (entry.isDirectory() && existsSync(join(path, "SKILL.md"))) {
            assets.push({ id: entry.name, path: `${base}/${entry.name}/SKILL.md`, root: base });
          } else if (entry.isFile() && entry.name.endsWith(".md")) {
            assets.push({ id: entry.name.slice(0, -3), path: `${base}/${entry.name}`, root: base });
          }
        }
      }
    }
  }
  return dedupeAssets(assets);
}

function scanMarkdownRoot(
  root: string,
  bases: readonly string[],
  nestedName?: string,
): SourceAsset[] {
  const assets: SourceAsset[] = [];
  for (const base of bases) {
    const dir = join(root, base);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isFile() && entry.name.endsWith(".md")) {
        assets.push({ id: entry.name.slice(0, -3), path: `${base}/${entry.name}`, root: base });
      } else if (
        entry.isDirectory() &&
        nestedName !== undefined &&
        existsSync(join(path, nestedName))
      ) {
        assets.push({ id: entry.name, path: `${base}/${entry.name}/${nestedName}`, root: base });
      }
    }
  }
  return dedupeAssets(assets);
}

/**
 * Clone `link` (at `ref` or `HEAD`) and catalogue everything `add source` can show. The clone is
 * removed before returning; hooks and MCP are listed but never imported by this phase.
 */
export function scanSkillSource(link: string, ref?: string): SourceCatalog {
  const url = skillGroupSourceUrl(link);
  const work = createTmpDir("navori-source-scan-");
  const root = join(work, "repo");
  try {
    git(["clone", "--quiet", "--depth", "1", url, root]);
    if (ref) {
      git(["fetch", "--quiet", "--depth", "1", "origin", ref], root);
      git(["checkout", "--quiet", "--detach", "FETCH_HEAD"], root);
    }
    return {
      ref: git(["rev-parse", "HEAD"], root),
      skills: scanSkills(root),
      agents: scanMarkdownRoot(root, AGENT_SOURCE_ROOTS, "agent.md"),
      commands: scanMarkdownRoot(root, COMMAND_SOURCE_ROOTS),
      hooks: HOOK_SOURCE_ROOTS.filter((dir) => existsSync(join(root, dir))),
      mcp: MCP_SOURCE_PATHS.filter((path) => existsSync(join(root, path))),
    };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** Stable kebab-case group id for a source URL, used by `navx add source`. */
export function sourceSlug(link: string): string {
  const cleaned = link
    .replace(/^github:/, "")
    .replace(/\.git$/, "")
    .replace(/^(?:https?|ssh|file):\/\//, "")
    .replace(/^git@[^:]+:/, "")
    .replace(/\/+$/, "");
  const tail = cleaned.split("/").slice(-2).join("-");
  const slug = tail
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug.length > 0 ? slug : "source";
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
  const skills = group.skills ?? [];
  const agents = group.agents ?? [];
  const commands = group.commands ?? [];
  if (skills.length + agents.length + commands.length === 0) {
    throw new SkillGroupError("invalid-group", `skill group "${groupId}" lists no assets`);
  }
  const validateIds = (kind: string, ids: readonly string[]): void => {
    const seen = new Set<string>();
    for (const id of ids) {
      if (!kebab(id)) {
        throw new SkillGroupError("invalid-skill", `${kind} id is not kebab-case: ${id}`);
      }
      if (seen.has(id)) {
        throw new SkillGroupError("invalid-skill", `duplicate ${kind} id: ${id}`);
      }
      seen.add(id);
    }
  };
  validateIds("skill", skills);
  validateIds("agent", agents);
  validateIds("command", commands);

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
  const written: string[] = [];
  const skipped: { path: string; reason: string }[] = [];
  const warnings: string[] = [];

  const writeManaged = (
    destination: string,
    assetPath: string,
    managedId: string,
    target: string | undefined,
    transform?: (text: string) => string | null,
  ): void => {
    mkdirSync(dirname(destination), { recursive: true });
    const existing = existsSync(destination) ? readFileSync(destination, "utf8") : null;
    const rendered = renderManagedFile({
      assetPath,
      existingContent: existing,
      managedId,
      meta: { source: "@navori/plugin-npx-skills", version: readCliVersion() },
      config,
      commentStyle: "html",
      engine: target ?? engine,
      ...(transform === undefined
        ? {}
        : {
            transform: (text: string) => transform(text) ?? text,
          }),
    });
    if (rendered.status === "user-modified-skipped") {
      skipped.push({ path: relative(cwd, destination).split("\\").join("/"), reason: "edited" });
      return;
    }
    if (rendered.status !== "unchanged") {
      writeFileAtomic(destination, rendered.content);
    }
    written.push(relative(cwd, destination).split("\\").join("/"));
  };

  try {
    git(["clone", "--quiet", "--depth", "1", url, root]);
    if (group.ref) {
      git(["fetch", "--quiet", "--depth", "1", "origin", group.ref], root);
      git(["checkout", "--quiet", "--detach", "FETCH_HEAD"], root);
    }
    const ref = git(["rev-parse", "HEAD"], root);

    for (const id of skills) {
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
        writeManaged(skillFile, asset, `group-${groupId}-${id}`, target);
      }
    }

    for (const id of agents) {
      const asset = locateMarkdown(root, id, AGENT_SOURCE_ROOTS, "agent.md");
      if (!asset) {
        throw new SkillGroupError(
          "missing-skill",
          `agent "${id}" was not found in ${group.source} at ${ref}`,
        );
      }
      let wrote = false;
      for (const target of targetList) {
        if (target === undefined || !(target in AGENT_TARGET_ROOTS)) {
          warnings.push(
            `agent "${id}" skipped for ${target ?? "no target"}: no Markdown agent root`,
          );
          continue;
        }
        const destination = join(resolve(cwd, AGENT_TARGET_ROOTS[target]!), `${id}.md`);
        const transform = (text: string): string | null => agentForTarget(text, id, target);
        if (transform(readFileSync(asset, "utf8")) === null) {
          warnings.push(`agent "${id}" skipped for ${target}: unsupported agent format`);
          continue;
        }
        writeManaged(destination, asset, `group-${groupId}-agent-${id}`, target, transform);
        wrote = true;
      }
      if (!wrote && targetList.length > 0) {
        warnings.push(`agent "${id}" was not written to any target`);
      }
    }

    for (const id of commands) {
      const asset = locateMarkdown(root, id, COMMAND_SOURCE_ROOTS);
      if (!asset) {
        throw new SkillGroupError(
          "missing-skill",
          `command "${id}" was not found in ${group.source} at ${ref}`,
        );
      }
      for (const target of targetList) {
        if (target === undefined || !(target in COMMAND_TARGET_ROOTS)) {
          warnings.push(`command "${id}" skipped for ${target ?? "no target"}: no command root`);
          continue;
        }
        const destination = join(resolve(cwd, COMMAND_TARGET_ROOTS[target]!), `${id}.md`);
        writeManaged(destination, asset, `group-${groupId}-command-${id}`, target, (text) =>
          commandForTarget(text, target),
        );
      }
    }

    written.sort();
    return { ref, written, skipped, warnings };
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
