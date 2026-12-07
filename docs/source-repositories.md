# Source repositories

How to structure a Git repository so `navx add source <link>` (and `navx add group:<id>`) can find
and import **skills, agents/subagents, commands, hooks and MCP servers** for the engines you target.

This guide describes what the importer reads today. It is not the render layout of a target repo:
`navx init`/`render` generate those files from `@navori/core`; this document is for a repository you
publish for others (or reuse across projects).

## Mental model

- A **source** is a Git repository with assets in provider roots.
- A **group** is one entry in `navori.config.json` that names the source, the assets you want and the
  destination engines (`targets`).
- Importing copies only the listed assets, wraps each file in a managed block and pins `ref` to the
  resolved commit SHA.
- Skills are portable across every engine. Agents, commands, hooks and MCP are only partially
  portable; each section below says which targets accept them.

## Recommended neutral layout

The importer looks for a provider-neutral layout first, then each provider's own root:

```text
my-skills-repo/
├─ skills/
│  ├─ api-design/
│  │  ├─ SKILL.md
│  │  └─ references/checklist.md      # copied with the skill
│  └─ postgres/
│     └─ SKILL.md
├─ agents/
│  ├─ reviewer.md                     # or agents/reviewer/agent.md
│  └─ implementer.md
├─ commands/                          # NOT read: see "Commands" below
│  └─ plan.md
├─ .claude/commands/plan.md           # commands must live in a provider root
├─ .claude/hooks/guard.sh             # one hook engine per script
└─ .mcp.json                          # Claude MCP servers
```

Exact search order for a skill id `api-design`:

1. `skills/api-design/SKILL.md`
2. `api-design/SKILL.md`
3. `skills/api-design.md`
4. `api-design.md`
5. `.claude/skills/api-design/SKILL.md`
6. `.agents/skills/api-design/SKILL.md`
7. `.opencode/skills/api-design/SKILL.md`
8. `.grok/skills/api-design/SKILL.md`
9. `.cursor/skills/api-design/SKILL.md`

The neutral `skills/` root wins over provider roots. A skill directory is copied recursively, so
`references/`, scripts or templates beside `SKILL.md` travel with it.

## Skills

```markdown
---
name: api-design
description: Design HTTP APIs with stable contracts. Use when planning routes or payloads.
---

# API design

1. Define the contract first.
2. Version breaking changes.
```

- `name` and `description` are the only required frontmatter keys.
- Keep the id kebab-case: it becomes the directory name in every target.
- A skill is accepted by **every** engine; only the destination root changes.

## Agents and subagents

Agents are Markdown files, usually with Claude Code frontmatter:

```markdown
---
name: reviewer
description: Review a diff for correctness, security and regressions.
tools: Read, Grep, Bash
---

You are a reviewer. Read the diff, report findings by severity, and cite `file:line`.
```

Locations read: `.claude/agents/<id>.md`, `.opencode/agents/<id>.md`, `.grok/agents/<id>.md`,
`.agents/agents/<id>.md`, `.cursor/agents/<id>.md`, and the neutral `agents/<id>.md` (or
`agents/<id>/agent.md`).

Mapping per destination target:

| Target | What happens |
| --- | --- |
| `claude` | Copied as written. |
| `cursor` | Copied as written. |
| `opencode` | Frontmatter rewritten: `mode` is preserved when declared (omitted with a warning when absent); `maxTurns` becomes `steps`; `tools` becomes `permissions`. `Agent(a, b)` becomes `deny *` + `allow a` + `allow b`; a bare `Bash` is denied with a warning until the source lists commands (`Bash(cmd1, cmd2)`). |
| `grok` | Frontmatter rewritten to `name` + `description`; `readonly: true` unless the source lists `Write` or `Edit`. |
| `codex`, `pi`, `antigravity`, `agents-md` | **Skipped with a warning**: these targets have no Markdown agent file in the importer. |

Write agent bodies without engine-specific paths so one file can serve several targets. Security
keys the target cannot honor (`disable-model-invocation`, `permission-mode`) are dropped with a
warning instead of being copied inert.

## Commands

Commands are Markdown prompt files:

```markdown
---
description: Plan a task before touching code.
---

Read the ticket, produce a numbered plan, and stop before writing files.
```

Commands are only read from `.claude/commands/<id>.md` and `.opencode/commands/<id>.md`. A neutral
`commands/` directory is **not** scanned, by design: there is no shared command format.

For OpenCode, `context: fork` becomes `subagent: true`. `disable-model-invocation` has no OpenCode
equivalent, so it is dropped with a warning instead of being copied inert.

| Target | Accepted |
| --- | --- |
| `claude` | Yes → `.claude/commands/<id>.md` |
| `opencode` | Yes → `.opencode/commands/<id>.md` |
| any other | Skipped with a warning |

If you want one command in both, commit it twice (identical body is fine) or keep only the provider
you actually use.

## Hooks

Hooks are shell scripts named `<id>.sh`:

