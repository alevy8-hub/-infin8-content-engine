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

// ---------- v0.8: line scoring, creator hook, regression ----------
const LSRT = M.parseCaptions(fs.readFileSync(path.join(__dirname, 'samples', 'clip46-launderer-X-original.srt'), 'utf8'));
const LNOTES = 'Cappy & Chappy is DJ ALEVY8’s unscripted human + AI show. This clip shows the spontaneous comedy, chemistry and unexpected humor that come out of an unscripted conversation between a human and an AI. Entertainment comes first. The goal is to humanize AI through laughter.';
const LIN = { cues: LSRT, title: 'Captain the Launderer — Cappy & Chappy EP001', link: LINK, notes: LNOTES };
const LIST_LINE = 'You went to do laundry and somehow founded a media company, declared war on a coconut, attempted to get your XO laid and launched a live broadcast.';
const lr = C.generateCampaign(LIN);
const lh = C.generateCampaign(Object.assign({ hook: 'Permission to roast my ass' }, LIN));
const SETUP = ['All right, that was not what I was expecting.', 'Stop blaming yourself, number one.', 'Number two, I think I know what it is.', 'Switching to that frame, pulling it together.', 'Now tell me straight'];
test('line scoring: the escalating list is the top line; setup, filler and directives are not in the top picks', () => {
  const top = lr.analysis.quotables.slice(0, 5).map(s => s.text);
  assert.strictEqual(top[0], LIST_LINE);
  assert.ok(top.includes('Even the plumbing has had enough of your side quests.') && top.includes("I'm an air traffic controller for entrepreneurial ambitions."));
  SETUP.forEach(x => assert.ok(!top.some(t => t.startsWith(x)), 'setup line in top 5: ' + x));
  const sc = lr.analysis.scoreByKey;
  assert.ok(sc[Object.keys(sc).find(k => k.startsWith('you went to do laundry'))] > 12);
  const why = lr.analysis.scored[0].why.join(' ');
  ['list of', 'direct address', 'accusation'].forEach(x => assert.ok(why.includes(x), why));
});
test('line scoring: flagged / uncertain lines are held back for review and never quoted anywhere', () => {
  assert.ok(lr.analysis.pendingLines.some(s => /launderer\?/.test(s.text)));
  assert.ok(!lr.analysis.quotables.some(s => /launderer\?/.test(s.text)));
  [lr, lh].forEach(r => C.FIELD_IDS.forEach(k => assert.ok(!/launderer\?|\[launderer|fucking|f\*cking/i.test(r.fields[k]), k + ': ' + r.fields[k])));
  assert.strictEqual(C.lineScore({ text: 'Captain, the [launderer?].' }, {}).flagged, true);
  assert.ok(C.isFlagged('[inaudible] something') && C.isFlagged('and the [launderer?') && !C.isFlagged('plain line, fine.'));
});
test('line scoring: units — list beats fragment, filler opener and directive lose points, hook words add', () => {
  const sc = (t, ctx) => C.lineScore({ text: t }, ctx || {}).score;
  assert.ok(sc('Kyoto, jazz, zero capes, zero spreadsheets.') > sc('Locked in.'));
  assert.ok(sc('You went to do laundry and somehow founded a media company, declared war on a coconut and launched a live broadcast.') > sc('That was fun to do today.'));
  assert.ok(sc('All right, that was not what I was expecting.') < sc('And then the water quit in protest.'));
  assert.ok(sc('Now tell me straight, what did you want to get done 30 minutes ago?') < 0);
  assert.ok(sc('You will find the coconut soon enough.', { hookStems: new Set(['cocon']) }) > sc('You will find the coconut soon enough.', {}));
});
test('without any hook the engine’s own first drafts already pick the strong lines (no setup lines quoted)', () => {
  const F = lr.fields;
  assert.ok(F.x_post.includes(LIST_LINE), F.x_post);
  [F.x_post, F.instagram, F.tiktok, F.youtube_title, F.fb_personal].forEach(t => SETUP.forEach(x => assert.ok(!t.includes(x), 'setup in: ' + t)));
  assert.ok(F.instagram.includes('plumbing') && F.tiktok.includes('air traffic'));
  C.FIELD_IDS.forEach(k => assert.ok(lr.checks[k].ok, k + ': ' + lr.checks[k].issues.join(' | ')));
});
test('creator hook: every platform is built around it, masked (a**), in its own format, with the AI named and the line from the transcript', () => {
  const F = lh.fields;
  C.FIELD_IDS.filter(k => k !== 'x_reply').forEach(k => assert.ok(F[k].includes('Permission to roast my a**'), k + ': ' + F[k]));
  C.FIELD_IDS.forEach(k => { assert.ok(lh.checks[k].ok, k + ': ' + lh.checks[k].issues.join(' | ')); assert.ok(!/roast my ass/i.test(F[k]), k + ' unmasked'); });
  assert.ok(F.x_post.startsWith('I gave my AI one instruction: “Permission to roast my a**.”') && F.x_post.includes(LIST_LINE) && !/https?:/.test(F.x_post) && S.xLength(F.x_post) <= 280);
  assert.ok(F.x_reply.includes(LINK));
  assert.ok(F.instagram.split('\n')[0].length <= 125 && /link in bio/i.test(F.instagram) && !/https?:/.test(F.instagram) && F.instagram.includes('Apparently, Chappy took that personally'));
  assert.ok(/link in bio/i.test(F.tiktok) && F.tiktok.includes('Watch what Chappy does with it.'));
  assert.ok(F.youtube_title.endsWith('#Shorts') && F.youtube_title.length <= 100 && !/\n/.test(F.youtube_title));
  assert.ok(F.youtube_desc.includes(LINK) && F.linkedin.includes(LINK) && F.fb_page.includes(LINK) && F.fb_personal.includes(LINK));
  assert.ok(F.linkedin.includes('The goal is to humanize AI through laughter.') && !/😂/.test(F.linkedin), 'LinkedIn stays professional');
  assert.ok(/One prompt\. Zero scripts\./.test(F.instagram), 'unscripted is said only because the notes say it');
  assert.ok(!lh.analysis.quotables.some(s => /permission to roast/i.test(s.text)), 'the prompt is the hook, never a quote');
  const heard = norm(LSRT.map(c => c.text).join(' ').replace(/\*/g, ''));
  (F.x_post.match(/“[^”]+”/g) || []).slice(1).forEach(qt => assert.ok(heard.includes(norm(qt.replace(/[“”]/g, ''))), 'quote not in transcript: ' + qt));
  assert.ok(F.fb_personal.length <= 600 && F.fb_page.length <= 2000 && F.linkedin.length <= 3000);
});
test('creator hook: brand spelling is exact, and with no AI context and no “unscripted” the claims are not made', () => {
  const F = lh.fields;
  C.FIELD_IDS.forEach(k => assert.ok(!/cappy and chappy|infin8\b(?<!iNFiN8)/i.test(F[k].replace(/#\w+/g, '')), k));
  const bare = C.generateCampaign({ cues: M.parseCaptions('1\n00:00:00,000 --> 00:00:03,000\nA lantern, a ladder, and a very small dragon.\n\n2\n00:00:03,100 --> 00:00:05,000\nThat escalated quickly.'), hook: 'Surprise me', link: LINK });
  assert.ok(bare.fields.x_post.startsWith('One prompt: “Surprise me.”') && !/AI|Zero scripts|took that personally/.test(bare.fields.x_post), bare.fields.x_post);
  assert.ok(!bare.fields.fb_personal.includes('AI'), bare.fields.fb_personal);
});
test('regression (Kyoto): same exchange, same X post and the same strong lines as before; hook field is optional', () => {
  assert.ok(F.x_post.includes('“Kyoto in the fall, hands down.”') && F.x_post.startsWith('“So forget the calendar'));
  const top = r.analysis.quotables.slice(0, 5).map(s => s.text);
  ['No spreadsheets, no capes, just Kyoto and jazz.', 'Simple, stunning, and zero spreadsheets allowed.', 'Kyoto, jazz, zero capes, zero spreadsheets.'].forEach(x => assert.ok(top.includes(x), x));
  assert.ok(F.tiktok.includes('Wait for Audrey’s answer') && F.fb_personal.includes('Kyoto, jazz, zero capes, zero spreadsheets.'));
  assert.ok(!r.analysis.hook);
});
test('AI brief carries the hook and the punchline rule; the page has the optional HOOK field wired in', () => {
  const b = C.buildCampaignBrief(Object.assign({ hook: 'Permission to roast my ass' }, LIN));
  assert.ok(b.includes('CREATOR HOOK / PROMPT') && b.includes('Permission to roast my ass') && /PUNCHLINE/.test(b) && /flagged or uncertain/.test(b));
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), js = fs.readFileSync(path.join(__dirname, '..', 'studio.js'), 'utf8');
  assert.ok(/id="mmHook"/.test(html) && /hook: \$\('mmHook'\)\.value/.test(js) && /saved\.hook/.test(js));
});
// ---------- V1 fixes (Grok AI-brief test, Dec 13 2026) ----------
const LSRT_FIXED = M.parseCaptions(fs.readFileSync(path.join(__dirname, 'samples', 'clip46-launderer-X-original.srt'), 'utf8').replace('[launderer?]', 'laundry'));
const LFIX = Object.assign({ hook: 'Permission to roast my ass' }, LIN, { cues: LSRT_FIXED });
const GROK_INLINE = fs.readFileSync(path.join(__dirname, 'samples', 'ai-fixtures', 'launderer.grok-inline.txt'), 'utf8');
test('V1 fix 1+3: Grok’s real reply with ===MARKERS=== inline parses 9/9 (aliases too) and invisible characters are stripped', () => {
  assert.ok(/\u200B/.test(GROK_INLINE) && /side quests\. ===END=== ===X_REPLY===/.test(GROK_INLINE), 'fixture is the raw paste');
  const g = C.applyCampaignResponse(GROK_INLINE, LFIX);
  assert.deepStrictEqual(g.missing, []);
  C.FIELD_IDS.forEach(k => assert.ok(g.fields[k] && !/[\u200B-\u200D\u2060\uFEFF]/.test(g.fields[k]) && !/===/.test(g.fields[k]), k + ': ' + g.fields[k]));
  assert.ok(g.fields.x_post.startsWith('Permission to roast my a**.\nCaptain'));
  assert.ok(g.fields.instagram.endsWith('#Comedy') && g.fields.fb_personal.endsWith('1evZXpmPXJrRAX'));
  const al = C.parseCampaignResponse('**===TWITTER===** Hi there. ===END=== ===FB_PAGE=== Page \u2060post. ===END=== ### ===YOUTUBE_DESC=== Desc\uFEFF ===END=== ===REELS=== Reel\u200C ===END=== ===FB_PERSONAL=== Me\u200D ===END===');
  assert.deepStrictEqual(al.fields, { x_post: 'Hi there.', fb_page: 'Page post.', youtube_desc: 'Desc', instagram: 'Reel', fb_personal: 'Me' });
  assert.strictEqual(C.parseCampaignResponse('Score was 2 == 2 and x ==== y ===NOTASECTION=== stays').fields.x_post, undefined);
});
test('V1 fix 5: spoken lines copied without quotation marks are checked — a skipped sentence without … needs review (not blocked); in order or with … passes', () => {
  const g = C.applyCampaignResponse(GROK_INLINE, LFIX);
  assert.ok(!g.checks.x_post.ok && g.checks.x_post.issues.some(i => /skip “And then the water quit in protest\.” without …/.test(i)), g.checks.x_post.issues.join('|'));
  C.FIELD_IDS.filter(k => k !== 'x_post').forEach(k => assert.ok(g.checks[k].ok, k + ': ' + g.checks[k].issues.join(' | ')));
  const wrap = x => '===X===\n' + x + '\n===END===';
  const base = 'Captain, the fucking laundry. You went to do laundry and somehow founded a media company, declared war on a coconut, attempted to get your XO laid and launched a live broadcast.';
  assert.ok(C.applyCampaignResponse(wrap(base + ' … Even the plumbing has had enough of your side quests.'), LFIX).checks.x_post.ok, 'ellipsis marks the skip');
  assert.ok(C.applyCampaignResponse(wrap(base + ' And then the water quit in protest. Even the plumbing has had enough of your side quests.'), LFIX).checks.x_post.ok, 'in order');
  const rev = C.applyCampaignResponse(wrap('Even the plumbing has had enough of your side quests. ' + base), LFIX);
  assert.ok(rev.checks.x_post.issues.some(i => /out of order/.test(i)));
  assert.ok(C.spokenRunNotes('My own words about the laundry. Even the plumbing has had enough of your side quests.', rev.analysis).length === 0, 'own words are not quotes');
});
test('V1 fix 4+5: the clip brief limits the creator hook to 2–3 posts, asks for platform-fitted openings, and keeps spoken lines in order', () => {
  const b = C.buildCampaignBrief(LFIX);
  assert.ok(b.includes('quote it masked, word for word, in at most 2–3 posts, best on X and one other; every other post opens with its own idea drawn from the transcript, fitted to that platform’s audience; no two posts start alike'));
  assert.ok(b.includes('When you use spoken lines, keep them in order; mark any skipped words with …'));
  assert.ok(!/build the posts around it/.test(b) && b.includes('Permission to roast my ass'));
});
test('V1 fix 2: a recognised reply with 0 fields keeps the page as is and shows a clear “nothing was filled” message', () => {
  const junk = C.applyCampaignResponse('Sure! ===INSTAGRAM=== ===END=== ===LINKEDIN===', LFIX);
  assert.ok(C.looksLikeCampaignResponse('Sure! ===INSTAGRAM=== ===END=== ===LINKEDIN===') && junk.missing.length === C.FIELD_IDS.length);
  const studio = fs.readFileSync(path.join(__dirname, '..', 'studio.js'), 'utf8'), app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.ok(/if \(r\.missing\.length === C\.FIELD_IDS\.length\) return false;\s*\n\s*state\.campaign =/.test(studio));
  assert.ok(/Nothing was filled/.test(app) && /if \(window\.Infin8Studio\.fillCampaign\(reply\)\) return true;\s*\n\s*showNotice\(NOTHING_FILLED/.test(app));
});
console.log('campaign tests passed (' + passed + ')');
