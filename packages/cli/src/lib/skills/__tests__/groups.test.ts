import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";

import { NavoriConfigSchema } from "../../config/schema.ts";
import {
  localSourceUrl,
  materializeSkillGroup,
  scanSkillSource,
  skillGroupSourceUrl,
  sourceSlug,
  SkillGroupError,
  type SkillGroupSpec,
} from "../groups.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function scratch(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `navori-group-${name}-`));
  roots.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf-8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function commit(repo: string, message: string): string {
  git(repo, ["add", "-A"]);
  git(repo, [
    "-c",
    "user.name=test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    message,
  ]);
  return git(repo, ["rev-parse", "HEAD"]);
}

function skill(repo: string, id: string, body: string): void {
  const dir = join(repo, "skills", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "SKILL.md"),
    `---\nname: ${id}\ndescription: ${id} skill\n---\n\n${body}\n`,
  );
}

function fixture(): {
  repo: string;
  source: string;
  config: ReturnType<typeof NavoriConfigSchema.parse>;
} {
  const repo = scratch("repo");
  git(repo, ["init", "-q"]);
  skill(repo, "api-design", "API design body.");
  skill(repo, "db-migrations", "DB migrations body.");
  skill(repo, "other", "Other body.");
  commit(repo, "init");
  return {
    repo,
    source: localSourceUrl(repo),
    config: NavoriConfigSchema.parse({ name: "demo", preset: "custom", engines: ["claude"] }),
  };
}

