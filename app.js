const source = document.getElementById('source');
const sourceCount = document.getElementById('sourceCount');
const distributeBtn = document.getElementById('distributeBtn');
const clearBtn = document.getElementById('clearBtn');
const replaceBtn = document.getElementById('replaceBtn');
const notice = document.getElementById('notice');
const noticeText = document.getElementById('noticeText');
const noticeAction = document.getElementById('noticeAction');
const results = document.getElementById('results');
const assetGrid = document.getElementById('assetGrid');
const template = document.getElementById('assetTemplate');
const timeSaved = document.getElementById('timeSaved');
const sourceUsed = document.getElementById('sourceUsed');
const staleBanner = document.getElementById('staleBanner');
const sourceLink = document.getElementById('sourceLink');
const linkError = document.getElementById('linkError');
const shareSheet = document.getElementById('shareSheet');
const briefBtn = document.getElementById('briefBtn');
const aiResponse = document.getElementById('aiResponse');
const fillBtn = document.getElementById('fillBtn');

const STORE_KEY = 'infin8-content-engine';
let currentDoc = null; // parsed source the current drafts were made from (for validation)
const MINUTES_PER_DRAFT = 5; // stated assumption, shown in the UI

const platforms = [
  { name: 'X', kind: 'x' },
  { name: 'LinkedIn', kind: 'linkedin' },
  { name: 'Instagram', kind: 'instagram' },
  { name: 'Facebook', kind: 'facebook' },
  { name: 'TikTok / Reels', kind: 'reels' },
  { name: 'Substack Note', kind: 'substack' },
  { name: 'Story', kind: 'story' },
  { name: 'CTA', kind: 'cta' }
];

// ---------- local saving (same storage key as before, so saved work carries over) ----------
function getSavedState() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
  } catch {
    return {};
  }
}
function setSavedState(patch) {
  const next = Object.assign({}, getSavedState(), patch);
  try { localStorage.setItem(STORE_KEY, JSON.stringify(next)); } catch { /* storage full or blocked */ }
  return next;
}

function fingerprint(text) {
  // small, stable hash of the source so we know when drafts are out of date
  let h = 2166136261;
  const s = String(text || '').trim();
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36) + ':' + s.length;
}

// the link is part of what the drafts were made from (empty link = same fingerprint as before this version)
function currentLink() { return Infin8Engine.cleanLink(sourceLink.value); }
function sourceFingerprint(text) {
  const link = currentLink();
  return fingerprint(String(text || '').trim() + (link ? '\n\u0000link:' + link : ''));
}

// ---------- notices / undo ----------
let noticeTimer = null;
let undoHandler = null;
function showNotice(message, actionLabel, onAction, ms = 7000) {
  noticeText.textContent = message;
  undoHandler = onAction || null;
  if (actionLabel && onAction) {
    noticeAction.textContent = actionLabel;
    noticeAction.classList.remove('hidden');
  } else {
    noticeAction.classList.add('hidden');
  }
  notice.classList.remove('hidden');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(hideNotice, ms);
}
function hideNotice() {
  notice.classList.add('hidden');
  undoHandler = null;
}
noticeAction.addEventListener('click', () => {
  const fn = undoHandler;
  hideNotice();
  if (fn) fn();
});

// ---------- source field ----------
function updateCount() {
  sourceCount.textContent = `${source.value.length.toLocaleString()} characters`;
}

function updateStale() {
  const saved = getSavedState();
  const hasResults = !results.classList.contains('hidden');
  const stale = hasResults && saved.sourceHash && saved.sourceHash !== sourceFingerprint(source.value);
  staleBanner.classList.toggle('hidden', !stale);
  document.querySelectorAll('.asset').forEach(card => card.classList.toggle('is-stale', !!stale));
  document.querySelectorAll('.asset').forEach(card => refreshStatus(card));
}

source.addEventListener('input', () => {
  updateCount();
  setSavedState({ source: source.value });
  updateStale();
});

function checkLink() {
  const raw = sourceLink.value.trim();
  const bad = !!raw && !Infin8Engine.cleanLink(raw);
  linkError.classList.toggle('hidden', !bad);
  sourceLink.classList.toggle('invalid', bad);
  return !bad;
}
sourceLink.addEventListener('input', () => {
  checkLink();
  setSavedState({ link: sourceLink.value.trim() });
  updateStale();
});

