# plan: تحلیلگر عروض فارسی (Persian Prosody Analyzer)

A single-page web application that accepts Persian poetic text and produces
real-time هجابندی (syllabification) with prosodic weight annotations (-, U, -U)
and identifies the بحر (meter) and ارکان عروضی (prosodic feet).

---

## 1. What the App Does

**Input** — the user types or pastes a مصرع, بیت, or multiple بیت‌ها.

**Output — layer 1 (هجابندی):**
The text is broken into its constituent هجاها, displayed with the prosodic
weight of each syllable shown beneath it, e.g.:

```
چن   که   پر   وا   ن    ی    دل   گر   د    ش    ما   گر   دی   دن
 -    U    -    -    U    U    -    -    U    U    -    -    -    -
```

**Output — layer 2 (ارکان):**
The sequence of weights is grouped into feet and matched to a named meter:

```
فاعلاتن | فعلاتن | فعلاتن | فلعن
بحر: رمل مثمن محذوف
```

Both outputs update in real time as the user types.

---

## 2. Core Domain Knowledge

### 2.1 The Three Syllable Types (انواع هجا)

| نوع | Symbol | Structure | Example |
|-----|--------|-----------|------|
| هجای کوتاه | U | C + short vowel, no coda (CV) | که، به، ز، می (standalone) |
| هجای بلند | - | C + **short** vowel + C (CVC) **or** C + long vowel, no coda (CVV) | دل، کش، تر، دم، خر — or — دا، می، رو |
| هجای کشیده | -U | C + **long** vowel + C (CVVC) | شاه، مار، جان، دار |

> **Critical distinction:** the difference between بلند and کشیده is not just
> the presence of a coda, but whether the vowel is **short or long**:
> - دل (d-e-l): short vowel + coda → CVC → بلند (**-**)
> - شاه (š-â-h): **long** vowel + coda → CVVC → کشیده (**-U**)
>
> **دانش is not کشیده.** It is two separate بلند syllables:
> دا (dâ = CVV = **-**) + نش (neš = CVC = **-**) = **- -**
> The long vowel in دا has no coda in that syllable; the following consonants
> ن and ش belong to the next syllable's onset. Never conflate a two-syllable
> CVV + CVC sequence with a single CVVC (کشیده) syllable.

### 2.2 Prosodic Rules That Cross Word Boundaries

This is the core difficulty of the entire problem. The following phenomena
affect syllabification at the phonetic stream level, not the word level:

1. **ه‌ی غیرملفوظ (silent he):** Word-final ه is often silent in classical
   poetry; the preceding vowel may lengthen or the ه may be treated as a
   short vowel connector. In "پروانه‌ی", the ‌ه + ی becomes two short syllables
   (ن + ی = U U) rather than one.

2. **الف وصل (alef wasl / elision):** When a word begins with an unstressed
   vowel and the preceding word ends with a vowel, the initial alef is dropped
   and the syllables merge. E.g., "به اندازه" → "به‌ندازه" in recitation.

3. **ی وصل (connective ye):** Ezafe (اضافه) and the possessive ی add a short
   syllable. The ZWNJ character (U+200C, نیم‌فاصله) is the crucial marker
   here — "پروانه‌ی" vs "پروانه‌ی".

4. **تنوین and Arabic loanword endings:** Arabic words ending in ـًا, ـٍ, ـٌ
   behave differently in classical Persian vs modern poetry.

5. **ضرورت شعری (poetic license):** Poets may intentionally shorten a long
   syllable or lengthen a short one to satisfy the meter. The app must flag
   these cases rather than silently mangle the analysis.

6. **وقف (pausa):** At the end of a مصرع, the final syllable is typically
   treated as long regardless of its inherent weight.

7. **ادغام (assimilation):** Adjacent identical or similar consonants across
   word boundaries may merge.

### 2.3 The No-Diacritics Problem

Persian script omits short vowels (اعراب/حرکات). The written form "دل" does
not tell us the short vowel between د and ل — we infer it from the lexicon.
This means:

- **You cannot syllabify Persian text purely from its written form.**
- Every word requires a known or inferred phonetic transcription.
- Ambiguous cases must either be flagged for the user or resolved by a
  fallback heuristic.

This is the single hardest problem in the application.

### 2.4 Classical Meters (بحور شعری)

