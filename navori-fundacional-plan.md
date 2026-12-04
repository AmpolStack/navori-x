# Plan Unificado: `navori-x` (`navx`)

## Fork extendido de Navori para harness multi-agente con memoria gobernada

---

## 1. Visión y posicionamiento

**`navori-x`** es un **fork quirúrgico de Navori** que extiende su harness multi-motor con lo que le falta para un equipo de 5–6 desarrolladores trabajando en microservicios: soporte para **OpenCode, Grok Build (ex-Cursor 3.0) y Antigravity**, integración de **`npx skills`** para resolver skills externas desde repositorios Git, **grupos de skills** para selección granular, y una **capa de memoria gobernada** basada en Engram que impide la podredumbre de contexto.

No es un wrapper ni un proyecto desde cero. Se apoya en la arquitectura de Navori —**adaptadores declarativos por motor, managed blocks versionados, sistema de plugins y configuración por capas**— y añade únicamente los módulos que faltan. El binario **`navx`** convive con `navori` sin colisión: los usuarios pueden seguir usando el oficial para el harness base y `navx` para las capacidades extendidas.

---

## 2. Stack tecnológico y dependencias

### 2.1. Requisitos base del entorno

| Componente | Requisito | ¿Por qué es necesario? |
| :--- | :--- | :--- |
| **Node.js** | **`>= 22.20`** | Es el mínimo que exige `npx skills` (Vercel Labs), superior al `>= 22.12` de Navori. Adoptar 22.20 como mínimo unificado evita que el plugin `npx-skills` falle en entornos que solo cumplen el mínimo de Navori. |
| **Git** | Repositorio inicializado | Navori asume Git para detección de ramas, hooks y flujos de trabajo. Además, Engram usa Git Sync para compartir memoria entre máquinas. |
| **CLI `navx`** | `npx @tu-scope/navori-x@latest` o instalación global | Navori **no requiere instalación global**; se puede usar con `npx navori@latest`. El fork sigue el mismo patrón: `npx` por defecto, instalación global opcional. |

**Sobre las "0 runtime deps" de Navori**: el paquete no impone un `node_modules` pesado al usuario. Internamente, los adaptadores y plugins pueden usar librerías empaquetadas (SDK de MCP, utilidades de parseo), pero el usuario final no necesita instalarlas por separado.

### 2.2. Dependencias por plugin (instalación bajo demanda)

Navori activa funcionalidades a través de plugins. Algunos son lógicos, otros dependen de binarios externos que el CLI **avisa** si faltan, pero no instala por ti.

| Plugin | Dependencia externa | Estado en `navx` |
| :--- | :--- | :--- |
| **`engram`** | **Engram** (binario o `@getengram/cli` vía npm/Homebrew) | Se inyecta por defecto en todos los motores, pero **sin escritura automática**. Ver §5.1 (write-gates). |
| **`gh`** | **GitHub CLI (`gh`)** autenticado | Se activa si el repo tiene remote de GitHub. Requerido para el micro-agente documental si usa GitHub Actions. |
| **`tgrep` / `acli` / `codegraph`** | Binarios propios de cada proveedor | Solo con `navx init --full`. El CLI avisa si faltan, no los instala. |
| **`npx-skills`** (NUEVO) | **`npx skills`** (Vercel Labs) | Requiere Node `>= 22.20`. Se invoca como `npx skills add <owner/repo>`; no necesita instalación global. |

### 2.3. Lo que `navori-x` añade (perfil de dependencias)

