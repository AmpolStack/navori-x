import { spawnSync } from "node:child_process";
import {
  chmodSync,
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

/** One `groups.<id>` entry. */
export interface SkillGroupSpec {
  source: string;
  skills?: string[];
  agents?: string[];
  commands?: string[];
  /** Hook script ids; only imported with explicit opt-in. */
  hooks?: string[];
  /** MCP server ids; only imported with explicit opt-in. */
  mcp?: string[];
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

/** Hook roots and the engine that owns each one. */
const HOOK_SOURCE_ROOTS: ReadonlyArray<{ root: string; engine: "claude" | "codex" | "pi" }> = [
  { root: ".claude/hooks", engine: "claude" },
  { root: ".codex/hooks", engine: "codex" },
  { root: ".pi/navori/hooks", engine: "pi" },
];

/** MCP files and the engine that owns each one. */
const MCP_SOURCE_PATHS: ReadonlyArray<{ path: string; engine: "claude" | "antigravity" }> = [
  { path: ".mcp.json", engine: "claude" },
  { path: ".agents/mcp_config.json", engine: "antigravity" },
];

/** Destination roots for hooks, per engine. */
const HOOK_TARGET_ROOTS: Readonly<Record<string, string>> = {
  claude: ".claude/hooks",
  codex: ".codex/hooks",
  pi: ".pi/navori/hooks",
};

/** Destination JSON files for MCP servers, per engine. */
const MCP_TARGET_PATHS: Readonly<Record<string, string>> = {
  claude: ".mcp.json",
  antigravity: ".agents/mcp_config.json",
};

/** One catalogued source asset. */
export interface SourceAsset {
  /** Asset id (folder or file basename). */
  id: string;
  /** Path inside the cloned source, for the preview. */
  path: string;
  /** Provider root it came from (`""` for the neutral root). */
  root: string;
}

/** One hook script discovered in a provider root. */
export interface SourceHook {
  /** Script id (file name without `.sh`). */
  id: string;
  /** Path inside the cloned source. */
  path: string;
  /** Provider that owns the hook. */
  engine: "claude" | "codex" | "pi";
}

/** One MCP server discovered in a provider JSON config. */
export interface SourceMcpServer {
  /** Server id under `mcpServers`. */
  id: string;
  /** Source config file. */
  path: string;
  /** Provider that owns the MCP file. */
  engine: "claude" | "antigravity";
}

/** Everything `navx add source` can discover in a repository. */
export interface SourceCatalog {
  /** Pinned commit the catalog was read at. */
  ref: string;
  /** Skills selectable for import. */
  skills: SourceAsset[];
  /** Agents selectable for import. */
  agents: SourceAsset[];
  /** Commands selectable for import. */
  commands: SourceAsset[];
  /** Hook scripts detected; imported only with `--hooks`. */
  hooks: SourceHook[];
  /** MCP servers detected; imported only with `--mcp`. */
  mcp: SourceMcpServer[];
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

/** One `tools:` entry, with the parenthesized arguments of `Agent(a, b)` or `Bash(cmd1, cmd2)`. */
interface ToolEntry {
  name: string;
  args: string[];
}

/** A rewritten asset: `content` is `null` when the target does not accept that asset kind. */
interface MappedAsset {
  content: string | null;
  warnings: string[];
}

function toolEntry(entry: string): ToolEntry {
  const text = entry.trim();
  const open = text.indexOf("(");
  if (open <= 0 || !text.endsWith(")")) return { name: text, args: [] };
  return {
    name: text.slice(0, open).trim(),
    args: text
      .slice(open + 1, -1)
      .split(",")
      .map((arg) => arg.trim())
      .filter((arg) => arg !== ""),
  };
}

function permissionRule(action: string, resource: string, effect: "allow" | "deny"): string {
  return `  - action: ${action}\n    resource: ${JSON.stringify(resource)}\n    effect: ${effect}`;
}

/**
 * OpenCode `permissions` derived from Claude's `tools:` list.
 *
 * `Agent(a, b)` is a whitelist: deny every subagent and allow `a` and `b`. A bare `Bash` would
 * become full shell access, so it is denied with a warning until the source lists its commands.
 */
function opencodePermissions(
  tools: readonly string[],
  id: string,
): { rules: string; warnings: string[] } {
  const entries = tools.map(toolEntry).filter((entry) => entry.name !== "");
  const named = (...names: string[]): ToolEntry[] =>
    entries.filter((entry) => names.includes(entry.name));
  const warnings: string[] = [];
  const rules: string[] = [];

  if (named("Write", "Edit").length === 0) rules.push(permissionRule("edit", "*", "deny"));

  const shell = named("Bash");
  if (shell.length === 0) {
    rules.push(permissionRule("shell", "*", "deny"));
  } else {
    const allowed = shell.flatMap((entry) => entry.args);
    rules.push(permissionRule("shell", "*", "deny"));
    if (allowed.length === 0) {
      warnings.push(
        `agent "${id}": bare \`Bash\` denied for OpenCode; list its commands (\`Bash(cmd1, cmd2)\`) to grant shell access`,
      );
    } else {
      for (const command of allowed) rules.push(permissionRule("shell", command, "allow"));
    }
  }

  const subagents = named("Agent");
  const names = subagents.flatMap((entry) => entry.args);
  if (subagents.length === 0) {
    rules.push(permissionRule("subagent", "*", "deny"));
  } else if (names.length > 0) {
    rules.push(permissionRule("subagent", "*", "deny"));
    for (const name of names) rules.push(permissionRule("subagent", name, "allow"));
  }

  if (named("WebFetch").length === 0) rules.push(permissionRule("webfetch", "*", "deny"));
  if (named("WebSearch").length === 0) rules.push(permissionRule("websearch", "*", "deny"));

  const known = new Set([
    "Read",
    "Glob",
    "Grep",
    "LS",
    "Write",
    "Edit",
    "Bash",
    "Agent",
    "WebFetch",
    "WebSearch",
    "NotebookEdit",
    "TodoWrite",
    "KillShell",
  ]);
  for (const entry of entries) {
    if (!known.has(entry.name)) {
      warnings.push(
        `agent "${id}": tool "${entry.name}" has no OpenCode permission mapping; left to OpenCode's defaults`,
      );
    }
  }
  return { rules: rules.join("\n"), warnings };
}

/** Security-relevant Claude keys with no equivalent in the destination engine. */
const DROPPED_AGENT_KEYS = [
  "disable-model-invocation",
  "disableModelInvocation",
  "permission-mode",
  "permissionMode",
];

/** Rewrite an agent's frontmatter for the destination engine. */
function agentForTarget(raw: string, id: string, target: string): MappedAsset {
  if (target === "claude" || target === "cursor") return { content: raw, warnings: [] };
  if (target !== "opencode" && target !== "grok") return { content: null, warnings: [] };
  const split = splitFrontmatter(raw);
  const fields = parseFrontmatterFields(split.frontmatter);
  const description = fields.description ?? id;
  const tools = splitToolList(fields.tools ?? "");
  const warnings: string[] = [];
  const frontmatter: string[] = [];
  if (target === "opencode") {
    frontmatter.push(formatFrontmatterField("description", description));
    if (fields.mode !== undefined) {
      frontmatter.push(formatFrontmatterField("mode", fields.mode));
    } else {
      warnings.push(
        `agent "${id}": no \`mode\` in the source; left unset for OpenCode (its default applies)`,
      );
    }
    if (fields.maxTurns !== undefined) {
      frontmatter.push(formatFrontmatterField("steps", fields.maxTurns));
    }
    const permissions = opencodePermissions(tools, id);
    warnings.push(...permissions.warnings);
    if (permissions.rules !== "") {
      frontmatter.push(formatFrontmatterField("permissions", `\n${permissions.rules}`));
    }
  } else {
    frontmatter.push(formatFrontmatterField("name", id));
    frontmatter.push(formatFrontmatterField("description", description));
    const writes = tools.some((tool) => /^(?:Write|Edit)\b/.test(tool));
    if (!writes) frontmatter.push(formatFrontmatterField("readonly", "true"));
  }
  for (const key of DROPPED_AGENT_KEYS) {
    if (fields[key] !== undefined) {
      warnings.push(`agent "${id}": dropped \`${key}\`; ${target} has no equivalent`);
    }
  }
  return {
    content: `---\n${frontmatter.join("\n")}\n---\n\n${split.body.trimStart()}`,
    warnings,
  };
}

/**
 * Commands are Markdown in Claude/OpenCode; the other engines have no project command file.
 * OpenCode ignores Claude's `context: fork` and `disable-model-invocation`, so they are mapped or
 * dropped with a warning instead of copied inert.
 */
function commandForTarget(raw: string, id: string, target: string): MappedAsset {
  if (target === "claude") return { content: raw, warnings: [] };
  if (target !== "opencode") return { content: null, warnings: [] };
  const split = splitFrontmatter(raw);
  if (split.frontmatter === "") return { content: raw, warnings: [] };
  const fields = parseFrontmatterFields(split.frontmatter);
  const dropped = new Set(["context", "disable-model-invocation", "disableModelInvocation"]);
  const kept = split.frontmatter
    .split(/\r?\n/)
    .filter((line) => !dropped.has(/^([A-Za-z0-9_-]+)\s*:/.exec(line)?.[1] ?? ""));
  const warnings: string[] = [];
  const added: string[] = [];
  if (fields.context !== undefined) {
    if (fields.context === "fork") {
      added.push(formatFrontmatterField("subagent", "true"));
    } else {
      warnings.push(
        `command "${id}": \`context: ${fields.context}\` has no OpenCode mapping; dropped`,
      );
    }
  }
  if (
    fields["disable-model-invocation"] !== undefined ||
    fields["disableModelInvocation"] !== undefined
  ) {
    warnings.push(
      `command "${id}": dropped \`disable-model-invocation\`; OpenCode has no equivalent`,
    );
  }
  const frontmatter = [...kept, ...added].join("\n").trim();
  return {
    content:
      frontmatter === ""
        ? split.body.trimStart()
        : `---\n${frontmatter}\n---\n\n${split.body.trimStart()}`,
    warnings,
  };
}

/** Locate one hook script and the provider that owns it. */
function locateHook(root: string, id: string): SourceHook | null {
  for (const { root: dir, engine } of HOOK_SOURCE_ROOTS) {
    const path = join(root, dir, `${id}.sh`);
    if (existsSync(path) && lstatSync(path).isFile()) {
      return { id, path: `${dir}/${id}.sh`, engine };
    }
  }
  return null;
}

/** Locate one MCP server entry in the source JSON files. */
function locateMcp(root: string, id: string): { entry: unknown; source: SourceMcpServer } | null {
  for (const { path: rel, engine } of MCP_SOURCE_PATHS) {
    const path = join(root, rel);
    if (!existsSync(path)) continue;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as {
        mcpServers?: Record<string, unknown>;
      };
      const entry = parsed.mcpServers?.[id];
      if (entry !== undefined) return { entry, source: { id, path: rel, engine } };
    } catch {
      // Malformed source config: treat as not found.
    }
  }
  return null;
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

function scanHooks(root: string): SourceHook[] {
  const hooks: SourceHook[] = [];
  for (const { root: dir, engine } of HOOK_SOURCE_ROOTS) {
    const path = join(root, dir);
    if (!existsSync(path)) continue;
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".sh")) {
        hooks.push({
          id: entry.name.slice(0, -3),
          path: `${dir}/${entry.name}`,
          engine,
        });
      }
    }
  }
  return hooks;
}

