//! `navx memory promote`: the governed route from the ephemeral journal to Engram (spec 0068
//! T4.3).
//!
//! Dry run is the default. `--apply` only runs with `--yes`, so the operator has to read the
//! candidates first; hooks can never promote (the `NAVORI_HOOK_*` environment refuses the call).
//! A successful promotion clears the journal; a failed one leaves every entry in place.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitCode, Stdio};

use navori_core::js_json::{self, JsValue};
use navori_core::memory::{JOURNAL_PATH, JournalEntry, parse_journal, topic_slug};

use crate::help::{ArgDef, ArgKind, CommandDef, Parent};
use crate::native_io::{Output, json_line, member, object, string};
use crate::{NativeCall, Outcome};

const PROMOTE: CommandDef = CommandDef {
    name: "promote",
    description: "Promote the journal candidates to Engram (dry run by default)",
    args: &[
        ArgDef {
            name: "cwd",
            kind: ArgKind::String,
            description: "Repository root (default: current)",
        },
        ArgDef {
            name: "apply",
            kind: ArgKind::Boolean,
            description: "Write the candidates to Engram; requires --yes",
        },
        ArgDef {
            name: "yes",
            kind: ArgKind::Boolean,
            description: "Confirm the write (never implied)",
        },
        ArgDef {
            name: "json",
            kind: ArgKind::Boolean,
            description: "Output as JSON",
        },
    ],
    sub_commands: &[],
};

const MEMORY_PARENT: Parent<'static> = Parent {
    name: "memory",
    version: None,
};

/// `navx memory promote`.
#[must_use]
pub fn run_promote(call: &NativeCall<'_>) -> Outcome {
    run(call.args).map_or(Outcome::Delegate, Outcome::Exit)
}

#[derive(Debug, Default, PartialEq, Eq)]
struct Options<'a> {
    cwd: Option<&'a str>,
    apply: bool,
    yes: bool,
    json: bool,
}

