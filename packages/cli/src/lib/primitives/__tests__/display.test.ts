import { describe, expect, it } from "vitest";
import { isProtocolInvocation, toNavx } from "../display.ts";

describe("toNavx", () => {
  it("rewrites the command and brand word", () => {
    expect(toNavx("navori render --apply")).toBe("navx render --apply");
    expect(toNavx("USAGE navori init|add")).toBe("USAGE navx init|add");
    expect(toNavx("run 'navori update' first")).toBe("run 'navx update' first");
    expect(toNavx("the navori CLI is outdated")).toBe("the navx CLI is outdated");
  });

  it("keeps file names, packages, paths, env vars and markers", () => {
    for (const text of [
      "navori.config.json",
      "@navori-x/cli",
      ".navori/state/memory",
      "navori-rust",
      "navori:managed",
      "navoriGitignore",
      "myNavori",
      "pnpm --filter navori build",
      "Navori",
      "NAVORI_TS_CLI",
    ])
      expect(toNavx(text), text).toBe(text);
  });

  it("rewrites every standalone occurrence in one pass", () => {
    expect(toNavx("navori gate full; navori status")).toBe("navx gate full; navx status");
    expect(toNavx("navori, then navori.")).toBe("navx, then navori.");
  });

  it("returns the same string when nothing changes", () => {
    const text = "navori.config.json and @navori-x/cli";
    expect(toNavx(text)).toBe(text);
  });

  it("rewrites a color-wrapped command", () => {
    expect(toNavx("\u001b[36mnavori init\u001b[39m")).toBe("\u001b[36mnavx init\u001b[39m");
  });

  it("leaves machine protocols alone", () => {
    for (const argv of [
      ["hook", "codex"],
      ["tools", "session-context"],
      ["codex", "approval", "request"],
      ["gate", "foreign"],
      ["gate", "probe"],
      ["plan", "gate"],
    ])
      expect(isProtocolInvocation(argv), argv.join(" ")).toBe(true);
    for (const argv of [["init"], ["render"], ["gate", "fast"], ["codex", "trust"]])
      expect(isProtocolInvocation(argv), argv.join(" ")).toBe(false);
  });
});
