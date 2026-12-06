/** Engine choices offered by `init` and `configure`; must cover every id in `ENGINES`. */
export const ENGINE_OPTIONS = [
  { value: "claude", label: "Claude Code (.claude/)" },
  { value: "agents-md", label: "AGENTS.md (universal — Cursor / Codex / Gemini read it)" },
  { value: "codex", label: "Codex (full — agents, skills, hooks, MCP)" },
  { value: "cursor", label: "Cursor (.cursor/rules/)" },
  { value: "copilot", label: "Copilot (.github/copilot-instructions.md)" },
  { value: "pi", label: "Pi (.pi/ — extension, agents, hooks; requires Pi >= 1.1.0)" },
  { value: "opencode", label: "OpenCode (.opencode/ — agents, skills, commands)" },
  { value: "grok", label: "Grok Build (.grok/ — rules, skills, agents)" },
  { value: "antigravity", label: "Antigravity (.agents/ — rules, skills, MCP)" },
];
