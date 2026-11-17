import hashlib
import json
from pathlib import Path
import stat
import sys


REVISION = "5d14406844143538cd8f8851d2d8a67c1fe443e5"
ORIGINAL_SHA256 = "c3961ac379e51bb4a5eaf958c247b1e3a6298361d90579fe51ac38b6f09c98f6"
PATCHED_SHA256 = "1c9a20098d289f543ff9c5646bbd64e416775a4a17e7446945f8bb1d09687784"
OLD = b"""                for y in rows..<newRows {
                    if lines.count < newRows + yBase {
                        if yBase > 0 && lines.count <= yBase + y + addToY + 1 {"""
NEW = """                // The cursor row preserves blank space below it when the viewport grows.
                // 视口增高时，使用真实光标行以保留光标下方的空白区域。
                for _ in rows..<newRows {
                    if lines.count < newRows + yBase {
                        if yBase > 0 && lines.count <= yBase + self.y + addToY + 1 {""".encode("utf-8")


def apply_patch(repository: Path, scratch: Path) -> str:
    pins = json.loads((repository / "macos/Package.resolved").read_text())["pins"]
    pin = next(pin for pin in pins if pin["identity"] == "swiftterm")
    if pin["state"] != {"revision": REVISION, "version": "1.20.0"}:
        raise ValueError("Review the resize patch before changing the pinned SwiftTerm version")
    checkouts = scratch / "checkouts"
    matches = [path for path in checkouts.iterdir() if path.name.lower() == "swiftterm"]
    if len(matches) != 1:
        raise ValueError("Expected exactly one resolved SwiftTerm checkout")
    checkout = matches[0]
    target = checkout / "Sources/SwiftTerm/Buffer.swift"
    if checkout.is_symlink() or not target.resolve().is_relative_to(checkout.resolve()):
        raise ValueError("SwiftTerm resize source redirects outside the resolved checkout")
    source = target.read_bytes()
    digest = hashlib.sha256(source).hexdigest()
    if digest == PATCHED_SHA256:
        return "already patched"
    if digest != ORIGINAL_SHA256:
        raise ValueError("Unexpected SwiftTerm resize source; refusing to overwrite local changes")
    if source.count(OLD) != 1:
        raise ValueError("Unexpected SwiftTerm resize patch context")
    replacement = source.replace(OLD, NEW)
    if hashlib.sha256(replacement).hexdigest() != PATCHED_SHA256:
        raise ValueError("Unexpected SwiftTerm resize patch digest")
    mode = stat.S_IMODE(target.stat().st_mode)
    try:
        target.chmod(mode | stat.S_IWUSR)
        target.write_bytes(replacement)
    finally:
        target.chmod(mode)
    return "patched"


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 scripts/swiftterm-resize-patch.py SWIFTPM_SCRATCH_PATH")
    print("SwiftTerm resize cursor:", apply_patch(Path(__file__).resolve().parent.parent, Path(sys.argv[1])))
