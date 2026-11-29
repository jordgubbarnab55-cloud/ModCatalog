"""covers.py (cover normalization) and its use in build.py.

The encoder is faked everywhere except `TestRealEncoder`, which runs only
when ImageMagick with WebP support is on PATH.

Run: python -m unittest discover -s tests
"""

import base64
import contextlib
import hashlib
import io
import json
import os
import random
import struct
import tempfile
import types
import unittest
import zlib

import build
import covers
import trailer
from test_build import Base, ENCODER, OWNER, REPO, S, fake_toc, make_package, webp_of

PNG = b"\x89PNG\r\n\x1a\n" + b"png-body"
JPEG = b"\xff\xd8\xff" + b"jpeg-body"
GIF = b"GIF89a" + b"gif-body"
BMP = b"BM" + bytes(12) + struct.pack("<I", 40) + bytes(40)


def chunk(fourcc: bytes, payload: bytes) -> bytes:
    return fourcc + struct.pack("<I", len(payload)) + payload + (b"\0" if len(payload) & 1 else b"")


def riff(*chunks: bytes) -> bytes:
    body = b"WEBP" + b"".join(chunks)
    return b"RIFF" + struct.pack("<I", len(body)) + body


def vp8_header(w: int = 4, h: int = 3) -> bytes:
    """A VP8 key-frame header: frame tag, start code, 14-bit width and height."""
    return bytes((0, 0, 0, 0x9D, 0x01, 0x2A)) + w.to_bytes(2, "little") + h.to_bytes(2, "little")


def still_webp(size: int = 32, w: int = 4, h: int = 3) -> bytes:
    return riff(chunk(b"VP8 ", vp8_header(w, h) + bytes(size)))


def vp8x(flags: int, w: int = 4, h: int = 3) -> bytes:
    return chunk(b"VP8X", bytes([flags, 0, 0, 0]) + (w - 1).to_bytes(3, "little") + (h - 1).to_bytes(3, "little"))


