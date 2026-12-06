import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCommand } from "citty";

import { addCommand } from "../add.ts";
import { readConfig, writeConfig } from "../../lib/config/config.ts";
import { localSourceUrl, sourceSlug } from "../../lib/skills/groups.ts";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function scratch(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `navori-add-group-${name}-`));
  roots.push(dir);
  return dir;
}

function git(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, { cwd, encoding: "utf-8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

function commit(repo: string): string {
  git(repo, ["add", "-A"]);
  git(repo, ["-c", "user.name=test", "-c", "user.email=test@example.com", "commit", "-qm", "init"]);
  return git(repo, ["rev-parse", "HEAD"]);
}

function writeSkill(repo: string, id: string): void {
  const dir = join(repo, "skills", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "SKILL.md"),
    `---\nname: ${id}\ndescription: ${id} skill\n---\n\n${id} body.\n`,
  );
}

describe("add group:<id>", () => {
  it("materializes the configured group and pins its ref", async () => {
    const repo = scratch("repo");
    git(repo, ["init", "-q"]);
    writeSkill(repo, "api-design");
    writeSkill(repo, "other");
    const sha = commit(repo);

    const cwd = scratch("cwd");
    writeConfig(join(cwd, "navori.config.json"), {
      name: "demo",
      preset: "custom",
      engines: ["claude"],
      skillGroups: {
        backend: { source: localSourceUrl(repo), skills: ["api-design"] },
      },
    });

    await runCommand(addCommand, {
      rawArgs: ["group:backend", "--engine", "opencode", "--cwd", cwd],
    });

    expect(existsSync(join(cwd, ".agents/skills/api-design/SKILL.md"))).toBe(true);
    expect(existsSync(join(cwd, ".agents/skills/other"))).toBe(false);
    expect(readConfig(join(cwd, "navori.config.json")).skillGroups?.backend?.ref).toBe(sha);
    expect(readFileSync(join(cwd, ".agents/skills/api-design/SKILL.md"), "utf8")).toContain(
      "api-design body.",
    );
  });

  it("rejects a group that is not declared", async () => {
    const cwd = scratch("cwd");
    writeConfig(join(cwd, "navori.config.json"), {
      name: "demo",
      preset: "custom",
      engines: ["claude"],
    });

    await runCommand(addCommand, { rawArgs: ["group:missing", "--cwd", cwd] });

    expect(process.exitCode).toBe(1);
    process.exitCode = undefined;
  });

  it("honors --target and the group targets over the legacy shared root", async () => {
    const repo = scratch("target-repo");
    git(repo, ["init", "-q"]);
    writeSkill(repo, "api-design");
    commit(repo);

    const cwd = scratch("target-cwd");
    writeConfig(join(cwd, "navori.config.json"), {
      name: "demo",
      preset: "custom",
      engines: ["opencode"],
      skillGroups: {
        backend: {
          source: localSourceUrl(repo),
          skills: ["api-design"],
          targets: ["grok"],
        },
      },
    });

    await runCommand(addCommand, { rawArgs: ["group:backend", "--cwd", cwd] });
    expect(existsSync(join(cwd, ".grok/skills/api-design/SKILL.md"))).toBe(true);
    expect(existsSync(join(cwd, ".agents/skills/api-design"))).toBe(false);

    await runCommand(addCommand, {
      rawArgs: ["group:backend", "--target", "opencode", "--cwd", cwd],
    });
    expect(existsSync(join(cwd, ".opencode/skills/api-design/SKILL.md"))).toBe(true);
  });

  it("explores a source with --yes and imports its skills, agents and commands", async () => {
    const repo = scratch("source-repo");
    git(repo, ["init", "-q"]);
    writeSkill(repo, "api-design");
    mkdirSync(join(repo, ".claude/agents"), { recursive: true });
    writeFileSync(
      join(repo, ".claude/agents/reviewer.md"),
      "---\nname: reviewer\ndescription: Review code\ntools: Read, Bash\n---\n\nReview body.\n",
    );
    mkdirSync(join(repo, ".opencode/commands"), { recursive: true });
    writeFileSync(
      join(repo, ".opencode/commands/plan.md"),
      "---\ndescription: Plan work\n---\n\nPlan body.\n",
    );
    mkdirSync(join(repo, ".claude/hooks"), { recursive: true });
    writeFileSync(join(repo, ".claude/hooks/guard.sh"), "#!/bin/sh\necho guard\n");
    writeFileSync(
      join(repo, ".mcp.json"),
      '{"mcpServers":{"demo":{"command":"demo","args":["serve"]}}}\n',
    );
    const sha = commit(repo);

    const cwd = scratch("source-cwd");
    writeConfig(join(cwd, "navori.config.json"), {
      name: "demo",
      preset: "custom",
      engines: ["claude", "opencode"],
    });

    await runCommand(addCommand, {
      rawArgs: ["source", localSourceUrl(repo), "--yes", "--hooks", "--mcp", "--cwd", cwd],
    });

    const groupId = sourceSlug(localSourceUrl(repo));
    expect(existsSync(join(cwd, ".opencode/skills/api-design/SKILL.md"))).toBe(true);
    expect(existsSync(join(cwd, ".opencode/agents/reviewer.md"))).toBe(true);
    expect(existsSync(join(cwd, ".opencode/commands/plan.md"))).toBe(true);
    expect(existsSync(join(cwd, ".claude/hooks/guard.sh"))).toBe(true);
    expect(readFileSync(join(cwd, ".mcp.json"), "utf8")).toContain('"demo"');
    expect(readFileSync(join(cwd, ".opencode/agents/reviewer.md"), "utf8")).toContain(
      "mode: subagent",
    );
    expect(readFileSync(join(cwd, ".opencode/commands/plan.md"), "utf8")).toContain("Plan body.");
    expect(readConfig(join(cwd, "navori.config.json")).skillGroups?.[groupId]).toMatchObject({
      source: localSourceUrl(repo),
      ref: sha,
      skills: ["api-design"],
      agents: ["reviewer"],
      commands: ["plan"],
      hooks: ["guard"],
      mcp: ["demo"],
      targets: ["claude", "opencode"],
    });
  });
});
