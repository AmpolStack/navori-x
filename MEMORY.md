# MEMORY — navori-x

> Estado persistente del proyecto. Actualizar al cerrar cada tarea.

- **Última actualización:** 2026-12-06
- **Base:** `UlisesCm/navori-harness` tag `v0.13.0` (commit `90fe7994`)
- **Rama de trabajo:** `feat/navx`
- **Binario:** `navx` · **Paquete:** `@navori-x/cli`
- **Plan vigente:** `PLAN.md` · **Delta del fork:** `FORK.md`
- **Remoto:** `origin` = `https://github.com/AmpolStack/navori-x` (público), rama `feat/navx`.
- **Release:** `v0.13.4-navx.5` (prerelease); npm `0.13.4` para `@navori-x/cli`, sus cuatro
  plataformas (`darwin-arm64`, `darwin-x64`, `linux-arm64`, `linux-x64`) y `@navori-x/legacy`.

## Decisiones

1. **Base 0.13.0**, no 0.12.x: se asume la arquitectura Rust + TS congelado.
2. **Rust-first:** el render real vive en `crates/navori-core/src/render/`; los engines nuevos se implementan ahí. El TS congelado solo recibe ids, schema y UX (`init`, `add`, `configure`).
3. **Paridad explícita:** los engines nuevos se excluyen del oráculo TS↔Rust con una entrada documentada, nunca por omisión.
4. **`grok` es un engine nuevo**; `cursor` se conserva intacto.
5. **Memoria gobernada:** se reutiliza `engram-write-guard` + `engram-grant-policy`; se añade `navx memory promote` con dry-run por defecto y journal efímero. Nada escribe en Engram automáticamente.
6. **Sin operaciones de GitHub/gh** por ahora; todo local.
7. **Commits** atómicos con Conventional Commits (`conventional-es`).
8. **Fuentes externas:** `groups` importa assets desde un repo Git pinneado; descubre el layout
   neutral y los roots por proveedor, y escribe en el root del engine elegido con `targets`. Los
   agentes/comandos/hooks/MCP se añaden por fases; hooks y MCP solo con opt-in explícito.
   `skillGroups` queda como alias deprecado de `groups`.

## Toolchain (Windows + WSL)

- **Guía portable:** `docs/setup.md` (comandos por sistema). Verificación: `bun run check:env`.
- Node: `v26.13.0` (`.nvmrc`), instalado con `fnm`. En cada shell:
  ```powershell
  fnm use 26
  ```
  No se fija una ruta absoluta: `fnm use` lee `.nvmrc` y `fnm use 26` selecciona el 26.x instalado.
- Bun: `1.4.4` (`packageManager`).
- Rust: `1.99.1` **en WSL Ubuntu** (`rust-toolchain.toml`). El crate es Unix-only (usa `std::os::unix`), así que no compila en Windows: 83 errores con host MSVC/GNU. WSL necesita `build-essential`, `jq`, `zsh`, la locale `en_US.UTF-8` y el toolchain de rustup.
  ```powershell
  $repo = (wsl -d Ubuntu wslpath -a ($PWD.Path -replace '\\','/')).Trim()
  wsl -d Ubuntu -- bash -lc "cd '$repo' && CARGO_TARGET_DIR=~/.cache/navori-target cargo test --workspace --locked"
  ```
  `CARGO_TARGET_DIR` en el filesystem Linux es obligatorio para los tests: `facts_cache` afirma modos
  Unix (`0700`/`0600`) y reproduce cachés privadas, y `/mnt/c` no los preserva.
- Docker `rust:1.99.1` también está disponible como alternativa reproducible (build/fmt/clippy; la suite completa necesita Node 26 en el contenedor).
- Node dentro de WSL: los tests de delegación de Rust invocan `node`; instalar Node 26 con `fnm` dentro de WSL. Node 22 no basta: el puente de paridad importa `.ts` y exige el type stripping nativo de 24+.
- **Checkout en LF obligatorio.** El repo se desarrolla en Linux/macOS: con `core.autocrlf=true`
  se rompen `format:check` (860 archivos) y los oráculos TS↔Rust (bytes distintos). Este clon usa
  `core.autocrlf=false` y el árbol de trabajo en LF; los dos fixtures de CRLF intencional
  (`scripts/js/rust-oracle/fixtures/**`) se conservan tal cual.
