import hashlib
import importlib.util
import json
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch


REPOSITORY = Path(__file__).resolve().parent.parent
SPEC = importlib.util.spec_from_file_location("resize_patch", REPOSITORY / "scripts/swiftterm-resize-patch.py")
PATCH = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PATCH)


class SwiftTermResizePatchTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.repository = self.root / "repo"
        (self.repository / "macos").mkdir(parents=True)
        self.pin = self.repository / "macos/Package.resolved"
        self.pin.write_bytes((REPOSITORY / "macos/Package.resolved").read_bytes())
        self.scratch = self.root / "scratch"
        self.checkout = self.scratch / "checkouts/SwiftTerm"
        self.target = self.checkout / "Sources/SwiftTerm/Buffer.swift"
        self.target.parent.mkdir(parents=True)
        self.original = b"fixture before\n" + PATCH.OLD + b"\nfixture after\n"
        self.replacement = self.original.replace(PATCH.OLD, PATCH.NEW)
        self.target.write_bytes(self.original)
        for name, value in [("ORIGINAL_SHA256", self.original), ("PATCHED_SHA256", self.replacement)]:
            guard = patch.object(PATCH, name, hashlib.sha256(value).hexdigest())
            guard.start()
            self.addCleanup(guard.stop)

    def test_read_only_source_and_idempotence(self):
        self.target.chmod(0o444)
        self.assertEqual(PATCH.apply_patch(self.repository, self.scratch), "patched")
        self.assertEqual(stat.S_IMODE(self.target.stat().st_mode), 0o444)
        self.assertEqual(self.target.read_bytes(), self.replacement)
        self.assertEqual(PATCH.apply_patch(self.repository, self.scratch), "already patched")

    def test_unknown_changes_are_preserved(self):
        self.target.write_bytes(self.original + b"local edit")
        with self.assertRaisesRegex(ValueError, "refusing to overwrite"):
            PATCH.apply_patch(self.repository, self.scratch)
        self.assertEqual(self.target.read_bytes(), self.original + b"local edit")

    def test_pin_change_requires_review(self):
        pins = json.loads(self.pin.read_text())
        next(pin for pin in pins["pins"] if pin["identity"] == "swiftterm")["state"]["revision"] = "0" * 40
        self.pin.write_text(json.dumps(pins))
        with self.assertRaisesRegex(ValueError, "pinned SwiftTerm"):
            PATCH.apply_patch(self.repository, self.scratch)
        self.assertEqual(self.target.read_bytes(), self.original)

    def test_redirected_source_and_checkout_are_rejected(self):
        outside = self.root / "outside.swift"
        outside.write_bytes(self.original)
        self.target.unlink()
        self.target.symlink_to(outside)
        with self.assertRaisesRegex(ValueError, "outside the resolved checkout"):
            PATCH.apply_patch(self.repository, self.scratch)
        self.assertEqual(outside.read_bytes(), self.original)
        moved = self.root / "moved"
        self.checkout.rename(moved)
        self.checkout.symlink_to(moved, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "outside the resolved checkout"):
            PATCH.apply_patch(self.repository, self.scratch)

    def test_digest_or_context_failure_does_not_write(self):
        with patch.object(PATCH, "PATCHED_SHA256", "0" * 64):
            with self.assertRaisesRegex(ValueError, "patch digest"):
                PATCH.apply_patch(self.repository, self.scratch)
        with patch.object(PATCH, "OLD", b"missing context"):
            with self.assertRaisesRegex(ValueError, "patch context"):
                PATCH.apply_patch(self.repository, self.scratch)
        self.assertEqual(self.target.read_bytes(), self.original)

if __name__ == "__main__":
    unittest.main()
