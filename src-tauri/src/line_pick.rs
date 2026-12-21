//! Builds a file from its last commit and only some of the changes a diff holds.
use std::collections::HashSet;

/// The first line of `old` a hunk starts at, from its `@@ -start,count ... @@` header.
fn hunk_start(header: &str) -> Result<usize, String> {
    let bad = || format!("cannot read the hunk '{header}'");
    let range = header.split(' ').nth(1).and_then(|part| part.strip_prefix('-')).ok_or_else(bad)?;
    let (start, count) = range.split_once(',').unwrap_or((range, "1"));
    let (start, count): (usize, usize) = (start.parse().map_err(|_| bad())?, count.parse().map_err(|_| bad())?);
    // A hunk that removes nothing sits after the line it names.
    Ok(if count == 0 { start } else { start.saturating_sub(1) })
}

const MISFIT: &str = "the diff does not fit the file";

/// The file being rebuilt, and where the walk through the old one and the diff has got to.
struct Rebuild<'a> {
    kept: Vec<&'a str>,
    skipped: &'a HashSet<u32>,
    out: String,
    /// The next line of the old file not yet copied or dropped.
    next: usize,
    /// The number of the next change.
    number: u32,
    /// The kind of the last line of the diff, and whether it went in.
    last: Option<(char, bool)>,
}

impl Rebuild<'_> {
    /// A line that follows one with no newline at its end starts a new line of its own.
    fn push(&mut self, text: &str) {
        if !self.out.is_empty() && !self.out.ends_with('\n') {
            self.out.push('\n');
        }
        self.out.push_str(text);
    }

    /// The old line at `next`, which a context or a removed line stands for.
    fn old_line(&mut self) -> Result<&str, String> {
        let text = self.kept.get(self.next).copied().ok_or(MISFIT)?;
        self.next += 1;
        Ok(text)
    }

    /// Copies the old lines before `start`, where a hunk begins.
    fn copy_to(&mut self, start: usize) -> Result<(), String> {
        let before: Vec<&str> = self.kept.get(self.next..start).ok_or(MISFIT)?.to_vec();
        before.into_iter().for_each(|text| self.push(text));
        self.next = start;
        self.last = None;
        Ok(())
    }

    /// One line of a hunk.
    fn line(&mut self, line: &str) -> Result<(), String> {
        match line.chars().next() {
            Some(' ') => {
                let text = self.old_line()?.to_string();
                self.push(&text);
                self.last = Some((' ', true));
            }
            Some('-') => {
                let text = self.old_line()?.to_string();
                // A removal left out keeps the old line.
                let skip = self.skipped.contains(&self.number);
                if skip {
                    self.push(&text);
                }
                self.last = Some(('-', skip));
                self.number += 1;
            }
            Some('+') => {
                let take = !self.skipped.contains(&self.number);
                if take {
                    self.push(&format!("{}\n", &line[1..]));
                }
                self.last = Some(('+', take));
                self.number += 1;
            }
            // The line before has no newline at its end.
            Some('\\') => {
                if self.last == Some(('+', true)) {
                    self.out.pop();
                }
            }
            _ => return Err(MISFIT.to_string()),
        }
        Ok(())
    }
}

