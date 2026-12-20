// Derived from pi-infected/tokenade a3c07953fc71ca9e38d80735465674a35a458a9e.
// Copyright (c) 2026 Paul Irolla. MIT. See apps/web/tokenade-license.txt.
// Kept only the standalone verdict classifiers, run folding and delivery gate.
use std::fmt::Write;

/// Error/warning keywords that make a line always worth keeping during
/// truncation (headroom SmartCrusher "error-first guarantee").
const ERROR_KEYWORDS: &[&str] = &[
    "error",
    "err:",
    // `npm ERR!` and `yarn ERR!` — the single most common JS build failure
    // banner, and `err:` does not match it. MEASURED lost from a 2 500-line
    // log before this line existed.
    "err!",
    // `--- FAIL: TestX` is how Go reports a failing test. Bare `fail` is far
    // too broad for a substring test (`failover`, `failsafe`, `fail-open` are
    // ordinary log words), so the marker is matched with its prefix.
    "--- fail",
    "fatal",
    "panic",
    "exception",
    "traceback",
    "failure",
    "failed",
    "abort",
    "sigsegv",
    "sigabrt",
    "warning",
    "warn:",
    "critical",
    "timeout",
    "timed out",
    "deadlock",
    "overflow",
    "out of memory",
    " oom ",
    "null pointer",
    "use after free",
    "undefined behavior",
    "undefined behaviour",
    // Measured 2026-09-06. A failure buried in a HETEROGENEOUS 800-line output
    // — one the template folder cannot collapse, so the middle is elided —
    // survives only if a keyword names it. Six real failure sentences were put
    // at line 401 of 800: the English `error: build failed` came back, and
    // FIVE did not. These four cover four of them.
    //
    // False positives were counted the same day, not assumed: over 305 283
    // lines of this repository's own source, `mismatch` appears 48 times,
    // `would destroy` 6, `erreur` 3, `terminated with` 2, `segmentation fault`
    // 1 — all inside identifiers and prose, and a passing test verdict is
    // already refused above this scan. `refus` was measured too and DROPPED:
    // 82 hits in one suite run, every one an English test name containing
    // "refuses".
    //
    // A checksum/signature line names no error and IS one.
    "mismatch",
    // `child process terminated with status 137` — a kill, with no keyword on
    // it. `sigsegv`/`sigabrt` cover the signal names, nothing covered the
    // sentence.
    "terminated with",
    "segmentation fault",
    "core dumped",
    // The plan-level twin of `will be destroyed` / `must be replaced` below:
    // `plan would DESTROY 3 resources in production` matched none of them.
    "would destroy",
    // French, because the tooling on a French machine answers in French and
    // this repository's own shell does: `échec`, `erreur`. Zero and three hits
    // respectively across the source corpus above.
    "échec",
    "erreur",
    // Irreversible infrastructure actions. Not errors — worse: a plan that
    // destroys a production database is the one line a human must see before
    // anyone types `apply`. The per-format compactor keeps them, and then the
    // generic cap that runs AFTER it cut them anyway, leaving only
    // `Plan: 200 to add, 0 to change, 1 to destroy.` — the agent learns that
    // something is destroyed and never what. MEASURED on a 200-resource plan.
    //
    // Multi-word on purpose: `destroy` alone is an ordinary word in logs,
    // `will be destroyed` is terraform/pulumi plan grammar and almost nothing
    // else.
    "will be destroyed",
    "must be replaced",
    "forces replacement",
];

/// A test-runner line whose OWN verdict says the test passed.
///
/// Test names are written in English and name what they defend:
/// `a_panic_is_reported_not_swallowed`, `e2e_web_batch_names_a_failed_target`,
/// `read_prompt_without_a_value_is_a_clean_error`. Scanning such a line for
/// error keywords finds the NAME and not the outcome, so a run in which
/// nothing failed came back saying lines were "kept below because they look
/// like failures" — inventing failures is the mirror of losing them, and this
/// product promises test failures always reach you.
///
/// MEASURED 2026-09-04 on a real 8 884-test `cargo nextest run` with zero
/// failures: 10 passing lines were rescued and announced as failures, every
/// one of them for a word inside the test's name.
///
/// Where a runner prints a verdict, the verdict decides. Only the passing
/// forms are listed: anything else keeps the keyword scan.
pub fn passing_test_verdict(line: &str) -> bool {
    let t = line.trim();
    // cargo-nextest: `PASS [   0.006s] (   1/8884) crate::suite name`
    if let Some(rest) = t.strip_prefix("PASS") {
        return rest.trim_start().starts_with('[');
    }
    // go test: `--- PASS: TestErrorHandling (0.00s)`
    if t.starts_with("--- PASS:") {
        return true;
    }
    // libtest: `test tests::a_panic_is_reported ... ok`
    if t.starts_with("test ") && (t.ends_with(" ... ok") || t.ends_with(" ... ignored")) {
        return true;
    }
    // pytest: `tests/x.py::test_error_handling PASSED   [ 20%]`. A pytest line
    // carries exactly one verdict, so a FAILED/ERROR anywhere on it wins.
    if t.contains(" PASSED") && !t.contains("FAILED") && !t.contains("ERROR") {
        return true;
    }
    // jest / vitest: `✓ handles a failed request (3 ms)`
    t.starts_with('\u{2713}') || t.starts_with('\u{221a}')
}