The app needs a database of the ~20–30 meters commonly used in Persian poetry,
each with:
- Its base pattern (e.g., فاعلاتن = - U - -)
- Its full (تام) and common cataleptic (مقطوع/محذوف/مجزوز) variants
- Common زحاف substitutions (allowable variations within a foot)

Key meters:

| بحر | رکن | Pattern |
|-----|-----|---------|
| رمل | فاعلاتن | - U - - |
| هزج | مفاعیلن | U - - - |
| متقارب | فعولن | U - - |
| مضارع | مفعول فاعلات مفاعیل فاعلن | mixed |
| خفیف | فاعلاتن مستفعلن فاعلن | mixed |
| کامل | متفاعلن | U U - - |
| رجز | مستفعلن | - - U - |
| سریع | مستفعلن مستفعلن فاعلن | mixed |
| منسرح | مستفعلن مفعولات | mixed |

زحافات (the allowed substitutions per foot, e.g., حذف، قطع، کف، شکل) must
be encoded alongside each meter so the matcher can score partial fits.

---

## 3. System Architecture

```
                          [User Input: Persian Text]
                                     │
                                     ▼
                           ┌─────────────────┐
                           │   Preprocessor  │
                           │  - Unicode NFC  │
                           │  - ZWNJ parse   │
                           │  - Tokenizer    │
                           │  - Line split   │
                           └────────┬────────┘
                                    │ tokens with boundary metadata
                                    ▼
                           ┌─────────────────┐
                           │   Phonetic      │
                           │   Resolver      │◄── Lexicon (JSON)
                           │  - Lexicon hit  │
                           │  - Rule fallback│
                           │  - Ambiguity    │
                           │    flagging     │
                           └────────┬────────┘
                                    │ phoneme sequences
                                    ▼
                           ┌─────────────────┐
                           │   Syllabifier   │
                           │  - CV structure │
                           │  - Cross-word   │
                           │    merging      │
                           │  - Pausa rule   │
                           └────────┬────────┘
                                    │ syllables with weights
                                    ▼
                           ┌─────────────────┐
                           │  Meter Matcher  │◄── Meter DB (JSON)
                           │  - Pattern build│
                           │  - Fuzzy match  │
                           │  - Rank results │
                           └────────┬────────┘
                                    │ matched meter + foot boundaries
                                    ▼
                           ┌─────────────────┐
                           │    Renderer     │
                           │  - RTL layout   │
                           │  - Syllable grid│
                           │  - Weight marks │
                           │  - Foot groups  │
                           │  - Meter name   │
                           └─────────────────┘
```

---

## 4. Module Breakdown

### Module 1: Preprocessor

**Inputs:** Raw Unicode string from textarea.  
**Outputs:** Array of `Line` objects, each containing an array of `Token` objects.

Responsibilities:
- Normalize to NFC (canonical composed form)
- Detect and preserve ZWNJ (U+200C) — this is meaningful for morphology
- Detect ZWJ (U+200D) — rare, but should not break tokenization
- Strip punctuation that has no prosodic value (،، ؟، !, …)
- Preserve punctuation that marks مصرع boundaries
- Split on newlines → one line = one مصرع; two مصرع‌ها = one بیت
- Handle diacritics if present (فتحه، کسره، ضمه، تشدید، مد) — these are rare
  in input but must not be discarded; they are gold if present

Each `Token` carries: `{text, startsWithVowel, endsWithVowel, hasZWNJ, position}`

### Module 2: Phonetic Resolver

**Inputs:** Token stream.  
**Outputs:** Same tokens, each annotated with a phoneme sequence.

This is the most complex module. It works in layers:

**Layer A — Lexicon lookup:**
A curated JSON dictionary of the most common words in classical Persian poetry
(target: 2,000–5,000 entries at launch, expandable). Each entry maps the
written form to a phonetic string in a simple internal notation, e.g.:

```json
{
  "دل":    "del",
  "شاه":   "šâh",
  "پروانه": "parvâne",
  "گردیدن": "gardidan"
}
```

Variants (plural, conjugated, suffixed) are either stored separately or
generated by a small morphological rule engine.

