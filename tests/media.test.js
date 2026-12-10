// Run: node tests/media.test.js   — captions, no-crop layout, ffmpeg args (same intent as tools/make_exports.sh), ASS port, .ics
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const M = require('../media.js');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const SRT = fs.readFileSync(path.join(__dirname, 'samples', 'kyoto-001.srt'), 'utf8');
const cues = M.parseCaptions(SRT);

test('classify: video, audio, image, captions, text and unknown (by type or extension)', () => {
  assert.strictEqual(M.classify({ name: 'kyoto-master.mov', type: '' }), 'video');
  assert.strictEqual(M.classify({ name: 'x', type: 'video/quicktime' }), 'video');
  assert.strictEqual(M.classify({ name: 'clip.m4a', type: 'audio/mp4' }), 'audio');
  assert.strictEqual(M.classify({ name: 'art.PNG', type: '' }), 'image');
  assert.strictEqual(M.classify({ name: 'kyoto.srt', type: '' }), 'subtitle');
  assert.strictEqual(M.classify({ name: 'k.vtt', type: 'text/vtt' }), 'subtitle');
  assert.strictEqual(M.classify({ name: 'notes.txt', type: 'text/plain' }), 'text');
  assert.strictEqual(M.classify({ name: 'a.zip', type: 'application/zip' }), 'unknown');
});
test('SRT parse: 21 Kyoto cues with speaker labels and exact timings', () => {
  assert.strictEqual(cues.length, 21);
  assert.deepStrictEqual(M.speakersOf(cues), ['Chappy', 'Audrey (Alexa)']);
  assert.strictEqual(cues[0].start, 0); assert.strictEqual(cues[0].end, 2.61);
  assert.strictEqual(cues[20].end, 51.22);
  assert.ok(cues[1].text.includes('damn laundry'));
});
test('SRT → SRT round-trips byte-for-byte; SRT → VTT → cues keeps text, speakers and times', () => {
  assert.strictEqual(M.toSRT(cues), SRT.replace(/\r\n/g, '\n').trim() + '\n');
  const vtt = M.toVTT(cues);
  assert.ok(vtt.startsWith('WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.610\n<v Chappy>'));
  const back = M.parseCaptions(vtt);
  assert.strictEqual(back.length, 21);
  back.forEach((c, i) => { assert.strictEqual(c.text, cues[i].text); assert.strictEqual(c.speaker, cues[i].speaker); assert.strictEqual(c.start, cues[i].start); });
});
test('plain transcript lines become untimed cues with speakers', () => {
  const c = M.cuesFromPlain('Chappy: Where would you take me?\nAudrey: Kyoto in the fall.\n\nNo speaker here.');
  assert.strictEqual(c.length, 3); assert.strictEqual(c[0].speaker, 'Chappy'); assert.strictEqual(c[2].speaker, ''); assert.ok(isNaN(c[0].start));
  assert.ok(!M.looksLikeCaptions('Chappy: hi')); assert.ok(M.looksLikeCaptions(SRT));
});
test('clean language: finds “damn” at 0:02.7 and masks it without touching other words', () => {
  const hits = M.profanityInCues(cues);
  assert.strictEqual(hits.length, 1); assert.strictEqual(hits[0].word, 'damn'); assert.strictEqual(M.clock(hits[0].start), '0:02.7');
  assert.strictEqual(M.maskProfanity('forget the damn laundry, hello shell'), 'forget the d*mn laundry, hello shell');
  assert.ok(M.toSRT(cues, { mask: true }).includes('d*mn laundry'));
  assert.ok(M.toSRT(cues).includes('damn laundry'), 'the serializer itself stays faithful; exports ask for mask:true');
});
test('no-crop letterbox (v0.8): full width, art + caption block centred as one group on #000', () => {
  const v = M.fitRect(1620, 1080, '9x16');
  assert.deepStrictEqual([v.w, v.h, v.x, v.y], [1080, 720, 0, 428]);
  const f = M.fitRect(1620, 1080, '4x5'); assert.deepStrictEqual([f.w, f.h, f.x, f.y], [1080, 720, 0, 196]);
  const s = M.fitRect(1620, 1080, '1x1'); assert.deepStrictEqual([s.w, s.h, s.x, s.y], [1080, 720, 0, 72]);
  const tall = M.fitRect(1080, 2400, '9x16'); assert.ok(tall.h === 1920 && tall.w <= 1080 && tall.y === 0 && !tall.caption, 'taller art is fit to height, centred, captions fall back');
  const sq = M.fitRect(3000, 3000, '4x5'); assert.deepStrictEqual([sq.w, sq.h], [1080, 1080]);
  [v, f, s, tall, sq].forEach(r => { assert.ok(r.w <= r.TW && r.h <= r.TH && r.x >= 0 && r.y >= 0 && r.w % 2 === 0 && r.h % 2 === 0 && r.y % 2 === 0); });
});
test('layout v0.8: art is width-limited at 1080×720 for 3:2 art, captions sit under it, black is shared top/bottom, 9:16 stays out of app UI', () => {
  ['9x16', '4x5', '1x1'].forEach(id => {
    const r = M.fitRect(1536, 1024, id), c = r.caption, band = M.captionBand(r);
    assert.strictEqual(r.w, 1080); assert.strictEqual(r.h, 720); assert.ok(c && band.top >= r.y + r.h, id + ': captions start at or below the art');
    const sp = M.CAPTION_SPECS[id], blockBottom = c.top + Math.round(sp.label * 1.25) + sp.lines * Math.round(sp.size * 1.2);
    assert.ok(blockBottom <= r.TH, id + ': block inside the frame');
    const above = r.y, below = r.TH - blockBottom;
    assert.ok(Math.abs(above - below) <= (id === '9x16' ? 90 : 4), id + ': group centred (above ' + above + ' / below ' + below + ')');
  });
  const v = M.fitRect(1536, 1024, '9x16');
  assert.ok(v.caption.size >= 64 && v.caption.size <= 80, '9:16 captions 64–80 px');
  assert.ok(v.groupBottom <= 1920 * 0.8, '9:16: nothing in the bottom 20% (app UI)'); assert.ok(v.caption.right >= 120, 'right rail margin');
  assert.ok(M.fitRect(1536, 1024, '4x5').caption.size < v.caption.size && M.fitRect(1536, 1024, '1x1').caption.size <= M.fitRect(1536, 1024, '4x5').caption.size, 'sizes scale down 9:16 → 4:5 → 1:1');
  assert.ok(M.fitRect(1536, 1024, '1x1').caption.size >= 56, '1:1 captions at least 56 px (was 46)');
  assert.ok(M.fitRect(1536, 1024, '4x5').caption.size >= 64 - 4);
  assert.strictEqual(M.BG, '#000000');
});
test('caption fit: wraps to 2 lines max by shrinking (never below 72%), never wider than the box', () => {
  const measure = (t, sz) => t.length * sz * 0.56;
  const band = { size: 72, lines: 2, minScale: 0.72 };
  const short = M.fitCaption(measure, 'Number two, I think I know what it is.', 900, band); assert.strictEqual(short.lines.length, 2); assert.strictEqual(short.size, 72);
  const mid = M.fitCaption(measure, 'You went to do laundry and founded a company, fast', 900, band); assert.ok(mid.lines.length <= 2 && mid.size < 72 && mid.size >= 52 && mid.fits);
  const huge = M.fitCaption(measure, 'x '.repeat(80), 900, band); assert.strictEqual(huge.fits, false); assert.strictEqual(huge.size, 52);
  assert.deepStrictEqual(M.wrapText(t => t.length * 10, 'aa bb cc dd', 50), ['aa bb', 'cc dd']);
});
test('ffmpeg args keep the encode intent: H.264 High, yuv420p, AAC 48 kHz, +faststart, original audio mapped, black pad', () => {
  const a = M.exportArgs({ input: 'in.mov', output: 'o.mp4', rect: M.fitRect(1620, 1080, '9x16'), fps: 24 }).join(' ');
  ['-c:v libx264', '-profile:v high', '-pix_fmt yuv420p', '-c:a aac', '-ar 48000', '-movflags +faststart', '-map 0:a?', 'pad=1080:1920:0:428:color=black', 'scale=1080:720'].forEach(x => assert.ok(a.includes(x), x));
  assert.ok(!/crop/.test(a));
  const cap = M.exportArgs({ input: 'in.mov', output: 'o.mp4', rect: M.fitRect(1620, 1080, '9x16'), captions: 'caps.txt' }).join(' ');
  assert.ok(cap.includes('-f concat -safe 0 -i caps.txt') && cap.includes('overlay=0:0'));
  const still = M.exportArgs({ input: 'art.png', output: 'o.mp4', rect: M.fitRect(1620, 1080, '1x1'), still: true, audio: 'a.m4a' }).join(' ');
  assert.ok(still.includes('-loop 1') && still.includes('-map 1:a?') && still.includes('-shortest'));
  assert.ok(M.exportArgs({ input: 'i', output: 'o', rect: M.fitRect(1920, 1080, '1x1'), fps: 60 }).join(' ').includes('fps=30,'));
  assert.ok(M.ENCODE_DESKTOP.join(' ').includes('-crf 18'), 'desktop preset matches make_exports.sh');
});
test('caption concat list shows each caption for its cue with blanks between', () => {
  const list = M.captionConcat([{ start: 1, end: 3 }, { start: 4, end: 6 }], ['a.png', 'b.png'], 'z.png', 8);
  assert.strictEqual(list, 'ffconcat version 1.0\nfile z.png\nduration 1.000\nfile a.png\nduration 2.000\nfile z.png\nduration 1.000\nfile b.png\nduration 2.000\nfile z.png\nduration 2.500\nfile z.png\n');
});
test('probeFromLog reads HEVC 1620×1080 24 fps / AAC 44.1 kHz from an ffmpeg banner', () => {
  const p = M.probeFromLog("  Duration: 00:00:52.04, start: 0.000000, bitrate: 3186 kb/s\n  Stream #0:0[0x1](und): Video: hevc (Main) (hvc1 / 0x31637668), yuv420p(tv, bt709), 1620x1080, 3021 kb/s, 24 fps, 24 tbr\n  Stream #0:1[0x2](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 159 kb/s");
  assert.deepStrictEqual([p.vcodec, p.width, p.height, p.fps, p.acodec, p.sampleRate], ['hevc', 1620, 1080, 24, 'aac', 44100]);
  assert.ok(Math.abs(p.duration - 52.04) < 1e-9);
});
test('ASS captions are identical to tools/srt_to_ass.py output', () => {
  let py;
  const tmp = path.join(require('os').tmpdir(), 'in8-kyoto-' + process.pid + '.ass');
  try { execFileSync('python3', [path.join(__dirname, '..', 'tools', 'srt_to_ass.py'), path.join(__dirname, 'samples', 'kyoto-001.srt'), tmp]); py = fs.readFileSync(tmp, 'utf8'); fs.unlinkSync(tmp); }
  catch (e) { console.log('    (python3 not available — skipped)'); return; }
  assert.strictEqual(M.toASS(cues, undefined, { mask: true }), py);
});
test('.ics: America/Chicago VTIMEZONE, wall-clock CT times, escaping, 10-minute reminders, folded lines', () => {
  const ics = M.buildICS([{ when: '2026-12-10T12:00', title: 'Post to Instagram, Reels; now', description: 'Line 1\nLine 2 ' + 'x'.repeat(120) }], { now: new Date('2026-12-09T20:00:00Z') });
  assert.ok(ics.includes('DTSTART;TZID=America/Chicago:20261210T120000'));
  assert.ok(ics.includes('DTEND;TZID=America/Chicago:20261210T121500'));
  assert.ok(ics.includes('SUMMARY:Post to Instagram\\, Reels\\; now'));
  assert.ok(ics.includes('TZID:America/Chicago') && ics.includes('TRIGGER:-PT10M'));
  ics.split('\r\n').forEach(l => assert.ok(Buffer.byteLength(l) <= 75, 'line too long: ' + l));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.strictEqual(M.prettyWhen('2026-12-10T19:00'), 'Thu, Dec 10, 7:00 PM CT');
  assert.strictEqual(M.todayIn('America/Chicago', new Date('2026-12-10T03:00:00Z')), '2026-12-09');
});
test('real ffmpeg (if installed): the exact args make a 1080×1920 H.264/AAC 48 kHz file with art at y=428 (centred group) and no crop', () => {
  try { execFileSync('ffmpeg', ['-version']); } catch (e) { console.log('    (ffmpeg not installed — skipped)'); return; }
  const d = fs.mkdtempSync('/tmp/in8-media-');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=white:s=1620x1080:d=1', '-f', 'lavfi', '-i', 'sine=f=440:d=1', '-shortest', '-c:v', 'libx264', '-c:a', 'aac', path.join(d, 'in.mp4')]);
  const args = M.exportArgs({ input: path.join(d, 'in.mp4'), output: path.join(d, 'o.mp4'), rect: M.fitRect(1620, 1080, '9x16'), fps: 25 });
  execFileSync('ffmpeg', ['-v', 'error'].concat(args));
  const info = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name,profile,width,height,pix_fmt,sample_rate', '-of', 'compact', path.join(d, 'o.mp4')]).toString();
  assert.ok(/codec_name=h264\|profile=High\|width=1080\|height=1920\|pix_fmt=yuv420p/.test(info), info);
  assert.ok(/codec_name=aac\|profile=LC\|sample_rate=48000/.test(info), info);
  const px = y => execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(d, 'o.mp4'), '-vf', 'crop=2:2:540:' + y, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']).readUInt8(0);
  assert.ok(px(400) < 20 && px(440) > 230 && px(1140) > 230 && px(1160) < 20, 'black / white art / black bands');
  fs.rmSync(d, { recursive: true, force: true });
});
test('AAC audio is stream-copied (never re-encoded) when asked; other audio is still encoded to AAC 48 kHz', () => {
  const copy = M.exportArgs({ input: 'art.png', output: 'o.mp4', rect: M.fitRect(1080, 1080, '9x16'), still: true, audio: 'a.m4a', duration: 62.7, copyAudio: true });
  assert.ok(copy.join(' ').includes('-c:a copy') && !copy.includes('-b:a') && !copy.includes('-ar') && !copy.includes('aac'));
  assert.ok(copy.includes('-c:v') && copy.includes('libx264') && copy.includes('-shortest') && copy.includes('62.7'));
  const enc = M.exportArgs({ input: 'art.png', output: 'o.mp4', rect: M.fitRect(1080, 1080, '9x16'), still: true, audio: 'a.wav', duration: 10 }).join(' ');
  assert.ok(enc.includes('-c:a aac -b:a 192k -ar 48000') && !enc.includes('-c:a copy'));
});
test('mobile 390 px: the asset list can’t push the page wider than the screen (grid track is minmax(0,1fr))', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
  assert.ok(/\.asset-list\{[^}]*grid-template-columns:minmax\(0,1fr\)/.test(css));
});
console.log('media tests passed (' + passed + ')');
