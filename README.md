# تحلیلگر عروض فارسی · Persian Prosody Analyzer

A real-time single-page application that syllabifies Persian poetry and
identifies its classical meter (بحر عروضی).

---

## What it does

Paste any Persian مصرع, بیت, or longer passage and the app:

1. **Breaks it into هجاها** (syllables), showing each one as a labeled cell
   with its prosodic weight below:
   - `—` هجای بلند (long): CVC with short vowel, or CVV
   - `∪` هجای کوتاه (short): CV only
   - `—∪` هجای کشیده (overlong): CVVC — long vowel + coda consonant

2. **Groups syllables into ارکان** (feet) and names the بحر, e.g.:
   ```
   فاعلاتن | فعلاتن | فعلاتن | فلعن    ·    بحر: رمل مثمن محذوف   94٪
   ```

3. **Shows alternate meter candidates** ranked by confidence.

### Interactive features

| Action | Effect |
|--------|--------|
| **Click** a syllable | Cycle its weight `— → ∪ → —∪` (manual override) |
| **Right-click** a syllable | Split into two syllables, or merge with a neighbor |
| **Click** an alternate meter | Re-draw foot boundaries for that meter |

Overridden syllables are outlined in accent color; ambiguous ones use a
dashed border.

---

## How it works

```
Input text
   │
   ▼  preprocessor.ts
Tokens  (ZWNJ-aware, مصرع per line)
   │
   ▼  syllabifier.ts
Syllables  (lexicon → rule-based fallback → cross-word cluster split → pausa)
   │
   ▼  meter-matcher.ts
Meter matches  (greedy per-foot matching with زحاف scoring, top-3)
   │
   ▼  App.svelte
RTL syllable grid + meter info
```

**Lexicon** (`src/data/lexicon.json`) — ~500 pre-verified entries covering
the most common words in classical Persian poetry (حافظ، مولوی، سعدی،
فردوسی، خیام).

**Meter database** (`src/data/meters.json`) — 15 meters including رمل,
هزج, متقارب, رجز, کامل, and خفیف with their common زحاف variants.

**Rule-based fallback** — for words not in the lexicon, applies Persian
phonology rules: long-vowel detection (ا/ی/و), silent ه, واو/یاء
disambiguation, and epenthetic vowel insertion for final consonant clusters.

---

## Tech stack

| Layer | Choice |
|-------|--------|
| UI framework | [Svelte 4](https://svelte.dev) |
| Build tool | [Vite 5](https://vitejs.dev) |
| Language | TypeScript |
| Font | [Vazirmatn](https://github.com/rastikerdar/vazirmatn) via Google Fonts |
| Deployment | Cloudflare Pages (static) |

No backend, no server, no database. Everything runs in the browser.

---

## Local development

```bash
# 1. Install dependencies
npm install

# 2. Start the dev server
npm run dev
# → http://localhost:5173
```

```bash
# Build for production
npm run build

# Preview the production build locally
npm run preview
```

---

## Known limitations

- **Unrecognized words** fall back to heuristics that may be wrong; the
  dashed-border (ambiguous) highlight indicates uncertainty. Right-click to
  correct the syllabification manually.

- **Cross-word phonetics** (الف وصل elision, ادغام assimilation) are only
  partially implemented. The most common cases (final consonant cluster
  before a consonant-initial next word, ZWNJ-marked ezafe) are handled.

- **Free verse** (نیمایی / سپید) has no regular meter; the analyzer will
  produce low-confidence matches.

- **Arabic passages** embedded in Persian poems may be mis-analyzed.

---

## Contributing

The two most impactful contributions are:

1. **Lexicon expansion** — add entries to `src/data/lexicon.json` following
   the existing schema (syllables + weights + optional `finalCluster`).

2. **Meter database** — add or correct entries in `src/data/meters.json`.

Both files are plain JSON with no build step required to update them.

---

## License

MIT
