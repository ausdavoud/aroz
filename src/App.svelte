<script lang="ts">
  import { analyze } from './lib/analyzer';
  import { matchMeters } from './lib/meter-matcher';
  import { syllabifyWord } from './lib/syllabifier';
  import type { AnalysisResult, LineAnalysis, Weight, MeterDef, Syllable } from './lib/types';
  import lexiconRaw from './data/lexicon.json';
  import metersRaw from './data/meters.json';

  const lexicon = lexiconRaw as Record<string, { syllables: string[]; weights: Weight[]; finalCluster?: boolean }>;
  const meters  = metersRaw as MeterDef[];

  // ── Core state ────────────────────────────────────────────────────────────
  let inputText   = '';
  let result: AnalysisResult | null = null;
  let activeMeter: number[] = [];
  let debounceTimer: ReturnType<typeof setTimeout>;

  const EXAMPLE = 'چونکه پروانه‌ی دل گرد شما گردیدن';

  function handleInput() {
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(runAnalysis, 250);
  }

  function runAnalysis() {
    const t = inputText.trim();
    if (!t) { result = null; return; }
    result = analyze(t, lexicon, meters);
    activeMeter = result.lines.map(() => 0);
    closeCtx();
  }

  function loadExample() { inputText = EXAMPLE; runAnalysis(); }

  // ── Weight cycling (left-click) ───────────────────────────────────────────
  const WEIGHT_CYCLE: Weight[] = ['-', 'U', '-U'];

  function cycleSyllable(lineIdx: number, sylIdx: number) {
    if (!result) return;
    const la = result.lines[lineIdx];
    const syl = la.syllables[sylIdx];
    const next = (WEIGHT_CYCLE.indexOf(syl.weight) + 1) % WEIGHT_CYCLE.length;
    la.syllables[sylIdx] = { ...syl, weight: WEIGHT_CYCLE[next], overridden: true,
      reason: syl.reason + ' → overridden' };
    reMatchLine(lineIdx);
  }

  function reMatchLine(lineIdx: number) {
    if (!result) return;
    const la = result.lines[lineIdx];
    la.meterMatches = matchMeters(la.syllables.map(s => s.weight), meters);
    activeMeter[lineIdx] = 0;
    result = { ...result };
  }

  // ── Context-menu state ────────────────────────────────────────────────────
  interface Ctx {
    visible: boolean;
    x: number; y: number;
    lineIdx: number; sylIdx: number;
  }
  let ctx: Ctx = { visible: false, x: 0, y: 0, lineIdx: 0, sylIdx: 0 };

  function openCtx(e: MouseEvent, lineIdx: number, sylIdx: number) {
    e.preventDefault();
    e.stopPropagation();
    // Keep menu inside viewport
    const mx = Math.min(e.clientX, window.innerWidth  - 210);
    const my = Math.min(e.clientY, window.innerHeight - 220);
    ctx = { visible: true, x: mx, y: my, lineIdx, sylIdx };
  }

  function closeCtx() { ctx = { ...ctx, visible: false }; }

  // ── Split helpers ─────────────────────────────────────────────────────────

  /**
   * Returns all possible split positions for a syllable's text.
   * For -U (کشیده) syllables, the semantic split (last consonant = U) is listed first.
   */
  function splitOptions(syl: Syllable): Array<{ left: string; lw: Weight; right: string; rw: Weight }> {
    const chars = [...syl.text];
    if (chars.length < 2) return [];

    const opts: Array<{ left: string; lw: Weight; right: string; rw: Weight }> = [];

    // For کشیده (-U): natural split = (all-but-last = بلند) + (last-char = کوتاه)
    if (syl.weight === '-U') {
      opts.push({
        left:  chars.slice(0, -1).join(''),  lw: '-',
        right: chars[chars.length - 1],      rw: 'U',
      });
    }

    // All character-boundary splits (skip duplicate of natural split above)
    for (let i = 1; i < chars.length; i++) {
      const left  = chars.slice(0, i).join('');
      const right = chars.slice(i).join('');
      const isDup = syl.weight === '-U'
        && right === chars[chars.length - 1]
        && left  === chars.slice(0, -1).join('');
      if (!isDup) {
        opts.push({ left, lw: '-', right, rw: i === chars.length - 1 ? 'U' : '-' });
      }
    }
    return opts;
  }

  function doSplit(left: string, lw: Weight, right: string, rw: Weight) {
    if (!result) return;
    const { lineIdx, sylIdx } = ctx;
    const la  = result.lines[lineIdx];
    const syl = la.syllables[sylIdx];
    la.syllables = [
      ...la.syllables.slice(0, sylIdx),
      { ...syl, text: left,  weight: lw, ambiguous: true, overridden: true,
        reason: `split → ${left}|${right}` },
      { ...syl, text: right, weight: rw, ambiguous: true, overridden: true,
        reason: `split → ${left}|${right}` },
      ...la.syllables.slice(sylIdx + 1),
    ];
    reMatchLine(lineIdx);
    closeCtx();
  }

  // ── Merge helpers ─────────────────────────────────────────────────────────

  function doMerge(direction: 'next' | 'prev') {
    if (!result) return;
    const { lineIdx, sylIdx } = ctx;
    const la = result.lines[lineIdx];
    const otherIdx = direction === 'next' ? sylIdx + 1 : sylIdx - 1;
    if (otherIdx < 0 || otherIdx >= la.syllables.length) return;

    const [iA, iB] = sylIdx < otherIdx ? [sylIdx, otherIdx] : [otherIdx, sylIdx];
    const sylA = la.syllables[iA];
    const sylB = la.syllables[iB];
    const mergedText = sylA.text + sylB.text;

    // Re-analyse to get the correct weight of the combined characters
    const reAnalysed = syllabifyWord(mergedText);
    const mergedWeight: Weight = reAnalysed.length === 1
      ? reAnalysed[0].weight
      : (sylA.weight === '-' || sylB.weight === '-' ? '-' : 'U');

    la.syllables = [
      ...la.syllables.slice(0, iA),
      { text: mergedText, weight: mergedWeight, ambiguous: true, overridden: true,
        reason: `merged: ${sylA.text}+${sylB.text}`, wordIndex: sylA.wordIndex },
      ...la.syllables.slice(iB + 1),
    ];
    reMatchLine(lineIdx);
    closeCtx();
  }

  // ── Foot-group construction ───────────────────────────────────────────────
  interface FootGroup {
    name:    string;
    entries: Array<{ syl: Syllable; idx: number }>;
  }

  function getFootGroups(la: LineAnalysis, mi: number): FootGroup[] {
    const match = la.meterMatches[mi];
    const syls  = la.syllables;

    if (!match || match.footBoundaries.length === 0) {
      return [{ name: '', entries: syls.map((syl, i) => ({ syl, idx: i })) }];
    }

    const groups: FootGroup[] = [];
    let start = 0;
    for (let i = 0; i < match.footBoundaries.length; i++) {
      const end = Math.min(match.footBoundaries[i], syls.length);
      if (end > start) {
        groups.push({
          name: match.arkan[i] ?? '',
          entries: syls.slice(start, end).map((syl, j) => ({ syl, idx: start + j })),
        });
        start = end;
      }
    }
    if (start < syls.length) {
      groups.push({
        name: '؟',
        entries: syls.slice(start).map((syl, j) => ({ syl, idx: start + j })),
      });
    }
    return groups;
  }

  // ── Display helpers ───────────────────────────────────────────────────────
  function wGlyph(w: Weight) {
    return w === '-' ? '—' : w === 'U' ? '∪' : '—∪';
  }
  function pct(c: number) { return Math.round(c * 100) + '٪'; }
