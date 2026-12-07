# FORK — navori-x

## Identidad

- **Proyecto:** `navori-x`
- **Binario:** `navx`
- **Paquete:** `@navori-x/cli` (artefacto npm); el paquete fuente interno sigue llamándose `navori`.
- **Base:** [`UlisesCm/navori-harness`](https://github.com/UlisesCm/navori-harness) tag `v0.13.0` (commit `90fe7994`)
- **Remoto del fork:** [`AmpolStack/navori-x`](https://github.com/AmpolStack/navori-x), público, rama `feat/navx`.
- **Release vigente:** `v0.13.4-navx.5` (npm `0.13.4`; plataformas: `darwin-arm64`, `darwin-x64`,
  `linux-arm64`, `linux-x64`; Windows sin binario nativo).

`navx` convive con `navori`: no reemplaza bins, no publica con el nombre oficial y no comparte estado de runtime.

## Delta respecto a upstream

| Área | Cambio |
|---|---|
| Engines | `opencode`, `grok`, `antigravity` (Rust-first) |
| Plugins | `npx-skills` |
| Config | `groups` |
| Fuentes externas | `groups` con roots por proveedor; `navx add source <link>` explora e importa skills, agentes, comandos, hooks y MCP con opt-in (`--hooks`/`--mcp`) a los roots del engine |
| CLI | `navx add group:<id>`, `navx memory promote` |
| Memoria | Extensión de la write-gate existente; sin escritura automática |

Todo lo demás se hereda de upstream. La lógica de managed blocks, markers, backups y commit atómico no se modifica.

## Política de rebase

1. `upstream/main` es la referencia. El trabajo vive en ramas `feat/*`.
2. Rebase mensual o tras un release relevante:
   ```bash
   git fetch upstream
   git rebase upstream/main feat/navx
   ```
3. Tras un rebase que toque managed blocks o assets:
   ```bash
   navx render --apply
   navx doctor
   ```
4. Resolver conflictos **dentro** de un bloque gestionado con `navx render --apply`, nunca editando el bloque a mano.
5. Registrar en `MEMORY.md` la base de cada release y el resultado del rebase.

## Oráculo TS↔Rust

- `opencode`, `grok` y `antigravity` no tienen adaptador en el TS congelado: su render vive en
  Rust. Se excluyen del oráculo TS↔Rust y se cubren con goldens Rust-only
  (`opencode_golden.rs`/`opencode.snap` y `new_engines_golden.rs`/`grok.snap` +
  `antigravity.snap`).
- `navx memory promote` es una extensión de CLI del fork: no está en `ROOT_COMMANDS` ni en el
  golden de superficie del TS congelado; su contrato vive en `docs/memory-governance.md` y en
  `crates/navori-cli/tests/memory*.rs`.
- La exclusión es explícita y documentada aquí, nunca por omisión: el engine sigue en `ENGINES` y en
  la puerta nativa de `render`.

## Reglas de contribución

- Conventional Commits (`conventional-es`), un commit por tarea.
- Código, comentarios y documentación del repo en inglés; chat y `MEMORY.md` en español.
- Sin rastro de IA en commits ni PRs.
- Cada cambio de engine incluye: plan, dispatch, drift/doctor, golden y exclusión explícita del oráculo.
