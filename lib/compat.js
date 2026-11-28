// Contract compatibility: decides whether a new version of a contract can break
// a card built against the previous one. Pure and deterministic on purpose: the
// answer is stored on the version and shown to people, so the same two texts
// must always give the same verdict, and a bug here must never fail a publish
// (check() catches everything and answers "breaking", the safe side).
// The rules are written down in docs/contract-compat.md; keep the two in step.

const MAX_REASON = 200;
const MAX_QUOTE = 60;

// A BOM or CRLF is an editor artifact, not a change a reader can see, so the
// store hashes and keeps text in this form.
function normalize(text) {
  if (typeof text !== 'string') return '';
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

// Reasons are one line shown in the UI, so control characters (a key may hold a
// newline or tab) become spaces and long pieces are cut.
function clip(s, max) {
  const flat = String(s).replace(/[\u0000-\u001f\u007f]/g, ' ');
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

const result = (breaking, reason) => ({ breaking, reason: clip(reason, MAX_REASON) });

// "a, b, c and 4 more", stopping before the list outgrows its share of the line.
function listWithin(items, budget) {
  const shown = [];
  let used = 0;
  for (const item of items) {
    if (shown.length && used + item.length + 2 > budget) break;
    shown.push(item);
    used += item.length + 2;
  }
  const rest = items.length - shown.length;
  return rest ? `${shown.join(', ')} and ${rest} more` : shown.join(', ');
}

// ---- JSON ------------------------------------------------------------------

function parseContainer(text) {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === 'object' ? { value } : null;
  } catch {
    return null;
  }
}

function kind(v) {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}

const PLAIN_KEY_RE = /^[A-Za-z_$][\w$-]*$/;

function keyPath(base, key) {
  if (PLAIN_KEY_RE.test(key)) return base ? `${base}.${key}` : key;
  return `${base}[${JSON.stringify(key)}]`;
}

const shown = (p) => `\`${clip(p || '(top level)', MAX_QUOTE)}\``;
const showValue = (v) => clip(JSON.stringify(v), 40);

// Walks old against new and returns the first breaking difference as a reason
// string, or null. Additions are collected into `added` so the compatible
// answer can say what grew. Old key order decides which problem is named first,
// which keeps the answer stable for the same input.
function diffJson(oldV, newV, path, added) {
  const oldKind = kind(oldV);
  const newKind = kind(newV);
  if (oldKind !== newKind) return `${shown(path)} changed type from ${oldKind} to ${newKind}`;

  if (oldKind === 'array') {
    if (newV.length < oldV.length) {
      return `array ${shown(path)} lost items: had ${oldV.length}, now ${newV.length}`;
    }
    // Items are compared by position, so a removal in the middle or a reorder
    // shows up as the first index whose item no longer matches.
    for (let i = 0; i < oldV.length; i++) {
      const problem = diffJson(oldV[i], newV[i], `${path}[${i}]`, added);
      if (problem) return problem;
    }
    if (newV.length > oldV.length) added.items.push(`${newV.length - oldV.length} to ${shown(path)}`);
    return null;
  }

  if (oldKind === 'object') {
    for (const key of Object.keys(oldV)) {
      const child = keyPath(path, key);
      if (!Object.hasOwn(newV, key)) return `removed key ${shown(child)}`;
      const problem = diffJson(oldV[key], newV[key], child, added);
      if (problem) return problem;
    }
    for (const key of Object.keys(newV)) {
      if (!Object.hasOwn(oldV, key)) added.keys.push(shown(keyPath(path, key)));
    }
    return null;
  }

  if (oldV !== newV) return `${shown(path)} changed from ${showValue(oldV)} to ${showValue(newV)}`;
  return null;
}

function checkJson(oldV, newV) {
  const added = { keys: [], items: [] };
  const problem = diffJson(oldV, newV, '', added);
  if (problem) return result(true, problem);
  if (!added.keys.length && !added.items.length) return result(false, 'no changes apart from formatting or key order');
  const parts = [];
  if (added.keys.length) parts.push(`keys: ${listWithin(added.keys, 120)}`);
  if (added.items.length) parts.push(`items at the end: ${listWithin(added.items, 60)}`);
  return result(false, `only added ${parts.join('; ')}`);
}

// ---- plain text ------------------------------------------------------------

// Trailing whitespace and blank lines carry no meaning for a reader, so they are
// dropped before comparing. Line numbers refer to the normalised old text.
function meaningfulLines(text) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    if (line) out.push({ n: i + 1, line });
  }
  return out;
}

// Old lines must appear in the new text in the same order (a subsequence).
// Greedy matching is enough to decide that, and it is one pass over each side,
// so a 1 MB file stays fast.
function checkText(oldText, newText) {
  const oldLines = meaningfulLines(oldText);
  const newLines = meaningfulLines(newText);
  let j = 0;
  for (const { n, line } of oldLines) {
    while (j < newLines.length && newLines[j].line !== line) j++;
    if (j === newLines.length) {
      return result(true, `line ${n} was removed or changed: \`${clip(line, MAX_QUOTE)}\``);
    }
    j++;
  }
  const count = newLines.length - oldLines.length;
  if (count === 0) {
    return result(false, oldText === newText ? 'no changes' : 'only whitespace or blank lines changed');
  }
  return result(false, `only added ${count} line${count === 1 ? '' : 's'}`);
}

// ---- entry point -----------------------------------------------------------

function check(oldText, newText) {
  try {
    if (typeof oldText !== 'string' || typeof newText !== 'string') {
      return result(true, 'cannot compare: one version is not text');
    }
    const a = normalize(oldText);
    const b = normalize(newText);
    const oldJson = parseContainer(a);
    const newJson = parseContainer(b);
    if (oldJson && newJson) return checkJson(oldJson.value, newJson.value);
    // Cards built against a JSON contract parse it; text that no longer parses
    // breaks them even if every old line is still there.
    if (oldJson) return result(true, 'the previous version was JSON and this one does not parse as JSON');
    return checkText(a, b);
  } catch (e) {
    return result(true, `could not compare versions (${e && e.message ? e.message : 'unknown error'})`);
  }
}

module.exports = { normalize, check, MAX_REASON };