describe("materializeSkillGroup", () => {
  it("materializes only the selected skills and pins the commit", () => {
    const { repo, source, config } = fixture();
    const cwd = scratch("cwd");
    const group: SkillGroupSpec = { source, skills: ["api-design"] };

    const result = materializeSkillGroup(cwd, "backend", group, config);

    expect(result.ref).toBe(git(repo, ["rev-parse", "HEAD"]));
    expect(result.written).toEqual([".agents/skills/api-design/SKILL.md"]);
    const content = readFileSync(join(cwd, ".agents/skills/api-design/SKILL.md"), "utf8");
    expect(content).toContain('navori:managed id="group-backend-api-design"');
    expect(content).toContain("API design body.");
    expect(existsSync(join(cwd, ".agents/skills/db-migrations"))).toBe(false);
    expect(existsSync(join(cwd, ".agents/skills/other"))).toBe(false);
  });

  it("honors a pinned ref instead of the repository HEAD", () => {
    const { repo, source, config } = fixture();
    const first = git(repo, ["rev-parse", "HEAD"]);
    skill(repo, "api-design", "Changed body.");
    commit(repo, "change");

    const cwd = scratch("cwd");
    const result = materializeSkillGroup(
      cwd,
      "backend",
      { source, skills: ["api-design"], ref: first },
      config,
    );

    expect(result.ref).toBe(first);
    expect(readFileSync(join(cwd, ".agents/skills/api-design/SKILL.md"), "utf8")).toContain(
      "API design body.",
    );
  });

  it("rejects a skill the source does not contain", () => {
    const { source, config } = fixture();
    const cwd = scratch("cwd");
    expect(() =>
      materializeSkillGroup(cwd, "backend", { source, skills: ["missing"] }, config),
    ).toThrowError(SkillGroupError);
    try {
      materializeSkillGroup(cwd, "backend", { source, skills: ["missing"] }, config);
    } catch (error) {
      expect((error as SkillGroupError).code).toBe("missing-skill");
    }
  });

  it("rejects a traversal-shaped skill id", () => {
    const { source, config } = fixture();
    const cwd = scratch("cwd");
    try {
      materializeSkillGroup(cwd, "backend", { source, skills: ["../evil"] }, config);
      throw new Error("expected a rejection");
    } catch (error) {
      expect((error as SkillGroupError).code).toBe("invalid-skill");
    }
  });

  it("rejects an invalid group id and duplicate skills", () => {
    const { source, config } = fixture();
    const cwd = scratch("cwd");
    for (const [groupId, skills, code] of [
      ["Back End", ["api-design"], "invalid-group"],
      ["backend", ["api-design", "api-design"], "invalid-skill"],
    ] as const) {
      try {
        materializeSkillGroup(cwd, groupId, { source, skills: [...skills] }, config);
        throw new Error("expected a rejection");
      } catch (error) {
        expect((error as SkillGroupError).code).toBe(code);
      }
    }
  });

  it("reports a source repository with no skills as a missing skill", () => {
    const repo = scratch("empty-repo");
    git(repo, ["init", "-q"]);
    writeFileSync(join(repo, "README.md"), "no skills here\n");
    commit(repo, "empty");
    const cwd = scratch("cwd");
    try {
      materializeSkillGroup(
        cwd,
        "backend",
        { source: localSourceUrl(repo), skills: ["api-design"] },
        fixture().config,
      );
      throw new Error("expected a rejection");
    } catch (error) {
      expect((error as SkillGroupError).code).toBe("missing-skill");
    }
  });

  it("rejects an unsupported source scheme", () => {
    const { config } = fixture();
    const cwd = scratch("cwd");
    try {
      materializeSkillGroup(
        cwd,
        "backend",
        { source: "http://example.test/x", skills: ["a"] },
        config,
      );
      throw new Error("expected a rejection");
    } catch (error) {
      expect((error as SkillGroupError).code).toBe("invalid-source");
    }
  });

  it("maps github:owner/repo to its clone URL", () => {
    expect(skillGroupSourceUrl("github:acme/skills-backend")).toBe(
      "https://github.com/acme/skills-backend.git",
    );
  });

  it("finds skills in provider roots and writes the selected target root", () => {
    const repo = scratch("provider-repo");
    git(repo, ["init", "-q"]);
    const dir = join(repo, ".opencode/skills/api-design");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "SKILL.md"),
      "---\nname: api-design\ndescription: API design\n---\n\nProvider body.\n",
    );
    commit(repo, "provider layout");
    const cwd = scratch("provider-cwd");
    const config = NavoriConfigSchema.parse({
      name: "demo",
      preset: "custom",
      engines: ["opencode"],
    });

    const result = materializeSkillGroup(
      cwd,
      "backend",
      { source: localSourceUrl(repo), skills: ["api-design"], targets: ["opencode"] },
      config,
    );

    expect(result.written).toEqual([".opencode/skills/api-design/SKILL.md"]);
    expect(readFileSync(join(cwd, ".opencode/skills/api-design/SKILL.md"), "utf8")).toContain(
      "Provider body.",
    );
    expect(existsSync(join(cwd, ".agents/skills/api-design"))).toBe(false);
  });

  it("materializes into every target and accepts a CLI target override", () => {
    const { source, config } = fixture();
    const cwd = scratch("multi-target");
    const result = materializeSkillGroup(
      cwd,
      "backend",
      { source, skills: ["api-design"] },
      config,
      "opencode",
      ["claude", "opencode"],
    );
    expect(result.written).toEqual([
      ".claude/skills/api-design/SKILL.md",
      ".opencode/skills/api-design/SKILL.md",
    ]);
  });

  it("rejects an unknown target engine", () => {
    const { source, config } = fixture();
    const cwd = scratch("bad-target");
    try {
      materializeSkillGroup(
        cwd,
        "backend",
        { source, skills: ["api-design"] },
        config,
        "opencode",
        ["not-an-engine"],
      );
      throw new Error("expected a rejection");
    } catch (error) {
      expect((error as SkillGroupError).code).toBe("invalid-target");
    }
  });

  it("catalogues provider skills, agents, commands, hooks and MCP without writing", () => {
    const repo = scratch("catalog-repo");
    git(repo, ["init", "-q"]);
    const files: Record<string, string> = {
      ".opencode/skills/api-design/SKILL.md": "---\nname: api-design\n---\n\nBody.\n",
      ".claude/agents/reviewer.md": "---\nname: reviewer\n---\n\nReview.\n",
      ".opencode/commands/plan.md": "---\ndescription: plan\n---\n\nPlan.\n",
      ".claude/hooks/guard.sh": "#!/bin/sh\n",
      ".mcp.json": '{"mcpServers":{"demo":{"command":"demo"}}}\n',
    };
    for (const [path, content] of Object.entries(files)) {
      mkdirSync(join(repo, path, ".."), { recursive: true });
      writeFileSync(join(repo, path), content);
    }
    commit(repo, "catalog");

    const catalog = scanSkillSource(localSourceUrl(repo));
    expect(catalog.skills.map((asset) => asset.id)).toContain("api-design");
    expect(catalog.agents.map((asset) => asset.id)).toContain("reviewer");
    expect(catalog.commands.map((asset) => asset.id)).toContain("plan");
    expect(catalog.hooks.map((hook) => hook.id)).toContain("guard");
    expect(catalog.mcp.map((server) => server.id)).toContain("demo");
    expect(catalog.ref).toBe(git(repo, ["rev-parse", "HEAD"]));
  });

  it("builds a stable kebab-case group id from the source", () => {
    expect(sourceSlug("github:acme/agent-skills")).toBe("acme-agent-skills");
    expect(sourceSlug("https://github.com/acme/agent-skills.git")).toBe("acme-agent-skills");
  });

  it("maps agents and commands per target and warns on unsupported roots", () => {
    const repo = scratch("mapping-repo");
    git(repo, ["init", "-q"]);
    mkdirSync(join(repo, ".claude/agents"), { recursive: true });
    writeFileSync(
      join(repo, ".claude/agents/reviewer.md"),
      "---\nname: reviewer\ndescription: Review\ntools: Read, Bash\n---\n\nBody.\n",
    );
    mkdirSync(join(repo, ".claude/commands"), { recursive: true });
    writeFileSync(
      join(repo, ".claude/commands/plan.md"),
      "---\ndescription: Plan\n---\n\nPlan body.\n",
    );
    commit(repo, "mapping");
    const cwd = scratch("mapping-cwd");
    const config = NavoriConfigSchema.parse({
      name: "demo",
      preset: "custom",
      engines: ["claude", "grok"],
    });

    const result = materializeSkillGroup(
      cwd,
      "mapping",
      {
        source: localSourceUrl(repo),
        agents: ["reviewer"],
        commands: ["plan"],
        targets: ["claude", "grok"],
      },
      config,
    );

    expect(readFileSync(join(cwd, ".grok/agents/reviewer.md"), "utf8")).toContain("readonly: true");
    expect(existsSync(join(cwd, ".claude/agents/reviewer.md"))).toBe(true);
    expect(existsSync(join(cwd, ".claude/commands/plan.md"))).toBe(true);
    expect(existsSync(join(cwd, ".grok/commands/plan.md"))).toBe(false);
    expect(result.warnings.some((warning) => warning.includes('command "plan"'))).toBe(true);
  });

  it("maps Claude agent permissions to OpenCode without turning a whitelist into deny-all", () => {
    const repo = scratch("opencode-permissions-repo");
    git(repo, ["init", "-q"]);
    mkdirSync(join(repo, ".claude/agents"), { recursive: true });
    writeFileSync(
      join(repo, ".claude/agents/worker.md"),
      "---\nname: worker\ndescription: Worker\ntools: Read, Glob, Grep, Bash, Agent(a, b)\n---\n\nBody.\n",
    );
    mkdirSync(join(repo, ".claude/commands"), { recursive: true });
    writeFileSync(
      join(repo, ".claude/commands/forked.md"),
      "---\ndescription: Forked\ncontext: fork\ndisable-model-invocation: true\n---\n\nCommand body.\n",
    );
    commit(repo, "permissions");
    const cwd = scratch("opencode-permissions-cwd");
    const config = NavoriConfigSchema.parse({
      name: "demo",
      preset: "custom",
      engines: ["opencode"],
    });

    const result = materializeSkillGroup(
      cwd,
      "permissions",
      {
        source: localSourceUrl(repo),
        agents: ["worker"],
        commands: ["forked"],
        targets: ["opencode"],
      },
      config,
    );

    const agent = readFileSync(join(cwd, ".opencode/agents/worker.md"), "utf8");
    expect(agent).not.toContain("mode:");
    expect(agent).toContain('resource: "*"');
    expect(agent).toContain('resource: "a"');
    expect(agent).toContain('resource: "b"');
    expect(agent.match(/action: subagent/g)).toHaveLength(3);
    expect(agent).toContain("effect: allow");
    expect(agent).toContain("action: shell");
    expect(agent).toContain("effect: deny");

    const command = readFileSync(join(cwd, ".opencode/commands/forked.md"), "utf8");
    expect(command).toContain("subagent: true");
    expect(command).not.toContain("context:");
    expect(command).not.toContain("disable-model-invocation");

    expect(result.warnings.some((warning) => warning.includes("no `mode`"))).toBe(true);
    expect(result.warnings.some((warning) => warning.includes("bare `Bash`"))).toBe(true);
    expect(result.warnings.some((warning) => warning.includes("disable-model-invocation"))).toBe(
      true,
    );
  });

  it("preserves a declared OpenCode mode and maps a listed Bash", () => {
    const repo = scratch("opencode-mode-repo");
    git(repo, ["init", "-q"]);
    mkdirSync(join(repo, ".claude/agents"), { recursive: true });
    writeFileSync(
      join(repo, ".claude/agents/lead.md"),
      "---\nname: lead\ndescription: Lead\nmode: primary\ntools: Read, Bash(git status, npm test)\n---\n\nBody.\n",
    );
    commit(repo, "mode");
    const cwd = scratch("opencode-mode-cwd");
    const config = NavoriConfigSchema.parse({
      name: "demo",
      preset: "custom",
      engines: ["opencode"],
    });

    const result = materializeSkillGroup(
      cwd,
      "mode",
      { source: localSourceUrl(repo), agents: ["lead"], targets: ["opencode"] },
      config,
    );

    const agent = readFileSync(join(cwd, ".opencode/agents/lead.md"), "utf8");
    expect(agent).toContain("mode: primary");
    expect(agent).toContain('resource: "git status"');
    expect(agent).toContain('resource: "npm test"');
    expect(result.warnings.some((warning) => warning.includes("bare `Bash`"))).toBe(false);
  });

  it("imports hooks and MCP with opt-in and merges the target config", () => {
    const repo = scratch("hook-mcp-repo");
    git(repo, ["init", "-q"]);
    mkdirSync(join(repo, ".claude/hooks"), { recursive: true });
    writeFileSync(join(repo, ".claude/hooks/guard.sh"), "#!/bin/sh\necho guard\n");
    writeFileSync(
      join(repo, ".mcp.json"),
      '{"mcpServers":{"demo":{"command":"demo","args":["serve"]}}}\n',
    );
    commit(repo, "hook mcp");
    const cwd = scratch("hook-mcp-cwd");
    const config = NavoriConfigSchema.parse({
      name: "demo",
      preset: "custom",
      engines: ["claude"],
    });

    const result = materializeSkillGroup(
      cwd,
      "extra",
      {
        source: localSourceUrl(repo),
        hooks: ["guard"],
        mcp: ["demo"],
        targets: ["claude"],
      },
      config,
    );

    expect(existsSync(join(cwd, ".claude/hooks/guard.sh"))).toBe(true);
    expect(readFileSync(join(cwd, ".mcp.json"), "utf8")).toContain('"demo"');
    expect(result.written).toEqual([".claude/hooks/guard.sh", ".mcp.json"]);
  });

  it("surfaces a Git failure as a git error", () => {
    const { config } = fixture();
    const cwd = scratch("cwd");
    try {
      materializeSkillGroup(
        cwd,
        "backend",
        { source: localSourceUrl(join(scratch("missing"), "repo")), skills: ["api-design"] },
        config,
      );
      throw new Error("expected a rejection");
    } catch (error) {
      expect((error as SkillGroupError).code).toBe("git");
    }
  });

  it.skipIf(process.platform === "win32")("rejects a symlink inside a skill directory", () => {
    const { repo, source, config } = fixture();
    symlinkSync("/etc/passwd", join(repo, "skills", "api-design", "leak"));
    commit(repo, "symlink");
    const cwd = scratch("cwd");
    try {
      materializeSkillGroup(cwd, "backend", { source, skills: ["api-design"] }, config);
      throw new Error("expected a rejection");
    } catch (error) {
      expect((error as SkillGroupError).code).toBe("unsafe-file");
    }
  });
});
