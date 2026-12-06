//! Grok Build engine plan (spec 0068 T3.2): the Terminal UI files under `.grok/`.
//!
//! Grok loads `AGENTS.md`/`.grok/rules/*.md` for rules, `.grok/skills/<id>/SKILL.md` for skills and
//! `.grok/agents/<id>.md` for subagents. This module plans one managed rules file, one skill file
//! per planned skill and one agent file per planned agent. The model field is omitted: navori's
//! `models.*` are Claude aliases, while Grok expects its own model ids or `inherit`.
//!
//! No writes happen here; the render command commits `pending` (T3.3/T3.4).

use std::collections::BTreeMap;
use std::path::Path;

use crate::STAMP_VERSION;
use crate::js_json::JsValue;
use crate::markers::CommentStyle;
use crate::render::collect::{
    Collected, PendingWrite, RepoView, SkippedFile, collect_managed, read_if_exists,
};
use crate::render::context::Lang;
use crate::render::frontmatter::{
    format_frontmatter_field, parse_frontmatter_fields, split_frontmatter, split_tool_list,
};
use crate::render::harness_files::asset_text;
use crate::render::harness_plan::{HarnessPlan, resolve_harness_plan};
use crate::render::managed_file::RenderManagedFileInput;
use crate::render::plan::CORE_SOURCE_ID;
use crate::render::presets::LoadedPreset;
use crate::render::prose::{GROK, ProseOptions, plan_prose_file};

/// The TS would throw, or a destination cannot be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GrokDelegate;

/// What the Grok plan would write, skip and adopt.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct GrokPlan {
    /// Files to write, in plan order: rules, agents, skills.
    pub pending: Vec<PendingWrite>,
    /// Files kept because the user edited them.
    pub skipped: Vec<SkippedFile>,
    /// `(relPath, overwrittenKeys)` of markerless destinations adopted by name.
    pub collisions: Vec<(String, Vec<String>)>,
    /// Warnings from the prose rule render.
    pub warnings: Vec<String>,
}

/// Inputs shared by the Grok adapter.
pub struct GrokEngineInput<'a> {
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
}

/// `.grok/agents/<id>.md`.
#[must_use]
pub fn grok_agent_dest(id: &str) -> String {
    format!(".grok/agents/{id}.md")
}

/// `.grok/skills/<id>/SKILL.md`.
#[must_use]
pub fn grok_skill_dest(id: &str) -> String {
    format!(".grok/skills/{id}/SKILL.md")
}

/// Grok agent frontmatter: `name`, `description`; Claude's tool/model keys are dropped.
fn grok_agent_asset(raw: &str, id: &str) -> String {
    let split = split_frontmatter(raw);
    let fields = parse_frontmatter_fields(split.frontmatter);
    let description = fields.get("description").unwrap_or(id);
    let mut frontmatter = vec![
        format_frontmatter_field("name", id),
        format_frontmatter_field("description", description),
    ];
    // Grok accepts `readonly` for subagents; map a role without write tools to it.
    let tools = split_tool_list(fields.get("tools").unwrap_or(""));
    if !tools.iter().any(|tool| tool == "Write" || tool == "Edit") {
        frontmatter.push(format_frontmatter_field("readonly", "true"));
    }
    format!(
        "---\n{}\n---\n\n{}",
        frontmatter.join("\n"),
        split.body.trim_start()
    )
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
        plan: &mut GrokPlan,
        dest: &str,
        asset: &str,
        managed_id: &str,
    ) -> Result<(), GrokDelegate> {
        let existing = read_if_exists(self.view, dest).map_err(|_| GrokDelegate)?;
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
            engine: Some("grok"),
            force_overwrite: false,
            ambient_floor: self.ambient_floor,
        };
        let Collected {
            write,
            skip,
            collision,
        } = collect_managed(self.view, dest, &input, false, self.lang).map_err(|_| GrokDelegate)?;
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

/// Plans the Grok Terminal UI adapter.
///
/// # Errors
/// [`GrokDelegate`] when an asset cannot be read or a managed render would throw.
pub fn plan_grok_engine(
    view: &dyn RepoView,
    input: &GrokEngineInput<'_>,
    lang: Lang,
) -> Result<GrokPlan, GrokDelegate> {
    let mut out = GrokPlan::default();
    let rules = plan_prose_file(
        view,
        input.config,
        input.repo_root,
        GROK,
        input.prose_options,
        None,
    )
    .map_err(|_| GrokDelegate)?;
    if let Some(write) = rules.write {
        out.pending.push(write);
    }
    out.skipped.extend(rules.skipped);
    out.warnings.extend(rules.warnings);

    let plan: HarnessPlan = resolve_harness_plan(input.config, input.preset, true, Some("grok"));
    let collector = Collector {
        view,
        config: input.config,
        ambient_floor: input.ambient_floor,
        lang,
    };
    for agent in &plan.agents {
        let raw = asset_text(&agent.asset).map_err(|_| GrokDelegate)?;
        let asset = grok_agent_asset(&raw, &agent.id);
        let dest = grok_agent_dest(&agent.id);
        let managed_id = format!("{}-grok-base", agent.id);
        collector.add(&mut out, &dest, &asset, &managed_id)?;
    }
    for skill in &plan.skills {
        let raw = asset_text(&skill.asset).map_err(|_| GrokDelegate)?;
        let dest = grok_skill_dest(&skill.id);
        collector.add(&mut out, &dest, &raw, &skill.managed_id)?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::{GrokPlan, grok_agent_dest, grok_skill_dest, plan_grok_engine};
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

    fn config(extra: &str) -> Result<JsValue, String> {
        let text = format!(
            r#"{{"name":"demo","preset":"custom","engines":["grok"],"language":"en"{extra}}}"#
        );
        let parsed = read(text.as_bytes()).map_err(|error| format!("{error:?}"))?;
        Ok(effective_config(&parsed.data))
    }

    fn plan(view: &MapView, config: &JsValue) -> Result<GrokPlan, String> {
        plan_grok_engine(
            view,
            &super::GrokEngineInput {
                repo_root: std::path::Path::new("."),
                config,
                preset: None,
                prose_options: ProseOptions::default(),
                ambient_floor: None,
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
    fn plans_rules_agents_and_skills_without_touching_disk() -> TestResult {
        let view = MapView::default();
        let plan = plan(&view, &config("")?)?;
        assert!(plan.skipped.is_empty());
        assert!(view.0.is_empty(), "the plan must not write to the view");
        find(&plan.pending, ".grok/rules/navori.md")?;
        let agent = find(&plan.pending, &grok_agent_dest("orchestrator"))?;
        assert!(agent.content.contains("name: orchestrator"));
        assert!(agent.content.contains("readonly: true"));
        find(&plan.pending, &grok_skill_dest("verify-before-done"))?;
        Ok(())
    }
}
