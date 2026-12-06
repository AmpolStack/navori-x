//! Google Antigravity engine plan (spec 0068 T3.3): the workspace files under `.agents/`.
//!
//! Antigravity reads project rules from `.agents/rules/*.md` (frontmatter with a `trigger`),
//! skills from `.agents/skills/<id>/SKILL.md` and MCP servers from `.agents/mcp_config.json`.
//! This module plans one managed rules file, one skill file per planned skill (unless Codex or Pi
//! already own the shared skill root) and the MCP registry.
//!
//! No writes happen here; the render command commits `pending`.

use std::collections::BTreeMap;
use std::path::Path;

use crate::STAMP_VERSION;
use crate::js_json::{JsObject, JsValue};
use crate::markers::CommentStyle;
use crate::render::collect::{
    Collected, PendingWrite, RepoView, SkippedFile, collect_managed, read_if_exists,
};
use crate::render::context::Lang;
use crate::render::harness_files::asset_text;
use crate::render::harness_plan::{HarnessPlan, resolve_harness_plan};
use crate::render::managed_file::RenderManagedFileInput;
use crate::render::mcp_file::{mcp_server, plan_mcp_file};
use crate::render::plan::CORE_SOURCE_ID;
use crate::render::plugins::{LoadedPlugin, load_disabled_plugins, load_enabled_plugins};
use crate::render::presets::LoadedPreset;
use crate::render::prose::{ANTIGRAVITY, ProseOptions, plan_prose_file};
use crate::render::settings_file::SettingsPlan;

/// The MCP registry Antigravity reads from the workspace.
pub const ANTIGRAVITY_MCP_PATH: &str = ".agents/mcp_config.json";

/// The entry keys navori writes under `mcpServers`.
const ANTIGRAVITY_MCP_ENTRY_KEYS: [&str; 4] = ["command", "args", "env", "eager"];

/// The TS would throw, or a destination cannot be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AntigravityDelegate;

/// What the Antigravity plan would write, skip and adopt.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct AntigravityPlan {
    /// Files to write, in plan order: rules, skills, MCP.
    pub pending: Vec<PendingWrite>,
    /// Files kept because the user edited them.
    pub skipped: Vec<SkippedFile>,
    /// `(relPath, overwrittenKeys)` of markerless destinations adopted by name.
    pub collisions: Vec<(String, Vec<String>)>,
    /// Warnings from the prose rule render.
    pub warnings: Vec<String>,
}

/// Inputs shared by the Antigravity adapter.
pub struct AntigravityEngineInput<'a> {
    /// Repository root.
    pub repo_root: &'a Path,
    /// Effective config.
    pub config: &'a JsValue,
    /// Loaded preset, when the config names one.
    pub preset: Option<&'a LoadedPreset>,
    /// Prose options for the rules file.
    pub prose_options: ProseOptions<'a>,
    /// Anti-rollback floor.
    pub ambient_floor: Option<&'a str>,
    /// `--force`.
    pub force: bool,
}

/// `.agents/skills/<id>/SKILL.md`.
#[must_use]
pub fn antigravity_skill_dest(id: &str) -> String {
    format!(".agents/skills/{id}/SKILL.md")
}

fn get<'a>(value: &'a JsValue, key: &str) -> Option<&'a JsValue> {
    match value {
        JsValue::Object(object) => object.get(key),
        _ => None,
    }
}

/// `config.engines` contains `id`.
fn has_engine(config: &JsValue, id: &str) -> bool {
    match get(config, "engines") {
        Some(JsValue::Array(items)) => items
            .iter()
            .any(|item| matches!(item, JsValue::String(text) if text.is(id))),
        _ => false,
    }
}

