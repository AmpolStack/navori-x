/**
 * The fork ships `navx` alongside the official `navori` binary. This guard fails if the
 * user-facing name disappears, or if a bin starts pointing outside the package, which is how a
 * fork could end up overwriting the official CLI.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = join(here, "..", "..");
const repoRoot = join(packageRoot, "..", "..");

interface PackageManifest {
  name: string;
  bin: Record<string, string>;
}

const manifest = JSON.parse(
  readFileSync(join(packageRoot, "package.json"), "utf8"),
) as PackageManifest;

describe("fork identity", () => {
  it("exposes navx on the same entry as navori", () => {
    expect(manifest.bin.navx).toBe("dist/index.js");
    expect(manifest.bin.navori).toBe("dist/index.js");
  });

  it("keeps every bin inside the package", () => {
    for (const [name, target] of Object.entries(manifest.bin)) {
      expect(target.startsWith("dist/"), `${name}: ${target}`).toBe(true);
      expect(target.includes(".."), `${name}: ${target}`).toBe(false);
    }
  });

  it("builds the navx binary from the native crate", () => {
    const cargo = readFileSync(join(repoRoot, "crates", "navori-cli", "Cargo.toml"), "utf8");
    expect(cargo).toMatch(/\[\[bin\]\]\nname = "navx"\npath = "src\/bin\/navx\.rs"/);
    expect(existsSync(join(repoRoot, "crates", "navori-cli", "src", "bin", "navx.rs"))).toBe(true);
  });
});
