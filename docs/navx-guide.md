# Guía de uso de `navx`

`navx` es el CLI de **navori-x**, un fork de
[`navori-harness`](https://github.com/UlisesCm/navori-harness). Conserva el modelo de harness
versionado de navori y añade engines, grupos de skills, empaquetado y memoria gobernada.

Esta guía cubre el uso diario. Para el detalle de cada formato, están
[Grok](./grok.md), [Antigravity](./antigravity.md) y
[memoria gobernada](./memory-governance.md).

---

## 1. Instalación

Requisitos: **Node >= 22.12** (recomendado Node 26) y `git`.

```bash
npm i -g @navori-x/cli
navx --version
```

Sin instalación global:

```bash
npx --yes --package @navori-x/cli navx --version
```

En Windows, si PowerShell bloquea `npm.ps1`:

```powershell
npm.cmd i -g @navori-x/cli
navx --version
```

El paquete es `@navori-x/cli`; el comando es `navx`. En Linux/macOS usa el binario nativo; en
Windows y plataformas sin binario ejecuta el TypeScript congelado que viaja dentro del paquete.

---

## 2. Modelo mental

1. **`navori.config.json`** es la fuente de verdad del repo.
2. **`navx render`** calcula lo que cada engine necesita; **`--apply`** lo escribe.
3. Los archivos gestionados llevan bloques `navori:managed` con `hash`, `version` y `source`.
4. **`navx sync`** actualiza y resuelve conflictos; **`navx doctor`** detecta drift.
5. Los cambios fuera de los bloques gestionados son tuyos y no se tocan.

Flujo mínimo:

```bash
cd mi-repo
navx init
navx configure engines
navx render --apply
navx doctor
```

---

## 3. Inicio rápido

### Crear el harness

```bash
navx init                 # asistente
navx init --recommended   # sin preguntas, sin instalar herramientas externas
navx init --full          # + tgrep/acli, política estricta y pre-commit
```

`init` detecta el stack, escribe `navori.config.json`, registra el repo y renderiza.

### Elegir engines

```bash
navx configure engines
```

O editar el config:

```json
{
  "engines": ["claude", "opencode", "grok", "antigravity"]
}
```

Después:

```bash
navx render --apply
```

### Ver el estado

```bash
navx status
navx doctor
```

---

## 4. Engines disponibles

| Engine | Salida principal |
|---|---|
| `claude` | `CLAUDE.md`, `.claude/` (agentes, skills, hooks, settings) |
| `codex` | `AGENTS.md`, `.agents/skills/`, `.codex/` |
| `pi` | `.pi/`, `AGENTS.md`, `.agents/skills/` |
| `agents-md` | `AGENTS.md` neutral |
| `cursor` | `.cursor/rules/navori.mdc` |
| `copilot` | `.github/copilot-instructions.md` |
| `opencode` | `.opencode/agents`, `.opencode/skills`, `.opencode/commands` |
| `grok` | `.grok/rules`, `.grok/skills`, `.grok/agents` |
| `antigravity` | `.agents/rules`, `.agents/skills`, `.agents/mcp_config.json` |

`grok` implementa la Terminal UI. Antigravity no renderiza subagentes en esta entrega. Ver
[Grok](./grok.md) y [Antigravity](./antigravity.md).

`navx init` detecta estos roots cuando ya existen y muestra la lista completa de engines antes de
ajustar; con `--yes` usa los detectados. `opencode`, `grok` y `antigravity` se renderizan con el
**binario nativo** (Linux/macOS): el fallback TypeScript de Windows los detecta y los guarda en la
config, pero no genera sus archivos y avisa al renderizar. La matriz completa de qué asset soporta
cada engine está en [`commands.md`](./commands.md#engines).

---

## 5. Comandos del día a día

### Render y sync

```bash
navx render                 # preview: no escribe
navx render --apply         # escribe
navx render --json          # resultado máquina
navx render --all           # todos los repos del registro global
navx render --all --prune   # + quita repos que ya no existen
navx sync                   # actualiza con resolución de conflictos
navx sync --dry-run         # preview
navx sync --apply --yes     # sin preguntas
```

### Diagnóstico

```bash
navx doctor                 # config, drift, herramientas, versiones
navx doctor --strict        # falla si hay problemas
navx status                 # resumen rápido
navx audit                  # uso del harness en sesiones
```

### Actualizar

```bash
navx update                 # actualiza el CLI y luego refresh
navx refresh                # re-detecta y sincroniza
```

### Plugins

```bash
navx add tgrep              # registra e instala si hace falta
navx add gh --skip-install  # solo registra
navx remove tgrep           # desactiva y limpia sus bloques
navx configure plugins      # menú interactivo
```

Plugins incluidos: `acli`, `codegraph`, `engram`, `gh`, `npx-skills`, `tgrep`.

### Adoptar archivos propios

```bash
navx adopt .claude/agents/mia.md          # preview
navx adopt .claude/agents/mia.md --apply  # envuelve el archivo bajo gestión
```

### Backup y migraciones

```bash
navx backup list
navx backup restore <timestamp> --yes
navx migrations list
navx migrations restore <id> --yes
```

### Presets, workspaces y registro

```bash
navx preset init <id>       # preset local en .navori/presets/
navx workspace init <name>
navx workspace link         # registra el repo actual en un workspace
navx workspace add-repo     # agrega otro repo al workspace
navx ticket new             # crea un ticket del workspace
navx registry ls
navx scan                   # detecta workspaces de un monorepo
```

### Planificación, specs y entrega

```bash
navx plan classify
navx plan render
navx plan update
navx plan check
navx plan gate

navx spec classify
navx spec check

navx master init
navx master status
navx master accept

navx handoff check <feature>
navx gate fast
navx gate full
navx receipt sign
navx receipt check
```

### Conocimiento y herramientas

```bash
navx dominio list
navx dominio show <id>
navx dominio reindex
navx tools notice
navx codex trust             # solo si usás Codex
```

---

## 6. Fuentes externas: importar skills, agentes, comandos, hooks y MCP

`groups` registra un repositorio Git como fuente y materializa solo los assets que listes: skills,
agentes, comandos, hooks y MCP (estos dos con opt-in). La estructura que debe tener ese repositorio
está en [`source-repositories.md`](./source-repositories.md).

### Configuración

En `navori.config.json`:

```json
{
  "groups": {
    "backend": {
      "source": "github:acme/agent-skills",
      "ref": "v1.2.0",
      "skills": ["api-design", "postgres"],
      "agents": ["reviewer"],
      "commands": ["plan"],
      "hooks": ["guard"],
      "mcp": ["demo"],
      "targets": ["opencode", "grok"]
    }
  }
}
```

- `source` acepta `github:owner/repo`, `https://...`, `ssh://...`, `git@host:path` y `file://`.
- `ref` es opcional; si falta se usa `HEAD`. El comando guarda después el **SHA** resuelto.
- `targets` es opcional: roots de engine donde escribir. Sin `targets` las skills usan el root
  compartido `.agents/skills`.
- Al menos uno de `skills`, `agents`, `commands`, `hooks` o `mcp` debe estar presente.

Formatos donde busca cada skill:

```text
skills/<id>/SKILL.md
<id>/SKILL.md
skills/<id>.md
<id>.md
.claude/skills/<id>/SKILL.md
.agents/skills/<id>/SKILL.md
.opencode/skills/<id>/SKILL.md
.grok/skills/<id>/SKILL.md
.cursor/skills/<id>/SKILL.md
```

El layout neutral (`skills/`) tiene prioridad; después se prueban los roots de cada engine.

### Materializar

```bash
navx add group:backend
navx add group:backend --target opencode,grok
```

- Sin `--target` ni `targets` en el config: las skills escriben en `.agents/skills/<id>/`.
- Con `--target` (coma-separado) o `targets`: escribe en el root de cada engine:
  - `claude` → `.claude/skills/`, `.claude/agents/`, `.claude/commands/`
  - `opencode` → `.opencode/skills/`, `.opencode/agents/`, `.opencode/commands/`
  - `grok` → `.grok/skills/`, `.grok/agents/`
  - `cursor` → `.cursor/skills/`, `.cursor/agents/`
  - `antigravity`, `codex`, `pi` → `.agents/skills/` (agentes/comandos se omiten con aviso)

El comando:

1. clona el repo en un directorio temporal;
2. hace checkout de `ref` o `HEAD`;
3. copia solo los assets listados;
4. rechaza symlinks y rutas inseguras;
5. envuelve cada archivo en un bloque gestionado;
6. adapta el frontmatter de los agentes al engine destino;
7. persiste el SHA en `groups.backend.ref`.

### Explorar una fuente antes de importar

```bash
navx add source github:acme/mi-harness
```

El comando clona la fuente y muestra un catálogo:

```text
Catálogo: 4 skill(s), 2 agente(s), 3 comando(s), 1 hook(s), 1 MCP
```

- Muestra qué skills, agentes, comandos, hooks y MCP encontró.
- Si hay TTY, deja elegir **skills**, **agentes**, **comandos**, **hooks** y **MCP** con
  multiselect.
- Con `--yes` importa todo lo seleccionable (skills/agentes/comandos) y usa los engines del config
  como destino.
- `--hooks` y `--mcp` habilitan esos dos grupos; sin las banderas solo se listan.
- `--engine` o `--target` fuerzan los roots destino.
- Guarda el grupo en `groups` con el `ref` resuelto y materializa los assets.

Ejemplo:

```bash
navx add source github:acme/mi-harness --yes --target opencode,grok --hooks --mcp
```

Hooks y MCP:

- `--hooks` copia scripts del **mismo engine** a `.claude/hooks`, `.codex/hooks` o
  `.pi/navori/hooks`. **No los registra** en `settings.json`/config del host; revisalos y
  registralos vos.
- `--mcp` fusiona servidores en `.mcp.json` (Claude) o `.agents/mcp_config.json` (Antigravity).
  Codex, OpenCode y Pi se omiten con aviso.

### Qué **no** hace todavía

- No registra automáticamente los hooks copiados.
- No importa MCP a Codex/OpenCode/Pi.
- No convierte comandos a skills en engines sin commands (Grok/Antigravity); los omite con aviso.
- No resuelve dependencias entre assets.
- No actualiza automáticamente: volvé a ejecutar `navx add group:<id>` o `navx add source` cuando
  cambie el `ref`.

Para skills locales del proyecto, en cambio, usá `project.localSkills` y
`.claude/skills/<id>/SKILL.md` (o el root del engine).

---

## 7. Plugin `npx-skills`

`npx-skills` registra el uso de `npx` y sus instrucciones de instalación. No es un importador de
repos; para importar skills usá `groups`.

```bash
navx add npx-skills
navx doctor
```

---

## 8. Memoria gobernada

El journal vive en `.navori/state/memory/journal.md` (ignorado por git):

```markdown
## Título
- project: demo
- type: decision
- topic: adr-queue

Contenido que querés promover.
```

```bash
navx memory promote                 # dry run
navx memory promote --apply --yes   # escribe en Engram
```

Reglas:

- `--apply` exige `--yes`.
- Si `engram` falla, el journal queda intacto.
- Un hook no puede ejecutar `memory promote`: el comando se niega si detecta
  `NAVORI_HOOK_IMPL` o `NAVORI_HOOK_ENGINE`.

Matriz de permisos y límites: [memoria gobernada](./memory-governance.md).

---

## 9. Configuración de referencia

```json
{
  "name": "mi-repo",
  "engines": ["claude", "opencode"],
  "preset": "vite-react-ts",
  "language": "es",
  "branchBase": "main",
  "qualityGate": {
    "fast": "bun run check:fast",
    "full": "bun run check"
  },
  "plugins": {
    "tgrep": { "enabled": true },
    "engram": { "enabled": true }
  },
  "project": {
    "criticalPaths": ["src/core/"],
    "localSkills": ["mi-skill"]
  },
  "groups": {
    "backend": {
      "source": "github:acme/agent-skills",
      "ref": "v1.2.0",
      "skills": ["api-design"]
    }
  }
}
```

Campos frecuentes:

| Campo | Para qué |
|---|---|
| `engines` | Qué engines renderizar. |
| `preset` | Capa de stack; `custom` para ninguno. |
| `language` | Idioma de los assets gestionados (`es`/`en`). |
| `plugins` | Plugins habilitados/deshabilitados. |
| `groups` | Fuentes externas (skills, agentes, comandos, hooks, MCP). |
| `project.localSkills` | Skills locales del repo. |
| `project.criticalPaths` | Rutas que elevan el nivel de planificación. |
| `qualityGate` | Comandos `fast` y `full` del gate. |
| `harness` | Interruptores de doctrina (`planTiers`, `masterPlan`, etc.). |
| `blocks` | Bloques que querés excluir. |

---

## 10. Problemas comunes

| Síntoma | Qué revisar |
|---|---|
| `navx: command not found` | `npm i -g @navori-x/cli`; en Windows probá `npm.cmd`. |
| `no binary for this platform` | Normal en Windows: usa el TS congelado; `navx --version` debe funcionar igual. |
| `doctor` reporta drift | `navx render --apply` y releer el reporte. |
| Conflicto en un bloque gestionado | `navx sync` y aceptar/rechazar; no editar los markers a mano. |
| `bun install --frozen-lockfile` falla | El `bun.lock` no coincide con `package.json`; corré `bun install` y commiteá el lock. |
| `groups` no aparece | `navx add group:<id>` o `navx add source <link>`; revisá el `targets`. |
| `engram` falla al promover | Revisá el binario/CLI de Engram y el journal; el comando no lo borra si falla. |

---

## 11. Chuleta

```bash
# instalar
npm i -g @navori-x/cli

# empezar
navx init --recommended
navx configure engines
navx render --apply
navx doctor

# día a día
navx status
navx render
navx sync
navx update

# plugins y grupos
navx add tgrep
navx add group:backend --target opencode,grok
navx add npx-skills

# memoria
navx memory promote
navx memory promote --apply --yes

# planificación y entrega
navx plan classify
navx plan gate
navx gate full
navx receipt sign
```

→ Referencia completa de comandos: [`docs/commands.md`](./commands.md) y [`packages/cli/README.md`](../packages/cli/README.md).
