# Grok Build

Grok Build is xAI's coding agent. It ships two surfaces with **different file layouts**, and the
difference matters for a renderer:

| Surface | Rules | Project skills | Project subagents |
| --- | --- | --- | --- |
| Terminal UI (`grok`) | `AGENTS.md`, `CLAUDE.md`, `.grok/rules/*.md` | `.grok/skills/<id>/SKILL.md` | `.grok/agents/<id>.md` |
| Agents Window | `AGENTS.md`, `CLAUDE.md`, `.grok/rules/*.md` | `.agents/skills/<id>/SKILL.md`, `.cursor/skills/` | `.cursor/agents/<id>.md` (also `.grok/agents/` with third-party imports) |

`~/.agents/skills/` is the only user-level skill root both surfaces read. The Terminal UI also reads
`~/.grok/skills/`.

## Rules

Grok loads, with deeper directories taking precedence:

1. `~/.grok/` global rules.
2. `AGENTS.md`, `Agents.md`, `AGENT.md`, `CLAUDE.md`, `Claude.md`, `CLAUDE.local.md` from the repo
   root down to the working directory.
3. Every `*.md` directly inside `.grok/rules/`.

`.claude/rules/` and `.cursor/rules/` are read for compatibility, but only plain `*.md` files
directly in those directories; `.mdc` files are **not** loaded, and their frontmatter is stripped.
Cursor rules therefore do not carry over as-is. `grok inspect` lists the rule files Grok found.

## Skills

A skill is a directory with a `SKILL.md`. The Agents Window uses the portable `.agents/skills/`
root; the Terminal UI uses `.grok/skills/`. Skills can also live in nested directories; the folder
containing `SKILL.md` is the skill id.

Frontmatter:

```yaml
---
name: my-skill              # required; lowercase, numbers, hyphens; must match the folder
description: When to use it # required; drives automatic selection
paths: "**/*.ts, apps/**"   # optional; comma-separated string or YAML list
disable-model-invocation: true # optional; only /skill-name invokes it
metadata: {}                # optional, free-form
---
```

Skills are also exposed as slash commands. `disable-model-invocation` turns a skill into an explicit
`/skill-name` action.

## Subagents

Terminal UI subagents are Markdown files under `.grok/agents/` (user: `~/.grok/agents/`). The
Agents Window primarily reads `.cursor/agents/` and `.claude/agents/`; `.grok/agents/` is read only
with **Include Third-Party Plugins, Skills, and Other Configs** enabled.

Agents Window frontmatter: `name`, `description`, `model` (`inherit` or a model id), `readonly`,
`is_background`. The body is the system prompt. Terminal UI agents use the same Markdown shape; the
custom-agent file format is less documented than the Agents Window one.

## Commands, workflows, MCP

- A user-invocable skill is the slash command; there is no separate project command file in the
  Terminal UI. Workflows are JavaScript modules under `.grok/workflows/<name>.js`.
- MCP servers are added with `grok mcp add` or in `~/.grok/config.toml` under `mcp_servers`.
- Hooks are configured through Grok's plugin/settings surface; they are not a project-level file
  navori can own without a Grok plugin.

## Navori mapping

For the **Terminal UI**, render:

| Navori artifact | Grok destination |
| --- | --- |
| Rules (managed blocks) | `AGENTS.md` (shared with every engine that reads it) |
| Workflow skills | `.grok/skills/<id>/SKILL.md` |
| Agents | `.grok/agents/<id>.md` |
| Commands | skip: a skill is already a slash command |

For the **Agents Window**, use `.agents/skills/<id>/SKILL.md` and `.cursor/agents/<id>.md` instead.
Do not render `.cursor/rules/*.mdc`: Grok ignores `.mdc` files. Use `.grok/rules/*.md` or
`AGENTS.md` when a rule must be shared.

The managed-block markers are HTML comments, so Grok preserves them as prompt text; the adapter can
keep the same ownership model as Claude/Codex.

## Sources

- [AGENTS.md / project rules](https://docs.grok.com/build/features/project-rules) (checked
  2026-12-05).
- [Agent skills](https://docs.grok.com/build/agents-window/skills) (checked 2026-12-05).
- [Subagents](https://docs.grok.com/build/agents-window/subagents) (checked 2026-12-05).
- [Modes and commands](https://docs.grok.com/build/modes-and-commands) (checked 2026-12-05).