**Layer B — Rule-based fallback:**
For words not in the lexicon, apply Persian phonology rules:
- Alef (ا) at word start without written hamza = short /a/ or elided
- Alef in medial/final position = long /â/
- واو = long /u/ (or /o/ in modern) or consonant /v/ — context determines
- یاء = long /i/ (or /e/ in modern) or consonant /y/ — context determines
- ه at word end = usually silent; preceding vowel retains its length
- تشدید (shadda) = geminate consonant — closes previous syllable
- Default short vowels assigned by position heuristics

**Layer C — Cross-word phonetics:**
After individual tokens are resolved, apply junction rules:
- Elision: if token[n] ends in vowel and token[n+1] starts with alef-wasl,
  merge the final vowel with the first real consonant of token[n+1]
- Ezafe propagation: ZWNJ + ی between tokens creates one extra short syllable
  attached to the left token

**Layer D — Ambiguity flagging:**
Where the rule engine cannot determine a vowel with confidence, tag the
syllable as `{ambiguous: true}` so the UI can highlight it and allow user
override.

### Module 3: Syllabifier

**Inputs:** Phoneme sequences per token, cross-word junction metadata.  
**Outputs:** Flat array of `Syllable` objects for each line.

Persian syllable structure: **(C)(C)V(C)**  
(onset is almost always a single consonant; codas are at most one consonant in
classical style; initial vowels in practice always have a glottal stop onset)

Algorithm:
1. Iterate the phoneme sequence character by character
2. Each syllable begins at a consonant (or glottal stop for initial vowels)
3. Ends at the last consonant before the next vowel, or at line end
4. Apply pausa rule: if this is the last syllable of a مصرع, mark it long
   regardless of inherent structure

Each `Syllable`: `{text, phonemes, weight: '-' | 'U' | '-U', ambiguous, sourceToken, position}`

### Module 4: Meter Matcher

**Inputs:** Array of `Syllable` weight strings per line, e.g., `"- U - - U U - - U U - - - -"`  
**Outputs:** Ranked list of `{meterName, arkan, confidence, footBoundaries}`

Algorithm:
1. Build a weight string from the syllables of the مصرع
2. For each meter in the database, generate all valid variants (with زحاف)
3. Compute a match score (e.g., edit distance on the - / U string, penalizing
   substitutions that are not valid زحاف)
4. Return top 3 candidates with confidence scores
5. If both مصرع‌ها of a بیت are present, require them to agree on meter
   (increases confidence significantly)

Meter database schema:
```json
{
  "رمل مثمن سالم": {
    "arkan": ["فاعلاتن", "فاعلاتن", "فاعلاتن", "فاعلاتن"],
    "pattern": "- U - -  - U - -  - U - -  - U - -",
    "variants": [
      { "name": "رمل مثمن محذوف", "pattern": "- U - -  - U - -  - U - -  U - -" },
      { "name": "رمل مسدس محذوف", "pattern": "- U - -  - U - -  U - -" }
    ],
    "zehafat": {
      "فاعلاتن": ["فعلاتن", "فاعلات", "فعلات"]
    }
  }
}
```

### Module 5: Renderer

**Inputs:** Syllable array with weights + meter match result.  
**Outputs:** DOM updates.

Layout strategy for the syllable grid (RTL):

```
┌──────────────────────────────────────────────────────────────────┐
│  Word:     چونکه          پروانه‌ی          دل                   │
│            ┌───┬───┐    ┌───┬───┬───┬───┐  ┌───┐                │
│  هجا:      │چن │که │    │پر │وا │ن  │ی  │  │دل │  ...           │
│            ├───┼───┤    ├───┼───┼───┼───┤  ├───┤                │
│  وزن:      │ - │ U │    │ - │ - │ U │ U │  │ - │  ...           │
│            └───┴───┘    └───┴───┴───┴───┘  └───┘                │
├──────────────────────────────────────────────────────────────────┤
│  ارکان:   فاعلاتن    │    فعلاتن    │   فعلاتن   │   فلعن       │
│  بحر:     رمل مثمن محذوف                                        │
└──────────────────────────────────────────────────────────────────┘
```

Interaction design:
- **Click a syllable** → cycle through U / - / -U (manual override)
- **Hover a syllable** → tooltip explains why it was classified that way
  (e.g., "CVC structure → بلند" or "cross-word elision applied")
