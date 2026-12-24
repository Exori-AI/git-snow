// node test-carol.js : tries to break git-carol, and measures the pitch of every note in the finished sound. No dependencies.
'use strict';
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path'), vm = require('vm'), { execFileSync, spawnSync } = require('child_process');
const g = require('./git-carol.js'), tool = path.join(__dirname, 'git-carol.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'git-carol-'));
const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.org' };
const git = (dir, args, more) => execFileSync('git', ['-C', dir, ...args], { env: { ...env, ...more }, stdio: 'pipe' });
const repo = (name, commits) => { const d = path.join(tmp, name); fs.mkdirSync(d); git(d, ['init', '-q']); for (const [text, date] of commits) git(d, ['commit', '-q', '--allow-empty', '-m', text], date ? { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } : {}); return d; };
const run = (...a) => spawnSync('node', [tool, ...a], { encoding: 'utf8', cwd: tmp });
const now = new Date('2026-12-24T12:00:00Z'), day = 864e5;
const fake = (slices, more) => ({ name: 'x', all: 9, shallow: false, start: +now - 365 * day, end: +now, slices, ...more });

// The pitch the ear follows, read from the third harmonic of a stretch of sound. Knows nothing about how the sound was made.
const pitch = (w, from, d, near) => {
  const R = w.readUInt32LE(24), s0 = Math.floor((from + .05) * R), len = Math.floor((d - .07) * R); let best = [0, 0];
  for (let c = -140; c <= 40; c += 4) {
    const f = near * 3 * 2 ** (c / 1200); let a = 0, b = 0;
    for (let i = 0; i < len; i++) { const v = w.readInt16LE(44 + (s0 + i) * 2) * (.5 - .5 * Math.cos(2 * Math.PI * i / len)), p = 2 * Math.PI * f * i / R; a += v * Math.cos(p); b += v * Math.sin(p); }
    if (a * a + b * b > best[0]) best = [a * a + b * b, c];
  }
  return best[1];
};

const tests = {
  'the same words count as in git-snow'() {
    const snow = fs.readFileSync(path.join(__dirname, 'git-snow.js'), 'utf8').match(/const KINDS = [\s\S]*?\n\];/)[0];
    assert(fs.readFileSync(tool, 'utf8').includes(snow));
  },
  'tune and chords are equally long'() {
    const sum = a => a.reduce((s, [x]) => s + x, 0);
    for (const [k, t] of Object.entries(g.TUNES)) assert.strictEqual(sum(t.notes.map(n => [n[1]])), sum(t.chords), k);
  },
  'each commit lands in the right slice, merges and the rest stay out'() {
    const at = d => new Date(+now - d * day).toISOString();
    const d = repo('window', [['fix too old', at(366)], ['fix first', at(364.9)], ['add thing', at(200)], ['fix middle', at(182.4)], ['fix last', at(0.01)], ['fix from the future', at(-2)]]);
    git(d, ['checkout', '-q', '-b', 'side', 'HEAD~1']); git(d, ['commit', '-q', '--allow-empty', '-m', 'side work'], { GIT_AUTHOR_DATE: at(100) }); git(d, ['merge', '-q', '--no-ff', '-m', 'fix by merge', '@{-1}'], { GIT_AUTHOR_DATE: at(50) });
    const D = g.readRepo(d, now, 10);
    assert.deepStrictEqual([D.all, D.slices], [5, [1, 0, 0, 0, 0, 1, 0, 0, 0, 1]]);
  },
  'every note is as flat as its slice says, in both tunes'() {
    for (const t of Object.values(g.TUNES)) for (const slices of [t.notes.map((_, i) => i * 7 % 23), t.notes.map(() => 0), t.notes.map((_, i) => i === 3 ? 4000 : 1)]) {
      const most = Math.max(...slices), P = g.plan(fake(slices), t), w = g.wav(P, t); let at = 1;
      t.notes.forEach(([semi, len], i) => { const d = len * t.eighth, want = most ? -slices[i] * Math.min(10, 100 / most) : 0, got = pitch(w, at, d, 261.6256 * 2 ** (semi / 12)); at += d; assert(Math.abs(got - want) <= 8, `${t.title} note ${i}: wanted ${want}, measured ${got}`); });
    }
  },
  'the sound is loud from first note to last, never clips, and ends in silence'() {
    const t = g.TUNES['silent-night'], w = g.wav(g.plan(fake(t.notes.map(() => 5)), t), t), n = (w.length - 44) / 2, R = 22050;
    const rms = (a, b) => { let e = 0; for (let i = a; i < b; i++) e += w.readInt16LE(44 + i * 2) ** 2; return Math.sqrt(e / (b - a)) / 32768; };
    for (let s = 1; s < 34; s++) assert(rms(s * R, s * R + R) > .15, 'quiet at ' + s);
    assert(rms(n - 200, n) < .002); let top = 0; for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(w.readInt16LE(44 + i * 2))); assert(top > 28000 && top <= 29000);
    assert.strictEqual(w.readUInt32LE(40), w.length - 44); assert.strictEqual(w.readUInt32LE(4), w.length - 8);
  },
  'candles light one after another, and the total comes at the end'() {
    const t = g.TUNES['auld-lang-syne'], P = g.plan(fake(t.notes.map((_, i) => i % 5)), t), s = g.scene(P), lit = () => P.notes.filter((n, i) => { const x = 14 + i * (400 - 36) / P.notes.length | 0, z = (195 * 400 + x + 1) * 4; return s.px[z] > 150; }).length;
    s.draw(0); assert.strictEqual(lit(), 0);
    P.notes.forEach((n, i) => { s.draw(n.t + .01); assert.strictEqual(lit(), i + 1); });
    const last = P.notes.at(-1); s.draw(last.t + .01); const during = s.px.slice(); s.draw(last.t + last.d + .01); assert.notDeepStrictEqual(during, s.px);
    const over = s.px.slice(); s.draw(P.seconds); assert.deepStrictEqual(over, s.px, 'moves after the end');
    const corner = (first, at) => { const q = g.scene(g.plan(fake(t.notes.map((_, i) => i ? +(i === t.notes.length - 1) : first)), t)), out = []; q.draw(at); for (let y = 10; y < 26; y++) for (let x = 330; x < 400; x++) out.push(q.px[(y * 400 + x) * 4]); return out; };
    assert.deepStrictEqual(corner(0, last.t + .01), corner(2, last.t + .01), 'the last note shows its own count'); assert.notDeepStrictEqual(corner(0, P.seconds), corner(2, P.seconds), 'the end shows the total');
    for (let i = 0; i < P.notes.length; i++) assert.strictEqual(s.at(14 + i * (400 - 36) / P.notes.length + 1.5), i);
    assert.deepStrictEqual([s.at(2), s.at(399)], [-1, -1]);
  },
  'the page plays, and holds no commit message'() {
    const d = repo('evil', [['fix SECRETWORD </script><script>PWNED=1</script>']]);
    assert.strictEqual(run(d, '--html', 'p.html').status, 0);
    const html = fs.readFileSync(path.join(tmp, 'p.html'), 'utf8'); assert(!html.includes('SECRETWORD')); assert.strictEqual(html.match(/<\/script/g).length, 1);
    const js = html.match(/<script>([\s\S]*)<\/script>/)[1], el = () => ({ h: {}, setAttribute() {}, addEventListener(n, f) { this.h[n] = f; }, getContext: () => ({ putImageData(i) { ctx.shown = i.a.slice(); } }), getBoundingClientRect: () => ({ left: 0, width: 400 }) });
    const els = { c: el(), say: el(), play: el(), a: { ...el(), paused: true, ended: false, currentTime: 0, play() { this.paused = false; this.h.play(); }, pause() { this.paused = true; this.h.pause(); } } };
    const ctx = { document: { getElementById: i => els[i] }, ImageData: function (a) { this.a = a; }, requestAnimationFrame: f => { ctx.next = f; } };
    vm.runInNewContext(js, ctx); const all = ctx.shown;
    els.play.h.click(); assert.strictEqual(els.play.textContent, 'hush'); assert.notDeepStrictEqual(ctx.shown, all, 'starts dark');
    els.a.currentTime = 5; ctx.next(); const five = ctx.shown; els.a.currentTime = 9; ctx.next(); assert.notDeepStrictEqual(ctx.shown, five);
    els.play.h.click(); ctx.next = null; assert.strictEqual(els.play.textContent, 'sing');
    els.a.ended = true; els.a.h.ended(); assert.deepStrictEqual(ctx.shown, all);
    els.c.h.pointerdown({ clientX: 14 + 45 * 364 / 46 + 1 }); assert(/: 1 fix or revert, 10 cents flat$/.test(els.say.textContent), els.say.textContent);
  },
  'a repo name cannot break out of the page'() {
    const t = g.TUNES['silent-night'], h = g.page(g.plan(fake(t.notes.map(() => 0), { name: '</script><b>' }), t), Buffer.alloc(4)); assert.strictEqual(h.match(/<\/script/g).length, 1);
  },
  'shallow clones say so'() {
    const d = repo('full', [['fix a'], ['fix b']]); git(tmp, ['clone', '-q', '--depth', '1', 'file://' + d, 'sh']); const r = run('sh', '--wav', 'sh.wav');
    assert.strictEqual(r.status, 0); assert(/shallow/.test(r.stderr)); assert(/^1 fix or revert out of 1 commits/.test(r.stdout));
    const t = g.TUNES['silent-night'], z = t.notes.map(() => 0); assert.notDeepStrictEqual(g.scene(g.plan(fake(z, { shallow: true }), t)).px, g.scene(g.plan(fake(z), t)).px);
  },
  'errors say so and write nothing'() {
    fs.mkdirSync(path.join(tmp, 'plain')); repo('empty', []); const before = fs.readdirSync(tmp).length, e = { ...process.env, GIT_CEILING_DIRECTORIES: tmp };
    for (const a of [['plain'], ['empty'], ['nowhere']]) { const r = spawnSync('node', [tool, ...a], { encoding: 'utf8', cwd: tmp, env: e }); assert.strictEqual(r.status, 1, a + r.stdout); assert(r.stderr.startsWith('git-carol: ')); }
    for (const a of [['--html'], ['--wav', '--html'], ['--nope'], ['a', 'b'], ['--tune', 'x'], ['--tune', 'toString']]) assert.strictEqual(run(...a).status, 2, String(a));
    assert.strictEqual(fs.readdirSync(tmp).length, before);
  },
};
let bad = 0;
for (const [n, f] of Object.entries(tests)) try { f(); console.log('ok   ' + n); } catch (e) { bad++; console.log('FAIL ' + n + '\n     ' + String(e.message).split('\n').slice(0, 6).join('\n     ')); }
fs.rmSync(tmp, { recursive: true, force: true });
process.exitCode = bad ? 1 : 0;