/// `buildDesiredAntigravityServers(enabled)`: the `mcpServers` entries, `alwaysLoad` mapped to
/// Antigravity's `eager` (its own lazy-loading switch).
fn desired_servers(enabled: &[LoadedPlugin]) -> Vec<(String, JsValue)> {
    let mut desired: Vec<(String, JsValue)> = Vec::new();
    for plugin in enabled {
        let Some(server) = mcp_server(plugin) else {
            continue;
        };
        let mut entry = JsObject::new();
        entry.insert(
            "command",
            server.get("command").cloned().unwrap_or(JsValue::Undefined),
        );
        entry.insert(
            "args",
            server.get("args").cloned().unwrap_or(JsValue::Undefined),
        );
        if let Some(JsValue::Object(env)) = server.get("env")
            && !env.is_empty()
        {
            entry.insert("env", JsValue::Object(env.clone()));
        }
        if server.get("alwaysLoad") == Some(&JsValue::Bool(true)) {
            entry.insert("eager", JsValue::Bool(true));
        }
        let id = plugin.manifest_id();
        match desired.iter_mut().find(|(existing, _)| *existing == id) {
            Some(slot) => slot.1 = JsValue::Object(entry),
            None => desired.push((id, JsValue::Object(entry))),
        }
    }
    desired
}

struct Collector<'a> {
    view: &'a dyn RepoView,
    config: &'a JsValue,
    ambient_floor: Option<&'a str>,
    lang: Lang,
}

impl Collector<'_> {
    fn add(
        &self,
        plan: &mut AntigravityPlan,
        dest: &str,
        asset: &str,
        managed_id: &str,
    ) -> Result<(), AntigravityDelegate> {
        let existing = read_if_exists(self.view, dest).map_err(|_| AntigravityDelegate)?;
        let input = RenderManagedFileInput {
            asset,
            style: CommentStyle::Html,
            existing: existing.as_deref(),
            managed_id,
            source: CORE_SOURCE_ID,
            version: STAMP_VERSION,
            config: self.config,
            extra_vars: BTreeMap::new(),
            transform: None,
            engine: Some("antigravity"),
            force_overwrite: false,
            ambient_floor: self.ambient_floor,
        };
        let Collected {
            write,
            skip,
            collision,
        } = collect_managed(self.view, dest, &input, false, self.lang)
            .map_err(|_| AntigravityDelegate)?;
        if let Some(write) = write {
            plan.pending.push(write);
        }
        if let Some(skip) = skip {
            plan.skipped.push(skip);
        }
        if let Some(keys) = collision {
            plan.collisions.push((dest.to_owned(), keys));
        }
        Ok(())
    }
}

