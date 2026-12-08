import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import build


class BuildTest(unittest.TestCase):
    def setUp(self):
        self.d = Path(tempfile.mkdtemp())
        self.a = self.d / "a.py"
        self.b = self.d / "b.py"
        self.a.write_text("A")
        self.b.write_text("B")

    def h(self, paths, extra=""):
        return build.input_hash(paths, extra, root=self.d)

    def test_hash_stable_and_order_independent(self):
        self.assertEqual(self.h([self.a, self.b]), self.h([self.b, self.a]))
        self.assertRegex(self.h([self.a]), r"^[0-9a-f]{64}$")

    def test_hash_changes_with_content_or_extra(self):
        base = self.h([self.a, self.b])
        self.b.write_text("C")
        self.assertNotEqual(base, self.h([self.a, self.b]))
        self.assertNotEqual(self.h([self.a], "x"), self.h([self.a], "y"))

    def test_hash_ignores_tests_and_cache(self):
        base = self.h([self.a, self.b])
        (self.d / "test_x.py").write_text("t")
        (self.d / "__pycache__").mkdir()
        (self.d / "__pycache__" / "x.pyc").write_bytes(b"1")
        extra = [self.d / "test_x.py", self.d / "__pycache__" / "x.pyc"]
        self.assertEqual(base, self.h([self.a, self.b, *extra]))

    def test_tfvars_shape(self):
        out = build.tfvars(zips=False)
        self.assertEqual(set(out["packages"]), set(build.PACKAGES))
        self.assertEqual(set(out["images"]), set(build.IMAGES))
        for p in out["packages"].values():
            self.assertTrue(p["zip"].startswith("../build/"))
            self.assertEqual(len(p["hash"]), 64)
        json.dumps(out)

    def test_images_skip_when_tag_exists(self):
        ecr = mock.Mock()  # describe_images 가 예외 없이 돌아오면 이미 있는 태그
        with mock.patch.object(build.subprocess, "run") as run:
            build.push_image("crawler", "abc", ecr=ecr)
        run.assert_not_called()


if __name__ == "__main__":
    unittest.main()
