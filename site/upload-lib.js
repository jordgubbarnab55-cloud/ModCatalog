// Pure helpers for the upload modals on index.html (site/upload-flow.js and
// site/upload-editor.js). Kept in a separate DOM-free module so `node --test`
// can exercise them (see worker/test/upload-lib.test.js). Loaded as an ES
// module; the helpers are also put on `window`.

import { buildIdentifier } from "./trailer.js";
import { matches, sanitizeTags } from "./catalog-lib.js";
import { t, raw } from "./text-lib.js";

/** True when config.json points at a usable (non-placeholder) Worker URL. */
export function configOk(uploadUrl) {
  return typeof uploadUrl === "string"
    && uploadUrl.length > 0
    && !uploadUrl.includes("REPLACE_ME")
    && /^https:\/\//.test(uploadUrl);
}

/** True when text.js has its own wording for `key`. */
function hasText(key) {
  try { raw(key); return true; } catch { return false; }
}

/** The message for a Worker reply: text.js's own wording for `group` (an
 *  `errors.<group>` table keyed by HTTP status), else a generic one with the
 *  status code. The Worker's own text is never shown. `status` may be
 *  "network". */
function replyMessage(group, status) {
  if (status === "network") return t("errors.network");
  const key = `errors.${group}.${status}`;
  if (hasText(key)) return t(key);
  if (status >= 500) return t("errors.serverError", { status });
  return t("errors.unexpected", { status });
}

/** Human-readable message for an upload HTTP status (or "network"). */
export function statusMessage(status) {
  return replyMessage("upload", status);
}

const SET_EXTENSIONS = [".utoc", ".ucas", ".pak", ".sig"];
const REQUIRED = [".utoc", ".ucas", ".pak"];

function splitName(name) {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot).toLowerCase()] : [name, ""];
}

/** The loose-file package rule (mod-contract/package-spec.md):
 *  { result: "ok" | "bad-files" | "name-mismatch" | "incomplete", base }. */
export function classifyRawSet(names) {
  if (names.length < 3 || names.length > 4) return { result: "bad-files", base: null };
  const bases = new Set(names.map((n) => splitName(n)[0]));
  if (bases.size > 1) return { result: "name-mismatch", base: null };
  const base = [...bases][0];
  const exts = new Set(names.map((n) => splitName(n)[1]));
  if ([...exts].some((e) => !SET_EXTENSIONS.includes(e))) return { result: "bad-files", base };
  if (REQUIRED.some((e) => !exts.has(e))) return { result: "incomplete", base };
  return { result: "ok", base };
}

/** Max poll window: about 3 minutes. */
export const POLL_MAX_MS = 180000;

// ------------------------------------------------------- package selection

/** The most a package may be (GitHub's per-asset limit; the Worker takes 100 MB per request). */
export const MAX_PACKAGE_BYTES = 2 * 1024 * 1024 * 1024;

/** Judges the picked files by name and size alone:
 *  { kind: "zip" | "loose" | null, error, base, utocName, files }.
 *  `files` is in package order (.utoc, .ucas, .pak, .sig). */
export function classifySelection(picked) {
  const none = (error) => ({ kind: null, error, base: null, utocName: null, files: [] });
  if (picked.length === 0) return none(t("selection.nothing"));
  const zips = picked.filter((f) => f.name.toLowerCase().endsWith(".zip"));
  const loose = picked.filter((f) => SET_EXTENSIONS.includes(splitName(f.name)[1]));
  if (zips.length + loose.length !== picked.length)
    return none(t("selection.wrongTypes"));
  if (zips.length > 0 && loose.length > 0) return none(t("selection.zipAndLoose"));
  if (zips.length > 1) return none(t("selection.manyZips"));
  if (zips.length === 1) {
    if (zips[0].size > MAX_PACKAGE_BYTES) return none(t("selection.zipTooLarge"));
    return { kind: "zip", error: null, base: splitName(zips[0].name)[0], utocName: null, files: zips };
  }
  if (new Set(loose.map((f) => f.name)).size !== loose.length) return none(t("selection.duplicateName"));
  const set = classifyRawSet(loose.map((f) => f.name));
  const problem = {
    "bad-files": t("selection.badFiles"),
    "name-mismatch": t("selection.nameMismatch"),
    "incomplete": t("selection.incomplete"),
  }[set.result];
  if (problem) return none(problem);
  if (loose.reduce((sum, f) => sum + f.size, 0) > MAX_PACKAGE_BYTES)
    return none(t("selection.looseTooLarge"));
  const rank = (f) => SET_EXTENSIONS.indexOf(splitName(f.name)[1]);
  const ordered = [...loose].sort((a, b) => rank(a) - rank(b));
  return { kind: "loose", error: null, base: set.base, utocName: ordered[0].name, files: ordered };
}

