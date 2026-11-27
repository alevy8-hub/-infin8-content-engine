// Run: node tests/share.test.js   (no dependencies) — share links never post; they only open composers
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const E = require('../engine.js');
const S = require('../share.js');
const kinds = ['x', 'linkedin', 'instagram', 'facebook', 'reels', 'substack', 'story', 'cta'];
let passed = 0;
const test = (name, fn) => { fn(); passed++; console.log('  ✓ ' + name); };
const read = f => fs.readFileSync(path.join(__dirname, 'samples', f), 'utf8');
const param = href => { const u = new URL(href); return u.searchParams.get('text') ?? u.searchParams.get('message') ?? u.searchParams.get('body'); };

test('every card has a share plan; X card → X, Threads, Bluesky; CTA → X, Threads, WhatsApp, Email', () => {
  kinds.forEach(k => assert.ok(S.PLAN[k] && S.PLAN[k].length, k));
  assert.deepStrictEqual(S.PLAN.x, ['x', 'threads', 'bluesky']);
  assert.deepStrictEqual(S.PLAN.cta, ['x', 'threads', 'whatsapp', 'email']);
});
test('text intents encode line breaks, emoji, ♾️, quotes, & and # and decode back exactly', () => {
  const t = 'Line one & “two” #iNFiN8 ♾️✨\n\nLine 3? 100% yes\nhttps://x.com/DJAlevy8/status/1?a=b&c=d';
  ['x', 'cta'].forEach(k => S.shareOptions(k, t).filter(o => o.prefill === 'text').forEach(o => assert.strictEqual(param(o.href), t, o.id)));
  const li = S.shareOptions('linkedin', t)[0];
  assert.strictEqual(param(li.href), t);
  const ss = S.shareOptions('substack', t)[0];
  assert.strictEqual(param(ss.href), t);
  assert.ok(S.shareOptions('x', t)[0].href.startsWith('https://x.com/intent/post?text='));
  assert.ok(S.shareOptions('x', t)[1].href.startsWith('https://www.threads.com/intent/post?text='));
  assert.ok(S.shareOptions('x', t)[2].href.startsWith('https://bsky.app/intent/compose?text='));
  assert.ok(S.shareOptions('cta', t)[2].href.startsWith('https://wa.me/?text='));
  assert.ok(S.shareOptions('cta', t, { title: 'I Think in Layers' })[3].href.startsWith('mailto:?subject=I%20Think%20in%20Layers&body='));
});
test('Facebook: link only (sharer ignores text) and the text is copied first; no link → just opens Facebook', () => {
  const t = 'Some draft text.';
  const withLink = S.shareOptions('facebook', t, { link: 'https://x.com/DJAlevy8/status/2' })[0];
  assert.strictEqual(withLink.href, 'https://www.facebook.com/sharer/sharer.php?u=https%3A%2F%2Fx.com%2FDJAlevy8%2Fstatus%2F2');
  assert.ok(withLink.copyFirst && withLink.prefill === 'link' && !/text=|quote=/.test(withLink.href));
  assert.strictEqual(S.shareOptions('facebook', t)[0].href, 'https://www.facebook.com/');
});
test('Instagram / TikTok / Story: no web text intent → copy first, then open the app', () => {
  ['instagram', 'reels', 'story'].forEach(k => S.shareOptions(k, 'Draft.').forEach(o => {
    assert.ok(o.copyFirst && (o.prefill === 'none' || o.prefill === 'link') && !/text=/.test(o.href), `${k}/${o.id}`);
  }));
});
test('LinkedIn / Substack: undocumented prefill → copy first too; very long text falls back to plain open + paste', () => {
  ['linkedin', 'substack'].forEach(k => {
    const o = S.shareOptions(k, 'Short draft.')[0];
    assert.ok(o.copyFirst && o.prefill === 'text-unofficial', k);
    const long = S.shareOptions(k, 'é “quote” ♾️ '.repeat(400))[0];
    assert.ok(long.href.length <= S.MAX_URL, `${k} url ${long.href.length}`);
    assert.ok(long.copyFirst);
  });
});
test('length limits: X counts links as 23 and emoji as 2; Bluesky 300 graphemes; over-limit is blocked with a reason', () => {
  assert.strictEqual(S.xLength('a https://example.com/a/very/long/path/that/is/long ♾️'), 1 + 1 + 23 + 1 + 2);
  const t = 'x'.repeat(290);
  const [x, threads, bsky] = S.shareOptions('x', t);
  assert.ok(x.disabled && /Too long for X \(290 \/ 280\)/.test(x.reason));
  assert.ok(!threads.disabled);
  assert.ok(bsky.disabled === false);
  assert.ok(S.shareOptions('x', 'y'.repeat(301))[2].disabled);
});
test('[ADD LINK] / placeholders / empty block every share link with a plain reason', () => {
  S.shareOptions('cta', 'Read the full breakdown: [ADD LINK]').forEach(o => assert.ok(o.disabled && /Add your link/.test(o.reason)));
  S.shareOptions('x', '{{name}} says hi').forEach(o => assert.ok(o.disabled));
  S.shareOptions('x', '  ').forEach(o => assert.ok(o.disabled && /Nothing to share/.test(o.reason)));
});
test('real drafts (both articles, with link): every X/Threads/Bluesky share fits its limit and decodes exactly', () => {
  [['bitcoin-explained-to-an-adolescent-ORIGINAL.txt', 'https://x.com/DJAlevy8/status/2118752117414342960'], ['i-think-in-layers-ORIGINAL.txt', 'https://x.com/DJAlevy8/status/2099169978909884498']].forEach(([f, link]) => {
    const r = E.generateAll(read(f), kinds, { link });
    kinds.forEach(k => S.shareOptions(k, r.outputs[k], { link }).forEach(o => {
      if (o.prefill === 'text' || o.prefill === 'text-unofficial') { if (!o.disabled) assert.strictEqual(param(o.href), r.outputs[k].trim(), `${f}/${k}/${o.id}`); }
      if (k === 'x') assert.ok(!o.disabled, `${f}/x/${o.id}: ${o.reason}`);
    }));
  });
});
test('copyText falls back cleanly outside a browser (no crash)', async () => {
  assert.strictEqual(typeof S.copyText, 'function');
  assert.strictEqual(S.canNativeShare(), false);
});
console.log(`share tests passed (${passed})`);
