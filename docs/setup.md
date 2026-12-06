# Development environment setup

This guide takes a fresh clone to a green toolchain on Windows, macOS and Linux. Every
dependency has an install command, and `bun run check:env` verifies the machine against the
versions this repository pins.

The versions live in three files, not in this guide:

| Tool | Pinned version | Source of truth |
| --- | --- | --- |
| Node.js | `26.13.0` | `.nvmrc` (CI reads the same file); `package.json` requires `>=26` for the monorepo |
| Bun | `1.4.4` | `packageManager` in `package.json` |
| Rust | `1.99.1` | `rust-toolchain.toml` |
| Git | current stable | required by the hooks and by `check:env` |

The published CLI keeps its own lower Node floor; this table is about developing navori.

Run `bun run check:env` at any time. It never installs anything: it reports what is missing and
prints the install command for the current platform.

## 1. Line endings (all platforms, before cloning)

```bash
git config --global core.autocrlf false
```

navori is developed on Linux and macOS. A CRLF checkout breaks `format:check` and the TS↔Rust
oracle, which compares bytes. If the clone was already made with `core.autocrlf=true`, re-clone
after changing the setting; a plain `git checkout` does not rewrite every file. The fixtures under
`scripts/js/rust-oracle/fixtures/` intentionally contain CRLF and must stay that way.

## 2. Node 26 with fnm

**Windows**

```powershell
winget install --id Schniz.fnm -e
```

Open a new terminal, then:

```powershell
fnm install
fnm use
node --version
```

`fnm install` and `fnm use` read `.nvmrc`. To load the version automatically when you enter the
repository, add this to your PowerShell profile (`$PROFILE`):

```powershell
fnm env --use-on-cd | Out-String | Invoke-Expression
```

**macOS**

```bash
brew install fnm
fnm install
fnm use
node --version
```

**Linux**

```bash
curl -fsSL https://fnm.vercel.app/install | bash
exec bash
fnm install
fnm use
node --version
```

## 3. Bun 1.4.4

**Windows**

```powershell
powershell -c "irm bun.sh/install.ps1 | iex"
```

**macOS**

```bash
brew install oven-sh/bun/bun
```

**Linux**

```bash
curl -fsSL https://bun.sh/install | bash
```

Verify with `bun --version`; it must print `1.4.4` or newer.

## 4. Rust 1.99.1

`crates/navori-core` uses `std::os::unix`, so the workspace does **not** build with a native
Windows toolchain. Windows contributors run Rust inside WSL2; macOS and Linux run it natively.

### Windows: WSL2

```powershell
wsl --install -d Ubuntu
```

Restart if the command asks you to. Inside Ubuntu:

```bash
sudo apt-get update
sudo apt-get install -y build-essential curl git unzip jq locales zsh
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain none
source "$HOME/.cargo/env"
sudo locale-gen en_US.UTF-8
```

`jq`, `zsh` and the `en_US.UTF-8` locale are test prerequisites: the shell hooks record audit
events with `jq`, the asset suites run hooks under `zsh`, and the parity tests compare both locales
byte for byte.

`rustup` reads `rust-toolchain.toml` on the first `cargo` invocation and installs `1.99.1`. To
install it explicitly:

```bash
rustup toolchain install 1.99.1
```

Run cargo from the repository root in PowerShell. The Rust suite asserts Unix file modes
(`0700`/`0600`) and replays private caches; building on the Windows filesystem under `/mnt/c`
makes those assertions unreliable. Keep Cargo's output on the Linux filesystem:

```powershell
$repo = (wsl -d Ubuntu wslpath -a ($PWD.Path -replace '\\','/')).Trim()
wsl -d Ubuntu -- bash -lc "cd '$repo' && CARGO_TARGET_DIR=~/.cache/navori-target cargo test --workspace --locked"
```

The first run compiles the workspace into `~/.cache/navori-target`; later runs reuse it.

The Rust tests that delegate to the frozen TypeScript CLI call `node`, so Node 26 must also be
available inside WSL:

```powershell
wsl -d Ubuntu
```

```bash
cd /mnt/c/path/to/navori-x    # or: cd "$(wslpath 'C:\path\to\navori-x')"
curl -fsSL https://fnm.vercel.app/install | bash
exec bash
fnm install
fnm use 26.13.0
fnm default 26.13.0
node --version
```

### macOS

```bash
xcode-select --install    # only if the Command Line Tools are missing
brew install jq           # audit hooks and parity tests
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain none
source "$HOME/.cargo/env"
rustup toolchain install 1.99.1
```

### Linux

```bash
sudo apt-get update && sudo apt-get install -y build-essential curl git unzip jq locales zsh
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --default-toolchain none
source "$HOME/.cargo/env"
sudo locale-gen en_US.UTF-8
rustup toolchain install 1.99.1
```

Use your distribution's package manager if it is not Debian-based.

### Docker fallback

For a one-off `cargo fmt`, `clippy` or build without installing Rust:

