// Run: node tests/mask.test.js — publishing standard: written profanity is masked with symbols everywhere it is shown; audio and uploaded files are never changed.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');
const M = require('../media.js');
const C = require('../campaign.js');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const S = f => path.join(__dirname, 'samples', f);
const kyoto = fs.readFileSync(S('kyoto-001.srt'), 'utf8');
const launderer = fs.readFileSync(S('clip46-launderer-X-original.srt'), 'utf8');

test('first-letter-kept style: damn → d*mn, shit → sh*t, fuck → f*ck, ass → a**, bitch → b*tch, hell → h*ll', () => {
  const want = { damn: 'd*mn', shit: 'sh*t', fuck: 'f*ck', ass: 'a**', bitch: 'b*tch', hell: 'h*ll', crap: 'cr*p', piss: 'p*ss', dick: 'd*ck', bastard: 'b*stard' };
  Object.keys(want).forEach(k => assert.strictEqual(M.maskProfanity(k), want[k], k));
});
test('case, plurals and -ing / -ed / -er forms; compounds mask only the swear part', () => {
  assert.strictEqual(M.maskProfanity('DAMN. Damn! damn?'), 'D*MN. D*mn! d*mn?');
  assert.strictEqual(M.maskProfanity('fucking, fucked, fucker, fuckin’'), 'f*cking, f*cked, f*cker, f*ckin’');
  assert.strictEqual(M.maskProfanity('shits, shitty, bitches, bitching, damned, asses, hells, crappy'), 'sh*ts, sh*tty, b*tches, b*tching, d*mned, a**es, h*lls, cr*ppy');
  assert.strictEqual(M.maskProfanity('goddamn bullshit motherfucker dumbass dammit asshole'), 'godd*mn bullsh*t motherf*cker dumba** d*mmit a**hole');
  assert.strictEqual(M.maskProfanity('Fuck, Shit-show, FUCKING'), 'F*ck, Sh*t-show, F*CKING');
});
test('no false positives: hello, class, Hellcat, assistant, shell, bass, passage, Heller, Dickens, classic, assume', () => {
  const safe = 'hello class Hellcat assistant shell bass passage Heller Dickens classic assume massive Shellac helluva Scunthorpe grass glass compass hellenic';
  assert.strictEqual(M.maskProfanity(safe), safe);
  assert.deepStrictEqual(M.findProfanity(safe), []);
});
test('already-masked text is left alone and masking twice is the same as once', () => {
  const t = 'my d*mn laundry and a** and the fucking [launderer?]';
  const once = M.maskProfanity(t);
  assert.strictEqual(M.maskProfanity(once), once);
  assert.ok(once.includes('d*mn') && once.includes('f*cking') && once.includes('[launderer?]'));
});
test('JS and tools/mask_profanity.py mask exactly the same way (and srt_to_ass.py masks on-screen text)', () => {
  const samples = ['forget the damn laundry', 'Fucking hell, dumb ass, my ass', 'asses bitches Shit-show motherfucker', 'hello class Hellcat assistant shell Heller', "fuckin' dammit goddamn bullshit", 'ASS Ass aSs'];
  const tmp = path.join(os.tmpdir(), 'mask-parity-' + process.pid + '.txt');
  fs.writeFileSync(tmp, samples.join('\n'));
  const py = execFileSync('python3', [path.join(__dirname, '..', 'tools', 'mask_profanity.py'), tmp], { encoding: 'utf8' });
  fs.unlinkSync(tmp);
  assert.strictEqual(py, samples.map(M.maskProfanity).join('\n'));
  const srt = path.join(os.tmpdir(), 'mask-ass-' + process.pid + '.srt'), ass = srt + '.ass';
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:02,000\n[Chappy]\nmy dumb ass\nand the damn laundry\n');
  execFileSync('python3', [path.join(__dirname, '..', 'tools', 'srt_to_ass.py'), srt, ass]);
  const a = fs.readFileSync(ass, 'utf8'); fs.unlinkSync(srt); fs.unlinkSync(ass);
  assert.ok(a.includes('my dumb a**\\Nand the d*mn laundry') && !/damn|\bass\b/.test(a.split('[Events]')[1]));
});
test('exports: .srt, .vtt and burned-in ASS are masked; the cues (the user’s transcript) are not changed', () => {
  const cues = M.parseCaptions(kyoto);
  const before = JSON.stringify(cues);
  const srt = M.toSRT(cues, { mask: true }), vtt = M.toVTT(cues, { mask: true }), ass = M.toASS(cues, undefined, { mask: true });
  [srt, vtt, ass].forEach(x => { assert.ok(x.includes('d*mn laundry')); assert.ok(!/\bdamn\b/.test(x)); });
  assert.strictEqual(JSON.stringify(cues), before);
  assert.strictEqual(M.toSRT(cues), kyoto.replace(/\r\n/g, '\n').trim() + '\n', 'an upload round-trips untouched when no masking is asked for');
  assert.ok(srt.includes('[Chappy]') && srt.includes('00:00:02,660 --> 00:00:05,760'), 'timing and speaker labels survive');
});
test('Captain the Launderer clip: every platform masked; the [launderer?] flag is kept; fucking / dumb ass / ass never appear unmasked', () => {
  const cues = M.parseCaptions(launderer);
  assert.strictEqual(cues.length, 22);
  assert.ok(cues.some(c => /\[launderer\?\]/.test(c.text)), 'unresolved word stays flagged in the parsed transcript');
  const input = { captions: launderer, title: 'Cappy & Chappy · Ep. 001', link: 'https://x.com/i/spaces/1evZXpmPXJrRAX', notes: 'Cappy asks Chappy to roast him and Chappy goes after the laundry.' };
  const r = C.generateCampaign(Object.assign({ cues }, input));
  C.FIELD_IDS.forEach(k => { assert.deepStrictEqual(M.findProfanity(r.fields[k]), [], k + ' has unmasked strong language'); });
  const all = C.FIELD_IDS.map(k => r.fields[k]).join('\n');
  assert.ok(!/\b(fucking|ass)\b/i.test(all));
});
test('AI reply pasted back is masked too (quote check still runs on the unmasked words)', () => {
  const cues = M.parseCaptions(kyoto);
  const reply = C.FIELD_IDS.map(k => '===' + C.SECTION[k] + '===\n' + (k === 'x_post' ? 'Chappy: “forget the damn laundry” — and nobody scripted it.' : 'Short post ' + k + ' link in bio https://x.com/i') + '\n===END===').join('\n');
  const r = C.applyCampaignResponse(reply, { cues, link: 'https://x.com/i/spaces/1' });
  assert.ok(r.fields.x_post.includes('d*mn laundry') && !/\bdamn\b/.test(r.fields.x_post));
  assert.ok(!r.notes.x_post.some(n => /word-for-word/.test(n)), 'quote is still recognised as in the transcript');
});
test('studio wiring: no unmasked caption path (SRT/VTT export, canvas captions) and the old “kept on X” behaviour is gone', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'studio.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(js.includes('M.toSRT(cues, { mask: true })') && js.includes('M.toVTT(cues, { mask: true })'));
  assert.ok(js.includes('M.maskProfanity(cue.text)'));
  assert.ok(!js.includes('srt-clean') && !js.includes('optCleanCaps') && !html.includes('optCleanCaps'));
  assert.ok(!/kept on X/i.test(js));
});
console.log(passed + ' masking tests passed');
