"""Cover normalization: every published cover is a non-animated WebP of at
most `MAX_BYTES`, at most `MAX_EDGE` pixels on its longest edge.

The conversion is done by ImageMagick, an external program the runner
installs with apt (`.github/actions/install-image-encoder`); this module
imports only the standard library. `normalize` is the whole policy and takes
the encoder as an argument, so tests run it with a fake one.

Input is identified by its magic bytes, never by the declared mime or the
file name, and the sniffed format is handed to ImageMagick as an explicit
coder prefix (`png:`, `jpeg:`, ...), so a crafted file can never select
another coder.
"""

import os
import shutil
import struct
import subprocess
import tempfile
import time

MAX_BYTES = 150 * 1024
MAX_EDGE = 1024

# Quality steps are tried at each size, from the full size down. A size step
# is a percentage of the image after it is shrunk to fit MAX_EDGE; the quality
# ladder restarts at every size.
QUALITIES = (85, 75, 65, 55, 45, 35)
SCALES = (100, 75, 50, 35, 25)

# ImageMagick resource limits for decoding untrusted input.
LIMITS = ("-limit", "memory", "512MiB", "-limit", "map", "1GiB", "-limit", "disk", "2GiB",
          "-limit", "area", "100MP", "-limit", "width", "16KP", "-limit", "height", "16KP",
          "-limit", "time", "60")
RUN_TIMEOUT = 90

# On the runner ImageMagick installs in the background
# (.github/actions/install-image-encoder); this environment variable names the
# file it writes `ok` or `fail` to when done. The encoder waits for it at most
# INSTALL_WAIT seconds, and only once a cover needs encoding.
STATUS_ENV = "COVER_ENCODER_STATUS"
INSTALL_WAIT = 300

_BMP_DIB_SIZES = (12, 40, 52, 56, 64, 108, 124)


class CoverError(Exception):
    """A cover that cannot be published. `kind` is one of `unrecognized`
    (not a PNG, JPEG, WebP, GIF or BMP), `undecodable` (the encoder could not
    read it; `detail` says why) or `too_large` (no size/quality step fits)."""

    def __init__(self, kind: str, detail: str = ""):
        super().__init__(f"{kind}: {detail}" if detail else kind)
        self.kind = kind
        self.detail = detail


class EncoderUnavailable(RuntimeError):
    """The external encoder is missing or cannot write WebP."""


