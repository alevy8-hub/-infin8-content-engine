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
  // ---------- line scoring (v0.8): which lines are worth quoting ----------
  // Why hand-picked lines beat the v0.7 picks (all of this is now scored, not hand-edited):
  //  1. punchline, not setup — "All right, that was not what I was expecting." and "Stop blaming yourself, number one." are reactions / setup beats;
  //     the payoff is the escalating list that follows. Filler openers, "number one/two" enumerations, "tell me / remind me" directives lose points.
  //  2. specific, concrete, absurd details — a media company, a coconut, a live broadcast. Uncommon concrete words and lists of three or more score; flat words don't.
  //  3. escalation — "and then…", "even…", "somehow…", "at this point…" mark the turn from setup to payoff.
  //  4. direct address and personality — an AI speaking to its human ("you went…", "your side quests", "I'm an air traffic controller for…"): second person, accusations, role jokes.
  //  5. quotable length — 6–18 words read as one breath; a list may run to ~34 words because its length IS the joke; fragments (<4 words) and monologues don't.
  //  6. curiosity — a concrete detail the line does not explain makes people want the clip.
  //  7. the creator's own hook, prompt or title words — lines that echo them are tied to the story the creator is telling.
  //  8. never a flagged or uncertain line — "[launderer?]" style flags are excluded from every post until a human clears them.
  const COMMON = new Set(('about above after again against all also always another any anything around away back because been before being between both came come could does doing done down each else even ever every everything feel find first from gave gets getting give going gone good great have having here here\'s into just keep know last left like little long look made make many maybe more most much must need never next nothing now once only other over really right said same should since some something still such take tell than that their them then there these they thing think this those through time today together under until upon very want wanted wants well went were what when where which while will with without would your you\'re you\'ve expecting blaming yourself remind supposed minutes number straight lock onto won\'t aren\'t didn\'t doesn\'t isn\'t wasn\'t hold position switching pulling frame imagine space coming asking stop captain true real fine nice okay yeah sure sorry please thanks thank hello').split(' '));
  const FILLER_OPEN = /^(?:(?:all right|alright|okay|ok|right|well|so|now|hey|yeah|yes|no|sure|um|uh|hmm)\b[,.!…]|got it\b|and so\b|let's\b|let me\b|now (?:tell|let|remind|show))/i;
  const ESCALATE = /^(?:and then|and now|even|somehow|apparently|at this point|meanwhile|by now)\b|\bsomehow\b|\bat this point\b/i;
  const ACCUSE = /\byou(?:'ve| have)?\s+(?:went|did|made|tried|decided|started|launched|founded|declared|attempted|forgot|ran)\b|\byour\s+(?:\w+\s+){0,2}(?:quests|ambitions|plans|ideas|schemes|habits|excuses|problems)\b/i;
  const DIRECTIVE = /\b(?:tell me|remind me|let me know|show me|give me|go ahead|request to)\b|^permission to\b/i;
  const FLAGGED = /\[[^\]]*\?\s*\]|\[[^\]]*(?:unclear|inaudible|\?\?)[^\]]*\]|\?\]|\[[^\]]*$|^[^\[]*\]/i;
  const stemOf = w => w.toLowerCase().replace(/[^a-z]/g, '').slice(0, 5);
  function uncommonWords(text) {
    return words(text).map(w => w.toLowerCase().replace(/[’']s$/, '')).filter(w => w.length >= 4 && /^[a-z]+$/.test(w) && !COMMON.has(w));
  }
  function listItems(text) {
    // "A, B, C and D" — three or more comma / "and" separated items, each with at least two words
    const parts = String(text).split(/,\s*(?:and\s+)?|\s+and\s+(?=\w)/).map(x => x.trim()).filter(x => words(x).length >= 2);
    return /,/.test(text) && parts.length >= 3 ? parts.length : 0;
  }
  function isFlagged(text) { return FLAGGED.test(String(text || '')); }
  /** Score one sentence. ctx: { pos (0..1 through the clip), hookStems:Set, peers:[names of the other speakers] } → { score, why[] } */
  function lineScore(s, ctx) {
    ctx = ctx || {};
    const text = s.text;
    const w = words(text).length;
    const why = [];
    let score = 0;
    const add = (n, label) => { score += n; why.push((n > 0 ? '+' : '') + n + ' ' + label); };
    if (isFlagged(text)) return { score: -99, why: ['flagged / uncertain — never quoted'], flagged: true };
    const items = listItems(text);
    // length
    if (w < 4) add(-3, 'fragment');
    else if (w >= 6 && w <= 18) add(2.5, 'quotable length');
    else if (w <= 5) add(0.5, 'short');
    else if (items >= 3 && w <= 34) add(2, 'a list: its length is the joke');
    else if (w <= 24) add(0.5, 'a little long');
    else add(-3, 'too long to quote');
    if (FILLER_OPEN.test(text)) add(-3, 'filler opener (setup)');
    if (/\bnumber (?:one|two|three|four)\b/i.test(text)) add(-2, 'enumeration, not a joke');
    if (DIRECTIVE.test(text)) add(-3, 'directive / request (setup)');
    if (/\?$/.test(text) && w < 5) add(-2, 'bare question');
    const u = uncommonWords(text).length;
    if (u) add(Math.min(u, 5) * 0.6, 'specific / concrete words (' + Math.min(u, 5) + ')');
    if (items >= 3) add(items >= 4 ? 4.5 : 3.5, 'list of ' + items + ' (escalation)');
    if (ESCALATE.test(text)) add(1.5, 'escalation marker');
    if (/\byou(?:r|'re|rself)?\b/i.test(text)) add(1.5, 'direct address');
    if (ACCUSE.test(text)) add(2, 'accusation / roast form');
    if (/\b(?:I'm|I am)\s+(?:an?|the|not)\b[^.]{3,40}\b(?:for|of|than)\b|\bnot your\b/i.test(text)) add(2, 'personality: role joke');
    if (ctx.peers && ctx.peers.some(n => n && new RegExp('\\b' + n.replace(/[^A-Za-z]/g, '') + '\\b', 'i').test(text))) add(1, 'addresses someone by name');
    if (/\b(zero|no|never|every|only|hands down|locked in|first|best|simple|stunning)\b/i.test(text)) add(1.5, 'absolute / emphatic word');
    if (/!$/.test(text)) add(0.5, 'exclamation');
    if (ctx.hookStems && ctx.hookStems.size) {
      const hit = uncommonWords(text).map(stemOf).filter(x => ctx.hookStems.has(x));
      if (hit.length) add(Math.min(hit.length, 2) * 1.5, 'echoes the creator’s hook / title');
    }
    if (typeof ctx.pos === 'number' && ctx.pos > 0.2 && ctx.pos < 0.92) add(+(1.5 * Math.sin(Math.PI * ctx.pos)).toFixed(1), 'payoff position');
    if (Media.findProfanity(text).length) add(-0.5, 'strong language');
    return { score: +score.toFixed(2), why };
  }
  function stopStems(text) { return new Set(uncommonWords(text).map(stemOf)); }
  /** Back-compat: score alone. */
  function quotability(s) { return lineScore(s, {}).score; }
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
    const speakerList = Media.speakersOf(cues).map(l => ({ label: l, name: names[l] || Media.displayName(l) }));
    const hook = collapse(input.hook).replace(/^["“”']+|["“”']+$/g, '').replace(/[.!\s]+$/, '');
    const hookKey = keyOf(hook);
    const hookStems = stopStems(hook + ' ' + collapse(input.title));
    const peerNames = speakerList.map(x => x.name);
    // a line that IS the creator's prompt is the hook, not a quote; flagged lines are held back (pendingLines) and never quoted
    const isHookLine = s => !!hookKey && keyOf(s.text).includes(hookKey);
    const pendingLines = sentences.filter(s => isFlagged(s.text));
    const scored = sentences.filter(s => (!exchange || (s !== exchange.q && s !== exchange.a)) && !isFlagged(s.text) && !isHookLine(s)).map(s => {
      const idx = sentences.indexOf(s);
      const r = lineScore(s, { pos: sentences.length > 1 ? idx / (sentences.length - 1) : 0.5, hookStems, peers: peerNames.filter(n => n !== s.name) });
      return { s, score: r.score, why: r.why };
    });
    scored.sort((x, y) => y.score - x.score);
    const quotables = scored.map(x => x.s);
    const aiRx = /chappy|grok|chatgpt|claude|gemini|alexa|siri|copilot|\bai\b|assistant|robot|bot\b/i;
    const ai = speakerList.find(x => aiRx.test(x.label) || aiRx.test(x.name));
    const aiContext = /\bAI\b|artificial|chatbot|assistant|human\s*\+\s*AI/i.test(collapse(input.notes) + ' ' + collapse(input.title) + ' ' + hook);
    const unscripted = /unscripted|nobody wrote|improvis|no script|spontaneous/i.test(collapse(input.notes) + ' ' + collapse(input.title));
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
    const scoreByKey = {}; scored.forEach(x => { scoreByKey[keyOf(x.s.text)] = x.score; });
    return { cues, turns, sentences, speakers, exchange, coldOpen, payoff, quotables, scored, scoreByKey, pendingLines, hook, aiName: ai ? ai.name : '', aiContext, unscripted, places, context, profanity, title: collapse(input.title), link: Engine.cleanLink(input.link || '') };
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
      const showName = (a.title.split(/[·|:–—]/)[1] || '').replace(/\bep\.?\s*\d+\b/i, '').trim();   // "Captain the Launderer — Cappy & Chappy EP001" → #CappyAndChappy too
      if (showName && /[A-Za-z]{3}/.test(showName)) auto.push(tagify(showName));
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
  const MIN_QUOTE_SCORE = 5;
  /** Best line for a slot. Pass 1: unused and strong; pass 2: a strong line another platform already used (a good line twice beats a weak line once); pass 3: the best unused line. */
  function pickQuotable(a, used, o) {
    o = o || {};
    const min = o.minScore == null ? MIN_QUOTE_SCORE : o.minScore;
    const allowed = s => !(o.clean && Media.findProfanity(s.text).length) && !(o.maxWords && words(s.text).length > o.maxWords) && !(o.notQuestion && /\?$/.test(s.text)) && !isFlagged(s.text);
    const strong = s => (a.scoreByKey[keyOf(s.text)] || 0) >= min;
    let pick = a.quotables.find(s => allowed(s) && strong(s) && !used.has(keyOf(s.text)))
      || (o.reuse !== false && a.quotables.find(s => allowed(s) && strong(s)))
      || a.quotables.find(s => allowed(s) && !used.has(keyOf(s.text)));
    if (pick) used.add(keyOf(pick.text));
    return pick || null;
  }
  function fitX(parts, limit) {
    const p = parts.filter(Boolean).map(x => typeof x === 'string' ? { text: x } : Object.assign({}, x));
    const join = arr => arr.map(x => x.text).join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
    let out = join(p);
    // 1) shorten parts that have a shorter wording, last first; 2) drop optional parts, last first
    for (let i = p.length - 1; i >= 0 && xLen(out) > limit; i--) if (p[i].alt) { p[i].text = p[i].alt; p[i].alt = null; out = join(p); }
    while (xLen(out) > limit) {
      const i = p.map(x => x.optional).lastIndexOf(true);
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
      const lead = ex ? ex.a : (pickQuotable(a, used, { clean: true, notQuestion: true, maxWords: 14 }) || a.sentences[0]);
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

    // Creator hook / prompt (optional): the posts are built around what the creator actually said to start the clip.
    // One prompt, then the funniest line. Nothing is invented: the hook is the creator's own words; the quote is a scored line from the transcript.
    if (a.hook) {
      const hk = a.hook.replace(/[.!\s]+$/, '');
      const hookQ = '“' + hk + (/\?$/.test(hk) ? '' : '.') + '”';
      const ai = a.aiName;
      const intro = (a.aiContext || ai) ? 'I gave my AI one instruction: ' : 'One prompt: ';
      const open = intro + hookQ;
      const reaction = ai ? 'Apparently, ' + ai + ' took that personally. 😂' : '';
      const tail = a.unscripted ? 'One prompt. Zero scripts.' : '';
      const u2 = new Set();
      const line = s => (said(s) ? said(s) + ': ' : '') + q(s.text);
      const best = pickQuotable(a, u2, { notQuestion: true });
      const second = pickQuotable(a, u2, { notQuestion: true, clean: true, maxWords: 18 }) || best;
      const third = pickQuotable(a, u2, { notQuestion: true, clean: true, maxWords: 18 }) || second;
      out.x_post = fitX([open, best ? line(best) : '', { text: reaction, optional: true }, { text: tail, optional: true },
        { text: ((show ? show + ' ' : '') + '🎧 Full episode in the reply 👇').trim(), alt: 'Full episode in the reply 👇' }], 280);
      const tags = n => hashtagsFor(a, input, n, ['#HumanAI']);
      out.instagram = [[open, reaction].filter(Boolean).join('\n'), second ? line(second) : '', [tail, show].filter(Boolean).join('\n'), 'Full episode · link in bio ♾️✨', hashtagsFor(a, input, 5, ['#HumanAI'])].filter(Boolean).join('\n\n');
      out.tiktok = [open + ' 🎧', ai ? 'Watch what ' + ai + ' does with it.' : 'Watch what happens next.', [tail, (show ? show + ' · ' : '') + 'full episode · link in bio'].filter(Boolean).join('\n'), hashtagsFor(a, input, 4, ['#HumanAI'])].filter(Boolean).join('\n\n');
      const ytBase = intro + '“' + hk + '”';
      out.youtube_title = ((ytBase + ' #Shorts').length <= 100 ? ytBase : Engine.shorten(ytBase, 100 - 8)) + ' #Shorts';
      out.youtube_desc = [[open, reaction].filter(Boolean).join('\n'), second ? line(second) : '', tail, show, 'Full episode: ' + linkOr(a), hashtagsFor(a, input, 3, ['#HumanAI'])].filter(Boolean).join('\n');
      const lesson = a.context.find(c => /humaniz/i.test(c)) || a.context.find(c => /laughter|humor|entertain/i.test(c)) || a.context[0];
      out.linkedin = [open, best ? line(best) : '', tail, lesson ? lesson : '', 'Full episode: ' + linkOr(a), hashtagsFor(a, input, 3, ['#HumanAI'])].filter(Boolean).join('\n\n');
      out.fb_page = [[open, reaction].filter(Boolean).join('\n'), third ? line(third) : '', tail, (show ? show + ' · ' : '') + 'Full episode: ' + linkOr(a), hashtagsFor(a, input, 2, [])].filter(Boolean).join('\n\n');
      out.fb_personal = ((a.aiContext || ai) ? 'Gave my AI one instruction: ' : 'One prompt: ') + hookQ + (ai ? ' ' + ai + ' took it personally.' : '') + ' 😂🎧\n' + linkOr(a);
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
      '- When you use spoken lines, keep them in order; mark any skipped words with …',
      '- Each platform gets a DIFFERENT idea drawn from the transcript, fitted to that platform’s audience, and a different opening line. No two posts may start alike or be shortened copies of each other.',
      '- Brand words are case-sensitive: DJ ALEVY8, iNFiN8, Becoming iNFiN8, iNFiN8 VERSE, iNFiN8 CiRCLE, LiFT, LiFE. Spell them exactly.',
      '- Pick the funniest PUNCHLINE, not the setup: the most specific, escalating, personality-driven line (lists of three, absurd concrete details, an AI talking straight to its human). Never quote a flagged or uncertain line (anything in [brackets] or marked with ?).',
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
      'CREATOR HOOK / PROMPT (the exact words the creator started the clip with — quote it masked, word for word, in at most 2–3 posts, best on X and one other; every other post opens with its own idea drawn from the transcript, fitted to that platform’s audience; no two posts start alike): ' + (a.hook || '(none given)'),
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
  // zero-width and invisible characters (U+200B–U+200D, U+2060, U+FEFF) never reach a post
  const INVISIBLE = /[\u200B-\u200D\u2060\uFEFF]/g;
  const SECTION_ALIASES = { YOUTUBE_DESC: 'youtube_desc', TWITTER: 'x_post', X_POST: 'x_post', FB_PAGE: 'fb_page', FB_PERSONAL: 'fb_personal', REELS: 'instagram' };
  const markerName = n => n.trim().toUpperCase().replace(/\s+/g, '_');
  function parseCampaignResponse(raw) {
    const byName = {}; Object.keys(SECTION).forEach(k => { byName[SECTION[k]] = k; });
    Object.assign(byName, SECTION_ALIASES);
    // newline-tolerant: a ===MARKER=== (aliases and ===END=== included) that runs inline with text is put on its own line first
    const s = String(raw || '').replace(INVISIBLE, '').replace(/\r\n?/g, '\n').replace(/^\x60\x60\x60[a-z]*[ \t]*$/gim, '')
      .replace(/[ \t]*(?:#{1,3}[ \t]*)?(?:\*{1,3})?[ \t]*={2,4}[ \t]*([A-Za-z][A-Za-z_ ]{0,29}?)[ \t]*={2,4}[ \t]*(?:\*{1,3})?[ \t]*/g,
        (m, name) => (byName[markerName(name)] || markerName(name) === 'END') ? '\n' + m.trim() + '\n' : m);
    const rx = /^[ \t]*(?:#{1,3}[ \t]*)?(?:\*{1,3})?[ \t]*={2,4}[ \t]*([A-Za-z_ ]{1,30})[ \t]*={2,4}[ \t]*(?:\*{1,3})?[ \t]*$/gm;
    const marks = [];
    let m;
    while ((m = rx.exec(s))) marks.push({ name: markerName(m[1]), at: m.index, after: m.index + m[0].length });
    const fields = {};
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
  /** Sentences in a post that copy transcript sentences: flags a joined run that skips spoken lines without … or puts them out of order. Never blocks — it only adds a review note. */
  function spokenRunNotes(text, a) {
    const out = [];
    const strip = t => keyOf(Media.maskProfanity(t).replace(/\*/g, ''));
    const tk = (a.sentences || []).map(x => strip(x.text));
    const find = key => {
      // a whole spoken sentence (4+ words), or 8+ words lifted from inside one; short phrases are the writer's own
      const n = words(key).length;
      if (n < 4) return -1;
      const i = tk.indexOf(key);
      return i >= 0 || n < 8 ? i : tk.findIndex(t => (' ' + t + ' ').includes(' ' + key + ' '));
    };
    String(text || '').split('\n').forEach(line => {
      const flat = collapse(line);
      let prev = null, pos = 0;
      splitSentences(flat).forEach(p => {
        const at = Math.max(flat.indexOf(p, pos), pos);
        const idx = find(strip(p));
        if (idx >= 0 && prev && prev.idx >= 0) {
          const marked = /…|\.\.\./.test(flat.slice(prev.end, at)) || /(?:…|\.\.\.)["”’)]*$/.test(prev.text) || /^["“]?\s*(?:…|\.\.\.)/.test(p);
          if (!marked && idx > prev.idx + 1) out.push('Check the spoken lines — they skip “' + collapse(a.sentences.slice(prev.idx + 1, idx).map(x => x.text).join(' ')).slice(0, 80) + '” without … (keep spoken lines in order; mark skipped words with …)');
          else if (idx < prev.idx) out.push('Check the spoken lines — they are out of order: “' + p.slice(0, 60) + '”');
        }
        prev = { idx, end: at + p.length, text: p }; pos = at + p.length;
      });
    });
    return out;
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
      // spoken lines copied without quotation marks are checked too: kept in order, skipped words marked with …
      spokenRunNotes(unmasked[k], a).forEach(n => { if (!notes[k].includes(n)) notes[k].push(n); });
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
    looksLikeCampaignResponse, parseCampaignResponse, applyCampaignResponse, spokenRunNotes, suggestSchedule, hashtagsFor, tagify, splitSentences, lineScore, isFlagged };
});