- Correcciones de portabilidad Windows ya aplicadas (necesarias para el baseline local):
  - `packages/cli/vitest.workers.ts`: `sh` ausente ⇒ `ulimit` infinito en vez de crash.
  - `packages/cli/scripts/ensure-dist.ts`: `bun` se invoca con shell en Windows y tolera stdout ausente.
  - Specs e2e: al fijar `HOME` de usar y tirar también fijan `USERPROFILE`, porque
    `os.homedir()` lee `USERPROFILE` en Windows; sin eso la CLI escribía
    `~/.navori/registry.json` en el home vigilado y saltaba la guardia de aislamiento.
  - `vitest.globalSetup.ts`: el `ProvidedContext` de `navoriTempRunRoot` vive en
    `vitest.context.ts`, importado por setup y globalSetup, para que el IDE no lo tipee como
    `never` al abrir el archivo fuera del `tsconfig`.

## Baseline (T0.3, 2026-12-05)

Validado sobre `feat/navx` en `d2054617`.

- **Windows (`/mnt/c`, Node 26.13.0 + Bun 1.4.4):**
  - `bun run check:env`: OK (node, bun, git, rust/node/jq/zsh/locale en WSL, LF).
  - `bun run check:fast` y `bun run check:scoped`: OK.
  - `bun run typecheck`: OK.
  - `bun run check:tests-preserved --base upstream/dev`: OK (13 archivos de test cambiados, 0 borrados vs `90fe7994`).
  - `bun run test:assets` no es viable: 810 failed / 1995 passed / 1512 skipped por bash/zsh, el separador `:` del PATH y `/bin/bash`; la suite Vitest completa tampoco (1864 failed / 7831 passed / 1554 skipped). No forma parte del gate de Windows.
- **WSL-native (`~/navori-x-wsl`, Rust 1.99.1, Node 26.13.0, Bun 1.4.5):**
  - `cargo fmt --check`: OK.
  - `cargo clippy --workspace --all-targets --locked -- -D warnings`: OK.
  - `cargo test --workspace --locked`: 834 passed, 0 failed (125 binarios de test).
  - `bun run test:assets` (tras `ensure-dist`): 4337 + 12 passed, 0 failed.
  - Requisitos: `jq`, `zsh`, `en_US.UTF-8`, Node 26 y Bun dentro de WSL; una ref `dev`/`origin/dev` para los tests de preservación.
- **Limitación:** el checkout `/mnt/c` es demasiado lento para la suite Rust completa (los tests importan TS por el filesystem 9p). El gate completo se corre en el clone WSL-native; `docs/setup.md` tiene los comandos.

## Validación Fase 1 (2026-12-05, `37461029`)

- `cargo test --workspace --locked`: **843 passed, 0 failed** (126 binarios), incluido
  `opencode_golden` y `ignore_files_parity`.
- `cargo clippy --workspace --all-targets --locked -- -D warnings`: OK.
- `cargo fmt --check`: OK.
- `bun run test:assets` (clone WSL-native, tras `ensure-dist`): **4337 + 12 passed, 0 failed**.
- `bun run typecheck`, `bun run check:scoped` y `bun run check:env` (Windows y Linux): OK.
- `crates/ported.json` admite `opencode` en `render`; el oráculo TS↔Rust lo excluye del render y lo
  cubre con el golden Rust-only.
- Tras T2.1 (`32387750`) y T2.2 (`859c8731`): `cargo test --workspace --locked` **844 passed /
  0 failed** (126 binarios), `test:assets` **4337 + 12 passed**, `cargo fmt`/`clippy` y
  `check:fast` OK.

## Distribución (T0.7, 2026-12-06, `98df1c2a`)

- **Artefacto:** `@navori-x/cli`; paquetes de plataforma `@navori-x/cli-<os>-<cpu>`; legacy
  `@navori-x/legacy`. El paquete fuente `packages/cli` conserva `name: "navori"` porque el TS
  congelado (`readCliVersion`) y el `build.rs` lo exigen.
- **Bins:** `navx`, `navx-native-hook`, `navx-rust` y el alias interno `navori-rust` (lo busca el
  prólogo de los hooks renderizados). El postinstall enlaza el binario de plataforma en los cuatro.