| Componente nuevo | Dependencia adicional | Nota |
| :--- | :--- | :--- |
| **Plugin `npx-skills`** | Node `>= 22.20` (ya cubierto por el mínimo unificado) | Invoca `npx skills`; integra las skills descargadas en `.agents/skills/` para que entren en managed blocks. |
| **Adaptador de OpenCode** | Ninguna adicional | Genera `.opencode/skills/<name>/SKILL.md`, `.opencode/agents/<name>.md`, `.opencode/commands/<name>.md`. |
| **Adaptador de Grok Build** | Ninguna adicional | Reemplaza al adaptador de Cursor; hereda su harness y se adapta a la CLI `grok`. |
| **Adaptador de Antigravity** | Ninguna adicional | Genera `.agents/rules/*.md`, `.agents/skills/<name>/SKILL.md`, `.agents/mcp_config.json`. |

### 2.4. Stack del ecosistema completo

| Capa | Tecnología | Rol en `navori-x` |
| :--- | :--- | :--- |
| **Runtime del CLI** | Node.js `>= 22.20` | Ejecuta el fork de Navori. |
| **Lenguaje del CLI** | TypeScript estricto | Adaptadores, plugins y lógica de render. |
| **Base del harness** | Navori `0.12.x` | Pipeline de render, managed blocks, plugins, presets. |
| **Memoria** | Engram (Go + SQLite + FTS5) | Memoria persistente vía MCP; sin Node, Python ni Docker. |
| **Sincronización de memoria** | Git Sync de Engram | Exporta `.engram/` para compartir entre máquinas; Engram Cloud es opcional. |
| **Contrato de herramientas** | MCP (Model Context Protocol) | Engram, gobernanza y herramientas expuestas a todos los agentes. |
| **Skills externas** | `npx skills` (Vercel Labs) | Instala skills desde `owner/repo` o URLs de GitHub. |
| **Motores** | Claude Code · OpenCode · Grok Build · Antigravity | Claude ya soportado; los otros tres requieren adaptador nuevo. |
| **Documentación** | Astro Starlight | Destino del micro-agente documental. |
| **CI/CD** | GitHub Actions | Disparador del micro-agente y de la sincronización de memoria. |

---

## 3. Arquitectura del fork

### 3.1. Principio rector: delta quirúrgico

El fork **no toca el núcleo de managed blocks ni el orquestador de render**. Todo el código nuevo vive en módulos aislados:

- `packages/core/adapters/opencode.ts`
- `packages/core/adapters/grok.ts`
- `packages/core/adapters/antigravity.ts`
- `packages/plugins/npx-skills/`

Navori documenta que su pipeline es **una sola config que se materializa en el formato nativo de cada motor**; los adaptadores nuevos se registran sin alterar la lógica de los existentes. Este aislamiento es lo que hace baratos los rebases futuros sobre `upstream/main`.

### 3.2. Estructura de directorios del fork

```text
navori-harness/                     # fork del repo original
├── packages/
│   ├── core/
│   │   ├── adapters/
│   │   │   ├── opencode.ts         # NUEVO
│   │   │   ├── grok.ts             # NUEVO
│   │   │   └── antigravity.ts      # NUEVO
│   │   └── ...                     # sin cambios en el core
│   ├── plugins/
│   │   └── npx-skills/             # NUEVO
│   └── cli/
│       └── bin.ts                  # binario "navx"
├── navori.config.json              # schema extendido (skillGroups)
├── navori.manifest.yaml            # opcional: grupos y fuentes Git
└── FORK.md                         # base de Navori y delta de cada release
```

### 3.3. Correspondencia de formatos por motor

| Artefacto | **OpenCode** | **Antigravity** | **Grok Build** |
| :--- | :--- | :--- | :--- |
| **Instrucciones** | `AGENTS.md` (raíz) | `.agents/rules/*.md` | Hereda el formato de Cursor (AGENTS.md + `.cursor/rules/`) |
| **Skills** | `.opencode/skills/<name>/SKILL.md` | `.agents/skills/<name>/SKILL.md` | Formato de Cursor/Grok Build (definido en el adaptador) |
| **Agentes / Subagentes** | `.opencode/agents/<name>.md` | Definiciones nativas | Formato de Cursor/Grok Build |
| **Comandos** | `.opencode/commands/<name>.md` | — | Formato de Cursor/Grok Build |
| **MCP** | Configuración MCP de OpenCode | `.agents/mcp_config.json` | Configuración MCP de Grok Build |

