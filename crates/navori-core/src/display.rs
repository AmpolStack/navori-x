//! Display mapper shared by the native CLI and its reports: the installed bins are `navx*`, so
//! user-facing output must not tell people to run a `navori` command that does not exist. Only the
//! command/brand word is rewritten; file names, package scopes, paths and marker ids keep their
//! names.

use std::borrow::Cow;
use std::sync::atomic::{AtomicBool, Ordering};

const WORD: &str = "navori";

/// Machine-protocol commands disable the mapper; see `set_enabled`.
static ENABLED: AtomicBool = AtomicBool::new(true);

/// Enables or disables the mapper for this process (default: enabled).
pub fn set_enabled(enabled: bool) {
    ENABLED.store(enabled, Ordering::Relaxed);
}

/// Characters that make `navori` part of a file name, path, scope or marker instead of the brand.
const JOINED_BEFORE: &[char] = &['@', '.', '/', '\\', '_', '-'];
const JOINED_AFTER: &[char] = &['@', '.', '/', '\\', '_', '-', ':'];

/// Identifier character: `navoriGitignore` and `myNavori` are code, not the command.
fn word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// Drops ANSI SGR sequences so a colored command (`\x1b[36mnavori …`) still reads as a boundary.
fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' && chars.peek() == Some(&'[') {
            chars.next();
            for next in chars.by_ref() {
                if next.is_ascii_alphabetic() {
                    break;
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

/// Rewrites the command word `navori` to `navx`, leaving identifiers, paths and config names.
#[must_use]
pub fn navx(text: &str) -> Cow<'_, str> {
    if !ENABLED.load(Ordering::Relaxed) || !text.contains(WORD) {
        return Cow::Borrowed(text);
    }
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    let mut index = 0;
    let mut replaced = false;
    while let Some(found) = text[index..].find(WORD) {
        let start = index + found;
        let end = start + WORD.len();
        let after = text[end..].chars().next();
        let visible = strip_ansi(&text[..start]);
        let before = visible.chars().next_back();
        let before_text = visible.trim_end();
        let package_argument = before_text.ends_with("--filter")
            || before_text.ends_with("-F")
            || before_text.ends_with("--workspace");
        if package_argument
            || before.is_some_and(|c| JOINED_BEFORE.contains(&c) || word_char(c))
            || after.is_some_and(|c| JOINED_AFTER.contains(&c) || word_char(c))
        {
            index = end;
            continue;
        }
        out.push_str(&text[last..start]);
        out.push_str("navx");
        last = end;
        index = end;
        replaced = true;
    }
    if !replaced {
        return Cow::Borrowed(text);
    }
    out.push_str(&text[last..]);
    Cow::Owned(out)
}

#[cfg(test)]
mod tests {
    use super::navx;

    #[test]
    fn rewrites_the_command_and_brand_word() {
        assert_eq!(navx("navori render --apply"), "navx render --apply");
        assert_eq!(navx("USAGE navori init|add"), "USAGE navx init|add");
        assert_eq!(navx("run 'navori update' first"), "run 'navx update' first");
        assert_eq!(
            navx("the navori CLI is outdated"),
            "the navx CLI is outdated"
        );
        assert_eq!(
            navx("navori gate full; navori status"),
            "navx gate full; navx status"
        );
    }

    #[test]
    fn keeps_identifiers_paths_and_markers() {
        for text in [
            "navori.config.json",
            "@navori-x/cli",
            ".navori/state/memory",
            "navori-rust",
            "navori:managed",
            "navoriGitignore",
            "myNavori",
            "pnpm --filter navori build",
            "Navori",
            "NAVORI_TS_CLI",
        ] {
            assert_eq!(navx(text), text, "{text}");
        }
    }

    #[test]
    fn rewrites_a_color_wrapped_command() {
        assert_eq!(
            navx("\u{1b}[36mnavori init\u{1b}[39m"),
            "\u{1b}[36mnavx init\u{1b}[39m"
        );
    }

    #[test]
    fn borrows_when_nothing_changes() {
        let text = "navori.config.json and @navori-x/cli";
        assert!(matches!(navx(text), std::borrow::Cow::Borrowed(_)));
    }
}
