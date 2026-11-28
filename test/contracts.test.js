const DATA_DIR = require('./helpers/temp-data-dir');
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const contracts = require('../lib/contracts');
const store = require('../lib/store');

const CONTRACTS_DIR = path.join(DATA_DIR, 'contracts');
const rejects400 = (fn) => assert.throws(fn, (e) => e instanceof contracts.ContractError && e.status === 400);

describe('lib/contracts', () => {
  test('first publish is version 1 and writes content plus index', () => {
    const { contract, created } = contracts.publish({ name: 'api-shape', content: 'hello\n', taskId: 'abc' });
    assert.equal(created, true);
    assert.equal(contract.version, 1);
    assert.equal(contract.name, 'api-shape');
    assert.equal(contract.ext, 'txt');
    assert.equal(contract.taskId, 'abc');
    assert.equal(contract.bytes, 6);
    assert.match(contract.sha256, /^[0-9a-f]{64}$/);
    assert.ok(!Number.isNaN(Date.parse(contract.publishedAt)));
    assert.equal(fs.readFileSync(path.join(CONTRACTS_DIR, 'api-shape', '1.txt'), 'utf8'), 'hello\n');
    const index = JSON.parse(fs.readFileSync(path.join(CONTRACTS_DIR, 'index.json'), 'utf8'));
    assert.deepEqual(index['api-shape'].versions, [contract]);
  });

  test('changed content increments the version by one, each keeps its own file', () => {
    contracts.publish({ name: 'inc', content: 'one', ext: 'md' });
    const v2 = contracts.publish({ name: 'inc', content: 'two', ext: 'json' }).contract;
    const v3 = contracts.publish({ name: 'inc', content: 'three' }).contract;
    assert.deepEqual([v2.version, v3.version], [2, 3]);
    assert.equal(contracts.get('inc', 1).content, 'one');
    assert.equal(contracts.get('inc', '2').contract.ext, 'json');
    assert.equal(contracts.get('inc').content, 'three');
    assert.equal(contracts.get('inc').contract.version, 3);
  });

  test('same sha as the latest version is a no-op returning the existing version', () => {
    const first = contracts.publish({ name: 'same', content: 'x', taskId: 'first' });
    const again = contracts.publish({ name: 'same', content: 'x', taskId: 'second' });
    assert.equal(again.created, false);
    assert.deepEqual(again.contract, first.contract);
    assert.equal(contracts.get('same').contract.version, 1);
    assert.deepEqual(fs.readdirSync(path.join(CONTRACTS_DIR, 'same')), ['1.txt']);
  });

  test('republishing an OLDER body is a new version (only the latest sha is compared)', () => {
    contracts.publish({ name: 'flip', content: 'a' });
    contracts.publish({ name: 'flip', content: 'b' });
    const back = contracts.publish({ name: 'flip', content: 'a' });
    assert.equal(back.created, true);
    assert.equal(back.contract.version, 3);
  });

  test('CRLF and BOM are normalised; multi-byte text and trailing spaces are kept', () => {
    const body = '\ufeffline1  \r\nline2\r\u00e9\u4e2d\ud83d\ude00\r\n';
    const stored = 'line1  \nline2\n\u00e9\u4e2d\ud83d\ude00\n';
    const { contract } = contracts.publish({ name: 'crlf', content: body });
    assert.equal(contract.bytes, Buffer.byteLength(stored));
    assert.equal(contract.sha256, crypto.createHash('sha256').update(stored).digest('hex'));
    assert.equal(contracts.get('crlf').content, stored);
    assert.equal(fs.readFileSync(path.join(CONTRACTS_DIR, 'crlf', '1.txt'), 'utf8'), stored);
  });

  // Regression: the store hashed raw text, so an editor that saved CRLF or
  // added a BOM produced a new version with no visible change.
  test('a CRLF or BOM copy of the latest version is a no-op', () => {
    const lf = contracts.publish({ name: 'eol', content: 'a\nb\n' });
    const crlf = contracts.publish({ name: 'eol', content: 'a\r\nb\r\n' });
    const bom = contracts.publish({ name: 'eol', content: '\ufeffa\nb\n' });
    const cr = contracts.publish({ name: 'eol', content: 'a\rb\r' });
    for (const r of [crlf, bom, cr]) {
      assert.equal(r.created, false);
      assert.deepEqual(r.contract, lf.contract);
    }
    assert.equal(contracts.get('eol').contract.version, 1);
  });

  test('a version stored raw with CRLF by an older board dedupes against its LF copy', () => {
    const indexFile = path.join(CONTRACTS_DIR, 'index.json');
    const index = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
    const raw = 'old\r\nboard\r\n';
    fs.mkdirSync(path.join(CONTRACTS_DIR, 'raw-eol'), { recursive: true });
    fs.writeFileSync(path.join(CONTRACTS_DIR, 'raw-eol', '1.txt'), raw);
    index['raw-eol'] = {
      versions: [{ name: 'raw-eol', version: 1, sha256: crypto.createHash('sha256').update(raw).digest('hex'), taskId: null, publishedAt: new Date().toISOString(), ext: 'txt', bytes: raw.length }],
    };
    fs.writeFileSync(indexFile, JSON.stringify(index));
    const r = contracts.publish({ name: 'raw-eol', content: 'old\nboard\n' });
    assert.equal(r.created, false);
    assert.equal(r.contract.version, 1);
    assert.equal(r.contract.compat, null);
  });

  test('compat is null on v1 and the checker answer on later versions', () => {
    const v1 = contracts.publish({ name: 'cmp', content: 'GET /a\n' }).contract;
    assert.equal(v1.compat, null);
    const v2 = contracts.publish({ name: 'cmp', content: 'GET /a\nGET /b\n' }).contract;
    assert.deepEqual(v2.compat, { breaking: false, reason: 'only added 1 line' });
    const v3 = contracts.publish({ name: 'cmp', content: 'GET /b\n' }).contract;
    assert.equal(v3.compat.breaking, true);
    assert.match(v3.compat.reason, /line 1 was removed or changed: `GET \/a`/);
    const stored = JSON.parse(fs.readFileSync(path.join(CONTRACTS_DIR, 'index.json'), 'utf8')).cmp.versions;
    assert.deepEqual(stored.map((v) => v.compat), [null, v2.compat, v3.compat]);
    assert.deepEqual(Object.keys(v3), ['name', 'version', 'sha256', 'taskId', 'publishedAt', 'ext', 'bytes', 'compat']);
  });

  test('JSON contracts are compared as JSON', () => {
    contracts.publish({ name: 'cmp-json', content: '{"user":{"email":"a"}}', ext: 'json' });
    const v2 = contracts.publish({ name: 'cmp-json', content: '{\n  "user": { "email": "a", "phone": "1" }\n}\n', ext: 'json' });
    assert.deepEqual(v2.contract.compat, { breaking: false, reason: 'only added keys: `user.phone`' });
  });

  test('list() reports lastBreaking for none, one and several breaking versions', () => {
    contracts.publish({ name: 'lb-none', content: 'a' });
    contracts.publish({ name: 'lb-none', content: 'a\nb' });
    contracts.publish({ name: 'lb-one', content: 'a' });
    contracts.publish({ name: 'lb-one', content: 'z' });
    contracts.publish({ name: 'lb-one', content: 'z\ny' });
    for (const c of ['a', 'b', 'b\nc', 'd', 'd\ne']) contracts.publish({ name: 'lb-many', content: c });
    const rows = Object.fromEntries(contracts.list().map((r) => [r.name, r]));
    assert.equal(rows['lb-none'].lastBreaking, 0);
    assert.equal(rows['lb-one'].lastBreaking, 2);
    assert.equal(rows['lb-one'].version, 3);
    assert.equal(rows['lb-many'].lastBreaking, 4);
    assert.equal(rows['lb-many'].compat.breaking, false);
    contracts.publish({ name: 'lb-single', content: 'only' });
    assert.equal(contracts.list().find((r) => r.name === 'lb-single').lastBreaking, 0);
  });

  test('get() returns every version oldest first with its compat', () => {
    contracts.publish({ name: 'hist', content: 'a' });
    contracts.publish({ name: 'hist', content: 'a\nb' });
    contracts.publish({ name: 'hist', content: 'c' });
    for (const res of [contracts.get('hist'), contracts.get('hist', 1)]) {
      assert.deepEqual(res.versions.map((v) => v.version), [1, 2, 3]);
      assert.deepEqual(Object.keys(res.versions[0]), ['version', 'sha256', 'publishedAt', 'compat']);
      assert.deepEqual(res.versions.map((v) => v.compat && v.compat.breaking), [null, false, true]);
    }
    assert.equal(contracts.get('hist', 1).contract.compat, null);
    assert.equal(contracts.get('hist').contract.compat.breaking, true);
  });

  test('an index written without compat fields reads back as legacy', () => {
    const indexFile = path.join(CONTRACTS_DIR, 'index.json');
    const good = fs.readFileSync(indexFile, 'utf8');
    const index = JSON.parse(good);
    const at = new Date().toISOString();
    const legacy = (version, extra = {}) => ({ name: 'legacy', version, sha256: 'x'.repeat(64), taskId: null, publishedAt: at, ext: 'txt', bytes: 1, ...extra });
    fs.mkdirSync(path.join(CONTRACTS_DIR, 'legacy'), { recursive: true });
    for (const v of [1, 2, 3, 4]) fs.writeFileSync(path.join(CONTRACTS_DIR, 'legacy', `${v}.txt`), String(v));
    index.legacy = {
      versions: [legacy(1), legacy(2), legacy(3, { compat: { breaking: 'no', reason: 5 } }), legacy(4, { compat: { breaking: false, reason: 'fine' } })],
    };
    fs.writeFileSync(indexFile, JSON.stringify(index));
    try {
      const LEGACY = { breaking: true, reason: 'published before compatibility checks' };
      const { versions, contract } = contracts.get('legacy', 2);
      assert.deepEqual(contract.compat, LEGACY);
      assert.deepEqual(versions.map((v) => v.compat), [null, LEGACY, LEGACY, { breaking: false, reason: 'fine' }]);
      const row = contracts.list().find((r) => r.name === 'legacy');
      assert.equal(row.lastBreaking, 3);
      assert.deepEqual(row.compat, { breaking: false, reason: 'fine' });
    } finally {
      fs.writeFileSync(indexFile, good);
    }
  });

  test('a missing previous file still publishes, marked breaking', () => {
    contracts.publish({ name: 'lost', content: 'one' });
    fs.rmSync(path.join(CONTRACTS_DIR, 'lost', '1.txt'));
    const v2 = contracts.publish({ name: 'lost', content: 'two' }).contract;
    assert.equal(v2.version, 2);
    assert.deepEqual(v2.compat, { breaking: true, reason: 'the previous version could not be read' });
  });

  test('taskId defaults to null', () => {
    assert.equal(contracts.publish({ name: 'no-task', content: 'x' }).contract.taskId, null);
  });

  test('list returns the latest metadata per name, sorted, without content', () => {
    contracts.publish({ name: 'zz-list', content: 'v1' });
    contracts.publish({ name: 'zz-list', content: 'v2' });
    contracts.publish({ name: 'aa-list', content: 'only' });
    const rows = contracts.list();
    const names = rows.map((r) => r.name);
    assert.deepEqual(names, [...names].sort());
    assert.equal(rows.find((r) => r.name === 'zz-list').version, 2);
    assert.ok(rows.every((r) => !('content' in r)));
  });

  test('index and content survive a module reload', () => {
    contracts.publish({ name: 'persist', content: 'kept' });
    for (const id of Object.keys(require.cache)) {
      if (/lib[\\/](contracts|store)\.js$/.test(id)) delete require.cache[id];
    }
    const fresh = require('../lib/contracts');
    assert.notEqual(fresh, contracts);
    assert.equal(fresh.get('persist').content, 'kept');
    assert.equal(fresh.publish({ name: 'persist', content: 'kept' }).created, false);
    assert.equal(fresh.publish({ name: 'persist', content: 'next' }).contract.version, 2);
  });

  test('names that collide with Object.prototype members behave like any other name', () => {
    assert.throws(() => contracts.get('constructor'), { status: 404 });
    assert.equal(contracts.publish({ name: 'constructor', content: 'x' }).contract.version, 1);
    assert.equal(contracts.get('constructor').content, 'x');
  });

  test('unknown name and unknown version are 404', () => {
    assert.throws(() => contracts.get('nope'), (e) => e.status === 404);
    assert.throws(() => contracts.get('inc', 99), (e) => e.status === 404);
  });

  describe('validation', () => {
    test('rejects bad names, including path traversal', () => {
      const badNames = [
        '', undefined, null, 42, {}, 'Upper', 'has space', '-lead', '.lead', '_lead', 'a/b', 'a\\b',
        '../x', '..', 'a..b', 'a/../b', '/abs', 'C:\\x', 'x'.repeat(65), 'tab\t', 'nul\0', 'trail.', 'con', 'nul',
        'com1', 'lpt9', 'con.txt', 'aux.v1', '%2e%2e',
      ];
      for (const name of badNames) {
        rejects400(() => contracts.publish({ name, content: 'x' }));
        rejects400(() => contracts.get(name));
      }
      assert.equal(contracts.publish({ name: 'x'.repeat(64), content: 'x' }).created, true);
      assert.equal(contracts.publish({ name: 'a.b_c-d', content: 'x' }).created, true);
    });

    test('rejects bad ext', () => {
      for (const ext of ['', '.txt', 'TXT', 'a/b', '../x', 'x'.repeat(11), 'tx t', 7, {}]) {
        rejects400(() => contracts.publish({ name: 'ext-bad', content: 'x', ext }));
      }
      assert.equal(contracts.publish({ name: 'ext-ok', content: 'x', ext: 'x'.repeat(10) }).created, true);
    });

    test('rejects NUL bytes and non-string content', () => {
      rejects400(() => contracts.publish({ name: 'bin', content: 'a\0b' }));
      for (const content of [undefined, null, 5, {}, ['x'], Buffer.from('x')]) {
        rejects400(() => contracts.publish({ name: 'bin', content }));
      }
    });

    test('enforces the 1 MB limit in bytes, not characters', () => {
      assert.equal(contracts.publish({ name: 'big', content: 'a'.repeat(contracts.MAX_BYTES) }).created, true);
      rejects400(() => contracts.publish({ name: 'big2', content: 'a'.repeat(contracts.MAX_BYTES + 1) }));
      // 524289 two-byte characters is under the limit as a string length but over it in bytes.
      rejects400(() => contracts.publish({ name: 'big2', content: '\u00e9'.repeat(contracts.MAX_BYTES / 2 + 1) }));
    });

    test('rejects a bad taskId and a bad version', () => {
      for (const taskId of ['', 7, {}, 'x'.repeat(101)]) {
        rejects400(() => contracts.publish({ name: 'tid', content: 'x', taskId }));
      }
      for (const v of ['0', '-1', '1.5', 'abc', '1e2', '01', '../1', '']) {
        rejects400(() => contracts.get('inc', v));
      }
    });

    test('a rejected publish leaves nothing behind', () => {
      assert.throws(() => contracts.publish({ name: 'ghost', content: 'a\0' }));
      assert.equal(fs.existsSync(path.join(CONTRACTS_DIR, 'ghost')), false);
      assert.ok(!contracts.list().some((r) => r.name === 'ghost'));
    });
  });

  test('a corrupt index is an error, not an empty store', () => {
    const indexFile = path.join(CONTRACTS_DIR, 'index.json');
    const good = fs.readFileSync(indexFile, 'utf8');
    fs.writeFileSync(indexFile, '{not json');
    try {
      assert.throws(() => contracts.publish({ name: 'after-corrupt', content: 'x' }), SyntaxError);
      assert.equal(fs.readFileSync(indexFile, 'utf8'), '{not json', 'not overwritten');
    } finally {
      fs.writeFileSync(indexFile, good);
    }
  });

  test('a hand-edited index cannot steer the content path', () => {
    const indexFile = path.join(CONTRACTS_DIR, 'index.json');
    const good = fs.readFileSync(indexFile, 'utf8');
    const index = JSON.parse(good);
    index.evil = { versions: [{ name: 'evil', version: 1, ext: '../../../tasks', sha256: 'x', bytes: 1 }] };
    fs.writeFileSync(indexFile, JSON.stringify(index));
    try {
      rejects400(() => contracts.get('evil'));
    } finally {
      fs.writeFileSync(indexFile, good);
    }
  });
});