/** What a valid selection is called on the package step: the zip's name, or
 *  "N files (a.utoc, a.ucas, …)". */
export function selectionLabel(selection) {
  if (selection.kind === "zip") return t("package.selectionZip", { name: selection.files[0].name });
  return t("package.selectionLoose", { count: selection.files.length, names: selection.files.map((f) => f.name).join(", ") });
}

// ------------------------------------------------------------------ images

export const IMAGE_HARD_LIMIT = 4 * 1024 * 1024;
export const IMAGE_WARN_BYTES = 512 * 1024;
export const IMAGE_MAX_EDGE = 512;

/** "reject" over the hard limit, "downscale" over the warning size, else "ok". */
export function imageVerdict(byteLength) {
  if (byteLength > IMAGE_HARD_LIMIT) return "reject";
  return byteLength > IMAGE_WARN_BYTES ? "downscale" : "ok";
}

/** The size to draw an image at so its longest edge is at most 512 px, or
 *  null when it already fits. */
export function scaledSize(width, height) {
  if (Math.max(width, height) <= IMAGE_MAX_EDGE) return null;
  return width >= height
    ? { width: IMAGE_MAX_EDGE, height: Math.max(1, Math.round((height * IMAGE_MAX_EDGE) / width)) }
    : { width: Math.max(1, Math.round((width * IMAGE_MAX_EDGE) / height)), height: IMAGE_MAX_EDGE };
}

const asciiAt = (bytes, at, text) => bytes.length >= at + text.length && [...text].every((c, i) => bytes[at + i] === c.charCodeAt(0));

/** "image/png", "image/jpeg", "image/webp", "image/gif" or "image/bmp" by magic bytes, else null. */
export function sniffImageMime(bytes) {
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (asciiAt(bytes, 0, "RIFF") && asciiAt(bytes, 8, "WEBP")) return "image/webp";
  if (asciiAt(bytes, 0, "GIF87a") || asciiAt(bytes, 0, "GIF89a")) return "image/gif";
  if (asciiAt(bytes, 0, "BM") && bytes.length >= 26 && [12, 40, 52, 56, 64, 108, 124].includes(bytes[14] | (bytes[15] << 8) | (bytes[16] << 16) | (bytes[17] << 24))) return "image/bmp";
  return null;
}

// The server publishes every cover as a still WebP of at most COVER_MAX_BYTES
// and COVER_MAX_EDGE pixels on its longest edge (build.py, covers.py), and
// steps quality, then size, in these same steps.
export const COVER_MAX_BYTES = 150 * 1024;
export const COVER_MAX_EDGE = 1024;
export const COVER_QUALITIES = [0.85, 0.75, 0.65, 0.55, 0.45, 0.35];
export const COVER_SCALES = [1, 0.75, 0.5, 0.35, 0.25];

/** True for a WebP whose VP8X header sets the animation flag. */
export function webpIsAnimated(bytes) {
  return asciiAt(bytes, 12, "VP8X") && bytes.length > 20 && (bytes[20] & 0x02) !== 0;
}

/** A WebP the server keeps byte for byte: still, within COVER_MAX_BYTES and
 *  (by its decoded `width` x `height`) within COVER_MAX_EDGE. */
export function isFinalCover(bytes, width, height) {
  return sniffImageMime(bytes) === "image/webp" && !webpIsAnimated(bytes) && bytes.length <= COVER_MAX_BYTES
    && Math.max(width, height) <= COVER_MAX_EDGE;
}

