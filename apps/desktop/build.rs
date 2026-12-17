fn main() {
    println!("cargo::rerun-if-changed=shell");
    println!("cargo::rerun-if-changed=../web");
}