/// `None` for any shape Rust cannot read exactly: `--flag=<v>`, repeated options, an empty or
/// option-like value, `--no-*`, unknown options or extra positionals.
fn parse<'a>(tokens: &'a [&'a str]) -> Option<Options<'a>> {
    let mut options = Options::default();
    let mut index = 0;
    while index < tokens.len() {
        let token = tokens[index];
        index += 1;
        match token {
            "--apply" => options.apply = true,
            "--yes" => options.yes = true,
            "--json" => options.json = true,
            "--cwd" => {
                if options.cwd.is_some() {
                    return None;
                }
                let value = tokens.get(index)?;
                index += 1;
                if value.is_empty() || value.starts_with('-') {
                    return None;
                }
                options.cwd = Some(value);
            }
            other if let Some(value) = other.strip_prefix("--cwd=") => {
                if options.cwd.is_some() || value.is_empty() || value.starts_with('-') {
                    return None;
                }
                options.cwd = Some(value);
            }
            other if other.starts_with('-') => return None,
            _ => return None,
        }
    }
    Some(options)
}

fn run(args: &[OsString]) -> Option<ExitCode> {
    let argv: Vec<&str> = args.iter().map(|a| a.to_str()).collect::<Option<_>>()?;
    let rest = argv.strip_prefix(&["memory", "promote"][..])?;
    if rest.contains(&"--") {
        return None;
    }
    if rest.iter().any(|a| *a == "--help" || *a == "-h") {
        return Some(Output::usage(&PROMOTE, MEMORY_PARENT, None).emit());
    }
    let options = parse(rest)?;
    if called_from_hook() {
        let mut out = Output::default();
        out.stderr
            .push_str("navx: memory promote cannot run from a hook\n");
        out.code = 2;
        return Some(out.emit());
    }
    Some(promote(&options).emit())
}

/// Any `NAVORI_HOOK_*` marker means a hook (or a hook child) invoked the process.
fn called_from_hook() -> bool {
    ["NAVORI_HOOK_IMPL", "NAVORI_HOOK_ENGINE"]
        .iter()
        .any(|key| std::env::var_os(key).is_some())
}

fn root(options: &Options<'_>) -> Option<PathBuf> {
    let cwd = options
        .cwd
        .map_or_else(|| std::env::current_dir().ok(), |c| Some(PathBuf::from(c)))?;
    Some(cwd)
}

/// `navori.config.json`'s `name`, else the directory name.
fn project_name(root: &Path) -> String {
    let parsed = std::fs::read_to_string(root.join("navori.config.json"))
        .ok()
        .and_then(|text| js_json::parse(&text));
    member(parsed.as_ref(), "name")
        .and_then(|value| match value {
            JsValue::String(text) => text.to_rust(),
            _ => None,
        })
        .or_else(|| {
            root.file_name()
                .and_then(|name| name.to_str())
                .map(str::to_owned)
        })
        .unwrap_or_else(|| "memory".to_owned())
}

struct Candidate {
    entry: JournalEntry,
    project: String,
    kind: String,
    topic: String,
}

fn candidates(root: &Path, entries: Vec<JournalEntry>) -> Vec<Candidate> {
    let project = project_name(root);
    entries
        .into_iter()
        .map(|entry| {
            let topic = entry
                .topic
                .clone()
                .unwrap_or_else(|| topic_slug(&entry.title));
            let kind = entry.kind.clone().unwrap_or_else(|| "note".to_owned());
            Candidate {
                entry,
                project: project.clone(),
                kind,
                topic,
            }
        })
        .collect()
}

fn list_json(candidates: &[Candidate], applied: bool) -> JsValue {
    object(vec![
        ("applied", JsValue::Bool(applied)),
        (
            "candidates",
            JsValue::Array(
                candidates
                    .iter()
                    .map(|candidate| {
                        object(vec![
                            ("title", string(&candidate.entry.title)),
                            ("project", string(&candidate.project)),
                            ("type", string(&candidate.kind)),
                            ("topic", string(&candidate.topic)),
                        ])
                    })
                    .collect(),
            ),
        ),
    ])
}

fn list_text(candidates: &[Candidate]) -> String {
    let mut lines: Vec<String> = candidates
        .iter()
        .map(|candidate| {
            format!(
                "- {} ({}, topic {})",
                candidate.entry.title, candidate.kind, candidate.topic
            )
        })
        .collect();
    if candidates.is_empty() {
        lines.push("no candidates in the journal".to_owned());
    } else {
        lines.push(format!(
            "{} candidate(s); nothing written. Review the list, then run with --apply --yes.",
            candidates.len()
        ));
    }
    lines.join("\n")
}

/// Writes one candidate with the Engram CLI; `Err` is the operator-facing reason.
fn save(root: &Path, candidate: &Candidate) -> Result<(), String> {
    let output = Command::new("engram")
        .arg("save")
        .arg(&candidate.entry.title)
        .arg(&candidate.entry.content)
        .arg("--project")
        .arg(&candidate.project)
        .arg("--type")
        .arg(&candidate.kind)
        .arg("--topic")
        .arg(&candidate.topic)
        .current_dir(root)
        .stdin(Stdio::null())
        .output()
        .map_err(|error| format!("cannot run `engram save`: {error}"))?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    Err(format!(
        "`engram save` failed for \"{}\" ({}): {}",
        candidate.entry.title,
        output.status,
        stderr.trim()
    ))
}

fn promote(options: &Options<'_>) -> Output {
    let mut out = Output::default();
    let Some(root) = root(options) else {
        out.stderr
            .push_str("navx: cannot resolve the working directory\n");
        out.code = 1;
        return out;
    };
    if options.apply && !options.yes {
        out.stderr
            .push_str("navx: --apply requires --yes after reviewing the dry run\n");
        out.code = 2;
        return out;
    }
    let journal = root.join(JOURNAL_PATH);
    let text = match std::fs::read_to_string(&journal) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
        Err(error) => {
            out.stderr.push_str(&format!(
                "navx: cannot read {}: {error}\n",
                journal.display()
            ));
            out.code = 1;
            return out;
        }
    };
    let candidates = candidates(&root, parse_journal(&text));
    if !options.apply {
        if options.json {
            json_line(&mut out, &list_json(&candidates, false));
        } else {
            out.stdout.push_str(&list_text(&candidates));
            out.stdout.push('\n');
        }
        return out;
    }
    let mut saved = 0;
    for candidate in &candidates {
        if let Err(error) = save(&root, candidate) {
            out.stderr.push_str(&format!("navx: {error}\n"));
            out.stderr.push_str(
                "navx: the journal was left untouched; fix the failure and re-run --apply --yes\n",
            );
            out.code = 1;
            return out;
        }
        saved += 1;
    }
    if saved > 0 {
        let header = navori_core::memory::journal_header();
        if let Err(error) = std::fs::write(&journal, header) {
            out.stderr.push_str(&format!(
                "navx: cannot clear {}: {error}\n",
                journal.display()
            ));
            out.code = 1;
            return out;
        }
    }
    if options.json {
        json_line(&mut out, &list_json(&candidates, true));
    } else {
        out.stdout
            .push_str(&format!("promoted {saved} candidate(s) to Engram\n"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::{Options, parse};

    #[test]
    fn parses_the_supported_shapes_and_delegates_the_rest() {
        assert_eq!(
            parse(&["--cwd", "repo", "--apply", "--yes", "--json"]),
            Some(Options {
                cwd: Some("repo"),
                apply: true,
                yes: true,
                json: true,
            })
        );
        assert_eq!(
            parse(&["--cwd=repo"]),
            Some(Options {
                cwd: Some("repo"),
                ..Options::default()
            })
        );
        for argv in [
            &["--cwd"][..],
            &["--cwd", "--apply"],
            &["--cwd", "a", "--cwd", "b"],
            &["--apply=1"],
            &["--no-apply"],
            &["extra"],
        ] {
            assert_eq!(parse(argv), None, "{argv:?}");
        }
    }
}