/** `width` x `height` shrunk to fit COVER_MAX_EDGE on the longest edge; never enlarged. */
export function capToEdge(width, height) {
  const k = Math.min(1, COVER_MAX_EDGE / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** The first WebP within COVER_MAX_BYTES, trying every quality of COVER_QUALITIES
 *  at each size of COVER_SCALES in order (scales are fractions of width x height
 *  after `capToEdge`).
 *  `encode(width, height, quality)` resolves to the encoded bytes, or null when
 *  the browser cannot write WebP. Returns the bytes, or null when none fits or
 *  encoding is unavailable. */
export async function fitCover(width, height, encode) {
  ({ width, height } = capToEdge(width, height));
  for (const scale of COVER_SCALES) {
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    for (const quality of COVER_QUALITIES) {
      const bytes = await encode(w, h, quality);
      if (!bytes) return null;
      if (bytes.length <= COVER_MAX_BYTES) return bytes;
    }
  }
  return null;
}

/** The picker's info line: "{mime} · {KiB:F1} KiB". */
export function imageInfoText(mime, byteLength) {
  return t("editor.imageInfo", { mime, kib: (byteLength / 1024).toFixed(1) });
}

export function bytesToBase64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// ------------------------------------------------------------ the editor form

/** The identifier ModManager shows: "Author.Title" with whitespace removed;
 *  empty until both fields are filled. */
export function deriveIdentifier(author, title) {
  const a = (author ?? "").trim();
  const t = (title ?? "").trim();
  return a && t ? buildIdentifier(a, t) : "";
}

/** The verified fields of this catalog (mod-contract/upload.md): the author is
 *  the uploader's Discord username and the identifier is
 *  "{discordId}.{Title}" without whitespace, following the title live. */
export function forcedFields(identity, targetIdentifier = null) {
  return {
    author: identity.username,
    // an update keeps its mod's locked identifier whatever the title becomes
    identifier: targetIdentifier || ((form) => deriveIdentifier(identity.discordId, form.title)),
  };
}

/** The warning shown when the package declares another author than the one the
 *  catalog will publish; null when they agree or the package names no author. */
export function authorMismatchNote(packageAuthor, username) {
  const declared = (packageAuthor ?? "").trim();
  if (!declared || declared === username) return null;
  return {
    kind: "warn",
    text: t("editor.authorMismatch", { username, declared }),
  };
}

/** The Worker's /whoami URL next to its /upload URL. */
export function whoamiUrl(uploadUrl) {
  const u = new URL(uploadUrl);
  u.pathname = u.pathname.replace(/\/upload\/?$/, "").replace(/\/$/, "") + "/whoami";
  u.search = "";
  u.hash = "";
  return u.toString();
}

/** The Worker's /auth/<name> ("redeem" | "logout") URL next to its
 *  /upload URL. */
export function authUrl(uploadUrl, name) {
  const u = new URL(uploadUrl);
  u.pathname = u.pathname.replace(/\/upload\/?$/, "").replace(/\/$/, "") + "/auth/" + name;
  u.search = "";
  u.hash = "";
  return u.toString();
}

/** Redeems the login `code`: the atomic single-use burn that returns the web
 *  token. Resolves to { ok: true, token, discordId, username, expiresAt } or
 *  { ok: false, reason: "unknown" | "expired" | "used" | "network", message }.
 */
export async function redeemCode(url, code, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }), cache: "no-store" });
  } catch {
    return { ok: false, reason: "network", message: statusMessage("network") };
  }
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (res.status === 200 && body && body.discordId != null
      && typeof body.username === "string" && body.username
      && typeof body.token === "string" && body.token)
    return { ok: true, token: body.token, discordId: String(body.discordId), username: body.username, expiresAt: body.expiresAt };
  if (res.status === 404)
    return { ok: false, reason: "unknown", message: t("errors.redeem.404") };
  if (res.status === 410) {
    const reason = body && body.reason === "used" ? "used" : "expired";
    return { ok: false, reason, message: t(`errors.redeem.410.${reason}`) };
  }
  return { ok: false, reason: "network", message: replyMessage("redeem", res.status) };
}

/** Best-effort logout (the Worker deletes the token only when it is a `web`
 *  one); never rejects — a failure just leaves the token for the next time.
 */
export async function logoutToken(url, token, fetchImpl = fetch) {
  try {
    await fetchImpl(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: "{}", cache: "no-store" });
  } catch { /* best effort */ }
}

/** Asks the Worker whom `token` belongs to. Resolves to
 *  { ok: true, identity: { discordId, username } } or
 *  { ok: false, rejected, message }: `rejected` means the token itself is bad
 *  (401), otherwise the check could not be made (network, server error). */
export async function checkToken(url, token, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(url, { headers: { Authorization: "Bearer " + token }, cache: "no-store" });
  } catch {
    return { ok: false, rejected: false, message: statusMessage("network") };
  }
  let body = null;
  try { body = await res.json(); } catch { /* not JSON */ }
  if (res.status === 200 && body && typeof body.username === "string" && body.username && body.discordId != null) {
    return { ok: true, identity: { discordId: String(body.discordId), username: body.username } };
  }
  if (res.status === 401) return { ok: false, rejected: true, message: replyMessage("whoami", 401) };
  return { ok: false, rejected: false, message: replyMessage("whoami", res.status) };
}

