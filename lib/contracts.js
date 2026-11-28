// Contracts: named, versioned text files one card publishes and others read.
// Content lives at data/contracts/<name>/<version>.<ext>; data/contracts/
// index.json maps each name to its version metadata. The rules (validation,
// versioning, dedupe) live here; routes in server.js only translate errors.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DATA_DIR, writeJsonAtomic, writeFileAtomic } = require('./store');
const compat = require('./compat');

const CONTRACTS_DIR = path.join(DATA_DIR, 'contracts');
const INDEX_FILE = path.join(CONTRACTS_DIR, 'index.json');

const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const EXT_RE = /^[a-z0-9]{1,10}$/;
const VERSION_RE = /^[1-9][0-9]{0,8}$/;
const MAX_BYTES = 1024 * 1024;
const MAX_TASK_ID = 100;
// Windows resolves these as devices even with an extension ("con.txt"), so a
// directory with one of these names would not behave like a directory there.
const WINDOWS_DEVICE_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

class ContractError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'ContractError';
    this.status = status;
  }
}
const bad = (msg) => new ContractError(400, msg);

// Every path under data/contracts is built from values that passed one of these
// checks, never from raw request input.
function validName(name) {
  if (typeof name !== 'string' || !NAME_RE.test(name) || name.includes('..')) {
    throw bad('name must match ^[a-z0-9][a-z0-9._-]{0,63}$ and not contain ".."');
  }
  // A trailing dot is stripped by Windows, so "x." and "x" would share a dir.
  if (name.endsWith('.') || WINDOWS_DEVICE_RE.test(name.split('.')[0])) {
    throw bad('name is reserved or ends with "."');
  }
  return name;
}

function validExt(ext) {
  if (typeof ext !== 'string' || !EXT_RE.test(ext)) throw bad('ext must match ^[a-z0-9]{1,10}$');
  return ext;
}

// Accepts the integer or its string form (it arrives from a URL segment).
function validVersion(version) {
  const s = String(version);
  if (!VERSION_RE.test(s)) throw bad('version must be a positive integer');
  return Number(s);
}

function validTaskId(taskId) {
  if (taskId === undefined || taskId === null) return null;
  if (typeof taskId !== 'string' || !taskId || taskId.length > MAX_TASK_ID) {
    throw bad(`taskId must be a string of 1-${MAX_TASK_ID} characters, or null`);
  }
  return taskId;
}

function validContent(content) {
  if (typeof content !== 'string') throw bad('content must be a string');
  // NUL is the cheap, reliable tell for binary data; anything else is "text".
  if (content.includes('\0')) throw bad('content must be text (found a NUL byte)');
  const buf = Buffer.from(content, 'utf8');
  if (buf.length > MAX_BYTES) throw bad(`content is ${buf.length} bytes; the limit is ${MAX_BYTES}`);
  return buf;
}

