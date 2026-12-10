// Run: node tests/campaign.test.js   — multimedia campaign copy: understanding, per-platform difference, CTA placement, clean versions, AI reply
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const M = require('../media.js');
const C = require('../campaign.js');
const S = require('../share.js');
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const cues = M.parseCaptions(fs.readFileSync(path.join(__dirname, 'samples', 'kyoto-001.srt'), 'utf8'));
const LINK = 'https://x.com/i/spaces/1evZXpmPXJrRAX';
const NOTES = "I'm building iNFiN8 around using AI to enhance the human experience and give us time back to enjoy being human.\n\nCappy & Chappy is our new unscripted human + AI show, and nobody wrote this exchange.";
const input = { cues, title: 'Cappy & Chappy · Ep. 001', link: LINK, notes: NOTES };
const r = C.generateCampaign(input);
const F = r.fields;
const transcript = cues.map(c => c.text.replace(/\n/g, ' ')).join(' ');
const norm = s => s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

test('understands the clip: speakers, the setup question, the answer, the payoff and places', () => {
  const a = r.analysis;
  assert.deepStrictEqual(a.speakers.map(s => s.name), ['Chappy', 'Audrey']);
  assert.strictEqual(a.exchange.q.text, 'If you could design our first date anywhere in the world, where would you take me?');
  assert.strictEqual(a.exchange.a.text, 'Kyoto in the fall, hands down.');
  assert.strictEqual(a.payoff.text, "Locked in. It's a date.");
  assert.deepStrictEqual(a.places.slice(0, 2), ['Kyoto', 'Gion']);
});
test('every field is filled and READY for Kyoto with a link and notes', () => {
  C.FIELD_IDS.forEach(k => { assert.ok(F[k] && F[k].trim(), k + ' empty'); assert.ok(r.checks[k].ok, k + ': ' + r.checks[k].issues.join(' | ')); });
});
test('X keeps the original dialogue with “damn” masked (d*mn), stays under 280 (X count) and has no link; the link is in the reply', () => {
  assert.ok(F.x_post.includes('forget the d*mn laundry')); assert.ok(!/\bdamn\b/i.test(F.x_post));
  assert.ok(S.xLength(F.x_post) <= 280);
  assert.ok(!/https?:/.test(F.x_post));
  assert.ok(/reply/i.test(F.x_post));
  assert.ok(F.x_reply.includes(LINK));
});
test('no platform carries unmasked strong language (X and Facebook included)', () => {
  C.FIELD_IDS.forEach(k => assert.deepStrictEqual(M.findProfanity(F[k]), [], k));
});
test('CTA placement: link in bio on IG + TikTok (no URL), link in the post on LinkedIn + both Facebook posts + YouTube description', () => {
  ['instagram', 'tiktok'].forEach(k => { assert.ok(/link in bio/i.test(F[k]), k); assert.ok(!/https?:/.test(F[k]), k); });
  ['linkedin', 'fb_page', 'fb_personal', 'youtube_desc'].forEach(k => assert.ok(F[k].includes(LINK), k));
  assert.ok(/#Shorts$/.test(F.youtube_title) && F.youtube_title.length <= 100);
});
test('LinkedIn leads with the professional angle from DJ’s notes; Facebook leads with the payoff', () => {
  assert.ok(F.linkedin.startsWith("I'm building iNFiN8 around using AI"));
  assert.ok(F.fb_page.startsWith('“Locked in. It\'s a date.”'));
});
test('genuinely different posts: no two fields open with the same line, and no pair is a near-copy', () => {
  const firsts = C.FIELD_IDS.filter(k => k !== 'x_reply').map(k => norm(F[k].split('\n')[0]));
  assert.strictEqual(new Set(firsts).size, firsts.length, firsts.join(' | '));
  const big = ['x_post', 'instagram', 'tiktok', 'youtube_desc', 'linkedin', 'fb_page', 'fb_personal'];
  for (let i = 0; i < big.length; i++) for (let j = i + 1; j < big.length; j++) {
    assert.ok(F[big[i]] !== F[big[j]]);
    assert.ok(C.overlap(F[big[i]], F[big[j]]) < 0.9, big[i] + ' vs ' + big[j] + ' overlap ' + C.overlap(F[big[i]], F[big[j]]).toFixed(2));
  }
});
test('extractive: every quoted line is word-for-word in the transcript (masked words aside)', () => {
  const heard = norm(transcript);
  C.FIELD_IDS.forEach(k => (F[k].match(/“([^”]+)”/g) || []).forEach(q => {
    const inner = norm(q.slice(1, -1).replace(/d\*mn/g, 'damn'));
    assert.ok(heard.includes(inner), k + ': ' + q);
  }));
});
test('brand words stay exact and hashtags come from the title / clip', () => {
  assert.ok(F.instagram.includes('#CappyAndChappy') && F.instagram.includes('#iNFiN8'));
  assert.ok(!/\bInfin8\b|\bINFIN8\b/.test(Object.values(F).join('\n')));
  assert.strictEqual(C.tagify('Cappy & Chappy'), '#CappyAndChappy');
  const given = C.generateCampaign(Object.assign({}, input, { hashtags: '#Kyoto #iNFiN8' }));
  assert.ok(given.fields.instagram.endsWith('#Kyoto #iNFiN8'));
});
test('renaming a speaker flows into every post (e.g. Audrey → Alexa)', () => {
  const a = C.generateCampaign(Object.assign({}, input, { names: { 'Audrey (Alexa)': 'Alexa' } }));
  assert.ok(a.fields.instagram.includes('— Alexa') && a.fields.tiktok.includes('Alexa’s answer') && !/Audrey/.test(Object.values(a.fields).join(' ')));
});
test('honest flags: no link → [ADD LINK] + NEEDS REVIEW where a link belongs; no notes → LinkedIn asks for context; nothing → all empty with a reason', () => {
  const n = C.generateCampaign({ cues });
  ['x_reply', 'linkedin', 'fb_page', 'fb_personal', 'youtube_desc'].forEach(k => { assert.ok(n.fields[k].includes('[ADD LINK]'), k); assert.ok(!n.checks[k].ok, k); });
  assert.ok(n.checks.linkedin.issues.some(i => /notes/.test(i)));
  assert.ok(n.checks.instagram.ok, n.checks.instagram.issues.join('|'));
  const e = C.generateCampaign({});
  C.FIELD_IDS.forEach(k => { assert.strictEqual(e.fields[k], ''); assert.ok(!e.checks[k].ok); });
});
test('validation catches the platform mistakes: URL in IG, link in the X post, swear in TikTok, long X, missing #Shorts, brand spelling', () => {
  assert.ok(!C.validateField('instagram', 'Nice https://x.com/a link in bio').ok);
  assert.ok(!C.validateField('x_post', 'Watch https://x.com/a').ok);
  assert.ok(C.validateField('tiktok', 'damn good · link in bio').issues.some(i => /Mask/.test(i)));
  assert.ok(!C.validateField('x_post', 'x'.repeat(281)).ok);
  assert.ok(!C.validateField('youtube_title', 'A title').ok);
  assert.ok(C.validateField('linkedin', 'Building Infin8. ' + LINK).issues.some(i => /iNFiN8/.test(i)));
});
test('AI brief for the clip: transcript, link, speakers, the strong-language note, every platform rule and the reply format', () => {
  const b = C.buildCampaignBrief(input);
  ['Chappy: So forget the calendar', LINK, 'Audrey (captions say “Audrey (Alexa)”)', 'damn (at 0:02.7)', 'link in bio', '#Shorts', 'professional angle', 'DJ ALEVY8', 'iNFiN8 CiRCLE', 'Never invent'].forEach(x => assert.ok(b.includes(x), x));
  C.FIELD_IDS.forEach(k => assert.ok(b.includes('===' + C.SECTION[k] + '===')));
});
test('AI reply: parsed into all nine fields (fences, bold headers tolerated); invented quotes are flagged, real ones pass', () => {
  const reply = '\x60\x60\x60\n**===X===**\nChappy: “If you could design our first date anywhere in the world, where would you take me?”\n===END===\n===X_REPLY===\nFull episode: ' + LINK + '\n===END===\n===INSTAGRAM===\nKyoto in the fall. 🍁 “Simple, stunning, and zero spreadsheets allowed.”\nlink in bio\n===END===\n===TIKTOK===\n“Kyoto is the best city on Earth and I will go there tomorrow.” link in bio\n===END===\n===YOUTUBE_TITLE===\nKyoto in the fall #Shorts\n===END===\n===YOUTUBE_DESCRIPTION===\nThe full date plan. ' + LINK + '\n===END===\n===LINKEDIN===\nNobody scripted this. ' + LINK + '\n===END===\n===FACEBOOK_PAGE===\nIt\'s a date. ' + LINK + '\n===END===\n===FACEBOOK_PERSONAL===\nNew clip! ' + LINK + '\n===END===\n\x60\x60\x60';
  assert.ok(C.looksLikeCampaignResponse(reply));
  const a = C.applyCampaignResponse(reply, input);
  assert.deepStrictEqual(a.missing, []);
  assert.ok(a.checks.instagram.ok, a.checks.instagram.issues.join('|'));
  assert.ok(a.checks.x_post.ok, a.checks.x_post.issues.join('|'));
  assert.ok(!a.checks.tiktok.ok && a.checks.tiktok.issues.some(i => /word-for-word/.test(i)));
  const partial = C.applyCampaignResponse('===X===\nhi\n===END===\n===INSTAGRAM===\nyo link in bio\n===END===', input);
  assert.ok(partial.missing.includes('linkedin') && !partial.checks.linkedin.ok);
});
test('share plans exist for every campaign field and never post; X reply uses in_reply_to only when a real post link is given', () => {
  C.FIELD_IDS.forEach(k => assert.ok(S.PLAN[C.FIELDS[k].share] && S.PLAN[C.FIELDS[k].share].length, k));
  const plain = S.shareOptions('x_reply', F.x_reply, {})[0].href;
  assert.ok(plain.startsWith('https://x.com/intent/post?text=') && !plain.includes('in_reply_to'));
  const rep = S.shareOptions('x_reply', F.x_reply, { replyTo: 'https://x.com/DJAlevy8/status/2118752117414342960?s=20' })[0].href;
  assert.ok(rep.endsWith('&in_reply_to=2118752117414342960'));
  assert.strictEqual(S.replyId('https://example.com/status/123456'), '');
  assert.strictEqual(S.shareOptions('youtube', F.youtube_desc, {})[0].href, 'https://www.youtube.com/upload');
});
test('suggested schedule: next-day CT slots, LinkedIn the morning after', () => {
  const s = C.suggestSchedule('2026-12-09');
  assert.strictEqual(s.instagram, '2026-12-10T12:00'); assert.strictEqual(s.x, '2026-12-10T19:00'); assert.strictEqual(s.linkedin, '2026-12-11T08:30');
});
test('X post never repeats the same line twice (cold open equal to the exchange question)', () => {
  const L = require('fs').readFileSync(require('path').join(__dirname, 'samples', 'clip46-launderer-X-original.srt'), 'utf8');
  const r = C.generateCampaign({ cues: M.parseCaptions(L), link: 'https://x.com/i/spaces/1', title: 'Cappy & Chappy' });
  const quotes = r.fields.x_post.match(/“[^”]+”/g) || [];
  assert.strictEqual(new Set(quotes).size, quotes.length, r.fields.x_post);
});
console.log('campaign tests passed (' + passed + ')');
