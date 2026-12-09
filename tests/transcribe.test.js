// Run: node tests/transcribe.test.js — in-browser transcript → timed captions (word timing kept), loop safety net.
// Fixtures are REAL model output on the Kyoto master's audio (16 kHz mono):
//   kyoto-whisper-tiny-en-fp32-words.json — Xenova/whisper-tiny.en, fp32, transformers.js 4.3.2 in headless Chrome, return_timestamps:'word', 30 s chunks / 5 s stride
//   kyoto-whisper-tiny-en-q8-looping.json — same model with the 8-bit default weights (unstable run to run; this run loops "I'm locked." — the bug DJ saw)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../media.js');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const S = f => path.join(__dirname, 'samples', f);
const ref = M.parseCaptions(fs.readFileSync(S('kyoto-001.srt'), 'utf8'));
const good = JSON.parse(fs.readFileSync(S('kyoto-whisper-tiny-en-fp32-words.json'), 'utf8'));
const loop = JSON.parse(fs.readFileSync(S('kyoto-whisper-tiny-en-q8-looping.json'), 'utf8'));

const norm = s => s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
function wer(refWords, hypWords) {
  const n = refWords.length, m = hypWords.length; let prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) { const cur = [i]; for (let j = 1; j <= m; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (refWords[i - 1] === hypWords[j - 1] ? 0 : 1)); prev = cur; }
  return prev[m] / n;
}
const refText = ref.map(c => c.text).join(' ');
const words = M.wordsFromAsr(good);
const cues = M.cuesFromWords(words);

test('word chunks → words: every word timed, in order, inside the 52.04 s clip', () => {
  assert.ok(words.length >= 110, 'words ' + words.length);
  words.forEach((w, i) => { assert.ok(isFinite(w.start) && isFinite(w.end) && w.end >= w.start); assert.ok(w.start >= 0 && w.end <= 52.1); if (i) assert.ok(w.start >= words[i - 1].start - 0.01); });
});
test('word accuracy vs the reference Kyoto SRT: WER under 10% (measured ~4%)', () => {
  const e = wer(norm(refText), norm(cues.map(c => c.text).join(' ')));
  console.log('      WER ' + (e * 100).toFixed(1) + '%');
  assert.ok(e < 0.10, 'WER ' + e);
});
test('cues are short, ordered, non-overlapping and start/end on their own words (word timing reaches the SRT/VTT)', () => {
  assert.ok(cues.length >= 20 && cues.length <= 45, 'cues ' + cues.length);
  cues.forEach((c, i) => {
    assert.ok(c.words.length <= 7, 'max 7 words'); assert.ok(c.end - c.start <= 3.6, 'dur ' + (c.end - c.start));
    assert.strictEqual(c.start, +c.words[0].start.toFixed(2));
    assert.ok(Math.abs(c.end - Math.max(c.words[c.words.length - 1].end, c.start + 0.5)) < 0.011 || (cues[i + 1] && c.end === cues[i + 1].start));
    if (i) assert.ok(c.start >= cues[i - 1].end - 1e-9);
  });
  const back = M.parseCaptions(M.toSRT(cues));
  assert.strictEqual(back.length, cues.length);
  back.forEach((b, i) => { assert.ok(Math.abs(b.start - cues[i].start) < 0.0011); assert.ok(Math.abs(b.end - cues[i].end) < 0.0011); });
  const vtt = M.parseCaptions(M.toVTT(cues));
  assert.strictEqual(vtt.length, cues.length); assert.ok(Math.abs(vtt[5].start - cues[5].start) < 0.0011);
});
test('timing drift vs the reference: key lines start within 0.75 s (median under 0.4 s)', () => {
  const find = (phrase) => { const p = norm(phrase); const ws = words.map(w => norm(w.text)[0]); for (let i = 0; i < ws.length; i++) if (p.every((x, k) => ws[i + k] === x)) return words[i].start; return NaN; };
  const checks = [['forget the damn laundry', 2.66], ['Captain, hold position', 10.04], ['Kyoto in the fall', 13.14]].concat(ref.filter(c => norm(c.text).length >= 3).map(c => [norm(c.text).slice(0, 3).join(' '), c.start]));
  const drift = checks.map(([p, t]) => Math.abs(find(p) - t)).filter(isFinite).sort((a, b) => a - b);
  console.log('      drift: ' + drift.length + ' lines matched, median ' + drift[Math.floor(drift.length / 2)].toFixed(2) + ' s, max ' + drift[drift.length - 1].toFixed(2) + ' s');
  assert.ok(drift.length >= 12); assert.ok(drift[Math.floor(drift.length / 2)] < 0.4); assert.ok(drift[drift.length - 1] < 0.75);
});
test('loop safety net: the 8-bit looping output is rejected, the real transcript is not', () => {
  assert.strictEqual(M.looksLooped(M.cuesFromSegments(loop, 52)), true);
  assert.strictEqual(M.looksLooped(cues), false);
  assert.strictEqual(M.looksLooped(M.cuesFromSegments(good, 52)), false);
  const locked = Array.from({ length: 8 }, (_, i) => ({ start: i * 2, end: i * 2 + 2, text: "I'm locked." }));
  assert.strictEqual(M.looksLooped(locked), true);
  assert.strictEqual(M.looksLooped([]), true);
});
test('segment fallback and missing word ends: still timed cues, no NaN', () => {
  const seg = M.cuesFromSegments({ text: ' Hi there. Bye.', chunks: [{ text: ' Hi there.', timestamp: [0, 1.2] }, { text: ' Bye.', timestamp: [1.5, null] }] }, 4);
  assert.deepStrictEqual(seg.map(c => [c.start, c.end, c.text]), [[0, 1.2, 'Hi there.'], [1.5, 3.5, 'Bye.']]);
  const w = M.wordsFromAsr({ chunks: [{ text: ' One', timestamp: [0, null] }, { text: ' two.', timestamp: [0.5, 0.9] }, { text: ' x', timestamp: [NaN, 1] }] });
  assert.deepStrictEqual(w.map(x => [x.start, x.end]), [[0, 0.5], [0.5, 0.9]]);
  assert.deepStrictEqual(M.cuesFromSegments({ text: ' only text' }, 7).map(c => [c.start, c.end]), [[0, 7]]);
});
test('burned-in caption guard: CapCut/caption file names flag the edit; plain masters do not', () => {
  assert.ok(M.hasOwnCaptionsHint('Kyoto CapCut export.mp4'));
  assert.ok(M.hasOwnCaptionsHint('ep2-captions.mov'));
  assert.ok(!M.hasOwnCaptionsHint('kyoto-master.mov'));
});
test('studio wiring: v4 transformers, tiny.en fp32, word timestamps in a blob worker, segment fallback, loop check kept; burn-in off when the edit has captions', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'studio.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(js.includes('@huggingface/transformers@4.3.2')); assert.ok(js.includes("asrDtype: 'fp32'")); assert.ok(js.includes("asrModel: 'Xenova/whisper-tiny.en'"));
  assert.ok(js.includes("return_timestamps: 'word'")); assert.ok(js.includes('M.cuesFromSegments(')); assert.ok(js.includes("{ type: 'module' }"));
  assert.ok((js.match(/M\.looksLooped\(/g) || []).length >= 2);
  assert.ok(js.includes("!$('optHasCaps').checked && $('optBurn').checked"));
  assert.ok(html.includes('id="optHasCaps"'));
});
console.log(passed + ' transcription tests passed');
