/**
 * Display mapper: the installed bins are `navx*`, so user-facing output must not tell people to
 * run a `navori` command that does not exist. Only the command/brand word is rewritten; file names
 * (`navori.config.json`), package scopes (`@navori-x/…`), paths (`.navori/`), env vars and marker
 * ids (`navori:managed`, `navori-rust`) keep their names.
 */

/** Characters that make `navori` part of a file name, path, scope or marker instead of the brand. */
const JOINED_BEFORE = new Set(["@", ".", "/", "\\", "_", "-"]);
const JOINED_AFTER = new Set(["@", ".", "/", "\\", "_", "-", ":"]);
/** Identifier characters: `navoriGitignore` and `myNavori` are code, not the command. */
const WORD_CHAR = /[A-Za-z0-9_]/;

/** Package-manager filters name the workspace package, not the command. */
const PACKAGE_ARGUMENT = /(?:^|\s)(?:--filter|-F|--workspace)$/;

/** Commands whose stdout/stderr is a machine protocol; the rename would corrupt it. */
export function isProtocolInvocation(argv: readonly string[]): boolean {
  const [command, subcommand] = argv;
  if (command === "hook" || command === "tools") return true;
  if (command === "codex" && subcommand === "approval") return true;
  if (command === "gate" && (subcommand === "foreign" || subcommand === "probe")) return true;
  return command === "plan" && subcommand === "gate";
}

/** Rewrites the command word `navori` to `navx`, leaving identifiers, paths and config names. */
export function toNavx(text: string): string {
  if (!text.includes("navori")) return text;
  let out = "";
  let last = 0;
  let index = 0;
  while (true) {
    const at = text.indexOf("navori", index);
    if (at === -1) break;
    const end = at + "navori".length;
    const after = end < text.length ? (text[end] ?? "") : "";
    // Colors wrap the command (`\x1b[36mnavori …`); ignore the escape when reading the boundary.
    const visible = text.slice(0, at).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "");
    const visibleBefore = visible.at(-1) ?? "";
    if (
      JOINED_BEFORE.has(visibleBefore) ||
      JOINED_AFTER.has(after) ||
      WORD_CHAR.test(visibleBefore) ||
      WORD_CHAR.test(after) ||
      PACKAGE_ARGUMENT.test(visible.trimEnd())
    ) {
      index = end;
      continue;
    }
    out += text.slice(last, at) + "navx";
    last = end;
    index = end;
  }
  return last === 0 ? text : out + text.slice(last);
}

type Stream = typeof process.stdout;

/**
 * Patches stdout/stderr so every chunk goes through {@link toNavx}. Installed once by the CLI entry
 * point; library imports keep their raw strings (the TS↔Rust oracle compares those).
 */
export function installDisplayMapper(argv: readonly string[] = process.argv.slice(2)): void {
  if (isProtocolInvocation(argv)) return;
  for (const stream of [process.stdout, process.stderr] as Stream[]) {
    const current = stream.write as ((...args: unknown[]) => boolean) & { __navxDisplay?: boolean };
    if (current.__navxDisplay) continue;
    const original = current.bind(stream);
    const patched = (chunk: string | Uint8Array, ...rest: unknown[]): boolean => {
      const mapped = typeof chunk === "string" ? toNavx(chunk) : chunk;
      return Boolean(Reflect.apply(original, stream, [mapped, ...rest]));
    };
    Object.defineProperty(patched, "__navxDisplay", { value: true });
    Object.defineProperty(stream, "write", { value: patched, configurable: true, writable: true });
  }
}