- **Criterio verificado:** un ensamblado local con un legacy de prueba y `npm pack` produjo
  `navori-x-cli-0.13.0.tgz` con `name: "@navori-x/cli"`, `bin.navx: "bin/navx"` y las cuatro
  `optionalDependencies` con scope.
- **Tests:** `dist-launcher.test.ts` actualizado (nombres, scoped paths, bins y manifests);
  `dist-e2e.mjs` y `dist-probe.mjs` usan `navx*` y `@navori-x/cli`. En Windows dos casos ya
  fallaban por scripts de shell/symlinks; la lógica de empaquetado se validó con el ensamblado
  local.

### Validación final (2026-12-06, `eaeb094e`, clone WSL-native)

- `cargo fmt --check` y `cargo clippy --workspace --all-targets --locked -- -D warnings`: OK.
- `cargo test --workspace --locked`: **0 fallos**.
- `bun run typecheck`, `bun run check:scoped` y `bun run test:assets`: OK
  (`4337 + 12 passed`, 0 failed).
- `test:assets` necesitó `bun run ensure-dist` tras el merge: un `dist/` viejo hacía fallar
  `render_claude::native_wiring_matches_the_engine_after_targeted_edits`.
- Flake corregido: `plan-gate` comparaba `mtime >= timestamp` y algunos hosts agrupan escrituras
  en el mismo milisegundo; el test ahora fija un mtime explícitamente posterior (`eaeb094e`).
- El error del IDE en `vitest.globalSetup.ts` era real al tipar el archivo aislado: el
  `ProvidedContext` se movió a `vitest.context.ts`, importado por setup y globalSetup.
- En Windows siguen sin ser ejecutables los tests de empaquetado que usan scripts de shell o
  symlinks; la verificación equivalente se hizo en WSL.

### Publicación (2026-12-06)

- Repo remoto: `AmpolStack/navori-x` (privado), default `feat/navx`.
- `bun.lock` actualizado con `packages/plugins/npx-skills` (`ec33b8c9`); sin él
  `bun install --frozen-lockfile` fallaba y el legacy no se podía construir.
- `packaging/legacy.json` queda atado al tarball construido desde `106ce8fb`
  (`a2ccaf22`/`72a9350c`); `dist-assemble check-pin` pasa.
- Manifests ensamblados apuntan a `https://github.com/AmpolStack/navori-x` (`0277fd01`).
- Release `v0.13.0-navx.1` (prerelease):
  `navori-x-cli-0.13.0.tgz`, `navori-x-cli-linux-x64-0.13.0.tgz`,
  `navori-x-legacy-0.13.0.tgz`.
- **npm:** publicados `@navori-x/legacy@0.13.0`, `@navori-x/cli-linux-x64@0.13.0` y
  `@navori-x/cli@0.13.0` (`npm view` responde; `npm install @navori-x/cli@0.13.0` + `navx
  --version` en Windows devuelve `0.13.0`).
- `NPM_TOKEN` quedó en GitHub Secrets y en `.env` (ignorado). El token inicial se expuso en el
  chat y debe revocarse; el vigente expira el 2026-12-13.
- No se configuró Trusted Publishing; para CI a largo plazo conviene migrar a él o rotar el token.

## Arquitectura 0.13 (mapa real)

| Responsabilidad | Ruta |
|---|---|
| CLI nativo | `crates/navori-cli/src/` (`main.rs`, `commands.rs`, `parser.rs`, `render.rs`) |
| Core / render | `crates/navori-core/src/` (`config.rs`, `render/`) |
| Engines Rust | `crates/navori-core/src/render/`: `claude.rs`, `codex_*`, `prose.rs` (agents-md/cursor/copilot), `pi_engine.rs` |
| Config TS | `packages/cli/src/lib/config/schema.ts` |
| UX TS | `packages/cli/src/commands/{init,add,configure}.ts` |
| Registro engines TS | `packages/cli/src/engines/shared/engine-capabilities.ts` |
| Plugins | `packages/plugins/*/plugin.json` (embebidos por `crates/navori-core/build.rs`) |
| Assets | `packages/core/core-assets/` |
| Oráculo/paridad | `crates/navori-oracle-tests/`, `scripts/js/rust-oracle/` |
| Delegación/cutover | `scripts/js/rust-areas.mjs`, `crates/ported.json` |
| Packaging | `packaging/npm/`, `packaging/legacy.json` |