---

## 4. Plan de implementación por fases

### Fase 1 — Cimientos y adaptador de OpenCode (semanas 1–2)

**Objetivo:** fork funcional con `navx` como binario y soporte de OpenCode.

1. **Fork y sincronización:** fork de `UlisesCm/navori-harness`; `upstream` configurado; rama `feat/opencode`.
2. **Renombrar el binario:** `package.json` → `bin: { "navx": "./dist/cli.js" }`.
3. **Subir el mínimo de Node a `>= 22.20`** en `engines` y en el README, para cubrir `npx skills`.
4. **Implementar `opencode.ts`:**
   - Emite `.opencode/skills/<name>/SKILL.md`, `.opencode/agents/<name>.md`, `.opencode/commands/<name>.md`.
   - Respeta los **managed blocks** (hash, versión, fuente) para que `navx doctor` detecte drift.
5. **Registrar el motor** en el pipeline de render.

### Fase 2 — `npx skills` y grupos de skills (semanas 3–4)


**Objetivo:** skills externas selectivas y versionadas.

1. **Plugin `npx-skills`:** durante `navx add` o `navx sync`, invoca `npx skills add <owner/repo>`, integra las skills descargadas en `.agents/skills/` y las somete al ciclo de managed blocks. Verifica la versión de Node antes de invocar.
2. **Extender el schema** de `navori.config.json` con `skillGroups`:

```json
"skillGroups": {
  "backend": {
    "source": "github:mi-org/skills-backend",
    "skills": ["api-design", "db-migrations", "auth"]
  },
  "frontend": {
    "source": "github:mi-org/skills-frontend",
    "skills": ["react-patterns", "css-architecture"]
  }
}
```

3. **Comando `navx add group:backend --engine opencode`** para materializar solo ese grupo en el motor indicado.

### Fase 3 — Grok Build y Antigravity (semanas 5–6)

1. **Adaptador `grok.ts`:** basado en el adaptador legacy de Cursor, adaptado a la CLI `grok` y al harness de Grok Build. `cursor.ts` queda como `legacy` (solo activo con `--legacy cursor`).
2. **Adaptador `antigravity.ts`:** genera `.agents/rules/*.md`, `.agents/skills/<name>/SKILL.md` y `.agents/mcp_config.json`.
3. **Verificación cruzada:** `navx render --engine antigravity` produce archivos parseables por Antigravity; `navx doctor` no reporta drift.

### Fase 4 — Memoria gobernada, SDD y micro-agente documental (semanas 7–8)

1. **Engram por defecto, sin escritura automática:** el plugin `engram` se inyecta en todos los motores, pero `navx` **no promueve nada a memoria de largo plazo** salvo `navx memory promote` o el micro-agente de CI tras validación.
2. **Skills de SDD:** grupo `sdd-core` (ADR, TOGAF, OWASP) inyectado por defecto.
3. **Micro-agente documental:** workflow de GitHub Actions en `merge` a `main`; consulta Engram vía MCP, genera/actualiza Markdown/MDX, abre PR y, tras aprobación, despliega a Astro Starlight.

---

## 5. Gobernanza, calidad y distribución

### 5.1. Gobernanza de la memoria (condición no negociable)

Engram usa SQLite + FTS5 y Git Sync. Sin reglas de escritura, se convierte en un vertedero de contexto. Las **write-gates** de `navx` son:

- **Solo se promueve** lo que tiene confianza suficiente: decisiones con rationale, causas raíz no obvias, convenciones nuevas.
- **Las notas de sesión** se quedan en un `journal.md` efímero y se descartan si no se consolidan.
- **El micro-agente documental** es el único actor que puede promover automáticamente, y solo tras validación en CI.

### 5.2. Versionado del fork