function snapshot() {
  setSavedState({ source: source.value, link: sourceLink.value, aiResponse: aiResponse.value });
  return JSON.parse(JSON.stringify(getSavedState()));
}
function restore(snap) {
  localStorage.setItem(STORE_KEY, JSON.stringify(snap));
  source.value = snap.source || '';
  sourceLink.value = snap.link || '';
  aiResponse.value = snap.aiResponse || '';
  checkLink();
  updateCount();
  if (snap.outputs && Object.keys(snap.outputs).length && snap.source) {
    renderOutputs(snap.source, true);
  } else {
    results.classList.add('hidden');
  }
  updateStale();
}

clearBtn.addEventListener('click', () => {
  const hasAnything = source.value.trim() || aiResponse.value.trim() || !results.classList.contains('hidden');
  if (!hasAnything) { source.focus(); return; }
  const snap = snapshot();
  source.value = '';
  sourceLink.value = '';
  aiResponse.value = '';
  checkLink();
  localStorage.removeItem(STORE_KEY);
  assetGrid.innerHTML = '';
  results.classList.add('hidden');
  updateCount();
  updateStale();
  showNotice('Cleared the source and all 8 drafts.', 'UNDO', () => restore(snap));
  source.focus();
});

replaceBtn.addEventListener('click', async () => {
  const before = source.value;
  const snap = snapshot();
  let pasted = '';
  try {
    if (navigator.clipboard && navigator.clipboard.readText) pasted = await navigator.clipboard.readText();
  } catch { pasted = ''; }

  if (pasted && pasted.trim()) {
    source.value = pasted;
    updateCount();
    setSavedState({ source: source.value });
    updateStale();
    showNotice(`Replaced with ${pasted.length.toLocaleString()} characters from your clipboard. Tap COPY AI BRIEF or GENERATE · OFFLINE when ready.`,
      before.trim() ? 'UNDO' : null, before.trim() ? () => restore(snap) : null);
    source.scrollTop = 0;
  } else {
    // Clipboard not available (permission / browser): empty the field so a single paste replaces it.
    source.value = '';
    updateCount();
    setSavedState({ source: '' });
    updateStale();
    source.focus();
    showNotice('Field emptied — long-press (or ⌘V / Ctrl+V) and Paste your new content.',
      before.trim() ? 'UNDO' : null, before.trim() ? () => restore(snap) : null, 10000);
  }
});

// ---------- cards ----------
function refreshStatus(card) {
  const kind = card.dataset.kind;
  const output = card.querySelector('.asset-output');
  const status = card.querySelector('.status');
  const count = card.querySelector('.asset-count');
  const limit = Infin8Engine.LIMITS[kind];
  const len = output.value.length;
  count.textContent = limit ? `${len.toLocaleString()} / ${limit.toLocaleString()} characters` : `${len.toLocaleString()} characters`;
  const review = card.querySelector('.asset-review');
  const edited = card.dataset.edited === '1';
  const ai = card.dataset.origin === 'ai';
  // READY only when the draft passes every quality check (coherence, source fidelity,
  // platform fit, limits, no private notes, no placeholders) — not just because it exists.
  const check = Infin8Engine.validate(kind, output.value, currentDoc, { edited, ai });
  let label = 'READY';
  let cls = '';
  let reasons = [];
  if (!output.value.trim()) {
    // an empty card says why (e.g. not enough source material) instead of a bare EMPTY
    reasons = check.issues.filter(i => i !== 'Empty');
    label = reasons.length ? 'NEEDS REVIEW' : 'EMPTY'; cls = 'warn';
  }
  else if (limit && len > limit) { label = 'TOO LONG'; cls = 'warn'; reasons = check.issues; }
  else if (card.classList.contains('is-stale')) { label = 'OUT OF DATE'; cls = 'warn'; }
  else if (!check.ok) { label = 'NEEDS REVIEW'; cls = 'warn'; reasons = check.issues; }
  else if (edited) { label = 'EDITED'; cls = 'edited'; }
  status.textContent = label;
  status.className = 'status' + (cls ? ' ' + cls : '');
  status.title = reasons.join('\n');
  if (review) {
    review.textContent = reasons.length ? 'Check: ' + reasons.slice(0, 3).join(' · ') + (reasons.length > 3 ? ` (+${reasons.length - 3} more)` : '') : '';
    review.classList.toggle('hidden', !reasons.length);
  }
  count.classList.toggle('over', !!(limit && len > limit));
}

