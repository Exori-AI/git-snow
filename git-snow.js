#!/usr/bin/env node
// Turns a git repo's fixes and reverts of the last 12 months into snow. One file, no dependencies, no network.
// node git-snow.js [repo] [--html snow.html] [--png snow.png] [--no-text]
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), { execFileSync } = require('child_process');

const KINDS = [
  ['revert', /^\s*(\[[^\]]*\]\s*|\S+:\s+)?(partial(ly)?\s+)?revert(s|ed|ing)?\b/i],
  ['oops', /\b(oops|whoops|typos?|forgot|forgotten)\b/i],
  ['fix', /\b(fix(e[sd]|ing|up)?|bug(s|fix(es)?)?|hotfix(es)?|regressions?)\b/i],
];
const kindOf = s => (KINDS.find(([, re]) => re.test(s)) || [])[0];

// The last 12 calendar months, this one included, as ['2026-01', ...]
function monthList(now) {
  const out = [];
  for (let i = 11; i >= 0; i--) out.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  return out;
}

function readRepo(dir, now) {
  const git = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] });
  const bare = git('rev-parse', '--is-bare-repository').trim() === 'true';
  const name = path.basename(git('rev-parse', bare ? '--absolute-git-dir' : '--show-toplevel').trim()).replace(/\.git$/, '');
  const shallow = git('rev-parse', '--is-shallow-repository').trim() === 'true';
  const months = monthList(now), by = new Map(months.map(m => [m, []]));
  let all = 0;
  // Author date, in the author's own time zone. -z: a subject can hold anything except NUL.
  for (const rec of git('log', '-z', '--no-merges', '--format=%h%x09%aI%x09%s').split('\0')) {
    const [hash, date, ...rest] = rec.split('\t');
    if (!date || !by.has(date.slice(0, 7))) continue;
    all++;
    const text = rest.join(' '), kind = kindOf(text);
    if (kind) by.get(date.slice(0, 7)).push({ kind, hash, date: date.slice(0, 10), text: text.slice(0, 200) });
  }
  return { name, all, shallow, months: months.map(m => ({ m, commits: by.get(m).reverse() })) };
}

