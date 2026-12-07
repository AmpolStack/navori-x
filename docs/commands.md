# Comandos de `navx`

Referencia de los comandos disponibles. `navx` es el binario de **navori-x**; el paquete fuente
interno sigue llamándose `navori`, pero la CLI imprime `navx` en todo su texto (ayuda, errores y
reportes). Los nombres de archivo (`navori.config.json`), el scope `@navori-x/*`, los directorios
`.navori/`, las variables `NAVORI_*` y los marcadores `navori:*` conservan su nombre.

## Leyenda

| Etiqueta | Significado |
|---|---|
| `navori` | Heredado del proyecto original [`UlisesCm/navori-harness`](https://github.com/UlisesCm/navori-harness). |
| `navx` | Extensión de este fork. |
| `navx-only` | Comando que no aparece en la ayuda raíz (`navx --help`); existe solo en `navx`. |

## Qué añade `navx`

Todo lo de navori sigue disponible. Las diferencias de CLI son:

| Añadido | Dónde |
|---|---|
| `groups` en `navori.config.json` (alias deprecado: `skillGroups`) | Config |
| `navx add group:<id>` | Materializa un grupo ya declarado. |
| `navx add source <link>` | Clona una fuente Git y elige skills, agentes, comandos, hooks y MCP. |
| `--target` y `--hooks`/`--mcp` en `add` | Roots destino e importación opt-in de hooks/MCP. |
| `navx memory promote` | Promoción gobernada a Engram (binario nativo, oculto). |
| Engines `opencode`, `grok`, `antigravity` | Config y `navx configure engines`. |

## Raíz

| Comando | Origen | Qué hace |
|---|---|---|
| `init` | `navori` | Adopta navori en el repo, detecta stack y renderiza. |
| `add` | `navori` + `navx` | Registra plugins y, en este fork, grupos o fuentes externas. |
| `remove` | `navori` | Desactiva un plugin y limpia sus bloques/scripts. |
| `adopt` | `navori` | Pone bajo gestión un archivo del harness escrito a mano. |
| `configure` | `navori` | Modifica secciones de `navori.config.json`. |
| `update` | `navori` | Actualiza el CLI y luego hace `refresh`. |
| `refresh` | `navori` | Re-detecta, refresca config y sincroniza. |
| `render` | `navori` | Renderiza los engines configurados (preview por defecto). |
| `sync` | `navori` | Actualiza el harness y resuelve conflictos. |
| `scan` | `navori` | Detecta workspaces de un monorepo. |
| `registry` | `navori` | Registro global de repos. |
| `doctor` | `navori` | Diagnóstico de config, drift y herramientas. |
| `status` | `navori` | Resumen rápido del repo. |
| `workspace` | `navori` | Workspaces cross-repo. |
| `ticket` | `navori` | Tickets como archivos. |
| `backup` | `navori` | Lista, restaura y poda backups. |
| `migrations` | `navori` | Lista y restaura migraciones. |
| `preset` | `navori` | Presets locales en `.navori/presets/`. |
| `codex` | `navori` | Comandos específicos de Codex. |
| `dominio` | `navori` | Base de conocimiento del workspace. |
| `audit` | `navori` | Uso del harness y adherencia. |
| `receipt` | `navori` | Recibos del contenido revisado. |
| `plan` | `navori` | Planificación por niveles. |
| `spec` | `navori` | Clasificación y validación de specs. |
| `handoff` | `navori` | Handoffs entre agentes. |
| `master` | `navori` | Master plan v2. |
| `tools` | `navori` | Comandos de máquina/herramientas. |
| `gate` | `navori` | Quality gate. |
| `memory` | `navx-only` | Memoria gobernada (journal y promoción a Engram). |

## `add`

| Forma | Origen | Qué hace |
|---|---|---|
| `navx add <plugin>` | `navori` | Habilita un plugin (`tgrep`, `gh`, `npx-skills`, etc.). |
| `navx add group:<id>` | `navx` | Materializa un grupo declarado en `groups`. |
| `navx add source <link>` | `navx` | Clona y explora una fuente Git; permite elegir assets. |

Flags de `add`:

| Flag | Para qué |
|---|---|
| `--cwd=<dir>` | Directorio del repo. |
| `--yes` | Sin preguntas; con `add source`, selecciona todos los assets importables. |
| `--skip-install` | No instala la herramienta externa del plugin. |
| `--engine=<engine>` | Engine para condiciones de render; en `add source`, fallback de targets. |
| `--target=<engines>` | Roots destino separados por coma (`claude,opencode,grok...`). |
| `--hooks` | Con `add source`: importar hooks del mismo engine. |
| `--mcp` | Con `add source`: fusionar servidores MCP. |

- `add source` explora skills, agentes, comandos, hooks y MCP en el repositorio fuente. La
  estructura que debe tener ese repo está en
  [`source-repositories.md`](./source-repositories.md).

- Skills/agents/commands se eligen en multiselect.
- Hooks/MCP solo se eligen si pasás `--hooks`/`--mcp`.
- `--yes` importa todos los assets seleccionables; sin `--yes`, pregunta.
- Persiste la fuente en `groups` con el `ref` resuelto.

## `configure`

| Subcomando | Qué hace |
|---|---|
| `plugins` | Habilita/deshabilita plugins. |
| `quality-gate` | Cambia los comandos `fast`/`full`. |
| `branch-base` | Rama base para diffs y gates. |
| `pr-target` | Rama destino de PRs. |
| `language` | Idioma de assets gestionados (`es`/`en`). |
| `migrate` | Renombra claves retiradas. |
| `engines` | Agrega/quita engines. |
| `workspace` | Asocia el repo a un workspace. |
| `blocks` | Excluye bloques gestionados. |

## `render` y `sync`

`render`:

| Flag | Qué hace |
|---|---|
| `--apply` | Escribe los cambios (sin esto es preview). |
| `--dry-run` | Alias explícito de preview. |
| `--json` | Salida máquina. |
| `--force` | Regenera configs corruptas con backup. |
| `--workspace=<name>` | Renderiza solo un workspace. |
| `--all` | Renderiza todos los repos del registro. |
| `--prune` | Quita repos inexistentes o outputs de engines deshabilitados. |
| `--verbose` | Detalle por repo con `--all`. |

`sync`:

| Flag | Qué hace |
|---|---|
| `--dry-run` | Preview. |
| `--apply` | Aplica sin preguntar. |
| `--yes` | Confirma; implica `--apply`. |
| `--interactive` | Resuelve conflictos de bloques uno por uno. |
| `--accept-new` | Sobrescribe conflictos con la versión renderizada. |
| `--accept-new-files` | Sobrescribe archivos completos en conflicto. |
| `--keep-mine` | Mantiene tus ediciones y aplica el resto. |
| `--workspace=<name>` | Solo un workspace. |
| `--json` | Salida máquina. |

## `plan`

| Subcomando | Qué hace |
|---|---|
| `classify` | Calcula score y nivel de una tarea. |
| `render` | Renderiza `workplan_<feature>.md` desde JSON. |
| `update` | Cambia el progreso de un criterio o agrega una decisión. |
| `check` | Valida el workplan. |
| `gate` | Gate `PreToolUse(Agent)` para `harness.planTiers`. |
| `acknowledge` | Registra una decisión de escalación. |
| `escalation-reset` | Reinicia el conteo de rechazos de un feature. |
| `resume` | Revalida continuidad. |

## `spec`

| Subcomando | Qué hace |
|---|---|
| `classify` | Clasifica una spec como PR o delivery. |
| `check` | Valida `spec.md`/`tasks.md`. |

## `master`

| Subcomando | Qué hace |
|---|---|
| `init` | Crea el master plan (`PLAN.md`). |
| `status` | Estado derivado del plan. |
| `check` | Valida la etapa activa. |
| `accept` / `reject` | Registra el veredicto del usuario. |
| `migrate` | Migra una etapa v1 a v2. |
| `template` | Imprime una plantilla. |
| `delivery-check` | Verifica la preparación de la entrega sin escribir. |
| `delivery-slice`, `delivery-baseline`, `delivery-queue`, `delivery-revoke`, `delivery-criterion` | Autorización y alcance de la entrega (v1, read-only). |
| `delivery-review`, `delivery-present`, `delivery-decision`, `delivery-publication` | Review, demo, decisión y publicación de la entrega (v1, read-only). |
| `mode`, `ux`, `advance`, `part`, `close` | Etapas v1 (read-only). |

## `handoff`

| Subcomando | Qué hace |
|---|---|
| `check` | Valida el handoff del implementer. |
| `render` | Renderiza el handoff Markdown. |
| `log-review` | Registra hallazgos de review. |
| `attest` | Atestigua ownership de la entrega. |
| `prepare-parallel`, `begin-parallel`, `complete-parallel`, `finalize-parallel` | Flujo paralelo. |

## `receipt` y `gate`

| Comando | Qué hace |
|---|---|
| `receipt sign` | Firma el contenido a publicar. |
| `receipt check` | Verifica contra un recibo. |
| `receipt gate` | Decide gate scoped o full por milestone. |
| `receipt review` | Evidencia de review (begin/seal). |
| `receipt ci` | Verifica la suite CI en HEAD. |
| `gate fast` | Corre el gate rápido. |
| `gate full` | Corre el gate completo. |
| `gate foreign` | Gate para un repo destino registrado. |
| `gate probe` | Sonda de entorno para el gate. |

## `workspace`, `ticket`, `dominio`

| Comando | Subcomandos |
|---|---|
| `workspace` | `init`, `ls`, `show`, `link`, `add-repo`, `set-default`, `render`, `rename`, `delete` |
| `ticket` | `list`, `show`, `new`, `archive`, `unarchive`, `delete` |
| `dominio` | `init`, `list`, `show`, `reindex`, `inject`, `doctor` |

## `backup`, `migrations`, `preset`, `registry`

| Comando | Subcomandos |
|---|---|
| `backup` | `list`, `restore`, `prune` |
| `migrations` | `list`, `restore` |
| `preset` | `init` |
| `registry` | `ls`, `scan`, `add`, `remove`, `prune` |

## `codex`, `tools`, `audit`

| Comando | Subcomandos / modo |
|---|---|
| `codex` | `evaluation`, `profile`, `trust`, `approval`, `integration` |
| `tools` | `notice`, `session-context`, `rust-shadow` |
| `audit` | `--arm` / `--disarm` y modos de reporte |

## `memory` (`navx-only`)

Comando del binario nativo: no aparece en la ayuda raíz y depende del paquete
`@navori-x/cli-<os>-<cpu>` (Linux `x64`/`arm64`, macOS `x64`/`arm64`). En una instalación sin
binario nativo, como Windows, no está disponible.

```bash
navx memory promote                 # dry run: lista candidatos
navx memory promote --apply --yes   # escribe en Engram
```

| Flag | Qué hace |
|---|---|
| `--cwd=<dir>` | Raíz del repo. |
| `--apply` | Escribe los candidatos; exige `--yes`. |
| `--yes` | Confirma la escritura. |
| `--json` | Salida máquina. |

No corre desde hooks: si detecta `NAVORI_HOOK_IMPL`/`NAVORI_HOOK_ENGINE`, se niega.

## Engines

Los engines no son comandos: se activan en `navori.config.json` o con `navx configure engines`.
`navx init` detecta los que ya existen en el repo (`.claude`, `AGENTS.md`, `.cursor`,
`.github/copilot-instructions.md`, `.codex`, `.pi`, `.opencode`, `.grok`, `.agents/rules` o
`.agents/mcp_config.json`) y muestra la lista completa de engines disponibles antes de ajustar.

| Engine | Salida | Skills | Agentes/subagentes | Comandos | Hooks | MCP |
|---|---|---|---|---|---|---|
| `claude` | `CLAUDE.md`, `.claude/` | Sí | Sí | Sí | Sí | Sí (`.mcp.json`) |
| `codex` | `AGENTS.md`, `.agents/skills`, `.codex/` | Sí | Sí | No | Sí | Sí (plugins, `.codex/config.toml`) |
| `pi` | `.pi/`, `AGENTS.md`, `.agents/skills` | Sí | Sí (`.pi/agents`) | No | Sí | Aviso; no escribe config MCP de Pi |
| `opencode` | `.opencode/` | Sí | Sí | Sí | No | No |
| `grok` | `.grok/` | Sí | Sí | No | No | No |
| `antigravity` | `.agents/` | Sí | No | No | No | Sí (plugins, `.agents/mcp_config.json`) |
| `cursor` | `.cursor/rules/` | Sí (import) | Sí (import) | No | No | No |
| `copilot` | `.github/copilot-instructions.md` | No | No | No | No | No |
| `agents-md` | `AGENTS.md` | No | No | No | No | No |

Notas:

- `opencode`, `grok` y `antigravity` se renderizan con el **binario nativo** (Linux/macOS). El
  fallback TypeScript que usa Windows no los genera y avisa; `navx init` sí los detecta y los
  escribe en la config.
- `add source` importa skills a todos los roots; agentes a Claude/OpenCode/Grok/Cursor; comandos
  solo a Claude/OpenCode; hooks solo al mismo engine (Claude/Codex/Pi); MCP solo a Claude y
  Antigravity.
- La fila MCP de `codex`/`antigravity` es del render de plugins. `add source --mcp` no fusiona
  servidores externos en Codex, OpenCode ni Pi.

→ Guía de uso: [`navx-guide.md`](./navx-guide.md) · Referencia heredada:
[`packages/cli/README.md`](../packages/cli/README.md).
