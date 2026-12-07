# PLAN — navori-x (`navx`)

- **Base:** `UlisesCm/navori-harness` tag `v0.13.0` (commit `90fe7994`).
- **Estado:** Fase 0 en curso.
- **Convención:** un commit por tarea, Conventional Commits (`conventional-es`).
- **Referencias:** `MEMORY.md` (estado), `FORK.md` (delta y rebase).

---

## Invariantes

1. No se reescribe la lógica de managed blocks, markers ni el commit atómico.
2. **Rust-first:** los engines nuevos se implementan en `crates/navori-core/src/render/`.
3. El TS congelado solo recibe ids, schema y UX (`init`, `add`, `configure`).
4. Engram nunca se escribe automáticamente; solo `navx memory promote`.
5. Los engines nuevos se excluyen del oráculo TS↔Rust de forma explícita y documentada.
6. Cada commit deja build, typecheck y tests de la zona en verde.

---

## Fase 0 — Bootstrap

- [x] **T0.1 Repo y base**
  - Clonar `v0.13.0`, remoto `upstream`, rama `feat/navx`.
  - Criterio: `git log -1` en `v0.13.0`; el plan fundacional queda como untracked.
  - Commit: `chore: fijar base navori v0.13.0`

- [x] **T0.2 Toolchain**
  - Rust `1.99.1` (rustup, `rustfmt` + `clippy`) y `bun@1.4.4`.
  - Guía portable (`docs/setup.md`) y verificación (`bun run check:env`); en Windows Rust corre en WSL2.
  - Criterio: `rustc --version` y `bun --version` correctos.
  - Commit: `chore: documentar toolchain de desarrollo`

- [x] **T0.3 Baseline verde**
  - `bun install`, `cargo build`, `cargo test --workspace --locked`, `bun run typecheck`, `bun run check:scoped`.
  - El gate completo corre en un clone WSL-native; en Windows solo la mitad TypeScript (ver `MEMORY.md`).
  - Criterio: baseline registrado en `MEMORY.md` con versiones y resultado.
  - Commit: `chore: registrar baseline de build y tests`

- [x] **T0.4 Persistencia**
  - `MEMORY.md`, `PLAN.md`, `FORK.md`.
  - Criterio: los tres existen y se enlazan entre sí.
  - Commit: `docs: añadir memoria, plan y guía del fork`

- [x] **T0.5 Identidad `navx`** (`e9ba60db`)
  - `crates/navori-cli`: nuevo bin `src/bin/navx.rs`; se conserva `navori-rust` como nombre interno (lo invocan la delegación TS y los hooks).
  - `packages/cli/package.json`: añadir el bin `navx` junto al `navori` existente.
  - Criterio: `cargo run -p navori-cli --bin navx -- --version` responde; `bunx navx --version` responde; typecheck verde.
  - Commit: `feat: exponer el binario navx`
  - **Decisión de alcance:** el renombrado del paquete npm a `@navori-x/cli` y de los bins de `packaging/npm` se difiere a T0.7. Toca `build.rs`, el tarball legacy, `dist-assemble` y ~50 referencias; hacerlo antes del baseline multiplica el riesgo sin aportar valor local. La identidad de usuario (`navx`) queda cubierta aquí.

- [x] **T0.7 Renombrado de distribución** (`98df1c2a`)
  - `dist-assemble.mjs`: `@navori-x/cli`, plataformas `@navori-x/cli-<os>-<cpu>`, legacy
    `@navori-x/legacy`; bins `navx`, `navx-native-hook`, `navx-rust` y alias interno `navori-rust`.
  - `packaging/npm/{bin,lib}` actualizado; `packages/cli` conserva el nombre `navori` (TS congelado)
    y `build.rs` lee ese paquete fuente.
  - Criterio: `npm pack` produce `navori-x-cli-0.13.0.tgz` con nombre `@navori-x/cli`, bin `navx` y
    el postinstall enlaza el binario; verificado con un ensamblado local.
  - Publicado: repo `AmpolStack/navori-x` (público), release prerelease `v0.13.0-navx.1` y los tres
    paquetes en npm (`@navori-x/cli`, `@navori-x/cli-linux-x64`, `@navori-x/legacy`, `0.13.0`).
  - Commit: `feat: publicar el fork como @navori-x/cli`

- [x] **T0.6 Guardia de no-colisión** (`d8e634a0`)
  - Test que falla si desaparece `navx` o un bin apunta fuera del paquete. La colisión de nombre
    del paquete y de sus bins la cubre T0.7, cuando ocurre el renombrado.
  - Criterio: test rojo con la regresión.
  - Commit: `test: impedir colisión con el binario navori`