**Enganches de un engine nuevo:** `render/mod.rs`, `render/command.rs` (`ExtraEngine` + dispatch), `render/plan.rs` (`engines_include`, condiciones), `render/report.rs`, `config.rs`, y la puerta nativa de `crates/navori-cli/src/render.rs` (`when.engines`).

## Estado

- [x] T0.1 Repo inicializado, base `v0.13.0`, rama `feat/navx`, remoto `upstream`.
- [x] T0.2 Toolchain: Rust `1.99.1` + `bun@1.4.4`.
- [x] T0.3 Baseline verde.
- [x] T0.4 `MEMORY.md`, `PLAN.md`, `FORK.md`.
- [x] T0.5 Identidad `navx` (`e9ba60db`).
- [x] T0.6 Guardia de no-colisión (`d8e634a0`).
- [x] T0.7 Distribución `@navori-x/cli` (`98df1c2a`).
- [x] Fase 1: engine OpenCode — T1.1–T1.6 completos (`96c9d78b`, `012eeefd`, `13970142`, `260fad8d`, `8bec512a`, `b3ab80d6`).
- [x] Fase 2: `npx-skills` + `skillGroups` — T2.1–T2.5 completos (`b6660a5e`, `859c8731`, `e2001886`, `9c984c82`, `e5ffc47e`).
- [x] Fase 3: `grok` + `antigravity` — completa: T3.1 (`52762d62`), T3.2 (`b43c2896`),
  T3.3 (`8e0202fa`) y T3.4 (`cdea4d0a`).
- [x] Fase 4: memoria gobernada — T4.1 (`a3e7e77e`), T4.2 (`9f04b39a`), T4.3 (`4f928ac0`)
  y T4.4 (`f279584d`).
- [x] Fase 5: fuentes externas — T5.1 (`b6c44498`), T5.2 (`680c9083`), T5.3/T5.4
  (`0817e442`) y T5.5 (`24f8d6af`); T5.6 renombra `skillGroups` a `groups`.

## Siguiente tarea

Release `0.13.4` publicada con los cuatro binarios nativos y el display mapper `navx`. Queda para
"el resto": registrar los hooks importados en cada engine (hoy se copian, no se registran),
soportar MCP en Codex/OpenCode/Pi y portar/empaquetar el binario nativo para Windows
(`cargo check --target x86_64-pc-windows-gnu` falla con 83 errores en `navori-core`; hoy Windows
usa el TS congelado y no genera opencode/grok/antigravity).

## OpenCode (Fase 1)

- **T1.1** (`96c9d78b`): `opencode` registrado en `ENGINES` TS/Rust, schema del sitio, opciones de
  `init`/`configure` y tabla de capacidades (`local-skill-discovery` en `advisory`).
- **T1.2** (`012eeefd`): `crates/navori-core/src/render/opencode.rs` planifica, sin escribir:
  - `.opencode/agents/<id>.md`: `orchestrator` en `mode: primary`; el resto en `subagent`;
    `steps` desde `maxTurns`; `permissions` derivadas de `tools`; sin `model` (los alias de
    `config.models.*` no son `provider/model`).
  - `.opencode/skills/<id>/SKILL.md`: asset original con managed block.
  - `.opencode/commands/<id>.md`: solo para workflow skills; el comando carga la skill por id.
  - Tests unitarios con un `RepoView` en memoria; `cargo test -p navori-core --lib` 257 verdes.
- **T1.3** (`13970142`): `ExtraEngine.opencode` en `render/command.rs`; `plan_target` planifica
  el engine y `commit_target` escribe sus `pending` con un solo `commitWrites`. `written()`,
  `skipped()`, `warnings()`, el reporte humano y `--json` lo incluyen; test de `plan_render` y
  `human_report` con `MapView`.
- **T1.4** (`260fad8d`): `crates/ported.json` admite `opencode` en la entrada de `render`, la
  condición `onOpenCode` existe en `render/plan.rs`, y `navx render --json` con
  `engines:["opencode"]` corre nativo y lista `.opencode/**` sin escribir. `scripts/js/rust-areas.mjs`
  no cambia porque inventaría comandos/flags, no engines.
