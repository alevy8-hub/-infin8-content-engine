/*
 * iNFiN8 Content Engine — AI brief handoff (free, no API, no network, no keys).
 *
 * Builds a complete, provider-neutral brief DJ can paste into Grok or ChatGPT,
 * and parses the AI's plain-text reply back into the eight platform cards.
 * The offline extraction engine is unchanged and remains the fallback.
 *
 * Works in the browser (window.Infin8Brief) and in Node (module.exports) for tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./engine.js'));
  } else {
    root.Infin8Brief = factory(root.Infin8Engine);
  }
})(typeof self !== 'undefined' ? self : this, function (Engine) {
  'use strict';

  const KINDS = ['x', 'linkedin', 'instagram', 'facebook', 'reels', 'substack', 'story', 'cta'];
  const SECTION_NAME = {
    x: 'X',
    linkedin: 'LINKEDIN',
    instagram: 'INSTAGRAM',
    facebook: 'FACEBOOK',
    reels: 'REELS',
    substack: 'SUBSTACK',
    story: 'STORY',
    cta: 'CTA'
  };
  const ALIASES = {
    x: ['x', 'twitter', 'tweet'],
    linkedin: ['linkedin', 'linked in', 'linked-in'],
    instagram: ['instagram', 'insta', 'ig'],
    facebook: ['facebook', 'fb'],
    reels: ['reels', 'tiktok', 'tiktok / reels', 'tiktok/reels', 'tik tok', 'tiktok reels', 'tiktok-reels'],
    substack: ['substack', 'substack note', 'substack notes', 'substacknote'],
    story: ['story', 'stories', 'ig story', 'instagram story'],
    cta: ['cta', 'call to action', 'the invitation', 'invitation']
  };
  const LINK_PLATFORMS = ['x', 'linkedin', 'facebook', 'substack', 'story', 'cta'];
  const NO_LINK_PLATFORMS = ['instagram', 'reels'];

  const HEADER_RX = /(?:^|\n)[ \t]*(?:#{1,3}[ \t]*)?(?:\*{1,3}|_{1,3})?[ \t]*={2,4}[ \t]*([A-Za-z][A-Za-z0-9 /_\-]{0,40})[ \t]*={2,4}[ \t]*(?:\*{1,3}|_{1,3})?[ \t]*(?=\n|$)/g;
  const END_LINE_RX = /^[ \t]*(?:#{1,3}[ \t]*)?(?:\*{1,3}|_{1,3})?[ \t]*={2,4}[ \t]*END[ \t]*={2,4}[ \t]*(?:\*{1,3}|_{1,3})?[ \t]*$/i;
  const CHATTER_RX = /^(sure[,.]?|of course|absolutely|here(?:'s| is| are)|i(?:'ve| have) (?:written|drafted|put|prepared)|hope this helps|let me know|happy to|if you(?:'d| would) like|want me to|i can (?:also|tweak)|done[.!]?\s*$|you('re| are) (all set|welcome))/i;

  function collapse(s) { return String(s || '').replace(/[ \t]+/g, ' ').replace(/\s+\n/g, '\n').trim(); }
  function kindOfName(name) {
    const n = String(name || '').toLowerCase().replace(/\s+/g, ' ').trim();
    for (const k of KINDS) if (ALIASES[k].includes(n)) return k;
    return '';
  }
  function normalizeShell(s) {
    return String(s || '')
      .replace(/^\uFEFF/, '')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\u00A0/g, ' ')
      .replace(/[\u200B-\u200D\uFEFF]/g, '');
  }
  function normalizeQuotes(s) {
    return String(s || '')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, '-');
  }

  // Unwrap a single outer markdown fence (``` or ```text ... ```), leaving inner text intact.
  function unwrapFence(s) {
    const t = String(s || '').trim();
    const m = t.match(/^```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n```$/);
    return m ? m[1].replace(/^\n+|\n+$/g, '') : t;
  }

  function looksLikeResponse(text) {
    const t = unwrapFence(normalizeShell(text));
    const names = [];
    t.replace(HEADER_RX, (_, name) => { names.push(name); return _; });
    const kinds = names.map(kindOfName).filter(k => k && k);
    const unique = Array.from(new Set(kinds));
    return unique.length >= 2;
  }

  function isChatter(block) {
    const t = collapse(block);
    if (!t) return true;
    if (t.length > 400) return false;
    const lines = t.split('\n').map(l => l.trim()).filter(Boolean);
    return lines.length <= 4 && lines.every(l => CHATTER_RX.test(l) || /^[-*~_]{3,}$/.test(l) || /^#{1,3}\s/.test(l));
  }

  function parseResponse(raw) {
    const original = String(raw || '');
    let text = unwrapFence(normalizeShell(original));
    // If a fence wraps only part of a noisy paste, also unwrap fenced islands that contain delimiters
    text = text.replace(/```[a-zA-Z0-9_-]*\s*\n([\s\S]*?)\n```/g, (all, inner) =>
      /={2,4}\s*[A-Za-z]/.test(inner) ? inner : all
    );

    const headers = [];
    HEADER_RX.lastIndex = 0;
    let m;
    const rx = new RegExp(HEADER_RX.source, 'g');
    while ((m = rx.exec(text))) {
      if (String(m[1]).trim().toUpperCase() === 'END') continue;
      headers.push({ name: m[1], kind: kindOfName(m[1]), start: m.index, headEnd: m.index + m[0].length, raw: m[0] });
    }

    const outputs = {};
    KINDS.forEach(k => { outputs[k] = ''; });
    const unknown = [];
    const seen = {};
    let leftoverParts = [];

    if (!headers.length) {
      return {
        outputs,
        leftover: isChatter(text) ? '' : text.trim(),
        missing: KINDS.slice(),
        unknown,
        raw: original,
        ok: false
      };
    }

    const before = text.slice(0, headers[0].start).trim();
    if (before && !isChatter(before)) leftoverParts.push(before);

    headers.forEach((h, i) => {
      const endAt = i + 1 < headers.length ? headers[i + 1].start : text.length;
      let body = text.slice(h.headEnd, endAt);
      const lines = body.split('\n');
      // stop at a standalone ===END=== (don't drop text after it — collect as leftover if it isn't chatter / next header)
      let endIdx = -1;
      for (let li = 0; li < lines.length; li++) {
        if (END_LINE_RX.test(lines[li])) { endIdx = li; break; }
      }
      let after = '';
      if (endIdx >= 0) {
        after = lines.slice(endIdx + 1).join('\n').trim();
        body = lines.slice(0, endIdx).join('\n');
      }
      body = unwrapFence(body.replace(/^\n+|\n+$/g, ''));
      if (h.kind) {
        if (seen[h.kind]) {
          // a second block for the same platform: keep the first, don't drop the second
          leftoverParts.push('=== ' + h.name + ' === (extra)\n' + body + (after ? '\n' + after : ''));
        } else {
          outputs[h.kind] = body;
          seen[h.kind] = true;
          if (after && !isChatter(after)) leftoverParts.push(after);
        }
      } else if (String(h.name).trim().toUpperCase() === 'END') {
        if (body && !isChatter(body)) leftoverParts.push(body);
        if (after && !isChatter(after)) leftoverParts.push(after);
      } else {
        unknown.push({ name: h.name, text: body });
        leftoverParts.push('=== ' + h.name + ' ===\n' + body);
        if (after && !isChatter(after)) leftoverParts.push(after);
      }
    });

    const leftover = leftoverParts.map(p => p.trim()).filter(Boolean).join('\n\n').trim();
    const missing = KINDS.filter(k => !String(outputs[k] || '').trim());
    return { outputs, leftover, missing, unknown, raw: original, ok: missing.length === 0 && !leftover };
  }

  // ----- brief -----
  const VOICE = 'Grounded, direct, and human. Speak from experience and clear thinking, not from marketing. No hype, no fear, no exaggeration, no engagement bait (for example: “Drop your answer in the comments,” “Save this for later” used as a forced closer, “What do you think?”).';

  const BRANDS = 'DJ ALEVY8, iNFiN8, Becoming iNFiN8, iNFiN8 VERSE, LiFT, RESiN8, MUSiX, MiND, iNMiNiT';

  const STYLE_EXAMPLE = [
    'Everyone tells you to think outside the box.',
    '',
    'But what if the box itself is the problem?',
    '',
    'Before breaking the rules, I want to understand why they exist.',
    '',
    'That’s the difference between thinking outside the box and thinking in layers.',
    '',
    '♾️✨'
  ].join('\n');

  function platformBlock() {
    const A = Engine.ANGLES;
    const L = Engine.LIMITS;
    return [
      `- X — ${A.x.name}: ${A.x.purpose} Write a short invitation, not a condensed article. Hard limit: ${L.x} characters (on X, every link counts as 23 characters). Also keep the post usable on Bluesky (300 characters). Include the original link if one was provided.`,
      `- LinkedIn — ${A.linkedin.name}: ${A.linkedin.purpose} Invite the reader into one lesson. Do not recap the article as “key points.” Limit: ${L.linkedin} characters. Include the original link if one was provided.`,
      `- Instagram — ${A.instagram.name}: ${A.instagram.purpose} A save-worthy invitation, not a bullet summary of the piece. First line no more than 125 characters (what shows before “more”). Total limit: ${L.instagram} characters. Do NOT include a URL in the Instagram caption.`,
      `- Facebook — ${A.facebook.name}: ${A.facebook.purpose} One moment or tension, told as an invitation — not a retelling of the whole piece. Limit: ${L.facebook} characters. Include the original link if one was provided.`,
      `- TikTok / Reels — ${A.reels.name}: ${A.reels.purpose} A spoken invitation, not a narrated table of contents. Limit: ${L.reels} characters. Do NOT include a URL in the spoken script. Use this exact structure, with these labels on their own lines:`,
      `  HOOK (0–3s):`,
      `  (one spoken line)`,
      `  ON-SCREEN TEXT:`,
      `  (short title or phrase)`,
      `  SCRIPT:`,
      `  (spoken beats)`,
      `  CLOSE:`,
      `  (spoken close)`,
      `- Substack Note — ${A.substack.name}: ${A.substack.purpose} One considered thought that invites a slower look — not a digest of the article. Aim for about 700 characters; hard limit: ${L.substack}. Include the original link if one was provided.`,
      `- Story — ${A.story.name}: ${A.story.purpose} One unfolding invitation, slide by slide — not a slideshow of every section. Limit: ${L.story} characters. Each slide no more than 120 characters (the link slide may be longer). Use this exact structure:`,
      `  SLIDE 1`,
      `  (text)`,
      `  SLIDE 2`,
      `  (text)`,
      `  Continue for as many slides as you need (about 4–7). The last slide may be the original link if one was provided.`,
      `- CTA — ${A.cta.name}: ${A.cta.purpose} A clear invitation to go further, not a sales pitch and not a forced question. Limit: ${L.cta} characters. Include the original link if one was provided.`
    ].join('\n');
  }

  function formatBlock() {
    return KINDS.map(k => `===${SECTION_NAME[k]}===\n(the full ${Engine.NAMES[k]} post, ready to paste)\n===END===`).join('\n\n');
  }

  function buildBrief(source, opts) {
    opts = opts || {};
    const article = String(source || '').trim();
    const link = Engine.cleanLink(opts.link || '');
    const linkLine = link
      ? link
      : 'None provided. Do not invent a URL. Omit the link rather than using a placeholder such as [ADD LINK].';

    return [
      'You are helping DJ ALEVY8 write eight platform-specific social posts for the iNFiN8 Content Engine, inspired by one existing article.',
      '',
      'The article is the source. The social post is the invitation.',
      '',
      'Do not summarize, condense, or retell the article. Do not write a miniature version of it. Compose fresh, engaging posts inspired by its ideas — posts that could stand on their own in a feed, create curiosity, deliver standalone value, and leave the audience wanting to discover more.',
      '',
      '## Your job',
      '1. Read and understand the ENTIRE article below before writing anything. Do not draft from the title or the opening paragraph alone.',
      '2. From the whole article, identify eight DISTINCT ideas or angles — one per platform, using the assigned editorial angles listed below. No two posts may be built on the same idea.',
      '3. For EACH platform, write one complete social invitation (not a summary) that has all three of these parts:',
      '   - HOOK: a compelling, relevant reason to stop scrolling, fitted to that platform and its angle.',
      '   - VALUE: one cohesive thought that stands on its own — a complete idea, freshly composed, not stitched excerpts and not a recap of the article.',
      '   - CTA: a natural invitation to engage, reflect, or discover the original article. Include the original link only on the platforms that support it (see below). Do not force a promotional closer, and do not end every post with a question.',
      '4. Run the self-check below. Only then output the eight posts in the exact format specified at the end — and output nothing else.',
      '',
      '## The creative standard (style example — do not copy)',
      'This is an X post DJ wrote, inspired by his article “I Think in Layers.” It is the quality model for all eight platforms. Study the pattern. Do not copy these lines, do not reuse this exact invitation, and do not lean on this same “box / layers” idea even if the article below is that one. Write eight new invitations, each from a different idea in the article.',
      '',
      STYLE_EXAMPLE,
      '',
      'The pattern (use it; do not copy the example’s wording or topic):',
      '1. A familiar belief — something the audience already thinks they know.',
      '2. A reframe or tension — a turn that makes that belief incomplete.',
      '3. His principle, in his words and meaning — grounded in the article, never invented.',
      '4. A payoff line — so the post delivers standalone value and names the insight.',
      '5. An optional ♾️✨ sign-off — used selectively, on at most one or two posts (for example X or Instagram), and only when it feels natural. Never on all eight. Do not invent other emoji sign-offs.',
      '',
      '## Voice',
      VOICE,
      'Write as if DJ wrote the post himself. You may paraphrase and frame originally, as long as you preserve his authentic voice, intended meaning, and factual accuracy.',
      '',
      '## Hard rules',
      '- NEVER invent personal experiences, opinions, statistics, numbers, or claims that are not in the article.',
      '- Do not repeat a hook, excerpt, conclusion, question, CTA, or underlying idea across platforms. Each of the eight posts must be a distinct invitation.',
      '- Use these exact brand spellings wherever they appear: ' + BRANDS + '. Otherwise keep the article’s own spelling.',
      '- Respect the platform character limits below.',
      '- Include the original link on X, LinkedIn, Facebook, Substack Note, Story, and CTA — only if a link was provided, and as a way to discover the original, not as a wrapper that says the post is a summary of the article. Do NOT put a URL in the Instagram caption or in the TikTok/Reels spoken script.',
      '- Hashtags, if any, should be sparing (0–3) and taken from topics actually in the article. Never invent a topic just to add a tag.',
      '- If a platform cannot honestly support a post from this article, still write the best faithful invitation you can. Do not pad with filler.',
      '',
      '## Don’t do this',
      '- Do not start with “In this article…”, “In my latest piece…”, “Today I want to talk about…”, or any similar framing.',
      '- Do not recap the article’s sections in order.',
      '- Do not list every point, lesson, or takeaway from the article.',
      '- Do not end every post with a question. A question may appear where it is the genuine tension, not as a default closer.',
      '- Do not write a condensed or miniature version of the article and call it a post.',
      '- Do not copy the style example, and do not force ♾️✨ onto every card.',
      '- Do not use engagement bait, hype, fear, or forced promotion.',
      '',
      '## Platforms and angles',
      'Each platform gets its own idea from the article, expressed as an invitation in that platform’s shape. Do not build two cards on the same idea.',
      platformBlock(),
      '',
      '## Original link',
      linkLine,
      '',
      '## The article',
      'Read and understand the ENTIRE article below before you write. This is the source. The posts you write are invitations, not a retelling of this text:',
      '',
      '<<<ARTICLE',
      article,
      'ARTICLE>>>',
      '',
      '## Self-check (do this silently, then answer)',
      'Before you output anything, check all of the following. If any item fails, revise first.',
      '- Did I write invitations, or miniature versions of the article?',
      '- Does each of the eight posts introduce a distinct idea? (No two cards built on the same idea.)',
      '- Does any post summarize, recap sections in order, list every point, or start with “In this article…”?',
      '- Do all eight posts end with a question? If so, change most of them. A question is not the default closer.',
      '- Did I invent any personal experience, opinion, statistic, or claim that is not in the article?',
      '- Did I copy the style example, or reuse its exact “box / layers” invitation?',
      '- Are the hooks, conclusions, and CTAs all distinct? Is ♾️✨ used on at most one or two posts?',
      '- Are character limits, link rules, and exact brand spellings respected?',
      'Only after this self-check should you output the eight posts.',
      '',
      '## Output format',
      'Output ALL EIGHT sections, in this order, using these exact delimiters. The body of each section is the post itself — no extra title, numbering, or commentary inside the section. You may wrap the entire answer in a single plain-text code block if your interface requires one, but keep these delimiters exactly as written. Output nothing before the first delimiter and nothing after the last ===END===.',
      '',
      formatBlock(),
      '',
      'Output nothing else.'
    ].join('\\n');
  }

  // ----- hooks / CTAs for cross-card checks -----
  function hookOf(kind, text) {
    const t = String(text || '').trim();
    if (!t) return '';
    if (kind === 'reels') {
      const m = t.match(/^HOOK \(0–3s\):\s*\n(.+)$/m);
      if (m) return m[1].trim();
    }
    if (kind === 'story') {
      const slides = t.split(/^SLIDE \s*\d+\s*$/m).map(s => s.trim()).filter(Boolean);
      if (slides[0]) return slides[0].split('\n')[0].trim();
    }
    const lines = t.split(/\n+/).map(l => l.trim()).filter(l => l && !/^(?:Key points:|HOOK \(0–3s\):|ON-SCREEN TEXT:|SCRIPT:|CLOSE:|SLIDE \d+|≈)/.test(l));
    let first = (lines[0] || '').replace(/^[→•\-]\s*/, '');
    // a title-only first line (no sentence end) is not the hook when a real sentence follows
    if (lines[1] && first.length <= 80 && !/[.!?]$/.test(first)) first = lines[1].replace(/^[→•\-]\s*/, '');
    const sent = first.split(/(?<=[.!?])\s+/)[0] || first;
    return sent.trim();
  }
  function ctaOf(kind, text) {
    const t = String(text || '').trim();
    if (!t) return '';
    if (kind === 'reels') {
      const m = t.match(/^CLOSE:\s*\n(.+)$/m);
      if (m) return m[1].trim();
    }
    if (kind === 'story') {
      const slides = t.split(/^SLIDE \s*\d+\s*$/m).map(s => s.trim()).filter(Boolean);
      return (slides[slides.length - 1] || '').trim();
    }
    const lines = t.split(/\n+/).map(l => l.trim()).filter(l => l && !/^(?:#[A-Za-z0-9_]+\s*)+$/.test(l) && !/^≈/.test(l) && !/^(?:HOOK \(0–3s\):|ON-SCREEN TEXT:|SCRIPT:|CLOSE:|SLIDE \d+|Key points:)$/.test(l));
    return (lines[lines.length - 1] || '').trim();
  }

  function urlsIn(s) {
    return (String(s || '').match(/https?:\/\/[^\s<>"')\]]+/gi) || []).map(u => u.replace(/[.,;:]+$/, ''));
  }

  function brandIssues(text) {
    const issues = [];
    const patterns = [
      { name: 'iNFiN8 VERSE', rx: /\b(?:infin8\s+verse|Infin8\s+Verse|INFIN8\s+VERSE)\b/g, ok: 'iNFiN8 VERSE' },
      { name: 'Becoming iNFiN8', rx: /\b(?:[Bb]ecoming\s+(?:Infin8|INFIN8|infin8)|BECOMING\s+iNFiN8)\b/g, ok: 'Becoming iNFiN8' },
      { name: 'DJ ALEVY8', rx: /(?<![\w@\/.-])(?:DJ\s+Alevy8|Dj\s+Alevy8|dj\s+alevy8)\b/g, ok: 'DJ ALEVY8' },
      { name: 'iNFiN8', rx: /\b(?:INFIN8|Infin8|infin8)\b/g, ok: 'iNFiN8' },
      { name: 'RESiN8', rx: /\b(?:RESIN8|Resin8|resin8)\b/g, ok: 'RESiN8' },
      { name: 'MUSiX', rx: /\b(?:MUSIX|Musix|musix)\b/g, ok: 'MUSiX' },
      { name: 'iNMiNiT', rx: /\b(?:INMINIT|Inminit|inminit)\b/g, ok: 'iNMiNiT' }
    ];
    const seen = new Set();
    patterns.forEach(p => {
      const rx = new RegExp(p.rx.source, p.rx.flags.replace(/g/g,'') + 'g');
      let m;
      while ((m = rx.exec(text))) {
        const ctx = text.slice(Math.max(0, m.index - 32), m.index + m[0].length + 8);
        if (/https?:\/\/\S*$/.test(text.slice(Math.max(0, m.index - 64), m.index)) || /@\w*$/.test(text.slice(Math.max(0, m.index - 20), m.index))) continue;
        if (m[0] === p.ok) continue;
        // don't flag iNFiN8 inside a longer exact brand already accepted
        if (p.ok === 'iNFiN8' && /iNFiN8 VERSE|Becoming iNFiN8/.test(text.slice(Math.max(0, m.index - 10), m.index + m[0].length + 8))) continue;
        const key = p.name + ':' + m[0];
        if (seen.has(key)) continue;
        seen.add(key);
        issues.push(`Brand spelling should be ${p.ok}, not “${m[0]}”`);
      }
    });
    return issues;
  }

  function allowedUrls(source, link) {
    const list = urlsIn(source);
    if (link) list.push(link);
    return list;
  }
  function urlAllowed(u, allowed) {
    const n = u.replace(/\/$/, '').toLowerCase();
    return allowed.some(a => {
      const b = String(a).replace(/\/$/, '').toLowerCase();
      return n === b || n.startsWith(b) || b.startsWith(n);
    });
  }

  function applyResponse(raw, source, opts) {
    opts = opts || {};
    const link = Engine.cleanLink(opts.link || '');
    const parsed = parseResponse(raw);
    const doc = Engine.parse(String(source || ''));
    doc.link = link;
    const notes = {};
    const checks = {};
    const outputs = {};
    KINDS.forEach(k => { notes[k] = []; outputs[k] = parsed.outputs[k] || ''; });

    if (parsed.leftover) {
      const preview = parsed.leftover.length > 140 ? parsed.leftover.slice(0, 140).trim() + '…' : parsed.leftover;
      // surface leftover on every missing or first card? Better: a shared leftover note applied to a general field,
      // and mention it on the first non-empty card so it is never silent.
      const target = KINDS.find(k => outputs[k].trim()) || 'x';
      notes[target].push('Unparsed text was left outside the eight sections — review it, it was not dropped: “' + preview.replace(/\s+/g, ' ') + '”');
    }
    parsed.missing.forEach(k => {
      notes[k].push('The AI response had no ' + Engine.NAMES[k] + ' section. Paste the full reply or write this card.');
    });
    parsed.unknown.forEach(u => {
      const target = KINDS.find(k => outputs[k].trim()) || 'x';
      notes[target].push('An unexpected section “' + u.name + '” was in the reply and was not dropped. Review it in the leftover text.');
    });

    const allowed = allowedUrls(source, link);
    const hooks = {};
    const ctas = {};
    KINDS.forEach(k => {
      const t = outputs[k];
      if (!t.trim()) return;
      if (link && /\[ADD LINK\]/.test(t)) notes[k].push('This draft still has [ADD LINK] even though a link was provided.');
      if (NO_LINK_PLATFORMS.indexOf(k) >= 0 && urlsIn(t).length) {
        notes[k].push('A link should not appear in the ' + Engine.NAMES[k] + ' ' + (k === 'reels' ? 'script' : 'caption') + '.');
      }
      urlsIn(t).forEach(u => {
        if (!urlAllowed(u, allowed)) notes[k].push('Unexpected link — “' + u + '” is not the original link and is not in the article.');
      });
      if (link && LINK_PLATFORMS.indexOf(k) >= 0 && !urlsIn(t).some(u => urlAllowed(u, [link]))) {
        notes[k].push('The original link wasn’t included in this draft.');
      }
      brandIssues(t).forEach(msg => notes[k].push(msg));
      hooks[k] = hookOf(k, t);
      ctas[k] = ctaOf(k, t);
    });
    const hookOwner = {};
    const ctaOwner = {};
    KINDS.forEach(k => {
      const hk = hooks[k] ? Engine.keyOf(hooks[k]) : '';
      if (hk) {
        if (hookOwner[hk]) notes[k].push('Same hook as ' + Engine.NAMES[hookOwner[hk]] + '.');
        else hookOwner[hk] = k;
      }
      const ck = ctas[k] ? Engine.keyOf(ctas[k]) : '';
      if (ck) {
        if (ctaOwner[ck]) notes[k].push('Same call to action as ' + Engine.NAMES[ctaOwner[ck]] + '.');
        else ctaOwner[ck] = k;
      }
    });

    doc.cardNotes = notes;
    doc.cardDrafts = Object.assign({}, outputs);
    KINDS.forEach(k => {
      checks[k] = Engine.validate(k, outputs[k], doc, { ai: true });
    });
    return {
      doc,
      outputs,
      checks,
      notes,
      leftover: parsed.leftover,
      missing: parsed.missing,
      unknown: parsed.unknown,
      hooks,
      ctas,
      parsed
    };
  }

  return {
    KINDS,
    SECTION_NAME,
    LINK_PLATFORMS,
    NO_LINK_PLATFORMS,
    buildBrief,
    looksLikeResponse,
    parseResponse,
    applyResponse,
    hookOf,
    ctaOf,
    brandIssues,
    formatExample: formatBlock
  };
});