describe('lib/contracts hand marks', () => {
  const indexFile = path.join(CONTRACTS_DIR, 'index.json');
  const readIndex = () => JSON.parse(fs.readFileSync(indexFile, 'utf8'));
  const rowOf = (name) => contracts.list().find((c) => c.name === name);
  const rejects = (status, message, fn) =>
    assert.throws(fn, (e) => e instanceof contracts.ContractError && e.status === status && message.test(e.message));
  const publishBroken = (name) => {
    contracts.publish({ name, content: 'a\nb\n' });
    contracts.publish({ name, content: 'a\n' });
  };

  test('marking lifts the verdict and lastBreaking, keeps the stored compat, and undo restores both', () => {
    publishBroken('hand');
    const stored = readIndex().hand.versions[1].compat;
    assert.equal(rowOf('hand').lastBreaking, 2);

    const manual = { breaking: false, reason: 'marked not breaking by hand', manual: true };
    const marked = contracts.markNotBreaking('hand', '2');
    assert.deepEqual(marked.contract, contracts.get('hand', 2).contract);
    assert.deepEqual(marked.contract.compat, manual);
    assert.equal(rowOf('hand').lastBreaking, 0);
    assert.deepEqual(rowOf('hand').compat, manual);
    assert.ok(!('compatOverride' in rowOf('hand')));
    assert.deepEqual(contracts.get('hand').versions[1].compat, manual);
    const meta = readIndex().hand.versions[1];
    assert.deepEqual(meta.compat, stored);
    assert.equal(meta.compatOverride.breaking, false);
    assert.ok(!Number.isNaN(Date.parse(meta.compatOverride.at)));

    let changes = 0;
    const cleared = contracts.clearOverride('hand', 2, () => changes++);
    assert.deepEqual(cleared.contract.compat, stored);
    assert.equal(rowOf('hand').lastBreaking, 2);
    assert.ok(!('compatOverride' in readIndex().hand.versions[1]));

    const before = fs.statSync(indexFile).mtimeMs;
    const text = fs.readFileSync(indexFile, 'utf8');
    assert.deepEqual(contracts.clearOverride('hand', 2, () => changes++), cleared);
    assert.equal(changes, 1);
    assert.equal(fs.readFileSync(indexFile, 'utf8'), text);
    assert.equal(fs.statSync(indexFile).mtimeMs, before);
  });

  test('marking the newest breaking version leaves an older one as lastBreaking', () => {
    publishBroken('two-breaks');
    contracts.publish({ name: 'two-breaks', content: 'z\n' });
    contracts.markNotBreaking('two-breaks', 3);
    assert.equal(rowOf('two-breaks').lastBreaking, 2);
  });

  test('refuses version 1, a version that is not breaking and an unknown one', () => {
    contracts.publish({ name: 'refuse', content: 'a\n' });
    contracts.publish({ name: 'refuse', content: 'a\nb\n' });
    rejects(400, /^version 1 has nothing before it to break$/, () => contracts.markNotBreaking('refuse', 1));
    rejects(409, /^v2 is not marked breaking$/, () => contracts.markNotBreaking('refuse', 2));
    rejects(404, /no version 9/, () => contracts.markNotBreaking('refuse', 9));
    rejects(404, /no version 2/, () => contracts.markNotBreaking('nobody', 2));
    rejects(404, /no version 9/, () => contracts.clearOverride('refuse', 9));
    rejects400(() => contracts.markNotBreaking('../x', 2));
    rejects400(() => contracts.clearOverride('refuse', 'abc'));

    publishBroken('twice');
    contracts.markNotBreaking('twice', 2);
    rejects(409, /^v2 is not marked breaking$/, () => contracts.markNotBreaking('twice', 2));
  });

  test('a hand edited compatOverride that is not a literal false is ignored', () => {
    publishBroken('edited');
    const stored = readIndex().edited.versions[1].compat;
    for (const junk of [{ breaking: true }, { breaking: 'false' }, 'false', false, null, {}]) {
      const index = readIndex();
      index.edited.versions[1].compatOverride = junk;
      fs.writeFileSync(indexFile, JSON.stringify(index));
      assert.deepEqual(contracts.get('edited').contract.compat, stored, JSON.stringify(junk));
      assert.equal(rowOf('edited').lastBreaking, 2, JSON.stringify(junk));
    }
  });
});

describe('store.writeFileAtomic', () => {
  test('writes strings and Buffers, leaves no tmp file, overwrites in place', () => {
    const file = path.join(DATA_DIR, 'plain.txt');
    store.writeFileAtomic(file, 'one');
    store.writeFileAtomic(file, Buffer.from('two'));
    assert.equal(fs.readFileSync(file, 'utf8'), 'two');
    assert.deepEqual(fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.tmp')), []);
  });

  test('retries the rename while the file is held, like writeJsonAtomic', () => {
    const file = path.join(DATA_DIR, 'held.txt');
    const realRename = fs.renameSync;
    let calls = 0;
    fs.renameSync = (from, to) => {
      if (++calls <= 2) throw Object.assign(new Error('EBUSY: simulated'), { code: 'EBUSY' });
      return realRename(from, to);
    };
    try {
      store.writeFileAtomic(file, 'finally');
    } finally {
      fs.renameSync = realRename;
    }
    assert.equal(calls, 3);
    assert.equal(fs.readFileSync(file, 'utf8'), 'finally');
  });
});
