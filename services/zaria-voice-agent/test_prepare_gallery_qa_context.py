"""Verify the package cannot silently include credentials or unrelated code."""
from hashlib import sha256
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from prepare_gallery_qa_context import prepare, SOURCES


class ContextTest(unittest.TestCase):
    def fake_source(self, root):
        source = Path(root) / "service"
        source.mkdir()
        for name in SOURCES:
            (source / name).write_bytes(("fixture:" + name).encode())
        for name in (".env", ".env.staging", "livekit.toml", "agent.py", "test_gallery_worker.py", "credentials.json"):
            (source / name).write_text("must never leave fixture source")
        return source

    def test_exact_allowlist_and_hashes(self):
        with TemporaryDirectory() as root:
            src = self.fake_source(root)
            dest = Path(root) / "context"
            result = prepare(src, dest)
            self.assertEqual(set(p.name for p in dest.iterdir()),
                set(SOURCES.values()) | {".dockerignore", "source-manifest.json"})
            self.assertEqual(json.loads((dest / "source-manifest.json").read_text()), result)
            self.assertEqual(result, {name:sha256((dest/name).read_bytes()).hexdigest()
                                      for name in SOURCES.values()})
            ignore = (dest / ".dockerignore").read_text().splitlines()
            self.assertEqual(ignore[0], "**")
            self.assertEqual(set(ignore[1:]), {"!"+p.name for p in dest.iterdir()})
            with self.assertRaises(ValueError):
                prepare(src, dest)
            self.assertEqual((dest / "gallery_worker.py").read_bytes(), b"fixture:gallery_worker.py")

    def test_missing_source_never_creates_output(self):
        with TemporaryDirectory() as root:
            src = self.fake_source(root)
            (src / "dialogue.py").unlink()
            dest = Path(root) / "context"
            with self.assertRaises(ValueError):
                prepare(src, dest)
            self.assertFalse(dest.exists())

    def test_source_symlink_rejected(self):
        with TemporaryDirectory() as root:
            src = self.fake_source(root)
            (src / "gallery_worker.py").unlink()
            (src / "gallery_worker.py").symlink_to(src / ".env")
            dest = Path(root) / "context"
            with self.assertRaises(ValueError):
                prepare(src, dest)
            self.assertFalse(dest.exists())

    def test_existing_output_symlink_rejected(self):
        with TemporaryDirectory() as root:
            src = self.fake_source(root)
            dest = Path(root) / "context"
            dest.symlink_to(src, target_is_directory=True)
            with self.assertRaises(ValueError):
                prepare(src, dest)
            self.assertTrue(dest.is_symlink())


if __name__ == "__main__":
    unittest.main()