---

## Fase 1 — Engine OpenCode

- [x] **T1.1 Registrar el id** (`96c9d78b`)
  - `ENGINES` en `packages/cli/src/lib/config/schema.ts`.
  - `ENGINE_OPTIONS` en `packages/cli/src/commands/init.ts`.
  - `packages/cli/src/engines/shared/engine-capabilities.ts`.
  - Lista válida y normalización en `crates/navori-core/src/config.rs`.
  - Criterio: `navx init --engines opencode` valida.
  - Commit: `feat(config): registrar el engine opencode`

- [x] **T1.2 Plan del engine en Rust** (`012eeefd`)
  - Nuevo `crates/navori-core/src/render/opencode.rs`.
  - Reutiliza `resolve_harness_plan`, `collect_managed` y `frontmatter`.
  - Salidas: `.opencode/skills/<id>/SKILL.md`, `.opencode/agents/<id>.md`, `.opencode/commands/<id>.md`.
  - Decisiones: `orchestrator` se planifica como `mode: primary` y el resto como `subagent`;
    `steps` toma `maxTurns`; `permissions` se deriva de `tools` (edit/shell/subagent/webfetch/
    websearch); `model` se omite porque `models.*` son alias de Claude. Los comandos se generan
    solo para las workflow skills y cargan la skill por id.
  - Criterio: test unitario del plan sin escribir en disco (`MapView` en memoria).
  - Commit: `feat(render): planificar archivos de opencode`

- [x] **T1.3 Dispatch y reporte** (`13970142`)
  - `render/command.rs`: `ExtraEngine.opencode`, `plan_target` y `commit_target`.
  - `render/report.rs` y `--json` consumen `written()`/`skipped()`/`warnings()`.
  - Criterio: `navx render` lista los archivos sin escribir; test de `plan_render` + `human_report`
    con un `RepoView` en memoria.
  - Commit: `feat(render): despachar el engine opencode`

- [x] **T1.4 Condiciones y puerta nativa** (`260fad8d`)
  - `crates/ported.json`: la entrada de `render` admite `opencode`; el gate de
    `crates/navori-cli/src/render.rs` lo admite sin cambios de código.
  - `render/plan.rs`: condición `onOpenCode`.
  - `scripts/js/rust-areas.mjs` no cambia: inventaría comandos y flags, no engines.
  - Criterio: con `engines: ["opencode"]`, `navx render --json` corre nativo, lista los archivos y
    no escribe; test en `crates/navori-cli/tests/render.rs`.
  - Commit: `feat(render): habilitar la ruta nativa de opencode`

- [x] **T1.5 Escritura, drift y backups** (`8bec512a`)
  - `--apply` escribe los `pending` de OpenCode con un solo `commitWrites` (backup compartido).
  - `diagnose/health.rs` y `render/ignore_files.rs`: `.opencode/{agents,skills,commands}` en
    `ENGINE_OUTPUTS` (drift, huérfanos, gitignore/prettierignore).
  - `diagnose/doctor_assets.rs`: `OPENCODE_GAPS` con los 11 controles no aplicados.
  - Criterio: doble `render --apply` idempotente, backup en la primera, `doctor` sin drift; tests
    `opencode_apply_is_idempotent_and_backs_up` y `opencode_marker_files_are_scanned_for_drift`.
  - Commit: `feat(doctor): reconocer los archivos de opencode`

- [x] **T1.6 Golden y exclusión del oráculo** (`b3ab80d6`)
  - `crates/navori-oracle-tests/tests/opencode_golden.rs` y `tests/golden/opencode.snap`: golden
    Rust-only de orchestrator, implementer, una skill y un comando, con version/hash normalizados.
  - `FORK.md` documenta la exclusión TS↔Rust del render: el TS congelado no tiene adaptador OpenCode.
  - `fix(diagnose)` (`0a471222`): `ENGINE_OUTPUTS` de TS incluye `.opencode/**` para que el oráculo
    de inventarios coincida.
  - Criterio: golden verde; la suite completa pasa (`843 passed, 0 failed`) y `test:assets`
    (`4337 + 12 passed`).
  - Commit: `test: cubrir opencode y excluirlo del oráculo TS`

---

## Fase 2 — `npx-skills` y `skillGroups`

