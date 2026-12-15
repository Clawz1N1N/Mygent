//! Portable Mygent ABI v1. Data starts above the Rust stack and static data.
#![no_std]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo<'_>) -> ! { core::arch::wasm32::unreachable() }
#[unsafe(no_mangle)]
pub extern "C" fn transform(len: u32) -> u32 {
    if len > 65536 {return 0}
    // SAFETY: ABI reserves page 31 for the exclusive message in a 32-page memory.
    let buf = unsafe { core::slice::from_raw_parts_mut((31 * 65536) as *mut u8, len as usize) };
    buf.make_ascii_uppercase();
    len
}
