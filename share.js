/*
 * iNFiN8 Content Engine — share helpers (free, no network calls, no dependencies).
 *
 * Ported from the iNFiN8 Puzzle share feature (infin8-puzzle src/data/share.ts + SharePanel.tsx):
 * copyText() with the hidden-textarea fallback, Web Share API detection, and intent URLs.
 * Nothing here posts anything: every link only opens the platform's own composer, and you tap Post.
 *
 * Works in the browser (window.Infin8Share) and in Node (module.exports) for tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Infin8Share = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const enc = encodeURIComponent;
  const MAX_URL = 8000; // keep intent links well under common browser/server URL limits

  // X counts every link as 23 characters and most emoji as 2.
  function segments(t) {
    if (typeof Intl !== 'undefined' && Intl.Segmenter) return Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t), x => x.segment);
    return Array.from(t.replace(/\uFE0F/g, ''));
  }
  function xLength(text) {
    const t = String(text || '').replace(/https?:\/\/\S+/g, 'x'.repeat(23));
    return segments(t).reduce((n, g) => n + (/\p{Extended_Pictographic}/u.test(g) ? 2 : 1), 0);
  }
  // Bluesky counts graphemes (what you see as one character).
  function graphemes(text) { return segments(String(text || '')).length; }

  // prefill: 'text' (official text prefill) · 'text-unofficial' (works today, undocumented — we copy first too)
  //          'link' (only the link is passed; text is copied for you to paste) · 'none' (no web composer link; copy + open)
  const TARGETS = {
    x: { label: 'X', prefill: 'text', limit: 280, count: xLength,
      url: (t, o) => `https://x.com/intent/post?text=${enc(t)}${o && replyId(o.replyTo) ? `&in_reply_to=${replyId(o.replyTo)}` : ''}` },
    threads: { label: 'Threads', prefill: 'text', limit: 500, url: t => `https://www.threads.com/intent/post?text=${enc(t)}` },
    bluesky: { label: 'Bluesky', prefill: 'text', limit: 300, count: graphemes, url: t => `https://bsky.app/intent/compose?text=${enc(t)}` },
    linkedin: { label: 'LinkedIn', prefill: 'text-unofficial', limit: 3000, copyFirst: true,
      url: t => `https://www.linkedin.com/feed/?shareActive=true&text=${enc(t)}`, fallback: 'https://www.linkedin.com/feed/' },
    substack: { label: 'Substack', prefill: 'text-unofficial', copyFirst: true,
      url: t => `https://substack.com/notes?action=compose&message=${enc(t)}`, fallback: 'https://substack.com/notes' },
    facebook: { label: 'Facebook', prefill: 'link', copyFirst: true,
      url: (t, o) => (o.link ? `https://www.facebook.com/sharer/sharer.php?u=${enc(o.link)}` : 'https://www.facebook.com/') },
    instagram: { label: 'Instagram', prefill: 'none', copyFirst: true, url: () => 'https://www.instagram.com/' },
    tiktok: { label: 'TikTok', prefill: 'none', copyFirst: true, url: () => 'https://www.tiktok.com/upload' },
    youtube: { label: 'YouTube', prefill: 'none', copyFirst: true, url: () => 'https://www.youtube.com/upload' },
    whatsapp: { label: 'WhatsApp', prefill: 'text', url: t => `https://wa.me/?text=${enc(t)}` },
    email: { label: 'Email', prefill: 'text', url: (t, o) => `mailto:?subject=${enc(o.title || '')}&body=${enc(t)}` }
  };
  // Which composers fit each card.
  const PLAN = {
    x: ['x', 'threads', 'bluesky'],
    linkedin: ['linkedin'],
    instagram: ['instagram'],
    facebook: ['facebook'],
    reels: ['tiktok', 'instagram'],
    substack: ['substack'],
    story: ['instagram', 'facebook'],
    cta: ['x', 'threads', 'whatsapp', 'email'],
    // multimedia campaign fields (campaign.js) — same composers, never auto-posting
    x_post: ['x', 'threads', 'bluesky'],
    x_reply: ['x'],
    tiktok: ['tiktok'],
    youtube: ['youtube'],
    linkedin_post: ['linkedin'],
    fb_page: ['facebook'],
    fb_personal: ['facebook']
  };
  // "https://x.com/DJAlevy8/status/123…" or a bare id → the id X's reply intent needs (in_reply_to). Never guessed.
  function replyId(v) {
    const m = /^(?:https?:\/\/(?:www\.)?(?:x|twitter)\.com\/[A-Za-z0-9_]{1,15}\/status\/)?(\d{5,25})(?:[/?#].*)?$/.exec(String(v || '').trim());
    return m ? m[1] : '';
  }
  const HINTS = {
    text: 'Opens with your text filled in.',
    'text-unofficial': 'Copies your text, then opens the composer with it filled in. If the box is empty, just paste.',
    link: 'Facebook can’t take pre-filled text. Your text is copied — paste it in.',
    none: 'No web share link for this one. Your text is copied — paste it in the app.'
  };

  // Everything the share sheet needs for one card. Never posts; never invents a link.
  function shareOptions(kind, text, o) {
    o = o || {};
    const t = String(text || '').trim();
    const blocked = !t ? 'Nothing to share yet.'
      : /\[ADD LINK\]/.test(t) ? 'Add your link first (paste it in the link field and tap DISTRIBUTE ♾️, or delete the [ADD LINK] line).'
        : /\[(?:ADD|INSERT|YOUR|TBD|TODO|TK|LINK|URL|NAME|PLACEHOLDER)[^\]]*\]|\{\{[^}]*\}\}/i.test(t) ? 'Fill in the placeholder before sharing.' : '';
    return (PLAN[kind] || []).map(id => {
      const tg = TARGETS[id];
      const length = tg.count ? tg.count(t) : t.length;
      let href = tg.url(t, o);
      let prefill = tg.prefill;
      if (href.length > MAX_URL && tg.fallback) { href = tg.fallback; prefill = 'none'; } // too long for a link: copy + open
      const reason = blocked || (tg.limit && length > tg.limit ? `Too long for ${tg.label} (${length} / ${tg.limit}). Shorten it first.` : '');
      return { id, label: tg.label, href, prefill, copyFirst: !!tg.copyFirst || prefill === 'none', length, limit: tg.limit || null,
        disabled: !!reason, reason, hint: HINTS[prefill] };
    });
  }

  function canNativeShare() {
    return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  }

  /** Copy text. Tries the clipboard API, then a hidden textarea (better in some iframes). From the puzzle's copyText(). */
  async function copyText(value) {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch (e) { /* fall through — common in cross-origin iframes */ }
    try {
      if (typeof document === 'undefined') return false;
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.setAttribute('readonly', '');
      ta.setAttribute('aria-hidden', 'true');
      ta.style.position = 'fixed';
      ta.style.top = '0';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, value.length);
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) {
      return false;
    }
  }

  /** Native share sheet with the text only (the link is already inside the text — passing url too can put the link first). */
  async function nativeShare(title, text) {
    if (!canNativeShare()) return 'unsupported';
    try { await navigator.share({ title: title || '', text }); return 'shared'; }
    catch (err) { return err && err.name === 'AbortError' ? 'cancelled' : 'failed'; }
  }

  return { TARGETS, PLAN, HINTS, replyId, shareOptions, copyText, canNativeShare, nativeShare, xLength, graphemes, MAX_URL };
});