- **Ambiguous syllables** highlighted with a distinct color / dashed border
- **Foot boundaries** shown as vertical dividers in the weight row
- **Multiple meter candidates** shown as tabs below; clicking one re-draws the
  foot boundaries to match that reading

---

## 5. UI Design

### Layout

```
┌────────────────────────────────────────────────────────────┐
│  ⬡  تحلیلگر عروض فارسی                             [?] │
├────────────────────────────────────────────────────────────┤
│                                                            │
│  ┌──────────────────────────────────────────────────────┐  │
│  │  چونکه پروانه‌ی دل گرد شما گردیدن                   │  │
│  │                                                      │  │
│  └──────────────────────────────────────────────────────┘  │
│                                                            │
│  ──────────────────────────────────────────────────────── │
│                                                            │
│  هجابندی:                                                  │
│                                                            │
│  [چن][-] [که][U] [پر][-] [وا][-] [ن][U] [ی][U] ...      │
│                                                            │
│  ──────────────────────────────────────────────────────── │
│                                                            │
│  ارکان عروضی:                                              │
│  فاعلاتن │ فعلاتن │ فعلاتن │ فلعن                        │
│  بحر: رمل مثمن محذوف                    اطمینان: ۹۴٪      │
│                                                            │
│  احتمال‌های دیگر:  رمل مسدس محذوف (۶۱٪)                  │
└────────────────────────────────────────────────────────────┘
```

### Visual Conventions
- Long syllable (-): dark/filled cell background
- Short syllable (U): light/empty cell background
- Overlong syllable (-U): striped or dual-tone cell
- Ambiguous syllable: yellow/amber highlight with dashed border
- Foot boundary: heavier vertical line between syllable cells
- RTL: entire UI is RTL; the syllable strip runs right-to-left

---

## 6. Technology Stack

| Concern | Choice | Reason |
|---------|--------|--------|
| Language | TypeScript | Type safety for complex domain objects |
| UI framework | Svelte | Reactive by default, minimal overhead, no VDOM |
| Styling | Plain CSS + CSS variables | RTL support, full control, no dependency |
| Build | Vite | Fast, simple, works with Svelte + TS |
| Lexicon | Bundled JSON | No server required, instant lookup |
| Meter DB | Bundled JSON | Same rationale |
| Testing | Vitest | Works with Vite, fast unit tests |
| Deployment | Static HTML/JS/CSS | GitHub Pages / Netlify / any CDN |

No backend required. The entire application runs in the browser.

---

## 7. Data Files

### `lexicon.json`
```
{
  "word (written form)": {
    "phonetic": "CV-notation string",
    "syllables": ["syl1", "syl2", ...],
    "weights": ["-", "U", ...]
  },
  ...
}
```

Target: 2,000 entries at v1, covering the most frequent words in:
- دیوان حافظ
- گلستان/بوستان سعدی
- مثنوی معنوی
- شاهنامه فردوسی
- اشعار خیام

### `meters.json`
Full schema described in Module 4 above.
Target: 25 base meters × ~4 common variants each = ~100 patterns at v1.

---

## 8. Implementation Phases

### Phase 0 — Scaffolding (Day 1)
- Vite + Svelte + TypeScript project setup
- RTL CSS baseline
- Textarea input component with debounced reactive updates
- Define all TypeScript interfaces: `Token`, `Syllable`, `Foot`, `MeterMatch`

### Phase 1 — Preprocessor + Basic Syllabifier (Days 2–4)
- Unicode normalizer
- ZWNJ-aware tokenizer
- Naive syllabifier (ignores cross-word effects, no phonetic resolution)
- Simple weight rules for obvious cases (alef = long, ه‌ی = U U, etc.)
- Display the syllable grid (even if weights are wrong at this stage)

### Phase 2 — Lexicon + Phonetic Resolver (Days 5–10)
- Lexicon data entry (start with 500 highest-frequency words)
- Lexicon lookup integration into the resolver
- Rule-based fallback for unlisted words
- Ambiguity flagging and UI highlighting
- Unit tests for each rule with known correct examples

### Phase 3 — Cross-word Phonetics (Days 11–14)
- Elision (الف وصل) implementation
- Ezafe and ی وصل handling via ZWNJ detection
- Pausa rule (end of مصرع lengthening)
- Integration tests using full مصرع‌ها from classical poems

