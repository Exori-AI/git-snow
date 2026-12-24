#!/usr/bin/env node
// Plays a carol with a git repo's last 12 months. Every note is a slice of the year. The more fixes and reverts in it, the flatter it is sung.
// One file, no dependencies, no network.
// node git-carol.js [repo] [--tune silent-night|auld-lang-syne] [--html carol.html] [--wav carol.wav]
'use strict';
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');

// The same rule as git-snow.js. test-carol.js fails if the two drift apart.
const KINDS = [
  ['revert', /^\s*(\[[^\]]*\]\s*|\S+:\s+)?(partial(ly)?\s+)?revert(s|ed|ing)?\b/i],
  ['oops', /\b(oops|whoops|typos?|forgot|forgotten)\b/i],
  ['fix', /\b(fix(e[sd]|ing|up)?|bug(s|fix(es)?)?|hotfix(es)?|regressions?)\b/i],
];
const counts = s => KINDS.some(([, re]) => re.test(s));

// Pitches are semitones above middle C, lengths are eighths. Chords are [length, pitches].
const I = [-12, 0, 4, 7], V = [-17, -1, 2, 7], IV = [-19, 0, 5, 9];
const f = [-19, 0, 5, 9], c7 = [-12, -2, 4, 7], b = [-14, 2, 5, 10];
const TUNES = {
  'silent-night': { // Franz Xaver Gruber, 1818
    title: 'SILENT NIGHT', eighth: .235,
    notes: [[7, 3], [9, 1], [7, 2], [4, 6], [7, 3], [9, 1], [7, 2], [4, 6], [14, 4], [14, 2], [11, 6], [12, 4], [12, 2], [7, 6],
      [9, 4], [9, 2], [12, 3], [11, 1], [9, 2], [7, 3], [9, 1], [7, 2], [4, 6], [9, 4], [9, 2], [12, 3], [11, 1], [9, 2], [7, 3], [9, 1], [7, 2], [4, 6],
      [14, 4], [14, 2], [17, 3], [14, 1], [11, 2], [12, 6], [16, 6], [12, 2], [7, 2], [4, 2], [7, 3], [5, 1], [2, 2], [0, 12]],
    chords: [[24, I], [12, V], [12, I], [12, IV], [12, I], [12, IV], [12, I], [12, V], [18, I], [6, V], [12, I]],
  },
  'auld-lang-syne': { // Scots, traditional
    title: 'AULD LANG SYNE', eighth: .24,
    notes: [[0, 2], [5, 3], [5, 1], [5, 2], [9, 2], [7, 3], [5, 1], [7, 2], [9, 2], [5, 3], [5, 1], [9, 2], [12, 2], [14, 6],
      [14, 2], [12, 3], [9, 1], [9, 2], [5, 2], [7, 3], [5, 1], [7, 2], [9, 2], [5, 3], [2, 1], [2, 2], [0, 2], [5, 6],
      [14, 2], [12, 3], [9, 1], [9, 2], [5, 2], [7, 3], [5, 1], [7, 2], [14, 2], [12, 3], [9, 1], [9, 2], [12, 2], [14, 6],
      [17, 2], [12, 3], [9, 1], [9, 2], [5, 2], [7, 3], [5, 1], [7, 2], [9, 2], [5, 3], [2, 1], [2, 2], [0, 2], [5, 8]],
    chords: [[2, null], ...[0, 1].flatMap(() => [[8, f], [8, c7], [8, f], [8, b], [8, f], [8, c7], [4, b], [4, c7], [8, f]])],
  },
};
const LEAD = 1, TAIL = 1.6, FLATTEST = 100, MOST_PER_FIX = 10; // seconds, seconds, cents, cents

function readRepo(dir, now, n) {
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] });
  const bare = git('rev-parse', '--is-bare-repository').trim() === 'true';
  const name = path.basename(git('rev-parse', bare ? '--absolute-git-dir' : '--show-toplevel').trim()).replace(/\.git$/, '');
  const shallow = git('rev-parse', '--is-shallow-repository').trim() === 'true';
  const end = +now, start = end - 365 * 864e5, slices = Array(n).fill(0);
  let all = 0;
  // Author date. -z: a subject can hold anything except NUL.
  for (const rec of git('log', '-z', '--no-merges', '--format=%at%x09%s').split('\0')) {
    const tab = rec.indexOf('\t'), at = rec.slice(0, tab) * 1000;
    if (tab < 1 || at < start || at > end) continue;
    all++;
    if (counts(rec.slice(tab + 1))) slices[Math.min(n - 1, Math.floor((at - start) / (end - start) * n))]++;
  }
  return { name, all, shallow, start, end, slices };
}