```bash
#!/usr/bin/env bash
# Refuse `rm -rf` unless the user approved it.
input=$(cat)
printf '%s' "$input" | grep -q 'rm -rf' && {
  echo "blocked: rm -rf needs explicit approval" >&2
  exit 2
}
exit 0
```

Source roots and their engine:

| Source root | Engine |
| --- | --- |
| `.claude/hooks/<id>.sh` | `claude` |
| `.codex/hooks/<id>.sh` | `codex` |
| `.pi/navori/hooks/<id>.sh` | `pi` |

Rules:

- A hook is copied **only to the same engine's root**. A Claude hook cannot be imported for
  OpenCode; the importer warns and skips it.
- The file is wrapped in a managed block and made executable (`755`).
- The hook is **not registered** in `settings.json`/config. Review it and register it yourself.
- Opt-in only: `add source --hooks`.

## MCP servers

MCP servers are JSON entries under `mcpServers`:

```json
{
  "mcpServers": {
    "demo": { "command": "demo-mcp", "args": ["serve"] }
  }
}
```

Read from:

| Source file | Engine | Destination |
| --- | --- | --- |
| `.mcp.json` | `claude` | `.mcp.json` |
| `.agents/mcp_config.json` | `antigravity` | `.agents/mcp_config.json` |

- The importer merges the server into the destination file; it never rewrites the whole config.
- Only Claude and Antigravity are supported. Codex, OpenCode and Pi are skipped with a warning.
- Opt-in only: `add source --mcp`.

## Provider reference trees

### Claude Code

```text
.claude/
├─ skills/<id>/SKILL.md
├─ agents/<id>.md
├─ commands/<id>.md
└─ hooks/<id>.sh
.mcp.json
```

### OpenCode

```text
.opencode/
├─ skills/<id>/SKILL.md
├─ agents/<id>.md          # mode/permissions rewritten on import
└─ commands/<id>.md
```

OpenCode accepts no hooks or MCP through the importer.

### Grok Build

```text
.grok/
├─ skills/<id>/SKILL.md
├─ agents/<id>.md          # readonly added unless the agent can write
└─ rules/*.md              # rendered prose, not imported
```

### Cursor

```text
.cursor/
├─ skills/<id>/SKILL.md
└─ agents/<id>.md
```

Cursor rules are prose rendered by navori; they are not part of the importer.

### Google Antigravity

```text
.agents/
├─ skills/<id>/SKILL.md
├─ rules/*.md              # rendered prose, not imported
└─ mcp_config.json         # MCP servers
```

Antigravity has no Markdown agents or commands in the importer.

### Codex and Pi

```text
.agents/skills/<id>/SKILL.md     # shared skills
.codex/hooks/<id>.sh            # Codex hooks
.pi/navori/hooks/<id>.sh        # Pi hooks
```

Codex and Pi share the `.agents/skills` root. Their hooks are imported only to their own engine.
Agents from `.agents/agents` are catalogued but skipped for these targets.

## Wiring a group

```json
{
  "groups": {
    "acme-harness": {
      "source": "github:acme/agent-skills",
      "ref": "v1.2.0",
      "skills": ["api-design", "postgres"],
      "agents": ["reviewer"],
      "commands": ["plan"],
      "hooks": ["guard"],
      "mcp": ["demo"],
      "targets": ["claude", "opencode"]
    }
  }
}
```

```bash
navx add group:acme-harness
navx add group:acme-harness --target claude,opencode,grok
navx add source github:acme/agent-skills --yes --hooks --mcp
```

`add source` scans the repository and stores the resolved SHA in `ref`. Without `targets`, skills
go to the shared `.agents/skills` root; agents/commands/hooks/MCP use their per-engine roots.

## Verifying a source locally

```bash
# Any Git URL or a local path
git init /tmp/source && cp -r skills agents .claude /tmp/source/
navx add source file:///tmp/source --yes --hooks --mcp --target claude
```

Check the console for `skipped for <target>: unsupported ...` warnings and inspect:

```bash
find .claude .opencode .grok .agents -type f 2>/dev/null | sort
cat navori.config.json
```

## Checklist

- [ ] Ids are kebab-case and match their directories.
- [ ] Every skill has `SKILL.md` with `name` and `description`.
- [ ] Agent frontmatter is engine-neutral (`tools` only, no absolute paths).
- [ ] Commands live under `.claude/commands` and/or `.opencode/commands`.
- [ ] Hook scripts are POSIX `sh`/`bash` and safe to re-read from stdin.
- [ ] MCP entries use `command` + `args` (no secrets committed).
- [ ] `navx add source … --yes` finishes without unexpected `skipped` warnings.

## Limits

- No neutral `commands/` root; commands are Claude/OpenCode only.
- Hooks are not registered automatically.
- MCP import supports Claude and Antigravity only.
- Antigravity has no subagent files in the importer.
- `opencode`, `grok` and `antigravity` files are rendered by the native binary (Linux/macOS); the
  TypeScript fallback used on Windows detects and stores them but does not render them.
