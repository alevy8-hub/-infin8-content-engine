# iNFiN8 Content Engine — V0.4 (preview: editorial angles + share)

**Create Once. Distribute iNFiN8. ♾️**

Static app for GitHub Pages. No AI, no paid services, no API keys, no network calls.

## What it does
- Paste one source → **DISTRIBUTE ♾️** → 8 platform drafts (X, LinkedIn, Instagram, Facebook, TikTok/Reels, Substack Note, Story, CTA)
- **CLEAR ALL** (with Undo) and **REPLACE CONTENT** (pastes from clipboard, or empties the field for one paste on mobile)
- Edit, Copy, Export (.txt) each draft; everything saves locally in the browser
- Per-draft character count vs. platform limit; READY only when the draft passes quality checks, otherwise NEEDS REVIEW (with the reason); EDITED / OUT OF DATE / TOO LONG / EMPTY
- Warns before DISTRIBUTE overwrites drafts you edited; flags drafts when the source changes

## How drafting works (`engine.js`)
Extractive only — it never invents facts, numbers, titles, offers or links.
1. Separates publishable text from private notes and embedded instructions (`FROM YOUR SOURCE:`, `PRIVATE:`, `NOTE TO SELF`, `EDITOR NOTE`, `[NOTE …]`, “ignore previous instructions”, …). Those are untrusted data and never reach a draft.
2. Detects the title and section headings, list items and questions; splits sentences safely (decimals, $ amounts, e.g./U.S., URLs); removes duplicates.
3. Quality gate: drops incomplete, cut-off, mangled, self-contradicting sentences and predictions stated as certain fact.
4. Groups sentences that depend on the one before (“This is why…”) into idea units so nothing appears out of context.
5. Builds each platform from different units (main point, hook question, key points per section, takeaway) and formats per platform.
6. `validate()` decides READY vs NEEDS REVIEW (coherence, source match, numbers, hashtags, limits, placeholders, private notes, platform shape).

See `QC-REPORT.md` for what was fixed and the regression results.

The time-saved figure is a labelled rough estimate (≈5 min per hand-written draft), not a measurement.

## V0.4 (preview only)
- **Distinct editorial angle per card** (`ANGLES` in `engine.js`): X = the sharpest line · LinkedIn = the lesson · Instagram = save-worthy · Facebook = the story · TikTok/Reels = spoken explainer · Substack Note = the reflection · Story = step by step · CTA = the invitation.
- **Whole-article selection, no sharing between cards**: once a sentence is used by one card, the others can't use it — so no two cards open alike, repeat a point or ask the same question.
- **Honest flags**: if the source is too thin for a distinct card, the card says so (NEEDS REVIEW + reason) instead of recycling another card.
- **Hook, value, CTA on every card**: a reason to stop scrolling, a complete thought in DJ’s own words, and a subtle invitation (an article question or reflection, or a link invite). Each CTA is distinct. Generic bait (“Save this for later,” “Drop your answer in the comments”) is not inserted. A short framed close is used only when the article has no unused invitation and no link, and is still flagged when a card can’t get a real hook, value or CTA.
- **ORIGINAL LINK field** (optional): added to X, LinkedIn, Facebook, Substack, Story and CTA. Never invented; not added to Instagram captions or spoken scripts.
- **Brand spellings** kept exact (iNFiN8, DJ ALEVY8, Becoming iNFiN8, RESiN8, MUSiX, iNMiNiT; LiFT / MiND left as written).
- **SHARE** on every card (`share.js`, ported from the iNFiN8 Puzzle share panel): phone share menu, prefilled X / Threads / Bluesky / WhatsApp / Email, LinkedIn + Substack (copy first, then prefilled composer), Facebook (link only + copy), Instagram / TikTok / Story (copy + open). Nothing is ever posted automatically.

## Tests
`node tests/engine.test.js` and `node tests/share.test.js`