- **T1.5** (`8bec512a`): `render --apply` idempotente con backup compartido; `.opencode/{agents,
  skills,commands}` añadido a `ENGINE_OUTPUTS` (drift, huérfanos, ignores); `OPENCODE_GAPS` cubre los
  11 controles del doctor. Tests: doble apply sin cambios y `doctor` sin drift.
- **T1.6** (`b3ab80d6`): golden Rust-only (`opencode_golden.rs` + `tests/golden/opencode.snap`) para
  orchestrator, implementer, skill y comando; `FORK.md` documenta la exclusión del render TS↔Rust.
  `0a471222` alinea `ENGINE_OUTPUTS` de TS con `.opencode/**` para el oráculo de inventarios.
- **Fase 1 completa.** Siguiente: T2.1 (`npx-skills`).

## Plugins (Fase 2)

- **T2.1** (`b6660a5e`): `packages/plugins/npx-skills/` declara `externalTool.checkBinary=npx`,
  `engines.node >=22.20`, instalación por plataforma + `installDocs`; registrado en
  `KNOWN_PLUGINS` TS/Rust y en la tabla de plugins. `add.test.ts` cubre registro + warning sin `npx`.
- **T2.2** (`859c8731`): schema `skillGroups` en TS y Rust. `source`/`skills` trimmean, al menos una
  skill, id kebab-case y `passthrough` para conservar `ref`; opcional para configs antiguas. Tests
  TS (64) y Rust; schema del sitio regenerado.
- **T2.3** (`e2001886`): resolver nativo Git en `packages/cli/src/lib/skills/groups.ts`; pin de
  `ref`, selección de skills, managed block, copia de soporte y rechazo de symlinks/path traversal.
- **T2.4** (`9c984c82`): `navx add group:<id> --engine <engine>` materializa el grupo y persiste el
  `ref`; feedback i18n es/en.
- **T2.5** (`e5ffc47e`): tests de seguridad (traversal, duplicados, repo vacío, symlink, source
  inválido, fallo Git y ref inmutable).

## Formatos (Fase 3)

- **T3.1** (`52762d62`): `docs/grok.md` y `docs/antigravity.md` con formatos, rutas, frontmatter,
  límites, mapping de navori y fuentes oficiales (checked 2026-12-05).
- **T3.2** (`b43c2896`): `render/grok.rs` para la Terminal UI: `.grok/rules/navori.md`,
  `.grok/skills/<id>/SKILL.md` y `.grok/agents/<id>.md`. Los agentes emiten `name`/`description`
  y `readonly: true` cuando el rol no tiene `Write`/`Edit`; `model` se omite porque
  `config.models.*` son alias de Claude. No hay comandos: la skill ya es slash command. `cursor`
  queda intacto y `grok` no escribe `.cursor/rules/*.mdc`.
- **T3.3** (`8e0202fa`): `render/antigravity.rs` para `.agents/rules/navori.md` (frontmatter
  `trigger: model_decision`), `.agents/skills/<id>/SKILL.md` y `.agents/mcp_config.json` bajo
  `mcpServers` (con `alwaysLoad` mapeado a `eager`). Si `codex` o `pi` están configurados, no
  escribe `.agents/skills` porque ese root ya tiene dueño. `ENGINE_OPTIONS` se extrajo a
  `lib/config/engine-options.ts` para evitar el clon que bloqueaba `check:dup`.
- **T3.4** (`cdea4d0a`): goldens Rust-only `grok.snap` y `antigravity.snap`
  (`new_engines_golden.rs`), más `grok_and_antigravity_render_natively_and_apply_cleanly`:
  preview sin escritura, apply con backup, segunda pasada idempotente y `doctor` sin drift.

### Validación T3.2 (2026-12-06, `b43c2896`)

- WSL sobre `/mnt/c`: `cargo check -p navori-core --all-targets`, `cargo fmt --check` y
  `cargo clippy -p navori-core --all-targets -- -D warnings`: OK.
