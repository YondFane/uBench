#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
test "$(uname -s)" = Darwin
native_configuration=debug
native_cargo_profile=dev
native_test_evidence=macos/.build/evidence
native_swift_flags=(--scratch-path "$PWD/macos/.build")
native_swift_root="$PWD/macos/.build"
case "${1:-qa}" in
  qa) ;;
  personal)
    export MACOSX_DEPLOYMENT_TARGET=14.0
    native_configuration=release
    native_cargo_profile=release
    native_test_evidence=macos/.build/personal-packages
    native_swift_root="$PWD/macos/.build/personal-build"
    native_swift_flags=(--scratch-path "$PWD/macos/.build/personal-build" -Xswiftc -DUTERM_PERSONAL)
    ;;
  *) printf 'Usage: %s [qa|personal]\n' "$0" >&2; exit 2 ;;
esac
mkdir -p "$native_test_evidence"
cp shared/fixtures/terminal-macos-resize.json "$native_test_evidence/terminal-macos-resize-fixture.json"
cp shared/fixtures/terminal-macos-mixed-grid.json "$native_test_evidence/terminal-macos-mixed-grid-fixture.json"
cp shared/fixtures/terminal-macos-ssh-replay.json "$native_test_evidence/terminal-macos-ssh-replay-fixture.json"
cp shared/fixtures/terminal-macos-growth-cursor.json "$native_test_evidence/terminal-macos-growth-cursor-fixture.json"
cargo build --locked --manifest-path crates/uterm-ffi/Cargo.toml --profile "$native_cargo_profile"
native_rust_target="${CARGO_TARGET_DIR:-$PWD/crates/uterm-ffi/target}"
swift package --force-resolved-versions --package-path macos --scratch-path "$native_swift_root" resolve
python3 scripts/swiftterm-search-patch.py "$native_swift_root"
python3 scripts/swiftterm-resize-patch.py "$native_swift_root"
swift test --force-resolved-versions --package-path macos --configuration "$native_configuration" "${native_swift_flags[@]}" -Xlinker "$native_rust_target/$native_configuration/libuterm_ffi.a" -Xlinker -framework -Xlinker Security -Xlinker -framework -Xlinker SystemConfiguration