/// `old` with the changes of `diff` applied, except those numbered in `skipped`. The
/// changes are numbered from 0 in the order the diff lists them. With none skipped the
/// result is the file the diff leads to; with all skipped, `old`.
pub fn apply_selection(old: &str, diff: &str, skipped: &HashSet<u32>) -> Result<String, String> {
    let mut rebuild = Rebuild { kept: old.split_inclusive('\n').collect(), skipped, out: String::with_capacity(old.len()), next: 0, number: 0, last: None };
    let mut lines: Vec<&str> = diff.split('\n').collect();
    if lines.last() == Some(&"") {
        lines.pop();
    }
    let mut inside = false;
    for line in lines {
        if line.starts_with("@@") {
            rebuild.copy_to(hunk_start(line)?)?;
            inside = true;
        } else if inside {
            rebuild.line(line)?;
        }
    }
    if let Some(&bad) = skipped.iter().find(|&&id| id >= rebuild.number) {
        return Err(format!("there is no change number {bad}"));
    }
    let rest: Vec<&str> = rebuild.kept[rebuild.next.min(rebuild.kept.len())..].to_vec();
    rest.into_iter().for_each(|text| rebuild.push(text));
    Ok(rebuild.out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn skip(ids: &[u32]) -> HashSet<u32> {
        ids.iter().copied().collect()
    }

    const OLD: &str = "a\nb\nc\nd\ne\nf\ng\nh\n";
    /// b -> B, d removed, new line after f, h -> H.
    const NEW: &str = "a\nB\nc\ne\nf\nnew\ng\nH\n";
    const DIFF: &str = "diff --git a/f b/f\nindex 1..2 100644\n--- a/f\n+++ b/f\n@@ -1,8 +1,8 @@\n a\n-b\n+B\n c\n-d\n e\n f\n+new\n g\n-h\n+H\n";

    #[test]
    fn nothing_skipped_gives_the_new_file_and_all_skipped_the_old_one() {
        assert_eq!(apply_selection(OLD, DIFF, &skip(&[])), Ok(NEW.to_string()));
        assert_eq!(apply_selection(OLD, DIFF, &skip(&[0, 1, 2, 3, 4, 5])), Ok(OLD.to_string()));
    }

    #[test]
    fn a_skipped_change_stays_as_it_was() {
        // Changes: 0 -b, 1 +B, 2 -d, 3 +new, 4 -h, 5 +H.
        assert_eq!(apply_selection(OLD, DIFF, &skip(&[2])), Ok("a\nB\nc\nd\ne\nf\nnew\ng\nH\n".to_string()));
        assert_eq!(apply_selection(OLD, DIFF, &skip(&[3])), Ok("a\nB\nc\ne\nf\ng\nH\n".to_string()));
        // Only the removal of b taken: the new B stays out.
        assert_eq!(apply_selection(OLD, DIFF, &skip(&[1, 2, 3, 4, 5])), Ok("a\nc\nd\ne\nf\ng\nh\n".to_string()));
    }

    #[test]
    fn hunks_far_apart_leave_what_lies_between_them() {
        let old: String = (1..=20).map(|n| format!("{n}\n")).collect();
        let diff = "@@ -1,2 +1,2 @@\n-1\n+one\n 2\n@@ -19,2 +19,2 @@\n 19\n-20\n+twenty\n";

        let all = apply_selection(&old, diff, &skip(&[])).expect("all");
        let second = apply_selection(&old, diff, &skip(&[0, 1])).expect("second");

        assert!(all.starts_with("one\n2\n3\n") && all.ends_with("19\ntwenty\n"));
        assert!(second.starts_with("1\n2\n3\n") && second.ends_with("19\ntwenty\n"));
        assert_eq!(all.lines().count(), 20);
    }

    #[test]
    fn a_hunk_that_only_adds_goes_after_the_line_it_names() {
        let diff = "@@ -2,0 +3,1 @@\n+between\n";
        assert_eq!(apply_selection("a\nb\nc\n", diff, &skip(&[])), Ok("a\nb\nbetween\nc\n".to_string()));
        assert_eq!(apply_selection("a\nb\nc\n", diff, &skip(&[0])), Ok("a\nb\nc\n".to_string()));
    }

    #[test]
    fn a_missing_newline_at_the_end_is_kept_where_the_diff_puts_it() {
        let diff = "@@ -1,2 +1,2 @@\n a\n-b\n+c\n\\ No newline at end of file\n";
        assert_eq!(apply_selection("a\nb\n", diff, &skip(&[])), Ok("a\nc".to_string()));
        assert_eq!(apply_selection("a\nb\n", diff, &skip(&[1])), Ok("a\n".to_string()));

        let both = "@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+c\n";
        // The old last line has no newline: keeping it and adding another starts a new line.
        assert_eq!(apply_selection("a\nb", both, &skip(&[0])), Ok("a\nb\nc\n".to_string()));
        assert_eq!(apply_selection("a\nb", both, &skip(&[])), Ok("a\nc\n".to_string()));
    }

    #[test]
    fn carriage_returns_are_kept() {
        let diff = "@@ -1,2 +1,2 @@\n a\r\n-b\r\n+B\r\n";
        assert_eq!(apply_selection("a\r\nb\r\n", diff, &skip(&[])), Ok("a\r\nB\r\n".to_string()));
    }

    #[test]
    fn a_diff_that_does_not_fit_or_a_change_that_does_not_exist_is_refused() {
        assert!(apply_selection("a\n", "@@ -5,1 +5,1 @@\n-x\n+y\n", &skip(&[])).is_err());
        assert!(apply_selection("a\nb\n", "@@ -1,1 +1,1 @@\n-a\n+z\n", &skip(&[7])).is_err());
        assert!(apply_selection("a\n", "@@ nonsense @@\n", &skip(&[])).is_err());
    }
}