- `cargo test -p navori-core --lib render::`: 40 passed / 0 failed (incluye `render::grok`).
- `cargo test -p navori-cli --test render`: 15 passed / 0 failed.
- Windows: `bun run typecheck` y `gen:schemas` OK; `native-overlap` y `engine-capabilities`
  verdes con Vitest. Fallos preexistentes fuera del cambio: dos tests de
  `workspace-skill-dedup` comparan rutas con `/` en Windows, `rust-oracle` es Unix-only y
  `conflict_markers_every_path_a_full_render_writes_is_scanned` devuelve `Delegate` por el
  entorno del clone WSL, también en `62f46ce9`.
- Fix de paridad incluido: `plugin:npx-skills` faltaba en `PLUGIN_IDS`/`CODEX_PARITY` desde
  T2.1; se añadió y se regeneró `docs/native-overlap.md`.

### Validación T3.3–T3.4 (2026-12-06, `8e0202fa`, `cdea4d0a`)

- WSL sobre `/mnt/c`: `cargo fmt --check`, `cargo clippy -p navori-core -p navori-cli
  -p navori-oracle-tests --all-targets -- -D warnings`: OK.
- `cargo test -p navori-core --lib render::`: 43 passed / 0 failed.
- `cargo test -p navori-cli --test render`: 16 passed / 0 failed.
- `cargo test -p navori-oracle-tests --test new_engines_golden`: 2 passed / 0 failed.
- Paridad con Node en PATH: `ignore_files_parity`, `mcp_file_parity`, `doctor_assets_parity` y
  `config_parity` verdes (el refactor de MCP conserva el comportamiento de Claude).
- Windows: `typecheck` y `gen:schemas` OK; `native-overlap` + `engine-capabilities` 80/80.
- Sin cambio de comportamiento en `cursor`.

## Memoria gobernada (Fase 4)

- **T4.1** (`a3e7e77e`): `docs/memory-governance.md` con la matriz rol→herramienta derivada de
  `engramGrantsByRole()`, el fallback (intersección de subagentes: solo lectura) y las rutas de
  aplicación (Claude `tools:`, Codex `engram-write-guard.sh`).
- **T4.2** (`9f04b39a`): `navori_core::memory` define `JOURNAL_PATH`
  (`.navori/state/memory/journal.md`, ya bajo `.navori/state/`), parsea bloques `## título` con
  metadatos `project`/`type`/`topic` y genera el slug del topic. Test: el journal está cubierto
  por `EPHEMERAL_HARNESS_PATHS`.
- **T4.3** (`4f928ac0`): `navx memory promote` dry-run por defecto; `--apply` exige `--yes` y
  escribe cada candidato con `engram save`; un fallo deja el journal intacto; con
  `NAVORI_HOOK_IMPL`/`NAVORI_HOOK_ENGINE` se niega (exit 2). El comando queda fuera de
  `ROOT_COMMANDS` para no romper el golden de superficie TS; se documenta en su lugar.
  `--help`/`-h` están declarados en `crates/ported.json`; sin eso la invocación delegaba al TS
  y mostraba la ayuda raíz en vez de la del subcomando.
- **T4.4** (`f279584d`): `memory_no_write.rs` pone un `engram` falso en `PATH` y comprueba que
  `render`, `sync` y `hook engram-write-guard` no invocan `engram save`.

### Validación Fase 4 (2026-12-06)

- `cargo test -p navori-core --lib memory`: 6 passed / 0 failed.
- `cargo test -p navori-cli --test memory --test memory_no_write`: 3 passed / 0 failed.
- `cargo fmt --check` y `cargo clippy -p navori-core -p navori-cli --all-targets -- -D warnings`:
  OK.
- Usa el `engram` real solo en `--apply --yes`; sin binario, el comando falla sin tocar el
  journal.

## Fuentes externas (Fase 5)

- **T5.1** (`b6c44498`): `groups` busca el layout neutral (`skills/<id>/SKILL.md`,
  `<id>/SKILL.md`, `skills/<id>.md`, `<id>.md`) y luego los roots `.claude/skills`,
  `.agents/skills`, `.opencode/skills`, `.grok/skills` y `.cursor/skills`.
  - `targets` en el grupo o `navx add group:<id> --target <engines>` elige el destino:
    `.claude/skills`, `.opencode/skills`, `.grok/skills`, `.agents/skills` o `.cursor/skills`.
  - Sin target se conserva `.agents/skills` para no romper configs existentes.
  - Schema TS/Rust y schema del sitio actualizados (`targets` opcional, no vacío).
  - Tests: roots por proveedor, multi-target, target inválido, `--target` en `add`, schema
    TS/Rust; `config_parity` verde.
