//! One synchronous call per WASM instance. References expire on the next call.
use std::cell::RefCell;
thread_local! {
 static BUFFER:RefCell<Vec<u8>>=const{ RefCell::new(Vec::new()) };
}
#[unsafe(no_mangle)]
pub extern "C" fn prepare(len: usize) -> *mut u8 {
    if len > super::MAX_REQUEST {
        return std::ptr::null_mut();
    }
    BUFFER.with_borrow_mut(|buf| {
        buf.resize(len, 0);
        buf.as_mut_ptr()
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn execute() -> usize {
    BUFFER.with_borrow_mut(|buf| {
        *buf = super::dispatch(buf);
        buf.len()
    })
}
#[unsafe(no_mangle)]
pub extern "C" fn output() -> *const u8 {
    BUFFER.with_borrow(|buf| buf.as_ptr())
}