/// A test-runner line whose OWN verdict says the test failed.
///
/// The verdict is the whole message on these lines, and it does not have to
/// match an ordinary keyword to be one: `fail` alone is too broad to sit in
/// [`ERROR_KEYWORDS`] (`failover`, `failsafe`, `fail-open` are ordinary log
/// words), so `FAIL [   0.004s] (4/5) ntfix tests::this_one_really_fails` —
/// cargo-nextest's way of saying a test failed — matched NOTHING and was
/// eligible to be elided from the middle of a long run while passing tests
/// were rescued in its place.
pub fn failing_test_verdict(line: &str) -> bool {
    let t = line.trim();
    // cargo-nextest: `FAIL [ …]`, and `TRY 2 FAIL [ …]` after a retry.
    if let Some(rest) = t.strip_prefix("FAIL") {
        return rest.trim_start().starts_with('[');
    }
    if t.starts_with("TRY ") {
        if let Some((_, rest)) = t.split_once("FAIL") {
            return rest.trim_start().starts_with('[');
        }
    }
    // jest / vitest.
    t.starts_with('\u{2715}') || t.starts_with('\u{2717}')
}

/// True when `line` (case-insensitive) contains an error/warning keyword.
/// Lines matching this are never dropped by [`smart_fold_indices`].
///
/// A line carrying its own verdict is judged on THAT and not on the words
/// around it: see [`failing_test_verdict`] and [`passing_test_verdict`].
pub fn is_error_line(line: &str) -> bool {
    if failing_test_verdict(line) {
        return true;
    }
    if passing_test_verdict(line) {
        return false;
    }
    let lower = line.to_ascii_lowercase();
    ERROR_KEYWORDS.iter().any(|kw| {
        lower
            .match_indices(kw)
            .any(|(at, _)| !inside_a_name(line, at, kw.len()))
    })
}

/// A keyword written in lower case INSIDE a name is that name, not a verdict:
/// `thiserror`, `quick-error`, `error-ex@1.3.4`, `connect_timeout`. Measured
/// 2026-10-04: `cargo tree` cut in the middle rescued nine `thiserror` /
/// `quick-error` lines as its "errors". A class name (`TypeError`,
/// `NullPointerException`) starts its keyword with a capital and an error
/// code (`ERROR_FILE_NOT_FOUND`) is upper case: both stay verdicts.
fn inside_a_name(line: &str, at: usize, len: usize) -> bool {
    let b = line.as_bytes();
    if !b[at].is_ascii_lowercase() {
        return false;
    }
    let before = at.checked_sub(1).map(|i| b[i]);
    let after = b.get(at + len).copied();
    matches!(before, Some(c) if c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
        || matches!(after, Some(b'-' | b'_' | b'@'))
}

/// Collapse runs of identical lines into `<line>  (xN)`.
pub fn dedup_lines(s: &str) -> String {
    let mut out = String::new();
    let mut prev: Option<&str> = None;
    let mut count = 0usize;
    let flush = |out: &mut String, line: &str, count: usize| {
        if count == 0 {
            return;
        }
        out.push_str(line);
        if count > 1 {
            let _ = write!(out, "  (x{count})");
        }
        out.push('\n');
    };
    for line in s.lines() {
        match prev {
            Some(p) if p == line => count += 1,
            Some(p) => {
                flush(&mut out, p, count);
                prev = Some(line);
                count = 1;
            }
            None => {
                prev = Some(line);
                count = 1;
            }
        }
    }
    if let Some(p) = prev {
        flush(&mut out, p, count);
    }
    out.trim_end().to_string()
}

// **A fold that costs a banner must gain more than its banner.**
//
// Written once because it was written twice. `template_fold::fold_run_if_it_pays`
// carried the rule — folded + legend must fit under 90 % of the original — and
// `searchout` wrote a second, PARTIAL one: it checked that a repeated
// line gives back bytes, and never that the banner announcing the fold was
// earned. MEASURED while writing it: a 20-byte line repeated twice gives back
// 10 bytes, the banner costs 95, and the output GROWS by 85.
//
// The 10 % margin is not a comfort setting: a fold that gives back 2 % changes
// the shape of the output for nothing, and a changed shape is a cost the
// bytes do not measure.

/// Is the fold worth delivering? `legend` is what the announcement will cost on top
/// of `folded` — zero if the fold already announces itself in the measured body.
pub fn pays(original: usize, folded: usize, legend: usize) -> bool {
    (folded + legend) * 10 <= original * 9
}