def sniff_format(data: bytes) -> str | None:
    """`png`, `jpeg`, `gif`, `webp` or `bmp` by magic bytes, else None."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpeg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    if data[:2] == b"BM" and len(data) >= 26 and struct.unpack_from("<I", data, 14)[0] in _BMP_DIB_SIZES:
        return "bmp"
    return None


def _chunks(data: bytes):
    """[(fourcc, payload offset, payload size)] of a WebP file's chunks, or
    None when the RIFF structure is not exactly consistent."""
    if len(data) < 20 or data[:4] != b"RIFF" or data[8:12] != b"WEBP":
        return None
    if struct.unpack_from("<I", data, 4)[0] + 8 != len(data):
        return None
    out, pos = [], 12
    while pos < len(data):
        if pos + 8 > len(data):
            return None
        size = struct.unpack_from("<I", data, pos + 4)[0]
        end = pos + 8 + size
        if end > len(data):
            return None
        out.append((data[pos:pos + 4], pos + 8, size))
        pos = end + (size & 1)
    return out if pos == len(data) else None


def is_static_webp(data: bytes) -> bool:
    """A structurally consistent WebP with a single still image: a VP8, VP8L
    or VP8X first chunk, no animation flag and no ANIM/ANMF chunk."""
    chunks = _chunks(data)
    if not chunks or chunks[0][0] not in (b"VP8 ", b"VP8L", b"VP8X"):
        return False
    if any(c[0] in (b"ANIM", b"ANMF") for c in chunks):
        return False
    if chunks[0][0] == b"VP8X" and (chunks[0][2] < 10 or data[chunks[0][1]] & 0x02):
        return False
    return any(c[0] in (b"VP8 ", b"VP8L") for c in chunks)


def webp_dimensions(data: bytes) -> tuple[int, int] | None:
    """(width, height) of a still WebP from its VP8X, VP8L or VP8 header, or
    None when the header is not readable."""
    chunks = _chunks(data)
    if not chunks:
        return None
    fourcc, at, size = chunks[0]
    if fourcc == b"VP8X" and size >= 10:
        return (int.from_bytes(data[at + 4:at + 7], "little") + 1,
                int.from_bytes(data[at + 7:at + 10], "little") + 1)
    if fourcc == b"VP8L" and size >= 5 and data[at] == 0x2F:
        bits = int.from_bytes(data[at + 1:at + 5], "little")
        return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    if fourcc == b"VP8 " and size >= 10 and data[at + 3:at + 6] == bytes((0x9D, 0x01, 0x2A)):
        return (int.from_bytes(data[at + 6:at + 8], "little") & 0x3FFF,
                int.from_bytes(data[at + 8:at + 10], "little") & 0x3FFF)
    return None


def _chunk(fourcc: bytes, payload: bytes) -> bytes:
    return fourcc + struct.pack("<I", len(payload)) + payload + (b"\x00" if len(payload) & 1 else b"")


def webp_first_frame(data: bytes) -> bytes:
    """The first frame of an animated WebP as a still WebP, read straight from
    the container. A WebP that is not animated is returned unchanged. Raises
    CoverError(undecodable) for an animation whose first frame does not cover
    the whole canvas or whose container is malformed."""
    chunks = _chunks(data)
    if not chunks or chunks[0][0] != b"VP8X" or not data[chunks[0][1]] & 0x02:
        return data
    x = chunks[0][1]
    canvas_w = int.from_bytes(data[x + 4:x + 7], "little") + 1
    canvas_h = int.from_bytes(data[x + 7:x + 10], "little") + 1
    frame = next((c for c in chunks if c[0] == b"ANMF"), None)
    if frame is None or frame[2] < 16:
        raise CoverError("undecodable", "animated WebP without a readable first frame")
    start = frame[1]
    fx = int.from_bytes(data[start:start + 3], "little") * 2
    fy = int.from_bytes(data[start + 3:start + 6], "little") * 2
    fw = int.from_bytes(data[start + 6:start + 9], "little") + 1
    fh = int.from_bytes(data[start + 9:start + 12], "little") + 1
    if (fx, fy, fw, fh) != (0, 0, canvas_w, canvas_h):
        raise CoverError("undecodable", "the first frame of the animated WebP does not cover the canvas")
    body = data[start + 16:start + frame[2]]
    inner = _chunks(b"RIFF" + struct.pack("<I", len(body) + 4) + b"WEBP" + body)
    if not inner:
        raise CoverError("undecodable", "animated WebP with a malformed first frame")
    kinds = {c[0] for c in inner}
    if not kinds & {b"VP8 ", b"VP8L"}:
        raise CoverError("undecodable", "animated WebP with a malformed first frame")
    if b"ALPH" in kinds:
        vp8x = _chunk(b"VP8X", bytes([0x10, 0, 0, 0]) + (canvas_w - 1).to_bytes(3, "little")
                      + (canvas_h - 1).to_bytes(3, "little"))
        body = vp8x + body
    return b"RIFF" + struct.pack("<I", len(body) + 4) + b"WEBP" + body


class ImageMagick:
    """Encodes the first frame of an image to a lossy WebP through the
    `magick` (ImageMagick 7) or `convert` (ImageMagick 6) command line. `run`,
    `which`, `env` and `sleep` are injectable for tests."""

    def __init__(self, run=subprocess.run, which=shutil.which, env=os.environ, sleep=time.sleep):
        self._run = run
        self._which = which
        self._env = env
        self._sleep = sleep
        self._command: str | None = None

    def _call(self, args: list[str]):
        return self._run(args, capture_output=True, timeout=RUN_TIMEOUT, check=False)

    def command(self) -> str:
        """The ImageMagick executable that can write WebP; raises
        EncoderUnavailable. A bare `convert` that is not ImageMagick (Windows
        ships a disk utility of that name) is skipped."""
        if self._command is not None:
            return self._command
        self._wait_for_install()
        for name in ("magick", "convert"):
            path = self._which(name)
            if not path:
                continue
            try:
                version = self._call([path, "-version"])
                if b"ImageMagick" not in (version.stdout or b""):
                    continue
                formats = self._call([path, "-list", "format"])
            except (OSError, subprocess.SubprocessError):
                continue
            if any(line.split()[:1] == [b"WEBP"] or line.split()[:1] == [b"WEBP*"]
                   for line in (formats.stdout or b"").splitlines()):
                self._command = path
                return path
            raise EncoderUnavailable(f"{path} has no WebP support")
        raise EncoderUnavailable("ImageMagick is not installed")

    def _wait_for_install(self) -> None:
        """Blocks until the background install named by STATUS_ENV has
        finished; raises EncoderUnavailable when it failed or does not finish
        within INSTALL_WAIT seconds. Returns at once when STATUS_ENV is unset."""
        path = self._env.get(STATUS_ENV)
        if not path:
            return
        waited = 0.0
        while not os.path.exists(path):
            if waited >= INSTALL_WAIT:
                raise EncoderUnavailable(f"the ImageMagick install did not finish within {INSTALL_WAIT} s")
            self._sleep(0.5)
            waited += 0.5
        with open(path, encoding="utf-8") as f:
            status = f.read().strip()
        if status != "ok":
            log = os.path.join(os.path.dirname(path), "log")
            raise EncoderUnavailable(f"the ImageMagick install failed (see {log})")

    def available(self) -> bool:
        try:
            self.command()
            return True
        except EncoderUnavailable:
            return False

    def encode(self, data: bytes, fmt: str, quality: int, scale: int) -> bytes:
        """WebP bytes of `data` (sniffed format `fmt`): first frame only,
        EXIF orientation applied, metadata stripped, shrunk to fit `MAX_EDGE`
        and then scaled to `scale` percent when below 100. CoverError(undecodable) when the
        input cannot be decoded."""
        command = self.command()
        with tempfile.TemporaryDirectory() as td:
            src, dst = os.path.join(td, "in"), os.path.join(td, "out.webp")
            with open(src, "wb") as f:
                f.write(data)
            args = [command, *LIMITS, f"{fmt}:{src}[0]", "-auto-orient",
                    "-resize", f"{MAX_EDGE}x{MAX_EDGE}>"]
            if scale < 100:
                args += ["-resize", f"{scale}%"]
            args += ["-strip", "-define", "webp:method=6", "-define", "webp:lossless=false",
                     "-quality", str(quality), f"webp:{dst}"]
            try:
                result = self._call(args)
            except subprocess.TimeoutExpired:
                raise CoverError("undecodable", "the encoder timed out") from None
            except OSError as ex:
                raise EncoderUnavailable(str(ex)) from ex
            if result.returncode != 0 or not os.path.exists(dst):
                err = (result.stderr or b"").decode("utf-8", "replace").strip().splitlines()
                raise CoverError("undecodable", err[0][:200] if err else f"exit status {result.returncode}")
            with open(dst, "rb") as f:
                return f.read()


def normalize(data: bytes, encoder) -> bytes:
    """The published form of a cover: a still WebP of at most `MAX_BYTES` and
    `MAX_EDGE` pixels on its longest edge.

    A static WebP already within both limits is kept byte for byte; an animated
    WebP is reduced to its first frame first. Anything else is encoded
    (first frame only) with `encoder.encode(data, fmt, quality, scale)`,
    trying every quality of `QUALITIES` at each size of `SCALES` in order and
    returning the first result that fits. Raises CoverError."""
    fmt = sniff_format(data)
    if fmt is None:
        raise CoverError("unrecognized")
    if fmt == "webp":
        data = webp_first_frame(data)
        dims = webp_dimensions(data)
        if is_static_webp(data) and len(data) <= MAX_BYTES and dims and max(dims) <= MAX_EDGE:
            return data
    for scale in SCALES:
        for quality in QUALITIES:
            out = encoder.encode(data, fmt, quality, scale)
            if not is_static_webp(out):
                raise CoverError("undecodable", "the encoder did not produce a still WebP")
            if len(out) <= MAX_BYTES:
                return out
    raise CoverError("too_large")
