const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

const { normalize, check, MAX_REASON } = require('../lib/compat');

const compatible = (a, b) => {
  const r = check(a, b);
  assert.equal(r.breaking, false, `expected compatible, got: ${r.reason}`);
  return r.reason;
};
const breaking = (a, b) => {
  const r = check(a, b);
  assert.equal(r.breaking, true, `expected breaking, got: ${r.reason}`);
  return r.reason;
};
const json = (v) => JSON.stringify(v, null, 2);

describe('normalize', () => {
  test('strips one leading BOM and turns CRLF and lone CR into LF', () => {
    assert.equal(normalize('\uFEFFa\r\nb\rc\n'), 'a\nb\nc\n');
    assert.equal(normalize('\uFEFF\uFEFFx'), '\uFEFFx');
    assert.equal(normalize('a\uFEFFb'), 'a\uFEFFb');
  });

  test('keeps trailing spaces and tabs', () => {
    assert.equal(normalize('a  \t\r\n'), 'a  \t\n');
  });

  test('never throws on non-strings', () => {
    for (const v of [undefined, null, 5, {}, []]) assert.equal(normalize(v), '');
  });
});

describe('check: JSON', () => {
  test('added keys are compatible and named', () => {
    const reason = compatible(json({ user: { email: 'a' } }), json({ user: { email: 'a', phone: '1' } }));
    assert.match(reason, /only added keys: `user\.phone`/);
  });

  test('removed key is breaking and names the nested path', () => {
    assert.match(breaking(json({ user: { email: 'a', id: 1 } }), json({ user: { id: 1 } })), /removed key `user\.email`/);
  });

  test('reverse direction of an addition is a removal', () => {
    breaking(json({ a: 1, b: 2 }), json({ a: 1 }));
    compatible(json({ a: 1 }), json({ a: 1, b: 2 }));
  });

  test('changed type is breaking', () => {
    assert.match(breaking(json({ a: 1 }), json({ a: '1' })), /`a` changed type from number to string/);
    assert.match(breaking(json({ a: {} }), json({ a: [] })), /`a` changed type from object to array/);
    assert.match(breaking(json({ a: null }), json({ a: 0 })), /changed type from null to number/);
    assert.match(breaking('{}', '[]'), /`\(top level\)` changed type from object to array/);
  });

  test('changed scalar is breaking and shows both values', () => {
    assert.match(breaking(json({ v: 1 }), json({ v: 2 })), /`v` changed from 1 to 2/);
    assert.match(breaking(json({ s: 'a' }), json({ s: 'b' })), /`s` changed from "a" to "b"/);
    breaking(json({ b: true }), json({ b: false }));
  });

  test('key order and formatting never matter', () => {
    const reason = compatible('{"a":1,"b":{"c":[1,2]}}', '{\n  "b": { "c": [ 1, 2 ] },\n\t"a": 1\n}\n');
    assert.match(reason, /no changes/);
  });

  test('array that gained items at the end is compatible', () => {
    assert.match(compatible(json({ tags: ['a'] }), json({ tags: ['a', 'b', 'c'] })), /items at the end: 2 to `tags`/);
    compatible('[1]', '[1, 2]');
  });

  test('array that lost items is breaking', () => {
    assert.match(breaking(json({ tags: ['a', 'b'] }), json({ tags: ['a'] })), /array `tags` lost items: had 2, now 1/);
    breaking('[1, 2]', '[]');
  });

  test('array that was reordered or gained items at the front is breaking', () => {
    assert.match(breaking('["a","b"]', '["b","a"]'), /`\[0\]` changed from "a" to "b"/);
    breaking(json({ list: [1, 2] }), json({ list: [0, 1, 2] }));
  });

  test('objects inside arrays may gain keys but not lose them', () => {
    compatible(json([{ id: 1 }]), json([{ id: 1, name: 'x' }]));
    assert.match(breaking(json({ items: [{ id: 1, name: 'x' }] }), json({ items: [{ id: 1 }] })), /removed key `items\[0\]\.name`/);
  });

  test('odd keys are quoted in the path', () => {
    assert.match(breaking(json({ 'a.b': 1 }), json({})), /removed key `\["a\.b"\]`/);
  });

  test('JSON that stopped parsing is breaking', () => {
    assert.match(breaking('{"a":1}', '{"a":1'), /does not parse as JSON/);
  });

  test('a top-level scalar is not a JSON contract; text rules apply', () => {
    compatible('"x"', '"x"\nmore');
    breaking('1', '2');
  });
});