- [x] **T2.1 Plugin `npx-skills`** (`b6660a5e`)
  - `packages/plugins/npx-skills/{plugin.json,package.json,README.md}`.
  - `externalTool`: `npx`, Node `>= 22.20` en `engines` y en la documentación; instalación por
    plataforma + `installDocs`.
  - Registro en `KNOWN_PLUGINS` (TS y Rust), `features.plugins: 6` y tabla de plugins del README.
  - Criterio: `add.test.ts` verifica que `navx add npx-skills` registra el plugin y avisa si `npx`
    falta. Validado con la suite completa (843/0) y `test:assets` (4337 + 12).
  - Commit: `feat(plugins): añadir el plugin npx-skills`

- [x] **T2.2 Schema `skillGroups`** (`859c8731`)
  - TS `SkillGroupsSchema` y Rust `skill_group`/`skill_groups`; campo opcional, compatible con
    configs antiguas.
  - `source` y `skills` se trimmean; `skills` exige al menos uno; el id del grupo es kebab-case;
    el grupo hace `passthrough` para conservar `ref` y selectores futuros.
  - Schema del sitio regenerado (`apps/website/public/schema/navori.config.v1.json`).
  - Criterio: casos válidos e inválidos en `schema.test.ts` (64) y en `config.rs`; suite completa
    844/0 y `test:assets` 4337 + 12.
  - Commit: `feat(config): añadir grupos de skills`

- [x] **T2.3 Resolución de grupos** (`e2001886`)
  - `packages/cli/src/lib/skills/groups.ts`: clone `github:`/`https:`/`ssh:`/`git@`/`file:`, pin
    `ref` (o `HEAD`), localizar `<id>/SKILL.md`, `skills/<id>/SKILL.md` o `<id>.md`, validar ids
    kebab-case y copiar solo las skills pedidas a `.agents/skills/<id>/`.
  - `SKILL.md` pasa por `renderManagedFile` (managed id `group-<group>-<id>`, source
    `@navori/plugin-npx-skills`); los archivos de soporte se copian, los symlinks se rechazan.
  - Criterio: tests con repos Git locales; `backend` materializa solo `api-design`, `ref` fijo.
  - Commit: `feat(skills): resolver grupos externos`

- [x] **T2.4 Comando `add group:<id>`** (`9c984c82`)
  - `packages/cli/src/commands/add.ts`: `group:<id>` antes del plugin, `--engine` validado contra
    `ENGINES`, escritura de `ref` en `skillGroups` y feedback i18n es/en.
  - Criterio: test `add-group.test.ts` materializa el grupo y persiste el `ref`.
  - Commit: `feat(cli): materializar grupos de skills`

- [x] **T2.5 Seguridad y límites** (`e5ffc47e`)
  - Tests: path traversal, id inválido/duplicado, repo sin skills, symlink, source no soportado,
    fallo de Git y `ref` inmutable.
  - Criterio: los 9 tests de seguridad pasan (1 skip de symlink en Windows; corre en Linux).
  - Commit: `test(skills): cubrir riesgos de grupos externos`

---

## Fase 3 — Grok Build y Antigravity

- [x] **T3.1 Spike de formatos** (`52762d62`)
  - `docs/grok.md`: Terminal UI vs Agents Window, `AGENTS.md`/`.grok/rules`, `.grok/skills`,
    `.grok/agents`; se descarta `.cursor/rules/*.mdc` porque Grok no lo lee.
  - `docs/antigravity.md`: `AGENTS.md`/`.agents/rules` con `trigger`, `.agents/skills`,
    `.agents/agents`, `.agents/mcp_config.json`, límites y migración de workflows.
  - Criterio: ambos docs con fuentes oficiales (checked 2026-12-05).
  - Commit: `docs: documentar formatos de grok y antigravity`

- [x] **T3.2 Engine `grok`** (`b43c2896`)
  - Nuevo `render/grok.rs`; registrado en TS + Rust; no toca `cursor`.
  - Salidas: `.grok/rules/navori.md`, `.grok/skills/<id>/SKILL.md`, `.grok/agents/<id>.md`;
    comandos omitidos porque una skill ya es slash command.
  - Criterio: `engines: ["grok"]` planifica y reporta esas rutas; `cursor` sigue igual.
  - Commit: `feat(render): añadir el engine grok`

- [x] **T3.3 Engine `antigravity`** (`8e0202fa`)
  - Nuevo `render/antigravity.rs`: `.agents/rules/*.md`, `.agents/skills/<id>/SKILL.md`,
    `.agents/mcp_config.json`.
  - Comparte el root `.agents/skills` con Codex/Pi: no escribe skills si alguno está configurado.
  - Commit: `feat(render): añadir el engine antigravity`