function saveCurrentOutputs() {
  const outputs = {};
  const edited = {};
  document.querySelectorAll('.asset').forEach(card => {
    outputs[card.dataset.kind] = card.querySelector('.asset-output').value;
    if (card.dataset.edited === '1') edited[card.dataset.kind] = true;
  });
  setSavedState({ source: source.value, outputs, edited });
}

function hasEditedDrafts() {
  return Array.from(document.querySelectorAll('.asset')).some(c => c.dataset.edited === '1');
}

function renderOutputs(text, useSavedOutputs = false, opts) {
  opts = opts || {};
  assetGrid.innerHTML = '';
  const savedNow = getSavedState();
  const origin = opts.origin || (useSavedOutputs && savedNow.draftOrigin) || 'offline';
  let doc, outputs, notes;
  if (opts.ready) {
    doc = opts.ready.doc;
    outputs = opts.ready.outputs;
    notes = opts.ready.notes || {};
  } else {
    const generated = Infin8Engine.generateAll(text, platforms.map(p => p.kind), { link: currentLink() });
    doc = generated.doc;
    outputs = generated.outputs;
    notes = generated.notes;
  }
  currentDoc = doc;

  platforms.forEach((platform, index) => {
    const node = template.content.cloneNode(true);
    const card = node.querySelector('.asset');
    const output = node.querySelector('.asset-output');
    card.dataset.kind = platform.kind;

    node.querySelector('.asset-number').textContent = `0${index + 1}`;
    node.querySelector('.asset-title').textContent = platform.name;
    const angle = Infin8Engine.ANGLES[platform.kind];
    node.querySelector('.asset-angle').textContent = angle ? `ANGLE · ${angle.name} — ${angle.purpose}` : '';

    if (useSavedOutputs && savedNow.outputs && typeof savedNow.outputs[platform.kind] === 'string') {
      output.value = savedNow.outputs[platform.kind];
      if (savedNow.edited && savedNow.edited[platform.kind]) card.dataset.edited = '1';
      card.dataset.origin = savedNow.draftOrigin || origin;
    } else {
      // publishing standard: strong words are masked with symbols (d*mn) in every generated draft
      output.value = Infin8Media.maskProfanity(outputs[platform.kind] || '');
      card.dataset.origin = origin;
    }

    node.querySelector('.copy-btn').addEventListener('click', async e => {
      const btn = e.currentTarget;
      const old = btn.textContent;
      try {
        await navigator.clipboard.writeText(output.value);
      } catch {
        output.focus();
        output.select();
        document.execCommand && document.execCommand('copy');
      }
      btn.textContent = 'COPIED';
      btn.classList.add('copied');
      setTimeout(() => {
        btn.textContent = old;
        btn.classList.remove('copied');
      }, 1200);
    });

    node.querySelector('.edit-btn').addEventListener('click', () => {
      output.focus();
      output.setSelectionRange(output.value.length, output.value.length);
    });

    node.querySelector('.export-btn').addEventListener('click', () => {
      const blob = new Blob([output.value], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `infin8-${platform.kind}.txt`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });

    node.querySelector('.share-btn').addEventListener('click', () => openShare(platform, card));

    output.addEventListener('input', () => {
      card.dataset.edited = '1';
      refreshStatus(card);
      saveCurrentOutputs();
    });
    assetGrid.appendChild(node);
  });

  timeSaved.textContent = `~${platforms.length * MINUTES_PER_DRAFT} min`;
  const secCount = doc.sections.filter(s => s.sentences.length).length;
  const skipped = [];
  if (doc.privateNotes.length) skipped.push(`${doc.privateNotes.length} private note${doc.privateNotes.length > 1 ? 's' : ''}/instruction${doc.privateNotes.length > 1 ? 's' : ''}`);
  if (doc.rejected.length) skipped.push(`${doc.rejected.length} fragment${doc.rejected.length > 1 ? 's' : ''} or unclear line${doc.rejected.length > 1 ? 's' : ''}`);
  if (origin === 'ai') {
    const leftover = opts.leftover ? ' Some leftover text from the reply was kept for review — see the notice and NEEDS REVIEW.' : '';
    const review = Object.values(notes || {}).some(n => n.length) ? ' Some cards need a closer look — see NEEDS REVIEW.' : '';
    sourceUsed.textContent = `Cards filled from the pasted AI response${doc.title ? ` · Title: “${doc.title}”` : ''}.${doc.link ? ' Your link should appear on the platforms that support it.' : ''} Review each card before posting.${review}${leftover} Offline extraction is still available via GENERATE · OFFLINE.`;
  } else {
    sourceUsed.textContent = doc.sentences.length
      ? `Drafts pulled from ${doc.sentences.length} sentences${secCount > 1 ? ` across ${secCount} sections` : ''}${doc.title ? ` · Title: “${doc.title}”` : ''}.${skipped.length ? ` Left out: ${skipped.join(' and ')}.` : ''}${doc.link ? ' Your link is added where it fits.' : ''}${Object.values(notes || {}).some(n => n.length) ? ' Some cards need more source material — see NEEDS REVIEW.' : ''} Facts and sentences come only from your source — review before posting.`
      : '';
  }
  results.classList.remove('hidden');

  if (!useSavedOutputs) {
    setSavedState({ sourceHash: sourceFingerprint(text), draftOrigin: origin });
  } else if (!savedNow.sourceHash) {
    // older saved state (before this version): assume drafts match what was saved
    setSavedState({ sourceHash: sourceFingerprint(savedNow.source || text), draftOrigin: savedNow.draftOrigin || origin });
  }
  saveCurrentOutputs();
  updateStale();
}

distributeBtn.addEventListener('click', () => {
  const text = source.value.trim();

  if (!text) {
    source.focus();
    source.placeholder = 'Paste something first — article, post, transcript, idea, or story…';
    return;
  }

  if (!checkLink()) { sourceLink.focus(); return; }

  if (hasEditedDrafts() && !confirm('You edited some drafts. GENERATE · OFFLINE will replace all 8 with extracted drafts. Continue?')) {
    return;
  }

  renderOutputs(text, false, { origin: 'offline' });
  hideNotice();

  goStep('review');
  setTimeout(() => {
    results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 120);
});

briefBtn.addEventListener('click', async () => {
  const text = source.value.trim();
  if (!text) {
    source.focus();
    source.placeholder = 'Paste your article first, then copy the AI brief…';
    return;
  }
  if (!checkLink()) { sourceLink.focus(); return; }
  const brief = Infin8Brief.buildBrief(text, { link: currentLink() });
  const ok = await Infin8Share.copyText(brief);
  if (ok) showNotice('AI brief copied. Paste it into Grok or ChatGPT, then paste the whole reply below and tap FILL CARDS.', '', null, 9000);
  else {
    aiResponse.value = brief;
    aiResponse.focus();
    aiResponse.select();
    showNotice('Couldn’t copy automatically — the brief is selected below. Copy it, paste it into Grok or ChatGPT, then paste the reply back here.', '', null, 10000);
  }
});

// UPLOAD → REVIEW → DISTRIBUTE steps live in studio.js (loaded after this file)
function goStep(step) { if (window.Infin8Studio) window.Infin8Studio.showStep(step); }

const NOTHING_FILLED = 'Nothing was filled — no post sections were found in that reply. Paste Grok’s full reply, including every ===X=== … ===END=== section, then tap FILL CARDS.';
function fillFromPaste(raw) {
  const text = source.value.trim();
  const reply = String(raw || aiResponse.value || '').trim();
  // A reply to the clip brief (COPY AI BRIEF · CLIP) fills the multimedia campaign instead of the 8 text cards.
  if (reply && window.Infin8Studio && window.Infin8Campaign && Infin8Campaign.looksLikeCampaignResponse(reply)) {
    if (window.Infin8Studio.fillCampaign(reply)) return true;
    showNotice(NOTHING_FILLED, '', null, 15000);
    aiResponse.focus();
    return false;
  }
  if (!text) {
    source.focus();
    source.placeholder = 'Paste the original article here first, then paste the AI reply below…';
    return false;
  }
  if (!reply) {
    aiResponse.focus();
    return false;
  }
  if (!checkLink()) { sourceLink.focus(); return false; }
  if (!Infin8Brief.looksLikeResponse(reply)) {
    showNotice('That paste doesn’t look like an AI response in the expected format. Check that it includes the ===X=== … ===END=== sections, or use GENERATE · OFFLINE.');
    return false;
  }
  if (hasEditedDrafts() && !confirm('You edited some drafts. FILL CARDS will replace all 8 with the pasted AI response. Continue?')) {
    return false;
  }
  const result = Infin8Brief.applyResponse(reply, text, { link: currentLink() });
  renderOutputs(text, false, { origin: 'ai', ready: result, leftover: result.leftover });
  if (result.leftover) {
    const preview = result.leftover.length > 160 ? result.leftover.slice(0, 160).trim() + '…' : result.leftover;
    showNotice('Cards filled. Some leftover text from the reply was kept for review: “' + preview.replace(/\s+/g, ' ') + '”', '', null, 12000);
  } else {
    const flagged = platforms.filter(p => result.checks[p.kind] && !result.checks[p.kind].ok).length;
    showNotice(flagged ? ('Cards filled from the AI response. ' + flagged + ' card' + (flagged > 1 ? 's' : '') + ' need review before posting.') : 'Cards filled from the AI response. Review each one before posting.', '', null, 8000);
  }
  goStep('review');
  setTimeout(() => { results.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120);
  return true;
}

fillBtn.addEventListener('click', () => fillFromPaste(aiResponse.value));

aiResponse.addEventListener('paste', () => {
  setTimeout(() => {
    if (Infin8Brief.looksLikeResponse(aiResponse.value)) fillFromPaste(aiResponse.value);
  }, 0);
});

source.addEventListener('paste', e => {
  const clip = e.clipboardData && e.clipboardData.getData('text');
  if (!clip || !Infin8Brief.looksLikeResponse(clip)) return;
  e.preventDefault();
  aiResponse.value = clip;
  showNotice('That looks like an AI response, not an article. It’s in the paste box — tap FILL CARDS, or it will fill automatically.', '', null, 8000);
  aiResponse.focus();
  if (source.value.trim() || (window.Infin8Campaign && Infin8Campaign.looksLikeCampaignResponse(clip))) fillFromPaste(clip);
});

aiResponse.addEventListener('input', () => {
  setSavedState({ aiResponse: aiResponse.value });
});

// ---------- share sheet (ported from the iNFiN8 Puzzle share panel) ----------
const shareTitle = document.getElementById('shareTitle');
const shareClose = document.getElementById('shareClose');
const shareWarn = document.getElementById('shareWarn');
const sharePreview = document.getElementById('sharePreview');
const shareActions = document.getElementById('shareActions');
const shareStatus = document.getElementById('shareStatus');
const shareHints = document.getElementById('shareHints');
const shareManual = document.getElementById('shareManual');
let shareReturnFocus = null;
let prevOverflow = '';

function shareSay(msg) { shareStatus.textContent = msg; }
function showManual(text) {
  shareManual.value = text;
  shareManual.classList.remove('hidden');
  shareManual.focus();
  shareManual.select();
}
function closeShare() {
  if (shareSheet.classList.contains('hidden')) return;
  shareSheet.classList.add('hidden');
  document.body.style.overflow = prevOverflow;
  if (shareReturnFocus) shareReturnFocus.focus();
}
shareClose.addEventListener('click', closeShare);
shareSheet.addEventListener('click', e => { if (e.target === shareSheet) closeShare(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeShare(); });

function openShare(platform, card) {
  openShareFor({
    kind: platform.kind,
    name: platform.name,
    text: card.querySelector('.asset-output').value.trim(),
    status: card.querySelector('.status').textContent,
    review: card.querySelector('.asset-review').textContent,
    returnFocus: card.querySelector('.share-btn')
  });
}

/** The share sheet for any draft: one of the 8 cards, or a multimedia campaign field (studio.js). Never posts. */
function openShareFor(o) {
  const platform = { kind: o.kind, name: o.name };
  const text = Infin8Media.maskProfanity(String(o.text || '').trim());
  const status = o.status || 'READY';
  const review = o.review || '';
  shareReturnFocus = o.returnFocus || null;
  shareTitle.textContent = `Share · ${platform.name}`;
  sharePreview.textContent = text || 'This draft is empty.';
  shareWarn.textContent = (status === 'READY' || status === 'EDITED') ? '' : `This draft is ${status}.${review ? ' ' + review : ''}`;
  shareWarn.classList.toggle('hidden', !shareWarn.textContent);
  shareActions.innerHTML = '';
  shareHints.innerHTML = '';
  shareManual.classList.add('hidden');
  shareSay('');

  const options = Infin8Share.shareOptions(platform.kind, text, { link: o.link !== undefined ? o.link : currentLink(), title: o.title || (currentDoc && currentDoc.title) || 'iNFiN8', replyTo: o.replyTo || '' });
  if (text && Infin8Share.canNativeShare()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'in8-share-native';
    b.textContent = 'Share…';
    b.addEventListener('click', async () => {
      const r = await Infin8Share.nativeShare(platform.name, text);
      if (r === 'shared') closeShare();
      else if (r === 'failed') shareSay('Your phone’s share menu didn’t open. Use Copy instead.');
    });
    shareActions.appendChild(b);
  }
  const hints = new Set();
  options.forEach(o => {
    let el;
    if (o.disabled) {
      el = document.createElement('button');
      el.type = 'button';
      el.disabled = true;
      el.title = o.reason;
      hints.add(o.reason);
    } else {
      el = document.createElement('a');
      el.href = o.href;
      if (/^https?:/.test(o.href)) { el.target = '_blank'; el.rel = 'noopener noreferrer'; }
      el.addEventListener('click', () => {
        if (!o.copyFirst) { shareSay(`Opened ${o.label} with your text. Nothing is posted until you tap Post there.`); return; }
        // copy in the same tap, then the link opens the app/site
        Infin8Share.copyText(text).then(ok => {
          if (ok) shareSay(`Copied — paste it into ${o.label} if the box is empty.`);
          else { shareSay('Couldn’t copy automatically — select the text below and copy it, then paste it in.'); showManual(text); }
        });
      });
      hints.add(`${o.label}: ${o.hint}`);
    }
    el.className = 'in8-share-net';
    el.dataset.target = o.id;
    el.textContent = o.label;
    shareActions.appendChild(el);
  });
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'in8-share-copy';
  copy.textContent = 'Copy text';
  copy.disabled = !text;
  copy.addEventListener('click', async () => {
    const ok = await Infin8Share.copyText(text);
    if (ok) {
      copy.textContent = 'Copied';
      shareSay('Copied. Paste it anywhere.');
      setTimeout(() => { copy.textContent = 'Copy text'; }, 2000);
    } else {
      shareSay('Couldn’t copy automatically — select the text below and copy it.');
      showManual(text);
    }
  });
  shareActions.appendChild(copy);
  hints.forEach(h => { const li = document.createElement('li'); li.textContent = h; shareHints.appendChild(li); });

  prevOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  shareSheet.classList.remove('hidden');
  shareClose.focus();
}

// ---------- boot ----------
const initialSaved = getSavedState();
if (initialSaved.source) source.value = initialSaved.source;
if (initialSaved.link) { sourceLink.value = initialSaved.link; checkLink(); }
if (initialSaved.aiResponse) aiResponse.value = initialSaved.aiResponse;
updateCount();
if (initialSaved.source && initialSaved.source.trim() && initialSaved.outputs) {
  renderOutputs(initialSaved.source, true);
}

// shared with studio.js (multimedia UPLOAD → REVIEW → DISTRIBUTE)
window.Infin8App = { openShareFor, platforms, showNotice, currentLink, refreshStatus };