describe('check: text', () => {
  test('lines only added (anywhere, order kept) is compatible', () => {
    assert.equal(compatible('a\nb\n', 'a\nnew\nb\nend\n'), 'only added 2 lines');
    assert.equal(compatible('a', 'a\nb'), 'only added 1 line');
  });

  test('a removed or edited line is breaking and named with its line number', () => {
    const reason = breaking('intro\n\nGET /api/tasks returns { tasks }\n', 'intro\n\nGET /api/tasks returns { items }\n');
    assert.equal(reason, 'line 3 was removed or changed: `GET /api/tasks returns { tasks }`');
    breaking('a\nb\n', 'a\n');
  });

  test('reverse direction of an addition is breaking', () => {
    compatible('a\n', 'a\nb\n');
    breaking('a\nb\n', 'a\n');
  });

  test('reordered lines are breaking', () => {
    assert.match(breaking('one\ntwo\n', 'two\none\n'), /line 2 was removed or changed: `two`/);
  });

  test('whitespace-only changes are compatible', () => {
    assert.equal(compatible('a\nb\n', 'a   \n\n \t\nb\t \n'), 'only whitespace or blank lines changed');
    assert.equal(compatible('a\r\nb\r\n', 'a\nb\n'), 'no changes');
    assert.equal(compatible('\uFEFFsame', 'same'), 'no changes');
  });

  test('leading whitespace is meaningful', () => {
    breaking('  indented\n', 'indented\n');
  });

  test('empty old text is compatible with anything; empty new text breaks non-empty old', () => {
    assert.equal(compatible('', 'a\nb\n'), 'only added 2 lines');
    assert.equal(compatible('', ''), 'no changes');
    compatible('\n\n  \n', '');
    assert.match(breaking('a\n', ''), /line 1 was removed or changed/);
  });

  test('text that starts with { but is not JSON uses the line rules', () => {
    compatible('{ not json\nline two\n', '{ not json\nline two\nline three\n');
    breaking('{ not json\nline two\n', '{ not json\n');
  });

  test('old text that was not JSON may become JSON if every old line stays', () => {
    compatible('{"a":1}\nnotes', '{"a":1}\nnotes\n{"b":2}');
  });
});

describe('check: safety', () => {
  test('reason is one line of at most 200 characters', () => {
    const longLine = 'x'.repeat(5000);
    const longKey = 'k\n'.repeat(500);
    const manyKeys = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`key_number_${i}`, i]));
    const cases = [
      check(`${longLine}\n`, 'y\n'),
      check(json({ [longKey]: 1 }), '{}'),
      check('{}', json(manyKeys)),
      check(json({ v: longLine }), json({ v: 'z' })),
    ];
    for (const r of cases) {
      assert.ok(r.reason.length <= MAX_REASON, `reason is ${r.reason.length} chars`);
      assert.doesNotMatch(r.reason, /[\n\r\t]/);
    }
    assert.match(cases[2].reason, /and \d+ more$/);
  });

  test('never throws and treats non-text as breaking', () => {
    for (const [a, b] of [[undefined, 'x'], ['x', null], [5, {}]]) {
      const r = check(a, b);
      assert.equal(r.breaking, true);
      assert.equal(typeof r.reason, 'string');
    }
  });

  test('an internal error is breaking, not a throw', () => {
    // Deep enough to exhaust the recursive walk's stack on any default Node.
    const deep = '['.repeat(200000) + ']'.repeat(200000);
    let r;
    assert.doesNotThrow(() => {
      r = check(deep, deep);
    });
    assert.equal(typeof r.breaking, 'boolean');
  });

  test('same input gives the same answer', () => {
    const a = json({ a: 1, b: [1, 2], c: { d: 'x' } });
    const b = json({ c: { d: 'y' }, a: 1, b: [1, 2] });
    assert.deepEqual(check(a, b), check(a, b));
  });

  test('a 1 MB text and a 1 MB JSON contract check well under a second', () => {
    const lines = Array.from({ length: 40000 }, (_, i) => `line ${i} of a fairly ordinary contract`);
    const oldText = lines.join('\n');
    const newText = `${lines.join('\n')}\nadded`;
    const big = Object.fromEntries(Array.from({ length: 30000 }, (_, i) => [`key${i}`, { id: i, name: `n${i}` }]));
    const bigNew = { ...big, extra: true };
    assert.ok(Buffer.byteLength(oldText) > 1_000_000 * 0.9);
    const t0 = process.hrtime.bigint();
    compatible(oldText, newText);
    breaking(oldText, newText.replace('line 39999', 'changed'));
    compatible(JSON.stringify(big), JSON.stringify(bigNew));
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    assert.ok(ms < 1000, `took ${ms} ms`);
  });
});
