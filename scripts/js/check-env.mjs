import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isMain } from "./is-main.mjs";
import { exitOnHelp } from "./script-help.mjs";

/**
 * Portable toolchain check for a fresh clone.
 *
 * Reads the versions from the files that already pin them (`.nvmrc`,
 * `package.json#packageManager`, `rust-toolchain.toml`) instead of duplicating
 * them here, so a version bump only has to touch the source of truth.
 *
 * Never installs anything: it reports what is missing and prints the install
 * command for the current platform. `docs/setup.md` has the full walkthrough.
 *
 * Usage:
 *   node scripts/js/check-env.mjs
 *   bun run check:env
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const USAGE = `usage: node scripts/js/check-env.mjs

Checks Node, Bun, Git, jq, zsh and the Rust toolchain against the versions pinned in
.nvmrc, package.json and rust-toolchain.toml. On Windows the Rust workspace is
checked inside WSL because crates/navori-core uses std::os::unix.

Exit code: 0 when every required tool is usable, 1 otherwise.
Set NAVORI_WSL_DISTRO to override the WSL distro (default: Ubuntu).`;

const PLATFORM_FIXES = {
  win32: {
    node: ["winget install --id Schniz.fnm -e", "fnm install", "fnm use"],
    bun: ['powershell -c "irm bun.sh/install.ps1 | iex"'],
    git: ["winget install --id Git.Git -e"],
  },
  darwin: {
    node: ["brew install fnm", "fnm install", "fnm use"],
    bun: ["brew install oven-sh/bun/bun"],
    git: ["brew install git"],
    jq: ["brew install jq"],
    zsh: ["brew install zsh"],
  },
  linux: {
    node: ["curl -fsSL https://fnm.vercel.app/install | bash", "fnm install", "fnm use"],
    bun: ["curl -fsSL https://bun.sh/install | bash"],
    git: ["sudo apt-get install -y git   # or your distribution's package manager"],
    jq: ["sudo apt-get install -y jq   # or your distribution's package manager"],
    zsh: ["sudo apt-get install -y zsh   # or your distribution's package manager"],
  },
};

const fixes = PLATFORM_FIXES[process.platform] ?? PLATFORM_FIXES.linux;

/** Runs a command and returns trimmed stdout, or null when it cannot run. */
function run(command, args, options = {}) {
  try {
    return execFileSync(command, args, {
      cwd: options.cwd ?? ROOT,
      encoding: "utf8",
      timeout: options.timeout ?? 15000,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (error) {
    const stdout = typeof error?.stdout === "string" ? error.stdout.trim() : "";
    return stdout || null;
  }
}

/** Parses `1.99.1`, `v26.13.0` or `>=26` into [major, minor, patch]. */
function parseVersion(text) {
  const match = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(text ?? "");
  if (!match) return null;
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

/** Negative when `a` < `b`, zero when equal, positive when `a` > `b`. */
function compareVersions(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function readText(name) {
  return readFileSync(join(ROOT, name), "utf8");
}

const pkg = JSON.parse(readText("package.json"));
const nodePin = readText(".nvmrc").trim();
const nodeRange = pkg.engines?.node ?? nodePin;
const nodeFloor = parseVersion(nodeRange);
const bunPin = (pkg.packageManager ?? "").replace(/^bun@/, "");
const rustPin =
  /^\s*channel\s*=\s*"([^"]+)"/m.exec(readText("rust-toolchain.toml"))?.[1] ?? null;

function rustFixes() {
  if (process.platform === "win32") {
    return [
      "wsl --install -d Ubuntu    # then reopen the terminal",
      'wsl -d Ubuntu -- bash -lc "sudo apt-get update && sudo apt-get install -y build-essential curl git unzip jq locales && sudo locale-gen en_US.UTF-8 && curl --proto \'=https\' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y"',
      `wsl -d Ubuntu -- bash -lc "rustup toolchain install ${rustPin}"`,
    ];
  }
  return [
    "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y",
    'source "$HOME/.cargo/env"',
    `rustup toolchain install ${rustPin}`,
  ];
}

function wslNodeFixes() {
  return [
    'wsl -d Ubuntu -- bash -ic "curl -fsSL https://fnm.vercel.app/install | bash"',
    `wsl -d Ubuntu -- bash -ic "fnm install ${nodePin} && fnm use ${nodePin} && fnm default ${nodePin}"`,
  ];
}

function checkNode() {
  const raw = run("node", ["--version"]);
  const current = parseVersion(raw);
  if (raw === null || current === null) {
    return { status: "fail", detail: "not found", fixes: fixes.node };
  }
  if (nodeFloor !== null && compareVersions(current, nodeFloor) < 0) {
    return {
      status: "fail",
      detail: `${raw} (required ${nodeRange}, .nvmrc ${nodePin})`,
      fixes: fixes.node,
    };
  }
  return {
    status: "ok",
    detail: `${raw} (required ${nodeRange}, .nvmrc ${nodePin})`,
    fixes: [],
  };
}

function checkBun() {
  const raw = run("bun", ["--version"]);
  const current = parseVersion(raw);
  if (raw === null || current === null) {
    return { status: "fail", detail: "not found", fixes: fixes.bun };
  }
  if (bunPin && compareVersions(current, parseVersion(bunPin)) < 0) {
    return { status: "fail", detail: `${raw} (pinned ${bunPin})`, fixes: fixes.bun };
  }
  return { status: "ok", detail: `${raw} (pinned ${bunPin})`, fixes: [] };
}

function checkGit() {
  const raw = run("git", ["--version"]);
  return raw === null
    ? { status: "fail", detail: "not found", fixes: fixes.git }
    : { status: "ok", detail: raw, fixes: [] };
}

function checkJq() {
  const raw = run("jq", ["--version"]);
  return raw === null
    ? {
        status: "fail",
        detail: "not found; the audit hooks and parity tests need it",
        fixes: fixes.jq ?? ["Install jq with your package manager."],
      }
    : { status: "ok", detail: raw, fixes: [] };
}

function checkZsh() {
  const raw = run("zsh", ["--version"]);
  return raw === null
    ? {
        status: "fail",
        detail: "not found; the asset suites run hooks under zsh",
        fixes: fixes.zsh ?? ["Install zsh with your package manager."],
      }
    : { status: "ok", detail: raw, fixes: [] };
}

function checkNativeRust() {
  const rustup = run("rustup", ["toolchain", "list"], { cwd: homedir() });
  if (rustup !== null) {
    const installed = rustup
      .split(/\r?\n/)
      .some((line) => line.trim().startsWith(rustPin ?? ""));
    return installed
      ? { status: "ok", detail: `${rustPin} (rustup)`, fixes: [] }
      : {
          status: "fail",
          detail: `rustup is installed but has no ${rustPin} toolchain`,
          fixes: rustFixes(),
        };
  }
  const cargo = run("cargo", ["--version"], { cwd: homedir() });
  const current = parseVersion(cargo);
  if (cargo === null || current === null) {
    return { status: "fail", detail: "cargo not found", fixes: rustFixes() };
  }
  if (rustPin && compareVersions(current, parseVersion(rustPin)) !== 0) {
    return { status: "fail", detail: `${cargo} (pinned ${rustPin})`, fixes: rustFixes() };
  }
  return { status: "ok", detail: cargo, fixes: [] };
}

function checkWslTools(distro) {
  // WSL expands the command string once before `bash` runs it. Escape `$` so
  // the interactive shell expands `$HOME` and `$PATH` (with the fnm/nvm hook)
  // instead of the outer shell, whose PATH has no version manager.
  const script = [
    'export PATH="\\$HOME/.cargo/bin:\\$PATH"',
    'if command -v rustup >/dev/null 2>&1; then rustup toolchain list; elif command -v cargo >/dev/null 2>&1; then cargo --version; else echo CARGO_MISSING; fi',
    "node --version 2>/dev/null || echo NODE_MISSING",
    "jq --version 2>/dev/null || echo JQ_MISSING",
    "zsh --version 2>/dev/null || echo ZSH_MISSING",
    "locale -a 2>/dev/null | grep -qi '^en_US' && echo LOCALE_OK || echo LOCALE_MISSING",
  ].join("; ");
  // Interactive (`-ic`) on purpose: fnm and nvm install their PATH hook in
  // `.bashrc`, which a non-interactive login shell skips on Ubuntu.
  const raw = run("wsl.exe", ["-d", distro, "--", "bash", "-ic", script], {
    timeout: 30000,
  });
  if (raw === null) {
    return {
      rust: {
        status: "fail",
        detail: `WSL distro "${distro}" is not available`,
        fixes: rustFixes(),
      },
      node: {
        status: "warn",
        detail: `cannot check Node inside WSL distro "${distro}"`,
        fixes: wslNodeFixes(),
      },
      jq: {
        status: "fail",
        detail: `cannot check jq inside WSL distro "${distro}"`,
        fixes: [`wsl -d ${distro} -- bash -lc "sudo apt-get install -y jq"`],
      },
      zsh: {
        status: "fail",
        detail: `cannot check zsh inside WSL distro "${distro}"`,
        fixes: [`wsl -d ${distro} -- bash -lc "sudo apt-get install -y zsh"`],
      },
      locale: {
        status: "fail",
        detail: `cannot check locales inside WSL distro "${distro}"`,
        fixes: [`wsl -d ${distro} -- bash -lc "sudo locale-gen en_US.UTF-8"`],
      },
    };
  }

  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const pinnedLine = lines.find((line) => line.startsWith(rustPin ?? ""));
  const cargoLine = lines.find((line) => /^cargo\s+\d/.test(line));

  let rust;
  if (lines.includes("CARGO_MISSING")) {
    rust = {
      status: "fail",
      detail: `cargo not found in WSL distro "${distro}"`,
      fixes: rustFixes(),
    };
  } else if (pinnedLine !== undefined) {
    rust = { status: "ok", detail: `${rustPin} (WSL ${distro})`, fixes: [] };
  } else if (cargoLine !== undefined) {
    const current = parseVersion(cargoLine);
    rust =
      current !== null &&
      rustPin !== null &&
      compareVersions(current, parseVersion(rustPin)) === 0
        ? { status: "ok", detail: `${rustPin} (WSL ${distro})`, fixes: [] }
        : {
            status: "fail",
            detail: `${cargoLine} (pinned ${rustPin})`,
            fixes: rustFixes(),
          };
  } else {
    rust = {
      status: "fail",
      detail: `rustup has no ${rustPin} toolchain in WSL ${distro}`,
      fixes: rustFixes(),
    };
  }

  const nodeLine = lines.find((line) => /^v\d+\.\d+\.\d+/.test(line));
  let node;
  if (lines.includes("NODE_MISSING") || nodeLine === undefined) {
    node = {
      status: "warn",
      detail: `Node not found in WSL ${distro}; Rust delegation tests will fail`,
      fixes: wslNodeFixes(),
    };
  } else {
    const current = parseVersion(nodeLine);
    node =
      current !== null && nodeFloor !== null && compareVersions(current, nodeFloor) >= 0
        ? {
            status: "ok",
            detail: `${nodeLine} (WSL ${distro})`,
            fixes: [],
          }
        : {
            status: "warn",
            detail: `${nodeLine} in WSL ${distro} (required ${nodeRange})`,
            fixes: wslNodeFixes(),
          };
  }

  const jqLine = lines.find((line) => /^jq-\d/.test(line));
  const jq =
    lines.includes("JQ_MISSING") || jqLine === undefined
      ? {
          status: "fail",
          detail: `jq not found in WSL ${distro}; the audit hooks and parity tests need it`,
          fixes: [`wsl -d ${distro} -- bash -lc "sudo apt-get install -y jq"`],
        }
      : { status: "ok", detail: `${jqLine} (WSL ${distro})`, fixes: [] };

  const zshLine = lines.find((line) => /^zsh\s+\d/.test(line));
  const zsh =
    lines.includes("ZSH_MISSING") || zshLine === undefined
      ? {
          status: "fail",
          detail: `zsh not found in WSL ${distro}; the asset suites run hooks under zsh`,
          fixes: [`wsl -d ${distro} -- bash -lc "sudo apt-get install -y zsh"`],
        }
      : { status: "ok", detail: `${zshLine} (WSL ${distro})`, fixes: [] };

  const locale = lines.includes("LOCALE_OK")
    ? { status: "ok", detail: `en_US.UTF-8 (WSL ${distro})`, fixes: [] }
    : {
        status: "fail",
        detail: `en_US.UTF-8 not generated in WSL ${distro}; Rust parity tests need it`,
        fixes: [`wsl -d ${distro} -- bash -lc "sudo locale-gen en_US.UTF-8"`],
      };

  return { rust, node, jq, zsh, locale };
}

function checkLineEndings() {
  const autocrlf = run("git", ["config", "--get", "core.autocrlf"]);
  const eol = run("git", [
    "ls-files",
    "--eol",
    "--",
    "package.json",
    "rust-toolchain.toml",
    "packages/cli/src/lib/config/schema.ts",
  ]);
  const crlf = (eol ?? "")
    .split(/\r?\n/)
    .filter((line) => /\bw\/(crlf|mixed)\b/.test(line));
  if (autocrlf === "true" || crlf.length > 0) {
    return {
      status: "fail",
      detail: "working tree has CRLF; the repo expects LF",
      fixes: [
        "git config core.autocrlf false",
        "Re-clone the repository so tracked files are checked out with LF.",
      ],
    };
  }
  return {
    status: "ok",
    detail: `LF (core.autocrlf=${autocrlf ?? "unset"})`,
    fixes: [],
  };
}

/**
 * Builds the check list for this machine. Exported so a test can import it
 * without running the script; every entry is `{status, detail, fixes}`.
 */
export function checkEnvironment() {
  const results = [
    { id: "node", label: "node", ...checkNode() },
    { id: "bun", label: "bun", ...checkBun() },
    { id: "git", label: "git", ...checkGit() },
  ];

  if (process.platform === "win32") {
    const distro = process.env.NAVORI_WSL_DISTRO ?? "Ubuntu";
    const wsl = checkWslTools(distro);
    results.push({ id: "rust", label: "rust", ...wsl.rust });
    results.push({ id: "node-wsl", label: "node (WSL)", ...wsl.node });
    results.push({ id: "jq-wsl", label: "jq (WSL)", ...wsl.jq });
    results.push({ id: "zsh-wsl", label: "zsh (WSL)", ...wsl.zsh });
    results.push({ id: "locale-wsl", label: "locale (WSL)", ...wsl.locale });
  } else {
    results.push({ id: "rust", label: "rust", ...checkNativeRust() });
    results.push({ id: "jq", label: "jq", ...checkJq() });
    results.push({ id: "zsh", label: "zsh", ...checkZsh() });
  }

  results.push({ id: "eol", label: "line endings", ...checkLineEndings() });
  return results;
}

function printResults(results) {
  console.log(`navori environment check (${process.platform})\n`);
  for (const result of results) {
    const tag = result.status === "ok" ? "OK  " : result.status === "warn" ? "WARN" : "FAIL";
    console.log(`  ${tag}  ${result.label.padEnd(14)} ${result.detail}`);
  }

  const actionable = results.filter(
    (result) => result.status !== "ok" && result.fixes.length > 0,
  );
  if (actionable.length > 0) {
    console.log("\nInstall or fix:");
    for (const result of actionable) {
      console.log(`\n  ${result.label}:`);
      for (const fix of result.fixes) console.log(`    ${fix}`);
    }
  }

  const failed = results.filter((result) => result.status === "fail");
  const warned = results.filter((result) => result.status === "warn");
  console.log("");
  if (failed.length > 0) {
    console.log(`${failed.length} required check(s) failed. Full guide: docs/setup.md`);
    return 1;
  }
  console.log(
    warned.length > 0
      ? `All required tools are ready (${warned.length} warning(s) above).`
      : "All required tools are ready.",
  );
  console.log("Next: bun install && bun run check:fast");
  return 0;
}

if (isMain(import.meta.url)) {
  exitOnHelp(process.argv.slice(2), USAGE);
  process.exitCode = printResults(checkEnvironment());
}
