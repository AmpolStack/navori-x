//! A render, a sync or a hook must never write to Engram (spec 0068 T4.4).
//!
//! The fixture puts a fake `engram` on `PATH`; if any of those paths reached `engram save`, the
//! marker file would exist.

use std::error::Error;
use std::ffi::OsString;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command as Process, Output, Stdio};

type TestResult = Result<(), Box<dyn Error>>;

struct Fixture {
    dir: PathBuf,
    repo: PathBuf,
    home: PathBuf,
    log: PathBuf,
}

impl Fixture {
    fn new(name: &str) -> Result<Self, Box<dyn Error>> {
        let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
            .join(format!("memory-no-write-{name}-{}", std::process::id()));
        if dir.exists() {
            fs::remove_dir_all(&dir)?;
        }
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
            "#!/bin/sh\nprintf '%s\\n' \"$*\" >> \"$ENGRAM_LOG\"\nexit 0\n",
        )?;
        fs::set_permissions(&engram, fs::Permissions::from_mode(0o755))?;
        fs::write(
            repo.join("navori.config.json"),
            r#"{"name":"demo","preset":"custom","engines":["claude"],"language":"en"}"#,
        )?;
        let journal = repo.join(".navori/state/memory");
        fs::create_dir_all(&journal)?;
        fs::write(
            journal.join("journal.md"),
            "# Memory journal\n\n## Keep the ADR\n- type: decision\n\nBody.\n",
        )?;
        Ok(Self {
            dir,
            repo,
            home,
            log,
        })
    }

    fn run(&self, args: &[&str]) -> Result<Output, Box<dyn Error>> {
        let mut command = Process::new(env!("CARGO_BIN_EXE_navori-rust"));
        command
            .args(args)
            .current_dir(&self.repo)
            .env_clear()
            .env("ENGRAM_LOG", &self.log)
            .env("HOME", &self.home)
            .env("NAVORI_HOOK_IMPL", "rust")
            .env("NAVORI_TS_CLI", self.dir.join("missing/index.js"))
            .env("NO_COLOR", "1")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let path = std::env::var_os("PATH").unwrap_or_default();
        let mut bins = OsString::from(self.dir.join("bin"));
        bins.push(":");
        bins.push(path);
        command.env("PATH", bins);
        Ok(command.output()?)
    }
}

#[test]
fn render_sync_and_hooks_never_write_to_engram() -> TestResult {
    let fixture = Fixture::new("paths")?;
    for args in [
        &["render", "--apply"][..],
        &["sync", "--dry-run"][..],
        &["hook", "engram-write-guard"][..],
    ] {
        let output = fixture.run(args)?;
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
