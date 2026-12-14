/*
 * iNFiN8 Content Engine — multimedia studio: UPLOAD → REVIEW → DISTRIBUTE.
 *
 * Runs in the browser only. Free, no accounts, no API keys, and nothing is posted for you.
 *  - UPLOAD: drag-and-drop or pick any mix of video, audio, images, .srt/.vtt captions and text. Originals are kept
 *    byte-for-byte and can be downloaded as-is.
 *  - REVIEW: platform-specific copy (campaign.js), mock previews, and platform media made in the browser:
 *    9:16 / 4:5 / 1:1, art letterboxed on matte black (never cropped), original audio, optional burned-in captions,
 *    .srt/.vtt and cover frames. Converter: ffmpeg.wasm from a free CDN (loaded only when you tap PREPARE MEDIA or
 *    TRANSCRIBE), or the browser's own recorder (canvas + MediaRecorder) as a fallback.
 *  - DISTRIBUTE: per-platform checklist with files, copy buttons, the existing share sheet (share.js), a Central Time
 *    schedule and an .ics export.
 */
(function () {
  'use strict';
  const M = window.Infin8Media;
  const C = window.Infin8Campaign;
  const App = window.Infin8App || {};
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const MEDIA_KEY = 'infin8-content-engine-media';
  const CDN = {
    ffmpeg: ['https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/umd/', 'https://unpkg.com/@ffmpeg/ffmpeg@0.12.10/dist/umd/'],
    core: ['https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm/', 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm/'],
    // v4: word timestamps work across 30 s chunks (3.x returned only the last chunk's words)
    transformers: 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2',
    asrModel: 'Xenova/whisper-tiny.en',
    // full-precision weights (~146 MB, cached after the first run): the 8-bit default loops ("I'm locked. I'm locked…") on music beds
    asrDtype: 'fp32'
  };

  const state = {
    assets: [],          // { id, file, kind, url, name, size, width, height, duration, decodable, note }
    cues: [],
    names: {},
    campaign: null,      // { fields, checks, notes, origin }
    analysis: null,
    exports: {},         // key → { key, blob, url, name, w, h, duration, type, label }
    schedule: {},
    done: {},
    xPostLink: '',
    busy: false
  };
  window.Infin8StudioState = state; // for the acceptance test harness

  // ---------- persistence (text only — media files can't be stored in localStorage) ----------
  function save() {
    const fields = state.campaign ? state.campaign.fields : null;
    const edited = state.campaign ? state.campaign.edited || {} : {};
    try {
      localStorage.setItem(MEDIA_KEY, JSON.stringify({ title: $('mmTitle').value, tags: $('mmTags').value, hook: $('mmHook').value, captions: $('mmCaptions').value, names: state.names,
        fields, edited, origin: state.campaign && state.campaign.origin, schedule: state.schedule, done: state.done, xPostLink: state.xPostLink }));
    } catch (e) { /* storage full or blocked */ }
  }
  function loadSaved() { try { return JSON.parse(localStorage.getItem(MEDIA_KEY) || '{}'); } catch (e) { return {}; } }

  // ---------- steps ----------
  const STEPS = ['upload', 'review', 'distribute'];
  function showStep(step) {
    if (!STEPS.includes(step)) step = 'upload';
    document.querySelectorAll('.step-panel').forEach(p => p.classList.toggle('hidden', p.dataset.panel !== step));
    document.querySelectorAll('.step-tab').forEach(b => {
      const on = b.dataset.step === step;
      b.classList.toggle('is-active', on);
      if (on) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
    });
    if (step === 'review') refreshReviewEmpty();
    if (step === 'distribute') renderDistribute();
    // full URL, not '#step': htmlpreview sets <base> to raw.githubusercontent.com, and a bare hash would resolve cross-origin and throw
    try { if (history.replaceState) history.replaceState(null, '', location.href.split('#')[0] + '#' + step); } catch (e) { /* the step still shows */ }
    const nav = $('steps');
    if (nav && nav.getBoundingClientRect().top < 0) nav.scrollIntoView({ block: 'start' });
  }
  document.querySelectorAll('.step-tab').forEach(b => b.addEventListener('click', () => showStep(b.dataset.step)));
  document.addEventListener('click', e => { const g = e.target.closest && e.target.closest('[data-goto]'); if (g) showStep(g.dataset.goto); });
  function refreshReviewEmpty() {
    const hasText = !$('results').classList.contains('hidden');
    $('reviewEmpty').classList.toggle('hidden', hasText || !!state.campaign);
  }

  // ---------- UPLOAD ----------
  const dropzone = $('dropzone');
  const fileInput = $('fileInput');
  $('pickBtn').addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target === dropzone) { e.preventDefault(); fileInput.click(); } });
  fileInput.addEventListener('change', () => { addFiles(Array.from(fileInput.files || [])); fileInput.value = ''; });
  ['dragenter', 'dragover'].forEach(t => dropzone.addEventListener(t, e => { e.preventDefault(); dropzone.classList.add('is-over'); }));
  ['dragleave', 'dragend'].forEach(t => dropzone.addEventListener(t, e => { if (e.target === dropzone) dropzone.classList.remove('is-over'); }));
  dropzone.addEventListener('drop', e => {
    e.preventDefault();
    dropzone.classList.remove('is-over');
    addFiles(Array.from((e.dataTransfer && e.dataTransfer.files) || []));
  });
  // dropping a file anywhere on the upload step works too
  document.addEventListener('dragover', e => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files')) e.preventDefault(); });
  document.addEventListener('drop', e => {
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length || dropzone.contains(e.target)) return;
    e.preventDefault();
    addFiles(Array.from(e.dataTransfer.files));
  });

  function dropSay(msg, warn) {
    const n = $('dropNotice');
    n.textContent = msg || '';
    n.classList.toggle('hidden', !msg);
    n.classList.toggle('warn', !!warn);
  }

  let nextId = 1;
  async function addFiles(files) {
    if (!files.length) return;
    const msgs = [];
    for (const file of files) {
      let kind = M.classify(file);
      if (file.size > M.LIMITS.maxBytes && (kind === 'video' || kind === 'audio')) msgs.push(file.name + ' is ' + M.humanSize(file.size) + ' — too big to convert in a browser tab. Keep it for download, and use tools/make_exports.sh on a computer for the platform files.');
      else if (file.size > M.LIMITS.warnBytes) msgs.push(file.name + ' is ' + M.humanSize(file.size) + ' — converting it in the browser may be slow or run out of memory.');
      // iOS gives .srt/.vtt no file type (empty or application/octet-stream), so the picker accepts any file and the content is checked here
      let capText = '';
      if ((kind === 'subtitle' || kind === 'unknown') && file.size <= 5 * 1024 * 1024) { try { capText = await file.text(); } catch (e) { capText = ''; } }
      kind = M.resolveKind(file, capText);
      if (kind === 'bad-captions' || kind === 'unsupported') {
        msgs.push(kind === 'bad-captions'
          ? file.name + ' doesn’t look like captions (no timestamp lines like 00:00:01,000 --> 00:00:03,000, and it doesn’t start with WEBVTT), so it was skipped.'
          : file.name + ' isn’t a file this app can use, so it was skipped. Add a video, audio, image, text, or .srt/.vtt captions.');
        continue;
      }
      if (kind === 'subtitle') {
        const text = capText;
        $('mmCaptions').value = text;
        onCaptionsChanged();
        msgs.push('Captions loaded from ' + file.name + '.');
      } else if (kind === 'text') {
        const text = await file.text();
        const src = $('source');
        src.value = src.value.trim() ? src.value.replace(/\s+$/, '') + '\n\n' + text : text;
        src.dispatchEvent(new Event('input', { bubbles: true }));
        msgs.push('Text from ' + file.name + ' added to the content box.');
      }
      const a = { id: 'a' + (nextId++), file, kind, name: file.name, size: file.size, url: URL.createObjectURL(file), note: '' };
      state.assets.push(a);
      if (kind === 'video' || kind === 'audio' || kind === 'image') await probeAsset(a);
      if (kind === 'video' && M.hasOwnCaptionsHint(file.name)) setHasOwnCaptions(true);
      if (kind === 'unknown') a.note = 'Not a media type this app reads — kept for download only.';
    }
    dropSay(msgs.join(' '), msgs.some(m => /too big|slow|skipped/.test(m)));
    renderAssets();
    updateMediaPanel();
  }

  function probeAsset(a) {
    return new Promise(resolve => {
      const done = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => { a.note = a.note || 'The browser couldn’t read this file’s details. The converter will try.'; done(); }, 10000);
      if (a.kind === 'image') {
        const img = new Image();
        img.onload = () => { a.width = img.naturalWidth; a.height = img.naturalHeight; a.decodable = true; done(); };
        img.onerror = () => { a.decodable = false; a.note = 'This browser can’t display this image format (e.g. HEIC). Export a JPG or PNG to use it as artwork.'; done(); };
        img.src = a.url;
        return;
      }
      const m = document.createElement(a.kind === 'video' ? 'video' : 'audio');
      m.preload = 'metadata';
      m.muted = true;
      m.onloadedmetadata = () => {
        a.duration = isFinite(m.duration) ? m.duration : 0;
        if (a.kind === 'video') {
          a.width = m.videoWidth; a.height = m.videoHeight;
          a.decodable = m.videoWidth > 0;
          if (!a.decodable) a.note = 'This browser can’t decode this video codec (often HEVC/H.265 from iPhone or CapCut). Previews and conversion use ffmpeg.wasm instead — nothing to do.';
        } else a.decodable = true;
        done();
      };
      m.onerror = () => {
        a.decodable = false;
        a.note = a.kind === 'video' ? 'This browser can’t open this video (often HEVC/H.265 .mov). PREPARE MEDIA converts it with ffmpeg.wasm.' : 'This browser can’t play this audio format. The converter will try.';
        done();
      };
      m.src = a.url;
    });
  }

  function assetMeta(a) {
    const bits = [a.kind.toUpperCase(), M.humanSize(a.size)];
    if (a.width) bits.push(a.width + '×' + a.height);
    if (a.duration) bits.push(a.duration.toFixed(1) + ' s');
    return bits.join(' · ');
  }
  function renderAssets() {
    const list = $('assetList');
    list.innerHTML = '';
    state.assets.forEach(a => {
      const li = el('li', 'asset-item');
      li.dataset.kind = a.kind;
      const thumb = el('div', 'asset-thumb');
      if (a.kind === 'image' && a.decodable) { const i = el('img'); i.src = a.url; i.alt = ''; thumb.appendChild(i); }
      else if (a.kind === 'video' && a.decodable) { const v = el('video'); v.src = a.url + '#t=0.5'; v.muted = true; v.preload = 'metadata'; v.playsInline = true; thumb.appendChild(v); }
      else thumb.textContent = ({ video: '▶', audio: '♪', image: '▣', subtitle: 'CC', text: 'T' })[a.kind] || '·';
      li.appendChild(thumb);
      const body = el('div', 'asset-body');
      body.appendChild(el('strong', 'asset-name', a.name));
      body.appendChild(el('span', 'muted', assetMeta(a)));
      if (a.note) body.appendChild(el('span', 'asset-note', a.note));
      li.appendChild(body);
      const acts = el('div', 'asset-acts');
      const dl = el('a', 'secondary tool-btn', 'ORIGINAL');
      dl.href = a.url; dl.download = a.name; dl.title = 'Download the original, unchanged'; dl.setAttribute('data-original', a.id);
      const rm = el('button', 'secondary tool-btn', 'REMOVE'); rm.type = 'button';
      rm.addEventListener('click', () => { state.assets = state.assets.filter(x => x !== a); URL.revokeObjectURL(a.url); renderAssets(); updateMediaPanel(); });
      acts.appendChild(dl); acts.appendChild(rm);
      li.appendChild(acts);
      list.appendChild(li);
    });
  }
  // An edit with captions / word highlighting already on screen (CapCut etc.) keeps them: burn-in goes OFF, the clean letterboxed
  // file is the original edit unchanged apart from the matte black bars, and .srt/.vtt are still exported for the platforms.
  function setHasOwnCaptions(on) {
    const has = $('optHasCaps'), burn = $('optBurn'), all = $('optBurnAll');
    if (!has) return;
    has.checked = !!on;
    if (on) { burn.checked = false; all.checked = false; }
    burn.disabled = !!on; all.disabled = !!on;
  }
  if ($('optHasCaps')) $('optHasCaps').addEventListener('change', e => setHasOwnCaptions(e.target.checked));
  const mainVideo = () => state.assets.find(a => a.kind === 'video');
  const mainAudio = () => state.assets.find(a => a.kind === 'audio');
  const mainImage = () => state.assets.find(a => a.kind === 'image');
  const hasMedia = () => !!(mainVideo() || mainAudio() || mainImage());

  function updateMediaPanel() {
    const show = hasMedia() || state.cues.length > 0 || !!$('mmCaptions').value.trim();
    $('mediaPanel').classList.toggle('hidden', !show);
  }

  // captions / transcript
  function onCaptionsChanged() {
    const raw = $('mmCaptions').value;
    state.cues = M.looksLikeCaptions(raw) ? M.parseCaptions(raw) : M.cuesFromPlain(raw);
    const timed = state.cues.filter(c => isFinite(c.start));
    const info = [];
    if (state.cues.length) {
      info.push(state.cues.length + (timed.length ? ' timed captions' : ' transcript lines'));
      const sp = M.speakersOf(state.cues);
      if (sp.length) info.push(sp.length + ' speaker' + (sp.length > 1 ? 's' : ''));
      if (timed.length) info.push('ends at ' + M.clock(timed[timed.length - 1].end));
      const prof = M.profanityInCues(state.cues);
      if (prof.length) info.push('strong language: ' + prof.map(p => p.word + (isFinite(p.start) ? ' at ' + M.clock(p.start) : '')).join(', ') + ' (masked in every post, caption and exported .srt/.vtt, e.g. ' + M.maskProfanity(prof[0].word) + '; the audio is never changed)');
    }
    $('mmCapInfo').textContent = info.join(' · ');
    renderSpeakers();
    updateMediaPanel();
    save();
  }
  $('mmCaptions').addEventListener('input', onCaptionsChanged);
  ['mmTitle', 'mmTags', 'mmHook'].forEach(id => $(id).addEventListener('input', save));

  function renderSpeakers() {
    const box = $('mmSpeakers');
    const sp = M.speakersOf(state.cues);
    box.innerHTML = '';
    box.classList.toggle('hidden', !sp.length);
    if (!sp.length) return;
    box.appendChild(el('label', '', 'NAMES IN THE COPY'));
    sp.forEach(s => {
      const row = el('div', 'speaker-row');
      row.appendChild(el('span', 'muted', 'Captions say “' + s + '” →'));
      const inp = el('input', 'mm-input');
      inp.value = state.names[s] || M.displayName(s);
      inp.setAttribute('aria-label', 'Name to use for ' + s);
      inp.addEventListener('input', () => { state.names[s] = inp.value.trim() || M.displayName(s); save(); });
      row.appendChild(inp);
      box.appendChild(row);
    });
  }

  function campaignInput() {
    return { cues: state.cues, names: state.names, title: $('mmTitle').value, hashtags: $('mmTags').value, hook: $('mmHook').value, notes: $('source').value, link: App.currentLink ? App.currentLink() : '' };
  }

  $('mmCreate').addEventListener('click', () => {
    if (!state.cues.length && !$('source').value.trim()) {
      $('mmCapInfo').textContent = 'Add captions or a transcript (drop an .srt/.vtt, paste lines, or TRANSCRIBE IN BROWSER), or write notes in the box below.';
      $('mmCaptions').focus();
      return;
    }
    if (state.campaign && state.campaign.edited && Object.keys(state.campaign.edited).length && !confirm('You edited some campaign posts. CREATE CAMPAIGN will replace them. Continue?')) return;
    const input = campaignInput();
    if (!state.cues.length) input.cues = M.cuesFromPlain($('source').value);
    const r = C.generateCampaign(input);
    state.campaign = { fields: r.fields, checks: r.checks, notes: r.notes, origin: 'offline', edited: {} };
    state.analysis = r.analysis;
    save();
    renderCampaign();
    showStep('review');
  });

  $('mmBrief').addEventListener('click', async () => {
    const input = campaignInput();
    if (!state.cues.length) input.cues = M.cuesFromPlain($('source').value);
    const brief = C.buildCampaignBrief(input);
    const ok = window.Infin8Share ? await Infin8Share.copyText(brief) : false;
    const ai = $('aiResponse');
    if (!ok) { ai.value = brief; ai.focus(); ai.select(); }
    $('mmCapInfo').textContent = ok ? 'Clip brief copied. Paste it into Grok or ChatGPT, then paste the whole reply into PASTE AI RESPONSE below — the campaign fills itself.' : 'Couldn’t copy automatically — the brief is selected in the PASTE AI RESPONSE box. Copy it, then replace it with the AI’s reply.';
  });

  function fillCampaign(reply) {
    const input = campaignInput();
    if (!state.cues.length) input.cues = M.cuesFromPlain($('source').value);
    const r = C.applyCampaignResponse(reply, input);
    // recognised as a clip reply but nothing parsed: keep what is on the page and say so (app.js shows the message)
    if (r.missing.length === C.FIELD_IDS.length) return false;
    state.campaign = { fields: r.fields, checks: r.checks, notes: r.notes, origin: 'ai', edited: {} };
    state.analysis = r.analysis;
    save();
    renderCampaign();
    showStep('review');
    return true;
  }

  $('mmReset').addEventListener('click', () => {
    if (!confirm('Start over? This clears the uploaded files, captions, campaign posts, media and checklist (your text drafts stay).')) return;
    state.assets.forEach(a => URL.revokeObjectURL(a.url));
    Object.values(state.exports).forEach(x => x.url && URL.revokeObjectURL(x.url));
    Object.assign(state, { assets: [], cues: [], names: {}, campaign: null, analysis: null, exports: {}, schedule: {}, done: {}, xPostLink: '' });
    $('mmTitle').value = ''; $('mmTags').value = ''; $('mmHook').value = ''; $('mmCaptions').value = '';
    localStorage.removeItem(MEDIA_KEY);
    renderAssets(); onCaptionsChanged(); renderCampaign(); renderOutputs(); dropSay('');
  });

  // ---------- REVIEW: campaign cards with mock previews ----------
  function fieldStatus(kind) {
    const f = state.campaign.fields[kind] || '';
    const check = C.validateField(kind, f, state.analysis, state.campaign.notes && !state.campaign.edited[kind] ? state.campaign.notes[kind] : null);
    let label = check.ok ? (state.campaign.edited[kind] ? 'EDITED' : 'READY') : (f.trim() ? 'NEEDS REVIEW' : 'EMPTY');
    return { label, check };
  }
  function exportFor(p, preferCaptioned) {
    const cap = preferCaptioned && state.exports[p.format + '-cap'];
    return cap || state.exports[p.format] || state.exports[p.format + '-img'] || null;
  }
  function mediaSlot(p) {
    const box = el('div', 'mock-media ratio-' + p.format);
    const x = exportFor(p, p.captioned);
    if (x && x.type === 'video') { const v = el('video'); const cov = state.exports['cover-' + p.format]; if (cov) v.poster = cov.url; v.src = x.url; v.controls = true; v.playsInline = true; v.muted = true; v.loop = true; v.preload = 'metadata'; box.appendChild(v); }
    else if (x && x.type === 'image') { const i = el('img'); i.src = x.url; i.alt = ''; box.appendChild(i); }
    else {
      const art = mainImage();
      if (art && art.decodable) { const i = el('img', 'letterbox'); i.src = art.url; i.alt = ''; box.appendChild(i); }
      else if (mainVideo() && mainVideo().decodable) { const v = el('video', 'letterbox'); v.src = mainVideo().url + '#t=1'; v.muted = true; v.preload = 'metadata'; box.appendChild(v); }
      box.appendChild(el('span', 'mock-ph', 'PREPARE MEDIA to preview the ' + M.FORMATS[p.format].label.split(' ·')[0] + ' file'));
    }
    return box;
  }
  function mockFor(p) {
    const f = state.campaign.fields;
    const mock = el('div', 'mock mock-' + p.id);
    const head = el('div', 'mock-head');
    head.appendChild(el('span', 'mock-avatar', p.id === 'linkedin' ? 'R' : '8'));
    const who = el('div', 'mock-who');
    who.appendChild(el('strong', '', p.id === 'linkedin' ? 'Ryan P. Miller' : 'DJ ALEVY8'));
    who.appendChild(el('span', 'muted', p.handle));
    head.appendChild(who);
    head.appendChild(el('span', 'mock-net', p.label));
    mock.appendChild(head);
    const vertical = p.format === '9x16';
    if (p.id === 'youtube') mock.appendChild(el('p', 'mock-title', f.youtube_title || ''));
    if (!vertical) mock.appendChild(el('p', 'mock-text', p.id === 'x' ? f.x_post : p.id === 'linkedin' ? f.linkedin : f.fb_page));
    const media = mediaSlot(p);
    if (vertical) {
      const cap = el('div', 'mock-overlay');
      cap.appendChild(el('strong', '', p.handle));
      cap.appendChild(el('span', '', (p.id === 'youtube' ? f.youtube_desc : f[p.fields[0]] || '').split('\n').slice(0, 2).join(' ')));
      media.appendChild(cap);
    }
    mock.appendChild(media);
    if (p.id === 'x') { const r = el('div', 'mock-reply'); r.appendChild(el('span', 'muted', 'Reply · @DJAlevy8')); r.appendChild(el('p', 'mock-text', f.x_reply || '')); mock.appendChild(r); }
    if (p.id === 'facebook') { const r = el('div', 'mock-reply'); r.appendChild(el('span', 'muted', 'Shared to your profile')); r.appendChild(el('p', 'mock-text', f.fb_personal || '')); mock.appendChild(r); }
    mock.appendChild(el('div', 'mock-foot', ({ x: '💬  ↻  ♡  ⤴', instagram: '♡  💬  ➤  ⌑', tiktok: '♡  💬  ⌑  ↗', youtube: '👍  👎  💬  ↗', linkedin: 'Like · Comment · Repost · Send', facebook: 'Like · Comment · Share' })[p.id] || ''));
    return mock;
  }
  function renderCampaign() {
    const sec = $('campaign');
    const grid = $('platformGrid');
    grid.innerHTML = '';
    if (!state.campaign) { sec.classList.add('hidden'); refreshReviewEmpty(); return; }
    sec.classList.remove('hidden');
    const a = state.analysis || C.understand(campaignInput());
    state.analysis = a;
    const title = $('mmTitle').value.trim();
    $('campaignTitle').textContent = '1 ASSET → ' + C.PLATFORMS.length + ' PLATFORMS';
    const bits = [];
    bits.push(state.campaign.origin === 'ai' ? 'Posts filled from the pasted AI reply (quotes checked against the captions).' : 'Posts written from your captions' + ($('source').value.trim() ? ' and notes' : '') + ' — every quote is word-for-word.');
    if (a.exchange) bits.push('Key moment: “' + a.exchange.q.text + '” → “' + a.exchange.a.text + '”.');
    if (a.profanity.length) bits.push('Strong language is masked with symbols on every platform, X included (e.g. ' + M.maskProfanity(a.profanity[0].word) + '). The audio is never changed.');
    if (title) bits.push('Title: ' + title + '.');
    bits.push('Review every post before you publish.');
    $('campaignInfo').textContent = bits.join(' ');
    C.PLATFORMS.forEach(p => {
      const card = el('article', 'platform card');
      card.dataset.platform = p.id;
      const top = el('div', 'platform-top');
      const h = el('div');
      h.appendChild(el('span', 'asset-number', M.FORMATS[p.format].label + (p.captioned ? ' · captions burned in' : '') + (p.srt ? ' · + .srt' : '')));
      h.appendChild(el('h3', 'asset-title', p.label));
      top.appendChild(h);
      top.appendChild(el('span', 'cta-rule', p.cta));
      card.appendChild(top);
      const body = el('div', 'platform-body');
      const mockWrap = el('div', 'mock-wrap');
      mockWrap.appendChild(mockFor(p));
      body.appendChild(mockWrap);
      const edit = el('div', 'platform-fields');
      p.fields.forEach(k => {
        const spec = C.FIELDS[k];
        const fw = el('div', 'field');
        fw.dataset.field = k;
        const fh = el('div', 'field-head');
        fh.appendChild(el('label', '', spec.label));
        const st = el('span', 'status');
        fh.appendChild(st);
        fw.appendChild(fh);
        fw.appendChild(el('p', 'asset-angle', 'ANGLE · ' + spec.angle));
        const ta = el('textarea', 'asset-output field-output');
        ta.value = state.campaign.fields[k] || '';
        ta.rows = k === 'youtube_title' || k === 'x_reply' ? 2 : 7;
        ta.setAttribute('aria-label', spec.label);
        fw.appendChild(ta);
        const meta = el('div', 'asset-meta');
        const count = el('span', 'asset-count muted');
        const review = el('span', 'asset-review hidden');
        meta.appendChild(count); meta.appendChild(review);
        fw.appendChild(meta);
        const acts = el('div', 'asset-actions');
        const copy = el('button', 'secondary copy-btn', 'COPY'); copy.type = 'button';
        copy.addEventListener('click', async () => { const ok = await Infin8Share.copyText(ta.value); copy.textContent = ok ? 'COPIED' : 'SELECT + COPY'; if (!ok) { ta.focus(); ta.select(); } setTimeout(() => { copy.textContent = 'COPY'; }, 1400); });
        const share = el('button', 'secondary share-btn', 'SHARE'); share.type = 'button';
        share.addEventListener('click', () => openShareField(k, share));
        acts.appendChild(copy); acts.appendChild(share);
        fw.appendChild(acts);
        const refresh = () => {
          const s = fieldStatus(k);
          st.textContent = s.label;
          st.className = 'status' + (s.label === 'READY' ? '' : s.label === 'EDITED' ? ' edited' : ' warn');
          const len = spec.count === 'x' ? Infin8Share.xLength(ta.value) : ta.value.length;
          count.textContent = len.toLocaleString() + ' / ' + spec.limit.toLocaleString() + (spec.count === 'x' ? ' (X count)' : ' characters');
          count.classList.toggle('over', len > spec.limit);
          review.textContent = s.check.ok ? '' : 'Check: ' + s.check.issues.slice(0, 3).join(' · ');
          review.classList.toggle('hidden', s.check.ok);
        };
        ta.addEventListener('input', () => {
          state.campaign.fields[k] = ta.value;
          state.campaign.edited[k] = true;
          refresh();
          mockWrap.innerHTML = ''; mockWrap.appendChild(mockFor(p));
          save();
        });
        refresh();
        edit.appendChild(fw);
      });
      body.appendChild(edit);
      card.appendChild(body);
      grid.appendChild(card);
    });
    refreshReviewEmpty();
    const n = C.FIELD_IDS.length;
    $('campaignSaved').textContent = '~' + (n * 5 + 3 * 10) + ' min';
  }
  function openShareField(k, returnFocus) {
    const spec = C.FIELDS[k];
    const s = fieldStatus(k);
    App.openShareFor && App.openShareFor({ kind: spec.share, name: spec.label, text: state.campaign.fields[k], status: s.label, review: s.check.ok ? '' : 'Check: ' + s.check.issues.join(' · '),
      returnFocus, title: $('mmTitle').value || 'iNFiN8', replyTo: k === 'x_reply' ? state.xPostLink : '' });
  }

  // ---------- media conversion ----------
  function status(msg, frac) {
    $('renderStatus').classList.remove('hidden');
    $('renderText').textContent = msg;
    if (frac != null) $('renderBar').style.width = Math.max(0, Math.min(100, frac * 100)).toFixed(1) + '%';
  }
  function loadScript(src) {
    return new Promise((resolve, reject) => { const s = document.createElement('script'); s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('Could not load ' + src)); document.head.appendChild(s); });
  }
  async function blobURL(url, type) {
    const r = await fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url);
    return URL.createObjectURL(new Blob([await r.arrayBuffer()], { type }));
  }
  let ff = null, ffLoading = null, ffLog = [], ffURLs = null;
  async function loadFFmpeg(say) {
    if (ff) return ff;
    if (ffLoading) return ffLoading;
    ffLoading = (async () => {
      let lastErr;
      for (let i = 0; i < CDN.ffmpeg.length; i++) {
        try {
          if (!ffURLs) say && say('Loading the converter (ffmpeg.wasm, ~31 MB, once per visit)…');
          if (!window.FFmpegWASM) await loadScript(CDN.ffmpeg[i] + 'ffmpeg.js');
          const urls = ffURLs || {
            classWorkerURL: await blobURL(CDN.ffmpeg[i] + '814.ffmpeg.js', 'text/javascript'),
            coreURL: await blobURL(CDN.core[i] + 'ffmpeg-core.js', 'text/javascript'),
            wasmURL: await blobURL(CDN.core[i] + 'ffmpeg-core.wasm', 'application/wasm')
          };
          const inst = new window.FFmpegWASM.FFmpeg();
          inst.on('log', e => { ffLog.push(e.message); if (ffLog.length > 400) ffLog.splice(0, 200); });
          await inst.load(urls);
          ffURLs = urls; // cached: a fresh converter starts in well under a second
          ff = inst;
          ffLoading = null;
          return ff;
        } catch (e) { lastErr = e; }
      }
      ffLoading = null;
      throw lastErr || new Error('Converter unavailable');
    })();
    return ffLoading;
  }
  // ffmpeg.wasm's memory only grows, so each export gets a fresh converter (big frames otherwise run it out of memory)
  function resetFFmpeg() { try { if (ff) ff.terminate(); } catch (e) { /* ignore */ } ff = null; ffLoading = null; }
  // the browser decodes the H.264 we just made: cover frame + a real check of size and duration
  function inspectVideo(blob, coverAt, w, h) {
    return new Promise(resolve => {
      const v = document.createElement('video');
      const url = URL.createObjectURL(blob);
      v.muted = true; v.preload = 'auto'; v.playsInline = true;
      const finish = r => { URL.revokeObjectURL(url); resolve(r); };
      const timer = setTimeout(() => finish({}), 15000);
      v.onloadedmetadata = () => {
        const info = { width: v.videoWidth, height: v.videoHeight, duration: v.duration };
        if (coverAt == null) { clearTimeout(timer); finish(info); return; }
        v.onseeked = async () => {
          try {
            const cv = document.createElement('canvas'); cv.width = w || v.videoWidth; cv.height = h || v.videoHeight;
            cv.getContext('2d').drawImage(v, 0, 0, cv.width, cv.height);
            info.cover = await canvasBlob(cv, 'image/jpeg', 0.92);
          } catch (e) { /* cover optional */ }
          clearTimeout(timer); finish(info);
        };
        v.currentTime = Math.min(coverAt, Math.max(0, v.duration - 0.1));
      };
      v.onerror = () => { clearTimeout(timer); finish({}); };
      v.src = url;
    });
  }
  async function ffRun(args) {
    ffLog = [];
    const code = await ff.exec(args);
    return { code, log: ffLog.join('\n') };
  }
  async function ffProbe(name) { const r = await ffRun(['-hide_banner', '-i', name]); return M.probeFromLog(r.log); }

  // caption image (transparent PNG the size of the frame), same look as srt_to_ass.py: speaker label small, Chappy gold, others soft white
  const FONT = '"Inter","Helvetica Neue",Helvetica,Arial,sans-serif';
  function drawCaption(ctx, cue, rect, opts) {
    if (!cue) return;
    const band = M.captionBand(rect);
    const cx = (band.left + rect.TW - band.right) / 2;
    const maxW = rect.TW - band.left - band.right;
    let y = band.top;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    const colour = M.speakerColour(cue.speaker);
    const label = cue.speaker ? (opts && opts.names && opts.names[cue.speaker]) || cue.speaker : '';
    const text = M.maskProfanity(cue.text);   // on-screen words are always masked; the audio is untouched
    const stroke = (t, x, yy) => { ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowOffsetX = 1; ctx.shadowOffsetY = 1; ctx.strokeText(t, x, yy); ctx.shadowColor = 'transparent'; ctx.fillText(t, x, yy); };
    ctx.strokeStyle = '#000';
    ctx.fillStyle = colour;
    if (label) {
      ctx.font = '600 ' + band.label + 'px ' + FONT;
      ctx.lineWidth = Math.max(3, band.label / 6);
      stroke(label, cx, y);
      y += Math.round(band.label * 1.25);
    }
    // largest size (≤ band.size) that keeps the line to 2 lines; speaker label stays above; text never reaches the art (band starts under it)
    const fit = M.fitCaption((t, sz) => { ctx.font = '700 ' + sz + 'px ' + FONT; return ctx.measureText(t).width; }, text, maxW, band);
    ctx.font = '700 ' + fit.size + 'px ' + FONT;
    ctx.lineWidth = Math.max(4, fit.size / 9);
    fit.lines.forEach(line => { stroke(line, cx, y); y += Math.round(fit.size * 1.2); });
    ctx.restore();
  }
  function canvasBlob(canvas, type, q) { return new Promise(r => canvas.toBlob(r, type, q)); }
  async function captionPNGs(cues, rect, opts) {
    const cv = document.createElement('canvas');
    cv.width = rect.TW; cv.height = rect.TH;
    const ctx = cv.getContext('2d');
    const pngs = [];
    for (const c of cues) {
      ctx.clearRect(0, 0, cv.width, cv.height);
      drawCaption(ctx, c, rect, opts);
      pngs.push(new Uint8Array(await (await canvasBlob(cv, 'image/png')).arrayBuffer()));
    }
    ctx.clearRect(0, 0, cv.width, cv.height);
    const blank = new Uint8Array(await (await canvasBlob(cv, 'image/png')).arrayBuffer());
    return { pngs, blank };
  }

  function selectedFormats() { return Array.from(document.querySelectorAll('input[name="fmt"]:checked')).map(i => i.value); }
  function baseName() { const v = mainVideo() || mainImage() || mainAudio(); return M.safeName($('mmTitle').value.trim() ? $('mmTitle').value : (v ? v.name : 'infin8')); }
  function addExport(key, blob, o) {
    if (state.exports[key] && state.exports[key].url) URL.revokeObjectURL(state.exports[key].url);
    state.exports[key] = Object.assign({ key, blob, url: URL.createObjectURL(blob), size: blob.size }, o);
    return state.exports[key];
  }
  function defaultCoverTime(duration) {
    const v = parseFloat($('optCover').value);
    if (isFinite(v) && v >= 0) return Math.min(v, Math.max(0, (duration || 1) - 0.2));
    const a = state.analysis;
    if (a && a.exchange) { const c = state.cues.find(x => isFinite(x.start) && x.text.replace(/\s*\n\s*/g, ' ').includes(a.exchange.a.text.slice(0, 18))); if (c) return Math.min(c.start + 0.1, duration || c.start + 0.1); }
    return Math.max(0, (duration || 4) * 0.25);
  }
  function timedCues() { return state.cues.filter(c => isFinite(c.start) && isFinite(c.end)); }

  function plan() {
    const fmts = selectedFormats();
    // never stack a second caption layer on an edit that already has its own captions / word highlights
    const burn = !$('optHasCaps').checked && $('optBurn').checked && timedCues().length > 0;
    const burnAll = burn && $('optBurnAll').checked;
    const jobs = [];
    fmts.forEach(f => {
      jobs.push({ key: f, fmt: f, captions: false });
      if (burn && (f === '9x16' || burnAll)) jobs.push({ key: f + '-cap', fmt: f, captions: true });
    });
    return jobs;
  }

  async function prepareMedia() {
    if (state.busy) return;
    const video = mainVideo(), image = mainImage(), audio = mainAudio();
    const jobs = plan();
    if (!jobs.length) { status('Pick at least one format.'); return; }
    makeCaptionFiles();
    if (!video && !image) {
      status(audio ? 'Audio only: add your artwork (an image) or a video to make platform videos. Your audio stays untouched, and the caption files are ready below.' : 'Upload a video, or an image (with or without audio), to make platform media.');
      renderOutputs();
      return;
    }
    state.busy = true;
    $('renderBtn').disabled = true;
    const t0 = performance.now();
    try {
      if (!video && image && !audio) await stillImages(image, jobs);
      else {
        const engine = $('optEngine').value;
        let useFF = engine !== 'recorder';
        if (useFF) {
          try { await loadFFmpeg(m => status(m, 0.02)); }
          catch (e) {
            useFF = false;
            const decodable = video ? video.decodable : (image.decodable && audio && audio.decodable);
            if (engine === 'ffmpeg' || !decodable) {
              throw new Error('The converter (ffmpeg.wasm) couldn’t load from the free CDN' + (navigator.onLine === false ? ' — you look offline' : '') + (decodable ? '' : ', and this browser can’t decode this file itself (HEVC/H.265 is common from iPhone and CapCut)') + '. Options: try again on a good connection; export H.264 from CapCut; or run tools/make_exports.sh on a computer for desktop-quality files.');
            }
            status('Converter unavailable — using the browser recorder instead (plays the clip once in real time).', 0.02);
          }
        }
        if (useFF) await ffmpegJobs(video, image, audio, jobs);
        else await recorderJobs(video, image, audio, jobs);
      }
      const secs = ((performance.now() - t0) / 1000).toFixed(0);
      status('Done in ' + secs + ' s. Check each file below, then head to DISTRIBUTE.', 1);
    } catch (e) {
      status('Couldn’t prepare the media: ' + (e && e.message ? e.message : e), 0);
    } finally {
      state.busy = false;
      $('renderBtn').disabled = false;
      renderOutputs();
      if (state.campaign) renderCampaign();
    }
  }
  $('renderBtn').addEventListener('click', prepareMedia);

  function makeCaptionFiles() {
    const cues = timedCues();
    ['srt', 'vtt'].forEach(k => { if (state.exports[k]) { URL.revokeObjectURL(state.exports[k].url); delete state.exports[k]; } });
    if (!cues.length) return;
    const b = baseName();
    addExport('srt', new Blob([M.toSRT(cues, { mask: true })], { type: 'application/x-subrip' }), { name: b + '.srt', type: 'captions', label: 'Captions · .srt (speaker-labelled, strong words masked)' });
    addExport('vtt', new Blob([M.toVTT(cues, { mask: true })], { type: 'text/vtt' }), { name: b + '.vtt', type: 'captions', label: 'Captions · .vtt (WebVTT, strong words masked)' });
  }

  async function ffmpegJobs(video, image, audio, jobs) {
    const src = video || image;
    const inName = 'in.' + (M.extOf(src.name) || 'bin');
    status('Reading ' + src.name + '…', 0.03);
    const srcBytes = new Uint8Array(await src.file.arrayBuffer());
    const audName = !video && audio ? 'aud.' + (M.extOf(audio.name) || 'bin') : '';
    const audBytes = audName ? new Uint8Array(await audio.file.arrayBuffer()) : null;
    const writeInputs = async () => { await ff.writeFile(inName, srcBytes.slice()); if (audName) await ff.writeFile(audName, audBytes.slice()); };
    await writeInputs();
    const probe = await ffProbe(inName);
    let duration = probe.duration;
    let audioProbe = probe;
    if (!video) { audioProbe = audName ? await ffProbe(audName) : {}; duration = audName ? audioProbe.duration : 10; }
    const copyAudio = audioProbe.acodec === 'aac';   // AAC in → the same AAC bytes out, never re-encoded
    const sw = probe.width || src.width, shh = probe.height || src.height;
    if (!sw || !shh) throw new Error('Couldn’t read the picture size of ' + src.name + '.');
    state.lastProbe = Object.assign({}, probe, { width: sw, height: shh });
    const cues = timedCues();
    const total = jobs.length;
    let i = 0;
    const b = baseName();
    for (const job of jobs) {
      if (i > 0) { resetFFmpeg(); await loadFFmpeg(); await writeInputs(); }
      const fmt = M.FORMATS[job.fmt];
      const rect = M.fitRect(sw, shh, fmt);
      let capList = '';
      if (job.captions) {
        status('Drawing captions for ' + fmt.label + '…', (i + 0.02) / total);
        const imgs = await captionPNGs(cues, rect, { names: null });
        const files = imgs.pngs.map((_, n) => 'cap_' + job.fmt + '_' + n + '.png');
        for (let n = 0; n < files.length; n++) await ff.writeFile(files[n], imgs.pngs[n]);
        await ff.writeFile('cap_blank.png', imgs.blank);
        await ff.writeFile('caps_' + job.fmt + '.txt', new TextEncoder().encode(M.captionConcat(cues, files, 'cap_blank.png', duration)));
        capList = 'caps_' + job.fmt + '.txt';
      }
      const out = 'out_' + job.key + '.mp4';
      const label = 'Encoding ' + fmt.label + (job.captions ? ' with captions' : '') + ' (' + (i + 1) + ' of ' + total + ')…';
      const onProg = ({ progress, time }) => {
        let p = progress;
        if (!(p >= 0 && p <= 1) && time && duration) p = time / 1e6 / duration;
        if (p >= 0 && p <= 1) status(label + ' ' + Math.round(p * 100) + '%', (i + p) / total);
      };
      ff.on('progress', onProg);
      status(label, i / total);
      const r = await ffRun(M.exportArgs({ input: inName, output: out, rect, fps: probe.fps, captions: capList, still: !video, audio: audName, duration, copyAudio }));
      ff.off('progress', onProg);
      if (r.code !== 0) throw new Error('ffmpeg stopped while making ' + fmt.label + ': ' + r.log.split(String.fromCharCode(10)).slice(-3).join(' '));
      const data = await ff.readFile(out);
      const blob = new Blob([data], { type: 'video/mp4' });
      const coverT = defaultCoverTime(duration);
      const info = await inspectVideo(blob, job.captions ? null : coverT, fmt.w, fmt.h);
      addExport(job.key, blob, { name: b + '_' + job.fmt + '_' + fmt.w + 'x' + fmt.h + (job.captions ? '_CAPTIONED' : '') + '.mp4', type: 'video',
        w: info.width || fmt.w, h: info.height || fmt.h, duration: info.duration || duration, codec: 'H.264 High · ' + (copyAudio ? 'original AAC audio, copied unchanged' : 'AAC 48 kHz') + ' · fast start', label: fmt.label + (job.captions ? ' · captions burned in' : '') + ' · ' + fmt.use, rect });
      if (info.cover) addExport('cover-' + job.fmt, info.cover, { name: b + '_cover_' + fmt.w + 'x' + fmt.h + '.jpg', type: 'image', w: fmt.w, h: fmt.h, label: 'Cover at ' + coverT.toFixed(1) + ' s · ' + fmt.label });
      i++;
      renderOutputs();
    }
    resetFFmpeg();
  }

  // Fallback: draw the art on canvases (one per format) while the clip plays once, and record each with MediaRecorder.
  function recorderMime() {
    const list = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.4d002a,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1,mp4a', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    return list.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  }
  async function recorderJobs(video, image, audio, jobs) {
    const mime = recorderMime();
    if (!mime) throw new Error('This browser has no video recorder (MediaRecorder). Use a current Chrome, Edge or Safari, or tools/make_exports.sh.');
    const media = document.createElement(video ? 'video' : 'audio');
    media.src = (video || audio).url;
    media.playsInline = true;
    media.preload = 'auto';
    media.crossOrigin = 'anonymous';
    await new Promise((res, rej) => { media.onloadeddata = res; media.onerror = () => rej(new Error('The browser can’t decode this file for recording.')); });
    let still = null;
    if (!video) { still = new Image(); still.src = image.url; await still.decode(); }
    const sw = video ? media.videoWidth : still.naturalWidth, shh = video ? media.videoHeight : still.naturalHeight;
    if (!sw) throw new Error('The browser can’t decode the picture in this file (HEVC/H.265?). Use the ffmpeg.wasm converter or tools/make_exports.sh.');
    const duration = media.duration;
    const ac = new (window.AudioContext || window.webkitAudioContext)();
    const srcNode = ac.createMediaElementSource(media);
    const dest = ac.createMediaStreamDestination();
    srcNode.connect(dest);
    const cues = timedCues();
    const targets = jobs.map(job => {
      const fmt = M.FORMATS[job.fmt];
      const rect = M.fitRect(sw, shh, fmt);
      const cv = document.createElement('canvas'); cv.width = fmt.w; cv.height = fmt.h;
      const ctx = cv.getContext('2d');
      const stream = cv.captureStream(30);
      dest.stream.getAudioTracks().forEach(t => stream.addTrack(t.clone()));
      const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8000000, audioBitsPerSecond: 192000 });
      const chunks = [];
      rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      return { job, fmt, rect, cv, ctx, rec, chunks };
    });
    const drawAll = () => {
      const t = media.currentTime;
      const cue = cues.find(c => t >= c.start && t < c.end);
      targets.forEach(x => {
        x.ctx.fillStyle = '#000'; x.ctx.fillRect(0, 0, x.fmt.w, x.fmt.h);
        x.ctx.drawImage(video ? media : still, x.rect.x, x.rect.y, x.rect.w, x.rect.h);
        if (x.job.captions) drawCaption(x.ctx, cue, x.rect, {});
      });
    };
    media.currentTime = 0;
    drawAll();
    await ac.resume();
    targets.forEach(x => x.rec.start(1000));
    let raf = 0;
    const loop = () => { drawAll(); status('Recording ' + targets.length + ' format' + (targets.length > 1 ? 's' : '') + ' in real time… ' + Math.round(100 * media.currentTime / (duration || 1)) + '%', media.currentTime / (duration || 1) * 0.95); raf = requestAnimationFrame(loop); };
    const timer = setInterval(drawAll, 1000 / 30); // keeps drawing if the tab is in the background
    try { await media.play(); } catch (e) { clearInterval(timer); throw new Error('The browser blocked playback with sound. Tap PREPARE MEDIA again.'); }
    loop();
    await new Promise(res => { media.onended = res; });
    cancelAnimationFrame(raf); clearInterval(timer);
    drawAll();
    await Promise.all(targets.map(x => new Promise(res => { x.rec.onstop = res; x.rec.stop(); })));
    const ext = /mp4/.test(mime) ? 'mp4' : 'webm';
    const b = baseName();
    for (const x of targets) {
      const blob = new Blob(x.chunks, { type: mime.split(';')[0] });
      addExport(x.job.key, blob, { name: b + '_' + x.job.fmt + '_' + x.fmt.w + 'x' + x.fmt.h + (x.job.captions ? '_CAPTIONED' : '') + '.' + ext, type: 'video', w: x.fmt.w, h: x.fmt.h, duration,
        codec: (/avc1/.test(mime) ? 'H.264 · AAC (browser recorder)' : (/mp4/.test(mime) ? 'VP9/Opus in MP4' : 'WebM') + ' (browser recorder — for H.264 use the ffmpeg.wasm converter or tools/make_exports.sh)'), label: x.fmt.label + (x.job.captions ? ' · captions burned in' : '') + ' · ' + x.fmt.use, rect: x.rect, recorder: true });
    }
    // covers: seek and draw once more without captions
    const t = defaultCoverTime(duration);
    if (video) { media.currentTime = t; await new Promise(r => { media.onseeked = r; setTimeout(r, 3000); }); }
    for (const x of targets.filter(x => !x.job.captions)) {
      x.ctx.fillStyle = '#000'; x.ctx.fillRect(0, 0, x.fmt.w, x.fmt.h);
      x.ctx.drawImage(video ? media : still, x.rect.x, x.rect.y, x.rect.w, x.rect.h);
      const jpg = await canvasBlob(x.cv, 'image/jpeg', 0.92);
      addExport('cover-' + x.job.fmt, jpg, { name: b + '_cover_' + x.fmt.w + 'x' + x.fmt.h + '.jpg', type: 'image', w: x.fmt.w, h: x.fmt.h, label: 'Cover at ' + t.toFixed(1) + ' s · ' + x.fmt.label });
    }
    try { ac.close(); } catch (e) { /* ignore */ }
  }

  async function stillImages(image, jobs) {
    const img = new Image(); img.src = image.url; await img.decode();
    const b = baseName();
    for (const job of jobs.filter(j => !j.captions)) {
      const fmt = M.FORMATS[job.fmt];
      const rect = M.fitRect(img.naturalWidth, img.naturalHeight, fmt);
      const cv = document.createElement('canvas'); cv.width = fmt.w; cv.height = fmt.h;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#000'; ctx.fillRect(0, 0, fmt.w, fmt.h);
      ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h);
      addExport(job.fmt + '-img', await canvasBlob(cv, 'image/png'), { name: b + '_' + job.fmt + '_' + fmt.w + 'x' + fmt.h + '.png', type: 'image', w: fmt.w, h: fmt.h, label: fmt.label + ' · ' + fmt.use + ' (image post)', rect });
    }
  }

  function renderOutputs() {
    const box = $('outputs');
    box.innerHTML = '';
    const order = ['9x16-cap', '9x16', '4x5', '4x5-cap', '1x1', '1x1-cap', '9x16-img', '4x5-img', '1x1-img', 'cover-9x16', 'cover-4x5', 'cover-1x1', 'srt', 'vtt'];
    order.filter(k => state.exports[k]).forEach(k => {
      const x = state.exports[k];
      const card = el('div', 'output');
      card.dataset.key = k;
      if (x.type === 'video') { const v = el('video'); const cov = state.exports['cover-' + k.split('-')[0]]; if (cov) v.poster = cov.url; v.src = x.url; v.controls = true; v.playsInline = true; v.preload = 'metadata'; card.appendChild(v); }
      else if (x.type === 'image') { const i = el('img'); i.src = x.url; i.alt = x.label; card.appendChild(i); }
      else { const pre = el('pre', 'output-text'); x.blob.text().then(t => { pre.textContent = t.slice(0, 400) + (t.length > 400 ? '…' : ''); }); card.appendChild(pre); }
      card.appendChild(el('strong', 'output-label', x.label));
      const spec = [];
      if (x.w) spec.push(x.w + '×' + x.h);
      if (x.duration) spec.push(x.duration.toFixed(2) + ' s');
      if (x.codec) spec.push(x.codec);
      spec.push(M.humanSize(x.size));
      card.appendChild(el('span', 'muted output-spec', spec.join(' · ')));
      const a = el('a', 'secondary tool-btn', 'DOWNLOAD'); a.href = x.url; a.download = x.name; a.title = x.name;
      card.appendChild(a);
      box.appendChild(card);
    });
    if (box.children.length) {
      const orig = mainVideo() || mainImage() || mainAudio();
      if (orig) box.appendChild(Object.assign(el('p', 'muted output-note'), { textContent: 'Original kept unchanged: ' + orig.name + ' (' + M.humanSize(orig.size) + ') — download it from UPLOAD.' }));
    }
  }

  // ---------- in-browser transcription (optional; free model from Hugging Face, runs on this device) ----------
  // Speech model runs in a blob-URL module worker so the page stays responsive (works on htmlpreview and GitHub Pages: no special headers needed).
  const ASR_WORKER = 'const CDN = ' + JSON.stringify({ t: CDN.transformers }) + ';\n' +
    'let asr = null;\n' +
    'self.onmessage = async (e) => {\n' +
    '  try {\n' +
    '    const T = await import(CDN.t);\n' +
    '    T.env.allowLocalModels = false;\n' +
    '    if (!asr) asr = await T.pipeline("automatic-speech-recognition", e.data.model, { dtype: e.data.dtype, device: "wasm", progress_callback: p => { if (p.status === "progress" && p.total) self.postMessage({ progress: p.file + " " + Math.round(p.loaded / p.total * 100) + "%" }); } });\n' +
    '    self.postMessage({ progress: "transcribing" });\n' +
    '    const out = await asr(e.data.pcm, e.data.opts);\n' +
    '    self.postMessage({ out: { text: out.text, chunks: out.chunks } });\n' +
    '  } catch (err) { self.postMessage({ error: String(err && err.message || err) }); }\n' +
    '};\n';
  let asrWorker = null;
  function runAsr(pcm, opts, say, duration) {
    const label = 'Transcribing ' + duration.toFixed(0) + ' s of audio' + (opts.return_timestamps === 'word' ? ' with word timing' : '') + '…';
    return new Promise((resolve, reject) => {
      let w;
      try { w = asrWorker || (asrWorker = new Worker(URL.createObjectURL(new Blob([ASR_WORKER], { type: 'text/javascript' })), { type: 'module' })); }
      catch (e) { w = null; }
      if (!w) {
        // no module workers here: run on the page (it may pause while it works)
        import(CDN.transformers).then(T => T.pipeline('automatic-speech-recognition', CDN.asrModel, { dtype: CDN.asrDtype }))
          .then(asr => { say(label); return asr(pcm, opts); }).then(out => resolve({ text: out.text, chunks: out.chunks }), reject);
        return;
      }
      w.onmessage = e => {
        const d = e.data || {};
        if (d.progress) say(d.progress === 'transcribing' ? label : 'Loading the speech model… ' + d.progress);
        else if (d.error) reject(new Error(d.error));
        else if (d.out) resolve(d.out);
      };
      w.onerror = e => { asrWorker = null; reject(new Error(e && e.message || 'speech worker failed')); };
      w.postMessage({ pcm: pcm.slice(0), model: CDN.asrModel, dtype: CDN.asrDtype, opts });
    });
  }

  async function transcribe() {
    const src = mainVideo() || mainAudio();
    const btn = $('mmTranscribe');
    if (!src) { $('mmCapInfo').textContent = 'Upload a video or audio file first.'; return; }
    if ($('mmCaptions').value.trim() && !confirm('Replace the captions in the box with a machine transcript?')) return;
    btn.disabled = true;
    const say = m => { $('mmCapInfo').textContent = m; };
    try {
      let pcm = null;
      try {
        resetFFmpeg();
        await loadFFmpeg(say);
        say('Extracting the audio…');
        const name = 'tr.' + (M.extOf(src.name) || 'bin');
        await ff.writeFile(name, new Uint8Array(await src.file.arrayBuffer()));
        const r = await ffRun(['-hide_banner', '-y', '-i', name, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', 'tr.raw']);
        if (r.code !== 0) throw new Error('no audio');
        const raw = await ff.readFile('tr.raw');
        pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
        resetFFmpeg();
      } catch (e) {
        say('Converter unavailable — decoding the audio with the browser…');
        const buf = await src.file.arrayBuffer();
        const tmp = new (window.AudioContext || window.webkitAudioContext)();
        const decoded = await tmp.decodeAudioData(buf);
        tmp.close();
        const off = new OfflineAudioContext(1, Math.ceil(decoded.duration * 16000), 16000);
        const node = off.createBufferSource(); node.buffer = decoded; node.connect(off.destination); node.start();
        pcm = (await off.startRendering()).getChannelData(0);
      }
      say('Loading the speech model (Whisper tiny.en, full precision, ~146 MB the first time, then cached)… it runs on this device; nothing is uploaded.');
      const duration = pcm.length / 16000;
      let words = [], out = null;
      try {
        out = await runAsr(pcm, { return_timestamps: 'word', chunk_length_s: 30, stride_length_s: 5 }, say, duration);
        words = M.wordsFromAsr(out);
      } catch (e) { out = null; }
      let cues = words.length ? M.cuesFromWords(words, { maxEnd: duration }) : [];
      let mode = 'word';
      if (!cues.length || M.looksLooped(cues)) {
        // fall back to segment timestamps (still timed, just coarser)
        out = await runAsr(pcm, { return_timestamps: true, chunk_length_s: 30, stride_length_s: 5 }, say, duration);
        cues = M.cuesFromSegments(out, duration); mode = 'segment';
      }
      // safety net: never pass a looping model off as a transcript
      if (M.looksLooped(cues)) throw new Error('the in-browser model got stuck repeating “' + (cues[0] ? cues[0].text.slice(0, 40) : '') + '” on this clip, so its output was discarded');
      $('mmCaptions').value = M.toSRT(cues);
      onCaptionsChanged();
      say($('mmCapInfo').textContent + ' · Machine transcript: check the words and add speaker names like [Chappy] on the first line of a caption if you want them.');
      state.transcribed = { cues: cues.length, words: words.length, timing: mode, model: CDN.asrModel + ' (' + CDN.asrDtype + ')' };
    } catch (e) {
      say('Transcription didn’t work here (' + (e && e.message ? e.message : e) + '). Drop an .srt/.vtt (CapCut, YouTube Studio or G STAR) or paste the transcript instead.');
      state.transcribed = { error: String(e && e.message || e) };
    } finally { btn.disabled = false; }
  }
  $('mmTranscribe').addEventListener('click', transcribe);

  // ---------- DISTRIBUTE ----------
  const PLATFORM_TIPS = {
    x: ['Upload the 1:1 file and paste the X post', 'After it’s live, paste its link below, then post the reply (it carries the link)'],
    instagram: ['Upload the 9:16 captioned file + cover', 'Set the bio link to the full episode first', 'AI-made art or voices? Use Instagram’s AI label'],
    tiktok: ['Upload the 9:16 captioned file + cover', 'Set the bio link first', 'Turn on “AI-generated content” if it applies; auto-captions off (already burned in)'],
    youtube: ['Upload the 9:16 file (no burned captions) + add the .srt in Studio → Subtitles', 'Answer the altered/synthetic content question honestly'],
    linkedin: ['Upload the 4:5 file + the .srt as captions', 'Link is in the post text'],
    facebook: ['Page: upload the 4:5 file (or share the IG Reel from Meta Business Suite) and paste the page post', 'Personal: share the page post and paste the personal line']
  };
  function classicRows() {
    return Array.from(document.querySelectorAll('#assetGrid .asset')).map(card => ({ id: 'text-' + card.dataset.kind, label: card.querySelector('.asset-title').textContent, card }));
  }
  function renderDistribute() {
    const rows = $('distRows');
    rows.innerHTML = '';
    const hasCampaign = !!state.campaign;
    const classic = classicRows();
    $('distEmpty').classList.toggle('hidden', hasCampaign || classic.length > 0);
    const items = hasCampaign ? C.PLATFORMS.map(p => ({ id: p.id, label: p.label, p })) : classic;
    items.forEach(item => {
      const row = el('div', 'dist-row card');
      row.dataset.platform = item.id;
      const head = el('div', 'dist-head');
      const done = el('input'); done.type = 'checkbox'; done.checked = !!state.done[item.id]; done.setAttribute('aria-label', 'Done: ' + item.label);
      done.addEventListener('change', () => { state.done[item.id] = done.checked; row.classList.toggle('is-done', done.checked); save(); progress(); });
      row.classList.toggle('is-done', done.checked);
      const tl = el('label', 'dist-title'); tl.appendChild(done); tl.appendChild(document.createTextNode(' ' + item.label));
      head.appendChild(tl);
      const when = el('div', 'dist-when');
      const dt = el('input', 'mm-input'); dt.type = 'datetime-local'; dt.value = state.schedule[item.id] || ''; dt.setAttribute('aria-label', 'Post time (Central Time) for ' + item.label);
      const pretty = el('span', 'muted', state.schedule[item.id] ? M.prettyWhen(state.schedule[item.id]) : 'CT');
      dt.addEventListener('change', () => { state.schedule[item.id] = dt.value; pretty.textContent = dt.value ? M.prettyWhen(dt.value) : 'CT'; save(); });
      when.appendChild(dt); when.appendChild(pretty);
      head.appendChild(when);
      row.appendChild(head);
      const body = el('div', 'dist-body');
      if (item.p) {
        const p = item.p;
        const files = el('div', 'dist-files');
        const x = exportFor(p, p.captioned);
        if (x) { const a = el('a', 'secondary tool-btn', '⬇ ' + (x.type === 'video' ? 'VIDEO' : 'IMAGE')); a.href = x.url; a.download = x.name; a.title = x.name; files.appendChild(a); files.appendChild(el('span', 'muted', x.name)); }
        else files.appendChild(el('span', 'muted', (mainVideo() || mainImage()) ? 'Prepare media in REVIEW to get the ' + M.FORMATS[p.format].label + ' file.' : 'No media for this one — text post.'));
        const cover = state.exports['cover-' + p.format];
        if (cover && p.id !== 'x') { const a = el('a', 'secondary tool-btn', '⬇ COVER'); a.href = cover.url; a.download = cover.name; files.appendChild(a); }
        if (p.srt && state.exports.srt) { const a = el('a', 'secondary tool-btn', '⬇ .SRT'); a.href = state.exports.srt.url; a.download = state.exports.srt.name; files.appendChild(a); }
        body.appendChild(files);
        const acts = el('div', 'dist-copy');
        p.fields.forEach(k => {
          const s = fieldStatus(k);
          const b = el('button', 'secondary tool-btn', 'COPY ' + C.FIELDS[k].label.replace(/\s*\(.*\)$/, '').replace(/^(X|Facebook|YouTube|Instagram|TikTok|LinkedIn)( ·)? ?/, '').toUpperCase() || 'COPY'); b.type = 'button';
          if (!/[A-Z]/.test(b.textContent.replace('COPY', ''))) b.textContent = 'COPY TEXT';
          b.addEventListener('click', async () => { const ok = await Infin8Share.copyText(state.campaign.fields[k] || ''); const old = b.textContent; b.textContent = ok ? 'COPIED' : 'COPY FAILED'; setTimeout(() => { b.textContent = old; }, 1300); });
          if (s.label === 'NEEDS REVIEW' || s.label === 'EMPTY') b.title = s.check.issues.join(' · ');
          acts.appendChild(b);
          const sh = el('button', 'secondary tool-btn share-btn', 'OPEN ' + (k === 'x_reply' ? 'REPLY' : p.label.split(' ')[0].toUpperCase())); sh.type = 'button';
          sh.addEventListener('click', () => openShareField(k, sh));
          acts.appendChild(sh);
        });
        body.appendChild(acts);
        if (p.id === 'x') {
          const r = el('div', 'dist-reply');
          const inp = el('input', 'mm-input'); inp.type = 'url'; inp.placeholder = 'After posting: paste your X post link so OPEN REPLY replies to it'; inp.value = state.xPostLink || '';
          inp.addEventListener('input', () => { state.xPostLink = inp.value.trim(); save(); });
          r.appendChild(inp);
          body.appendChild(r);
        }
        const tips = el('ul', 'dist-tips');
        (PLATFORM_TIPS[p.id] || []).forEach(t => tips.appendChild(el('li', '', t)));
        const st = p.fields.map(k => fieldStatus(k)).filter(s => s.label === 'NEEDS REVIEW' || s.label === 'EMPTY');
        if (st.length) tips.appendChild(el('li', 'warn', 'Copy needs review in REVIEW: ' + st.map(s => s.check.issues[0]).join(' · ')));
        body.appendChild(tips);
      } else {
        const acts = el('div', 'dist-copy');
        const out = item.card.querySelector('.asset-output');
        const b = el('button', 'secondary tool-btn', 'COPY TEXT'); b.type = 'button';
        b.addEventListener('click', async () => { const ok = await Infin8Share.copyText(out.value); b.textContent = ok ? 'COPIED' : 'COPY FAILED'; setTimeout(() => { b.textContent = 'COPY TEXT'; }, 1300); });
        const sh = el('button', 'secondary tool-btn share-btn', 'SHARE'); sh.type = 'button';
        sh.addEventListener('click', () => item.card.querySelector('.share-btn').click());
        acts.appendChild(b); acts.appendChild(sh);
        body.appendChild(acts);
      }
      row.appendChild(body);
      rows.appendChild(row);
    });
    progress();
  }
  function distItems() { return state.campaign ? C.PLATFORMS.map(p => ({ id: p.id, label: p.label, p })) : classicRows(); }
  function progress() {
    const items = distItems();
    const n = items.filter(i => state.done[i.id]).length;
    $('distProgress').textContent = items.length ? n + ' of ' + items.length + ' done' + (n === items.length ? ' — distributed. ♾️' : '') : '';
  }
  $('suggestBtn').addEventListener('click', () => {
    const s = C.suggestSchedule(M.todayIn(M.TZ));
    distItems().forEach((i, n) => { state.schedule[i.id] = s[i.id] || (M.addDays(M.todayIn(M.TZ), 1) + 'T' + String(9 + n).padStart(2, '0') + ':00'); });
    save(); renderDistribute();
  });
  function textFor(item) {
    if (item.p) return item.p.fields.map(k => C.FIELDS[k].label + ':\n' + (state.campaign.fields[k] || '')).join('\n\n');
    return item.card.querySelector('.asset-output').value;
  }
  function fileFor(item) { if (!item.p) return ''; const x = exportFor(item.p, item.p.captioned); return x ? x.name : ''; }
  function download(name, text, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  $('icsBtn').addEventListener('click', () => {
    const items = distItems().filter(i => state.schedule[i.id]);
    if (!items.length) { $('distProgress').textContent = 'Set a time on at least one row (or tap SUGGEST TIMES) first.'; return; }
    const events = items.map(i => ({ when: state.schedule[i.id], minutes: 15, title: 'Post to ' + i.label + ' (iNFiN8)', uid: 'infin8-' + i.id + '-' + M.icsLocal(state.schedule[i.id]) + '@content-engine',
      description: 'Manual post — the Content Engine never posts for you.\n' + (fileFor(i) ? 'File: ' + fileFor(i) + '\n' : '') + '\n' + textFor(i) }));
    const ics = M.buildICS(events);
    state.lastICS = ics;
    download(baseName() + '-posting-plan.ics', ics, 'text/calendar');
  });
  $('checklistBtn').addEventListener('click', () => {
    const items = distItems();
    const lines = ['iNFiN8 Content Engine — posting checklist', 'Nothing has been posted. Times are Central Time (CT).', ''];
    items.forEach(i => {
      lines.push('[' + (state.done[i.id] ? 'x' : ' ') + '] ' + i.label + (state.schedule[i.id] ? ' — ' + M.prettyWhen(state.schedule[i.id]) : ''));
      if (fileFor(i)) lines.push('    File: ' + fileFor(i));
      if (i.p && i.p.srt && state.exports.srt) lines.push('    Captions: ' + state.exports.srt.name);
      if (i.p) (PLATFORM_TIPS[i.id] || []).forEach(t => lines.push('    - ' + t));
      lines.push('');
      lines.push(textFor(i).split('\n').map(l => '    ' + l).join('\n'));
      lines.push('');
    });
    const txt = lines.join('\n');
    state.lastChecklist = txt;
    download(baseName() + '-checklist.txt', txt, 'text/plain;charset=utf-8');
  });

  // ---------- boot ----------
  const saved = loadSaved();
  if (saved.title) $('mmTitle').value = saved.title;
  if (saved.tags) $('mmTags').value = saved.tags;
  if (saved.hook) $('mmHook').value = saved.hook;
  if (saved.names) state.names = saved.names;
  if (saved.schedule) state.schedule = saved.schedule;
  if (saved.done) state.done = saved.done;
  if (saved.xPostLink) state.xPostLink = saved.xPostLink;
  if (saved.captions) { $('mmCaptions').value = saved.captions; onCaptionsChanged(); }
  if (saved.fields) {
    state.campaign = { fields: saved.fields, edited: saved.edited || {}, origin: saved.origin || 'offline', notes: {} };
    state.analysis = C.understand(campaignInput());
    renderCampaign();
  }
  updateMediaPanel();
  window.Infin8Studio = { drawCaption, showStep, fillCampaign, state, prepareMedia, transcribe, renderDistribute, loadFFmpeg, addFiles };
  const first = (location.hash || '').replace('#', '');
  showStep(STEPS.includes(first) ? first : 'upload');
})();