- [x] **T3.4 Verificación cruzada** (`cdea4d0a`)
  - `render`, `doctor` y golden para ambos engines; preview/apply/doctor en
    `crates/navori-cli/tests/render.rs`.
  - Commit: `test: verificar grok y antigravity`

---

## Fase 4 — Memoria gobernada (extensión)

- [x] **T4.1 Auditar la write-gate** (`a3e7e77e`)
  - `docs/memory-governance.md`: matriz rol→herramienta derivada de `engramGrantsByRole()`,
    aplicación en Claude (tools) y Codex (hook), fallback y límites.
  - Commit: `docs: documentar la write-gate de engram`

- [x] **T4.2 Journal efímero** (`9f04b39a`)
  - `.navori/state/memory/journal.md` bajo `.navori/state/`, ya ignorado por git.
  - `navori_core::memory`: parseo/escritura del journal y slug de topic.
  - Commit: `feat(memory): añadir journal efímero`

- [x] **T4.3 `navx memory promote`** (`4f928ac0`)
  - `crates/navori-cli/src/memory.rs` + `NATIVE` / `ported.json`.
  - Dry-run por defecto; `--apply` exige `--yes`; `engram save` por candidato; fallo deja el
    journal intacto; un hook no puede promover.
  - Commit: `feat(cli): añadir memory promote con write-gate`

- [x] **T4.4 Tests de no-escritura** (`f279584d`)
  - `memory_no_write.rs`: `render`, `sync` y hooks con un `engram` falso no escriben.
  - Commit: `test(memory): impedir escrituras automáticas`

---

## Fase 5 — Fuentes externas

- [x] **T5.1 Roots por proveedor y destino** (`b6c44498`)
  - `groups` busca el layout neutral `skills/` y después `.claude/skills`, `.agents/skills`,
    `.opencode/skills`, `.grok/skills` y `.cursor/skills`.
  - `targets` en el grupo o `navx add group:<id> --target <engines>` elige el root destino
    (`.claude/skills`, `.opencode/skills`, `.grok/skills`, `.agents/skills`, `.cursor/skills`).
  - Sin target se conserva `.agents/skills` por compatibilidad.
  - Commit: `feat(skills): descubrir roots por proveedor y destino`

- [x] **T5.2 Explorador `add source`** (`680c9083`)
  - `navx add source <link>` clona, cataloga skills/agents/commands/hooks/MCP y permite elegir
    skills y roots destino.
  - `--yes` importa todas las skills; `--engine`/`--target` fijan los roots. Persiste el grupo en
    `groups` con el `ref` resuelto.
  - Agentes/comandos/hooks/MCP se listan, pero todavía no se importan.
  - Commit: `feat(skills): explorar una fuente con add source`

- [x] **T5.3 Importar agentes** (`0817e442`)
  - Roots `.claude/agents`, `.opencode/agents`, `.grok/agents`, `.agents/agents`, `.cursor/agents`
    y `agents/`.
  - Adapta frontmatter a Claude/Cursor (original), OpenCode (`mode`, `steps`, `permissions`) y
    Grok (`readonly`). Antigravity/Codex/Pi se omiten con aviso por no tener agentes Markdown
    portables.
  - Commit: `feat(sources): importar agentes y comandos desde add source`

- [x] **T5.4 Importar comandos** (`0817e442`)
  - Roots `.claude/commands` y `.opencode/commands`; se copian a Claude/OpenCode.
  - Grok y Antigravity se omiten con aviso (no tienen command file propio).
  - Commit: `feat(sources): importar agentes y comandos desde add source`

- [x] **T5.5 Hooks y MCP con opt-in** (`24f8d6af`)
  - `add source --hooks` copia scripts del mismo engine a `.claude/hooks`, `.codex/hooks` o
    `.pi/navori/hooks`; no los registra automáticamente.
  - `add source --mcp` fusiona `mcpServers` en `.mcp.json` (Claude) o
    `.agents/mcp_config.json` (Antigravity); Codex/OpenCode/Pi se omiten con aviso.
  - Sin las banderas, hooks y MCP solo se listan.
  - Commit: `feat(sources): importar hooks y MCP con opt-in`

- [x] **T5.6 Renombrar `skillGroups` a `groups`** (`25bf6953`)
  - `groups` es el nombre canónico del config; `skillGroups` sigue leyéndose como alias
    deprecado y se reescribe como `groups` al guardar.
  - Schema TS/Rust, sitio, `add group`, `add source`, docs y tests alineados.
  - Commit: `refactor(config): renombrar skillGroups a groups`

