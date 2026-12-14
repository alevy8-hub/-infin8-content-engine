// Run: node tests/captionpicker.test.js — the upload picker accepts any file; captions are recognised by name AND content, never by MIME type alone.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../media.js');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const SRT = '1\n00:00:00,500 --> 00:00:03,000\nChappy: Where would you start?\n\n2\n00:00:03,200 --> 00:00:06,000\nCaptain: Right here.\n';
const VTT = 'WEBVTT\n\n00:00.500 --> 00:03.000\nWhere would you start?\n';
const kind = (name, type, text) => M.resolveKind({ name, type }, text);

test('the file input has no accept list (iOS hides .srt/.vtt, which have no file type, when one is set)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const tags = html.match(/<input[^>]*type="file"[^>]*>/g) || [];
  assert.strictEqual(tags.length, 1);
  assert.ok(!/accept\s*=/.test(tags[0]), tags[0]);
  assert.ok(/id="fileInput"/.test(tags[0]) && /multiple/.test(tags[0]));
});
test('SRT with the right MIME type is accepted as captions and parses', () => {
  assert.strictEqual(kind('clip.srt', 'application/x-subrip', SRT), 'subtitle');
  assert.strictEqual(M.parseCaptions(SRT).length, 2);
});
test('VTT is accepted as captions and parses', () => {
  assert.strictEqual(kind('clip.vtt', 'text/vtt', VTT), 'subtitle');
  assert.strictEqual(M.sniffCaptions(VTT), 'vtt');
  assert.strictEqual(M.parseCaptions(VTT).length, 1);
});
test('iOS gives application/octet-stream: .srt and .vtt are still accepted', () => {
  assert.strictEqual(kind('clip.srt', 'application/octet-stream', SRT), 'subtitle');
  assert.strictEqual(kind('clip.vtt', 'application/octet-stream', VTT), 'subtitle');
});
test('iOS gives an empty MIME type: .srt and .vtt are still accepted', () => {
  assert.strictEqual(kind('clip.srt', '', SRT), 'subtitle');
  assert.strictEqual(kind('clip.vtt', '', VTT), 'subtitle');
});
test('uppercase extensions (.SRT, .VTT) and a UTF-8 byte-order mark or Windows line endings are accepted', () => {
  assert.strictEqual(kind('CLIP.SRT', '', SRT), 'subtitle');
  assert.strictEqual(kind('CLIP.VTT', 'application/octet-stream', VTT), 'subtitle');
  assert.strictEqual(kind('clip.srt', '', '\uFEFF' + SRT.replace(/\n/g, '\r\n')), 'subtitle');
  assert.strictEqual(kind('clip.vtt', '', '\uFEFF' + VTT.replace(/\n/g, '\r\n')), 'subtitle');
});
test('captions with no useful name or type are recognised by content alone', () => {
  assert.strictEqual(kind('captions', '', SRT), 'subtitle');
  assert.strictEqual(kind('captions', 'application/octet-stream', VTT), 'subtitle');
});
test('junk is rejected: a text-like file named .srt, an unknown file, an empty file', () => {
  assert.strictEqual(kind('notes.srt', 'application/octet-stream', 'hello there, this is not a caption file'), 'bad-captions');
  assert.strictEqual(kind('empty.srt', '', ''), 'bad-captions');
  assert.strictEqual(kind('fake.vtt', 'text/vtt', 'WEB VTT\nnope'), 'bad-captions');
  assert.strictEqual(kind('archive.zip', 'application/zip', 'PK\u0003\u0004binary'), 'unsupported');
  assert.strictEqual(kind('mystery', '', 'just some words'), 'unsupported');
  assert.strictEqual(M.sniffCaptions('1\n00:00:01 --> soon\nnot a timestamp'), '');
});
test('existing handling is unchanged: video, audio, image and text are not read as captions', () => {
  assert.strictEqual(kind('clip.mov', '', ''), 'video');
  assert.strictEqual(kind('clip.mp4', 'video/mp4', ''), 'video');
  assert.strictEqual(kind('voice.m4a', 'audio/mp4', ''), 'audio');
  assert.strictEqual(kind('art.PNG', 'image/png', ''), 'image');
  assert.strictEqual(kind('notes.txt', 'text/plain', 'plain notes'), 'text');
  assert.strictEqual(kind('x', 'audio/x-wav', ''), 'audio');
});
test('studio.js skips rejected files with a friendly message instead of adding them', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'studio.js'), 'utf8');
  assert.ok(js.includes("M.resolveKind(file, capText)"));
  assert.ok(/doesn’t look like captions/.test(js) && /isn’t a file this app can use, so it was skipped/.test(js));
});
console.log('caption picker tests passed (' + passed + ')');