// Draws into a 400x225 pixel array. This function is also copied into the page as it is, so it can't use anything from outside.
function scene(D) {
  const W = 400, H = 225, G = 203, CELLS = 10, TOP = 88, px = new Uint8ClampedArray(W * H * 4).fill(255);
  let seed = 20261224;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const set = (x, y, c) => { x |= 0; y |= 0; if (x >= 0 && y >= 0 && x < W && y < H) { const i = (y * W + x) * 4; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; } };
  const rect = (x, y, w, h, c) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(x + i, y + j, c); };
  const F = { A: '0e11111f111111', B: '1e11111e11111e', C: '0e11101010110e', D: '1e11111111111e', E: '1f10101e10101f', F: '1f10101e101010', G: '0e11101711110f', H: '1111111f111111', I: '0e04040404040e', J: '0702020202120c', K: '11121418141211', L: '1010101010101f', M: '111b1515111111', N: '11191513111111', O: '0e11111111110e', P: '1e11111e101010', Q: '0e11111115120d', R: '1e11111e141211', S: '0f10100e01011e', T: '1f040404040404', U: '1111111111110e', V: '11111111110a04', W: '11111115151b11', X: '11110a040a1111', Y: '11110a04040404', Z: '1f01020408101f', 0: '0e11111111110e', 1: '040c040404040e', 2: '0e11010204081f', 3: '1f02040201110e', 4: '02060a121f0202', 5: '1f101e0101110e', 6: '0608101e11110e', 7: '1f010204080808', 8: '0e11110e11110e', 9: '0e11110f01020c', ',': '0000000000040408', '.': '00000000000404', '-': '0000001f000000', _: '0000000000001f' };
  const text = (s, x, y, c, k = 1) => { for (const ch of s) { const g = F[ch]; if (g) for (let r = 0; r < g.length / 2; r++) { const b = parseInt(g.substr(r * 2, 2), 16); for (let q = 0; q < 5; q++) if (b >> (4 - q) & 1) rect(x + q * k, y + r * k, k, k, c); } x += 6 * k; } };
  const tw = (s, k = 1) => s.length * 6 * k - k;
  const COL = { fix: [238, 244, 255], revert: [255, 170, 60], oops: [110, 190, 255] };
  const left = i => 5 + i * 33;
  const inHouse = (x, y, x0) => { const hx = x0 + 4, hy = G - 14; return (x + 2 > hx - 1 && x < hx + 21 && y + 2 >= hy) || (y + 2 >= hy - 9 && y < hy && x + 2 > hx - 2 + (hy - 1 - y) * 1.5 && x < hx + 23 - (hy - 1 - y) * 1.5); };

  const cellsOf = i => { // every free place in a column, bottom row first
    const rows = [];
    for (let y = G - 3; y >= TOP; y -= 3) { const r = []; for (let q = 0; q < CELLS; q++) { const x = left(i) + q * 3; if (!inHouse(x, y, left(i))) r.push([x, y]); } for (let a = r.length - 1; a > 0; a--) { const b = rnd() * (a + 1) | 0; [r[a], r[b]] = [r[b], r[a]]; } rows.push(...r); }
    return rows;
  };
  const cells = D.months.map((_, i) => cellsOf(i));
  const most = Math.max(...D.months.map(m => m.commits.length));
  const per = Math.max(1, Math.ceil(most / cells[0].length)); // commits per flake, 1 unless the repo is big
  const flakes = D.months.map((m, i) => {
    const out = [];
    // group inside one kind, so that a flake always has one honest colour
    for (const kind of ['fix', 'oops', 'revert']) { const c = m.commits.filter(e => e.kind === kind); for (let a = 0; a < c.length; a += per) out.push({ kind, commits: c.slice(a, a + per) }); }
    for (let a = out.length - 1; a > 0; a--) { const b = rnd() * (a + 1) | 0; [out[a], out[b]] = [out[b], out[a]]; }
    return out.map((f, n) => { const p = cells[i][Math.min(n, cells[i].length - 1)], l = .74 + rnd() * .26; return { ...f, x: p[0], y: p[1], c: COL[f.kind].map(v => v * l) }; });
  });
  const flake = (x, y, c) => { set(x + 1, y, c); set(x, y + 1, c); set(x + 1, y + 1, c); set(x + 2, y + 1, c); set(x + 1, y + 2, c); };
  const N = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const total = D.months.reduce((s, m) => s + m.commits.length, 0);
  const name = D.name.toUpperCase().replace(/[^A-Z0-9.,_ -]/g, '-');

  for (let y = 0; y < H; y++) { const t = y / H; for (let x = 0; x < W; x++) set(x, y, [10 + t * 20, 14 + t * 24, 38 + t * 34]); }
  for (let i = 0; i < 150; i++) set(rnd() * W, rnd() * 150, [50, 60, 95]);
  rect(0, G, W, H - G, [28, 32, 58]);
  D.months.forEach((m, i) => {
    const hx = left(i) + 4, hy = G - 14, s = N[+m.m.slice(5) - 1];
    rect(hx, hy, 21, 14, [92, 52, 48]); for (let r = 0; r < 8; r++) rect(hx - 2 + r * 1.5, hy - 1 - r, 25 - r * 3, 1, [60, 34, 40]); rect(hx + 15, hy - 11, 3, 8, [92, 52, 48]);
    rect(hx + 3, hy + 4, 5, 5, [255, 214, 110]); rect(hx + 13, hy + 4, 5, 10, [50, 28, 30]);
    text(s, left(i) + ((30 - tw(s)) / 2 | 0), G + 7, [170, 180, 210]);
  });
  const k = tw(name, 2) <= W - 24 ? 2 : 1;
  text(name.slice(0, 62), 12, 10, [255, 255, 255], k);
  text(total + ' FIXES AND REVERTS IN 12 MONTHS, OUT OF ' + D.all + (D.all === 1 ? ' COMMIT.' : ' COMMITS.'), 12, 29, [170, 180, 210]);
  let lx = 12;
  for (const [kind, label] of [['fix', 'FIX'], ['revert', 'REVERT'], ['oops', 'TYPO OR OOPS']]) { flake(lx, 43, COL[kind]); text(label, lx + 7, 41, [200, 208, 230]); lx += tw(label) + 19; }
  const legend = per === 1 ? 'ONE FLAKE, ONE COMMIT.' : 'ONE FLAKE, UP TO ' + per + ' COMMITS.';
  text(legend, lx + 4, 41, [130, 140, 170]);
  if (D.shallow) text('SHALLOW CLONE. OLDER MONTHS MAY BE MISSING.', 12, 53, [255, 170, 60]);
  const back = px.slice();

  const LAND = 40, MONTH = 26, end = 12 * MONTH + LAND + 30; // frames
  const startOf = (i, n, len) => i * MONTH + (len > 1 ? n / (len - 1) * MONTH : 0);
  return {
    W, H, px, end, flakes, per, total, legend,
    draw(t) { // t in frames; from `end` on nothing moves any more
      px.set(back);
      flakes.forEach((fl, i) => {
        let top = G - 25, down = 0;
        fl.forEach((f, n) => {
          const u = (t - startOf(i, n, fl.length)) / LAND;
          if (u <= 0) return;
          if (u >= 1) { flake(f.x, f.y, f.c); down += f.commits.length; top = Math.min(top, f.y); } else flake(f.x + Math.sin(u * 9 + n) * 3 * (1 - u), 54 + (f.y - 54) * u, f.c);
        });
        const s = String(down);
        if (down) text(s, left(i) + ((30 - tw(s)) / 2 | 0), top - 10, [255, 255, 255]);
      });
    },
    at(x, y, reach, t) { // the nearest flake within reach that has landed by t: on a phone a flake is about 3 px wide
      let best = null, far = 1.5 + reach;
      flakes.forEach((fl, i) => fl.forEach((f, n) => { const d = Math.max(Math.abs(x - f.x - 1.5), Math.abs(y - f.y - 1.5)); if (d < far && t >= startOf(i, n, fl.length) + LAND) { best = f; far = d; } }));
      return best;
    },
  };
}

