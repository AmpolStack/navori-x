# MEMORY — navori-x

> Estado persistente del proyecto. Actualizar al cerrar cada tarea.

- **Última actualización:** 2026-12-04
- **Base:** `UlisesCm/navori-harness` tag `v0.13.0` (commit `90fe7994`)
- **Rama de trabajo:** `feat/navx`
- **Binario:** `navx` · **Paquete:** `@navori-x/cli`
- **Plan vigente:** `PLAN.md` · **Delta del fork:** `FORK.md`

## Decisiones

1. **Base 0.13.0**, no 0.12.x: se asume la arquitectura Rust + TS congelado.
2. **Rust-first:** el render real vive en `crates/navori-core/src/render/`; los engines nuevos se implementan ahí. El TS congelado solo recibe ids, schema y UX (`init`, `add`, `configure`).
3. **Paridad explícita:** los engines nuevos se excluyen del oráculo TS↔Rust con una entrada documentada, nunca por omisión.
4. **`grok` es un engine nuevo**; `cursor` se conserva intacto.
5. **Memoria gobernada:** se reutiliza `engram-write-guard` + `engram-grant-policy`; se añade `navx memory promote` con dry-run por defecto y journal efímero. Nada escribe en Engram automáticamente.
6. **Sin operaciones de GitHub/gh** por ahora; todo local.
7. **Commits** atómicos con Conventional Commits (`conventional-es`).

## Toolchain (Windows + WSL)

- Node: `v26.14.0` instalado con `fnm` (el default de la máquina sigue en `v24.23.0`). Para usarlo:
  ```powershell
  $env:PATH = "C:\Users\hsperez\AppData\Roaming\fnm\node-versions\v26.14.0\installation;$env:PATH"
  ```
- Bun: `1.4.4` (npm global).
- Rust: `1.99.1` **en WSL Ubuntu**. El crate es Unix-only (usa `std::os::unix`), así que no compila en Windows: 83 errores con host MSVC/GNU. WSL tiene `build-essential` instalado con `wsl -u root`.
  ```powershell
  wsl -d Ubuntu -- bash -lc "cd /mnt/c/Users/hsperez/navori-x && export PATH=/home/hsperez/.cargo/bin:/usr/bin:/bin && export CARGO_TARGET_DIR=/home/hsperez/navori-target && cargo build -p navori-cli --locked"
  ```
- Docker `rust:1.99.1` también está disponible como alternativa reproducible.
- Node `v22.22.1` dentro de WSL: los tests de delegación de Rust lo invocan; sin él fallan con `node not in PATH`.
- Correcciones de portabilidad Windows ya aplicadas (necesarias para el baseline local):
  - `packages/cli/vitest.workers.ts`: `sh` ausente ⇒ `ulimit` infinito en vez de crash.
  - `packages/cli/scripts/ensure-dist.ts`: `bun` se invoca con shell en Windows y tolera stdout ausente.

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
- [ ] T0.3 Baseline verde.
- [x] T0.4 `MEMORY.md`, `PLAN.md`, `FORK.md`.
- [ ] T0.5 Identidad `navx`.
- [ ] T0.6 Guardia de no-colisión.
- [ ] Fase 1: engine OpenCode.
- [ ] Fase 2: `npx-skills` + `skillGroups`.
- [ ] Fase 3: `grok` + `antigravity`.
- [ ] Fase 4: memoria gobernada.

## Siguiente tarea

T0.3: registrar el baseline verde (Rust en WSL, TS con Node 26). Después, T0.5: exponer el binario `navx`.

## Invariantes

1. No se reescribe la lógica de managed blocks, markers ni el commit atómico.
2. El render nuevo va en Rust; el TS congelado no recibe lógica de render.
3. Engram no se escribe automáticamente.
4. Un commit por tarea; build/typecheck/tests de la zona en verde.
5. El delta vive en `feat/*`; `main` es espejo de `upstream/main`.

## Comandos

```powershell
# Rust (WSL; el crate no compila en Windows)
wsl -d Ubuntu -- bash -lc "cd /mnt/c/Users/hsperez/navori-x && export PATH=/home/hsperez/.cargo/bin:/usr/bin:/bin && export CARGO_TARGET_DIR=/home/hsperez/navori-target && cargo test --workspace --locked"

# TS / monorepo (Node 26 primero en PATH)
$env:PATH = "C:\Users\hsperez\AppData\Roaming\fnm\node-versions\v26.14.0\installation;$env:PATH"
bun install
bun run typecheck
bun run --filter navori test
bun run check:render
```

## Riesgos abiertos

1. **Grok Build:** formato no documentado en el repo; el spike T3.1 es bloqueante.
2. **Node 26:** instalado con `fnm`, pero no es el default de la máquina. Todo comando de test debe anteponer su directorio al `PATH`.
3. **`render --engine`:** no existe upstream; decidir flag nuevo o render por config.
4. **Packaging:** el renombrado toca `build.rs`, postinstall y bins; T0.7 es el mayor riesgo de la Fase 0.
5. **Oráculo:** la exclusión de engines nuevos debe ser explícita o los tests de paridad fallarán.