function scanMcp(root: string): SourceMcpServer[] {
  const servers: SourceMcpServer[] = [];
  for (const { path: rel, engine } of MCP_SOURCE_PATHS) {
    const path = join(root, rel);
    if (!existsSync(path)) continue;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as {
        mcpServers?: Record<string, unknown>;
      };
      for (const id of Object.keys(parsed.mcpServers ?? {})) {
        servers.push({ id, path: rel, engine });
      }
    } catch {
      // A malformed source config is reported as no servers, not as a hard failure.
    }
  }
  return servers;
}

/**
 * Clone `link` (at `ref` or `HEAD`) and catalogue everything `add source` can show. The clone is
 * removed before returning; hooks and MCP are listed even when they need explicit opt-in to import.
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
      hooks: scanHooks(root),
      mcp: scanMcp(root),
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
 * Resolve a `groups` entry at `group.ref` (or `HEAD`), materialize only its listed skills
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
  const hooks = group.hooks ?? [];
  const mcp = group.mcp ?? [];
  if (skills.length + agents.length + commands.length + hooks.length + mcp.length === 0) {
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
  validateIds("hook", hooks);
  validateIds("mcp", mcp);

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
    style: "html" | "shell" = "html",
  ): void => {
    mkdirSync(dirname(destination), { recursive: true });
    const existing = existsSync(destination) ? readFileSync(destination, "utf8") : null;
    const rendered = renderManagedFile({
      assetPath,
      existingContent: existing,
      managedId,
      meta: { source: "@navori/plugin-npx-skills", version: readCliVersion() },
      config,
      commentStyle: style,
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
        const mapped = agentForTarget(readFileSync(asset, "utf8"), id, target);
        warnings.push(...mapped.warnings);
        if (mapped.content === null) {
          warnings.push(`agent "${id}" skipped for ${target}: unsupported agent format`);
          continue;
        }
        const content = mapped.content;
        writeManaged(destination, asset, `group-${groupId}-agent-${id}`, target, () => content);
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
        const mapped = commandForTarget(readFileSync(asset, "utf8"), id, target);
        warnings.push(...mapped.warnings);
        if (mapped.content === null) {
          warnings.push(`command "${id}" skipped for ${target}: unsupported command format`);
          continue;
        }
        const content = mapped.content;
        writeManaged(destination, asset, `group-${groupId}-command-${id}`, target, () => content);
      }
    }

    for (const id of hooks) {
      const hook = locateHook(root, id);
      if (!hook) {
        throw new SkillGroupError(
          "missing-skill",
          `hook "${id}" was not found in ${group.source} at ${ref}`,
        );
      }
      for (const target of targetList) {
        if (target !== hook.engine || target === undefined || !(target in HOOK_TARGET_ROOTS)) {
          warnings.push(
            `hook "${id}" skipped for ${target ?? "no target"}: only the ${hook.engine} root is portable`,
          );
          continue;
        }
        const destination = join(resolve(cwd, HOOK_TARGET_ROOTS[target]!), `${id}.sh`);
        writeManaged(
          destination,
          join(root, hook.path),
          `group-${groupId}-hook-${id}`,
          target,
          undefined,
          "shell",
        );
        if (existsSync(destination)) chmodSync(destination, 0o755);
      }
    }

    for (const id of mcp) {
      const found = locateMcp(root, id);
      if (!found) {
        throw new SkillGroupError(
          "missing-skill",
          `MCP server "${id}" was not found in ${group.source} at ${ref}`,
        );
      }
      for (const target of targetList) {
        const targetPath = target === undefined ? undefined : MCP_TARGET_PATHS[target];
        if (targetPath === undefined) {
          warnings.push(`MCP server "${id}" skipped for ${target ?? "no target"}: no MCP file`);
          continue;
        }
        const destination = resolve(cwd, targetPath);
        mkdirSync(dirname(destination), { recursive: true });
        let document: Record<string, unknown> = {};
        if (existsSync(destination)) {
          try {
            const parsed = JSON.parse(readFileSync(destination, "utf8")) as unknown;
            if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
              warnings.push(`MCP server "${id}" skipped: ${targetPath} is not a JSON object`);
              continue;
            }
            document = parsed as Record<string, unknown>;
          } catch {
            warnings.push(`MCP server "${id}" skipped: ${targetPath} is not valid JSON`);
            continue;
          }
        }
        const servers =
          document.mcpServers !== null &&
          typeof document.mcpServers === "object" &&
          !Array.isArray(document.mcpServers)
            ? (document.mcpServers as Record<string, unknown>)
            : {};
        servers[id] = found.entry;
        document.mcpServers = servers;
        writeFileAtomic(destination, `${JSON.stringify(document, null, 2)}\n`);
        written.push(relative(cwd, destination).split("\\").join("/"));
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
