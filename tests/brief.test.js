// iNFiN8 Content Engine — AI brief + parser tests (no network, no API).
// Sample replies in tests/samples/ai-fixtures/ are hand-written TEST FIXTURES, not real Grok or ChatGPT output.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const E = require('../engine.js');
const B = require('../brief.js');

const S = path.join(__dirname, 'samples');
const F = path.join(S, 'ai-fixtures');
const read = f => fs.readFileSync(path.join(S, f), 'utf8');
const fixture = f => fs.readFileSync(path.join(F, f), 'utf8');

const BTC = read('bitcoin-explained-to-an-adolescent-ORIGINAL.txt');
const LAY = read('i-think-in-layers-ORIGINAL.txt');
const BTC_LINK = 'https://x.com/DJAlevy8/status/2118752117414342960';
const LAY_LINK = 'https://x.com/DJAlevy8/status/2099169978909884498';
const KINDS = B.KINDS;

let passed = 0;
function test(name, fn) { fn(); passed++; }

test('buildBrief includes the full article, the link, the rules, the voice, and the exact format', () => {
  const brief = B.buildBrief(BTC, { link: BTC_LINK });
  assert.ok(brief.includes(BTC.trim()), 'article missing from brief');
  assert.ok(brief.includes(BTC_LINK), 'link missing from brief');
  assert.ok(/Read and understand the ENTIRE article/i.test(brief));
  assert.ok(/NEVER invent personal experiences/i.test(brief));
  assert.ok(/no hype|No hype/i.test(brief));
  assert.ok(brief.includes('DJ ALEVY8') && brief.includes('iNFiN8') && brief.includes('Becoming iNFiN8') && brief.includes('iNFiN8 VERSE'));
  assert.ok(brief.includes('LiFT') && brief.includes('RESiN8') && brief.includes('MUSiX') && brief.includes('MiND'));
  assert.ok(/Do NOT (put a URL|include a URL)/i.test(brief) && /Instagram/i.test(brief) && /Reels/i.test(brief));
  KINDS.forEach(k => {
    assert.ok(brief.includes('===' + B.SECTION_NAME[k] + '==='), 'format missing ' + k);
    assert.ok(brief.includes(E.ANGLES[k].name), 'angle missing ' + k);
  });
  assert.ok(/output nothing else/i.test(brief));
  assert.ok(brief.includes('<<<ARTICLE') && brief.includes('ARTICLE>>>'));
  assert.ok(/280/.test(brief) && /Bluesky/i.test(brief) && /300/.test(brief));
  // invitation framing (v0.5.1) — posts are invitations, not miniature articles
  assert.ok(/The article is the source\. The social post is the invitation\./.test(brief));
  assert.ok(/Do not summarize, condense, or retell the article/i.test(brief));
  assert.ok(brief.includes('Everyone tells you to think outside the box.'));
  assert.ok(brief.includes('That’s the difference between thinking outside the box and thinking in layers.') || brief.includes("That's the difference between thinking outside the box and thinking in layers."));
  assert.ok(brief.includes('♾️✨'));
  assert.ok(/style example|quality model/i.test(brief) && /Do not copy/i.test(brief));
  assert.ok(/familiar belief/i.test(brief) && /reframe or tension/i.test(brief) && /payoff line/i.test(brief));
  assert.ok(/No two posts may be built on the same idea|no two cards built on the same idea/i.test(brief));
  assert.ok(/In this article/i.test(brief) && /Don’t do this|Do not recap the article’s sections in order|Do not list every point/i.test(brief));
  assert.ok(/Do not end every post with a question/i.test(brief));
  assert.ok(/## Self-check/i.test(brief));
  // no link case tells the model not to invent one
  const none = B.buildBrief('Hello world.', { link: '' });
  assert.ok(/None provided/i.test(none) && /Do not invent/i.test(none));
  assert.ok(!/https?:\/\//.test(none.split('## The article')[0].split('## Original link')[1]));
});

test('buildBrief frames the job as invitations and keeps the response format unchanged', () => {
  const brief = B.buildBrief(LAY, { link: LAY_LINK });
  assert.ok(brief.includes(LAY.trim()), 'layers article missing from brief');
  assert.ok(brief.includes(LAY_LINK));
  // the style example is labeled, and the required delimiters are still present
  assert.ok(/style example — do not copy|style example, not to be copied|Do not copy these lines/i.test(brief));
  KINDS.forEach(k => assert.ok(brief.includes('===' + B.SECTION_NAME[k] + '==='), k));
  assert.ok(/HOOK \(0–3s\):/.test(brief) && /SLIDE 1/.test(brief) && /===END===/.test(brief));
  // the example itself is not the only X instruction — format still asks for a fresh X post
  const formatPart = brief.split('## Output format')[1] || '';
  assert.ok(formatPart.includes('===X===') && formatPart.includes('===END==='));
});

test('looksLikeResponse detects a delimited reply and rejects ordinary articles', () => {
  assert.ok(B.looksLikeResponse(fixture('bitcoin.clean.txt')));
  assert.ok(B.looksLikeResponse(fixture('bitcoin.chatgpt.txt')));
  assert.ok(B.looksLikeResponse(fixture('layers.grok.txt')));
  assert.ok(!B.looksLikeResponse(BTC));
  assert.ok(!B.looksLikeResponse('Just a thought about Bitcoin and layers.'));
});

function assertEight(parsed, label) {
  KINDS.forEach(k => {
    assert.ok(String(parsed.outputs[k] || '').trim(), `${label}: missing ${k}`);
    assert.ok(!/===(?:X|LINKEDIN|END)===/.test(parsed.outputs[k]), `${label}: delimiter leaked into ${k}`);
  });
  assert.deepStrictEqual(parsed.missing, [], label + ' missing: ' + parsed.missing);
}

test('parser: clean format fills all eight cards and drops nothing', () => {
  const p = B.parseResponse(fixture('bitcoin.clean.txt'));
  assertEight(p, 'bitcoin.clean');
  assert.ok(p.outputs.x.includes('You can’t text somebody $50,000 of gold') || p.outputs.x.includes("You can't text somebody $50,000 of gold") || p.outputs.x.includes('You can\u2019t text somebody $50,000 of gold'));
  assert.ok(p.outputs.instagram.includes('Your seed phrase is effectively your wallet'));
  assert.ok(/^HOOK \(0–3s\):/m.test(p.outputs.reels) && /^CLOSE:/m.test(p.outputs.reels));
  assert.ok(/^SLIDE 1$/m.test(p.outputs.story));
  assert.strictEqual(p.leftover, '');
});

test('parser robustness: ChatGPT-style markdown (fence, bold headers, chatter, smart quotes, extra blanks)', () => {
  const p = B.parseResponse(fixture('bitcoin.chatgpt.txt'));
  assertEight(p, 'bitcoin.chatgpt');
  assert.ok(p.outputs.x.includes('gold for the internet generation'));
  assert.ok(/[\u201C\u201D]|“hold Bitcoin”|"hold Bitcoin"/.test(p.outputs.instagram) || p.outputs.instagram.includes('hold Bitcoin'));
  assert.ok(!p.leftover || !/Hope this helps/.test(p.leftover), 'chatter should not be kept as leftover: ' + p.leftover);
  assert.ok(!p.outputs.x.includes('Of course'));
  assert.ok(!p.outputs.cta.includes('Hope this helps'));
});

test('parser robustness: Grok-style (spaced delimiters, CRLF, heading, extra section, chatter)', () => {
  const p = B.parseResponse(fixture('layers.grok.txt'));
  assertEight(p, 'layers.grok');
  assert.ok(p.outputs.x.includes('Inside the box'));
  assert.ok(p.outputs.linkedin.includes('rearview mirror'));
  assert.ok(p.leftover && /Optional tighter cut/.test(p.leftover), 'extra NOTES section must not be dropped: ' + p.leftover);
  assert.ok(!/Want me to tweak/.test(p.outputs.cta + p.outputs.story));
});

test('parser robustness: missing section, extra section, leftover kept', () => {
  const src = fixture('bitcoin.clean.txt').replace(/===INSTAGRAM===[\s\S]*?===END===\n\n/, '');
  const p = B.parseResponse(src);
  assert.ok(p.missing.includes('instagram'));
  assert.ok(!p.outputs.instagram.trim());
  assert.ok(p.outputs.x.trim() && p.outputs.cta.trim());
  const extra = fixture('bitcoin.clean.txt') + '\n\n===BONUS===\nA ninth post that must not disappear.\n===END===\n';
  const e = B.parseResponse(extra);
  assertEight(e, 'extra-section');
  assert.ok(/ninth post that must not disappear/.test(e.leftover), e.leftover);
});

test('applyResponse on both fixture articles: eight cards, distinct hooks/CTAs, limits, no silent drop', () => {
  const cases = [
    ['bitcoin.clean', BTC, BTC_LINK, fixture('bitcoin.clean.txt')],
    ['bitcoin.chatgpt', BTC, BTC_LINK, fixture('bitcoin.chatgpt.txt')],
    ['layers.clean', LAY, LAY_LINK, fixture('layers.clean.txt')],
    ['layers.grok', LAY, LAY_LINK, fixture('layers.grok.txt')]
  ];
  cases.forEach(([name, src, link, raw]) => {
    const r = B.applyResponse(raw, src, { link });
    KINDS.forEach(k => {
      assert.ok(r.outputs[k].trim(), `${name}/${k} empty`);
      assert.ok(r.outputs[k].length <= E.LIMITS[k], `${name}/${k} over limit ${r.outputs[k].length}/${E.LIMITS[k]}`);
      if (!r.checks[k].ok) {
        // leftover notice on one card is allowed for the grok extra section; everything else should be READY
        const leftoverOnly = r.checks[k].issues.every(i => /Unparsed text|unexpected section/i.test(i));
        assert.ok(leftoverOnly, `${name}/${k}: ${r.checks[k].issues.join(' | ')}`);
      }
    });
    const hooks = KINDS.map(k => r.hooks[k]).filter(Boolean);
    const ctas = KINDS.map(k => r.ctas[k]).filter(Boolean);
    assert.strictEqual(new Set(hooks.map(E.keyOf)).size, hooks.length, `${name} duplicate hooks:\n` + hooks.join('\n---\n'));
    assert.strictEqual(new Set(ctas.map(E.keyOf)).size, ctas.length, `${name} duplicate CTAs:\n` + ctas.join('\n---\n'));
    if (name === 'layers.grok') assert.ok(r.leftover && /Optional tighter cut/.test(r.leftover));
  });
});

test('validation: over limit, duplicate hook/CTA, [ADD LINK] when a link was given, unexpected link, brand misspelling, check this fact', () => {
  const base = fixture('bitcoin.clean.txt');
  const rLimit = B.applyResponse(base.replace(
    /===X===[\s\S]*?===END===/,
    '===X===\n' + ('Bitcoin is digital money. ').repeat(40) + '\n===\nEND==='.replace('===\nEND===', '===END===')) , BTC, { link: BTC_LINK });
  // fix in case I botched — do it cleanly:
  const longX = '===X===\n' + ('Bitcoin is digital money. ').repeat(40) + 'Full article: ' + BTC_LINK + '\n===END===\n\n' + base.replace(/===X===[\s\S]*?===END===\n\n/, '');
  const over = B.applyResponse(longX, BTC, { link: BTC_LINK });
  assert.ok(!over.checks.x.ok && over.checks.x.issues.some(i => /over the|limit/i.test(i)), over.checks.x.issues.join(' | '));

  const dupHook = base.replace(
    /===INSTAGRAM===\n[\s\S]*?\n\n/,
    '===INSTAGRAM===\nYou can’t text somebody $50,000 of gold. You can send Bitcoin.\n\nA useful reminder.\n\n'
  );
  const dh = B.applyResponse(dupHook, BTC, { link: BTC_LINK });
  const hookDup = KINDS.some(k => dh.checks[k].issues.some(i => /Same hook/i.test(i)));
  assert.ok(hookDup, 'expected a same-hook flag: ' + JSON.stringify(Object.fromEntries(KINDS.map(k => [k, dh.checks[k].issues]))));

  const addLink = base.replace('Read the full breakdown: https://x.com/DJAlevy8/status/2118752117414342960', 'Read the full breakdown: [ADD LINK]');
  const al = B.applyResponse(addLink, BTC, { link: BTC_LINK });
  assert.ok(!al.checks.cta.ok && al.checks.cta.issues.some(i => /ADD LINK/.test(i)), al.checks.cta.issues.join(' | '));

  const badUrl = base.replace('https://x.com/DJAlevy8/status/2118752117414342960', 'https://evil.example/phish');
  // replace only in X to test unexpected link (other cards still have the real one)
  const onlyX = base.replace(
    'Full article: https://x.com/DJAlevy8/status/2118752117414342960',
    'Full article: https://evil.example/phish'
  );
  const bu = B.applyResponse(onlyX, BTC, { link: BTC_LINK });
  assert.ok(!bu.checks.x.ok && bu.checks.x.issues.some(i => /Unexpected link/.test(i)), bu.checks.x.issues.join(' | '));

  const brand = base.replace(
    'Learn before you speculate.',
    'I built INFIN8 so DJ Alevy8 could share this.'
  );
  const br = B.applyResponse(brand, BTC, { link: BTC_LINK });
  const brandHit = br.checks.cta.issues.some(i => /iNFiN8/.test(i) || /DJ ALEVY8/.test(i) || /Brand spelling/.test(i));
  assert.ok(brandHit, 'expected a brand flag: ' + br.checks.cta.issues.join(' | '));

  const fact = base.replace(
    'Maximum supply: 21 million BTC.',
    'Maximum supply: 21 million BTC. It will be worth $1,234,567 tomorrow.'
  );
  const fa = B.applyResponse(fact, BTC, { link: BTC_LINK });
  assert.ok(!fa.checks.reels.ok && fa.checks.reels.issues.some(i => /check this fact/i.test(i)), fa.checks.reels.issues.join(' | '));
});

test('instagram and reels are flagged if they contain a URL', () => {
  const base = fixture('bitcoin.clean.txt');
  const ig = base.replace('Never share that phrase. Ever.', 'Read it: ' + BTC_LINK + '\n\nNever share that phrase. Ever.');
  const r = B.applyResponse(ig, BTC, { link: BTC_LINK });
  assert.ok(!r.checks.instagram.ok && r.checks.instagram.issues.some(i => /should not appear/i.test(i)), r.checks.instagram.issues.join(' | '));
});

console.log(`brief tests passed (${passed})`);