/** Applies the editor's `forced` input to the form values.
 *  `forced.author` is a string; `forced.identifier` is a string or a function
 *  of the form values (so it can follow the title). A forced field is shown
 *  greyed with its forced value and is what gets uploaded. */
export function resolveForm(form, forced = {}) {
  const authorForced = typeof forced.author === "string";
  const author = authorForced ? forced.author : form.author;
  const identifierForced = forced.identifier !== undefined && forced.identifier !== null;
  const identifier = identifierForced
    ? (typeof forced.identifier === "function" ? forced.identifier({ ...form, author }) : forced.identifier)
    : deriveIdentifier(author, form.title);
  return { author, identifier, authorForced, identifierForced };
}

/** The manifest's `metadata` object (mod-contract/upload.md). `image` undefined keeps the
 *  package's cover (an update with none reuses the mod's current one), null
 *  removes it, { mime, data: Uint8Array } replaces it. `form.targetIdentifier`
 *  (optional) makes the upload an UPDATE of that mod; without it the server
 *  mints a new mod's identifier from the title. No `guid` is ever sent: the
 *  server writes a fresh revision GUID. */
export function buildMetadata(form) {
  const body = {
    title: (form.title ?? "").trim(),
    author: (form.author ?? "").trim(),
    description: form.description ?? "",
    version: (form.version ?? "").trim(),
    game_version: (form.gameVersion ?? "").trim(),
    tags: [...(form.tags ?? [])],
  };
  const target = (form.targetIdentifier ?? "").trim();
  if (target) body.identifier = target;
  if (form.image === null) body.image = null;
  else if (form.image) body.image = { mime: form.image.mime, data: bytesToBase64(form.image.data) };
  return body;
}

/** "Upload ‹title› v‹version› to the catalog?", or for an update
 *  "Update ‹title› to v‹version›?". */
export function confirmText(title, version, update = false) {
  const v = (version ?? "").trim();
  const vars = { title: (title ?? "").trim(), version: v };
  if (update) return t(v ? "send.confirmUpdateWithVersion" : "send.confirmUpdate", vars);
  return t(v ? "send.confirmNewWithVersion" : "send.confirmNew", vars);
}

/** The result modal's heading once every request of the upload was accepted. */
export function uploadedText(title, version, update = false) {
  return t(update ? "send.uploadedUpdate" : "send.uploadedNew", { title: (title ?? "").trim() });
}

/** The flow's final line once the mod shows up in the catalog. */
export function doneText(name, version) {
  const v = (version ?? "").trim();
  return t(v ? "send.doneWithVersion" : "send.done", { title: (name ?? "").trim(), version: v });
}

/** The one-time login code from the Discord link's fragment
 *  (`#login=<code>`), or null: only `#login=` + `lc_` + 20-80 base64url
 *  characters (extra parameters, query-string styles, anything else are
 *  rejected — a fragment is never sent to the server). */
export function parseLoginHash(hash) {
  if (typeof hash !== "string" || !hash.startsWith("#login=")) return null;
  const code = hash.slice("#login=".length);
  return /^lc_[A-Za-z0-9_-]{20,80}$/.test(code) ? code : null;
}