// When each note starts, how long it lasts, and how many cents flat it is.
function plan(D, tune) {
  const most = Math.max(...D.slices), per = most ? Math.min(MOST_PER_FIX, FLATTEST / most) : 0;
  let t = LEAD;
  const notes = tune.notes.map(([semi, len], i) => { const n = { semi, t, d: len * tune.eighth, count: D.slices[i], flat: D.slices[i] * per }; t += n.d; return n; });
  return { title: tune.title, name: D.name, all: D.all, shallow: D.shallow, start: D.start, end: D.end, per, notes, seconds: t + TAIL };
}

function wav(P, tune, R = 22050) {
  const S = Math.ceil(P.seconds * R), x = new Float64Array(S), hz = s => 261.6256 * 2 ** (s / 12);
  const add = (freq, at, d, amp, parts, rise, fall) => {
    const s0 = Math.round(at * R), len = Math.min(S - s0, Math.floor((d + fall) * R));
    for (let i = 0; i < len; i++) {
      const s = i / R; let v = 0;
      for (const [m, g] of parts) v += g * Math.sin(2 * Math.PI * freq * m * s);
      x[s0 + i] += v * amp * Math.min(1, s / rise) * (s < d ? 1 : Math.exp(-(s - d) * 5 / fall)) * Math.exp(-s * .25);
    }
  };
  for (const n of P.notes) add(hz(n.semi) * 2 ** (-n.flat / 1200), n.t, n.d * .96, .3, [[1, 1], [2, .45], [3, .28], [4, .12], [5, .06]], .03, .35);
  let t = LEAD; // the chords stay in tune, so you can hear how far off the tune is
  for (const [len, ch] of tune.chords) for (let left = len; left > 0; left -= 6) { const d = Math.min(6, left) * tune.eighth; (ch || []).forEach((s, k) => add(hz(s), t, d * .98, k ? .075 : .13, [[1, 1], [2, .3], [3, .1]], .08, .3)); t += d; }
  let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
  const o = Buffer.alloc(44 + S * 2);
  o.write('RIFF', 0); o.writeUInt32LE(36 + S * 2, 4); o.write('WAVEfmt ', 8); o.writeUInt32LE(16, 16); o.writeUInt16LE(1, 20); o.writeUInt16LE(1, 22);
  o.writeUInt32LE(R, 24); o.writeUInt32LE(R * 2, 28); o.writeUInt16LE(2, 32); o.writeUInt16LE(16, 34); o.write('data', 36); o.writeUInt32LE(S * 2, 40);
  for (let i = 0; i < S; i++) o.writeInt16LE(Math.round(x[i] / peak * 29000 * Math.min(1, (S - i) / (R * .8))), 44 + i * 2);
  return o;
}