</script>

<!-- Close context-menu on any outside click -->
<svelte:window on:click={closeCtx} on:keydown={e => e.key === 'Escape' && closeCtx()} />

<!-- ══════════════════════════════════════════════════════════════ TEMPLATE ══ -->

<div class="app" dir="rtl">

  <!-- Header -->
  <header class="app-header">
    <h1>تحلیلگر عروض فارسی</h1>
    <p class="app-sub">کلیک = تغییر وزن · کلیک‌راست = تقسیم / ادغام هجا</p>
  </header>

  <!-- Input -->
  <section class="input-section">
    <textarea
      bind:value={inputText}
      on:input={handleInput}
      placeholder="شعر یا مصرع را اینجا بنویسید…"
      dir="rtl"
      rows="3"
      spellcheck="false"
    ></textarea>
    <div class="input-row">
      <button class="btn-example" on:click={loadExample}>
        نمونه ← چونکه پروانه‌ی دل…
      </button>
    </div>
  </section>

  <!-- Results -->
  {#if result && result.lines.length > 0}
    <section class="results">
      {#each result.lines as la, lineIdx}
        {@const mi = activeMeter[lineIdx] ?? 0}
        {@const best = la.meterMatches[mi]}
        {@const groups = getFootGroups(la, mi)}

        <div class="line-result">

          <!-- Syllable strip -->
          <div class="syllable-strip">
            {#each groups as fg, fgi}
              <div class="foot-group">
                <div class="foot-label">{fg.name || '\u200B'}</div>
                <div class="foot-cells">
                  {#each fg.entries as { syl, idx }}
                    <button
                      class="syl-cell"
                      class:w-long     ={syl.weight === '-'}
                      class:w-short    ={syl.weight === 'U'}
                      class:w-overlong ={syl.weight === '-U'}
                      class:ambiguous  ={syl.ambiguous && !syl.overridden}
                      class:overridden ={syl.overridden}
                      on:click={() => cycleSyllable(lineIdx, idx)}
                      on:contextmenu={e => openCtx(e, lineIdx, idx)}
                      title="{syl.reason}&#10;(کلیک‌راست: تقسیم/ادغام)"
                    >
                      <span class="syl-text">{syl.text}</span>
                      <span class="syl-weight">{wGlyph(syl.weight)}</span>
                    </button>
                  {/each}
                </div>
              </div>
              {#if fgi < groups.length - 1}
                <div class="foot-sep"></div>
              {/if}
            {/each}
          </div>

          <!-- Meter info -->
          <div class="meter-result">
            {#if best}
              <div class="meter-primary">
                <span class="meter-arkan">{best.arkan.join(' | ')}</span>
                <span class="meter-dot">·</span>
                <span class="meter-name">بحر: {best.name}</span>
                <span class="meter-pct">{pct(best.confidence)}</span>
              </div>
              {#if la.meterMatches.length > 1}
                <div class="meter-alts">
                  <span class="alts-lbl">احتمال‌های دیگر:</span>
                  {#each la.meterMatches as m, mi2}
                    <button class="alt-btn" class:active={mi2 === mi}
                      on:click={() => { activeMeter[lineIdx] = mi2; activeMeter = [...activeMeter]; }}>
                      {m.name} ({pct(m.confidence)})
                    </button>
                  {/each}
                </div>
              {/if}
            {:else}
              <span class="no-match">بحری تشخیص داده نشد — وزن هجاها را بررسی کنید</span>
            {/if}
          </div>

        </div>
      {/each}
    </section>
  {/if}

  <!-- Legend -->
  <footer class="legend">
    <div class="legend-item"><span class="ls w-long"></span>هجای بلند (—)</div>
    <div class="legend-item"><span class="ls w-short"></span>هجای کوتاه (∪)</div>
    <div class="legend-item"><span class="ls w-overlong"></span>هجای کشیده (—∪)</div>
    <div class="legend-item"><span class="ls ambiguous"></span>ابهام</div>
    <div class="legend-item hint">کلیک‌راست روی هجا: تقسیم / ادغام</div>
  </footer>

</div>

<!-- ══════════════════════════════════════════ CONTEXT MENU (split/merge) ══ -->
{#if ctx.visible && result}
  {@const la   = result.lines[ctx.lineIdx]}
  {@const syl  = la.syllables[ctx.sylIdx]}
  {@const opts = splitOptions(syl)}
  {@const canPrev = ctx.sylIdx > 0}
  {@const canNext = ctx.sylIdx < la.syllables.length - 1}

  <div
    class="ctx-menu"
    role="menu"
    style="top:{ctx.y + 6}px; left:{ctx.x}px;"
    on:click|stopPropagation
    on:keydown|stopPropagation
    dir="rtl"
    tabindex=0
  >
    <!-- Split options -->
    {#if opts.length > 0}
      <div class="ctx-heading">تقسیم هجا «{syl.text}»:</div>
      {#each opts as opt}
        <button class="ctx-btn split-opt"
          on:click={() => doSplit(opt.left, opt.lw, opt.right, opt.rw)}>
          <span class="opt-left  w-{opt.lw === '-U' ? 'overlong' : opt.lw === '-' ? 'long' : 'short'}">{opt.left}</span>
          <span class="opt-pipe">|</span>
          <span class="opt-right w-{opt.rw === '-U' ? 'overlong' : opt.rw === '-' ? 'long' : 'short'}">{opt.right}</span>
          <span class="opt-weights">({wGlyph(opt.lw)} + {wGlyph(opt.rw)})</span>
        </button>
      {/each}
      {#if canPrev || canNext}<div class="ctx-divider"></div>{/if}
    {/if}

    <!-- Merge options -->
    {#if canPrev}
      {@const prevSyl = la.syllables[ctx.sylIdx - 1]}
      <button class="ctx-btn" on:click={() => doMerge('prev')}>
        ادغام با «{prevSyl.text}» (قبلی)
      </button>
    {/if}
    {#if canNext}
      {@const nextSyl = la.syllables[ctx.sylIdx + 1]}
      <button class="ctx-btn" on:click={() => doMerge('next')}>
        ادغام با «{nextSyl.text}» (بعدی)
      </button>
    {/if}
  </div>
{/if}

<!-- ══════════════════════════════════════════════════════════════ STYLES ══ -->
<style>
/* ── Layout ─────────────────────────────────────────────────────────────── */
.app {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  padding: 1.5rem clamp(1rem, 4vw, 3rem);
  font-family: 'Vazirmatn', 'Tahoma', sans-serif;
  direction: rtl;
}

/* ── Header ──────────────────────────────────────────────────────────────── */
.app-header { text-align: center; }
.app-header h1 {
  font-size: clamp(1.4rem, 3vw, 2rem);
  font-weight: 700;
  color: var(--color-title);
  margin: 0 0 .25rem;
}
.app-sub { font-size: .82rem; color: var(--color-muted); margin: 0; }

/* ── Input ────────────────────────────────────────────────────────────────── */
.input-section { display: flex; flex-direction: column; gap: .5rem; }
textarea {
  width: 100%; box-sizing: border-box;
  padding: .75rem 1rem;
  font-family: inherit; font-size: 1.05rem; line-height: 1.8;
  border: 2px solid var(--color-border); border-radius: .5rem;
  background: var(--color-input-bg); color: var(--color-text);
  resize: vertical; transition: border-color .2s;
}
textarea:focus { outline: none; border-color: var(--color-accent); }
.input-row { display: flex; justify-content: flex-end; }
.btn-example {
  padding: .4rem .9rem; font-family: inherit; font-size: .85rem;
  background: transparent; border: 1px solid var(--color-border);
  border-radius: .4rem; color: var(--color-muted); cursor: pointer;
  transition: background .15s, color .15s;
}
.btn-example:hover { background: var(--color-hover); color: var(--color-text); }

/* ── Results ──────────────────────────────────────────────────────────────── */
.results { display: flex; flex-direction: column; gap: 2rem; }
.line-result {
  display: flex; flex-direction: column; gap: .75rem;
  padding: 1rem 1.25rem;
  border: 1px solid var(--color-border); border-radius: .75rem;
  background: var(--color-card);
}

/* ── Syllable strip ───────────────────────────────────────────────────────────
   KEY FIX: use flex-direction: row (NOT row-reverse) inside dir="rtl".
   With direction:rtl, flex row starts from the right, so items flow right→left.
   row-reverse would flip that to left→right (LTR), which was the bug.
───────────────────────────────────────────────────────────────────────────── */
.syllable-strip {
  display: flex;
  flex-direction: row;          /* RTL handled by direction:rtl on .app */
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0 .15rem;
}

.foot-group { display: flex; flex-direction: column; align-items: center; gap: .2rem; }

.foot-label {
  font-size: .72rem; color: var(--color-accent); font-weight: 600;
  white-space: nowrap; letter-spacing: .03em; min-width: 1ch; line-height: 1;
}

.foot-cells {
  display: flex;
  flex-direction: row;          /* same fix: row in RTL = right-to-left */
  gap: 2px;
}

.foot-sep {
  width: 2px; align-self: stretch;
  background: var(--color-border); border-radius: 1px;
  margin: .5rem .2rem; opacity: .55;
}

/* ── Syllable cell ───────────────────────────────────────────────────────── */
.syl-cell {
  display: flex; flex-direction: column; align-items: center;
  justify-content: space-between;
  width: 2.4rem; min-width: 2rem; padding: .3rem .15rem;
  border-radius: .35rem; border: 1.5px solid transparent;
  cursor: pointer; font-family: inherit; gap: .25rem;
  transition: transform .1s, box-shadow .1s;
  user-select: none;
}
.syl-cell:hover  { transform: translateY(-2px); box-shadow: 0 3px 8px rgba(0,0,0,.15); }
.syl-cell:active { transform: translateY(0); }

.syl-text   { font-size: .9rem;  font-weight: 500; color: var(--color-text); line-height: 1; }
.syl-weight { font-size: .78rem; font-weight: 700; line-height: 1; }

/* Weight colours */
.w-long    { background: var(--color-long-bg);     border-color: var(--color-long-border); }
.w-long    .syl-text, .w-long    .syl-weight { color: var(--color-long-fg); }

.w-short   { background: var(--color-short-bg);    border-color: var(--color-short-border); }
.w-short   .syl-text, .w-short   .syl-weight { color: var(--color-short-fg); }

.w-overlong { background: var(--color-overlong-bg); border-color: var(--color-overlong-border); min-width: 2.8rem; }
.w-overlong .syl-text, .w-overlong .syl-weight { color: var(--color-overlong-fg); }

.ambiguous  { border-color: var(--color-ambiguous) !important; border-style: dashed !important; }
.overridden { box-shadow: 0 0 0 2px var(--color-accent); }

/* ── Meter result ─────────────────────────────────────────────────────────── */
.meter-result {
  display: flex; flex-direction: column; gap: .4rem;
  padding-top: .5rem; border-top: 1px solid var(--color-border);
}
.meter-primary { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; font-size: .92rem; }
.meter-arkan   { font-weight: 700; color: var(--color-accent); letter-spacing: .05em; }
.meter-dot     { color: var(--color-muted); }
.meter-name    { font-weight: 600; color: var(--color-text); }
.meter-pct {
  background: var(--color-accent); color: #fff;
  border-radius: 1rem; padding: .1rem .5rem; font-size: .78rem; font-weight: 700;
}
.meter-alts    { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem; font-size: .8rem; }
.alts-lbl      { color: var(--color-muted); }
.alt-btn {
  padding: .15rem .5rem; border-radius: .3rem;
  border: 1px solid var(--color-border);
  background: transparent; color: var(--color-muted);
  cursor: pointer; font-family: inherit; font-size: .78rem;
  transition: background .15s, color .15s;
}
.alt-btn:hover, .alt-btn.active {
  background: var(--color-accent); color: #fff; border-color: var(--color-accent);
}
.no-match { font-size: .88rem; color: var(--color-muted); font-style: italic; }

/* ── Legend ──────────────────────────────────────────────────────────────── */
.legend {
  display: flex; flex-wrap: wrap; gap: .6rem 1.2rem;
  justify-content: center; padding: .75rem 1rem;
  border-top: 1px solid var(--color-border);
  font-size: .8rem; color: var(--color-muted);
  margin-top: auto;
}
.legend-item { display: flex; align-items: center; gap: .4rem; }
.legend-item.hint { font-style: italic; }
.ls {
  display: inline-block; width: 1.5rem; height: 1.5rem;
  border-radius: .25rem; border: 1.5px solid transparent;
}
.ls.w-long     { background: var(--color-long-bg);     border-color: var(--color-long-border); }
.ls.w-short    { background: var(--color-short-bg);    border-color: var(--color-short-border); }
.ls.w-overlong { background: var(--color-overlong-bg); border-color: var(--color-overlong-border); }
.ls.ambiguous  { background: transparent; border-color: var(--color-ambiguous); border-style: dashed; }

/* ── Context menu ────────────────────────────────────────────────────────── */
.ctx-menu {
  position: fixed; z-index: 200;
  background: var(--color-card);
  border: 1px solid var(--color-border);
  border-radius: .55rem;
  box-shadow: 0 6px 20px rgba(0,0,0,.18);
  padding: .4rem .3rem;
  min-width: 190px;
  direction: rtl;
}

.ctx-heading {
  font-size: .72rem; font-weight: 700; color: var(--color-muted);
  padding: .2rem .6rem .15rem; letter-spacing: .03em;
}

.ctx-divider {
  height: 1px; background: var(--color-border); margin: .3rem .5rem;
}

.ctx-btn {
  display: flex; align-items: center; gap: .35rem;
  width: 100%; padding: .35rem .6rem;
  background: transparent; border: none;
  border-radius: .35rem; cursor: pointer;
  font-family: inherit; font-size: .85rem; color: var(--color-text);
  text-align: right; direction: rtl;
  transition: background .12s;
}
.ctx-btn:hover { background: var(--color-hover); }

/* Split option: show left|right parts with their weight colours */
.split-opt { justify-content: flex-start; }

.opt-left, .opt-right {
  display: inline-flex; align-items: center; justify-content: center;
  min-width: 1.5rem; padding: .1rem .3rem;
  border-radius: .25rem; font-weight: 600; font-size: .88rem;
}
.opt-left.w-long, .opt-right.w-long {
  background: var(--color-long-bg); color: var(--color-long-fg);
  border: 1px solid var(--color-long-border);
}
.opt-left.w-short, .opt-right.w-short {
  background: var(--color-short-bg); color: var(--color-short-fg);
  border: 1px solid var(--color-short-border);
}
.opt-left.w-overlong, .opt-right.w-overlong {
  background: var(--color-overlong-bg); color: var(--color-overlong-fg);
  border: 1px solid var(--color-overlong-border);
}
.opt-pipe   { color: var(--color-muted); font-size: .9rem; }
.opt-weights { font-size: .72rem; color: var(--color-muted); margin-right: auto; }
</style>
