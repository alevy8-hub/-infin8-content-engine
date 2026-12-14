/*
 * iNFiN8 Content Engine — media helpers (free, no network calls, no dependencies).
 *
 * Pure functions shared by the browser studio and the Node tests:
 * file classification, SRT / WebVTT parse + write, speaker labels, clean-language flags,
 * no-crop letterbox layout (ported from tools/make_exports.sh), ffmpeg arguments with the same
 * encode intent (H.264 High, yuv420p, AAC 48 kHz, +faststart), the ASS caption style
 * (ported from tools/srt_to_ass.py) and a schedule (.ics) builder in Central Time.
 *
 * Works in the browser (window.Infin8Media) and in Node (module.exports) for tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Infin8Media = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---------- files ----------
  const EXT = {
    subtitle: ['srt', 'vtt'],
    text: ['txt', 'md', 'markdown', 'text', 'rtf', 'csv', 'json', 'html', 'htm'],
    image: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'avif', 'bmp', 'tif', 'tiff'],
    audio: ['mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus', 'aif', 'aiff', 'weba'],
    video: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', '3gp', 'mpg', 'mpeg', 'qt']
  };
  function extOf(name) { const m = /\.([a-z0-9]+)$/i.exec(String(name || '')); return m ? m[1].toLowerCase() : ''; }
  /** 'subtitle' | 'text' | 'image' | 'audio' | 'video' | 'unknown' */
  function classify(file) {
    const name = (file && file.name) || '';
    const type = String((file && file.type) || '').toLowerCase();
    const ext = extOf(name);
    if (EXT.subtitle.includes(ext) || /subrip|vtt/.test(type)) return 'subtitle';
    if (type.startsWith('video/') || EXT.video.includes(ext)) return 'video';
    if (type.startsWith('audio/') || EXT.audio.includes(ext)) return 'audio';
    if (type.startsWith('image/') || EXT.image.includes(ext)) return 'image';
    if (type.startsWith('text/') || EXT.text.includes(ext)) return 'text';
    return 'unknown';
  }
  function humanSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return (n / 1024 / 1024 / 1024).toFixed(2) + ' GB';
  }
  // Practical in-browser limits (ffmpeg.wasm keeps the whole file in memory; 32-bit wasm ≈ 2 GB address space).
  const LIMITS = { warnBytes: 250 * 1024 * 1024, maxBytes: 600 * 1024 * 1024, warnSeconds: 180 };

  // ---------- time ----------
  function pad(n, w) { return String(n).padStart(w || 2, '0'); }
  function parseTime(s) {
    const m = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/.exec(String(s || '').trim());
    if (!m) return NaN;
    const ms = m[4] ? Number((m[4] + '00').slice(0, 3)) : 0;
    return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + ms / 1000;
  }
  function stamp(sec, sep) {
    sec = Math.max(0, Number(sec) || 0);
    let ms = Math.round(sec * 1000);
    const h = Math.floor(ms / 3600000); ms -= h * 3600000;
    const m = Math.floor(ms / 60000); ms -= m * 60000;
    const s = Math.floor(ms / 1000); ms -= s * 1000;
    return pad(h) + ':' + pad(m) + ':' + pad(s) + (sep || ',') + pad(ms, 3);
  }
  function clock(sec) { // 0:02.7 — for flags and labels
    sec = Math.max(0, Number(sec) || 0);
    const m = Math.floor(sec / 60);
    return m + ':' + (sec - m * 60).toFixed(1).padStart(4, '0');
  }

  // ---------- captions ----------
  // A cue: { start, end, speaker, text } — text keeps its line breaks; speaker comes from a "[Name]" first line,
  // a WebVTT <v Name> tag, or a "NAME:" prefix (only when the name is short and capitalised).
  function splitSpeaker(lines) {
    let speaker = '';
    const out = lines.slice();
    let m = /^\s*\[([^\]]{1,40})\]\s*$/.exec(out[0] || '');
    if (m) { speaker = m[1].trim(); out.shift(); }
    else if ((m = /^\s*<v(?:\.[^ >]*)?\s+([^>]{1,40})>\s*(.*)$/i.exec(out[0] || ''))) { speaker = m[1].trim(); out[0] = m[2]; }
    else if ((m = /^\s*\[([^\]]{1,40})\]\s+(.+)$/.exec(out[0] || ''))) { speaker = m[1].trim(); out[0] = m[2]; }
    else if ((m = /^\s*([A-Z][A-Za-z0-9 .'()-]{0,30}):\s+(.+)$/.exec(out[0] || '')) && !/^\d/.test(m[1]) && m[1].split(' ').length <= 4) { speaker = m[1].trim(); out[0] = m[2]; }
    const text = out.map(l => l.replace(/<\/?[a-z][^>]*>/gi, '').trim()).filter(Boolean).join('\n');
    return { speaker, text };
  }
  function normaliseNewlines(s) { return String(s || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); }
  const ARROW = /^\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)\s*-->\s*((?:\d+:)?\d{1,2}:\d{1,2}(?:[.,]\d{1,3})?)/;
  function parseCaptions(raw) {
    const text = normaliseNewlines(raw).trim();
    if (!text) return [];
    const blocks = text.replace(/^WEBVTT[^\n]*\n/, '').split(/\n\s*\n/);
    const cues = [];
    blocks.forEach(b => {
      const lines = b.split('\n');
      const i = lines.findIndex(l => ARROW.test(l));
      if (i < 0) return; // NOTE / STYLE / REGION blocks, or a stray line
      const m = ARROW.exec(lines[i]);
      const start = parseTime(m[1]);
      const end = parseTime(m[2]);
      if (!(end > start)) return;
      const body = splitSpeaker(lines.slice(i + 1));
      if (!body.text) return;
      cues.push({ start, end, speaker: body.speaker, text: body.text });
    });
    cues.sort((a, b) => a.start - b.start);
    return cues;
  }
  /** Content check that ignores the file name and MIME type (iOS often reports '' or application/octet-stream): 'vtt' (starts with WEBVTT), 'srt' (has a "00:00:01,000 --> 00:00:03,000" line) or ''. */
  function sniffCaptions(raw) {
    const t = normaliseNewlines(raw);
    if (/^WEBVTT(?:[ \t\n]|$)/.test(t)) return 'vtt';
    return looksLikeCaptions(t) ? 'srt' : '';
  }
  /** Final kind for an upload once its text is known (text only needed for 'subtitle' and 'unknown'): a real caption file becomes 'subtitle'; 'bad-captions' = named/typed like captions but isn't; 'unsupported' = unknown and not captions. */
  function resolveKind(file, text) {
    const k = classify(file);
    if (k !== 'subtitle' && k !== 'unknown') return k;
    if (sniffCaptions(text)) return 'subtitle';
    return k === 'subtitle' ? 'bad-captions' : 'unsupported';
  }
  function looksLikeCaptions(raw) { return ARROW.test(normaliseNewlines(raw).split('\n').find(l => ARROW.test(l)) || ''); }
  function cueBody(c, opts) {
    const text = opts && (opts.mask || opts.clean) ? maskProfanity(c.text) : c.text;
    return c.speaker && !(opts && opts.noSpeakers) ? '[' + c.speaker + ']\n' + text : text;
  }
  function toSRT(cues, opts) {
    return cues.map((c, i) => (i + 1) + '\n' + stamp(c.start, ',') + ' --> ' + stamp(c.end, ',') + '\n' + cueBody(c, opts)).join('\n\n') + '\n';
  }
  function toVTT(cues, opts) {
    const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return 'WEBVTT\n\n' + cues.map((c, i) => (i + 1) + '\n' + stamp(c.start, '.') + ' --> ' + stamp(c.end, '.') + '\n' +
      (c.speaker && !(opts && opts.noSpeakers) ? '<v ' + esc(c.speaker) + '>' : '') + esc(opts && (opts.mask || opts.clean) ? maskProfanity(c.text) : c.text)).join('\n\n') + '\n';
  }
  /** Plain transcript lines → cues without timings (so pasted text still feeds the copy). */
  function cuesFromPlain(raw) {
    return normaliseNewlines(raw).split('\n').map(l => l.trim()).filter(Boolean).map((l, i) => {
      const b = splitSpeaker([l]);
      return { start: NaN, end: NaN, speaker: b.speaker, text: b.text, order: i };
    }).filter(c => c.text);
  }

  // ---------- machine transcript (in-browser Whisper) → captions ----------
  /** Word chunks from a transformers.js ASR result ({ chunks: [{ text, timestamp: [s, e] }] }) → [{ text, start, end }]. */
  function wordsFromAsr(out) {
    const list = (out && out.chunks) || [];
    const words = [];
    list.forEach((c, i) => {
      const t = c.timestamp || [];
      const start = Number(t[0]);
      if (!isFinite(start)) return;
      let end = t[1] == null ? NaN : Number(t[1]);
      if (!isFinite(end) || end < start) { const nx = list[i + 1] && list[i + 1].timestamp ? Number(list[i + 1].timestamp[0]) : NaN; end = isFinite(nx) && nx > start ? nx : start + 0.4; }
      const text = String(c.text || '');
      if (text.trim()) words.push({ text, start, end });
    });
    return words;
  }
  /**
   * Group word timestamps into short caption cues. Each cue starts at its first word and ends at its last word,
   * so the exported SRT/VTT keeps the transcript's word timing. Breaks at sentence ends, pauses, or length.
   */
  function cuesFromWords(words, opts) {
    const o = Object.assign({ maxWords: 7, maxDur: 3.2, gap: 0.6, minDur: 0.5, maxEnd: Infinity }, opts || {});
    const cues = []; let cur = [];
    const flush = () => {
      if (!cur.length) return;
      const text = cur.map(w => w.text).join('').replace(/\s+/g, ' ').trim();
      if (text) cues.push({ start: +cur[0].start.toFixed(2), end: +Math.max(cur[cur.length - 1].end, cur[0].start + o.minDur).toFixed(2), speaker: '', text, words: cur.map(w => ({ text: w.text.trim(), start: w.start, end: w.end })) });
      cur = [];
    };
    words.forEach(w => {
      if (cur.length) {
        const last = cur[cur.length - 1];
        const pause = w.start - last.end > o.gap;
        const sentence = /[.?!…]["”’)]*$/.test(last.text.trim());
        const comma = /[,;:—-]$/.test(last.text.trim()) && cur.length >= 4;
        if (pause || sentence || comma || cur.length >= o.maxWords || w.end - cur[0].start > o.maxDur) flush();
      }
      cur.push(w);
    });
    flush();
    for (let i = 0; i < cues.length - 1; i++) if (cues[i].end > cues[i + 1].start) cues[i].end = cues[i + 1].start;
    cues.forEach(c => { if (c.end > o.maxEnd) c.end = +Math.max(c.start, o.maxEnd).toFixed(2); });
    return cues;
  }
  /** Segment-level fallback ({ chunks: [{ text, timestamp }] } without word timing) → cues. */
  function cuesFromSegments(out, duration) {
    const cues = ((out && out.chunks) || []).map(c => ({ start: Number(c.timestamp && c.timestamp[0]), end: c.timestamp && c.timestamp[1] != null ? Number(c.timestamp[1]) : Number(c.timestamp && c.timestamp[0]) + 2, speaker: '', text: String(c.text || '').trim() }))
      .filter(c => c.text && isFinite(c.start));
    if (!cues.length && out && out.text && String(out.text).trim()) cues.push({ start: 0, end: duration || 5, speaker: '', text: String(out.text).trim() });
    return cues;
  }
  /** File names that usually mean the edit already has on-screen captions (CapCut auto-captions, karaoke/lyric edits). */
  function hasOwnCaptionsHint(name) { return /capcut|caption|subtit|karaoke|lyric|\bcc\b/i.test(String(name || '')); }
  /** Safety net: small speech models sometimes loop one phrase ("I'm locked. I'm locked. …"). True when the output is not a real transcript. */
  function looksLooped(cues) {
    if (!cues || !cues.length) return true;
    const t = cues.map(c => String(c.text || '').toLowerCase().replace(/[^a-z0-9' ]+/g, '').trim());
    const distinct = new Set(t).size;
    if (cues.length >= 5 && distinct / cues.length < 0.35) return true;
    let run = 1;
    for (let i = 1; i < t.length; i++) { run = t[i] && t[i] === t[i - 1] ? run + 1 : 1; if (run >= 4) return true; }
    const words = t.join(' ').split(/\s+/).filter(Boolean);
    if (words.length >= 20 && new Set(words).size / words.length < 0.15) return true;
    return false;
  }
  function speakersOf(cues) {
    const seen = [];
    cues.forEach(c => { if (c.speaker && !seen.includes(c.speaker)) seen.push(c.speaker); });
    return seen;
  }
  /** "Audrey (Alexa)" → "Audrey"; DJ can rename any speaker in the UI. */
  function displayName(label) { return String(label || '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim() || String(label || ''); }
  function applyNames(cues, names) {
    if (!names) return cues;
    return cues.map(c => Object.assign({}, c, { name: c.speaker ? (names[c.speaker] || displayName(c.speaker)) : '' }));
  }
  function transcriptText(cues, names) {
    const turns = [];
    applyNames(cues, names || {}).forEach(c => {
      const name = c.name || (c.speaker ? displayName(c.speaker) : '');
      const t = c.text.replace(/\s*\n\s*/g, ' ');
      const last = turns[turns.length - 1];
      if (last && last.name === name) last.text += ' ' + t; else turns.push({ name, text: t });
    });
    return turns.map(t => (t.name ? t.name + ': ' : '') + t.text).join('\n');
  }

  // ---------- written profanity: masked everywhere it is shown (the audio is never touched) ----------
  // Publishing standard (Dec 9, 2026): every post, on-screen caption and exported .srt/.vtt masks strong words with symbols,
  // first letter kept: damn → d*mn, shit → sh*t, fuck → f*ck, ass → a**, bitch → b*tch, hell → h*ll.
  // Whole words only (so hello, class, Hellcat, assistant, shell are safe); plurals and -ing / -ed / -er forms are handled.
  // The same rule is in tools/mask_profanity.py and tools/srt_to_ass.py — tests keep the three in step.
  const GENERIC_SUFFIX = '(?:s|es|ed|ing|ings|in|er|ers|y|ty|py|ish|it|head|heads|hole|holes)?';
  const PROFANE = [
    // [stem, core (the part that gets masked), suffix pattern]
    ['goddamn', 'damn', GENERIC_SUFFIX], ['damn', 'damn', GENERIC_SUFFIX], ['dammit', 'dammit', 's?'],
    ['motherfuck', 'fuck', GENERIC_SUFFIX], ['fuck', 'fuck', GENERIC_SUFFIX],
    ['bullshit', 'shit', GENERIC_SUFFIX], ['shit', 'shit', GENERIC_SUFFIX],
    ['dumbass', 'ass', '(?:es)?'], ['jackass', 'ass', '(?:es)?'], ['smartass', 'ass', '(?:es)?'], ['badass', 'ass', '(?:es)?'], ['asshole', 'ass', 's?'], ['ass', 'ass', '(?:es|ed|y)?'],
    ['bitch', 'bitch', GENERIC_SUFFIX], ['bastard', 'bastard', 's?'], ['piss', 'piss', GENERIC_SUFFIX], ['crap', 'crap', GENERIC_SUFFIX], ['dick', 'dick', GENERIC_SUFFIX],
    ['hell', 'hell', '(?:s|ish)?']
  ].map(([stem, core, suf]) => ({ stem, core, rx: new RegExp('^' + stem + suf + '$', 'i') }));
  const PROFANITY = PROFANE.map(p => p.stem);
  /** Mask the core word: first letter kept, the first vowel after it becomes * (d*mn); with no such vowel (ass) everything after the first letter (a**). */
  function maskCore(core) {
    const i = core.slice(1).search(/[aeiouAEIOU]/);
    return i < 0 ? core[0] + '*'.repeat(core.length - 1) : core.slice(0, i + 1) + '*' + core.slice(i + 2);
  }
  function maskWord(w) {
    const lw = w.toLowerCase();
    for (const p of PROFANE) {
      if (!p.rx.test(lw)) continue;
      const at = lw.indexOf(p.core);   // the core sits after the stem prefix (god-damn, bull-shit, mother-fuck, dumb-ass)
      if (at < 0) continue;
      return w.slice(0, at) + maskCore(w.slice(at, at + p.core.length)) + w.slice(at + p.core.length);
    }
    return null;
  }
  const WORD_RX = /[A-Za-z]+/g;
  function findProfanity(text) {
    const out = [];
    String(text || '').replace(WORD_RX, w => { if (maskWord(w)) out.push(w.toLowerCase()); return w; });
    return out;
  }
  function maskProfanity(text) {
    return String(text || '').replace(WORD_RX, w => { const m = maskWord(w); return m == null ? w : m; });
  }
  function profanityInCues(cues) {
    const hits = [];
    cues.forEach(c => findProfanity(c.text).forEach(word => hits.push({ word, start: c.start, end: c.end, speaker: c.speaker })));
    return hits;
  }

  // ---------- formats + no-crop layout (ported from tools/make_exports.sh) ----------
  const BG = '#000000';
  const FORMATS = {
    '9x16': { id: '9x16', w: 1080, h: 1920, label: '9:16 · 1080×1920', use: 'TikTok · Instagram Reels · YouTube Shorts · Facebook Reel' },
    '4x5': { id: '4x5', w: 1080, h: 1350, label: '4:5 · 1080×1350', use: 'LinkedIn · Facebook feed' },
    '1x1': { id: '1x1', w: 1080, h: 1080, label: '1:1 · 1080×1080', use: 'X' }
  };
  const even = n => Math.max(2, 2 * Math.round(n / 2));
  // Caption look per frame shape (v0.8). Sizes are bold px on a 1080-wide frame; captions are at most 2 lines under the art.
  //  9:16: 72 px, right margin 120 px clears the TikTok / Reels action rail, the block ends above the bottom 20% (app UI);
  //  4:5: 64 px; 1:1: 60 px (the whole 360 px of black is used: art moves up so the caption block gets 2 lines + label).
  const CAPTION_SPECS = {
    '9x16': { size: 72, label: 44, left: 60, right: 120, gap: 40, lines: 2, safeBottom: 0.80, safeTop: 0.07, optical: 0.02, minScale: 0.72 },
    '4x5': { size: 64, label: 40, left: 60, right: 60, gap: 36, lines: 2, safeBottom: 0.94, safeTop: 0.04, optical: 0, minScale: 0.72 },
    '1x1': { size: 60, label: 36, left: 60, right: 60, gap: 28, lines: 2, safeBottom: 0.94, safeTop: 0.04, optical: 0, minScale: 0.72 }
  };
  function specKey(f) { const r = f.h / f.w; return r > 1.5 ? '9x16' : r > 1.1 ? '4x5' : '1x1'; }
  function captionBlockHeight(sp) { return Math.round(sp.label * 1.25) + sp.lines * Math.round(sp.size * 1.2); }
  /** Scale to the full width (or the full height if the art is taller than the frame) on #000.
   *  The art and the caption block under it are placed as one group, centred in the frame (9:16 sits 2% above centre, the optical centre),
   *  so the black space is shared evenly above and below instead of piling up under a floating picture. The art itself is never resized
   *  below full width, cropped or stretched. When the art is too tall to leave room, it is centred and captions fall back to a lower band. */
  function fitRect(srcW, srcH, fmt) {
    const f = typeof fmt === 'string' ? FORMATS[fmt] : fmt;
    const TW = f.w, TH = f.h;
    let w, h;
    if (srcW / srcH > TW / TH) { w = TW; h = even(TW * srcH / srcW); }
    else { h = TH; w = even(TH * srcW / srcH); }
    w = Math.min(w, TW); h = Math.min(h, TH);
    const x = Math.round((TW - w) / 2);
    const sp = CAPTION_SPECS[specKey(f)];
    const block = captionBlockHeight(sp);
    const group = h + sp.gap + block;
    let y = 2 * Math.round((TH - h) / 4), caption = null;
    if (group <= TH * (sp.safeBottom - sp.safeTop)) {
      y = (TH - group) / 2 - sp.optical * TH;
      y = Math.max(y, TH * sp.safeTop);
      y = Math.min(y, TH * sp.safeBottom - group);
      y = 2 * Math.round(y / 2);   // even rows: yuv420 chroma alignment (no 1 px drift)
      caption = { top: y + h + sp.gap, left: sp.left, right: sp.right, size: sp.size, label: sp.label, lines: sp.lines, minScale: sp.minScale };
    }
    return { w, h, x, y, TW, TH, cropped: false, coverage: (w * h) / (TW * TH), caption, groupTop: y, groupBottom: caption ? caption.top + block : y + h };
  }
  /** Where burned-in captions go: directly under the art (inside the group), otherwise the lower part of the frame. */
  function captionBand(rect) {
    if (rect.caption) return Object.assign({ align: 'top' }, rect.caption);
    const scale = rect.TW / 1080;
    const below = rect.TH - (rect.y + rect.h);
    if (below >= 170 * scale) return { top: rect.y + rect.h + Math.round(26 * scale), left: 60, right: 60, size: Math.round(46 * scale), label: Math.round(30 * scale), lines: 2, minScale: 0.72, align: 'top' };
    return { top: rect.TH - Math.round(250 * scale), left: 60, right: 60, size: Math.round(44 * scale), label: Math.round(28 * scale), lines: 2, minScale: 0.72, align: 'top' };
  }
  /** Greedy word wrap with a measuring function (px width of a string at the current font). */
  function wrapText(measure, text, maxW) {
    const out = [];
    String(text).split('\n').forEach(line => {
      let cur = '';
      line.split(/\s+/).filter(Boolean).forEach(w => {
        const t = cur ? cur + ' ' + w : w;
        if (measure(t) > maxW && cur) { out.push(cur); cur = w; } else cur = t;
      });
      if (cur) out.push(cur);
    });
    return out;
  }
  /** Largest bold size (down to minScale × size, 2 px steps) at which the text wraps into at most band.lines lines.
   *  measure(text, size) → width. Returns { size, lines, fits }. Timings are never touched. */
  function fitCaption(measure, text, maxW, band) {
    const min = Math.max(8, Math.round(band.size * (band.minScale || 0.72)));
    let size = band.size, lines = [];
    for (; size >= min; size -= 2) {
      lines = wrapText(t => measure(t, size), text, maxW);
      if (lines.length <= (band.lines || 2)) return { size, lines, fits: true };
    }
    size = min;
    return { size, lines: wrapText(t => measure(t, size), text, maxW), fits: false };
  }
  const SPEAKER_GOLD = '#D4AF37';
  const SPEAKER_WHITE = '#F2F2F2';
  function speakerColour(speaker, goldSpeaker) {
    const g = String(goldSpeaker || 'chappy').toLowerCase();
    return speaker && String(speaker).toLowerCase().startsWith(g) ? SPEAKER_GOLD : SPEAKER_WHITE;
  }

  // ---------- ffmpeg (same intent as make_exports.sh; tuned for in-browser speed) ----------
  const ENCODE = ['-c:v', 'libx264', '-profile:v', 'high', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-g', '60',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart'];
  const ENCODE_DESKTOP = ['-c:v', 'libx264', '-profile:v', 'high', '-level', '4.1', '-preset', 'slow', '-crf', '18', '-maxrate', '12M', '-bufsize', '24M',
    '-pix_fmt', 'yuv420p', '-g', '60', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart'];
  function layoutFilter(rect, fps) {
    return (fps && fps > 30 ? 'fps=30,' : '') + 'scale=' + rect.w + ':' + rect.h + ':flags=lanczos,pad=' + rect.TW + ':' + rect.TH + ':' + rect.x + ':' + rect.y + ':color=black,setsar=1';
  }
  /** ffmpeg args for one platform export.
   *  o: { input, output, rect, fps, still (image input), audio (separate audio input for a still), captions (concat list of caption PNGs), desktop } */
  function exportArgs(o) {
    const args = ['-hide_banner', '-y'];
    let n = 0;
    if (o.still) { args.push('-loop', '1', '-framerate', '30', '-i', o.input); n++; if (o.audio) { args.push('-i', o.audio); n++; } }
    else { args.push('-i', o.input); n++; }
    const capIdx = o.captions ? n : -1;
    if (o.captions) { args.push('-f', 'concat', '-safe', '0', '-i', o.captions); n++; }
    const base = layoutFilter(o.rect, o.fps);
    if (capIdx >= 0) args.push('-filter_complex', '[0:v]' + base + '[bg];[' + capIdx + ':v]format=rgba[cap];[bg][cap]overlay=0:0:eof_action=pass,format=yuv420p[v]', '-map', '[v]');
    else args.push('-filter_complex', '[0:v]' + base + ',format=yuv420p[v]', '-map', '[v]');
    const audioIdx = o.still ? (o.audio ? 1 : -1) : 0;
    if (audioIdx >= 0) args.push('-map', audioIdx + ':a?');
    const enc = o.desktop ? ENCODE_DESKTOP : ENCODE;
    // Audio already AAC → copy the stream bit for bit (no re-encode, nothing altered); anything else is encoded to AAC 48 kHz
    if (o.copyAudio && audioIdx >= 0) { for (let k = 0; k < enc.length; k++) { if (enc[k] === '-c:a') { k++; continue; } if (enc[k] === '-b:a' || enc[k] === '-ar') { k++; continue; } args.push(enc[k]); } args.push('-c:a', 'copy'); }
    else args.push.apply(args, enc);
    if (o.still) { args.push('-tune', 'stillimage'); if (o.audio) args.push('-shortest'); if (o.duration || !o.audio) args.push('-t', String(o.duration || 10)); }
    args.push(o.output);
    return args;
  }
  function coverArgs(input, t, output) { return ['-hide_banner', '-y', '-ss', String(Math.max(0, t || 0)), '-i', input, '-frames:v', '1', '-q:v', '2', output]; }
  /** ffmpeg concat list that shows each caption PNG for its cue and a blank PNG in between. */
  function captionConcat(cues, files, blank, total) {
    const lines = ['ffconcat version 1.0'];
    let t = 0;
    const timed = cues.map((c, i) => ({ c, f: files[i] })).filter(x => isFinite(x.c.start) && isFinite(x.c.end));
    timed.forEach(({ c, f }) => {
      if (c.start > t + 0.001) { lines.push('file ' + blank, 'duration ' + (c.start - t).toFixed(3)); t = c.start; }
      const end = Math.max(c.end, t + 0.04);
      lines.push('file ' + f, 'duration ' + (end - t).toFixed(3)); t = end;
    });
    const tail = Math.max(0.5, (total || t) - t + 0.5);
    lines.push('file ' + blank, 'duration ' + tail.toFixed(3), 'file ' + blank);
    return lines.join('\n') + '\n';
  }
  /** Parse ffmpeg's "-i" banner (we read it from the log in the browser). */
  function probeFromLog(log) {
    const s = String(log || '');
    const d = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s);
    const v = /Stream[^\n]*Video:\s*([a-z0-9_]+)[^\n]*?,\s*(\d{2,5})x(\d{2,5})/i.exec(s);
    const fps = /Stream[^\n]*Video:[^\n]*?,\s*(\d+(?:\.\d+)?)\s*fps/i.exec(s);
    const rot = /rotate\s*:\s*(-?\d+)|rotation of (-?\d+(?:\.\d+)?)/i.exec(s);
    const a = /Stream[^\n]*Audio:\s*([a-z0-9_]+)[^\n]*?(\d{4,6})\s*Hz/i.exec(s);
    let w = v ? Number(v[2]) : 0, h = v ? Number(v[3]) : 0;
    const r = rot ? Math.abs(Number(rot[1] || rot[2])) % 180 : 0;
    if (r === 90) { const t = w; w = h; h = t; }
    return { duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0, vcodec: v ? v[1].toLowerCase() : '', width: w, height: h,
      fps: fps ? Number(fps[1]) : 0, acodec: a ? a[1].toLowerCase() : '', sampleRate: a ? Number(a[2]) : 0 };
  }

  // ---------- ASS caption style (port of tools/srt_to_ass.py, 1080×1920: 72 px bold, block starts at y=1188 under the art, right margin 120 for the app rail) ----------
  function assTime(sec) { const s = stamp(sec, '.'); return String(Number(s.slice(0, 2))) + s.slice(2, 8) + '.' + s.slice(9, 11); }
  function toASS(cues, goldSpeaker, opts) {
    const hdr = ['[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 1080', 'PlayResY: 1920', 'WrapStyle: 2', 'ScaledBorderAndShadow: yes', '',
      '[V4+ Styles]',
      'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding',
      'Style: Chappy,Inter,72,&H0037AFD4,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,6,1,8,60,120,1188,1',
      'Style: Other,Inter,72,&H00F2F2F2,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,6,1,8,60,120,1188,1', '',
      '[Events]', 'Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text'];
    const ev = cues.filter(c => isFinite(c.start)).map(c => {
      const style = speakerColour(c.speaker, goldSpeaker) === SPEAKER_GOLD ? 'Chappy' : 'Other';
      const body = (opts && opts.mask ? maskProfanity(c.text) : c.text).split('\n').join('\\N');
      const txt = (c.speaker ? '{\\fs44\\b1}' + c.speaker + '{\\fs72\\b1}\\N' : '') + body;
      return 'Dialogue: 0,' + assTime(c.start) + ',' + assTime(c.end) + ',' + style + ',,0,0,0,,' + txt;
    });
    return hdr.concat(ev).join('\n') + '\n';
  }

  // ---------- schedule (.ics, America/Chicago) ----------
  const TZ = 'America/Chicago';
  const VTIMEZONE = ['BEGIN:VTIMEZONE', 'TZID:America/Chicago', 'X-LIC-LOCATION:America/Chicago',
    'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0600', 'TZOFFSETTO:-0500', 'TZNAME:CDT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
    'BEGIN:STANDARD', 'TZOFFSETFROM:-0500', 'TZOFFSETTO:-0600', 'TZNAME:CST', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
    'END:VTIMEZONE'];
  function icsEscape(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
  function fold(line) { // RFC 5545: 75 octets per line
    const bytes = s => (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : Buffer.byteLength(s));
    if (bytes(line) <= 75) return line;
    const out = []; let cur = '';
    for (const ch of Array.from(line)) {
      if (bytes(cur + ch) > (out.length ? 74 : 75)) { out.push(cur); cur = ch; } else cur += ch;
    }
    out.push(cur);
    return out.join('\r\n ');
  }
  /** "2026-12-10T12:00" (a wall-clock time in Central Time) → "20261210T120000" */
  function icsLocal(dt) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(dt || ''));
    return m ? m[1] + m[2] + m[3] + 'T' + m[4] + m[5] + '00' : '';
  }
  function addMinutes(dt, min) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(dt);
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) + min * 60000);
    return d.toISOString().slice(0, 16);
  }
  function buildICS(events, opts) {
    opts = opts || {};
    const now = (opts.now || new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//iNFiN8//Content Engine//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:iNFiN8 posting plan', 'X-WR-TIMEZONE:' + TZ].concat(VTIMEZONE);
    events.filter(e => icsLocal(e.when)).forEach((e, i) => {
      const start = icsLocal(e.when);
      const end = icsLocal(addMinutes(e.when, e.minutes || 15));
      lines.push('BEGIN:VEVENT', 'UID:' + (e.uid || ('infin8-' + start + '-' + i + '@content-engine')), 'DTSTAMP:' + now,
        'DTSTART;TZID=' + TZ + ':' + start, 'DTEND;TZID=' + TZ + ':' + end, 'SUMMARY:' + icsEscape(e.title), 'DESCRIPTION:' + icsEscape(e.description || ''),
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsEscape(e.title), 'TRIGGER:-PT10M', 'END:VALARM', 'END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return lines.map(fold).join('\r\n') + '\r\n';
  }
  /** Today's date in Central Time as YYYY-MM-DD (the box and DJ both run on CT). */
  function todayIn(tz, now) {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz || TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now || new Date());
    const g = t => p.find(x => x.type === t).value;
    return g('year') + '-' + g('month') + '-' + g('day');
  }
  function addDays(ymd, n) {
    const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
  }
  function prettyWhen(dt) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(dt || ''));
    if (!m) return '';
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    const day = d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
    let h = +m[4]; const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
    return day + ', ' + h + ':' + m[5] + ' ' + ap + ' CT';
  }

  function safeName(s) { return String(s || 'infin8').toLowerCase().replace(/\.[a-z0-9]+$/i, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'infin8'; }

  return { EXT, extOf, classify, humanSize, LIMITS, parseTime, stamp, clock, parseCaptions, looksLikeCaptions, sniffCaptions, resolveKind, toSRT, toVTT, cuesFromPlain,
    wordsFromAsr, cuesFromWords, cuesFromSegments, looksLooped, hasOwnCaptionsHint,
    speakersOf, displayName, applyNames, transcriptText, PROFANITY, findProfanity, maskProfanity, profanityInCues, BG, FORMATS, CAPTION_SPECS, fitRect, captionBand, wrapText, fitCaption,
    SPEAKER_GOLD, SPEAKER_WHITE, speakerColour, ENCODE, ENCODE_DESKTOP, layoutFilter, exportArgs, coverArgs, captionConcat, probeFromLog, toASS,
    TZ, buildICS, icsLocal, addMinutes, todayIn, addDays, prettyWhen, safeName };
});
