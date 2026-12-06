# Memoria gobernada (Engram)

Esta página describe la write-gate de Engram tal como la implementa hoy el harness. La matriz
rol→herramienta se deriva de los assets, no se escribe a mano: si cambia un `tools:` o un
`skills[].mcpTools`, la tabla de abajo queda obsoleta y hay que regenerarla.

## Fuentes de verdad

| Pieza | Ruta | Qué decide |
| --- | --- | --- |
| Concesiones por rol | `packages/cli/src/engines/shared/engram-grant-policy.ts` | Qué herramientas de Engram recibe cada rol y el fallback de subagentes desconocidos. |
| Hook de bloqueo | `packages/core/core-assets/hooks/engram-write-guard.sh` | Bloquea en Codex una llamada a Engram que el rol no tiene concedida. |
| Allowlist de Claude | `tools:` del agente + `injectInto` del plugin | Claude no necesita hook: el host solo expone al rol las herramientas de su frontmatter. |
| Plugin | `packages/plugins/engram/plugin.json` | Servidor MCP y `skills[].mcpTools` que alimentan ambas rutas. |

`engramGrantsByRole()` une dos fuentes: las entradas `mcp__engram__*` del `tools:` del agente core
y las `mcpTools` de la skill del plugin cuyo `injectInto` apunta a ese agente. El hook de Codex
interpola exactamente ese resultado (`{{engramPolicy}}`), así que Claude y Codex leen una sola
definición de la concesión.

## Matriz rol → herramienta

Generada con `engramGrantsByRole()` (2026-12-06). `—` significa que el rol no recibe ninguna
herramienta de Engram.

| Rol | Herramientas de Engram |
| --- | --- |
| `orchestrator` | `mem_context`, `mem_get_observation`, `mem_save`, `mem_search`, `mem_session_summary`, `mem_update` |
| `implementer` | `mem_get_observation`, `mem_search` |
| `reviewer` | `mem_get_observation`, `mem_search` |
| `scout` | `mem_get_observation`, `mem_search` |
| `auditor` | `mem_get_observation`, `mem_save`, `mem_search` |
| `publisher` | — |
| `scribe` | — |
| `architect` | — |
| `default` / rol desconocido | `mem_get_observation`, `mem_search` |

El fallback es la **intersección** de las concesiones de todos los subagentes con acceso, no la
unión: un subagente desconocido solo puede leer. Es un endurecimiento deliberado frente a
`general-purpose` de Claude, que hereda todo.

## Cómo se aplica

1. **Claude Code**: el render escribe el `tools:` del agente con las concesiones de la matriz. Una
   herramienta que no está en esa lista no existe para el rol; no hay hook que bloquear.
2. **Codex**: el agente no tiene `tools:`, así que `engram-write-guard.sh` intercepta
   `PreToolUse(mcp__engram__*)`. Compara el sufijo desnudo del tool (`${tool##*__}`) con la
   allowlist del `agent_type`. Sin `agent_type` (hilo principal) deja pasar; con un tool no
   concedido responde **exit 2** con la ruta de salida.
3. **Pi y los engines prose**: Pi recibe sus propias herramientas `navori_*`; no renderiza este
   hook. Los engines prose no exponen herramientas MCP.

El hook es fail-open sin `jq` ni `node`: el fallback de `sed` no distingue un `agent_type` de nivel
superior de uno anidado y deja pasar la llamada. Es el mismo compromiso aceptado que `role-guard`;
la alternativa habría sido romper sesiones sin esas dependencias.

## Regla de escritura

- **Los hooks nunca escriben en Engram.** El guard solo permite o deniega una llamada que el
  agente ya decidió hacer.
- Una denegación es **política fija del harness**, no un error transitorio: no se reintenta ni se
  busca otra herramienta de memoria. El rol reporta el hallazgo en su salida normal y el hilo
  principal decide si se guarda.

## Journal y `navx memory promote`

El journal vive en `.navori/state/memory/journal.md`; `.navori/state/` ya está en
`EPHEMERAL_HARNESS_PATHS`, así que git lo ignora sin una regla nueva. Un candidato es un bloque:

```markdown
## Título corto
- project: demo        # opcional; por defecto, el `name` de navori.config.json
- type: decision       # opcional; por defecto, `note`
- topic: adr-queue     # opcional; por defecto, un slug del título

Cuerpo que se enviará a Engram.
```

`navx memory promote` **solo lee**: lista los candidatos y no invoca nada. Para escribir:

```bash
navx memory promote                      # dry run
navx memory promote --apply --yes        # promueve cada candidato con `engram save`
```

- `--apply` sin `--yes` es un error (exit 2): la confirmación es explícita, nunca implícita.
- Si `engram` falta o falla, el journal queda intacto y el comando sale 1; no hay escritura
  parcial silenciosa.
- Tras una promoción completa el journal se vacía (solo conserva la cabecera).
- Con `NAVORI_HOOK_IMPL` o `NAVORI_HOOK_ENGINE` en el entorno el comando se niega: un hook nunca
  promueve memoria.
- `render`, `sync` y los hooks no tienen ninguna ruta a `engram save`; el test
  `render_sync_and_hooks_never_write_to_engram` lo verifica con un `engram` falso en `PATH`.

## Límites conocidos

- La matriz cubre los ocho roles del roster; un agente de preset con `tools:` propio no aparece
  aquí y conserva lo que declare su asset.
- El hook solo se renderiza para Codex (`HOOK_ENGINES`); no es una sandbox de sistema operativo.
- `engram-write-guard.test.ts` y la corpus de veredictos fijan el comportamiento del hook; un
  cambio en la matriz debe actualizar ambos.
