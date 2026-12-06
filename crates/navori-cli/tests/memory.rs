//! `navx memory promote` and the no-write guarantee (spec 0068 T4.3/T4.4).

use std::error::Error;
use std::ffi::OsString;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command as Process, Output, Stdio};

type TestResult = Result<(), Box<dyn Error>>;

fn scratch(name: &str) -> Result<PathBuf, Box<dyn Error>> {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
        .join(format!("memory-{name}-{}", std::process::id()));
    if dir.exists() {
        fs::remove_dir_all(&dir)?;
    }
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

struct Fixture {
    dir: PathBuf,
    repo: PathBuf,
    home: PathBuf,
    log: PathBuf,
}

impl Fixture {
    fn new(name: &str, engram_exit: i32) -> Result<Self, Box<dyn Error>> {
        let dir = scratch(name)?;
        let repo = dir.join("repo");
        let home = dir.join("home");
        let bins = dir.join("bin");
        for path in [&repo, &home.join(".navori"), &bins] {
            fs::create_dir_all(path)?;
        }
        let log = dir.join("engram.log");
        let engram = bins.join("engram");
        fs::write(
            &engram,
            format!("#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$ENGRAM_LOG\"\nexit {engram_exit}\n"),
        )?;
        fs::set_permissions(&engram, fs::Permissions::from_mode(0o755))?;
        Ok(Self {
            dir,
            repo,
            home,
            log,
        })
    }

    fn config(&self, engines: &str) -> Result<(), Box<dyn Error>> {
        fs::write(
            self.repo.join("navori.config.json"),
            format!(r#"{{"name":"demo","preset":"custom","engines":{engines},"language":"en"}}"#),
        )?;
        Ok(())
    }

    fn run(&self, args: &[&str], extra_env: &[(&str, &str)]) -> Result<Output, Box<dyn Error>> {
        let mut command = Process::new(env!("CARGO_BIN_EXE_navori-rust"));
        command
            .args(args)
            .current_dir(&self.repo)
            .env_clear()
            .env("HOME", &self.home)
            .env("ENGRAM_LOG", &self.log)
            .env("NAVORI_TS_CLI", self.dir.join("missing/index.js"))
            .env("NO_COLOR", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        // Keep PATH plus the fake `engram`; the tests run on Unix.
        let path = std::env::var_os("PATH").unwrap_or_default();
        let mut bins = OsString::from(self.dir.join("bin"));
        bins.push(":");
        bins.push(path);
        command.env("PATH", bins);
        for (key, value) in extra_env {
            command.env(key, value);
        }
        Ok(command.output()?)
    }
}

fn journal(repo: &Path) -> Result<PathBuf, Box<dyn Error>> {
    let path = repo.join(".navori/state/memory");
    fs::create_dir_all(&path)?;
    let file = path.join("journal.md");
    fs::write(
        &file,
        "# Memory journal\n\n## Keep the ADR\n- project: demo\n- type: decision\n- topic: adr-1\n\nUse the queue, not the database.\n\n## Second note\nAnother body.\n",
    )?;
    Ok(file)
}

fn stdout(output: &Output) -> String {
    String::from_utf8_lossy(&output.stdout).into_owned()
}

#[test]
fn promote_is_dry_by_default_and_requires_confirmation() -> TestResult {
    let fixture = Fixture::new("promote", 0)?;
    fixture.config(r#"["opencode"]"#)?;
    let journal = journal(&fixture.repo)?;

    let dry = fixture.run(&["memory", "promote"], &[])?;
    assert_eq!(dry.status.code(), Some(0), "{:?}", dry);
    assert!(stdout(&dry).contains("Keep the ADR"));
    assert!(stdout(&dry).contains("nothing written"));
    assert!(!fixture.log.exists(), "a dry run never invokes engram");

    let no_yes = fixture.run(&["memory", "promote", "--apply"], &[])?;
    assert_eq!(no_yes.status.code(), Some(2), "{:?}", no_yes);
    assert!(
        !fixture.log.exists(),
        "--apply without --yes writes nothing"
    );

    let hook = fixture.run(
        &["memory", "promote", "--apply", "--yes"],
        &[("NAVORI_HOOK_IMPL", "rust")],
    )?;
    assert_eq!(hook.status.code(), Some(2), "{:?}", hook);
    assert!(!fixture.log.exists(), "a hook can never promote");

    let applied = fixture.run(&["memory", "promote", "--apply", "--yes"], &[])?;
    assert_eq!(applied.status.code(), Some(0), "{:?}", applied);
    let log = fs::read_to_string(&fixture.log)?;
    assert!(log.contains("save Keep the ADR"), "{log}");
    assert!(log.contains("--project demo"), "{log}");
    assert!(log.contains("--topic adr-1"), "{log}");
    assert!(log.contains("Second note"), "{log}");
    assert!(
        !fs::read_to_string(&journal)?.contains("## "),
        "the journal is cleared"
    );

    let again = fixture.run(&["memory", "promote", "--apply", "--yes"], &[])?;
    assert_eq!(again.status.code(), Some(0), "{:?}", again);
    assert!(stdout(&again).contains("promoted 0 candidate(s)"));
    Ok(())
}

#[test]
fn a_failed_save_leaves_the_journal_untouched() -> TestResult {
    let fixture = Fixture::new("failing", 1)?;
    fixture.config(r#"["opencode"]"#)?;
    let journal = journal(&fixture.repo)?;
    let output = fixture.run(&["memory", "promote", "--apply", "--yes"], &[])?;
    assert_eq!(output.status.code(), Some(1), "{:?}", output);
    assert!(
        fs::read_to_string(&journal)?.contains("Keep the ADR"),
        "the journal survives a failed promotion"
    );
    Ok(())
}

#[test]
fn render_sync_and_hooks_never_write_to_engram() -> TestResult {
    let fixture = Fixture::new("no-write", 0)?;
    fixture.config(r#"["claude"]"#)?;
    journal(&fixture.repo)?;

    for args in [
        &["render", "--apply"][..],
        &["sync", "--dry-run"][..],
        &["hook", "engram-write-guard"][..],
    ] {
        let output = fixture.run(args, &[("NAVORI_HOOK_IMPL", "rust")])?;
        assert!(
            output.status.success() || args[0] == "hook",
            "{args:?} failed: {:?}",
            output
        );
    }
    assert!(
        !fixture.log.exists(),
        "render, sync and hooks never invoke `engram save`"
    );
    Ok(())
}
