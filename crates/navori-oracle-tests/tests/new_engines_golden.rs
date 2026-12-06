//! Rust-only goldens for the Grok and Antigravity engines (spec 0068 T3.4).
//!
//! The frozen TypeScript CLI has no adapter for either engine, so the TS↔Rust oracle excludes them
//! by design (see `FORK.md`). These goldens pin the files that define each adapter's contract after
//! the same marker normalization the TS goldens use.
//!
//! Regenerate with
//! `NAVORI_UPDATE_GOLDEN=1 cargo test -p navori-oracle-tests --test new_engines_golden`
//! and read the diff before committing it.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::LazyLock;

use navori_core::config::{effective_config, read};
use navori_core::js_json::JsValue;
use navori_core::render::antigravity::{AntigravityEngineInput, plan_antigravity_engine};
use navori_core::render::collect::{PendingWrite, RepoView};
use navori_core::render::context::Lang;
use navori_core::render::grok::{GrokEngineInput, plan_grok_engine};
use navori_core::render::prose::ProseOptions;
use regex::Regex;

const GROK_PICK: [&str; 4] = [
    ".grok/rules/navori.md",
    ".grok/agents/orchestrator.md",
    ".grok/agents/implementer.md",
    ".grok/skills/verify-before-done/SKILL.md",
];

const ANTIGRAVITY_PICK: [&str; 3] = [
    ".agents/rules/navori.md",
    ".agents/skills/verify-before-done/SKILL.md",
    ".agents/mcp_config.json",
];

static NORMALIZERS: LazyLock<Vec<(Regex, &str)>> = LazyLock::new(|| {
    [
        (
            r#"(navori:managed[^\n]*?)version="[^"]*""#,
            r#"${1}version="<VERSION>""#,
        ),
        (
            r#"(navori:managed[^\n]*?)hash="[^"]*""#,
            r#"${1}hash="<HASH>""#,
        ),
        (r#""version": "[^"]*""#, r#""version": "<VERSION>""#),
    ]
    .into_iter()
    .filter_map(|(pattern, replacement)| Some((Regex::new(pattern).ok()?, replacement)))
    .collect()
});

fn normalize(content: &str) -> String {
    NORMALIZERS
        .iter()
        .fold(content.to_owned(), |text, (pattern, replacement)| {
            pattern.replace_all(&text, *replacement).into_owned()
        })
}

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

fn golden_config(engines: &str) -> String {
    format!(
        r#"{{
  "name": "golden-demo",
  "engines": {engines},
  "preset": "custom",
  "branchBase": "main",
  "commits": "conventional-es",
  "qualityGate": {{ "fast": "pnpm lint", "full": "pnpm test && pnpm lint" }},
  "plugins": {{
    "engram": {{ "enabled": true }},
    "codegraph": {{ "enabled": true }}
  }},
  "project": {{ "libraries": ["zod-validation", "vitest"] }}
}}"#
    )
}

fn config(engines: &str) -> Result<JsValue, String> {
    let parsed = read(golden_config(engines).as_bytes()).map_err(|error| format!("{error:?}"))?;
    Ok(effective_config(&parsed.data))
}

fn grok_pending() -> Result<Vec<PendingWrite>, String> {
    let config = config(r#"["grok"]"#)?;
    let view = MapView::default();
    plan_grok_engine(
        &view,
        &GrokEngineInput {
            repo_root: std::path::Path::new("."),
            config: &config,
            preset: None,
            prose_options: ProseOptions::default(),
            ambient_floor: None,
        },
        Lang::En,
    )
    .map(|plan| plan.pending)
    .map_err(|error| format!("{error:?}"))
}

fn antigravity_pending() -> Result<Vec<PendingWrite>, String> {
    let config = config(r#"["antigravity"]"#)?;
    let view = MapView::default();
    plan_antigravity_engine(
        &view,
        &AntigravityEngineInput {
            repo_root: std::path::Path::new("."),
            config: &config,
            preset: None,
            prose_options: ProseOptions::default(),
            ambient_floor: None,
            force: false,
        },
        Lang::En,
    )
    .map(|plan| plan.pending)
    .map_err(|error| format!("{error:?}"))
}

fn rendered(
    title: &str,
    test_name: &str,
    picks: &[&str],
    pending: Vec<PendingWrite>,
) -> Result<String, String> {
    let mut files = Vec::new();
    for rel in picks {
        let write = pending
            .iter()
            .find(|write| write.rel_path == *rel)
            .ok_or_else(|| format!("missing {rel}"))?;
        files.push((*rel, normalize(&write.content)));
    }
    let mut out = vec![
        format!("# navori {title} golden — Rust-only (the frozen TS has no adapter)"),
        "#".to_owned(),
        "# Regenerate: NAVORI_UPDATE_GOLDEN=1 cargo test -p navori-oracle-tests --test new_engines_golden"
            .to_owned(),
        format!("# Then READ the diff: an unexplained change here is the finding. ({test_name})"),
        "#".to_owned(),
        "# Normalized: the managed marker version and hash change on every release.".to_owned(),
        String::new(),
    ];
    for (rel, content) in &files {
        out.push(format!("===== FILE: {rel} ====="));
        out.push(content.clone());
        out.push(String::new());
    }
    out.push(format!("===== END: {} files =====", files.len()));
    out.push(String::new());
    Ok(out.join("\n"))
}

fn snapshot_path(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(format!("tests/golden/{name}.snap"))
}

fn check(name: &str, rendered: String) -> Result<(), String> {
    let path = snapshot_path(name);
    if std::env::var_os("NAVORI_UPDATE_GOLDEN").is_some() {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        std::fs::write(&path, &rendered).map_err(|error| error.to_string())?;
        return Ok(());
    }
    let expected = std::fs::read_to_string(&path).map_err(|error| error.to_string())?;
    assert_eq!(
        rendered,
        expected,
        "the {name} tree no longer matches {}. Regenerate with \
         NAVORI_UPDATE_GOLDEN=1 cargo test -p navori-oracle-tests --test new_engines_golden and read \
         the diff.",
        path.display()
    );
    Ok(())
}

// Covers: R62 (Grok slice)
#[test]
fn grok_tree_matches_its_rust_golden() -> Result<(), String> {
    check(
        "grok",
        rendered(
            "grok",
            "grok_tree_matches_its_rust_golden",
            &GROK_PICK,
            grok_pending()?,
        )?,
    )
}

// Covers: R62 (Antigravity slice)
#[test]
fn antigravity_tree_matches_its_rust_golden() -> Result<(), String> {
    check(
        "antigravity",
        rendered(
            "antigravity",
            "antigravity_tree_matches_its_rust_golden",
            &ANTIGRAVITY_PICK,
            antigravity_pending()?,
        )?,
    )
}