- [x] **T5.7 Referencia de comandos** (`a9b81340`)
  - `docs/commands.md` lista los comandos raíz y sus subcomandos, con origen (`navori` o
    `navx-only`) y flags por comando.
  - Commit: `docs: documentar los comandos de navx`

- [x] **T5.8 Release 0.13.1** (`51d49c58`, `49fee063`, `2ee1373a`)
  - Bump de versión, re-render del espejo, nota de release y OG; README es/zh-CN sincronizados.
  - Publicado en npm: `@navori-x/legacy@0.13.1`, `@navori-x/cli-linux-x64@0.13.1` y
    `@navori-x/cli@0.13.1` (`latest` movido al final).
  - Tag `v0.13.1-navx.2` y GitHub Release; rama `dev` creada en el tip para el flujo de upstream.
  - Commit: `chore(release): navori v0.13.1`

- [x] **T5.9 Engines nativos en `init`** (`21fe58d8`)
  - Detección de `.opencode`, `.grok`, `.pi` y Antigravity; lista completa de engines en el wizard.
  - `init` renderiza con el binario nativo cuando este delegó (`NAVORI_NATIVE`); el fallback TS
    avisa que opencode/grok/antigravity necesitan el binario.
  - Matriz de soporte por engine en `docs/commands.md`.
  - Commit: `feat(init): detectar engines nativos y renderizar con el binario`

- [x] **T5.10 Release 0.13.2** (`c03c180c`, `76268751`)
  - Bump, re-render, nota 0.13.2, OG y `skills-security-quality` en 0.13.2.
  - Publicado en npm: `@navori-x/legacy@0.13.2`, las cuatro plataformas
    (`@navori-x/cli-{darwin-arm64,darwin-x64,linux-arm64,linux-x64}@0.13.2`) y
    `@navori-x/cli@0.13.2`; tag `v0.13.2-navx.3` y GitHub Release.
  - Los binarios darwin/arm64 salen del workflow `rust-release.yml` (run 47811356423); los probes
    de las cuatro plataformas pasaron.
  - Commit: `chore(release): navori v0.13.2`

- [x] **T5.11 Guía de repositorios fuente** (`2669b004`)
  - `docs/source-repositories.md`: estructura neutral y por proveedor, mapeo por target, ejemplo de
    `groups`, verificación local y límites.
  - Commit: `docs: guia de repositorios de skills, agentes y comandos`

- [x] **T5.12 Release 0.13.3** (`3c10785c`, `8c41b633`, `c0bead98`)
  - Fix del mapeo OpenCode, display mapper `navx` y nota 0.13.3; cuatro binarios publicados.
  - Tag `v0.13.3-navx.4`; CI `rust-release.yml` run 47870003278.
  - Commit: `chore(release): navori v0.13.3`

- [x] **T5.13 Release 0.13.4** (`4dbdb5cc`, `8b63e6b0`)
  - Fix del mapper con ANSI, bump y publicación; tag `v0.13.4-navx.5`.
  - npm: `@navori-x/cli`, `@navori-x/legacy`, `linux-x64`, `linux-arm64` y `darwin-x64` en 0.13.4.
    `darwin-arm64` quedó en 0.13.2: el runner macOS ARM se canceló en CI.
  - Commit: `chore(release): navori v0.13.4`

---

## Validación por fase

```bash
# Unix / WSL-native clone
cargo fmt --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace --locked
bun run check:scoped
bun run typecheck
bun run test:assets

# Windows (/mnt/c): solo la mitad TypeScript
bun run check:scoped
bun run typecheck
```

## Riesgos abiertos

1. **Grok Build:** Terminal UI implementada en `.grok/` y verificada con golden; la Agents Window
   (`.agents/skills` + `.cursor/agents`) queda fuera para no pisar a Codex/Pi.
2. **Antigravity:** este delivery no renderiza `.agents/agents`; los subagentes quedan para una
   extensión posterior.
3. **Node 26:** el monorepo exige `>=26`; `fnm` lo instala, pero cada shell de test necesita
   `fnm use 26` (o el hook `fnm env --use-on-cd`).
4. **`render --engine`:** no existe upstream; decidir flag o render por config.
5. **Packaging:** el renombrado toca `build.rs`, postinstall y bins.
6. **Oráculo:** la exclusión de los engines nuevos debe quedar explícita.