function png(s, k = 4) {
  const raw = Buffer.alloc((s.W * k * 3 + 1) * s.H * k); let o = 0;
  for (let y = 0; y < s.H * k; y++) { raw[o++] = 0; for (let x = 0; x < s.W * k; x++) { const i = ((y / k | 0) * s.W + (x / k | 0)) * 4; raw[o++] = s.px[i]; raw[o++] = s.px[i + 1]; raw[o++] = s.px[i + 2]; } }
  const T = []; for (let n = 0; n < 256; n++) { let c = n; for (let q = 0; q < 8; q++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
  const crc = b => { let c = 0xffffffff; for (const v of b) c = T[(c ^ v) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const b = Buffer.concat([Buffer.from(t), d]), l = Buffer.alloc(4), e = Buffer.alloc(4); l.writeUInt32BE(d.length); e.writeUInt32BE(crc(b)); return Buffer.concat([l, b, e]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(s.W * k, 0); ih.writeUInt32BE(s.H * k, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// Commit subjects are other people's text: they go in as JSON with every < escaped, and reach the page only through textContent.
const page = D => `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width"><title>git snow</title>
<style>body{margin:0;background:#0a0e26;color:#c8d0e6;font:15px/1.5 ui-monospace,monospace;display:grid;place-items:start center}main{width:min(96vw,1600px,max(300px,(100vh - 10em)*16/9))}canvas{width:100%;image-rendering:pixelated;display:block}@media(max-width:800px){canvas{image-rendering:auto}}#say{min-height:4.5em;padding:.6em .2em;white-space:pre-wrap;overflow-wrap:anywhere}button{font:inherit;color:inherit;background:none;border:1px solid #445;padding:.2em .8em;cursor:pointer}</style>
<main><canvas id="c" width="400" height="225" role="img"></canvas><div id="say"></div><button id="again">let it snow again</button></main>
<script>
const D=${JSON.stringify(D).replace(/</g, '\\u003c')};
const S=(${scene.toString()})(D);
const cv=document.getElementById('c'),say=document.getElementById('say'),cx=cv.getContext('2d'),hint='Point at a flake, or tap it, to see what it was.';
cv.setAttribute('aria-label',S.total+' fixes and reverts in 12 months, drawn as snow on twelve houses');
let shown=0;
const show=t=>{shown=t;S.draw(t);cx.putImageData(new ImageData(S.px,S.W,S.H),0,0)};
let t0=null,run=0;
const go=()=>{const id=++run;t0=null;const step=now=>{if(id!==run)return;if(t0===null)t0=now;const t=(now-t0)/1000*30;show(Math.min(t,S.end));if(t<S.end)requestAnimationFrame(step)};requestAnimationFrame(step)};
say.textContent=hint;
const tell=e=>{const r=cv.getBoundingClientRect(),k=S.W/r.width,f=S.at((e.clientX-r.left)*k,(e.clientY-r.top)*k,(e.pointerType==='mouse'?2:16)*k,shown);
say.textContent=f?f.commits.slice(0,3).map(c=>[c.date,c.hash,c.text].filter(Boolean).join('  ')).join('\\n')+(f.commits.length>3?'\\nand '+(f.commits.length-3)+' more':''):hint};
cv.addEventListener('pointermove',tell);cv.addEventListener('pointerdown',tell);
document.getElementById('again').addEventListener('click',go);
if(matchMedia('(prefers-reduced-motion: reduce)').matches)show(S.end);else go();
</script></html>
`;

function main(argv) {
  const usage = 'usage: node git-snow.js [repo] [--html snow.html] [--png snow.png] [--no-text]';
  let dir = null, html = null, pic = null, noText = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-text') noText = true;
    else if (a === '--html' || a === '--png') { const v = argv[++i]; if (!v || v.startsWith('--')) { console.error(`${a} needs a file name\n${usage}`); return 2; } if (a === '--html') html = v; else pic = v; }
    else if (a.startsWith('-') || dir !== null) { console.error(usage); return a === '--help' || a === '-h' ? 0 : 2; }
    else dir = a;
  }
  if (!html && !pic) html = 'snow.html';
  let D;
  try { D = readRepo(dir || '.', new Date()); } catch (e) { console.error('git-snow: ' + String(e.stderr || e.message).trim()); return 1; }
  if (noText) for (const m of D.months) for (const c of m.commits) { c.text = ''; c.hash = ''; }
  const s = scene(D);
  if (html) fs.writeFileSync(html, page(D));
  if (pic) { s.draw(s.end); fs.writeFileSync(pic, png(s)); }
  console.log(`${s.total} ${s.total === 1 ? 'fix or revert' : 'fixes and reverts'} out of ${D.all} commits in 12 months. Wrote ${[html, pic].filter(Boolean).join(' and ')}`);
  if (D.shallow) console.error('git-snow: this is a shallow clone, so older months may be missing (git fetch --unshallow)');
  return 0;
}
if (require.main === module) process.exitCode = main(process.argv.slice(2));
module.exports = { kindOf, monthList, readRepo, scene, png, page, main };