/** A title to start from when the package has none: the file's base name. */
export function titleFromBase(base) {
  return (base ?? "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
}

// ------------------------------------------------------------ the request set

/** Part-split size: under the Worker's 100 MB request cap, with headroom. */
export const PART_SIZE = 90 * 1024 * 1024;
/** X-File-Idx of the manifest (mod-contract/upload.md). */
export const MANIFEST_IDX = -1;

export const partCount = (size) => Math.max(1, Math.ceil(size / PART_SIZE));

/** The [start, end) byte range of part `i` of a file of `size` bytes. */
export function partRange(i, size) {
  return [i * PART_SIZE, Math.min(size, (i + 1) * PART_SIZE)];
}

/** The manifest of an upload set. `files`: [{ name, sha256, size }] in package
 *  order; `metadata` (optional): the object `buildMetadata` returns. */
export function buildManifest(files, metadata) {
  const manifest = {
    files: files.map((f) => ({ name: f.name, sha256: f.sha256, parts: partCount(f.size) })),
  };
  if (metadata) manifest.metadata = metadata;
  return manifest;
}

/** The requests of a set, in send order: every part, then the manifest (the
 *  Worker starts processing on the manifest).
 *  Each: { kind, filename, fileIdx, partIdx, partCount, file?, range? }. */
export function planRequests(files) {
  const reqs = [];
  files.forEach((f, idx) => {
    const n = partCount(f.size);
    for (let i = 0; i < n; i++) {
      reqs.push({ kind: "part", filename: f.name, fileIdx: idx, partIdx: i, partCount: n, file: f.name, range: partRange(i, f.size) });
    }
  });
  reqs.push({ kind: "manifest", filename: "manifest.json", fileIdx: MANIFEST_IDX, partIdx: 0, partCount: 1 });
  return reqs;
}

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// -------------------------------------------------------------- the catalog

/** The first mod in `after` whose size matches and whose id was not in `before`. */
export function findNewMod(before, after, size) {
  const known = new Set((before || []).map((m) => m["id"]));
  return (after || []).find((m) => m && m["size"] === size && !known.has(m["id"])) || null;
}

/** The first mod in `after` whose name matches (`null` = any) and whose id was not in `before`. */
export function findNewModByName(before, after, name) {
  const known = new Set((before || []).map((m) => m["id"]));
  return (after || []).find((m) => m && !known.has(m["id"]) &&
    (name === null || (m["name"] || "").toLowerCase() === String(name).toLowerCase())) || null;
}

/** The upload's mod once it is published: matched by id (the identifier,
 *  case-insensitively, when known) or name, and new in the catalog or changed
 *  since `before` (a new version of an existing mod keeps its id). */
export function findPublishedMod(before, after, { id, name, version }) {
  const old = new Map((before || []).map((m) => [m["id"], m]));
  const want = id ? String(id).toLowerCase() : null;
  return (after || []).find((m) => {
    if (!m) return false;
    const same = want ? String(m["id"] ?? "").toLowerCase() === want
      : (m["name"] || "").toLowerCase() === String(name).toLowerCase();
    if (!same) return false;
    if (version && m["version"] !== version) return false;
    const prior = old.get(m["id"]);
    return !prior || prior["file"] !== m["file"] || prior["version"] !== m["version"] || prior["updated"] !== m["updated"];
  }) || null;
}

// ------------------------------------------------------ upload or update

/** Why Update is unavailable (the choice step's tooltip). */
export const NO_OWN_MODS_TEXT = t("choice.noOwnMods");

/** The catalog mods (parseCatalog entries) owned by `discordId`, by name. */
export function ownMods(mods, discordId) {
  const id = discordId == null ? "" : String(discordId);
  if (!id) return [];
  return (mods || [])
    .filter((m) => m && m.uploader === id)
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "", undefined, { sensitivity: "base" })
      || String(a.id).localeCompare(String(b.id)));
}

/** The update picker's search: the catalog's own `matches` (every word must
 *  appear in the name, author, description or a tag), plus the identifier. */
export function filterPickerMods(mods, query) {
  const words = (query ?? "").trim().toLowerCase().split(/\s+/).filter((w) => w.length > 0);
  return (mods || []).filter((m) => {
    const id = String(m.id ?? "").toLowerCase();
    return words.every((w) => id.includes(w) || matches(m, w, []));
  });
}

/** The editor's prefill for an update: the chosen catalog entry's values
 *  (tags cleaned against the vocabulary), not the package trailer's. */
export function editorPrefillFromEntry(entry, vocabulary = null) {
  return {
    title: entry.name ?? "",
    author: entry.author ?? "",
    version: entry.version ?? "",
    gameVersion: entry.gameVersion ?? "",
    description: entry.description ?? "",
    tags: sanitizeTags(entry.tags ?? [], vocabulary).kept,
    image: null,
    cover: entry.cover ? { url: entry.cover, label: t("editor.currentCover") } : null,
  };
}

/** An update's editor prefill and notes from the chosen entry and the picked
 *  package. The image picker shows what the server will publish when it is left
 *  untouched (no `image` sent): the mod's current cover when it has one (an
 *  update keeps it over the package's own — build.py apply_metadata), else the
 *  package's own cover. */
export function updatePrefill(entry, packagePrefill, vocabulary = null) {
  const prefill = editorPrefillFromEntry(entry, vocabulary);
  if (!prefill.cover && packagePrefill?.image) prefill.image = packagePrefill.image;
  return { prefill, notes: [] };
}

// The pages load this as <script type="module">; expose the helpers
// (module scope is not global). No-op under Node (tests import directly).
if (typeof window !== "undefined") {
  Object.assign(window, { configOk, whoamiUrl, authUrl, statusMessage, parseLoginHash, redeemCode, logoutToken, findNewMod, findNewModByName, findPublishedMod, classifyRawSet, POLL_MAX_MS });
}
