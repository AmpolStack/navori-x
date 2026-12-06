//! OpenCode engine plan (spec 0068 T1.2): the files the engine materializes under `.opencode/`
//! from the harness plan, computed without writing to disk.
//!
//! OpenCode reads agents from `.opencode/agents/<id>.md`, skills from
//! `.opencode/skills/<id>/SKILL.md` and commands from `.opencode/commands/<id>.md`. The plan reuses
//! [`resolve_harness_plan`] to decide *what* to render and [`render_managed_file`] to decide the
//! bytes, so the ownership markers, frontmatter merge and interpolation stay in one place.
//!
//! Two adaptations are OpenCode-specific and live here:
//! - The agent frontmatter is rewritten to the fields OpenCode reads (`description`, `mode`,
//!   `steps`, `permissions`) instead of Claude's (`tools`, `model`, `effort`, ...). The model is
//!   omitted on purpose: `config.models.*` holds Claude aliases, while OpenCode needs
//!   `provider/model#variant`.
//! - Every workflow skill also gets a `/skill-id` command that loads it, so a user can invoke the
//!   workflow explicitly instead of waiting for skill discovery.
//!
//! Removals, backups and `--apply` belong to the engine commit (T1.3/T1.5); this module only plans.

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
use crate::render::harness_plan::{HarnessPlan, WORKFLOW_SKILLS, resolve_harness_plan};
use crate::render::managed_file::RenderManagedFileInput;
use crate::render::plan::CORE_SOURCE_ID;
use crate::render::presets::LoadedPreset;

/// The TS would throw, or a destination cannot be read.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OpenCodeDelegate;

/// What the OpenCode plan would write, skip and adopt.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct OpenCodePlan {
    /// Files to write, in plan order: agents, skills, commands.
    pub pending: Vec<PendingWrite>,
    /// Files kept because the user edited them.
    pub skipped: Vec<SkippedFile>,
    /// `(relPath, overwrittenKeys)` of markerless destinations adopted by name.
    pub collisions: Vec<(String, Vec<String>)>,
    /// Warnings shown in the render report (collision notes after a commit, T1.5).
    pub warnings: Vec<String>,
}

/// `.opencode/agents/<id>.md`.
#[must_use]
pub fn opencode_agent_dest(id: &str) -> String {
    format!(".opencode/agents/{id}.md")
}

/// `.opencode/skills/<id>/SKILL.md`.
#[must_use]
pub fn opencode_skill_dest(id: &str) -> String {
    format!(".opencode/skills/{id}/SKILL.md")
}

/// `.opencode/commands/<id>.md`.
#[must_use]
pub fn opencode_command_dest(id: &str) -> String {
    format!(".opencode/commands/{id}.md")
}

/// The OpenCode frontmatter of one agent, plus its original body.
///
/// The asset's `description` is kept; `mode` makes the orchestrator a primary agent and every
/// other role a subagent; `steps` carries Claude's `maxTurns` when present. The remaining keys
/// (`name`, `model`, `effort`, `maxWords`) are Claude-specific and dropped.
fn opencode_agent_asset(raw: &str, id: &str) -> String {
    let split = split_frontmatter(raw);
    let fields = parse_frontmatter_fields(split.frontmatter);
    let description = fields.get("description").unwrap_or(id);
    let mode = if id == "orchestrator" {
        "primary"
    } else {
        "subagent"
    };
    let mut frontmatter = vec![
        format_frontmatter_field("description", description),
        format_frontmatter_field("mode", mode),
    ];
    if let Some(steps) = fields.get("maxTurns") {
        frontmatter.push(format_frontmatter_field("steps", steps));
    }
    let permissions = permission_rules(fields.get("tools").unwrap_or(""));
    if !permissions.is_empty() {
        frontmatter.push(format_frontmatter_field(
            "permissions",
            &format!("\n{permissions}"),
        ));
    }
    format!(
        "---\n{}\n---\n\n{}",
        frontmatter.join("\n"),
        split.body.trim_start()
    )
}

