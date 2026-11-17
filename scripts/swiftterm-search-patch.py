import hashlib
import json
from pathlib import Path
import stat
import sys


REVISION = "5d14406844143538cd8f8851d2d8a67c1fe443e5"
ORIGINAL_SHA256 = "b5af5ee373839691bf1abf7ef22295fcb076842b08bbbabb52f90ab8a11abe4a"
PATCHED_SHA256 = "2de2689bdc5a4b69ab47bc9c7f5bf7758ab743d9d62e9428ede97c46570e914b"


def apply_patch(repository: Path, scratch: Path) -> str:
    pins = json.loads((repository / "macos/Package.resolved").read_text())["pins"]
    pin = next(pin for pin in pins if pin["identity"] == "swiftterm")
    if pin["state"] != {"revision": REVISION, "version": "1.20.0"}:
        raise ValueError("Review the search patch before changing the pinned SwiftTerm version")
    checkouts = scratch / "checkouts"
    matches = [path for path in checkouts.iterdir() if path.name.lower() == "swiftterm"]
    if len(matches) != 1:
        raise ValueError("Expected exactly one resolved SwiftTerm checkout")
    target = matches[0] / "Sources/SwiftTerm/SearchLineCache.swift"
    if not target.resolve().is_relative_to(checkouts.resolve()):
        raise ValueError("SwiftTerm search source redirects outside the resolved checkouts")
    replacement = (repository / "vendor/swiftterm-search-wrap/SearchLineCache.swift").read_bytes()
    if hashlib.sha256(replacement).hexdigest() != PATCHED_SHA256:
        raise ValueError("Unexpected vendored SwiftTerm search patch digest")
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    if digest == PATCHED_SHA256:
        return "already patched"
    if digest != ORIGINAL_SHA256:
        raise ValueError("Unexpected SwiftTerm search source; refusing to overwrite local changes")
    mode = stat.S_IMODE(target.stat().st_mode)
    try:
        target.chmod(mode | stat.S_IWUSR)
        target.write_bytes(replacement)
    finally:
        target.chmod(mode)
    return "patched"


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("Usage: python3 scripts/swiftterm-search-patch.py SWIFTPM_SCRATCH_PATH")
    print("SwiftTerm wrapped Unicode search:", apply_patch(Path(__file__).resolve().parent.parent, Path(sys.argv[1])))