- **T5.2** (`680c9083`): `navx add source <link>` clona y cataloga skills, agents, commands,
  hooks y MCP. Muestra el catálogo, permite elegir skills y roots destino (`--yes` para todo,
  `--engine`/`--target` para fijarlos), registra el grupo en `groups` con el `ref` resuelto y
  materializa las skills. Agentes/comandos/hooks/MCP quedan listados para T5.3/T5.4/T5.5.
  - Tests: catálogo por provider roots, `sourceSlug`, `add source --yes`, schema y `config_parity`.
- **T5.3/T5.4** (`0817e442`): `groups` acepta `agents` y `commands`; `add source` deja
  elegir los tres tipos y materializa:
  - agentes a `.claude/agents`, `.opencode/agents`, `.grok/agents`, `.cursor/agents`; OpenCode
    reescribe `mode`/`steps`/`permissions`, Grok añade `readonly`, Claude/Cursor conservan el
    original. Antigravity/Codex/Pi se omiten con aviso.
  - comandos a `.claude/commands` y `.opencode/commands`; Grok/Antigravity se omiten con aviso.
  - hooks/MCP solo se catalogan (T5.5).
  - Tests: agente+comando en `add source --yes`, schema agents-only/commands-only, frontmatter
    OpenCode (`mode: subagent`) y comando copiado.
- **T5.5** (`24f8d6af`): `add source --hooks/--mcp` con opt-in explícito.
  - Hooks: catálogo por script (`.claude/.codex/.pi`), copia solo al root del mismo engine y
    `chmod 755`; **no** los registra en `settings.json`/config del host.
  - MCP: catálogo de servidores JSON, merge en `.mcp.json` (Claude) o
    `.agents/mcp_config.json` (Antigravity); Codex/OpenCode/Pi se omiten con aviso.
  - Sin banderas, hooks/MCP solo se listan. Tests: copia de hook, merge MCP, flags en
    `add source --yes`, schema hooks-only/mcp-only.
- **T5.6** (`25bf6953`): `skillGroups` se renombra a `groups`; el alias deprecado se migra al
  leer y se reescribe como `groups` al guardar. Schema TS/Rust, sitio, `add group`/`add source`,
  docs y tests alineados.
- **T5.7** (`a9b81340`): `docs/commands.md` documenta los comandos raíz, subcomandos, flags y
  origen (`navori` vs `navx-only`); `memory promote` se marca como comando oculto del binario
  nativo.
- **Decisión:** skills es portable; agentes requiere mapeo de frontmatter por engine y comandos
  solo existen en Claude/OpenCode. Hooks y MCP ejecutan código/conexiones: quedan con
  opt-in y allowlist, nunca importación automática.
- **Release 0.13.1:** `@navori-x/*@0.13.1` incluye Fase 5 completa (`add source` con hooks/MCP),
  `groups` y el arreglo de `memory promote --help`. Se publica `linux-x64`; las otras plataformas
  quedan declaradas en `optionalDependencies` y caen al legacy.
  - Commits: `51d49c58` (bump + render + nota), `49fee063` (fixture del oráculo aislado),
    `2ee1373a` (pin del legacy). Tag `v0.13.1-navx.2`; `dev` creada en el tip.
  - Verificado con el paquete publicado: `npm i @navori-x/cli@0.13.1` en Linux y Windows;
    `navx --version` = 0.13.1; `add --help` muestra `--hooks`/`--mcp`; `memory promote --help`
    nativo; y `add source file://… --yes --hooks --mcp` importa skills, agentes, comandos, hook
    ejecutable y MCP, guardando `groups` con el `ref`.
- **T5.9** (`21fe58d8`): `init` detecta `.opencode`, `.grok`, `.pi` y Antigravity (`.agents/rules`
  o `mcp_config.json`), muestra la lista completa de engines y, cuando el binario nativo delega
  (`NAVORI_NATIVE`), el render inicial corre nativo: opencode/grok/antigravity sí generan archivos.
  El fallback TS avisa que esos engines necesitan el binario nativo. Tests de detección, aviso,
  delegación y `NAVORI_NATIVE`; matriz de soporte en `docs/commands.md`.
