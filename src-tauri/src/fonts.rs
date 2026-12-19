//! The fonts installed on this computer, by family, for the settings to offer.
use std::collections::BTreeSet;
use std::process::Command;

use serde::Serialize;

/// From this spacing on, fontconfig calls a font dual width or monospaced.
const FIXED_SPACING: u32 = 90;

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Fonts {
    pub all: Vec<String>,
    /// Those whose letters all have the same width.
    pub mono: Vec<String>,
}

/// Prints one `family<TAB>spacing` line per family.
#[cfg(target_os = "macos")]
fn lister() -> Command {
    // AppKit knows the families; nothing else on a Mac lists them without extra tools.
    const SCRIPT: &str = r#"ObjC.import("AppKit");
const manager = $.NSFontManager.sharedFontManager;
const fixedPitch = 1024;
ObjC.deepUnwrap(manager.availableFontFamilies).map((family) => {
  const faces = ObjC.deepUnwrap(manager.availableMembersOfFontFamily(family)) || [];
  return family + "\t" + (faces.some((face) => (face[3] & fixedPitch) !== 0) ? 100 : 0);
}).join("\n")"#;
    let mut command = Command::new("osascript");
    command.args(["-l", "JavaScript", "-e", SCRIPT]);
    command
}

/// Prints one `family<TAB>spacing` line per face.
#[cfg(not(target_os = "macos"))]
fn lister() -> Command {
    let mut command = Command::new("fc-list");
    command.arg("--format=%{family[0]}\\t%{spacing}\\n");
    command
}

fn names(families: BTreeSet<(String, &str)>) -> Vec<String> {
    families.into_iter().map(|(_, name)| name.to_string()).collect()
}

fn parse(listing: &str) -> Fonts {
    let (mut all, mut mono) = (BTreeSet::new(), BTreeSet::new());
    for (family, spacing) in listing.lines().filter_map(|line| line.split_once('\t')) {
        // The system's own faces start with a dot and cannot be asked for by name.
        if family.is_empty() || family.starts_with('.') {
            continue;
        }
        // Ordered as a reader would: capitals do not come first.
        let entry = (family.to_lowercase(), family);
        if spacing.parse::<u32>().is_ok_and(|spacing| spacing >= FIXED_SPACING) {
            mono.insert(entry.clone());
        }
        all.insert(entry);
    }
    Fonts {
        all: names(all),
        mono: names(mono),
    }
}

pub fn list() -> Result<Fonts, String> {
    let output = lister()
        .output()
        .map_err(|error| format!("cannot list the fonts: {error}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_string());
    }
    Ok(parse(&String::from_utf8_lossy(&output.stdout)))
}

#[tauri::command(async)]
pub fn system_fonts() -> Result<Fonts, String> {
    list()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn families_are_listed_once_in_order_and_the_monospaced_apart() {
        let fonts = parse("Menlo\t100\narial\t\nMenlo\t100\n.Hidden\t100\nNoto Mono\t90\nInter\t0\nwarning without a tab\n\t100\n");

        assert_eq!(fonts.all, ["arial", "Inter", "Menlo", "Noto Mono"]);
        assert_eq!(fonts.mono, ["Menlo", "Noto Mono"]);
    }

    #[test]
    #[cfg(target_os = "macos")]
    fn a_mac_lists_the_fonts_it_ships_with() {
        let fonts = list().expect("fonts");

        assert!(fonts.mono.iter().any(|name| name == "Menlo"), "{:?}", fonts.mono);
        assert!(fonts.all.iter().any(|name| name == "Helvetica"), "{:?}", fonts.all);
        assert!(!fonts.mono.iter().any(|name| name == "Helvetica"));
    }
}
