// node test.js : builds throwaway repos and tries to break git-snow. No dependencies.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), { execFileSync, spawnSync } = require('child_process');
const g = require('./git-snow.js'), tool = path.join(__dirname, 'git-snow.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git-snow-'));
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.org' };
const git = (dir, args, more) => execFileSync('git', ['-C', dir, ...args], { env: { ...env, ...more }, stdio: 'pipe' });
const repo = (name, commits) => { const d = path.join(tmp, name); fs.mkdirSync(d); git(d, ['init', '-q']); for (const [text, date] of commits) git(d, ['commit', '-q', '--allow-empty', '-m', text], date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}); return d; };
const run = (...a) => spawnSync('node', [tool, ...a], { encoding: 'utf8', cwd: tmp });
const now = new Date(Date.UTC(2026, 11, 24));
const tests = {
  'words'() {
    for (const [s, k] of [['fix: x', 'fix'], ['Fixes #12', 'fix'], ['Revert "fix typo"', 'revert'], ['fix typo', 'oops'], ['bugfix for y', 'fix'], ['prefix the path', undefined], ['add fixture', undefined], ['debug output', undefined], ['Reverted "Fixed #1 -- a bug"', 'revert'], ['gh-12: Revert "fix y"', 'revert'], ['[docs] partially revert z', 'revert'], ['explain how to revert', undefined], ['fix: a crash on revert', 'fix'], ['reversion of x', undefined], ['', undefined]]) assert.strictEqual(g.kindOf(s), k, s);
  },
  'months over a year boundary'() {
    const m = g.monthList(new Date(Date.UTC(2027, 0, 31)));
    assert.deepStrictEqual([m.length, m[0], m[11]], [12, '2026-02', '2027-01']);
  },
  'window: 12 months ago is out, 11 is in, merges are out'() {
    const d = repo('window', [['fix old', '2025-12-31T12:00:00Z'], ['fix edge', '2026-01-01T12:00:00Z'], ['add thing', '2026-05-05T12:00:00Z'], ['fix new', '2026-12-24T01:00:00Z']]);
    git(d, ['checkout', '-q', '-b', 'side', 'HEAD~1']); git(d, ['commit', '-q', '--allow-empty', '-m', 'side work'], { GIT_AUTHOR_DATE: '2026-06-01T12:00:00Z' }); git(d, ['merge', '-q', '--no-ff', '-m', 'fix by merge', '@{-1}']);
    const D = g.readRepo(d, now), all = D.months.flatMap(m => m.commits.map(c => c.text));
    assert.deepStrictEqual([D.all, all], [4, ['fix edge', 'fix new']]);
  },
  'hostile subject stays text'() {
    const evil = 'fix </script><script>PWNED=1</script><!--   ${1} `x` "q" \\ \t end', d = repo('evil', [[evil]]);
    const html = g.page(g.readRepo(d, new Date()));
    assert.strictEqual(html.match(/<\/script/g).length, 1); assert(!html.includes('<!-- '));
    const js = html.match(/<script>([\s\S]*)<\/script>/)[1], el = () => ({ handlers: {}, setAttribute() {}, addEventListener(n, f) { this.handlers[n] = f; }, getContext: () => ({ putImageData(i) { ctx.shown = i; } }), getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 225 }) });
    const els = { c: el(), say: el(), again: el() }, ctx = { document: { getElementById: i => els[i] }, matchMedia: () => ({ matches: false }), ImageData: function (a, w, h) { Object.assign(this, { a, w, h }); }, requestAnimationFrame: f => { ctx.next = f; } };
    vm.runInNewContext(js + ';globalThis.S=S;', ctx);
    for (let t = 0, n = 0; ctx.next && n < 5000; n++, t += 16.7) { const f = ctx.next; ctx.next = null; f(t); }
    assert(!ctx.next, 'the animation ends'); assert.strictEqual(ctx.PWNED, undefined);
    const f = ctx.S.flakes.flat()[0]; els.c.handlers.pointermove({ clientX: f.x + 1.5, clientY: f.y + 1.5 });
    assert(els.say.textContent.includes('</script><script>PWNED=1'), 'shown as plain text');
    // a finger is less exact than a mouse, and a tap may never move
    const at = (n, pointerType, dx) => { els.c.handlers[n]({ pointerType, clientX: f.x + 1.5 + dx, clientY: f.y + 1.5 }); return els.say.textContent.includes('PWNED=1'); };
    assert.deepStrictEqual([at('pointerdown', 'touch', 10), at('pointerdown', 'touch', 30), at('pointermove', 'mouse', 10), at('pointermove', 'mouse', 2)], [true, false, false, true]);
    els.again.handlers.click(); ctx.next(0); assert(!at('pointermove', 'mouse', 0), 'names a flake that has not landed yet');
    assert(html.includes('<meta name="viewport" content="width=device-width">'));
  },
  'no commit is lost or drawn twice, small and huge'() {
    for (const n of [0, 1, 9, 331, 332, 5000]) {
      const D = { name: 'x', all: n, months: g.monthList(now).map((m, i) => ({ m, commits: i === 11 ? Array.from({ length: n }, (_, q) => ({ kind: ['fix', 'oops', 'revert'][q % 3], hash: 'h' + q, date: m, text: 't' })) : [] })) };
      const s = g.scene(D), fl = s.flakes.flat(), got = fl.flatMap(f => f.commits.map(c => c.hash));
      assert.strictEqual(new Set(got).size, n); assert.strictEqual(got.length, n);
      assert.strictEqual(new Set(fl.map(f => f.x + ',' + f.y)).size, fl.length, 'two flakes in one place at n=' + n);
      assert(fl.every(f => f.commits.every(c => c.kind === f.kind)));
      assert(fl.every(f => s.at(f.x + 1.5, f.y + 1.5, 16, s.end) === f), 'points at a neighbour');
      assert.strictEqual(s.legend, fl.length === n ? 'ONE FLAKE, ONE COMMIT.' : 'ONE FLAKE, UP TO ' + Math.max(...fl.map(f => f.commits.length)) + ' COMMITS.');
      s.draw(s.end); for (const f of fl) { const i = ((f.y + 1) * s.W + f.x + 1) * 4; assert(f.c.every((v, q) => Math.abs(v - s.px[i + q]) <= 1), 'a flake has not landed at the end'); }
      const a = s.px.slice(); s.draw(s.end + 500); assert.deepStrictEqual(a, s.px, 'moves after the end');
    }
  },
  '--no-text leaves no subject and no hash in the page'() {
    const d = repo('secret', [['fix the SECRETWORD leak']]), h = git(d, ['log', '--format=%h']).toString().trim();
    assert.strictEqual(run(d, '--html', 'plain.html').status, 0); assert(fs.readFileSync(path.join(tmp, 'plain.html'), 'utf8').includes('SECRETWORD'));
    assert.strictEqual(run(d, '--no-text', '--html', 's.html').status, 0);
    const html = fs.readFileSync(path.join(tmp, 's.html'), 'utf8'); assert(!html.includes('SECRETWORD')); assert(!html.includes(h));
  },
  'bare and shallow clones'() {
    const d = repo('full', [['fix a'], ['fix b'], ['fix c']]);
    git(tmp, ['clone', '-q', '--bare', d, 'b.git']); assert.strictEqual(g.readRepo(path.join(tmp, 'b.git'), new Date()).name, 'b');
    git(tmp, ['clone', '-q', '--depth', '1', 'file://' + d, 'sh']); const r = run('sh', '--png', 'sh.png');
    assert.strictEqual(r.status, 0); assert(/shallow/.test(r.stderr)); assert(/^1 fixes/.test(r.stdout));
  },
  'the picture says when the clone is shallow'() {
    const D = { name: 'x', all: 0, months: g.monthList(now).map(m => ({ m, commits: [] })) };
    assert.notDeepStrictEqual(g.scene({ ...D, shallow: true }).px, g.scene({ ...D, shallow: false }).px);
  },
  'errors say so and write nothing'() {
    fs.mkdirSync(path.join(tmp, 'plain')); repo('empty', []);
    const before = fs.readdirSync(tmp).length;
    const e = { ...process.env, GIT_CEILING_DIRECTORIES: tmp };
    for (const a of [['plain'], ['empty'], ['nowhere']]) { const r = spawnSync('node', [tool, ...a], { encoding: 'utf8', cwd: tmp, env: e }); assert.strictEqual(r.status, 1, a + r.stdout); assert(r.stderr.startsWith('git-snow: ')); }
    for (const a of [['--html'], ['--html', '--png'], ['--nope'], ['a', 'b']]) assert.strictEqual(run(...a).status, 2, String(a));
    assert.strictEqual(fs.readdirSync(tmp).length, before);
  },
};
let bad = 0;
for (const [n, f] of Object.entries(tests)) try { f(); console.log('ok   ' + n); } catch (e) { bad++; console.log('FAIL ' + n + '\n     ' + String(e.message).split('\n').slice(0, 6).join('\n     ')); }
fs.rmSync(tmp, { recursive: true, force: true });
process.exitCode = bad ? 1 : 0;
