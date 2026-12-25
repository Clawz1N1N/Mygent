#!/usr/bin/env bash
# Manual distribution inputs. Each target uses the locked Rune graph.
set -euo pipefail
cd "$(dirname "$0")/.."
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$PWD/target/rune}"
manifest=apps/rune/Cargo.toml
version=1.99.1
install_targets() {
  rustup toolchain install "$version" --profile minimal
  rustup target add --toolchain "$version" "$@"
}
compile_ui() {
  cargo "+$version" build --locked --manifest-path "$manifest" --lib --release --target "$1"
}
case "${1:-}" in
  pages)
    install_targets wasm32-unknown-unknown
    compile_ui wasm32-unknown-unknown
    bindgen=$(python3 -c 'import tomllib; print(next(p["version"] for p in tomllib.load(open("apps/rune/Cargo.lock","rb"))["package"] if p["name"]=="wasm-bindgen"))')
    cargo "+$version" install wasm-bindgen-cli --version "=$bindgen" --locked --root "$CARGO_TARGET_DIR/wasm-tools"
    "$CARGO_TARGET_DIR/wasm-tools/bin/wasm-bindgen" --target web --no-typescript --out-dir apps/web \
      "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/mygent_ui.wasm"
    ;;
  ios)
    export IPHONEOS_DEPLOYMENT_TARGET=18.0
    install_targets aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios
    for target in aarch64-apple-ios aarch64-apple-ios-sim x86_64-apple-ios; do
      compile_ui "$target"
    done
    root=apps/ios/Rune
    mkdir -p "$root/iphoneos/Release" "$root/iphonesimulator/Debug"
    cp "$CARGO_TARGET_DIR/aarch64-apple-ios/release/libmygent_ui.a" "$root/iphoneos/Release/"
    xcrun lipo -create "$CARGO_TARGET_DIR/aarch64-apple-ios-sim/release/libmygent_ui.a" \
      "$CARGO_TARGET_DIR/x86_64-apple-ios/release/libmygent_ui.a" -output "$root/iphonesimulator/Debug/libmygent_ui.a"
    ;;
  android)
    : "${ANDROID_HOME:?Android SDK required}" "${ANDROID_NDK_HOME:?Android NDK required}" "${MYGENT_RUNE_ANDROID:?Missing output path}"
    out=$MYGENT_RUNE_ANDROID
    install_targets aarch64-linux-android x86_64-linux-android
    minimum=$(python3 -c 'import xml.etree.ElementTree as ET; print(ET.parse("apps/android/AndroidManifest.xml").find("uses-sdk").attrib["{http://schemas.android.com/apk/res/android}minSdkVersion"])')
    bin="$ANDROID_NDK_HOME/toolchains/llvm/prebuilt/linux-x86_64/bin"
    for arch in aarch64 x86_64; do
      abi=x86_64
      if [[ $arch == aarch64 ]]; then abi=arm64-v8a; fi
      target="$arch-linux-android"
      prefix="${arch}_linux_android"
      cc="$bin/${target}${minimum}-clang"
      export "CC_$prefix=$cc" "CXX_$prefix=$cc++" "AR_$prefix=$bin/llvm-ar"
      export "CARGO_TARGET_${prefix^^}_LINKER=$cc"
      compile_ui "$target"
      mkdir -p "$out/$abi"
      cp "$CARGO_TARGET_DIR/$target/release/libmygent_ui.so" "$out/$abi/"
    done
    # Resolve the Kotlin sources from the exact checkout used by Cargo.
    rune=$(cargo "+$version" metadata --locked --manifest-path "$manifest" --format-version 1 --filter-platform aarch64-linux-android |
      python3 -c 'import json,sys,pathlib; p,=[p for p in json.load(sys.stdin)["packages"] if p["name"]=="rune"];print(pathlib.Path(p["manifest_path"]).parent)')
    archive="$out/compiler.zip"
    curl -fsSL --proto '=https' --proto-redir '=https' --retry 3 \
      https://github.com/JetBrains/kotlin/releases/download/v2.2.21/kotlin-compiler-2.2.21.zip -o "$archive"
    echo "a623871f1cd9c938946948b70ef9170879f0758043885bbd30c32f024e511714  $archive" | sha256sum -c -
    unzip -qo "$archive" -d "$out"
    "$out/kotlinc/bin/kotlinc" "$rune/android/src/main/java/dev/rune/"*.kt \
      -jvm-target 17 -classpath "$ANDROID_HOME/platforms/android-36/android.jar" -d "$out/rune-android.jar"
    cp "$out/kotlinc/lib/kotlin-stdlib.jar" "$out/"
    ;;
  *) echo 'Expected pages, ios or android' >&2; exit 2 ;;
esac
