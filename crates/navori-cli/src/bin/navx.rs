//! `navx` entry point: the fork's user-facing name for the same native CLI. `navori-rust` stays
//! the internal name the TS delegation and the hooks look up.

use std::process::ExitCode;

fn main() -> ExitCode {
    navori_cli::main_entry()
}
