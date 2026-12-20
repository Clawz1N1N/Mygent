//! Portable Tokenade adapter for Mygent isolated text-transform ABI 1.
mod fold;

// The ABI imports memory with minimum == maximum. Rust's standard Wasm
// allocator calls memory.grow even for its first allocation, so use an
// in-module, naturally aligned arena. A worker calls transform once and
// drops the entire instance. No shared memories or threads are permitted.
#[cfg(target_arch = "wasm32")]
mod heap {
    use std::alloc::{GlobalAlloc, Layout};
    use std::sync::atomic::{AtomicUsize, Ordering};

    const SIZE: usize = 1600 * 1024;
    static mut ARENA: [u8; SIZE] = [0; SIZE];
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    struct Local;

    #[global_allocator]
    static ALLOCATOR: Local = Local;

    unsafe impl GlobalAlloc for Local {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            let base = std::ptr::addr_of_mut!(ARENA).cast::<u8>();
            let start = NEXT.load(Ordering::Relaxed);
            let align = layout.align();
            let padding = base.wrapping_add(start).align_offset(align);
            let end = start.saturating_add(padding).saturating_add(layout.size());
            if end > SIZE {
                return std::ptr::null_mut();
            }
            NEXT.store(end, Ordering::Relaxed);
            base.wrapping_add(start + padding)
        }
        unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
            let start = ptr as usize - std::ptr::addr_of_mut!(ARENA) as usize;
            if start + layout.size() == NEXT.load(Ordering::Relaxed) {
                NEXT.store(start, Ordering::Relaxed);
            }
        }
    }
}

use std::fmt::Write;

fn compress(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut passed = 0;
    let mut plain = String::with_capacity(text.len() + 1);
    // Keep isolated test names. Long successful suites are recoverable
    // from the exact in-memory observation until this turn ends.
    let flush = |out: &mut String, plain: &mut String, passed: usize| {
        if passed >= 6 {
            let _ = writeln!(out, "[{passed} passing test lines]");
        } else if !plain.is_empty() {
            out.push_str(&fold::dedup_lines(plain));
            out.push('\n');
        }
        plain.clear();
    };
    for line in text.lines() {
        let lower = line.to_ascii_lowercase();
        let pass = fold::passing_test_verdict(line)
            && !fold::is_error_line(line)
            && !lower.contains("failed")
            && !lower.contains("error")
            && !lower.contains("warning")
            && !line.ends_with(" ... ignored");
        if pass != (passed > 0) {
            flush(&mut out, &mut plain, passed);
            passed = 0;
        }
        if pass {
            passed += 1;
        }
        plain.push_str(line);
        plain.push('\n');
    }
    flush(&mut out, &mut plain, passed);
    if fold::pays(text.len(), out.len(), 0) {
        out
    } else {
        text.into()
    }
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn transform(n: usize) -> usize {
    if n > 65536 {
        return 65537;
    }
    // Mygent reserves the final page of its fixed 32-page imported memory.
    // Rust-owned output remains below this page and never aliases the input.
    let ptr = (31 * 65536) as *mut u8;
    let input = unsafe { std::slice::from_raw_parts(ptr, n) };
    let Ok(text) = std::str::from_utf8(input) else { return n };
    let output = compress(text);
    if output.len() >= n {
        return n;
    }
    unsafe { std::ptr::copy(output.as_ptr(), ptr, output.len()) };
    output.len()
}

#[test]
fn preserve_failures_and_ignored_tests() {
    let data = format!(
        "{}test setup ... ignored\n--- FAIL: connect\n{}",
        "test loads config ... ok\n".repeat(22),
        "connected\n".repeat(100)
    );
    let folded = compress(&data);
    assert!(folded.contains("22 passing"));
    assert!(folded.contains("ignored"));
    assert!(folded.contains("--- FAIL: connect"));
    assert!(folded.contains("connected  (x100)"));
    assert_eq!(compress("abc\n"), "abc\n");
}