// Draws into a 400x225 pixel array. This function is also copied into the page as it is, so it can't use anything from outside.
function scene(P) {
  const W = 400, H = 225, G = 196, px = new Uint8ClampedArray(W * H * 4).fill(255), N = P.notes, step = (W - 36) / N.length;
  let seed = 20261224;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const set = (x, y, c) => { x |= 0; y |= 0; if (x >= 0 && y >= 0 && x < W && y < H) { const i = (y * W + x) * 4; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; } };
  const rect = (x, y, w, h, c) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(x + i, y + j, c); };
  const F = { A: '0e11111f111111', B: '1e11111e11111e', C: '0e11101010110e', D: '1e11111111111e', E: '1f10101e10101f', F: '1f10101e101010', G: '0e11101711110f', H: '1111111f111111', I: '0e04040404040e', J: '0702020202120c', K: '11121418141211', L: '1010101010101f', M: '111b1515111111', N: '11191513111111', O: '0e11111111110e', P: '1e11111e101010', Q: '0e11111115120d', R: '1e11111e141211', S: '0f10100e01011e', T: '1f040404040404', U: '1111111111110e', V: '11111111110a04', W: '11111115151b11', X: '11110a040a1111', Y: '11110a04040404', Z: '1f01020408101f', 0: '0e11111111110e', 1: '040c040404040e', 2: '0e11010204081f', 3: '1f02040201110e', 4: '02060a121f0202', 5: '1f101e0101110e', 6: '0608101e11110e', 7: '1f010204080808', 8: '0e11110e11110e', 9: '0e11110f01020c', ',': '0000000000040408', '.': '00000000000404', '-': '0000001f000000', _: '0000000000001f' };
  const text = (s, x, y, c, k = 1) => { for (const ch of s) { const g = F[ch]; if (g) for (let r = 0; r < g.length / 2; r++) { const b = parseInt(g.substr(r * 2, 2), 16); for (let q = 0; q < 5; q++) if (b >> (4 - q) & 1) rect(x + q * k, y + r * k, k, k, c); } x += 6 * k; } };
  const tw = (s, k = 1) => s.length * 6 * k - k;
  const X = i => 14 + i * step, topOf = n => 168 - n.semi * 4, lean = n => n.flat / 100 * 13;
  const flame = n => [255, 205 - n.flat * 1.35, 90 - n.flat * .5];
  const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const total = N.reduce((s, n) => s + n.count, 0), days = (P.end - P.start) / N.length;
  const name = P.name.toUpperCase().replace(/[^A-Z0-9.,_ -]/g, '-');

  for (let y = 0; y < H; y++) { const v = y / H; for (let x = 0; x < W; x++) set(x, y, [9 + v * 16, 11 + v * 18, 30 + v * 30]); }
  for (let i = 0; i < 120; i++) set(rnd() * W, rnd() * 95, [60, 68, 100]);
  rect(0, G, W, H - G, [26, 28, 50]);
  const months = [];
  N.forEach((n, i) => { const m = new Date(P.start + i * days).getUTCMonth(); if (!i || new Date(P.start + (i - 1) * days).getUTCMonth() !== m) months.push([MON[m], X(i)]); });
  if (months.length > 1 && months[1][1] - months[0][1] < 20) months.shift();
  for (const [m, x] of months) text(m, x, G + 8, [170, 180, 210]);
  text(name.slice(0, 40), 12, 10, [255, 255, 255], tw(name, 2) <= 290 ? 2 : 1);
  text(P.title + ', SUNG BY THE LAST 12 MONTHS', 12, 29, [170, 180, 210]);
  text('MORE FIXES AND REVERTS, FLATTER NOTE', 12, 40, [170, 180, 210]);
  if (P.shallow) text('SHALLOW CLONE. OLDER MONTHS MAY BE MISSING.', 12, 51, [255, 170, 60]);
  const back = px.slice();

  return {
    W, H, px, total,
    draw(t) { // t in seconds; from the last note's end on, every candle burns and the total stands in the corner
      px.set(back);
      let cur = -1;
      N.forEach((n, i) => {
        const lit = n.t <= t, on = lit && t < n.t + n.d, x = X(i), y0 = topOf(n), h = G - y0, dx = lean(n);
        if (lit) cur = i;
        for (let y = 0; y < h; y++) rect(x + (lit ? dx * (1 - y / h) ** 2 : 0), y0 + y, 3, 1, on ? [250, 244, 225] : lit ? [200, 190, 170] : [70, 74, 104]);
        if (!lit) return;
        const c = flame(n);
        if (on) for (let a = -7; a <= 9; a++) for (let b = -9; b <= 5; b++) { const r = Math.hypot(a - 1, b + 1), w = Math.min(1, (8 - r) / 5) * .35, u = x + dx + a | 0, v = y0 - 3 + b | 0; if (r < 8 && u >= 0 && u < W && v >= 0) { const z = (v * W + u) * 4; for (let q = 0; q < 3; q++) px[z + q] = px[z + q] * (1 - w) + c[q] * w; } }
        rect(x + dx + 1, y0 - 4 - (on && (t * 8 | 0) % 2), 1, 2, c); rect(x + dx, y0 - 3, 3, 2, c); set(x + dx + 1, y0 - 2, [255, 250, 210]);
      });
      if (cur < 0) return;
      const last = N[N.length - 1], over = t >= last.t + last.d, v = over ? total : N[cur].count, s = String(v), l = over ? 'IN ALL' : v === 1 ? 'FIX' : 'FIXES';
      text(s, W - 12 - tw(s, 3), 10, over ? [255, 255, 255] : flame(N[cur]), 3);
      text(l, W - 12 - tw(l), 34, [170, 180, 210]);
    },
    at(x) { const i = Math.floor((x - 14 + step * .3) / step); return N[i] ? i : -1; },
  };
}