```bash
docker run --rm -v "$PWD:/work" -w /work rust:1.99.1 cargo build -p navori-cli --locked
```

The full test suite also needs Node 26, `jq` and `zsh` in the container, so WSL2 (Windows) or a
native toolchain (macOS/Linux) is the supported path for the complete gate.

## 5. Install dependencies and verify

```bash
bun install
bun run check:env
```

(`bun run setup` runs both commands.) Expected result: `OK` for `node`, `bun`, `git`, `rust`,
`jq`, `zsh`, a generated `en_US.UTF-8` locale and `line endings`; on Windows the Rust, Node, `jq`,
`zsh` and locale checks run inside WSL and are reported separately. Then:

```bash
bun run typecheck
bun run check:fast
```

`bun check` is the full gate and needs a Unix host with `cargo`, `bash`, `zsh`, `jq` and the
`en_US.UTF-8` locale. On Windows, the `/mnt/c` checkout only covers the TypeScript half:

```powershell
# PowerShell, with Node 26 active
bun run check:scoped
bun run check:tests-preserved --base upstream/dev
bun run typecheck
```

`test:assets`, the full Vitest suite and the Rust workspace need Unix. Create a WSL-native clone
once. Do **not** run `bun install` inside WSL on the `/mnt/c` checkout: esbuild and sharp install
platform-specific binaries into `node_modules`, and the two installations overwrite each other.

```powershell
$repo = (wsl -d Ubuntu wslpath -a $PWD.Path).Trim()
wsl -d Ubuntu -- bash -lc "git clone '$repo' ~/navori-x-wsl"
wsl -d Ubuntu -- bash -lc 'curl -fsSL https://bun.sh/install | bash'
wsl -d Ubuntu -- bash -lc 'cd ~/navori-x-wsl && ~/.bun/bin/bun install --frozen-lockfile'
# The test-preservation specs need a merge-base with dev; CI has origin/dev.
wsl -d Ubuntu -- bash -lc 'cd ~/navori-x-wsl && { git remote get-url upstream >/dev/null 2>&1 || git remote add upstream https://github.com/UlisesCm/navori-harness.git; } && git fetch upstream dev && git branch -f dev upstream/dev'
```

Run the Unix gates there:

```powershell
wsl -d Ubuntu -- bash -lc 'cd ~/navori-x-wsl && ~/.bun/bin/bun run ensure-dist && ~/.bun/bin/bun run test:assets'
wsl -d Ubuntu -- bash -lc 'cd ~/navori-x-wsl && cargo fmt --check && cargo clippy --workspace --all-targets -- -D warnings && cargo test --workspace --locked'
```

The clone contains committed changes only; commit before cloning, or `git pull` inside
`~/navori-x-wsl`. The `dev` ref is required by the test-preservation specs that `test:assets` and
`bun check` run; the setup above creates it.

## 6. Troubleshooting

- **`node --version` still shows 24.x.** `fnm use` only affects the current shell. Re-run it, or add
  the `fnm env --use-on-cd` hook to your profile.
- **`cargo: command not found` in WSL.** Run `source "$HOME/.cargo/env"`, then reopen the shell.
- **`cargo` tries to build on Windows.** Use WSL2. The workspace is Unix-only by design.
- **`format:check` reports the whole tree or the oracle fails on bytes.** The checkout has CRLF.
  Set `core.autocrlf=false` and re-clone.
- **`check:post-cutover` stops at `cargo fmt`.** Rust is missing or not on `PATH`; see section 4.
- **`check:env` cannot find Node in WSL.** Install it as shown in section 4 and make sure the fnm
  hook is loaded in an interactive WSL shell.
- **Your WSL distro is not Ubuntu.** Set the distro before running the check:
  `$env:NAVORI_WSL_DISTRO="Debian"; bun run check:env`.
- **A command works in PowerShell but not in a script.** Windows `PATH` changes from `fnm use` are
  per shell; prefix the command with `fnm use 26;` when running it non-interactively.
- **`facts_cache` fails with `fresh entry was not replayed` or a mode assertion.** Cargo's
  `CARGO_TARGET_TMPDIR` is under the `/mnt/c` target tree; set `CARGO_TARGET_DIR` to a Linux path as
  shown in section 4.
- **`general_purpose_confirm` fails with `setlocale: LC_ALL: cannot change locale (en_US.UTF-8)`.**
  Run `sudo locale-gen en_US.UTF-8` inside WSL.
- **`guard_registry` or the audit specs lose shell events.** `jq` is missing; install it with
  `sudo apt-get install -y jq`.
- **Vitest fails with `/bin/bash: No such file or directory` or `navori-rust is not on PATH`.**
  The suite is running on Windows; use a Unix host or a WSL-native clone.

The contributor workflow (quality gate, re-render rules, PR conventions) is in
[`../CONTRIBUTING.md`](../CONTRIBUTING.md). The architecture and extension guides start at
[`architecture.md`](./architecture.md) and [`EXTENDING.md`](./EXTENDING.md).
