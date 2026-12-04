//! `navori-rust` entry point: native commands listed in `crates/ported.json`, everything else
//! delegated to the TS CLI.

use std::process::ExitCode;

fn main() -> ExitCode {
    navori_cli::main_entry()
}
