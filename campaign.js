/*
 * iNFiN8 Content Engine — multimedia campaign copy (free, no network calls).
 *
 * Reads what a clip actually says (captions / transcript / notes), finds the moment that carries it
 * (the setup question, the answer, the cold open, the payoff, the most quotable lines) and writes a
 * genuinely different post per platform, each with its own angle and CTA placement:
 *   (strong words are masked with symbols on every platform, X included: d*mn — the audio is never touched)
 *   X = the original dialogue, link in the reply · Instagram = the moment, clean, link in bio
 *   TikTok = the curiosity hook, clean, link in bio · YouTube Shorts = title + description, clean, link in description
 *   LinkedIn = the professional angle, link in the post · Facebook = the story on the artist page + a personal share, link in the post
 * Extractive like engine.js: every quoted line comes from the transcript, every claim from DJ's notes. Nothing is invented.
 *
 * Works in the browser (window.Infin8Campaign) and in Node (module.exports) for tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'), require('./media.js'), require('./brief.js'), require('./share.js'));
  else root.Infin8Campaign = factory(root.Infin8Engine, root.Infin8Media, root.Infin8Brief, root.Infin8Share);
})(typeof self !== 'undefined' ? self : this, function (Engine, Media, Brief, Share) {
  'use strict';

  // Platform panels (what DJ sees) and the copy fields inside them.
  const PLATFORMS = [
    { id: 'x', label: 'X', handle: '@DJAlevy8', fields: ['x_post', 'x_reply'], format: '1x1', captioned: false, cta: 'Link goes in the reply, not the post.' },
    { id: 'instagram', label: 'Instagram Reels', handle: 'Instagram', fields: ['instagram'], format: '9x16', captioned: true, cta: 'Link in bio — set the bio link first.' },
    { id: 'tiktok', label: 'TikTok', handle: '@djalevy8', fields: ['tiktok'], format: '9x16', captioned: true, cta: 'Link in bio — set the bio link first.' },
    { id: 'youtube', label: 'YouTube Shorts', handle: 'YouTube', fields: ['youtube_title', 'youtube_desc'], format: '9x16', captioned: false, srt: true, cta: 'Link in the description.' },
    { id: 'linkedin', label: 'LinkedIn', handle: 'Ryan P. Miller', fields: ['linkedin'], format: '4x5', captioned: false, srt: true, cta: 'Link in the post.' },
    { id: 'facebook', label: 'Facebook', handle: 'DJ ALEVY8 page + personal profile', fields: ['fb_page', 'fb_personal'], format: '4x5', captioned: false, srt: true, cta: 'Link in the post.' }
  ];
  const FIELDS = {
    x_post: { label: 'X post', platform: 'x', angle: 'The exchange — original dialogue, word for word', limit: 280, count: 'x', link: 'none', clean: false, share: 'x_post' },
    x_reply: { label: 'X reply (post right after)', platform: 'x', angle: 'The link, as a reply to your own post', limit: 280, count: 'x', link: 'required', clean: false, share: 'x_reply' },
    instagram: { label: 'Instagram caption', platform: 'instagram', angle: 'The moment — clean, save-worthy', limit: 2200, link: 'bio', clean: true, share: 'instagram' },
    tiktok: { label: 'TikTok caption', platform: 'tiktok', angle: 'The curiosity hook — question first, answer in the video', limit: 2200, link: 'bio', clean: true, share: 'tiktok' },
    youtube_title: { label: 'YouTube Shorts title', platform: 'youtube', angle: 'The answer as a title', limit: 100, link: 'none', clean: true, share: 'youtube' },
    youtube_desc: { label: 'YouTube description', platform: 'youtube', angle: 'Context + the full line + link', limit: 5000, link: 'required', clean: true, share: 'youtube' },
    linkedin: { label: 'LinkedIn post', platform: 'linkedin', angle: 'The professional angle — why it matters', limit: 3000, link: 'required', clean: true, share: 'linkedin_post' },
    fb_page: { label: 'Facebook · DJ ALEVY8 page', platform: 'facebook', angle: 'The story, told from the payoff', limit: 2000, link: 'required', clean: false, share: 'fb_page' },
    fb_personal: { label: 'Facebook · personal share', platform: 'facebook', angle: 'One-line share from your profile', limit: 600, link: 'required', clean: false, share: 'fb_personal' }
  };
  const FIELD_IDS = Object.keys(FIELDS);
  const SECTION = { x_post: 'X', x_reply: 'X_REPLY', instagram: 'INSTAGRAM', tiktok: 'TIKTOK', youtube_title: 'YOUTUBE_TITLE', youtube_desc: 'YOUTUBE_DESCRIPTION',
    linkedin: 'LINKEDIN', fb_page: 'FACEBOOK_PAGE', fb_personal: 'FACEBOOK_PERSONAL' };

  const collapse = s => String(s || '').replace(/\s+/g, ' ').trim();
  const words = s => (collapse(s).match(/[A-Za-z0-9’']+/g) || []);
  const xLen = t => (Share && Share.xLength ? Share.xLength(t) : String(t).length);
  const keyOf = s => collapse(s).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const STOP_CAPS = new Set(['I', 'I\'m', 'I’m', 'Im', 'Captain', 'Deal', 'Then', 'So', 'And', 'But', 'The', 'A', 'An', 'We', 'We\'d', 'You', 'You\'re', 'This', 'That', 'It', 'It\'s', 'No', 'Yes', 'Okay', 'OK', 'Oh', 'Hey', 'Mr', 'Ms', 'Mrs', 'Dr']);

  // ---------- understand ----------
  function splitSentences(text) {
    return (collapse(text).match(/[^.!?…]+(?:[.!?…]+["”’)]*|$)/g) || []).map(s => s.trim()).filter(s => s && /[A-Za-z0-9]/.test(s));
  }
  function stripQuotes(s) { return String(s || '').replace(/^["“”]+|["“”]+$/g, '').trim(); }
  function turnsOf(cues, names) {
    const turns = [];
    Media.applyNames(cues, names || {}).forEach(c => {
      const name = c.name || '';
      const t = c.text.replace(/\s*\n\s*/g, ' ');
      const last = turns[turns.length - 1];
      if (last && last.speaker === c.speaker) { last.text += ' ' + t; last.end = c.end; }
      else turns.push({ speaker: c.speaker || '', name, text: t, start: c.start, end: c.end });
    });
    turns.forEach((t, i) => { t.index = i; t.sentences = splitSentences(t.text).map(s => ({ text: s, name: t.name, speaker: t.speaker, turn: i })); });
    return turns;
  }
  function quotability(s) {
    const w = words(s.text).length;
    let score = 0;
    if (w >= 4 && w <= 16) score += 3; else if (w <= 24) score += 1; else score -= 2;
    if (/\b(zero|no|never|every|only|hands down|locked in|first|best|real|simple)\b/i.test(s.text)) score += 1.5;
    if (/,.*,/.test(s.text)) score += 0.5;
    if (/!$/.test(s.text)) score += 0.5;
    if (/^(?:I'm in|Deal|Okay|Yes|No|Yeah|Right)\.?$/i.test(s.text) || w < 3) score -= 3;
    if (/\?$/.test(s.text) && w < 5) score -= 2;
    if (Media.findProfanity(s.text).length) score -= 0.5;
    return score;
  }
  /** What the clip is: speakers, the setup question and its answer, the cold open, the payoff and quotable lines. */
  function understand(input) {
    input = input || {};
    const cues = (input.cues || []).filter(c => c && c.text);
    const names = input.names || {};
    const turns = turnsOf(cues, names);
    const sentences = [].concat.apply([], turns.map(t => t.sentences));
    const speakers = Media.speakersOf(cues).map(s => ({ label: s, name: names[s] || Media.displayName(s) }));
    let exchange = null;
    turns.forEach((t, i) => {
      const next = turns[i + 1];
      if (!next || (next.speaker === t.speaker && t.speaker)) return;
      t.sentences.forEach(s => {
        if (!/\?["”]?$/.test(s.text) || words(s.text).length < 5) return;
        const ans = next.sentences.filter(x => words(x.text).length >= 3);
        if (!ans.length) return;
        const score = words(s.text).length + (/\b(you|your)\b/i.test(s.text) ? 3 : 0) + (/\b(if|what|where|why|how|who|which|would)\b/i.test(s.text) ? 3 : 0) - i * 0.5;
        if (!exchange || score > exchange.score) exchange = { q: s, a: ans[0], more: ans.slice(1), qTurn: t, aTurn: next, score };
      });
    });
    const coldOpen = sentences[0] || null;
    // payoff: the closing turn when it is short ("Locked in. It's a date."), otherwise its last full sentence
    let payoff = null;
    const lastTurn = turns[turns.length - 1];
    if (lastTurn && words(lastTurn.text).length >= 3 && words(lastTurn.text).length <= 16 && (lastTurn !== (exchange && exchange.qTurn))) payoff = { text: collapse(lastTurn.text), name: lastTurn.name, speaker: lastTurn.speaker, turn: lastTurn.index, whole: true };
    else for (let i = sentences.length - 1; i >= 0; i--) if (words(sentences[i].text).length >= 3) { payoff = sentences[i]; break; }
    const quotables = sentences.filter(s => !exchange || (s !== exchange.q && s !== exchange.a)).map(s => ({ s, score: quotability(s) }))
      .sort((x, y) => y.score - x.score).map(x => x.s);
    const speakerWords = new Set([].concat.apply([], speakers.map(s => words(s.label + ' ' + s.name))).map(w => w.toLowerCase()));
    // proper nouns (Kyoto, Gion …): seen capitalised mid-sentence at least once; ranked by how often they come up
    const counts = {};
    const mid = new Set();
    sentences.forEach(s => {
      collapse(s.text).split(' ').forEach((w, i) => {
        const clean = w.replace(/[^A-Za-z0-9’'-]/g, '').replace(/[’']s$/, '');
        if (!/^[A-Z][a-z]{2,}/.test(clean) || STOP_CAPS.has(clean) || speakerWords.has(clean.toLowerCase())) return;
        counts[clean] = (counts[clean] || 0) + 1;
        if (i > 0) mid.add(clean);
      });
    });
    const places = Object.keys(counts).filter(w => mid.has(w)).sort((x, y) => counts[y] - counts[x]).slice(0, 3);
    const notesDoc = input.notes && collapse(input.notes) ? Engine.parse(String(input.notes)) : null;
    const context = notesDoc ? notesDoc.sentences.map(s => s.text || s).map(collapse).filter(s => s && !/^https?:/.test(s)).slice(0, 6) : [];
    const profanity = Media.profanityInCues(cues);
    return { cues, turns, sentences, speakers, exchange, coldOpen, payoff, quotables, places, context, profanity, title: collapse(input.title), link: Engine.cleanLink(input.link || '') };
  }

  // ---------- write ----------
  function tagify(s) {
    const t = String(s || '').replace(/&/g, ' and ').replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean)
      .map(w => /^[A-Z0-9]+$/.test(w) && w.length > 1 && !/^[0-9]+$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join('');
    return t && /[A-Za-z]/.test(t) ? '#' + t : '';
  }
  function hashtagsFor(a, input, n, extra) {
    const given = String(input.hashtags || '').match(/#[\p{L}\p{N}_]+/gu) || [];
    const auto = [];
    if (!given.length) {
      const showTitle = a.title.split(/[·|:–—]/)[0];
      if (showTitle) auto.push(tagify(showTitle));
      a.places.slice(0, 1).forEach(p => auto.push('#' + p.replace(/[^A-Za-z0-9]/g, '')));
      (extra || []).forEach(t => auto.push(t));
      auto.push('#iNFiN8');
    }
    const all = [];
    given.concat(auto).forEach(t => { if (t && !all.some(x => x.toLowerCase() === t.toLowerCase())) all.push(t); });
    return all.slice(0, n).join(' ');
  }
  const q = s => '“' + stripQuotes(s) + '”';
  function clean(text, on) { return on ? Media.maskProfanity(text) : text; }
  function pickQuotable(a, used, o) {
    o = o || {};
    for (const s of a.quotables) {
      const k = keyOf(s.text);
      if (used.has(k)) continue;
      if (o.clean && Media.findProfanity(s.text).length) continue;
      if (o.maxWords && words(s.text).length > o.maxWords) continue;
      if (o.notQuestion && /\?$/.test(s.text)) continue;
      used.add(k);
      return s;
    }
    return null;
  }
  function fitX(parts, limit) {
    const p = parts.filter(Boolean);
    const join = arr => arr.map(x => typeof x === 'string' ? x : x.text).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
    let out = join(p);
    while (xLen(out) > limit) {
      const i = p.map(x => typeof x === 'object' && x.optional).lastIndexOf(true);
      if (i < 0) break;
      p.splice(i, 1);
      out = join(p);
    }
    return out;
  }
  function linkOr(a) { return a.link || '[ADD LINK]'; }
  function said(s) { return s && s.name ? s.name : ''; }

  function generateCampaign(input) {
    input = input || {};
    const a = understand(input);
    const out = {};
    const notes = {};
    FIELD_IDS.forEach(k => { notes[k] = []; });
    const used = new Set();
    const ex = a.exchange;
    const show = a.title || '';
    if (!a.sentences.length) {
      FIELD_IDS.forEach(k => { out[k] = ''; notes[k].push('Add captions, a transcript or notes so there is something to write from.'); });
      return { fields: out, analysis: a, notes, checks: checkAll(out, a, notes) };
    }

    // X — the exchange, original words (kept as said), link in the reply
    {
      const parts = [];
      if (a.coldOpen && (!ex || (a.coldOpen !== ex.q && keyOf(a.coldOpen.text) !== keyOf(ex.q.text)))) parts.push({ text: q(a.coldOpen.text), optional: true });
      if (parts.length && a.coldOpen) used.add(keyOf(a.coldOpen.text));   // never quote the same line twice
      if (ex) {
        parts.push((said(ex.q) ? said(ex.q) + ': ' : '') + q(ex.q.text) + '\n' + (said(ex.a) ? said(ex.a) + ': ' : '') + q(ex.a.text));
        used.add(keyOf(ex.q.text)); used.add(keyOf(ex.a.text));
      } else {
        const s = pickQuotable(a, used, {});
        if (s) parts.push((said(s) ? said(s) + ': ' : '') + q(s.text));
      }
      parts.push(((show ? show + ' ' : '') + '🎧 Full episode in the reply 👇').trim());
      out.x_post = fitX(parts, 280);
      if (a.coldOpen) used.add(keyOf(a.coldOpen.text));
      out.x_reply = 'Full episode' + (show ? ' · ' + show : '') + ': ' + linkOr(a);
    }

    // Instagram — the moment, clean, link in bio
    {
      const lines = [];
      const lead = ex ? ex.a : pickQuotable(a, used, { clean: true, notQuestion: true });
      if (lead) lines.push(q(clean(lead.text, true)) + (said(lead) ? ' — ' + said(lead) : '') + ' 🎧');
      if (ex) lines.push((said(ex.q) ? said(ex.q) + ' asked: ' : '') + q(clean(ex.q.text, true)));
      const extra = (ex && ex.more.find(s => !Media.findProfanity(s.text).length && words(s.text).length <= 26 && !used.has(keyOf(s.text)))) || pickQuotable(a, used, { clean: true, notQuestion: true });
      if (extra) { lines.push(clean(extra.text, true)); used.add(keyOf(extra.text)); }
      if (show) lines.push(show);
      lines.push('Full episode · link in bio ♾️');
      lines.push(hashtagsFor(a, input, 5, ['#Unscripted']));
      out.instagram = lines.filter(Boolean).join('\n');
    }

    // TikTok — the curiosity hook: the question, answer withheld for the video
    {
      const lines = [];
      if (ex) lines.push(q(clean(ex.q.text, true)) + (said(ex.a) ? ' Wait for ' + said(ex.a) + '’s answer 🎧' : ' Wait for the answer 🎧'));
      else {
        const s = pickQuotable(a, used, { clean: true, maxWords: 18 });
        if (s) lines.push(q(clean(s.text, true)) + ' 🎧');
      }
      const punch = pickQuotable(a, used, { clean: true, maxWords: 10, notQuestion: true });
      if (punch) lines.push(clean(punch.text, true));
      lines.push((show ? show + ' · ' : '') + 'full episode · link in bio');
      lines.push(hashtagsFor(a, input, 4, ['#Unscripted']));
      out.tiktok = lines.filter(Boolean).join('\n');
    }

    // YouTube Shorts — the answer as a title; description with context + link
    {
      const lead = ex ? ex.a : (pickQuotable(a, used, { clean: true, notQuestion: true }) || a.sentences[0]);
      const tail = ' #Shorts';
      let base = (said(lead) ? said(lead) + ': ' : '') + q(clean(lead.text, true));
      if (show && (base + ' | ' + show + tail).length <= 100) base += ' | ' + show;
      if ((base + tail).length > 100) base = Engine.shorten(base, 100 - tail.length - 1);
      out.youtube_title = base + tail;
      // description: the part of the answer the title doesn't show (the detail), then DJ's context
      const d = [];
      const detail = ex ? ex.more.filter(s => !used.has(keyOf(s.text)) && !Media.findProfanity(s.text).length).slice(0, 1) : [];
      if (detail.length) { d.push(q(clean(detail.map(s => s.text).join(' '), true)) + (said(ex.a) ? ' — ' + said(ex.a) : '')); detail.forEach(s => used.add(keyOf(s.text))); }
      if (!detail.length && ex) d.push((said(ex.q) ? said(ex.q) + ' asked: ' : '') + q(clean(ex.q.text, true)));
      if (a.context[0]) d.push(clean(a.context[0], true));
      if (show) d.push(show);
      d.push('Full episode: ' + linkOr(a));
      d.push(hashtagsFor(a, input, 3, []));
      out.youtube_desc = d.filter(Boolean).join('\n');
    }

    // LinkedIn — the professional angle: DJ's own context first, the exchange as evidence, link in the post
    {
      const p = [];
      if (a.context.length) p.push(clean(a.context[0], true));
      else { p.push('An unscripted moment' + (show ? ' from ' + show : '') + '.'); notes.linkedin.push('Add a line or two in your notes about why this matters to you — LinkedIn leads with that.'); }
      if (ex) p.push((said(ex.q) ? said(ex.q) + ' asked ' + (said(ex.a) || '') + ': ' : '') + q(clean(ex.q.text, true)) + '\n' + (said(ex.a) ? 'The answer: ' : '') + q(clean(ex.a.text, true)));
      const lesson = a.context.slice(1).find(s => !/^https?:/.test(s));
      if (lesson) p.push(clean(lesson, true));
      else { const s = pickQuotable(a, used, { clean: true, notQuestion: true }); if (s) p.push(q(clean(s.text, true)) + (said(s) ? ' — ' + said(s) : '')); }
      p.push('Full episode: ' + linkOr(a));
      p.push(hashtagsFor(a, input, 3, ['#HumanAI']));
      out.linkedin = p.filter(Boolean).join('\n\n');
    }

    // Facebook page — the story told from the payoff; link in the post
    {
      const p = [];
      if (a.payoff) p.push(q(a.payoff.text) + (said(a.payoff) ? ' — ' + said(a.payoff) : ''));
      if (ex) p.push((said(ex.q) ? 'It started when ' + said(ex.q) + ' asked: ' : '') + q(ex.q.text) + '\n' + (said(ex.a) ? said(ex.a) + '’s answer: ' : '') + q(ex.a.text));
      if (a.context[1] || a.context[0]) p.push(a.context[1] || a.context[0]);
      p.push((show ? show + ' · ' : '') + 'Full episode: ' + linkOr(a));
      p.push(hashtagsFor(a, input, 2, []));
      out.fb_page = p.filter(Boolean).join('\n\n');
    }

    // Facebook personal — one short line + link
    {
      const s = pickQuotable(a, used, { maxWords: 14, notQuestion: true }) || (ex && ex.a) || a.sentences[0];
      out.fb_personal = 'New clip' + (show ? ' from ' + show : '') + ' 🎧 ' + q(s.text) + (said(s) ? ' — ' + said(s) : '') + '\n' + linkOr(a);
    }

    // publishing standard: every platform, X included, shows strong words masked (d*mn); the audio is never touched
    FIELD_IDS.forEach(k => { out[k] = Media.maskProfanity(Engine.fixBrands(out[k])); });
    return { fields: out, analysis: a, notes, checks: checkAll(out, a, notes) };
  }

  // ---------- validate ----------
  const URL_RX = /https?:\/\/\S+/i;
  function validateField(kind, text, a, extraNotes) {
    const f = FIELDS[kind];
    const t = String(text || '').trim();
    const issues = [];
    if (!t) return { ok: false, issues: (extraNotes && extraNotes.length ? extraNotes.slice() : ['Empty']) };
    const len = f.count === 'x' ? xLen(t) : t.length;
    if (f.limit && len > f.limit) issues.push('Too long (' + len + ' / ' + f.limit + ')');
    if (/\[ADD LINK\]/.test(t)) issues.push('Add your link (ORIGINAL LINK field) or delete the [ADD LINK]');
    else if (/\[(?:ADD|INSERT|YOUR|TBD|TODO|LINK|URL|NAME)[^\]]*\]/i.test(t)) issues.push('Fill in the placeholder');
    if (f.link === 'bio' && URL_RX.test(t)) issues.push('Links aren’t clickable here — say “link in bio” instead');
    if (f.link === 'bio' && !/link in (?:my |the )?bio/i.test(t)) issues.push('Say “link in bio” so people know where to go');
    if (kind === 'x_post' && URL_RX.test(t)) issues.push('Move the link to the reply (X_REPLY) — keep the post itself link-free');
    if (f.link === 'required' && !URL_RX.test(t) && !/\[ADD LINK\]/.test(t)) issues.push('Add the link — it goes in the post here');
    if (kind === 'youtube_title' && !/#Shorts\b/i.test(t)) issues.push('Add #Shorts to the title');
    if (kind === 'youtube_title' && /\n/.test(t)) issues.push('Titles are one line');
    if (Media.findProfanity(t).length) issues.push('Mask strong words with symbols before posting (' + Array.from(new Set(Media.findProfanity(t))).map(w => Media.maskProfanity(w)).join(', ') + ')');
    if (Brief && Brief.brandIssues) Brief.brandIssues(t).forEach(i => issues.push(i));
    if (kind === 'instagram' && t.split('\n')[0].length > 125) issues.push('First line is over 125 characters — it gets cut off before “more”');
    if (extraNotes && extraNotes.length) extraNotes.forEach(n => { if (!issues.includes(n)) issues.push(n); });
    return { ok: issues.length === 0, issues };
  }
  function checkAll(fields, a, notes) {
    const c = {};
    FIELD_IDS.forEach(k => { c[k] = validateField(k, fields[k], a, notes && notes[k]); });
    return c;
  }
  /** Share of distinctive words two posts have in common (0 = nothing shared). The tests use it to keep posts from collapsing into one summary. */
  function overlap(x, y) {
    const sa = new Set(words(x).map(w => w.toLowerCase()).filter(w => w.length > 3));
    const sb = new Set(words(y).map(w => w.toLowerCase()).filter(w => w.length > 3));
    if (!sa.size || !sb.size) return 0;
    let n = 0; sa.forEach(w => { if (sb.has(w)) n++; });
    return n / Math.min(sa.size, sb.size);
  }

  // ---------- AI brief (paste into Grok or ChatGPT; nothing is sent from the page) ----------
  function buildCampaignBrief(input) {
    input = input || {};
    const a = understand(input);
    const transcript = Media.transcriptText(a.cues, input.names || {});
    const prof = a.profanity.length ? 'The audio contains: ' + Array.from(new Set(a.profanity.map(p => p.word))).join(', ') + ' (at ' + a.profanity.map(p => isFinite(p.start) ? Media.clock(p.start) : '?').join(', ') + '). WRITTEN PROFANITY MUST BE MASKED WITH SYMBOLS IN EVERY POST ON EVERY PLATFORM, first letter kept (damn → d*mn, shit → sh*t, fuck → f*ck, ass → a**, bitch → b*tch, hell → h*ll). Quote the line word for word but masked; the spoken audio stays as recorded.' : 'No strong language detected.';
    const link = a.link || '(no link given — write [ADD LINK] where a link belongs)';
    const sections = FIELD_IDS.map(k => '===' + SECTION[k] + '===\n(' + FIELDS[k].label + ')\n===END===').join('\n');
    const out = [
      'You are the social copywriter for DJ ALEVY8 (iNFiN8). Write platform-native posts for ONE media clip. The clip itself is already finished — do not describe edits, visuals or music you cannot see in the transcript.',
      '',
      'RULES',
      '- Read the whole transcript and notes first. Find the moment that makes someone stop scrolling.',
      '- Every quote must be word-for-word from the transcript. Never invent facts, numbers, places, people, offers, dates or links.',
      '- Each platform gets a DIFFERENT idea and a different opening line. No two posts may start alike or be shortened copies of each other.',
      '- Brand words are case-sensitive: DJ ALEVY8, iNFiN8, Becoming iNFiN8, iNFiN8 VERSE, iNFiN8 CiRCLE, LiFT, LiFE. Spell them exactly.',
      '- No hype words, no engagement bait (“comment below”, “smash like”), no fake urgency. Calm, confident, human.',
      '- ' + prof,
      '',
      'PLATFORM RULES',
      '- X (max 280 characters): keep the ORIGINAL dialogue exactly as spoken. No link in the post.',
      '- X_REPLY: one short line with the link (it is posted as a reply to the X post).',
      '- INSTAGRAM (Reels caption): clean version. The moment / feeling. First line under 125 characters. End with “link in bio”. 3–5 hashtags. No URLs.',
      '- TIKTOK: clean version. A curiosity hook (lead with the question or tension; let the video pay it off). Short. End with “link in bio”. 3–4 hashtags. No URLs.',
      '- YOUTUBE_TITLE: clean, one line, under 100 characters, ends with #Shorts.',
      '- YOUTUBE_DESCRIPTION: clean. Two or three lines of context, the link, 3 hashtags.',
      '- LINKEDIN: clean, professional angle — what this shows about the work, creativity or human + AI collaboration, using only what the notes say. Link in the post. 3 hashtags.',
      '- FACEBOOK_PAGE (DJ ALEVY8 artist page): the story, warm and conversational. Link in the post.',
      '- FACEBOOK_PERSONAL: one or two casual lines for DJ’s personal profile, with the link.',
      '',
      'TITLE / SHOW: ' + (a.title || '(none given)'),
      'LINK: ' + link,
      'SPEAKERS: ' + (a.speakers.map(s => s.name + (s.name !== s.label ? ' (captions say “' + s.label + '”)' : '')).join(', ') || '(not labelled)'),
      'NAMES / PLACES IN THE CLIP: ' + (a.places.join(', ') || '(none detected)'),
      '',
      'NOTES FROM DJ (context — may be empty):',
      collapse(input.notes) ? String(input.notes).trim() : '(none)',
      '',
      'TRANSCRIPT:',
      transcript || '(no transcript)',
      '',
      'REPLY FORMAT — reply with exactly these sections and nothing else:',
      sections
    ];
    return out.join('\n');
  }
  const CAMPAIGN_HEADER = /={2,4}\s*(X_REPLY|INSTAGRAM|TIKTOK|YOUTUBE_TITLE|YOUTUBE_DESCRIPTION|LINKEDIN|FACEBOOK_PAGE|FACEBOOK_PERSONAL)\s*={2,4}/i;
  function looksLikeCampaignResponse(text) { return CAMPAIGN_HEADER.test(String(text || '')); }
  function parseCampaignResponse(raw) {
    const s = String(raw || '').replace(/\r\n?/g, '\n').replace(/^\x60\x60\x60[a-z]*[ \t]*$/gim, '');
    const rx = /^[ \t]*(?:#{1,3}[ \t]*)?(?:\*{1,3})?[ \t]*={2,4}[ \t]*([A-Za-z_ ]{1,30})[ \t]*={2,4}[ \t]*(?:\*{1,3})?[ \t]*$/gm;
    const marks = [];
    let m;
    while ((m = rx.exec(s))) marks.push({ name: m[1].trim().toUpperCase().replace(/\s+/g, '_'), at: m.index, after: m.index + m[0].length });
    const fields = {};
    const byName = {}; Object.keys(SECTION).forEach(k => { byName[SECTION[k]] = k; });
    Object.assign(byName, { YOUTUBE_DESC: 'youtube_desc', TWITTER: 'x_post', X_POST: 'x_post', FB_PAGE: 'fb_page', FB_PERSONAL: 'fb_personal', REELS: 'instagram' });
    marks.forEach((mk, i) => {
      const k = byName[mk.name];
      if (!k) return;
      const end = marks[i + 1] ? marks[i + 1].at : s.length;
      const body = s.slice(mk.after, end).replace(/^\s*\([^)\n]{0,80}\)\s*\n/, '').trim();
      if (body) fields[k] = body.replace(/^\*\*|\*\*$/g, '').trim();
    });
    const missing = FIELD_IDS.filter(k => !fields[k]);
    return { fields, missing };
  }
  function applyCampaignResponse(raw, input) {
    const a = understand(input || {});
    const p = parseCampaignResponse(raw);
    const fields = {};
    const notes = {};
    const unmasked = {};
    FIELD_IDS.forEach(k => { unmasked[k] = Engine.fixBrands(p.fields[k] || ''); fields[k] = Media.maskProfanity(unmasked[k]); notes[k] = p.fields[k] ? [] : ['Missing from the AI reply']; });
    // Every quoted line is checked against the transcript: a quote the clip never says is flagged, not trusted.
    const heard = keyOf(Media.maskProfanity(a.sentences.map(s => s.text).join(' ')).replace(/\*/g, ''));
    const heardRaw = keyOf(a.sentences.map(s => s.text).join(' '));
    FIELD_IDS.forEach(k => {
      (unmasked[k].match(/[“"]([^”"]{12,})[”"]/g) || []).forEach(qt => {
        const inner = keyOf(qt.replace(/^[“"]|[”"]$/g, ''));
        const innerMasked = keyOf(qt.replace(/^[“"]|[”"]$/g, '').replace(/\*/g, ''));
        if (inner && heardRaw && !heardRaw.includes(inner) && !heard.includes(innerMasked)) notes[k].push('Check this quote — it isn’t word-for-word in the transcript: ' + qt.slice(0, 60));
      });
    });
    return { fields, notes, checks: checkAll(fields, a, notes), missing: p.missing, analysis: a };
  }

  // ---------- posting plan ----------
  /** Suggested slots — sensible starting points, not measured best times. Wall-clock Central Time. */
  function suggestSchedule(startYmd) {
    const d1 = Media.addDays(startYmd, 1), d2 = Media.addDays(startYmd, 2);
    return { instagram: d1 + 'T12:00', facebook: d1 + 'T12:15', tiktok: d1 + 'T12:30', x: d1 + 'T19:00', linkedin: d2 + 'T08:30', youtube: d2 + 'T12:00' };
  }

  return { PLATFORMS, FIELDS, FIELD_IDS, SECTION, understand, generateCampaign, validateField, checkAll, overlap, buildCampaignBrief,
    looksLikeCampaignResponse, parseCampaignResponse, applyCampaignResponse, suggestSchedule, hashtagsFor, tagify, splitSentences };
});
