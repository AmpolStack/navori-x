# Google Antigravity

Antigravity is Google's agent-first IDE, App and CLI. Its project layer is intentionally small and
portable: instructions in `AGENTS.md` / `GEMINI.md`, modular rules under `.agents/rules/`, skills
under `.agents/skills/`, subagents under `.agents/agents/`, and MCP under `.agents/mcp_config.json`.

## Rules

Antigravity loads rules cumulatively from the workspace and its parent folders:

- `<dir>/AGENTS.md` or `<dir>/GEMINI.md` — no frontmatter, always on.
- `<dir>/.agents/AGENTS.md` or `<dir>/.agents/GEMINI.md` — no frontmatter, always on.
- `<dir>/.agents/rules/*.md` — **frontmatter required**, flat directory only.

A rule in `.agents/rules/` is silently ignored without valid frontmatter. Supported keys:

```yaml
---
trigger: model_decision   # always_on | model_decision | glob | manual (required)
description: "..."        # required for model_decision; recommended for all
globs: "*.ts, *.tsx"      # required for glob; comma-separated string
---
```

- `always_on`: full content in every prompt; prefer `AGENTS.md` when frontmatter is not needed.
- `model_decision`: only the path and description are injected; the agent reads the file on demand.
- `glob`: activates for files matching `globs`.
- `manual`: only an explicit `@` mention loads it (the CLI does not support rule mentions).

Limits: 24,000 bytes per rule file, and 20,000 tokens across all active global and `always_on`
rules. `@[label](path)` inlines another file before the limit check; `@filename` only rewrites the
reference to an absolute path.

## Skills

A skill is `.agents/skills/<id>/SKILL.md` (legacy `.agent/skills/` is also read). The folder name is
the id. Frontmatter:

```yaml
---
name: code-review          # optional; defaults to the folder name; lowercase/hyphens
description: Review code  # required; what the agent sees when deciding to use it
---
```

Optional support directories: `references/`, `scripts/`, `examples/`, `resources/`. The agent uses
progressive disclosure: it sees only name and description until it activates the skill. Limits:
24 KB preloaded body, 800 lines or 46,080 bytes per read, and a shared 20,000-token customization
budget. Skills also appear as `/<skill-name>`.

Workflows under `.agents/workflows/` stopped working on **2026-10-19** and migrate to skills.

## Subagents

Custom subagent files live at `.agents/agents/<name>.md` or `.agents/agents/<name>/agent.md`
(global: `~/.gemini/config/agents/`). Frontmatter:

```yaml
---
name: code-auditor          # required
description: Security audit # required; used by the planner to delegate
tools: [read_file, run_command]
mainAgent: false            # selectable as the primary agent (default true)
subagent: true              # invocable via invoke_subagent (default true)
model: inherit              # inherit | flash | pro
commandExecutionPolicy: sandbox # off | auto | eager | sandbox
mcpServers: []
skills: [skills/security-checklist]
---
```

The Markdown body is the system prompt. The tool-name list is validated loosely today; a misspelled
tool may hang the subagent, so render exact names.

## MCP

`.agents/mcp_config.json` (workspace) or `~/.gemini/config/mcp_config.json` (global) contains one
`mcpServers` object. Each server uses `command` (stdio) or `serverUrl` (Streamable HTTP), plus
`args`, `env`, `cwd`, `headers`, `oauth`, `authProviderType`, `enabledTools`, `disabledTools`,
`tools`, and `timeoutSeconds`. Lazy tool loading is the default; `"eager": true` registers a tool
upfront.

## Navori mapping

| Navori artifact | Antigravity destination |
| --- | --- |
| Rules (managed blocks) | `AGENTS.md` plus `.agents/rules/<id>.md` with `trigger` |
| Workflow skills | `.agents/skills/<id>/SKILL.md` |
| Agents | `.agents/agents/<id>.md` |
| Commands | skip: skills are already `/<skill-name>` |
| MCP servers | `.agents/mcp_config.json` under `mcpServers` |

Antigravity does not have an engine-specific command file; a rendered skill is the command. Rules
authored for Claude must be split into plain Markdown under `.agents/rules/` with a trigger, or kept
in `AGENTS.md`. The managed-block comments are harmless in both files.

## Sources

- [Rules](https://antigravity.google/docs/rules) (checked 2026-12-05).
- [Agent skills](https://antigravity.google/docs/skills) (checked 2026-12-05).
- [Custom subagents](https://antigravity.google/docs/subagents) (checked 2026-12-05).
- [MCP](https://antigravity.google/docs/mcp) (checked 2026-12-05).
- [Workflows to skills](https://antigravity.google/docs/migration/workflows-to-skills) (checked
  2026-12-05).