def anmf(frames: bytes, x: int = 0, y: int = 0, w: int = 4, h: int = 3) -> bytes:
    head = (x // 2).to_bytes(3, "little") + (y // 2).to_bytes(3, "little") + (w - 1).to_bytes(3, "little") \
        + (h - 1).to_bytes(3, "little") + bytes(3) + b"\0"
    return chunk(b"ANMF", head + frames)


def animated_webp(first: bytes, **frame_kw) -> bytes:
    second = chunk(b"VP8 ", b"second-frame!")
    return riff(vp8x(0x12), chunk(b"ANIM", bytes(6)), anmf(first, **frame_kw), anmf(second))


class SizedEncoder:
    """Returns a still WebP whose size is looked up by (quality, scale)."""

    def __init__(self, size_of):
        self.size_of = size_of
        self.calls = []

    def encode(self, data, fmt, quality, scale):
        self.calls.append((fmt, quality, scale))
        return still_webp(self.size_of(quality, scale))


class TestSniff(unittest.TestCase):
    def test_formats_by_magic(self):
        self.assertEqual(covers.sniff_format(PNG), "png")
        self.assertEqual(covers.sniff_format(JPEG), "jpeg")
        self.assertEqual(covers.sniff_format(GIF), "gif")
        self.assertEqual(covers.sniff_format(b"GIF87a" + b"x"), "gif")
        self.assertEqual(covers.sniff_format(still_webp()), "webp")
        self.assertEqual(covers.sniff_format(BMP), "bmp")

    def test_everything_else_is_unknown(self):
        for data in (b"", b"BM", b"BM" + bytes(40), b"RIFF" + bytes(4) + b"WAVE", b"<svg/>", b"%PDF-1.4"):
            with self.subTest(data=data[:8]):
                self.assertIsNone(covers.sniff_format(data))

    def test_static_webp_structure(self):
        self.assertTrue(covers.is_static_webp(still_webp()))
        self.assertTrue(covers.is_static_webp(riff(vp8x(0x10), chunk(b"ALPH", b"a"), chunk(b"VP8 ", b"abc"))))
        self.assertFalse(covers.is_static_webp(riff(vp8x(0x12), chunk(b"VP8 ", b"abc"))))  # animation flag
        self.assertFalse(covers.is_static_webp(animated_webp(chunk(b"VP8 ", b"abc"))))
        self.assertFalse(covers.is_static_webp(still_webp()[:-3]))  # truncated
        self.assertFalse(covers.is_static_webp(still_webp() + b"x"))  # trailing bytes
        self.assertFalse(covers.is_static_webp(riff(chunk(b"EXIF", b"abc"))))  # no image chunk
        self.assertFalse(covers.is_static_webp(PNG))


class TestFirstFrame(unittest.TestCase):
    def test_static_webp_is_unchanged(self):
        data = still_webp()
        self.assertEqual(covers.webp_first_frame(data), data)

    def test_animation_becomes_its_first_frame(self):
        frame = chunk(b"VP8 ", b"first-frame-bits")
        out = covers.webp_first_frame(animated_webp(frame))
        self.assertEqual(out, riff(frame))
        self.assertTrue(covers.is_static_webp(out))

    def test_alpha_frame_gets_a_vp8x_header(self):
        frames = chunk(b"ALPH", b"alpha") + chunk(b"VP8 ", b"bits")
        out = covers.webp_first_frame(animated_webp(frames))
        self.assertEqual(out, riff(vp8x(0x10), frames))
        self.assertTrue(covers.is_static_webp(out))

    def test_a_frame_that_does_not_cover_the_canvas_is_refused(self):
        with self.assertRaises(covers.CoverError) as cm:
            covers.webp_first_frame(animated_webp(chunk(b"VP8 ", b"bits"), x=2, w=2))
        self.assertEqual(cm.exception.kind, "undecodable")

    def test_animation_without_frames_or_bitstream_is_refused(self):
        for data in (riff(vp8x(0x12), chunk(b"ANIM", bytes(6))),
                     riff(vp8x(0x12), chunk(b"ANIM", bytes(6)), anmf(chunk(b"EXIF", b"x")))):
            with self.subTest():
                with self.assertRaises(covers.CoverError):
                    covers.webp_first_frame(data)


class TestNormalize(unittest.TestCase):
    def test_a_small_static_webp_is_kept_byte_for_byte(self):
        data = still_webp(1000)
        enc = SizedEncoder(lambda q, s: 1)
        self.assertEqual(covers.normalize(data, enc), data)
        self.assertEqual(enc.calls, [])

    def test_a_small_webp_over_the_edge_limit_is_re_encoded(self):
        data = still_webp(1000, w=covers.MAX_EDGE + 1, h=10)
        enc = SizedEncoder(lambda q, s: 100)
        out = covers.normalize(data, enc)
        self.assertNotEqual(out, data)
        self.assertEqual(enc.calls, [("webp", covers.QUALITIES[0], 100)])

    def test_a_webp_at_the_edge_limit_is_kept(self):
        data = still_webp(1000, w=covers.MAX_EDGE, h=covers.MAX_EDGE)
        self.assertEqual(covers.normalize(data, SizedEncoder(lambda q, s: 1)), data)

    def test_webp_dimensions(self):
        self.assertEqual(covers.webp_dimensions(still_webp(w=640, h=480)), (640, 480))
        self.assertEqual(covers.webp_dimensions(riff(vp8x(0x10, 2000, 1000), chunk(b"VP8 ", b"abc"))), (2000, 1000))
        bits = (300 - 1) | ((200 - 1) << 14)
        self.assertEqual(covers.webp_dimensions(riff(chunk(b"VP8L", b"/" + bits.to_bytes(4, "little")))), (300, 200))
        self.assertIsNone(covers.webp_dimensions(riff(chunk(b"VP8 ", bytes(12)))))
        self.assertIsNone(covers.webp_dimensions(PNG))

    def test_first_attempt_is_the_top_quality_at_full_size(self):
        enc = SizedEncoder(lambda q, s: 100)
        out = covers.normalize(PNG, enc)
        self.assertEqual(enc.calls, [("png", 85, 100)])
        self.assertEqual(len(out), len(still_webp(100)))

    def test_quality_steps_down_before_the_size_does(self):
        # fits only at quality 65 and 50 percent
        enc = SizedEncoder(lambda q, s: 100 if (s <= 50 and q <= 65) else covers.MAX_BYTES + 1)
        covers.normalize(JPEG, enc)
        want = [("jpeg", q, 100) for q in (85, 75, 65, 55, 45, 35)] \
            + [("jpeg", q, 75) for q in (85, 75, 65, 55, 45, 35)] \
            + [("jpeg", q, 50) for q in (85, 75, 65)]
        self.assertEqual(enc.calls, want)

    def test_the_limit_is_inclusive(self):
        enc = SizedEncoder(lambda q, s: covers.MAX_BYTES - len(still_webp(0)))
        out = covers.normalize(GIF, enc)
        self.assertEqual(len(out), covers.MAX_BYTES)
        self.assertEqual(len(enc.calls), 1)

    def test_nothing_fitting_is_too_large(self):
        enc = SizedEncoder(lambda q, s: covers.MAX_BYTES + 1000)
        with self.assertRaises(covers.CoverError) as cm:
            covers.normalize(BMP, enc)
        self.assertEqual(cm.exception.kind, "too_large")
        self.assertEqual(len(enc.calls), len(covers.QUALITIES) * len(covers.SCALES))

    def test_an_oversized_webp_is_re_encoded_as_webp(self):
        enc = SizedEncoder(lambda q, s: 100)
        covers.normalize(still_webp(covers.MAX_BYTES + 10), enc)
        self.assertEqual(enc.calls, [("webp", 85, 100)])

    def test_an_animated_webp_that_fits_becomes_its_first_frame_without_the_encoder(self):
        frame = chunk(b"VP8 ", vp8_header() + b"first")
        enc = SizedEncoder(lambda q, s: 1)
        self.assertEqual(covers.normalize(animated_webp(frame), enc), riff(frame))
        self.assertEqual(enc.calls, [])

    def test_an_oversized_animated_webp_reaches_the_encoder_as_its_first_frame(self):
        frame = chunk(b"VP8 ", bytes(covers.MAX_BYTES + 10))
        seen = []

        class Spy:
            def encode(self, data, fmt, quality, scale):
                seen.append((data, fmt))
                return still_webp(10)
        covers.normalize(animated_webp(frame), Spy())
        self.assertEqual(seen, [(riff(frame), "webp")])

    def test_unrecognized_input_never_reaches_the_encoder(self):
        enc = SizedEncoder(lambda q, s: 1)
        with self.assertRaises(covers.CoverError) as cm:
            covers.normalize(b"<svg/>", enc)
        self.assertEqual(cm.exception.kind, "unrecognized")
        self.assertEqual(enc.calls, [])

    def test_an_encoder_failure_is_passed_on(self):
        class Failing:
            def encode(self, *args):
                raise covers.CoverError("undecodable", "corrupt image data")
        with self.assertRaises(covers.CoverError) as cm:
            covers.normalize(PNG, Failing())
        self.assertEqual((cm.exception.kind, cm.exception.detail), ("undecodable", "corrupt image data"))

    def test_an_encoder_result_that_is_not_a_still_webp_is_refused(self):
        class Wrong:
            def encode(self, *args):
                return PNG
        with self.assertRaises(covers.CoverError) as cm:
            covers.normalize(PNG, Wrong())
        self.assertEqual(cm.exception.kind, "undecodable")


def completed(returncode=0, stdout=b"", stderr=b""):
    return types.SimpleNamespace(returncode=returncode, stdout=stdout, stderr=stderr)


FORMAT_LIST = b"   Format  Mode  Description\n  PNG* PNG rw-   Portable Network Graphics\n WEBP* WEBP rw+   WebP Image Format\n"


class TestImageMagick(unittest.TestCase):
    def fake_run(self, calls, *, version=b"Version: ImageMagick 6.9.12", formats=FORMAT_LIST, convert=None):
        def run(args, **kw):
            calls.append(args)
            if args[1:] == ["-version"]:
                return completed(stdout=version)
            if args[1:] == ["-list", "format"]:
                return completed(stdout=formats)
            if convert is not None:
                return convert(args)
            with open(args[-1].split(":", 1)[1], "wb") as f:
                f.write(still_webp(10))
            return completed()
        return run

    def make(self, calls, names=("magick", "convert"), **kw):
        return covers.ImageMagick(run=self.fake_run(calls, **kw),
                                  which=lambda n: f"/usr/bin/{n}" if n in names else None)

    def test_command_line(self):
        calls = []
        out = self.make(calls).encode(PNG, "png", 65, 50)
        self.assertEqual(out, still_webp(10))
        args = calls[-1]
        self.assertEqual(args[0], "/usr/bin/magick")
        src = args[len(covers.LIMITS) + 1]
        self.assertRegex(src, r"^png:.*in\[0\]$")
        tail = args[len(covers.LIMITS) + 2:]
        self.assertEqual(tail[:5], ["-auto-orient", "-resize", f"{covers.MAX_EDGE}x{covers.MAX_EDGE}>", "-resize", "50%"])
        self.assertIn("-strip", tail)
        self.assertEqual(tail[tail.index("-quality") + 1], "65")
        self.assertTrue(tail[-1].startswith("webp:"))
        self.assertEqual(args[1:1 + len(covers.LIMITS)], list(covers.LIMITS))

    def test_full_size_only_shrinks_to_the_edge_limit(self):
        calls = []
        self.make(calls).encode(JPEG, "jpeg", 85, 100)
        self.assertEqual(calls[-1].count("-resize"), 1)
        self.assertIn(f"{covers.MAX_EDGE}x{covers.MAX_EDGE}>", calls[-1])

    def test_no_status_variable_means_no_wait(self):
        slept = []
        enc = covers.ImageMagick(run=self.fake_run([]), which=lambda n: f"/usr/bin/{n}", env={}, sleep=slept.append)
        enc.command()
        self.assertEqual(slept, [])

    def test_waits_for_the_background_install(self):
        with tempfile.TemporaryDirectory() as td:
            status = os.path.join(td, "status")
            slept = []

            def sleep(seconds):
                slept.append(seconds)
                if len(slept) == 3:
                    with open(status, "w") as f:
                        f.write("ok")
            enc = covers.ImageMagick(run=self.fake_run([]), which=lambda n: f"/usr/bin/{n}",
                                     env={covers.STATUS_ENV: status}, sleep=sleep)
            self.assertEqual(enc.command(), "/usr/bin/magick")
            self.assertEqual(len(slept), 3)

    def test_a_failed_or_endless_install_is_unavailable(self):
        with tempfile.TemporaryDirectory() as td:
            status = os.path.join(td, "status")
            with open(status, "w") as f:
                f.write("fail")
            enc = covers.ImageMagick(run=self.fake_run([]), which=lambda n: f"/usr/bin/{n}",
                                     env={covers.STATUS_ENV: status}, sleep=lambda s: None)
            with self.assertRaisesRegex(covers.EncoderUnavailable, "install failed"):
                enc.command()
            enc = covers.ImageMagick(run=self.fake_run([]), which=lambda n: f"/usr/bin/{n}",
                                     env={covers.STATUS_ENV: os.path.join(td, "never")}, sleep=lambda s: None)
            with self.assertRaisesRegex(covers.EncoderUnavailable, "did not finish"):
                enc.command()

    def test_prefers_magick_and_falls_back_to_convert(self):
        calls = []
        self.assertEqual(self.make(calls).command(), "/usr/bin/magick")
        self.assertEqual(self.make([], names=("convert",)).command(), "/usr/bin/convert")

    def test_a_convert_that_is_not_imagemagick_is_skipped(self):
        enc = self.make([], names=("convert",), version=b"Converts a FAT volume to NTFS")
        with self.assertRaises(covers.EncoderUnavailable):
            enc.command()

    def test_missing_binary_and_missing_webp_support(self):
        with self.assertRaises(covers.EncoderUnavailable):
            self.make([], names=()).encode(PNG, "png", 85, 100)
        enc = self.make([], formats=b"  PNG* PNG rw-  Portable Network Graphics\n")
        self.assertFalse(enc.available())
        with self.assertRaises(covers.EncoderUnavailable):
            enc.command()

    def test_decode_failure_is_undecodable(self):
        enc = self.make([], convert=lambda args: completed(1, stderr=b"convert: corrupt image `in' @ error/png.c/x\nmore"))
        with self.assertRaises(covers.CoverError) as cm:
            enc.encode(PNG, "png", 85, 100)
        self.assertEqual(cm.exception.kind, "undecodable")
        self.assertIn("corrupt image", cm.exception.detail)
        self.assertNotIn("more", cm.exception.detail)

    def test_timeout_is_undecodable(self):
        import subprocess

        def hang(args):
            raise subprocess.TimeoutExpired(args, 1)
        with self.assertRaises(covers.CoverError):
            self.make([], convert=hang).encode(PNG, "png", 85, 100)


class TestConvertCover(unittest.TestCase):
    def test_result_is_a_webp_image_dict(self):
        out = build.convert_cover({"mime": "image/png", "data": PNG}, ENCODER)
        self.assertEqual(out, webp_of({"data": PNG}))
        trailer.validate_metadata({**{"title": "T", "author": "A", "description": "", "version": "1",
                                      "game_version": "", "guid": "3f2b8c1e-5a4d-4e6f-9b0a-1c2d3e4f5a6b",
                                      "identifier": "", "tags": []}, "image": out})

    def test_rejection_texts(self):
        cases = [(b"<svg/>", "not a PNG, JPEG, WebP, GIF or BMP"),
                 (PNG, "cannot be compressed to 150 KB"),
                 (JPEG, "could not be read (bad pixels)")]
        encoders = [ENCODER, SizedEncoder(lambda q, s: covers.MAX_BYTES + 1), None]

        class Failing:
            def encode(self, *args):
                raise covers.CoverError("undecodable", "bad pixels")
        encoders[2] = Failing()
        for (data, text), enc in zip(cases, encoders):
            with self.subTest(text=text):
                with self.assertRaises(build.PackageError) as cm:
                    build.convert_cover({"mime": "image/png", "data": data}, enc)
                self.assertIn(text, str(cm.exception))

    def test_a_missing_encoder_is_not_a_rejection(self):
        enc = covers.ImageMagick(which=lambda n: None)
        with self.assertRaises(covers.EncoderUnavailable):
            build.convert_cover({"mime": "image/png", "data": PNG}, enc)


class TestUploadImageCheck(unittest.TestCase):
    def parse(self, image):
        return build.parse_upload_metadata({"title": "T", "author": "A", "version": "1", "image": image})

    def b64(self, data):
        return base64.b64encode(data).decode("ascii")

    def test_common_formats_are_accepted(self):
        for mime, data in (("image/png", PNG), ("image/jpeg", JPEG), ("image/webp", still_webp()),
                           ("image/gif", GIF), ("image/bmp", BMP)):
            with self.subTest(mime=mime):
                self.assertEqual(self.parse({"mime": mime, "data": self.b64(data)})["image"],
                                 {"mime": mime, "data": data})

    def test_refusals(self):
        for mime, data, kind in (("image/gif", PNG, "ImageMimeMismatch"),
                                 ("image/webp", PNG, "ImageMimeMismatch"),
                                 ("image/png", b"", "ImageMimeMismatch"),
                                 ("image/svg+xml", b"<svg/>", "SchemaViolation"),
                                 ("image/png", PNG + bytes(trailer.MAX_IMAGE_BYTES), "ImageTooLarge")):
            with self.subTest(mime=mime, kind=kind):
                with self.assertRaises(build.PackageError) as cm:
                    self.parse({"mime": mime, "data": self.b64(data)})
                self.assertIn(kind, str(cm.exception))


class TestCoverPipeline(Base):
    def set_upload(self, uid, upload_id, metadata=None, utoc=None, payload=b"PAK"):
        self.client.create_release(build.INBOX_TAG, "inbox")
        d = self.client._release_dir(build.INBOX_TAG)
        files = [("mod.pak", payload), ("mod.ucas", b"UCAS"), ("mod.utoc", utoc or fake_toc())]
        manifest = {"files": [{"name": n, "sha256": hashlib.sha256(b).hexdigest(), "parts": 1} for n, b in files]}
        if metadata is not None:
            manifest["metadata"] = metadata
        for idx, (n, b) in enumerate(files):
            (d / f"{S(uid)}__{upload_id}__f{idx}__p0of1__{n}").write_bytes(b)
        (d / f"{S(uid)}__{upload_id}__manifest.json").write_bytes(json.dumps(manifest).encode("utf-8"))

    def rejection(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            summary = self.run_process()
        return summary, err.getvalue()

    def meta(self, version="1.0", **over):
        m = {"title": "Cool Mod", "author": "x", "description": "", "version": version, "game_version": "", "tags": []}
        m.update(over)
        return m

    def image(self, mime, data):
        return {"mime": mime, "data": base64.b64encode(data).decode("ascii")}

    def stored_image(self, name):
        return self.stored("111.CoolMod", name)[1]["image"]

    def test_every_uploaded_format_is_published_as_webp(self):
        for i, (mime, data) in enumerate((("image/gif", GIF), ("image/bmp", BMP), ("image/png", PNG),
                                          ("image/jpeg", JPEG))):
            with self.subTest(mime=mime):
                ident = f"{200 + i}"
                self.set_upload(ident, f"u{i}", self.meta(image=self.image(mime, data)), payload=f"P{i}".encode())
                self.assertEqual(self.run_process(), {"ok": 1, "rejected": 0})
                entry = self.catalog_mods()[f"{ident}.CoolMod"]
                want = webp_of({"data": data})["data"]
                self.assertTrue(entry["cover"].endswith(f"cover-{hashlib.sha256(want).hexdigest()[:8]}.webp"))
                image = self.stored(f"{ident}.CoolMod", "Cool-Mod-1.0.zip")[1]["image"]
                self.assertEqual(image, {"mime": "image/webp", "data": want})
                self.assertEqual(self.client.asset_bytes(build.mod_tag(f"{ident}.CoolMod"),
                                                         entry["cover"].rsplit("/", 1)[-1]), want)

    def test_a_package_cover_is_converted_in_zip_mode(self):
        make_package(self.root / "z.zip", title="Cool Mod", version="1.0",
                     image={"mime": "image/jpeg", "data": JPEG})
        self.to_inbox(self.root / "z.zip", "111")
        self.assertEqual(self.run_process(), {"ok": 1, "rejected": 0})
        self.assertEqual(self.stored_image("Cool-Mod-1.0.zip"), webp_of({"data": JPEG}))

    def test_an_unavailable_encoder_leaves_the_upload_in_the_inbox(self):
        self.processor.cover_encoder = covers.ImageMagick(which=lambda n: None)
        self.set_upload("111", "u1", self.meta(image=self.image("image/png", PNG)))
        before = self.inbox_names()
        with contextlib.redirect_stderr(io.StringIO()) as err:
            summary = self.run_process()
        self.assertEqual(summary, {"ok": 0, "rejected": 0})
        self.assertEqual(self.inbox_names(), before)
        self.assertEqual(self.processor.results, [])
        self.assertIn("left in the inbox", err.getvalue())

    def test_a_browser_converted_cover_never_needs_the_encoder(self):
        class Untouchable:
            def encode(self, *args):
                raise AssertionError("the encoder was called")
        self.processor.cover_encoder = Untouchable()
        cover = still_webp(500, w=800, h=600)
        self.set_upload("111", "u1", self.meta(image=self.image("image/webp", cover)))
        self.assertEqual(self.run_process(), {"ok": 1, "rejected": 0})
        self.assertEqual(self.stored_image("Cool-Mod-1.0.zip"), {"mime": "image/webp", "data": cover})

    def test_an_undecodable_cover_rejects_the_upload(self):
        class Failing:
            def encode(self, *args):
                raise covers.CoverError("undecodable", "corrupt image data")
        self.processor.cover_encoder = Failing()
        self.set_upload("111", "u1", self.meta(image=self.image("image/png", PNG)))
        summary, err = self.rejection()
        self.assertEqual(summary, {"ok": 0, "rejected": 1})
        self.assertIn("the cover image could not be read (corrupt image data)", err)
        self.assertEqual(self.inbox_names(), [])
        self.assertEqual(self.processor.results[0]["status"], "rejected")

    def test_an_update_keeping_a_legacy_png_cover_re_embeds_it_as_webp(self):
        legacy = {"mime": "image/png", "data": PNG}
        tag = build.mod_tag("111.CoolMod")
        self.client.create_release(tag, "Cool Mod")
        cover_path = self.root / "cover-legacy.png"
        cover_path.write_bytes(PNG)
        self.client.upload_asset(tag, cover_path, "cover-legacy.png")
        entry = {"id": "111.CoolMod", "cover": build.asset_url(OWNER, REPO, tag, "cover-legacy.png")}
        current = self.processor._current_cover(entry)
        self.assertEqual(current, legacy)
        update = {**build.parse_upload_metadata(self.meta("2.0")), "target": "111.CoolMod"}
        out = build.apply_metadata(fake_toc(), update, None, author="alice", identifier="111.CoolMod",
                                   fallback_cover=lambda: current, cover_encoder=ENCODER)
        self.assertEqual(trailer.read_trailer(out)["image"], webp_of(legacy))

    def test_an_update_keeping_a_webp_cover_republishes_the_same_bytes(self):
        self.set_upload("111", "u1", self.meta(image=self.image("image/png", PNG)))
        self.run_process()
        first = self.catalog_mods()["111.CoolMod"]["cover"]
        self.set_upload("111", "u2", self.meta("2.0", identifier="111.CoolMod"), payload=b"P2")

        class Exploding:
            def encode(self, *args):
                raise AssertionError("a static WebP within the limit must not be re-encoded")
        self.processor.cover_encoder = Exploding()
        self.assertEqual(self.run_process(), {"ok": 1, "rejected": 0})
        self.assertEqual(self.catalog_mods()["111.CoolMod"]["cover"], first)

    def test_legacy_names_still_map_to_mimes(self):
        self.assertEqual(build.cover_name({"mime": "image/webp", "data": b"x"})[1][-5:], ".webp")
        self.assertEqual(build.cover_name({"mime": "image/png", "data": b"x"})[1][-4:], ".png")
        self.assertEqual(build.cover_name({"mime": "image/jpeg", "data": b"x"})[1][-4:], ".jpg")


def png_noise(width: int, height: int, seed: int = 1) -> bytes:
    rng = random.Random(seed)
    raw = b"".join(b"\0" + rng.randbytes(width * 3) for _ in range(height))

    def png_chunk(kind, payload):
        return struct.pack(">I", len(payload)) + kind + payload + struct.pack(">I", zlib.crc32(kind + payload))
    return (b"\x89PNG\r\n\x1a\n"
            + png_chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + png_chunk(b"IDAT", zlib.compress(raw)) + png_chunk(b"IEND", b""))


def bmp_gradient(width: int, height: int) -> bytes:
    row = b"".join(bytes((x % 256, 7, (x * 3) % 256)) for x in range(width))
    row += bytes(-len(row) % 4)
    pixels = row * height
    header = b"BM" + struct.pack("<IHHI", 54 + len(pixels), 0, 0, 54)
    dib = struct.pack("<IiiHHIIiiII", 40, width, height, 1, 24, 0, len(pixels), 2835, 2835, 0, 0)
    return header + dib + pixels


@unittest.skipUnless(covers.ImageMagick().available(), "ImageMagick with WebP support is not on PATH")
class TestRealEncoder(unittest.TestCase):
    def test_incompressible_png_fits_the_limit_as_a_still_webp(self):
        out = covers.normalize(png_noise(900, 900), covers.ImageMagick())
        self.assertTrue(covers.is_static_webp(out))
        self.assertLessEqual(len(out), covers.MAX_BYTES)

    def test_bmp_is_converted(self):
        out = covers.normalize(bmp_gradient(64, 48), covers.ImageMagick())
        self.assertTrue(covers.is_static_webp(out))

    def test_garbage_with_a_valid_magic_is_undecodable(self):
        with self.assertRaises(covers.CoverError) as cm:
            covers.normalize(PNG, covers.ImageMagick())
        self.assertEqual(cm.exception.kind, "undecodable")

    def test_output_is_deterministic(self):
        data = png_noise(200, 200, seed=7)
        enc = covers.ImageMagick()
        self.assertEqual(covers.normalize(data, enc), covers.normalize(data, enc))


if __name__ == "__main__":
    unittest.main()