### Phase 4 — Meter Matcher (Days 15–18)
- Meter database (25 base meters)
- Pattern matching engine with زحاف scoring
- Top-3 candidate ranking
- Foot boundary overlay on the syllable grid
- Confidence percentage display

### Phase 5 — UI Polish & Manual Override (Days 19–22)
- Click-to-override syllable weight
- Hover tooltips with classification explanations
- Multiple meter candidates as tabs
- Color scheme and accessibility review
- Mobile layout

### Phase 6 — Testing & Tuning (Days 23–28)
- Test suite using 50+ known مصرع‌ها with verified analyses
- Fix systematic errors in the phonetic resolver
- Expand lexicon to 2,000 entries based on test failures
- Performance profiling (should be instant even on mobile)

---

## 9. Known Hard Problems and Mitigations

### 9.1 Unknown Words
Any word not in the lexicon falls back to heuristics that may be wrong.
**Mitigation:** Mark as ambiguous, let the user override. Log unknown words for
future lexicon expansion.

### 9.2 The واو / یاء Ambiguity
In unvoweled Persian text, و can be the long vowel /u/ or the consonant /v/,
and ی can be /i/ or /y/. Context resolves most cases but not all.
**Mitigation:** Lexicon stores resolved form; rules handle common patterns
(e.g., word-initial و before a consonant = /v/).

### 9.3 Arabic Loanwords
Classical Persian poetry is dense with Arabic words. Their internal vowels
behave differently (e.g., Arabic broken plurals, Arabic root patterns).
**Mitigation:** Tag Arabic-origin words in the lexicon with a flag; apply
Arabic phonology rules where the Persian rules fail.

### 9.4 Classical vs. Modern Pronunciation Drift
Words like "می" (wine) are read with a long /i/ classically but sometimes
differently in modern recitation.
**Mitigation:** The lexicon stores the classical phonetic form. Optionally add
a "modern pronunciation" mode later.

### 9.5 ضرورت شعری (Poetic License)
A poet may use a word in a metrically impossible position, relying on the
reader to adjust pronunciation. The app cannot detect this without first
finding the meter — but it needs the syllabification to find the meter.
**Mitigation:** Iterate: (1) syllabify with lexicon, (2) match meter, (3) if
residual mismatches exist, flag them as possible ضرورت and suggest alternate
readings.

### 9.6 Poem-Level Meter Consistency
A true بیت or قصیده has every مصرع in the same meter. Using this constraint
to cross-validate multiple lines dramatically improves confidence.
**Mitigation:** After analyzing all lines, require meter agreement and promote
candidates that appear across all lines.

---

## 10. Out of Scope for v1

- **نیمایی / سپید شعر (free verse):** No regular meter; no aruz analysis applies.
- **عربی متن:** Handling Arabic-language poetry (different rules).
- **Audio / TTS integration:** Playing the poem with rhythm markers.
- **PDF export:** Nice to have, not essential.
- **Server-side processing:** The app must work fully offline.
- **ML-based phonetic resolution:** Could be v2; too much infrastructure for v1.

---

## 11. Success Criteria

The v1 app is successful if it correctly identifies meter and produces
accurate هجابندی for:

- [ ] 80%+ of مصرع‌ها from دیوان حافظ (غزلیات)
- [ ] 80%+ of مصرع‌ها from مثنوی معنوی (دفتر اول)
- [ ] 80%+ of مصرع‌ها from شاهنامه (داستان رستم و سهراب)
- [ ] Instant response (< 50ms) for a single بیت
- [ ] Correct RTL rendering in Chrome, Firefox, Safari, and mobile browsers

---

## 12. Open Questions (Need Research)

1. Is there a publicly available annotated Persian poetry corpus with
   syllabification ground truth? (e.g., from دانشگاه تهران یا گنجور پروژه)

2. What is the definitive reference for زحاف rules in Persian aruz?
   (Candidate: *المعجم فی معاییر اشعار العجم* by شمس قیس رازی)

3. Should the internal phonetic notation use a custom ASCII scheme or
   a standard like IPA? (Recommendation: custom ASCII for simplicity,
   IPA as a display option)

4. Is there an existing Persian NLP library (e.g., Hazm) whose
   tokenizer and morphological analyzer can be compiled to WASM and
   embedded in the browser to help with phonetic resolution?