/// `permissions` of an OpenCode agent, derived from Claude's `tools:` list.
///
/// Only the actions whose default differs from navori's intent are denied; OpenCode's defaults
/// allow local discovery, editing and shell, so a role without `Write`/`Edit` or `Bash` gets an
/// explicit deny. MCP and path-scoped rules are deliberately left to the engine commit.
fn permission_rules(tools: &str) -> String {
    let tools = split_tool_list(tools);
    let has = |tool: &str| tools.iter().any(|entry| entry == tool);
    let deny =
        |action: &str| format!("  - action: {action}\n    resource: \"*\"\n    effect: deny");
    let mut rules = Vec::new();
    if !has("Write") && !has("Edit") {
        rules.push(deny("edit"));
    }
    if !has("Bash") {
        rules.push(deny("shell"));
    }
    if !has("Agent") {
        rules.push(deny("subagent"));
    }
    if !has("WebFetch") {
        rules.push(deny("webfetch"));
    }
    if !has("WebSearch") {
        rules.push(deny("websearch"));
    }
    rules.join("\n")
}

/// The minimal command asset: OpenCode takes its body as the prompt template.
fn opencode_command_asset(description: &str, id: &str) -> String {
    format!(
        "---\n{}\n---\n\nUse the `{id}` skill and follow its instructions.\n\n$ARGUMENTS\n",
        format_frontmatter_field("description", description)
    )
}

/// Renders one managed file and folds its outcome into `plan`.
struct Collector<'a> {
    view: &'a dyn RepoView,
    config: &'a JsValue,
    ambient_floor: Option<&'a str>,
    lang: Lang,
}