- **T5.10** (`c03c180c`, `76268751`): release 0.13.2 (`@navori-x/*@0.13.2`, tag
  `v0.13.2-navx.3`). Verificado con el paquete publicado: en Linux `init --yes` en un repo con
  `.opencode/` deja `engines: ["claude","opencode"]` y genera `.opencode/{agents,commands,skills}`;
  en Windows detecta y avisa, pero no genera esos archivos (TS congelado). Los binarios
  `darwin-arm64`, `darwin-x64`, `linux-arm64` y `linux-x64` se construyeron y probaron en
  `rust-release.yml` (run 47811356423).
- **T5.11** (`2669b004`): `docs/source-repositories.md` documenta cómo estructurar un repo fuente
  (neutral y por proveedor) para `add source`: roots exactos de skills/agentes/comandos/hooks/MCP,
  mapeo por target, ejemplo de `groups`, verificación local y límites. Enlazada desde README,
  `docs/commands.md` y `docs/navx-guide.md`.
- **T5.12** (`3c10785c`, `8c41b633`, `c0bead98`): release 0.13.3 con el fix de importación a
  OpenCode y el display mapper `navx`; tag `v0.13.3-navx.4`.
- **T5.13** (`123139d5`): el mapper ignora escapes ANSI al leer el límite de la palabra, así la
  ayuda en color también dice navx. Release 0.13.4 (tag `v0.13.4-navx.5`).
  - Publicados `@navori-x/cli`, `@navori-x/legacy`, `linux-x64`, `linux-arm64` y `darwin-x64` en
    0.13.4. `darwin-arm64` sigue en 0.13.2 (runner macOS ARM cancelado en CI).
  - Verificado con el paquete instalado: `navx --help` en Windows dice `USAGE navx` y
    `navx --version` = 0.13.4; el fix de importación OpenCode se validó con 0.13.3 en Linux.

## Invariantes

1. No se reescribe la lógica de managed blocks, markers ni el commit atómico.
2. El render nuevo va en Rust; el TS congelado no recibe lógica de render.
3. Engram no se escribe automáticamente.
4. Un commit por tarea; build/typecheck/tests de la zona en verde.
5. El delta vive en `feat/*`; `main` es espejo de `upstream/main`.

## Comandos

```powershell
# Una vez por shell (Windows)
fnm use 26

# TS / monorepo (mitad Windows)
bun install
bun run check:env
bun run check:scoped
bun run check:tests-preserved --base upstream/dev
bun run typecheck
# test:assets y la suite Vitest completa necesitan Unix: usar un clone WSL-native

# Rust en /mnt/c (válido para fmt/clippy/tests puntuales; la suite completa es lenta)
$repo = (wsl -d Ubuntu wslpath -a ($PWD.Path -replace '\\','/')).Trim()
wsl -d Ubuntu -- bash -lc "cd '$repo' && CARGO_TARGET_DIR=~/.cache/navori-target cargo fmt --check"
wsl -d Ubuntu -- bash -lc "cd '$repo' && CARGO_TARGET_DIR=~/.cache/navori-target cargo test --workspace --locked"

# Gate completo (clone en el filesystem Linux, ver docs/setup.md)
wsl -d Ubuntu -- bash -lc 'cd ~/navori-x-wsl && ~/.bun/bin/bun run test:assets && cargo test --workspace --locked'
```

## Riesgos abiertos

1. **Grok Build:** Terminal UI implementada (`.grok/`) y verificada con golden; la Agents Window
   (`.agents/skills` + `.cursor/agents`) queda fuera del render para no pisar a Codex/Pi.
2. **Node 26:** `fnm` no cambia el default global; cada shell de test necesita `fnm use 26` (o el hook `fnm env --use-on-cd`).
3. **`render --engine`:** no existe upstream; decidir flag nuevo o render por config.
4. **Packaging:** el renombrado toca `build.rs`, postinstall y bins; T0.7 es el mayor riesgo de la Fase 0.
5. **Oráculo:** la exclusión de engines nuevos debe ser explícita o los tests de paridad fallarán.