/// Plans the Antigravity adapter.
///
/// # Errors
/// [`AntigravityDelegate`] when an asset cannot be read, a plugin cannot be loaded or a managed
/// render would throw.
pub fn plan_antigravity_engine(
    view: &dyn RepoView,
    input: &AntigravityEngineInput<'_>,
    lang: Lang,
) -> Result<AntigravityPlan, AntigravityDelegate> {
    let mut out = AntigravityPlan::default();
    let rules = plan_prose_file(
        view,
        input.config,
        input.repo_root,
        ANTIGRAVITY,
        input.prose_options,
        None,
    )
    .map_err(|_| AntigravityDelegate)?;
    if let Some(write) = rules.write {
        out.pending.push(write);
    }
    out.skipped.extend(rules.skipped);
    out.warnings.extend(rules.warnings);

    let plan: HarnessPlan =
        resolve_harness_plan(input.config, input.preset, true, Some("antigravity"));
    let collector = Collector {
        view,
        config: input.config,
        ambient_floor: input.ambient_floor,
        lang,
    };
    // Codex and Pi own the shared `.agents/skills` root; never fight them for the same file.
    let shared_skills_owned = has_engine(input.config, "codex") || has_engine(input.config, "pi");
    if !shared_skills_owned {
        for skill in &plan.skills {
            let raw = asset_text(&skill.asset).map_err(|_| AntigravityDelegate)?;
            let dest = antigravity_skill_dest(&skill.id);
            collector.add(&mut out, &dest, &raw, &skill.managed_id)?;
        }
    }

    let plugins = get(input.config, "plugins");
    let enabled = load_enabled_plugins(plugins).map_err(|_| AntigravityDelegate)?;
    let disabled = load_disabled_plugins(plugins).map_err(|_| AntigravityDelegate)?;
    let desired = desired_servers(&enabled.loaded);
    let disabled_ids: Vec<String> = disabled
        .loaded
        .iter()
        .filter(|plugin| mcp_server(plugin).is_some())
        .map(LoadedPlugin::manifest_id)
        .collect();
    match plan_mcp_file(
        view,
        ANTIGRAVITY_MCP_PATH,
        &desired,
        &disabled_ids,
        &ANTIGRAVITY_MCP_ENTRY_KEYS,
        input.ambient_floor,
        input.force,
        lang,
    )
    .map_err(|_| AntigravityDelegate)?
    {
        SettingsPlan::Noop => {}
        SettingsPlan::Skip { reason, status } => out.skipped.push(SkippedFile {
            rel_path: ANTIGRAVITY_MCP_PATH.to_owned(),
            reason,
            status,
            resolution: None,
            markerless_resolution: None,
            chmod_exec: false,
        }),
        SettingsPlan::Write { content, status } => out.pending.push(PendingWrite {
            rel_path: ANTIGRAVITY_MCP_PATH.to_owned(),
            content,
            status,
            chmod_exec: false,
        }),
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::{AntigravityPlan, antigravity_skill_dest, plan_antigravity_engine};
    use crate::config::{effective_config, read};
    use crate::js_json::JsValue;
    use crate::render::collect::{PendingWrite, RepoView};
    use crate::render::context::Lang;
    use crate::render::prose::ProseOptions;

    type TestResult = Result<(), String>;

    #[derive(Default)]
    struct MapView(BTreeMap<String, String>);

    impl RepoView for MapView {
        fn read(&self, rel: &str) -> Option<String> {
            self.0.get(rel).cloned()
        }

        fn read_regular(&self, rel: &str) -> Option<String> {
            self.0.get(rel).cloned()
        }

        fn exists(&self, rel: &str) -> bool {
            self.0.contains_key(rel)
        }

        fn lexists(&self, rel: &str) -> bool {
            self.0.contains_key(rel)
        }

        fn list_dir(&self, _rel: &str) -> Option<Vec<String>> {
            None
        }

        fn symlink(&self, _rel: &str) -> Option<bool> {
            Some(false)
        }
    }

    fn config(engines: &str, extra: &str) -> Result<JsValue, String> {
        let text = format!(
            r#"{{"name":"demo","preset":"custom","engines":{engines},"language":"en"{extra}}}"#
        );
        let parsed = read(text.as_bytes()).map_err(|error| format!("{error:?}"))?;
        Ok(effective_config(&parsed.data))
    }

    fn plan(view: &MapView, config: &JsValue) -> Result<AntigravityPlan, String> {
        plan_antigravity_engine(
            view,
            &super::AntigravityEngineInput {
                repo_root: std::path::Path::new("."),
                config,
                preset: None,
                prose_options: ProseOptions::default(),
                ambient_floor: None,
                force: false,
            },
            Lang::En,
        )
        .map_err(|error| format!("{error:?}"))
    }

    fn find<'a>(pending: &'a [PendingWrite], rel: &str) -> Result<&'a PendingWrite, String> {
        pending
            .iter()
            .find(|write| write.rel_path == rel)
            .ok_or_else(|| format!("missing {rel}"))
    }

    #[test]
    fn plans_rules_skills_and_mcp_without_touching_disk() -> TestResult {
        let view = MapView::default();
        let plan = plan(
            &view,
            &config(
                r#"["antigravity"]"#,
                r#","plugins":{"engram":{"enabled":true}}"#,
            )?,
        )?;
        assert!(plan.skipped.is_empty());
        assert!(view.0.is_empty(), "the plan must not write to the view");

        let rules = find(&plan.pending, ".agents/rules/navori.md")?;
        assert!(rules.content.starts_with("---\ntrigger: model_decision\n"));
        find(&plan.pending, &antigravity_skill_dest("verify-before-done"))?;
        let mcp = find(&plan.pending, super::ANTIGRAVITY_MCP_PATH)?;
        assert!(mcp.content.contains("\"mcpServers\""));
        assert!(mcp.content.contains("engram"));
        Ok(())
    }

    #[test]
    fn codex_keeps_ownership_of_the_shared_skill_root() -> TestResult {
        let view = MapView::default();
        let plan = plan(
            &view,
            &config(
                r#"["antigravity","codex"]"#,
                r#","plugins":{"engram":{"enabled":true}}"#,
            )?,
        )?;
        assert!(
            plan.pending
                .iter()
                .all(|write| !write.rel_path.starts_with(".agents/skills/"))
        );
        find(&plan.pending, ".agents/rules/navori.md")?;
        Ok(())
    }
}