impl Collector<'_> {
    fn add(
        &self,
        plan: &mut OpenCodePlan,
        dest: &str,
        asset: &str,
        managed_id: &str,
    ) -> Result<(), OpenCodeDelegate> {
        let existing = read_if_exists(self.view, dest).map_err(|_| OpenCodeDelegate)?;
        let input = RenderManagedFileInput {
            asset,
            style: CommentStyle::Html,
            existing: existing.as_deref(),
            managed_id,
            source: CORE_SOURCE_ID,
            version: STAMP_VERSION,
            config: self.config,
            extra_vars: std::collections::BTreeMap::new(),
            transform: None,
            engine: Some("opencode"),
            force_overwrite: false,
            ambient_floor: self.ambient_floor,
        };
        let Collected {
            write,
            skip,
            collision,
        } = collect_managed(self.view, dest, &input, false, self.lang)
            .map_err(|_| OpenCodeDelegate)?;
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

/// Plans the OpenCode engine over `plan`.
///
/// `config` must already be the effective config (`effective_config`), and `preset` the loaded
/// preset the plan was resolved with. No file is written; the caller commits `pending`.
///
/// # Errors
/// [`OpenCodeDelegate`] when an asset cannot be read or the managed-file render would throw.
pub fn plan_opencode_engine(
    view: &dyn RepoView,
    config: &JsValue,
    preset: Option<&LoadedPreset>,
    ambient_floor: Option<&str>,
    lang: Lang,
) -> Result<OpenCodePlan, OpenCodeDelegate> {
    let plan: HarnessPlan = resolve_harness_plan(config, preset, true, Some("opencode"));
    let collector = Collector {
        view,
        config,
        ambient_floor,
        lang,
    };
    let mut out = OpenCodePlan::default();

    for agent in &plan.agents {
        let raw = asset_text(&agent.asset).map_err(|_| OpenCodeDelegate)?;
        let asset = opencode_agent_asset(&raw, &agent.id);
        let dest = opencode_agent_dest(&agent.id);
        let managed_id = format!("{}-opencode-base", agent.id);
        collector.add(&mut out, &dest, &asset, &managed_id)?;
    }

    for skill in &plan.skills {
        let raw = asset_text(&skill.asset).map_err(|_| OpenCodeDelegate)?;
        let dest = opencode_skill_dest(&skill.id);
        collector.add(&mut out, &dest, &raw, &skill.managed_id)?;
    }

    for skill in &plan.skills {
        if !WORKFLOW_SKILLS.contains(&skill.id.as_str()) {
            continue;
        }
        let raw = asset_text(&skill.asset).map_err(|_| OpenCodeDelegate)?;
        let description = parse_frontmatter_fields(split_frontmatter(&raw).frontmatter)
            .get("description")
            .unwrap_or(&skill.id)
            .to_owned();
        let asset = opencode_command_asset(&description, &skill.id);
        let dest = opencode_command_dest(&skill.id);
        let managed_id = format!("{}-opencode-command", skill.id);
        collector.add(&mut out, &dest, &asset, &managed_id)?;
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::{
        OpenCodePlan, opencode_agent_dest, opencode_command_dest, opencode_skill_dest,
        plan_opencode_engine,
    };
    use crate::config::{effective_config, read};
    use crate::js_json::JsValue;
    use crate::render::collect::{PendingWrite, RepoView};
    use crate::render::context::Lang;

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
            r#"{{"name":"demo","preset":"custom","engines":["opencode"],"language":"en"{extra}}}"#
        );
        let parsed = read(text.as_bytes()).map_err(|error| format!("{error:?}"))?;
        Ok(effective_config(&parsed.data))
    }

    fn plan(view: &MapView, config: &JsValue) -> Result<OpenCodePlan, String> {
        plan_opencode_engine(view, config, None, None, Lang::En)
            .map_err(|error| format!("{error:?}"))
    }

    fn find<'a>(pending: &'a [PendingWrite], rel: &str) -> Result<&'a PendingWrite, String> {
        pending
            .iter()
            .find(|write| write.rel_path == rel)
            .ok_or_else(|| format!("missing {rel}"))
    }

    #[test]
    fn plans_agents_skills_and_commands_without_touching_disk() -> TestResult {
        let view = MapView::default();
        let plan = plan(&view, &config("")?)?;

        assert!(plan.skipped.is_empty());
        assert!(view.0.is_empty(), "the plan must not write to the view");

        let orchestrator = find(&plan.pending, &opencode_agent_dest("orchestrator"))?;
        assert!(orchestrator.content.contains("mode: primary"));
        assert!(!orchestrator.content.contains("tools:"));

        let implementer = find(&plan.pending, &opencode_agent_dest("implementer"))?;
        assert!(implementer.content.contains("mode: subagent"));
        assert!(implementer.content.contains("steps: 160"));

        let publisher = find(&plan.pending, &opencode_agent_dest("publisher"))?;
        assert!(publisher.content.contains("- action: edit"));
        assert!(publisher.content.contains("effect: deny"));

        find(&plan.pending, &opencode_skill_dest("verify-before-done"))?;
        let command = find(&plan.pending, &opencode_command_dest("resolve-ticket"))?;
        assert!(command.content.contains("Use the `resolve-ticket` skill"));
        Ok(())
    }

    #[test]
    fn an_edited_agent_is_skipped_instead_of_overwritten() -> TestResult {
        let view = MapView::default();
        let clean = plan(&view, &config("")?)?;
        let dest = opencode_agent_dest("implementer");
        let edited = find(&clean.pending, &dest)?
            .content
            .replace("# Implementer Agent", "# My Implementer");
        let mut view = MapView::default();
        view.0.insert(dest.clone(), edited);

        let plan = plan(&view, &config("")?)?;
        assert!(plan.pending.iter().all(|write| write.rel_path != dest));
        assert!(plan.skipped.iter().any(|skip| skip.rel_path == dest));
        Ok(())
    }

    #[test]
    fn on_open_code_keeps_only_its_block() -> TestResult {
        let config = config("")?;
        let rendered = crate::render::plan::condition_orchestration(
            "<!-- navori:if onOpenCode -->opencode<!-- /navori:if -->\
             <!-- navori:if onClaude -->claude<!-- /navori:if -->",
            &config,
            "opencode",
        )
        .map_err(|error| error.0)?;
        assert!(rendered.contains("opencode"));
        assert!(!rendered.contains("claude"));
        Ok(())
    }

    #[test]
    fn sdd_off_drops_the_spec_bootstrap_skill_and_its_command() -> TestResult {
        let view = MapView::default();
        let plan = plan(&view, &config(r#","sdd":{"enabled":false}"#)?)?;

        assert!(
            plan.pending
                .iter()
                .all(|write| write.rel_path != opencode_skill_dest("spec-bootstrap"))
        );
        assert!(
            plan.pending
                .iter()
                .all(|write| write.rel_path != opencode_command_dest("spec-bootstrap"))
        );
        Ok(())
    }
}