// Only the repo's name and the counts go into the page, no commit messages.
const page = (P, sound) => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; media-src data:">
<meta name="viewport" content="width=device-width"><title>git carol</title>
<style>body{margin:0;background:#0a0c1e;color:#c8d0e6;font:15px/1.5 ui-monospace,monospace;display:grid;place-items:start center}main{width:min(96vw,1600px,max(300px,(100vh - 8em)*16/9))}canvas{width:100%;image-rendering:pixelated;display:block}@media(max-width:800px){canvas{image-rendering:auto}}#say{min-height:3em;padding:.6em .2em}button{font:inherit;color:inherit;background:none;border:1px solid #445;padding:.2em .8em;cursor:pointer}</style>
<main><canvas id="c" width="400" height="225" role="img"></canvas><div id="say"></div><button id="play">sing</button></main>
<audio id="a" src="data:audio/wav;base64,${sound.toString('base64')}"></audio>
<script>
const P=${JSON.stringify(P).replace(/</g, '\\u003c')};
const S=(${scene.toString()})(P);
const $=i=>document.getElementById(i),cv=$('c'),cx=cv.getContext('2d'),au=$('a'),hint='Point at a candle, or tap it, to see which days it stands for.';
const show=t=>{S.draw(t);cx.putImageData(new ImageData(S.px,S.W,S.H),0,0)};
cv.setAttribute('aria-label',S.total+' fixes and reverts in 12 months, drawn as a candle for each note of a carol');
$('say').textContent=hint;show(P.seconds);
const step=()=>{show(au.ended?P.seconds:au.currentTime);if(!au.paused&&!au.ended)requestAnimationFrame(step)};
$('play').addEventListener('click',()=>{if(au.paused||au.ended)au.play();else au.pause()});
au.addEventListener('play',()=>{$('play').textContent='hush';step()});
au.addEventListener('pause',()=>{$('play').textContent='sing'});au.addEventListener('ended',()=>show(P.seconds));
const day=i=>new Date(P.start+(P.end-P.start)*i/P.notes.length).toISOString().slice(0,10);
const tell=e=>{const r=cv.getBoundingClientRect(),i=S.at((e.clientX-r.left)*S.W/r.width),n=P.notes[i];
$('say').textContent=n?day(i)+' to '+day(i+1)+': '+n.count+(n.count===1?' fix or revert, ':' fixes and reverts, ')+Math.round(n.flat)+' cents flat':hint};
cv.addEventListener('pointermove',tell);cv.addEventListener('pointerdown',tell);
</script></html>
`;

function main(argv) {
  const usage = `usage: node git-carol.js [repo] [--tune ${Object.keys(TUNES).join('|')}] [--html carol.html] [--wav carol.wav]`;
  let dir = null, html = null, sound = null, tune = 'silent-night';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--html' || a === '--wav' || a === '--tune') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) { console.error(`${a} needs a value\n${usage}`); return 2; }
      if (a === '--html') html = v; else if (a === '--wav') sound = v; else tune = v;
    } else if (a.startsWith('-') || dir !== null) { console.error(usage); return a === '--help' || a === '-h' ? 0 : 2; } else dir = a;
  }
  if (!Object.hasOwn(TUNES, tune)) { console.error(`git-carol: no tune called ${tune}\n${usage}`); return 2; }
  if (!html && !sound) html = 'carol.html';
  const T = TUNES[tune];
  let D;
  try { D = readRepo(dir || '.', new Date(), T.notes.length); } catch (e) { console.error('git-carol: ' + String(e.stderr || e.message).trim()); return 1; }
  const P = plan(D, T), w = wav(P, T), total = D.slices.reduce((s, v) => s + v, 0);
  if (html) fs.writeFileSync(html, page(P, w));
  if (sound) fs.writeFileSync(sound, w);
  console.log(`${total} ${total === 1 ? 'fix or revert' : 'fixes and reverts'} out of ${D.all} commits in 365 days. The flattest of ${T.notes.length} notes is ${Math.round(Math.max(...P.notes.map(n => n.flat)))} cents off. Wrote ${[html, sound].filter(Boolean).join(' and ')}`);
  if (D.shallow) console.error('git-carol: this is a shallow clone, so older months may be missing (git fetch --unshallow)');
  return 0;
}
if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { KINDS, TUNES, readRepo, plan, wav, scene, page, main, LEAD };
