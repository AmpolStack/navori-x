//! The ephemeral memory journal (spec 0068 T4.2) and the entries `navx memory promote` reads.
//!
//! The journal lives under `.navori/state/memory/journal.md`, inside the ephemeral state root that
//! the render already ignores. Nothing writes to Engram from here: this module only parses and
//! renders the candidate list.

use crate::render::nested_gitignore::EPHEMERAL_HARNESS_PATHS;

/// Journal path, relative to the repository root.
pub const JOURNAL_PATH: &str = ".navori/state/memory/journal.md";

/// One candidate memory.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct JournalEntry {
    /// Entry title, also the Engram title.
    pub title: String,
    /// Body sent as the Engram content.
    pub content: String,
    /// Engram project; `None` falls back to the repository name.
    pub project: Option<String>,
    /// Engram type; `None` falls back to `note`.
    pub kind: Option<String>,
    /// Engram topic key; `None` falls back to a slug of the title.
    pub topic: Option<String>,
}

/// The header written on a fresh journal or after a full promotion.
#[must_use]
pub fn journal_header() -> String {
    "# Memory journal\n\n\
     > Ephemeral memory candidates. `navx memory promote` reads this file; nothing here is \
     written to Engram automatically. This file is ignored by git.\n"
        .to_owned()
}

/// Whether `JOURNAL_PATH` sits under an ephemeral harness path (and so is git-ignored).
#[must_use]
pub fn journal_is_ignored() -> bool {
    EPHEMERAL_HARNESS_PATHS.iter().any(|path| {
        let dir = path.trim_end_matches('/');
        JOURNAL_PATH == dir || JOURNAL_PATH.starts_with(&format!("{dir}/"))
    })
}

/// Reads one `- key: value` metadata line.
fn metadata(line: &str) -> Option<(&'static str, String)> {
    let rest = line.strip_prefix("- ")?.trim();
    let (key, value) = rest.split_once(':')?;
    let value = value.trim().to_owned();
    match key.trim() {
        "project" => Some(("project", value)),
        "type" | "kind" => Some(("kind", value)),
        "topic" => Some(("topic", value)),
        _ => None,
    }
}

/// The fields of the entry still being read.
#[derive(Default)]
struct Draft {
    title: String,
    project: Option<String>,
    kind: Option<String>,
    topic: Option<String>,
    body: Vec<String>,
}

impl Draft {
    fn finish(self) -> Option<JournalEntry> {
        let content = self.body.join("\n").trim().to_owned();
        if self.title.is_empty() || content.is_empty() {
            return None;
        }
        Some(JournalEntry {
            title: self.title,
            content,
            project: self.project,
            kind: self.kind,
            topic: self.topic,
        })
    }
}

/// Parses the journal: `## title` blocks, optional `- project/type/topic` lines, then the body.
#[must_use]
pub fn parse_journal(text: &str) -> Vec<JournalEntry> {
    let mut entries: Vec<JournalEntry> = Vec::new();
    let mut current: Option<Draft> = None;
    let mut in_metadata = false;

    for line in text.lines() {
        if let Some(title) = line.strip_prefix("## ") {
            if let Some(draft) = current.take().and_then(Draft::finish) {
                entries.push(draft);
            }
            current = Some(Draft {
                title: title.trim().to_owned(),
                ..Draft::default()
            });
            in_metadata = true;
            continue;
        }
        let Some(draft) = current.as_mut() else {
            continue;
        };
        if in_metadata {
            if line.trim().is_empty() {
                continue;
            }
            if let Some((key, value)) = metadata(line) {
                match key {
                    "project" => draft.project = Some(value),
                    "kind" => draft.kind = Some(value),
                    "topic" => draft.topic = Some(value),
                    _ => {}
                }
                continue;
            }
            in_metadata = false;
        }
        draft.body.push(line.to_owned());
    }
    if let Some(draft) = current.and_then(Draft::finish) {
        entries.push(draft);
    }
    entries
}

/// Renders `entries` back to the journal format (used after a full promotion).
#[must_use]
pub fn render_journal(entries: &[JournalEntry]) -> String {
    let mut out = journal_header();
    for entry in entries {
        out.push_str(&format!("\n## {}\n", entry.title));
        if let Some(project) = &entry.project {
            out.push_str(&format!("- project: {project}\n"));
        }
        if let Some(kind) = &entry.kind {
            out.push_str(&format!("- type: {kind}\n"));
        }
        if let Some(topic) = &entry.topic {
            out.push_str(&format!("- topic: {topic}\n"));
        }
        out.push('\n');
        out.push_str(entry.content.trim());
        out.push('\n');
    }
    out
}

/// A kebab-case topic key derived from `title`, used when the entry omits `- topic`.
#[must_use]
pub fn topic_slug(title: &str) -> String {
    let mut slug = String::new();
    for ch in title.chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    let slug = slug.trim_matches('-').to_owned();
    if slug.is_empty() {
        "memory".to_owned()
    } else {
        slug
    }
}

#[cfg(test)]
mod tests {
    use super::{JOURNAL_PATH, journal_is_ignored, parse_journal, render_journal, topic_slug};

    #[test]
    fn parses_entries_and_ignores_prose_outside_the_headings() {
        let text = format!(
            "{}# Notes\n\n## Keep decisions\n- project: demo\n- type: decision\n- topic: adr-1\n\nThe body.\n\n## Second\nAnother body.\n",
            super::journal_header()
        );
        let entries = parse_journal(&text);
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[0].title, "Keep decisions");
        assert_eq!(entries[0].project.as_deref(), Some("demo"));
        assert_eq!(entries[0].kind.as_deref(), Some("decision"));
        assert_eq!(entries[0].content, "The body.");
        assert_eq!(entries[1].content, "Another body.");
    }

    #[test]
    fn an_empty_body_is_not_an_entry() {
        assert!(parse_journal("## Title\n\n## Other\n").is_empty());
    }

    #[test]
    fn round_trips_through_the_journal_format() {
        let entries = parse_journal("## A\n- type: note\n\nBody A\n");
        let text = render_journal(&entries);
        assert_eq!(parse_journal(&text), entries);
    }

    #[test]
    fn the_journal_is_ignored_by_the_ephemeral_state_root() {
        assert!(journal_is_ignored());
        assert!(JOURNAL_PATH.starts_with(".navori/state/"));
    }

    #[test]
    fn topics_are_kebab_case() {
        assert_eq!(topic_slug("Keep the ADR!"), "keep-the-adr");
        assert_eq!(topic_slug("***"), "memory");
    }
}