// A missing index is an empty store. A present-but-unreadable one must throw:
// treating it as empty would let the next publish overwrite every name's history.
function loadIndex() {
  let raw;
  try {
    raw = fs.readFileSync(INDEX_FILE, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw e;
  }
  return JSON.parse(raw);
}

// Names like "constructor" pass NAME_RE, so never read the index by bare key.
function versionsOf(index, name) {
  return Object.hasOwn(index, name) && Array.isArray(index[name].versions) ? index[name].versions : [];
}

function contentPath(meta) {
  // Re-checked on read so a hand-edited index can't steer the path.
  return path.join(CONTRACTS_DIR, validName(meta.name), `${validVersion(meta.version)}.${validExt(meta.ext)}`);
}

const LEGACY_COMPAT = Object.freeze({ breaking: true, reason: 'published before compatibility checks' });
const MANUAL_REASON = 'marked not breaking by hand';

// The index is hand-editable and older boards wrote no `compat`, so the stored
// field is never trusted as-is. Anything after v1 without a well-formed answer
// counts as breaking: a reader told "maybe breaking" re-checks, one wrongly
// told "compatible" ships against a changed contract.
function readCompat(meta) {
  if (!meta || typeof meta !== 'object' || meta.version === 1) return null;
  // Only a literal `false` is a hand mark. The override can lift a verdict, never
  // set one, so anything else in the field falls through to the checker.
  if (meta.compatOverride && typeof meta.compatOverride === 'object' && meta.compatOverride.breaking === false) {
    return { breaking: false, reason: MANUAL_REASON, manual: true };
  }
  const c = meta.compat;
  if (c && typeof c === 'object' && typeof c.breaking === 'boolean' && typeof c.reason === 'string') {
    return { breaking: c.breaking, reason: c.reason.slice(0, compat.MAX_REASON) };
  }
  return { ...LEGACY_COMPAT };
}

// The raw override stays in the index: readers get the checked `compat.manual`.
function withCompat(meta) {
  const { compatOverride, ...rest } = meta;
  return { ...rest, compat: readCompat(meta) };
}

function lastBreakingOf(versions) {
  let last = 0;
  for (const v of versions) {
    if (v && Number.isInteger(v.version) && v.version > last && readCompat(v)?.breaking) last = v.version;
  }
  return last;
}

// The previous body is needed to judge the new one. If it cannot be read the
// publish still goes ahead; only the verdict falls back to breaking.
function readPrevious(meta) {
  try {
    return fs.readFileSync(contentPath(meta), 'utf8');
  } catch {
    return null;
  }
}

function compatAgainst(latest, previous, text) {
  if (!latest) return null;
  if (previous === null) return { breaking: true, reason: 'the previous version could not be read' };
  return compat.check(previous, text);
}

function publish({ name, content, ext, taskId } = {}) {
  validName(name);
  const extension = validExt(ext === undefined || ext === null ? 'txt' : ext);
  // Normalised before the size check and the hash so a CRLF or BOM copy of the
  // same text is the same version.
  const text = typeof content === 'string' ? compat.normalize(content) : content;
  const buf = validContent(text);
  const owner = validTaskId(taskId);

  const index = loadIndex();
  const versions = versionsOf(index, name);
  const latest = versions[versions.length - 1];
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  if (latest && latest.sha256 === sha256) return { contract: withCompat(latest), created: false };

  const previous = latest ? readPrevious(latest) : null;
  // Versions stored before normalisation hash their raw bytes, so a sha
  // mismatch alone does not prove the text changed.
  if (previous !== null && compat.normalize(previous) === text) {
    return { contract: withCompat(latest), created: false };
  }

  const meta = {
    name,
    version: latest ? latest.version + 1 : 1,
    sha256,
    taskId: owner,
    publishedAt: new Date().toISOString(),
    ext: extension,
    bytes: buf.length,
    compat: compatAgainst(latest, previous, text),
  };

  // Content first, index second: a crash between the two leaves an orphan file
  // (overwritten by the next publish of this version), never an index entry
  // pointing at nothing.
  fs.mkdirSync(path.join(CONTRACTS_DIR, name), { recursive: true });
  writeFileAtomic(contentPath(meta), buf);
  index[name] = { versions: [...versions, meta] };
  writeJsonAtomic(INDEX_FILE, index);
  return { contract: { ...meta }, created: true };
}

// Latest metadata per name, plus `lastBreaking` so a reader can tell from one
// request whether a card built against an older version is affected.
function list() {
  const index = loadIndex();
  return Object.keys(index)
    .sort()
    .map((name) => {
      const versions = versionsOf(index, name);
      const latest = versions.at(-1);
      return latest ? { ...withCompat(latest), lastBreaking: lastBreakingOf(versions) } : null;
    })
    .filter(Boolean);
}

// Latest version when `version` is omitted. Returns { contract, content, versions }.
function get(name, version) {
  validName(name);
  const wanted = version === undefined ? null : validVersion(version);
  const versions = versionsOf(loadIndex(), name);
  const meta = wanted === null ? versions.at(-1) : versions.find((v) => v.version === wanted);
  if (!meta) {
    throw new ContractError(404, wanted === null ? `no contract named "${name}"` : `"${name}" has no version ${wanted}`);
  }
  const history = versions
    .filter((v) => v && Number.isInteger(v.version))
    .sort((a, b) => a.version - b.version)
    .map((v) => ({ version: v.version, sha256: v.sha256, publishedAt: v.publishedAt, compat: readCompat(v) }));
  return { contract: withCompat(meta), content: fs.readFileSync(contentPath(meta), 'utf8'), versions: history };
}

// One version's entry plus the index it lives in, so a change can be written back.
function findVersion(name, version) {
  validName(name);
  const wanted = validVersion(version);
  const index = loadIndex();
  const meta = versionsOf(index, name).find((v) => v?.version === wanted);
  if (!meta) throw new ContractError(404, `"${name}" has no version ${wanted}`);
  return { index, meta };
}

// A person's say-so that a version is compatible, for the cases the strict rules
// get wrong (a reworded sentence). It sits beside the checker's `compat`, which
// is never rewritten, so undoing it loses nothing.
function markNotBreaking(name, version) {
  const { index, meta } = findVersion(name, version);
  if (meta.version === 1) throw bad('version 1 has nothing before it to break');
  if (!readCompat(meta).breaking) throw new ContractError(409, `v${meta.version} is not marked breaking`);
  meta.compatOverride = { breaking: false, at: new Date().toISOString() };
  writeJsonAtomic(INDEX_FILE, index);
  return { contract: withCompat(meta) };
}

// `onChange` runs only when something was removed, so the caller can tell a
// real undo from a repeat without the reply growing a field.
function clearOverride(name, version, onChange) {
  const { index, meta } = findVersion(name, version);
  if (Object.hasOwn(meta, 'compatOverride')) {
    delete meta.compatOverride;
    writeJsonAtomic(INDEX_FILE, index);
    onChange?.();
  }
  return { contract: withCompat(meta) };
}

module.exports = { publish, list, get, markNotBreaking, clearOverride, validName, validExt, ContractError, MAX_BYTES, CONTRACTS_DIR };
