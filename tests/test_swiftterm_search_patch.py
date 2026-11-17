import importlib.util
import json
from pathlib import Path
import tempfile
import stat
import unittest


REPOSITORY = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location("search_patch", REPOSITORY / "scripts/swiftterm-search-patch.py")
PATCH = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PATCH)


class SwiftTermSearchPatchTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.repository = self.root / "repo"
        (self.repository / "macos").mkdir(parents=True)
        (self.repository / "vendor/swiftterm-search-wrap").mkdir(parents=True)
        self.pin = self.repository / "macos/Package.resolved"
        self.pin.write_text((REPOSITORY / "macos/Package.resolved").read_text())
        self.replacement = self.repository / "vendor/swiftterm-search-wrap/SearchLineCache.swift"
        self.replacement.write_bytes((REPOSITORY / "vendor/swiftterm-search-wrap/SearchLineCache.swift").read_bytes())
        self.scratch = self.root / "scratch"
        self.target = self.scratch / "checkouts/SwiftTerm/Sources/SwiftTerm/SearchLineCache.swift"
        self.target.parent.mkdir(parents=True)
        self.original = self.replacement.read_bytes().replace(b"lastCell.width == 1", b"lastCell.width <= 1")
        self.target.write_bytes(self.original)

    def test_original_and_already_patched_sources(self):
        self.target.chmod(0o444)
        self.assertEqual(PATCH.apply_patch(self.repository, self.scratch), "patched")
        self.assertEqual(stat.S_IMODE(self.target.stat().st_mode), 0o444)
        self.assertEqual(self.target.read_bytes(), self.replacement.read_bytes())
        self.assertEqual(PATCH.apply_patch(self.repository, self.scratch), "already patched")

    def test_unknown_source_is_preserved(self):
        self.target.write_bytes(self.original + b"\nlocal edit\n")
        before = self.target.read_bytes()
        with self.assertRaisesRegex(ValueError, "refusing to overwrite"):
            PATCH.apply_patch(self.repository, self.scratch)
        self.assertEqual(self.target.read_bytes(), before)

    def test_changed_pin_requires_explicit_patch_review(self):
        pins = json.loads(self.pin.read_text())
        next(pin for pin in pins["pins"] if pin["identity"] == "swiftterm")["state"]["version"] = "1.20.1"
        self.pin.write_text(json.dumps(pins))
        with self.assertRaisesRegex(ValueError, "pinned SwiftTerm"):
            PATCH.apply_patch(self.repository, self.scratch)
        self.assertEqual(self.target.read_bytes(), self.original)

    def test_redirect_and_changed_replacement_are_rejected(self):
        self.replacement.write_bytes(self.replacement.read_bytes() + b"\n")
        with self.assertRaisesRegex(ValueError, "patch digest"):
            PATCH.apply_patch(self.repository, self.scratch)
        outside = self.root / "outside.swift"
        outside.write_bytes(self.original)
        self.target.unlink()
        self.target.symlink_to(outside)
        with self.assertRaisesRegex(ValueError, "outside the resolved checkouts"):
            PATCH.apply_patch(self.repository, self.scratch)
        self.assertEqual(outside.read_bytes(), self.original)


if __name__ == "__main__":
    unittest.main()