- `main` del fork = espejo de `upstream/main`.
- El delta vive en ramas `feat/*`.
- Sincronización mensual (o por release relevante de Navori) con `git rebase upstream/main`.
- El paquete `@tu-scope/navori-x` tiene su propia línea semver; `FORK.md` documenta la base de Navori de cada release.

### 5.3. Distribución gratuita

| Canal | Comando | Coste |
| :--- | :--- | :--- |
| **npm público** | `npm publish --access public` | $0 |
| **npx** | `npx @tu-scope/navori-x init` | $0 |
| **curl** | `curl -fsSL <url-install-script> \| bash` (binario desde GitHub Releases) | $0 |

### 5.4. Uso típico

```bash
navx init --engines claude,opencode,grok,antigravity
navx add group:backend --engine opencode
navx add skill:stripe@1.2.0
navx sync
navx doctor
navx memory promote   # explícito, con write-gate
```

### 5.5. Checklist de instalación para el usuario

1. **Node.js `>= 22.20`** (cubre Navori y `npx skills`).
2. **Git** (repositorio inicializado).
3. **`navx`** vía `npx @tu-scope/navori-x` o instalación global del fork.
4. **Opcional según plugins**:
   - **Engram** (binario o `@getengram/cli`) para memoria persistente.
   - **`gh`** (GitHub CLI autenticado) para el plugin de GitHub.
   - Binarios de `tgrep`, `acli`, `codegraph` solo si se usa `navx init --full`.

---

## 6. Instrucciones para desarrollo con IA (prompt de sistema)

```markdown
# Contexto del Proyecto
Estás trabajando en `navori-x`, un fork extendido de Navori (Node.js, TypeScript,
arquitectura de adaptadores + plugins). El CLI se llama `navx` y extiende Navori con
soporte para OpenCode, Grok Build (ex-Cursor) y Antigravity, e integra `npx skills`
para grupos de skills externas.

# Reglas de Arquitectura
1. No modifiques el core de managed blocks ni el orquestador de render de Navori.
   Añade tu lógica en módulos nuevos dentro de `packages/core/adapters/` o
   `packages/plugins/`.
2. Sigue el patrón de adaptadores existente: cada motor es un módulo que exporta una
   función de render que recibe el harness canónico y devuelve los archivos nativos.
3. Usa TypeScript estricto: mantén los tipos existentes y añade interfaces para los
   nuevos motores.
4. Idempotencia: `render` y `sync` deben poder ejecutarse múltiples veces sin efectos
   secundarios.
5. El binario se llama `navx`, no `navori`. No colisiones con la instalación oficial.
6. Node mínimo: `>= 22.20` (cubre `npx skills`).
7. La memoria (Engram) nunca se escribe automáticamente desde el CLI. Solo
   `navx memory promote` o el micro-agente de CI promueven entradas.

# Tarea Actual
[Describir la tarea específica de la fase.]

# Criterios de Aceptación
- [ ] El adaptador se registra en el pipeline de render.
- [ ] `navx render --engine <nuevo-motor>` genera los archivos esperados.
- [ ] `navx doctor` no reporta drift en los archivos generados.
- [ ] Los tests unitarios del adaptador pasan.
- [ ] No se ha modificado el core de managed blocks.
```

---

## 7. Veredicto

**Sí es viable y está alineado con el ecosistema.** La arquitectura de Navori está diseñada para extenderse con adaptadores declarativos, Engram ya es compatible con todos los motores objetivo vía MCP, y `npx skills` resuelve la instalación de skills externas de forma estándar. El éxito depende de tres disciplinas: **mantener el delta quirúrgico** para que los rebases sean baratos, **no escribir en Engram automáticamente** para evitar la podredumbre de contexto, y **documentar la base de Navori** en cada release del fork. Con `navx` como binario y `@tu-scope/navori-x` como paquete, tienes un CLI con identidad propia que respeta el trabajo original y cubre exactamente las carencias identificadas.
