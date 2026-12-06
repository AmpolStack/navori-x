//! Rust-only golden for the OpenCode engine (spec 0068 T1.6).
//!
//! The frozen TypeScript CLI has no OpenCode adapter, so the TS↔Rust oracle excludes this engine
//! by design (see `FORK.md`). This golden replaces that comparison: it pins the four files that
//! define the adapter's contract — a primary orchestrator, a subagent with `steps`, a skill and a
//! workflow command — after the same marker normalization the TS golden uses.
//!
//! Regenerate with `NAVORI_UPDATE_GOLDEN=1 cargo test -p navori-oracle-tests --test opencode_golden`
//! and read the diff before committing it.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::LazyLock;

use navori_core::config::{effective_config, read};
use navori_core::render::collect::{PendingWrite, RepoView};
use navori_core::render::context::Lang;
use navori_core::render::opencode::plan_opencode_engine;
use regex::Regex;

const PICK: [&str; 4] = [
    ".opencode/agents/orchestrator.md",
    ".opencode/agents/implementer.md",
    ".opencode/skills/verify-before-done/SKILL.md",
    ".opencode/commands/resolve-ticket.md",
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

fn golden_config() -> String {
    r#"{
  "name": "golden-demo",
  "engines": ["opencode"],
  "preset": "custom",
  "branchBase": "main",
  "commits": "conventional-es",
  "qualityGate": { "fast": "pnpm lint", "full": "pnpm test && pnpm lint" },
  "plugins": {
    "acli": { "enabled": true },
    "engram": { "enabled": true },
    "gh": { "enabled": true },
    "jscpd": { "enabled": true },
    "semgrep": { "enabled": true }
  },
  "project": { "libraries": ["zod-validation", "vitest"] }
}"#
    .to_owned()
}

fn plan() -> Result<Vec<PendingWrite>, String> {
    let parsed = read(golden_config().as_bytes()).map_err(|error| format!("{error:?}"))?;
    let config = effective_config(&parsed.data);
    let view = MapView::default();
    plan_opencode_engine(&view, &config, None, None, Lang::En)
        .map(|plan| plan.pending)
        .map_err(|error| format!("{error:?}"))
}

fn rendered() -> Result<String, String> {
    let pending = plan()?;
    let mut files = Vec::new();
    for rel in PICK {
        let write = pending
            .iter()
            .find(|write| write.rel_path == rel)
            .ok_or_else(|| format!("missing {rel}"))?;
        files.push((rel, normalize(&write.content)));
    }
    let mut out = vec![
        "# navori opencode golden — Rust-only (the frozen TS has no OpenCode adapter)".to_owned(),
        "#".to_owned(),
        "# Regenerate: NAVORI_UPDATE_GOLDEN=1 cargo test -p navori-oracle-tests --test opencode_golden"
            .to_owned(),
        "# Then READ the diff: an unexplained change here is the finding.".to_owned(),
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

fn snapshot_path() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests/golden/opencode.snap")
}

// Covers: R62 (OpenCode slice)
#[test]
fn opencode_tree_matches_its_rust_golden() -> Result<(), String> {
    let rendered = rendered()?;
    let path = snapshot_path();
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
        "the OpenCode tree no longer matches {}. Regenerate with \
         NAVORI_UPDATE_GOLDEN=1 cargo test -p navori-oracle-tests --test opencode_golden and read \
         the diff.",
        path.display()
    );
    Ok(())
}
