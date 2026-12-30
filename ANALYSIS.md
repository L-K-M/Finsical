# Finsical: Verified implementation backlog

Parallel PR reconciliation is tracked in [PR-REVIEW-2026-10-03.md](PR-REVIEW-2026-10-03.md)
and [PR #423](https://github.com/L-K-M/Finsical/pull/423). Its per-PR decisions
supersede the historical awaiting-merge statuses below once the consolidation lands.

Updated 2026-10-03 against `origin/main` **57f9ae3**, version 0.8.0, plus this
pass's independent review and its nine PRs (#406–#414) against the same base,
then the W pass (four PRs #415–#418) against **c2d1c69** — see "W-pass
findings" near the end.
Entries below are remaining work, with evidence, scope and acceptance conditions.
S/M/L describe effort. Historical IDs are retained when they describe the same
behavior; C24 IDs identify the previous review's additions, C25 this pass's.

## Evidence and preservation

- [Chromium review](REVIEW-2026-10-03.md): complete findings, measurements,
  reference URLs, edition distinctions and limitations. This was `tmp.md`.
- [W-pass review](REVIEW-2026-10-03-W.md): the next session's complete
  `tmp.md` (Devin/muse-spark/space-bunny helper reports folded in),
  condensed above into "W-pass findings".
- [Earlier analysis and backlog](ANALYSIS-HISTORY.md): the previous ANALYSIS.md
  body, preserved unchanged. No earlier ideas, format research, reviews,
  refutations or completed-work records were discarded.
- [Original simulation reference](docs/ORIGINAL-SIM.md): reconstructed rules
  and deliberate differences from AquaZone.

This pass ran its own review (core sim, web UI, native shells, performance, and
a Chromium pass over the running tank with real archive.org add-ons), reproduced
its findings against the code, and shipped the fixes below as PRs #406–#414.
Its method and full evidence: see the C25 entries and the PR bodies. The queue
consolidates overlapping entries from those documents. Older proposals not
reverified here remain in the historical backlog; their old status or line
numbers are not proof against current code. Reproduce before implementing them.
No other agents' PRs were inspected in this task.

### Verified baseline

Typecheck, web build and 892 TypeScript tests passed at 57f9ae3. At d5e5410,
94 asset-tool and 100 Linux-shell tests passed. Chromium 153/Playwright 1.63
completed the archive.org starter flow and tested all five pages, six Preferences
panes, three Stats tabs, small viewports, pause, Get Info, name tags and cached
offline reload. No page exceptions occurred during starter installation.

Six-second, warmed-up measurements at 1280x900 with companion windows open:

| Scenario | rAF gap p95 / max | frame-callback CPU p95 / max |
| --- | --- | --- |
| Three fish, CRT off | 16.7 / 16.8 ms | 7.3 / 11.1 ms |
| Three fish, CRT on | 16.8 / 33.4 ms | 3.8 / 5.5 ms |
| 24 fish, CRT on | 33.3 / 33.4 ms | 5.4 / 7.3 ms |

No >50ms long tasks occurred in those warmed samples. Installing the two-resource
angels pack produced three 51ms tasks. These are **software-rendered SwiftShader
measurements**, not hardware-GPU benchmarks or proof of 60fps fish motion. The
simulation intentionally paints at 30Hz. Native shells, physical touch, speaker
quality, VoiceOver and hardware-GPU performance remain unverified locally.

## Implemented, awaiting maintainer merge

These tasks are removed from the active queue. Their PRs remain **open**, as
requested; none of this pass's application changes is on main yet. If a PR closes
unmerged, restore its task from the complete review rather than lose the finding.

| PR | Branch / head | Implemented scope | CI / completed GLM rounds |
| --- | --- | --- | --- |
| [#402](https://github.com/L-K-M/Finsical/pull/402) | `fix/atomic-sound-store` / `3a5bf34` | RT-01, B-39/B-18 cross-window sound edits: one IndexedDB transaction, commit-aware errors, real-browser regression | Green / 2, steady |
| [#403](https://github.com/L-K-M/Finsical/pull/403) | `fix/low-oxygen-care` / `7a5730a` | RT-02: low-oxygen care and explicit chlorine/oxygen-before-medicine priority | Green / 2, steady; false positives rejected |
| [#404](https://github.com/L-K-M/Finsical/pull/404) | `fix/frozen-tank-speed` / `be75834` | RT-03, F-10/F-26 UI slice: saved 0× and custom speeds display correctly, latest custom value remains selectable | Green / 2, steady |
| [#405](https://github.com/L-K-M/Finsical/pull/405) | `fix/short-help-windows` / `db7030d` | RT-04, U-27/A-05 help slice: bounded scrolling, visible-viewport fallback and mouse-gesture help | Green / 2, steady |

### This pass: independent review pass (PRs #406–#414)

Reviewed the core engine, the web UI, the three native shells and the frame
path (static + measured in Chromium against a tank stocked with real
archive.org add-ons). All nine are open for the maintainer, CI green.

| PR | Branch / head | Implemented scope | CI / completed GLM rounds |
| --- | --- | --- | --- |
| [#406](https://github.com/L-K-M/Finsical/pull/406) | `fix/view-only-tab-writes` / `8e2d917` | C25-01: the view-only (spectator) tank tab writes nothing — welcome, starter-sound backfill and drops are gated on `tankOwner` | Green / steady |
| [#407](https://github.com/L-K-M/Finsical/pull/407) | `fix/plant-chemistry` / `dc74251` | C25-02: plant chemistry restored — `Sim_Plant` runs again (`plantSize` was never assigned) | Green / steady |
| [#408](https://github.com/L-K-M/Finsical/pull/408) | `fix/disease-susceptibility` / `7dc77ac` | C25-03: contagion and shock respect a species' diseases (no incurable ARDS by spread) | Green / steady |
| [#409](https://github.com/L-K-M/Finsical/pull/409) | `fix/stomach-fill` / `8d50891` | C25-04: stomach resize keeps the eaten share; monotonic floor; clamp both ends | Green / steady |
| [#410](https://github.com/L-K-M/Finsical/pull/410) | `fix/export-anchor` / `c4494e5` | C25-05: Export Tank appends its download anchor (worked in Chromium; Firefox/Safari unverified) | Green / steady |
| [#411](https://github.com/L-K-M/Finsical/pull/411) | `fix/modal-discipline` / `9b342b1` | C25-06: the frontmost alert owns Return/Escape; drops and the drop cue stand down behind a modal | Green / steady |
| [#412](https://github.com/L-K-M/Finsical/pull/412) | `perf/frame-path-trim` / `b780038` | C25-07: name tags and the Get Info card place from the cached rect (no per-frame layout read) | Green / steady |
| [#413](https://github.com/L-K-M/Finsical/pull/413) | `fix/overview-delete-guard` / `1e2790b` | C25-08: Overview's Delete takes the same `tankGone`/modal guard as Rename (no false "Removed") | Green / steady |
| [#414](https://github.com/L-K-M/Finsical/pull/414) | `fix/getinfo-card-wrap` / `6f46bfb` | C25-09: Get Info card sized to its readings (no mid-label wrap) | Green / steady |

Proof: #402's regression first kept only 10 of 20 successful concurrent writes;
all 20 now survive, with replacement, removal/addition and abort recovery covered
in CI. #403's two initial regressions failed on the healthy verdict/priority and
now pass; both hazard hints fit the 340x330 Stats pane. #404 was reproduced with
speed 0 displaying Real time; Chromium now checks 0/0.5/1/2.5, all nine choices
with custom 7, and reload. A restored frozen aquarium also survives a month away
without changing life, water or doses. #405 originally ended at y=310 in a
240px-high viewport; About/Shortcuts now fit, scroll and close at 320x240,
568x320 and desktop sizes, with extra checks at 240px and 375px widths.

### W pass: review plus four PRs (#415–#418)

A separate review pass (helpers: Devin SWE-2 Max correctness,
muse-spark Mac OS 8 widget fidelity, space-bunny AquaZone research;
its `tmp.md` was folded into "W-pass findings" below and discarded).
Baseline at `57f9ae3`/`c2d1c69`: typecheck clean, 892 tests green,
Python 94 green, build clean, Chromium-driven.

| PR | Branch / head | Implemented scope | CI / completed GLM rounds |
| --- | --- | --- | --- |
| [#415](https://github.com/L-K-M/Finsical/pull/415) | `fix/seeded-aquarium-restore` / `1786dc0` | W-01: `Sim.restoreAquarium` rebuilds a saved aquarium on the constructor's seeded stream — a restored tank kept the `?seed=` replay pin broken because main.ts handed `fromJSON` a `Math.random` closure | Green / 1, clean |
| [#416](https://github.com/L-K-M/Finsical/pull/416) | `fix/prefs-fill-window` / `45fc407` | W-07: the Preferences panes fill the window between their top margin and the caption area, the way Overview/Stats/Add-ons do — 414 px of dead gray at 1440×900, 358 px on a phone, 235–321 px even at the designed 565×518 | Green / 1, clean |
| [#417](https://github.com/L-K-M/Finsical/pull/417) | `feat/flyback-whine` / `45654b7` | W-15: Preferences ▸ Monitor grows **Flyback whine (15.7 kHz)** — the CRT's transformer (15734 Hz fundamental + 120 Hz mains hum, ≈−44 dBFS) sings into the master while the tube runs; off by default | Green / round 2 in flight (round 1: two naming findings, applied) |
| [#418](https://github.com/L-K-M/Finsical/pull/418) | `feat/glass-fingerprints` / `b9a8ca2` | W-16: Preferences ▸ Effects grows **Prints on the glass** — every hover-start records a runtime-only rest print; overlapping prints build a greasy bloom under the fish; off by default, one cached blit per frame | Green / round 1 in flight |

Proof: #415's regression test fails against a `Math.random` restore
(sick-bit collision odds ~10⁻⁶) and passes seeded. #416 was measured with
`getBoundingClientRect` across all six panes at four viewport sizes, including
that the Picture pane's −4 px footer overlap (V-30) and the small-window
overflows (U-27) are unchanged. #417 was driven live with an
`AudioContext` probe (pair live at 15734/120 Hz, stopped on switch-off,
fresh pair on re-enable, checkbox disabled while the CRT is off, setting
persists). #418's unit tests cover the ring cap, in-bounds recording from
real ticks, save-whitelist purity, print geometry and shared-corner
stacking; an earlier per-fish "favourite corner" model was killed by
measurement (8 rests in 24,000 ticks, 45–271 px apart — nothing
accumulates) and replaced with the glass-remembers model.

### Review decisions and deferred feedback

- #402: shared the merge policy between production/tests, made fixture startup
  failures explicit and checked Node 22. Fixed a CI-only Chrome-profile cleanup
  race; the application regression itself had already passed.
- #403: the claimed empty-tank bug is refuted by the early return in `advice`.
  Disease index 0 is valid (`Number.isInteger`), not an absent disease. The same
  fixture produces White Spot treatment without hypoxia; moving treatment ahead
  of oxygen would fail the priority test. A three-hint suggestion conflicts with
  the existing two-hint contract. Kept a colon in new prose per repository rules.
- #404: verified the pinned Osmium `setItems` API and every menu value in Chromium.
  Zero was already supported by the core. Suggestions to throw on invalid saves
  would change existing clamping/default recovery and were not applied.
- #405: added `dvh` with old-WebKit fallback. Firefox scrollbar pixel fidelity,
  physical mobile URL-bar behavior and deliberately dragged partly-offscreen
  windows remain follow-ups; flow-only document content scrolls correctly.
- #409: review twice pushed toward a monotonic `stomachSize` floor and a
  two-sided clamp. Applied: bare `trunc(0.2×weight)` gave weight 5 a stomach of
  1 (under a pellet's 3, and capacity that dipped as a fish grew), so the floor
  is a real `max(2, …)`; the docstring states the trade-off. The clamp is
  `[0, stomach]` on both ends — a negative `ate` from a corrupt save poisons
  every fullness ratio. NaN is not clamped by `Math.min/max`; that threat model
  was considered and left to `sanitizeLife` on load rather than added here.
- #410: review asked for the object URL to be a named const (done) and for a
  Firefox/Safari download check. The refactor also fixed a latent bug: the old
  detached-anchor click is ignored by those engines, so Export Tank was
  previously a no-op there. Only Chromium was verified locally.
- #411: review's ordering and drop-guard points were applied (frontmost alert,
  drop stands down behind a modal). Follow-ups applied too: `alertOpen()` now
  reads the stack (one source of truth), a stacked close hands focus to the
  alert beneath via a WeakMap rather than DOM order, and the drop cue
  re-evaluates on every dragover so a mid-drag modal can't leave a stale cue.
- #412/#414: review flagged that `pictureRect` caches depend on convention and
  that `max-width` bounds the box not the text. Addressed by dropping the rects
  on a CRT toggle, stating the invalidation contract in the comment, and
  bounding the species line (with `overflow-wrap`) rather than the card.
- macOS navigation policy (every non-http(s) scheme and all subframes allowed)
  is a real cross-shell divergence, but open PR #310 already fixes it. Recorded,
  not duplicated.

## Priority queue: correctness and responsive behavior

### C24-01 Cancel manual installs when their add-on is removed

Medium impact, M. Related B-38/B-72/B-18; RT-05.

**Evidence:** `web/main.ts:1905-1975` removal never invalidates
`installsInFlight`; `:2075-2113` only checks the Empty Tank epoch. Add Again can
finish after Remove and restore the saved URL/fish/scenery. Applying art before
awaiting sounds can also leave uncommitted contributions after a wipe.
This is code-confirmed; drive the complete race before fixing it.

**Slice:** one per-URL generation for active and queued requests. Prepare async
resources before publishing them or roll back a cancelled install's contributions.
Preserve unrelated URL installs and honest install acknowledgements.
**Acceptance:** defer fetch and sound decode separately; remove/empty, then
resolve. No fish, decor, scenery, sound provenance, saved URL or success ack
returns. A later explicit install works. The existing restore wanted-check alone
does not cover manual installs.

### S-02/S-04 Reject oversized imports before allocating them

High impact for large/hostile input, M. RT-09; older decoder budget entries.

**Evidence:** `core/data/fsh.ts:154` decodes frames before the aggregate atlas
guard at `:162`. `web/import.ts:237-253` accumulates bodies without a total byte
ceiling. A small compressed input can amplify into excessive allocations before
rejection. Historical S-02 contains a measured large-input reproduction.

**Slice:** validate headers, counts and aggregate budgets before RLE decoding;
enforce an incoming-body ceiling while streaming; abort and avoid caching rejected
bodies. Keep valid blank/truncated-format compatibility defined by fixtures.
**Acceptance:** over-budget declarations reject before pixel allocation; bounded
peak bytes and useful errors; representative real packs and decoder parity pass.
Do this before Worker decoding, which alone does not solve resource amplification.

### B-77/B-79 Preserve fish pack-entry identity

Medium impact, S. RT-06; consolidate the duplicate fry/adult-save cases.

**Evidence:** `tankSnapshot` omits `entry` (`main.ts:458-467`), and `maybeBirth`
copies pack/sheet but not entry (`core/sim.ts:1334-1341`). Multi-species pack fish
can be rebound to another entry on reload. Earlier proposal status is historical.

**Slice:** persist and inherit the entry key; keep legacy entry-less saves readable.
**Acceptance:** two differently drawn entries from one URL retain the right art
through birth, export, relaunch and removal. Do not derive identity from sheet
ordering or the user-facing name.

### B-80 Make the feeding ceiling one contract

Medium impact, S. RT-06, U-01.

**Evidence:** `FOOD_CAP=12` versus `MAX_UNEATEN=6`; `feedFish` schedules pellets
and plays pour feedback after the sim's authoritative ceiling has been reached.
**Slice:** choose one documented ceiling and use it in the sim and every input
path. Refuse without discarding existing waste or scheduling a futile pinch.
**Acceptance:** mouse, F/menu and auto-feeder respect the same limit; repeated
feeds produce the defined refusal cue and no false pour. Preserve meaningful
overfeeding consequences rather than silently deleting old food.

### F-44 Apply care per entry in multi-species packs

Medium impact, M. Existing historical F-44; relates to B-77/B-79.

**Evidence:** `careByPack`/`sim.careOf` at `main.ts:269-275` key care by URL,
although one URL can contain multiple species entries. Entry-scoped art alone
does not establish entry-scoped physiology. Reproduce with differing care ranges.
**Slice:** entry-qualified care with URL-level fallback for legacy saves; persist
it for catch-up before art downloads complete.
**Acceptance:** two species in one pack receive their own tolerances during live
care and offline catch-up; old saves and single-entry packs retain their rules.

### B-54/B-13 Complete the tool-to-app scenery round trip

Medium impact, M. RT-07; raw BMP/file-drop support is already present.

**Evidence:** `tools/az/img.py:117` emits RGBA PNG, while `decodeIndexedPng`
accepts indexed PNG; `main.ts:2866-2867,3061-3062` swallows scenery decode failure.
The .azpack folder path also lacks durable/removable pack identity (`:3064`).
**Slice:** support the emitted image representation at the scenery boundary or
emit the compatible representation. Give a dropped folder a durable local key,
including its fish, art and sounds.
**Acceptance:** emit, drop, reload offline and remove a plant/backdrop bundle;
art remains correct until removal, which leaves no orphaned contributions.

### U-27 Fit every Preferences pane on narrow screens

Medium impact, M. RT-08. Help-window clipping is covered by #405, not this task.

**Evidence:** at 375px, Monitor units extend to x=528. Fixed 125px sliders in
three columns (`web/app.css:188-298`) are clipped; Android `PanelSizes.fit` only
clamps the viewport. Machine and caption geometry also assumes desktop width.
**Slice:** narrow-only reflow and a scrollable pane with a reserved footer.
Keep standard desktop pixel metrics and bitmap text unscaled.
**Acceptance:** all six panes, captions and Defaults are reachable at 320/375px
portrait and short landscape; normal-size desktop screenshots remain unchanged.
Verify scrolling/keyboard appearance on Android and WebKit, not only Chromium.

### P-02/P-08 Move bounded pack decoding off the UI path

Medium impact, M/L. RT-10. Begin with sheet selection, then Worker transfer.

**Evidence:** angels installation produced three 51ms long tasks. Fetch/decode
and synchronous raster preparation share the tank's UI thread. Task-level CPU
attribution is needed before claiming one decoder owns the entire stall.
**Slice:** select needed sheets from metadata; preserve preview choices; decode
bounded arrays in a Worker. DOM/canvas publication stays on the UI thread.
**Acceptance:** cold and cached large-pack traces show reduced long tasks and
bounded peak memory; cancellation, failed imports and all decoder fixtures pass.

## Fidelity and convenience: independent product slices

### F-07/F-10 Couple the feeder to biology time

M. RT-16. `main.ts:2302-2305,3808-3812` uses fixed visual ticks for the
45-minute feeder; biology speed uses a separate clock. At 0× or 100× those
clocks disagree. Confirm behavior before changing it.
**Slice:** feed quantity/interval and optional finite supply on the aquarium
clock, including catch-up. Keep swimming on the visual clock.
**Acceptance:** changing speed scales feeding consistently; 0× has the defined
timer behavior; long closure does not overfill the tank or silently skip supply.
Use original FdFd/food data after validating its meaning. Check the original 0×
light-timer rule separately from the modern wall-clock lighting modes.

### F-04/B-23 Arrange decorations and import real tank layouts

M/L. RT-16. Read x/top/depth for each PlPI/AccI individual rather than reducing
a prepared .azn tank to scenery. First ship manual placement for existing copies.
**Acceptance:** three individually placed copies reload in position; depth
occlusion stays stable; a representative .azn reproduces its placements without
discarding fish or equipment unexpectedly. Keep replacements reversible.

Manual placement shipped: Tank > Arrange Decorations. .azn layout import shipped:
a tank brings its PlPI plants and AccI accessories at their file positions,
alongside the decor already in the tank, and they leave with the tank.

### F-06 Add named foods and species preferences

M. RT-16. Fd_H/Fd_I, particle art and PrF# already exist in original data;
Finsical still feeds anonymous pellets. Parse one selected food first.
**Acceptance:** compatible fish accepts it, incompatible fish does not; visible
amount and sprite match the selected food; feeder and manual feeding agree.

### F-02/F-32 Show individual and species cards

M. RT-15/RT-16. Replace display stems with FsTH common/scientific names while
keeping pack keys stable; add hatch dates, birthplace/provenance and personal
notes from validated metadata. Renaming is already present.
**Acceptance:** western/Japanese metadata displays correctly, unknown fields are
explicit, and names do not change removal/binding behavior. A specimen cabinet
can reuse these cards without a parallel species model.

### F-17 Model sex, courtship, pregnancy/eggs and ancestry

L. RT-16. Current `maybeBirth` is a daily healthy-pair roll with immediate fry;
no sex, gestation, eggs or family tree. Separate original rules from inferred
format fields before implementing them.
**Acceptance:** same-sex pairs do not breed; timed offspring retain entry/species
and parents through save/reload; population limits and long catch-up remain bounded.

### F-26 Add safe named tank slots and portable local assets

M/L. RT-16. .fins exports save URL-based state, not the only copy of dropped
local art or sounds. Add duplicate/restore for a single tank before multiple
simultaneous tanks.
**Acceptance:** duplicate, close and restore safely; local packs and sound bytes
travel with a portable export; explicit replacement is recoverable and never
overwritten by old unload handlers. Keep frozen speed with each saved tank.

### F-42 Your own picture as the backdrop

M. The PICT decoder (`core/data/pict.ts`) already reduces 16- and 32-bit
pictures to 256 colors: four of the five Mac gravels on archive.org (nebula,
tatami, iron sand, moss carpet) draw their strips in 32-bit color, so
rejecting direct pixels would lose them. It keeps up to 255 colors besides
white exactly, cuts more by median cut over the exact colors (5-bit bins past
65,536), pins white to index 0 and does not dither. On AquaZone's art that is
near-lossless: nebula's 294 colors change 0.34% of its pixels, by 2 levels at
most. F-42's photo path is still open: PNG, JPEG and GIF drops through
`createImageBitmap`, a smoothed cover-crop to 320 x 200, then the Mac palette
with a 4 x 4 Bayer dither (see `ANALYSIS-HISTORY.md`).
**Slice:** when it lands, decide whether direct-color PICTs take its dithered
quantizer instead. Dithering suits photos; median cut keeps pixel art exact.
**Acceptance:** whichever quantizer a direct PICT takes keeps white at index 0,
which the tank keys out of gravel, and keeps AquaZone's strips as close.

### A-02/V-05 Match display hardware and expose the fill tradeoff

M. RT-13. Plus displays color, and LCD cases accept curved RGB CRT output.
At 1280x900 the Plus has about 500x312 glass but a 320x200 integer-scaled raster.
This is a crispness/fill choice, not an accidental stretch.
**Slice:** “Match machine / CRT / LCD” and explicit integer zoom/fill controls.
Optional monochrome is user-selected; preserve manual settings.
**Acceptance:** LCD skips curvature/grille, integer mode stays crisp, fill mode
does not distort; compare real hardware references and legacy save behavior.

### A-05/T-06 Establish Mac OS 8/9 widget goldens

M. RT-14. Current bitmap fonts, bevels, default rings, titles and grow boxes
are recognizable; exact pixel identity has not been proved.
**Slice:** original-system 1x goldens for dialog/list/control-panel, disabled and
inactive states, menu tracking and custom Get Info/balloons. Fix shared widget
pixels in Osmium rather than accumulate page overrides.
**Acceptance:** documented pixel differences at integer DPR, keyboard/accessibility
behavior preserved. Include Firefox scroll styling and actual WebKit screenshots.

### A-05/U-30 Make Get Info reachable on touch and easier to edit

M. RT-15. Alt-click works in Chromium; touch has no equivalent and Linux may
reserve Alt-drag. Help gestures are covered by #405; the interaction is not.
**Slice:** long-press with movement/cancel tolerance, Overview Get Info, optional
pinned card. Route all paths through the same action.
**Acceptance:** short tap knocks once; long press opens info without a knock;
movement/cancellation cannot open a stale fish; edited names/notes persist.

### U-39 Restore the compact Tool Bar

M. RT-16. Original documentation/community guides describe a floating palette.
Finsical spreads feed/info/lamp/names/sound/stats across menus and keys.
**Slice:** a collapsible Platinum/Control-Strip-style palette calling existing
commands, with balloon captions and keyboard/touch access.
**Acceptance:** one-click commands remain correct while paused, offline or full;
no duplicated simulation logic; remember visibility and safe placement.

### U-08/U-21/V-09/B-11/B-52 Improve the add-on catalog

M. RT-17. Raw stems, duplicate names, program updates and mismatched catalog
previews make selection uncertain. Loose basename collisions remain a code gap.
**Slice:** stable qualified identity, meaningful display names, sort and format
capability; preview the actual object that will be added.
**Acceptance:** duplicates are distinguishable, image-only fish never report
success, unsupported data explains the limitation, and installed scenery offers
the action it actually performs. Preserve separate western/Japanese resources.

## Reliability, performance and observability follow-ups

- **B-28/B-34/B-46/B-96/B-98/U-28 (RT-18), M:** nonmodal save/restore status,
  retry/export, owner gating on every drop path, usable crash-exhaustion screen,
  and grabbable native frame restore. Quota failure must never say saved;
  monitor removal and repeated renderer failure must leave usable controls.
  Native claims are code-only locally; reproduce on the specified platform.
  (PR #406 closes the spectator-tab half of owner gating; the native drop and
  status work remains.)
- **P-06/P-18/P-28/P-04 (RT-12), M:** compare 0/1/4-window traces, coalesce
  unchanged state, preserve focused nodes and stop unnecessary muted audio work.
  Bound decoded PCM, retain unlock/unmute behavior and report skipped records.
- **P-09/P-16/P-29/P-30 (RT-11), L:** keep Classic 30Hz default; consider
  opt-in interpolation after decode work. Measure turns/pitch, lazy rasterization,
  stalls, 60/120Hz presentation and energy on hardware. Do not call deliberate
  whole-pixel movement a bug solely because rAF runs at 60Hz.
- **T-06/T-08, M:** add fixture-backed entry-flow browser checks for first run,
  bus install acknowledgements, restore, removal, drops, keyboard and touch.
  The new sound-store and existing caustics checks cover boundaries, not the
  complete tank app. Extract tested state logic from the large entry point only
  as needed, retaining the application-service boundary.
- **F-14/F-15/F-18, M/L:** equipment art, tank volume and validated Accessory
  Maker output. Check concentration scaling, legacy presets and explicit format
  failure. FisherMan volume edits are third-party examples, not proof of a stock
  Mac volume control.

## Bounded delight ideas

- **D-09, S/M:** tank postcard with optional case, name/date and Platinum caption.
  Reuse clean-picture rendering; never capture the pointer torch or paused scrim.
- **F-13/D-22, M:** capped persistent keeper's scrapbook with feed/birth/recovery
  events, paper card and Copy. Deduplicate events across catch-up/relaunch.
- **F-32, M:** specimen cabinet using imported metadata, with family tree after
  F-17. Offline after import; no invented metadata or separate species state.
- **F-02/D-24, S/M:** two-line fish notes and optional behavior-derived keeper
  observations in a pinned card. Keep the simulation's real state authoritative.
- **D-15/U-39, M:** compact keeper's card with fullness, thermometer and next
  feeder time, using existing Stats models/commands.
- **U-03/A-13, S/M:** original-inspired hand/knock cursor and Finder zoom rects,
  using own pixel art, no per-frame allocation and a reduced-motion static cue.
- **F-28/D-09, M:** optional fish portrait/zoom-follow inspired by the **2005**
  Seven Seas edition, explicitly a modern feature rather than Mac Deluxe parity.

The paw, snail, torch, golden food, startup parade, names and degauss already add
novelty. Prefer care, ownership and observation to more default animated visitors.

## C25 verified-but-unshipped findings (this pass; all reproduced or code-confirmed)

These came out of the same review that produced #406–#414, are verified, and
remain open. They are the natural next pickups.

### C25-10 Plant chemistry gates are still unreachable (murk, gasping, food refusal)

Medium impact, S. Adjacent to the shipped #407 (which restored the plant term).
`syncLife` (`core/sim.ts:520`) computes `waterQuality` from O2 deficit and
organics. O2 is pinned near saturation because the filter's `power` is a fixed
constant nothing can change, and measured organics equilibrium is ~1.2 mg/L
under sustained max feeding, while `MURK_ORGANICS` (`sim.ts:164`) needs ~3.5
mg/L for quality to fall under `QUALITY_SEEK` (`tuning.ts:9`). So quality lives
in ~[0.75, 1] and the murk render, gasping and `QUALITY_SEEK` food refusal are
unreachable in practice.
**Slice:** rescale `MURK_ORGANICS` to the reachable range and/or give the filter
an on/off power state; decide which gates are meant to be live.
**Acceptance:** a fouled tank visibly clouds and fish refuse/gasp per the
documented rule; a clean planted tank does not.

### C25-11 Filter ammonia efficiency is discontinuous at dirt 10 and 50

Medium-low, S. `core/aquarium/aquarium.ts:173` changes coefficient at both
joins: eff(9.99)=0.50% jumps to eff(10)=0.75%, and eff(50) falls to 2.50% from
3.75%. `ORIGINAL-SIM.md` says efficiency "rises to a peak just under 50%, then
declining" — the shape, but the cliff breaks it.
**Slice:** make the descending limb continuous (same coefficient as the rise).
**Acceptance:** the curve peaks smoothly near the documented dirt level and
falls to zero when clogged.

### C25-12 The sickness vitality knockdown is erased by the next age step

Medium, S. `startSickness` (`core/aquarium/life.ts`) lowers `vitality` by the
disease severity, but `stepAge` recomputes `l.vitality = vitalityAt(...)` every
age step, wiping it within one grow step (~11–60 min) while the disease runs for
weeks. Verified: vitality 50 → 41 on infection → back to the curve value after
one `stepAge`.
**Slice:** re-apply the active disease's severity factor after the curve while
sick (or store the knockdown rather than mutating once).
**Acceptance:** a sick fish's vitality reflects its disease until it recovers,
matching `ORIGINAL-SIM.md`.

### C25-13 `dead.at` is stamped at the catch-up chunk's end

Low, S. `visit` adds `m` to `this.minutes` before fish routines
(`aquarium.ts:134`) and a death stamps `dead.at = this.minutes` (`:335`), so a
death anywhere inside a catch-up chunk gets the chunk's end. `syncLife`
(`sim.ts:505`) picks "rise" vs "sunk" by `minutes - dead.at > 60`, making the
corpse's look depend on the size of the absence rather than how long ago the
fish died.
**Slice:** stamp the chunk start (or the sub-step) instead.
**Acceptance:** a fish that starves in a single-chunk gap still sinks like one
that died weeks earlier.

### C25-14 Mineral reading wraps to int16 (hard water reads negative)

Low, S. `waterReadings` (`life.ts:218`) reproduces an original 16-bit truncation,
`((trunc(ca+mg) << 16) >> 16) / L`: Ca+Mg = 500 mg/L reads as **−155 mg/L**, and
totals between ~32 768 and 60 000 mg (reachable under the element ceilings) flip
the sign, with a blind spot at exactly 655.36 mg/L. `changeWater`'s shock table
(`aquarium.ts:385`) uses the un-wrapped value for the same quantity.
**Slice:** clamp instead of wrap (or document the reachable range); use one
value in both paths.
**Acceptance:** extreme hardness does not read as far-below-minimum; the shock
table and the reading agree.

### C25-15 CO2 production constant looks like a digit slip of the O2 line

Low, S. `breathe` (`aquarium.ts:256`): O2 use `∝ (T·0.0076 + 0.00496)/60 · W·0.096/L`;
CO2 out `∝ (T·0.0076 + **0.0496**)/60 · W·0.096/20`. `0.0496` is exactly 10× the
O2 line's `0.00496` and the `/20` vs `/L` divisor differs; at 26.5 °C a fish emits
~6× more CO2 than O2 it consumes (physiologically ~1.4). Gameplay effect small;
likely wrong against the original's Sim_Fish_In_Out.
**Slice:** recheck the original constants; fix the slip and the divisor.
**Acceptance:** CO2/O2 production ratio matches the reconstructed original.

### C25-16 `resilience` is a write-only stat

Low, S. `FishLife.resilience` is rolled, knocked down by disease severity,
restored on cure and sanitized on load — no read site feeds damage, healing,
contagion or recovery. Either a consumer was never ported (the original's
resistance likely modulated sickness damage/recovery) or it is vestigial.
**Slice:** wire it into `stepSickness` damage or cure odds per the original's
semantics, or drop the field.
**Acceptance:** the trait has a documented effect or is gone.

### C25-17 The starter set's default backdrop reads as murky green

Nit/idea, S. The starter set installs the JPN `Back03.bmp`
(`web/starter.ts`), a dark saturated plant photo; in a live tank the foreground
plant nearly dissolves into it and a new tank opens murkier than Finsical's own
built-in gradient. The built-in default read noticeably better.
**Slice:** reconsider the starter backdrop choice (or none) for first-run
impression.
**Acceptance:** a freshly stocked starter tank reads clearly. (Product/content
call; the user can pick another background in Overview.)

### C25-18 Browser menu bar lacks Mac OS 8 checkmarks and a shortcut column

Nit/idea, M (upstream). `web/menubar.ts` titles toggles by the action they take
("Turn Lamp Off") and shows no shortcut glyphs or checkmarks, because Osmium
0.2's `MenuItem` has only `title`/`action` (`node_modules/osmium-ui/src/menubar.ts:20`).
Mac OS 8 would show "Lamp On ✓" with a right-aligned ⌘-glyph column.
**Slice:** extend `osmium-ui`'s `MenuItem` with optional `checked` and
`shortcut` fields, then use them; the alternative is to accept the compromise.
**Acceptance:** toggles show a checkmark and a shortcut glyph without breaking
older Osmium consumers.

## W-pass findings (2026-10-03, base `c2d1c69`; PRs #415–#418 above)

W-01, W-07, W-15 and W-16 shipped as #415–#418. Everything below was
grepped against this document, `ANALYSIS-HISTORY.md` and
`REVIEW-2026-10-03.md` before filing; `Revert to`, `flyback`,
`fingerprint` and `Math.random` had no hits anywhere.

### Confirmed by this pass, already covered

- **W-08** menu checkmarks/shortcut column = **C25-18**, found
  independently; no action duplicated.
- **W-04** feed-cap ceiling = **B-80**, now PR #401/#366 territory.
- **W-05/W-06** fry/save `entry` loss = **B-77/B-79** (PRs #359/#365,
  R-05).
- **W-02** the auto-feeder runs on open-tank ticks, ignoring Aquarium
  Speed = **F-07**'s twenty-second-pass update (PR #228 adjacent).
- **W-03** `.azpack` folder drops leave no durable identity = **B-13**
  remainder (see the Source boundaries note below).
- Fidelity discrepancies G-01…G-15 from the research helper all map to
  existing entries: F-02/F-17/F-33/F-04/F-52/F-51/F-06/F-05/F-28/F-26/
  B-34; G-14/G-15 are the two doc-staleness items filed as W-11/W-12
  here.

### W-11 `docs/ORIGINAL-SIM.md` still lists shipped features as missing

Low, S. "Where Finsical differs" lists breeding, fighting, the auto
feeder, sickness pictures and Mekasia mail as not reimplemented; the
auto feeder and the sick-fish state exist (`SimEvent "sick"`,
`core/aquarium/life.ts`). `PLAN.md:44-46` says water chemistry is out
of scope v1 while water chemistry, diseases and medicines shipped.
Partly T-11. **Slice:** rewrite both "not yet" lists from the code.
**Acceptance:** every removed item names its implementing file.

### W-12 README's Water/Sounds/Windows tables understate the sim

Low, S. The README says sickness, medicine, the filter, timers and the
original's dialogs "have no matching feature yet" while sickness,
medicine dosing and the filter exist in Tank Stats and
`core/aquarium/`. **Slice:** rewrite the three tables from the code.
**Acceptance:** every row names its file or is marked absent.

### W-09 The five window footers share no rhythm

Nit, S. Prefs groups 12/24/30 px with `#pffoot` at `bottom:10px;
height:52px`; Stats `padding:10px 12px 0`, `#sfoot` 10/10; Overview
`#obar` 31 px, gap 10, padding 0 22; Add-ons `.ifoot` bottom 10 height
30; dialogs `.dbfoot` gap 12 vs `.alertbuttons` gap 8/12, margin-top
12 vs 15; default-button widths 59/65/`min-width:0` twice. Side-by-side
windows do not line up. Overlaps A-15 (PR #394) — land after it.
**Slice:** one footer and one button-width rule across the five
surfaces; nothing moves by more than a couple of px without
justification. **Acceptance:** screenshots at 1440×900: footer
baselines and button widths agree within 1 px; no content overlaps.

### W-10 Overview's Status header and cells disagree by 15 px

Nit, S. `.ohead-status` is `flex: 0 1 151px`, `.ocell-status` `0 1
136px` (`web/app.css:349-366`; the header intentionally runs over the
scrollbar). **Slice:** one basis for both, reserving scrollbar width
once. **Acceptance:** header and cell right edges within 1 px with and
without a scrollbar. Bundle with W-09 if both land.

### W-14 Revert to… — dated autosaves behind a Mac OS 8 File-menu item

Idea, Value 5/5, M. The tank is written to `localStorage` every ten
seconds and every previous copy is thrown away, so a bad Remove, an
Empty Tank or a mis-poured water change is unrecoverable (U-04 records
Remove has no undo). Mac OS 8's File menu had `Revert to…`: a sheet of
dated autosaves, picking one throws away everything after it.
**Slice:** keep the last 20 `tankSnapshot()` ring entries; a
`Revert to…` item lists them as "Tuesday, 4:12 PM — 14 fish, water
78%" in an Osmium alert; picking one validates through `parseTank`
before installing — the buffer is as untrusted as `localStorage`.
Snapshot only while the tank is owned (B-34's lease governs writes).
Distinct from F-26 (user-named tank files) and from an undo stack.
**Acceptance:** ring keeps 20, drops oldest; a corrupt entry is refused
and leaves the tank untouched; a revert restores tickCount, roster and
water. Browser check: snapshot → Empty Tank → Revert → fish are back.

### W-17…W-23 Delight ideas, grepped clean, not scheduled

- **W-17 Windowed tanks** (L): a real Platinum window with zoom/size
  boxes and several tanks side by side. Blocked on B-34/T-18 (tank id
  in the bus envelope); the size box alone needs only `TANK_SIZE` and
  lands half of F-51.
- **W-18 Away / Sit Report** (M): `Go Away…` locks the menus behind a
  Platinum note, runs the feeder and water changes on tank time, and
  prints a per-fish report on return. Builds on F-09 catch-up and
  F-13's event log; `SavedTank.awaySince/awayUntil` beside `savedAt`.
- **W-19 AquaZone Fish Cards** (M): printable 3×5 card per fish —
  portrait, `FsTH` names, hatch date, the five life-sign bars — Avery
  5388 layout through the Print panel. Blocked on F-02 phases 1–2;
  share plumbing with D-58.
- **W-20 Get Info on the tank, with a live icon** (M): 32×32 animated
  thumbnail of the real tank, Kind/Size/Where/Contents, a Finder label
  tinting Overview rows and name tags. Distinct from F-02 (per-fish)
  and D-51 (labels on fish).
- **W-21 Say something to the fish** (M): record 10 s into a corked
  bottle with the waveform on its side; fish near a playing bottle
  turn to face it — `curiosity.ts`'s shape, one `sim.interest` field.
  Opt-in per bottle, stored beside the tank, nothing leaves the device.
- **W-22 Grab a fish — animated picture on the Scrapboard** (M): the
  fish's sprite ring as an animated PICT on `NSPasteboard`, browser
  fallback `ClipboardItem`. Needs D-09's PICT writer; reduced scope
  before that. The PICT reader that could serve as its round-trip
  oracle (`tools/az/pict.py`) was removed; restore it from a2825dd.
- **W-23 Rewind** (M/L): run the seeded sim backwards from a brass
  slider, confirmed by an alert quoting the original's own "time
  cannot be turned back" / "not really being true to the AQUAZONE
  concept. Do it anyway?!". Cheap because `core/rng.ts` is seeded. Not
  F-09 (forward catch-up), not F-10 (speed).
- Dropped by the research helper, kept so they are not re-proposed:
  genie/WindowShade (D-52), seasonal gravel (scope creep), Get Info
  star ratings (D-51), a second print path (D-58), installer splash
  (U-24+D-47), screensaver module (F-28).

### W-25 Performance: no new findings this pass

The performance helper (`mimo-v2.6-flash`) stalled in its tooling for
nine hours and produced no report; P-01…P-35 and the C25 Chromium
measurements stand as the perf record. The pass's own reading noted
only the known P-09 (whole-pixel 30 tps rendering) and R-10 (double
`foodFor` scan), both already filed.

## Source boundaries and corrected historical claims

Classic Mac AquaZone/Deluxe defines fidelity. Macworld's 2005 Seven Seas article,
the Allume archive, XP/Vista/7 screensaver and 2008 DS commercial describe later
products. The complete review records all supplied URLs and inaccessible sources
(Softonic 406, Amazon interstitial, failed Desktop Life fetch). Do not infer Mac
features from a product title or Windows screenshot.

- Pause already persists locally and suppresses catch-up. Its earlier description
  as transient was wrong. No source proves the original Mac speed widget was a
  continuous slider. Core zero-speed support already existed; #404 fixes exposure.
- B-15 adoption/round-robin and B-21 lost decor-copy claims are obsolete on main.
  P-12 uses a palette LUT; P-17 has fixed/dirty resize handling; B-56 spawn hunger
  and cap paths exist. Removed these from the current queue, preserving evidence
  in the historical document.
- B-13 is partial: raw-file identities work, .azpack folders still need work.
  B-34's lease works; its owner-gating leftovers (the spectator tab's welcome,
  starter-sound backfill and drop writes) are fixed by PR #406. B-30 cache
  bounds do not prove installed archives can never be evicted.
- Earlier “Completed” records naming open PRs are historical work states, not
  assertions that their code shipped. Re-check current code before taking them on.

## Seventh review round: current draft map, evidence and residual work

### Snapshot counts and method

- **122 open drafts** of this round (#477 to #612; #513 is a dependency update and not part of it). Thirteen more were closed because another draft does the same or contains them, and one was merged into another draft's branch. Nothing was merged into `main`. The older drafts #471, #473, #475 and #476 are still open as well.
- A throwaway tree joined all of them except the five that need a decision of the owner (#560, #568, #579, #590, #596). On it the type check, 1,866 unit tests, 172 Linux tests, 178 tool tests, the build and all 18 browser checks pass. With a store that refuses every write the tank still starts without an error, and saves of nine released versions open with the right number of fish. `bundle.js` grows from 712 to 816 kB.
- The five owner drafts were tried on top. Their merge needs one line that git doesn't suggest (see #560 under "Conflicts"); with it all 1,927 unit tests pass there.
- The pair column below comes from an earlier snapshot: 998 pairs of drafts that share files, 883 of them clean and 115 with a conflict in the text. A clean merge is no proof that two changes fit together; the section "Conflicts" lists the cases found by tests.
- All measurements use synthetic tanks or files. Headless Chromium and software WebGL are no benchmark for a real graphics card or a phone. Numbers taken over from a draft's description are marked as such.

### Findings and measurements worth retaining

Two main-branch defects remain explicit findings that no draft may hide:

- **A woken tab overwrites the newer tank.** On main, a tab that wakes after another tab took over writes its older tank over the newer one. #480 repairs it; after the repair, a window that lost its claim can neither save nor import. #482 and #526 also carry the related save protections.
- **An older version overwrites a newer save.** On main, an older version of the program overwrites a newer save. This is repaired from #482 on (and #526 contains #482); releases before that cannot be changed. When an older version had replaced a newer tank, the updated program now offers the newer tank with "Use Newer Tank" / "Keep This Tank" instead of deleting it without a word.

| Evidence | Result | Method and limit |
| --- | --- | --- |
| Current pair refresh | 998 changed-head shared-file pairs: 883 clean, 115 conflicts. | `git merge-tree --write-tree` on the heads of that snapshot; conflict ranges and targeted tests were measured by file and line. |
| Feeding hint | Today's one-pinch hint-following caused **798 starvation deaths** in the daily 90-day model. #595 changed mean daily survivors from 0.5/3.2/5.1/7.6 to **1.0/6.0/11.7/23.0** of 1/6/12/24 fish; twice-daily after-values were 1.0/6.0/11.9/23.9. An illness without a cure (ARDS) is now said to have none, and two untreated illnesses each get their own medicine. | Real Sim plus `deriveStats()`, 100 L, 90 days, 10 seeds per cell; the owner acts only on the two shown hints. Not real browser clicks, real-art fish or feeder behavior. |
| Feeding routine | A fixed routine of about two pellets per fish per day, a 25% water change every three days and first-sick dosing kept **100/98/92/98%** alive at 1/6/12/24 fish. | Recorded care-owner grid, 10 seeds for the winning routine; hints were not followed by that control. |
| Ammonia and nitrate hints | #580 builds on #595 and speaks for ammonia at the ideal edge (**2 mg/L** for default fish) and for nitrate at **20 mg/L** (37.5% from ideal 8 to survivable 40). In 90-day simulated-owner runs, 24 fish daily kept 23.2 alive at 2 mg/L vs 12.3 at 3 mg/L and 11.8 at 6.5 mg/L. Nitrate never rose above 1.44 mg/L once ammonia warned at 2 mg/L, so 20 mg/L lost no fish in the tested runs. The limits come from the living fish alone: a tank of only hardy fish, such as Leopard Catfish (ideal up to 7 mg/L ammonia and 400 mg/L nitrate), is no longer told to change water inside its own ideal range. | 10 seeds per cell, 1/6/12/24 fish, daily and twice-daily, real Sim plus `deriveStats()`; author-reported in #580. `web/goodowner.test.ts` passes all 18 cells. |
| Resize | On main, 1000x760 to 340x330 left the shell at **295 px instead of 310 px**, still wrong after 5000 ms. Across 200 window sizes, main had **100 of 200 wrong** and #607 had **0 of 200 wrong**. #607's `ResizeObserver` produced 310 px and the fresh-open screen rect. | Browser measurement; the #542/#607 throwaway union passed four resize/resolution tests and typecheck. |
| Diary after catch-up | The base could save four dead fish with **zero** death diary lines; a longer report saw 24 deaths but 21 journal entries. #608 records in `collectEvents` before save. | Recorded browser reproduction and current #608 description. |
| Diary union | A throwaway #608/#575 union kept one `collectEvents` write and #575's diary window: **49 tests passed**, typecheck passed, and the corrected restart probe reported saved=4, memory=4, fish=4 after reload. | #608 owns the recording point; #575 must not add another death record. When two of #608, #575 and #558 are merged, the diary line must stand before the branch that leaves the first frame. Real suspend/wake and native quit were not run. |
| Save and claim repairs | #480 stops a window that lost its claim from saving or importing; #482 offers a newer kept-aside tank with "Use Newer Tank" / "Keep This Tank" instead of deleting it; #526 carries the guard and its autosave ring gives up only autosave keys, never the unreadable sidecar; #552 repairs the direct write. | #480 verify:spectator 10/10 and tankclaim 15/15; #482 verify:pr-integration 12/12 and tanksave 12/12; #526 verify:pr-integration 12/12, spectator 7/7, tanksave 27/27; #552 Linux suite 125 tests. |
| Startup storage | An unguarded startup `setItem` in the earlier #551 head threw `QuotaExceededError` and left `tankVisible=false`. Current #551 reads at boot, writes only on owner change, and guards the write and bridge call. | Recorded failing/passing browser probe and author-reported 1,354-test suite. Future code must not write storage at startup and must guard storage/bridge failures. |
| Cure naming | #562 is closed and contained in #595. This review chose to name only cures with low oxygen cost: Methylene Blue is not named next to Green Remedy, not even with a warning, because at the label dose it costs 13.5 mg/L of O2 at 100 L and cures nothing Green Remedy does not. This is the review's choice, not the owner's, who can still decide otherwise. | #595's 90-day simulated-owner grid and medicine costs; 18/18 guard cells pass. |
| HFS reader and drop | #592 and #602 merge cleanly; the repair of #602 uses one 160 MB byte limit, explains compressed .dmg and HFS+ images, sanitizes names, groups disc-image add-ons into one removable row and fixes self-parent paths. HFS reader, drop and HFS-drop tests passed **39 tests**, and the later branch reports 1,370 unit tests with 8/8 browser checks. | Synthetic volumes only; hostile/native image behavior was not comprehensively run. |
| Photo backdrop | #596 keeps the newest of several dropped photos and keeps an unreadable photo at launch instead of deleting it. An undo stores the old photo before it shows it; when it can't be stored, the newer one stays and the undo is still on offer. Its 20 browser scenarios and 1,389 unit tests pass. It remains the owner's decision as a new feature, like #560, #568, #579 and #590. | Synthetic photos in headless Chromium; no real Finder drag and no native WebKit check. |
| Pack decoding | For a 20.9 MB synthetic pack with 68 RLE8 BMP chunks, main had a 50 ms longest gap; Worker and sliced arms had a 33.3 ms residual. The repaired #563 decodes dropped packs one at a time and notices a silent worker (15 s, 5 s per MB, 2 min max) and continues sliced; the heavy 14 MB pack went from 334 ms on main to 42 ms. | Real drag event and alternating arms in one quiet headless session; install/raster preparation was not covered. |
| Dropped folder persistence | #573 stores dropped .azpack folders and restores them, and the fish keep their pictures after a restart (8/8 browser scenarios). A pack goes by its folder's name, because the manifest's tag is `XXXX` for all 24 fish files of the English collection and empty for Mac pictures. The storage key is that name plus a checksum of the manifest, so two packs from folders of the same name both stay. | Synthetic folder events in headless Chromium; real Finder drag and exhausted-quota browser path were not run. |
| Scenery fit | Current #593 uses `fitThenReplace`: fit first, then delete/set, with five behavioral tests including a throwing fit. | Current description and the #593/#596 combined run: **71 tests passed**. |
| Preferences | #519 is the consolidated candidate and replaces closed #524, #574 and #576. | #519/#606 and #527/#606 each passed six large-text CSS tests. Independent current-head browser verification was not rerun. |
| Linux export/crash | #552 repaired the direct write to keep the old file on a refused open or failed write, restore the old contents after a partial write, and treat chmod as best effort. #552/#491 passed 86 web tests and 120 Linux tests; #552/#588 passed 132 Linux tests. | Throwaway trees. Native panels, portal and crash UI were not run. |
| Android lifecycle | #551/#572 passed the focused TankSaveTest (2) and LifecycleOrderTest (9): **11 tests**, BUILD SUCCESSFUL. | Existing SDK, no device. #567/#572 conflicts in `MainActivity.java:702-756` and `770-780`; no combined lifecycle proof. |
| Medicine measurement | With #579, all medicines cured every covered disease on live and catch-up paths in the 20-seed report. The real differences are dose count and oxygen cost. | The medicine measurements supersede the earlier claim that Methylene Blue and Rust Remedy could not cure fast diseases. |
| Saved-clock repair | Current #481 plus current #555 previously passed 45 focused tests; removing food restoration produced 44 passes and one failure at the saved-clock assertion. | Focused Vitest evidence; #555 protects filter, food and waste without forbidding more clocks. |
| Save compatibility | A 2,084-byte four-fish base save opened in the integration tree; a 2,138-byte tree save opened in version 0.10.0, with four fish and no page errors. | Fresh synthetic saves in Chromium, both directions; not a museum of every released version. #587 is the proposed museum. |
| Damaged fixtures | The damaged fixture set contains 206 synthetic entries: 200 damaged fixtures and six special cases. | Deterministic generator; no original game files or archive material. |
| Original-simulation audit | The audit contains 54 numbered statement rows; historical engine claims are marked not independently provable. | Statement-by-statement reading against `core/`; #583 corrects the document and leaves other drafts' rows. |
| Living water | The recorded #560 results recommend variant D and say deaths were identical in all 24 runs and both safety continuations; the feeder table also lists small A/D differences (34/35, 43/44 and 9/10 deaths), so that summary is not independently reconciled. Full murk arrived on days 8/16/74 for feeder tanks of 1/6/24 fish instead of 27/37/never; refusal stayed on days 23/33/90. | 90 tank days, 100 L, 26.5 C, recorded care/neglect/away/feeder grid. The summary and table are both quoted; owner decision remains required. |
| Feeder | #481 uses 45 aquarium minutes and at most one feed event per 360-minute catch-up chunk. The #578 draft reports a real-app 100x one-fish run changing from quality 0 and dirt 99 to quality 0.993 and dirt 5 when it stopped feeding onto uneaten food. | Draft description plus aquarium-clock tests and a headless browser driving the app frame loop; the real-app numbers were not independently rerun. The separate high-speed movement issue remains owner-gated. |
| Rendering cost | In 39 headless scenarios, CRT-off main-thread work was about 0.020-0.030 seconds per second; CRT-on was about 0.16-0.25. | Twenty-second CDP samples with software WebGL; use relative comparisons only. |
| Get Info and name tags | An open Get Info card caused about 60 style recalculations per second before #547, versus about 0-1 without a card. #566 changed swimming task time only from 0.0282 to 0.0281 seconds per second: no measured speed win. | Headless Chromium, 24 fish, 1000x760, quiet queue jobs. |
| Listing cache | #589 reports the base growing from five to 40 raw listing entries and about 5.1 to 41.1 MB without trimming, while the branch plateaued at eight pages and about 8.22 MB. | Author-reported headless Chromium curve with fake approximately 500 KB listing responses and 40 synthetic collections; not independently rerun. |
| HFS reader measurements | #592 reports a 500 MB sparse-image open/list/read using 22,528 bytes in six reads, and 200 damaged variants finishing with 178 bounded opens, 22 open refusals and three fork-read refusals. | Author-reported synthetic-volume tests and sparse-image measurement; #602 supplies the drop integration. |
| First-hour script | #585 starts from main at 11 pass / 4 fail; the four repair checks fail on main and pass with the repairs. It was extended with a synthetic add-on server, mouse/keyboard/touch installs, late and failing listings, dropped packs and rubbish: 27 checks on the branch and 31 on the all-drafts tree. | One browser script; individual repair reverts and the full install/remove race remain unverified. |

### Open draft table

These drafts came into `main` together, through the branch
`review/all-drafts-2026-12`. Five are not among them, because they need a
decision first: #560, #568, #579, #590 and #596. The text below describes them
as they were during the review.

Every open draft from #477 to #612 appears once. `new`, `moved` and the conflict counts refer to the pair snapshot; rows whose head changed after it say so. Conflicts with drafts that are closed by now (#503, #534, #535, #562) no longer matter.

| Draft (current head) | What it does | Stack / decision | Pair status |
| --- | --- | --- | --- |
| #477 `ba64284ac642` | Let text fields keep their native right-click menu | – | unchanged; 3 conflict(s): #525, #584, #602 |
| #478 `9f8a9992f03b` | Make the filter's ammonia efficiency one continuous tent | – | unchanged; no conflict in changed-head scope |
| #479 `a24e2ef16c10` | Say "device" instead of "Mac" in cross-platform copy | – | unchanged; no conflict in changed-head scope |
| #480 `07788b5f5105` | Keep a lost claim from saving or importing; degrade a stale-lease retake to an owned claim | – | head updated after the pair snapshot; see Conflicts |
| #481 `a7b0c31e22b2` | Run the auto-feeder on the aquarium clock (F-07/W-02) | – | unchanged; no conflict in changed-head scope |
| #482 `d7533b3bd407` | Never let a full or blocked store fail silently; offer a newer kept-aside tank at launch | #526 contains it; contains the newer-save guard | head updated after the pair snapshot; see Conflicts |
| #483 `a629f07aa643` | C25-12: keep the sickness vitality knockdown until recovery | decision of the owner: fidelity versus half reduction | unchanged; no conflict in changed-head scope |
| #484 `f4e3f1a7211e` | Let a large-tank dose reach an acting concentration | – | unchanged; no conflict in changed-head scope |
| #485 `f5269ae950e5` | Fix two import path robustness gaps | – | unchanged; 3 conflict(s): #584, #599, #602 |
| #486 `753d4736adf6` | Test tank lease retake paths | – | unchanged; no conflict in changed-head scope |
| #487 `d24288edf86b` | Resume the audio device when it comes back while the tank should sound | – | unchanged; 1 conflict(s): #582 |
| #488 `3dbf822f4f90` | Synchronize feature documentation with current code | – | moved; 1 conflict(s): #561 |
| #489 `ffa73c875eb5` | Sync Tank menu checkmarks at once and share the JS dispatch | – | unchanged; 4 conflict(s): #552, #588, #591, #597 |
| #490 `579c9a17ee68` | Keep the tank in the window cycle and never restore a client window as a sliver | – | unchanged; no conflict in changed-head scope |
| #491 `66dbb72666cd` | Add Export Tank and Import Tank to the macOS Tank menu | – | unchanged; 2 conflict(s): #591, #597 |
| #492 `0f607fa065cb` | Route drags that miss every panel to the tank on Android | – | unchanged; no conflict in changed-head scope |
| #493 `c3a900a65211` | Fade out stopped sounds instead of cutting them | – | unchanged; no conflict in changed-head scope |
| #494 `6ebe8bc49d1c` | Bound the pack resource-map ref scan by file size | – | unchanged; no conflict in changed-head scope |
| #495 `929612edfa17` | Check the sprite atlas budget before decoding any frames | – | unchanged; no conflict in changed-head scope |
| #496 `43ef4438905d` | Cap the RLE8 row buffer at the row width in both BMP decoders | – | unchanged; no conflict in changed-head scope |
| #497 `b27592e395da` | Show Weak status for low-health fish in Overview and hover tip | – | unchanged; 1 conflict(s): #605 |
| #498 `fb534c7a607d` | Point the rpm's desktop entry at its /usr/bin launcher | – | unchanged; no conflict in changed-head scope |
| #499 `3a4acc88531d` | Open Get Info from the keyboard with bare I | – | unchanged; 1 conflict(s): #597 |
| #500 `dc367dcba29d` | Cap imported download bodies and archive-entry bytes | – | unchanged; no conflict in changed-head scope |
| #501 `d0dc934df475` | Cache the night gradients instead of rebuilding them | – | unchanged; 1 conflict(s): #578 |
| #504 `799e6ce993ee` | Close browsers already killed by signals | – | unchanged; no conflict in changed-head scope |
| #505 `edb877ba9dab` | Make audio lock test wait deterministically | – | unchanged; no conflict in changed-head scope |
| #506 `4b35dae9c90b` | Hide the Get Info mood line for a dead fish | – | unchanged; 1 conflict(s): #605 |
| #507 `357ab5d6c27e` | Give the Flatpak the session bus its global menu needs | – | unchanged; no conflict in changed-head scope |
| #508 `5ff806cf1b83` | Trim whitespace in release version markers | – | unchanged; no conflict in changed-head scope |
| #509 `44480799e461` | C25-14: read the mineral total without the 16-bit wrap | – | unchanged; no conflict in changed-head scope |
| #510 `c279532e1464` | Report an .azpack drop honestly when no fish art is usable; folders of only pictures or sounds say "Added …" | – | head updated after the pair snapshot; before that 3 conflict(s): #584, #596, #602 |
| #511 `a1e1238415ca` | Stamp a catch-up death at its chunk's start, not its end | – | unchanged; 1 conflict(s): #578 |
| #512 `fec60c20dd27` | C25-15: exhale CO2 in step with the O2 consumed | – | unchanged; 1 conflict(s): #578 |
| #514 `93a16977210b` | Fail the smoke test's quit step when the tank's save errored | – | unchanged; 2 conflict(s): #552, #588 |
| #515 `f31b85cb48ea` | Cover malformed resource maps | – | unchanged; no conflict in changed-head scope |
| #516 `a48a5a630e50` | Include sick and dead counts in Copy Summary | – | unchanged; no conflict in changed-head scope |
| #517 `48f3110a78ee` | Preview machines with the tank they would run | replaces closed #503 | unchanged; no conflict in changed-head scope |
| #518 `7e4b0f5f0eca` | Announce tank commands in a polite live region | – | unchanged; 6 conflict(s): #552, #555, #586, #588, #590, #600 |
| #519 `60229129e30b` | Preferences at small windows: consolidated fix (replaces #524, #574, #576) | replaces closed #524, #574 and #576 | moved; no conflict in changed-head scope |
| #520 `8af28395579a` | Fail the package builds when dist/ drifts from WEB_FILES | – | unchanged; no conflict in changed-head scope |
| #521 `94f653216073` | Batch the waterline's fillRects into equal runs | – | unchanged; 1 conflict(s): #578 |
| #522 `3dc7fa3e2e4c` | Show dissolved food in the Tank Stats Water tab | – | unchanged; 4 conflict(s): #560, #562, #595, #605 |
| #523 `c9bd853bd989` | Cancel an in-flight install when its add-on is removed (C24-01) | – | unchanged; no conflict in changed-head scope |
| #525 `30dc0a8f12d8` | Keep the alert frame and buttons visible when text is tall | contains closed #531; coordinate with #598 | moved; 6 conflict(s): #477, #526, #535, #550, #558, #575 |
| #526 `3410edff90bf` | Add Tank > Revert to… with a dated autosave ring (W-14); carries #482's newer-tank offer | contains #482; use the combined head or land the base first | head updated after the pair snapshot; see Conflicts |
| #527 `f3342474676e` | Fix speed-label typography and Overview column alignment | – | moved; no conflict in changed-head scope |
| #528 `764183d68535` | Make the view-only tab honest without crying wolf | – | unchanged; 4 conflict(s): #551, #552, #588, #607 |
| #529 `ca25cf38ce85` | Harden verify script startup and cleanup | – | unchanged; no conflict in changed-head scope |
| #530 `dd2dd142d7fc` | Correct README download and launch instructions | – | unchanged; no conflict in changed-head scope |
| #532 `d3b72aa6a968` | Hint at a slow connection during the starter listing | – | unchanged; 1 conflict(s): #599 |
| #533 `6ecf0696cd4b` | Keep deferred sounds' pan and re-sync the volume thumb | – | unchanged; no conflict in changed-head scope |
| #536 `939fe71fb607` | Restore client windows by work area, never as a sliver | – | unchanged; no conflict in changed-head scope |
| #537 `38378115292f` | Prioritize sick and starving fish in care hints, name all sick fish (F4+F9); a dead fish is never hidden | contained in #595 and #580 | head updated after the pair snapshot; see Conflicts |
| #539 `32ab7b8aed47` | Name the worst out-of-band water reading in the care hints | – | unchanged; 4 conflict(s): #560, #562, #595, #605 |
| #540 `bed3731ed0ef` | Add regression tests for untested tank rules | – | unchanged; 1 conflict(s): #555 |
| #541 `11deb5ab1f08` | Add deterministic damaged fixture generator | – | unchanged; no conflict in changed-head scope |
| #542 `1de852bd1a65` | Re-snap the raster when the device pixel ratio changes without a resize | – | unchanged; 1 conflict(s): #607 |
| #543 `3d3096a2d700` | Add CRT pointer-mapping verification script | – | unchanged; 1 conflict(s): #585 |
| #544 `02387498cf8f` | Limit a case-swap resize to the work area under Wayland too | – | unchanged; no conflict in changed-head scope |
| #545 `0824ecb11b65` | Add a "Choose files…" button to Import Add-ons | – | unchanged; 2 conflict(s): #584, #602 |
| #546 `36bdcd0ac5b9` | Add a quiet empty-tank hint that names the next step (B2) | – | unchanged; 3 conflict(s): #584, #596, #602 |
| #547 `5be419cacb08` | Cache the Get Info card's box instead of reading it every frame | – | unchanged; no conflict in changed-head scope |
| #548 `45c5bdbb0864` | Add owner-protection rule regressions | – | unchanged; no conflict in changed-head scope |
| #549 `0cd70dccc6af` | Welcome text: drop the AquaZone reference, name the payoff (U2) | – | unchanged; 1 conflict(s): #599 |
| #550 `0efd237b4ffd` | Let a tank reloaded after a crash take its lease back | – | unchanged; 1 conflict(s): #525 |
| #551 `993e9671c107` | Add a "Keep screen on" switch for Android (off by default) | – | moved; 1 conflict(s): #528 |
| #552 `02025a9a0693` | Add Export Tank and Import Tank to the Linux app menus; direct-write and chmod repairs | based on #491; #588 is based on #552 | head updated after the pair snapshot; see Conflicts |
| #554 `b702640d2af0` | Take a Picture through the tube: opt-in CRT capture (F3) | – | unchanged; no conflict in changed-head scope |
| #555 `c481ce808a8c` | Add saved-tank regression coverage | – | moved; 8 conflict(s): #518, #540, #559, #571, #586, #590, #597, #600 |
| #556 `9c7e85c31f39` | Ship a monochrome layer for Android 13+ themed launcher icons | – | unchanged; no conflict in changed-head scope |
| #557 `a2e49e09daea` | Turn On Sound: dock in the menu bar at short viewports (B3) | – | unchanged; no conflict in changed-head scope |
| #558 `ea0e8d2525fd` | The Sit Report: a neighbour's note after more than a day away (W-18) | decision of the owner only for changing feeder-away behavior; coordinate with #608 and #575 | unchanged; 2 conflict(s): #525, #608 |
| #559 `b94438c904fc` | Keep keyboard focus inside the modal overlays and return it on close (F5) | – | unchanged; 5 conflict(s): #555, #586, #590, #597, #600 |
| #560 `5e8e3b326e9a` | Variant D: early murk/gasping at 1.2 mg/L, food refusal stays at 3.5 mg/L (owner decision) | decision of the owner | head updated after the pair snapshot; see Conflicts |
| #561 `cc3963d0c784` | Document FishLife.resilience as unused (C25-16), pin its behavior | – | unchanged; 1 conflict(s): #488 |
| #563 `77f8f3b77c36` | Decode dropped packs off the tank's thread; one drop at a time; a silent worker is noticed | – | head updated after the pair snapshot; see Conflicts |
| #564 `aade64cfa4be` | Memoize the fork peel per input array (no double BinHex decode) | – | unchanged; no conflict in changed-head scope |
| #565 `a6afd39d28dc` | Thermometer: quiet bracket marking the shared ideal temperature band (F8) | – | unchanged; 1 conflict(s): #597 |
| #566 `7bc7a5f6ea53` | Name tags: write styles only when they change (tests-first; not faster) | – | unchanged; no conflict in changed-head scope |
| #567 `4642aa3ec8de` | Pause the tank WebView while a panel covers it on Android | – | unchanged; 1 conflict(s): #572 |
| #568 `323bc3588a54` | F-17 (smallest honest part): sex, pair coupling, visible pregnancy, fry with parents | decision of the owner | unchanged; 1 conflict(s): #560 |
| #569 `e8722d90d6ec` | Add window-gallery.mjs: contact-sheet screenshots of every window | – | unchanged; no conflict in changed-head scope |
| #570 `d12465bd0921` | Repaint the menu-bar clock on each wall-clock second (L-04) | – | unchanged; no conflict in changed-head scope |
| #571 `e748a9b08245` | Grow menu bar touch targets on coarse pointers without repainting the strip (F6) | – | unchanged; 5 conflict(s): #555, #586, #590, #597, #600 |
| #572 `cd06f4fcba2a` | Save the tank from onPause, onStop and low-memory trims on Android | – | moved; 1 conflict(s): #567 |
| #573 `c15f595dac72` | Persist dropped .azpack folders across restarts under their folder's name; fish pictures survive a restart | – | head updated after the pair snapshot; see Conflicts |
| #575 `26ac0d2936a7` | Keep a diary a keeper can read | coordinate with #608 and #558 on the diary order | unchanged; 2 conflict(s): #525, #608 |
| #577 `7181730ec1f7` | Give Overview's Status column more room on narrow windows | – | unchanged; no conflict in changed-head scope |
| #578 `63f848d0c9cb` | Auto-feeder looks before it feeds: no pinch onto uneaten food or sated fish | decision of the owner for the remaining high-speed movement issue | new; 4 conflict(s): #501, #511, #512, #521 |
| #579 `2627e26be01e` | Needs the owner's decision: dose during catch-up now cures fish | decision of the owner | new; no conflict in changed-head scope |
| #580 `035aab69d75a` | Ammonia and nitrate hints from the most sensitive living fish (2 and 20 mg/L for default fish); builds on #595 | contains #595; merge #595 first or this one alone | head updated after the pair snapshot; see Conflicts |
| #581 `43370e5d156f` | Test the Linux shell's GTK side without GTK | – | new; no conflict in changed-head scope |
| #582 `2279049b5aa7` | Bound the decoded-sound cache: 24 MB budget, oldest-unused-first, playing never evicts (L-05/P-04) | – | new; 1 conflict(s): #487 |
| #583 `10695a7ff1e7` | Correct original simulation documentation | – | new; no conflict in changed-head scope |
| #584 `d1f8ed4b58ea` | Cap the total bytes read from a drop before any is read | based on #573; reconcile byte cap with Android storage | new; 8 conflict(s): #477, #485, #510, #545, #546, #563, #596, #602 |
| #585 `bc6e64a0d8cf` | Add verify-first-hour.mjs: the first hour as one browser script, extended with a synthetic server and input paths | – | new; 1 conflict(s): #543 |
| #586 `ad2b734a4c29` | Let the Tab key reach the tank, name the keys, and ring the glass (F7) | – | new; 7 conflict(s): #518, #555, #559, #571, #590, #597, #600 |
| #587 `e57307588a79` | Museum fixtures: real saves from every released version + load test | – | new; no conflict in changed-head scope |
| #588 `96f2a836eb0d` | Show a crash panel (Try Again, Export the Last Saved Tank) after the last reload on Linux | based on #552; coordinate with #591 | head updated after the pair snapshot; see Conflicts |
| #589 `d1365db7cf9e` | Trim cached add-on listing pages in IDB: page: keys + pagestat:, 8 MB / 64-page LRU cap (L-06) | – | new; no conflict in changed-head scope |
| #590 `40f444686d7d` | Zen desk fill: only the glass, whole-number device scale, resting pointer (F4) | decision of the owner | new; 7 conflict(s): #518, #555, #559, #571, #586, #597, #600 |
| #591 `e01d9f67dfe2` | Crash page with Try Again and Export the last saved tank (Mac, Android), common wording | coordinate with #588; native runtime not run | head updated after the pair snapshot; see Conflicts |
| #592 `399f9c3e34ad` | Read classic HFS disc images and raw HFS volumes (reader in core/data) | – | head updated after the pair snapshot; see Conflicts |
| #593 `f8eb01d7c0ab` | Fit scenery before deleting the old map entry | – | new; no conflict in changed-head scope |
| #594 `9e21c6dba4fd` | Add machine-name fit regression test | – | new; no conflict in changed-head scope |
| #595 `20b464104447` | Care hints: safe low-oxygen cures only, feeding about two pellets per fish a day (contains #562) | contains #562; merge only this one; low-oxygen cure naming is this review's choice, not the owner's | head updated after the pair snapshot; see Conflicts |
| #596 `feed22351963` | F-42: own photo as backdrop; newest drop wins, unreadable store keeps the photo, undo stores before it shows | decision of the owner (new feature) | head updated after the pair snapshot; see Conflicts |
| #597 `077cc807dc1d` | Read the thermometer strip without a mouse: bare T and a long press (F8) | based on #518; release-knock behavior needs owner sign-off | new; 13 conflict(s): #489, #491, #499, #535, #552, #555, #559, #565, #571, #586, #588, #590, #600 |
| #598 `8954bc61d900` | Replace per-alert bindDialogKeys with one page-owned keydown listener | – | new; no conflict in changed-head scope |
| #599 `cbef79dc0b24` | Build the first-launch welcome after the tank's first ticked frame | – | new; 3 conflict(s): #485, #532, #549 |
| #600 `7368dd681136` | Name tags: a sleeping fish isn't marked | decision of the owner for sleeping-tag visibility | new; 7 conflict(s): #518, #555, #559, #571, #586, #590, #597 |
| #602 `94db89f0b6f8` | Drop an HFS disc image: backdrops, gravels and packs; one byte limit, compressed-image alert and grouped list after repair | on top of #592 | head updated after the pair snapshot; see Conflicts |
| #603 `b7a724129596` | Use the painted body box for sim extents and hit tests | – | new; no conflict in changed-head scope |
| #604 `cee0fcd28e02` | Document why the Grvl gravel depth record stays unapplied | decision of the owner only if the gravel record is applied later | new; 2 conflict(s): #573, #596 |
| #605 `3080da7f1ce9` | Old-age label and hint: say 'Old', not 'Weak', when a fish is past 80% of its span | stacked on #595 (through #562) | new; 6 conflict(s): #497, #506, #522, #539, #560, #580 |
| #606 `23522787eeb6` | Large text at small sizes: grow Get Info and Tank Stats rows with the font | – | new; no conflict in changed-head scope |
| #607 `8e6b5078c7ac` | Fix stale layout after window resize: observe the machine element (0/200 wrong; main 100/200) | – | new; 4 conflict(s): #482, #526, #528, #542 |
| #608 `8afbd34b4645` | Journal life events in collectEvents, before the save can land | coordinate with #575 and #558; one collectEvents recording point; diary line before the branch that leaves the first frame | new; 4 conflict(s): #558, #563, #575, #591 |
| #610 `57a7bc668518` | Carry plant chemistry through offline catch-up | – | new; not in earlier pair snapshot |
| #611 `536454543058` | Open Get Info from a held touch | replaces closed #535; with #597 the strip is asked first | new; not in earlier pair snapshot |
| #612 `a553ed906f97` | Follow the timer schedule for moonbeams, not the lamp switch | replaces closed #534 | new; not in earlier pair snapshot |

### Closed and merged drafts

Every branch is still there, so each of them can be reopened.

| Draft | State | Reason |
| --- | --- | --- |
| #502 | closed | Duplicate of #511; #511 also handles out-of-visit events at the current minute. |
| #503 | closed | #517 draws the same air strip and waterline in the machine previews and also shows the pixel fish of a fresh tank. |
| #524 | closed | Superseded by the consolidated #519 Preferences fix. |
| #531 | closed | Contained in #525; the small-window rule and fixed-button layout are combined there. |
| #534 | closed | #612 removes the same moonbeam at noon and keeps the one at night while the lamp is off. |
| #535 | closed | #611 adds the same gesture; it also works in a paused tank, keeps the fish the finger started on and names the gesture in the help. The gesture rules here (`web/touchgesture.ts`, 13 unit tests) are worth taking over. |
| #538 | closed | Superseded by #539's broader out-of-band water-reading hints. |
| #553 | closed | The desktop alternative was replaced by #491 on Mac with #552 on Linux, including Auto-Feed and file exchange. |
| #562 | closed | Contained in #595; closed in its favour. |
| #574 | closed | Superseded by the consolidated #519 Preferences fix. |
| #576 | closed | Superseded by #519; the earlier narrow-slider overflow is not an open draft. |
| #601 | merged | Fast-forwarded into #562 and now carried in #595; it is no longer an open draft. |
| #609 | closed | #483 covers the same sickness-vitality knockdown. |
| #613 | closed | #485 already explains refused imports in a view-only window. |

### Recommended merge order

This is a recommendation. Of a stack, take the later draft, which contains the earlier one.

1. **Earlier repair, not from this round:** #476 first. It repairs the flaky Linux quit test.

2. **Repairs losses and protects saved tanks:** #511, #482, #526, #528, #480, #486, #550, #555, #587, #514, #491, #552, #481, #578, #608, #575.
   #526 contains #482; #552 carries #491; #608 and #575 need the single-recording resolution described above. #481 precedes #578. When #608, #575 and #558 are combined, the diary line must stand before the branch that leaves the first frame.

3. **Decision of the owner before behavior changes:** #483, #509, #512, #560, #568, #579, #590, #596, #600.
   These change simulation, breeding, water, Zen, photo or sleeping-tag behavior and are not automatic merges.

4. **Need a hand when merged:** #537, #605, #567, #572, #588, #591.
   #537 is contained in #595 and #595 in #580, so #580 alone brings all three. #605 follows them. #567 with #572 and #588 with #591 conflict in the text; the solutions stand under "Conflicts".

5. **Fish, water, medicine and care:** #484, #478, #539, #516, #522, #497, #558, #561, #565, #595, #580, #610.
   #595 contains #562 and precedes #580. #558, #575 and #608 need the diary ordering above.

6. **Imports, add-ons and data limits:** #495, #496, #494, #500, #510, #545, #485, #515, #523, #563, #564, #573, #584, #589, #592, #593, #602.

7. **Interface, accessibility and small windows:** #559, #519, #527, #499, #525, #532, #549, #477, #518, #506, #517, #546, #554, #557, #570, #571, #577, #586, #594, #597, #598, #599, #606, #607, #611.

8. **Sound, rendering and performance:** #542, #547, #487, #493, #533, #521, #501, #566, #582, #612.

9. **Native Mac, Linux and Android shells:** #489, #498, #520, #536, #544, #507, #492, #551, #556, #490, #581.

10. **Scripts, tests and documentation:** #540, #548, #479, #505, #488, #504, #508, #529, #530, #541, #543, #569, #583, #585, #603, #604.

The groups name every open draft of this round once. Run the type check and the tests after each group, especially after the care hints, the diary, the Android lifecycle and the crash panels.

### Conflicts, and how the throwaway tree solved them

Two kinds matter here: places where git stops, and places where git merges without a word and the result is wrong.

- **#526 with #602 (git says nothing).** #526 splits `removeAddon`, and git puts #602's group test into the wrong half. Every Remove then throws `ReferenceError: hit is not defined`. `removeAddonNow` needs `addonMatch(url)` with `{group, hit}`. The type check finds it.
- **#480 with #563 (git says nothing).** A dropped file that waits in the queue starts even if the window has lost the tank in the meantime, and then says "Added …" for something this window can't save. At the start of the queued run in `importDroppedFiles`, beside the `tankEpoch` check, ask `claim.owned` and otherwise answer "This copy of the tank is view only." Don't ask `dropAllowed()` there: an open alert must not swallow an accepted drop.
- **#480 with #482, #526, #528, #550, #573, #585 and #602.** #480 replaces `tankOwner` by the live `claim.owned`; every remaining use has to follow. The offer of a newer tank becomes `else if (claim.owned && sidecarOffer !== null) offerNewerTank(sidecarOffer);`. In `claimTank`, #550's recovery after a crash and #480's behavior on a store that can't be written both stay.
- **#482 with #526.** `saveTank` looks at `sidecarOffer` first, then at the claim, and then writes with the autosave ring giving way. The full-store check of #585 also has to remove `finsical:tank:autosaves`, because the ring otherwise makes room and the save succeeds.
- **#560 with #537, #539, #580 and #595.** Keep #560's feeding gate in `advice()`: `const canFeed = w ? w.organics < REFUSE_ORGANICS : water > QUALITY_SEEK;`. With the old gate and the new scale the hints stop saying "feed" long before the fish refuse food, and an owner who follows them loses 9 to 16 of 24 fish in 90 days. `web/goodowner.test.ts` then has to ask `foodRefused(a)`, and `deriveWater` takes `a.organics` when it is there (#522 sends it).
- **#537 with #539.** #537's order of hints wins; the reading outside its range becomes a water problem of urgency 7.
- **#580 with #539** (`web/main.ts`). Both add an import from the care hints; keep `waterReadings`, `worstOutsideIdeal` and `tightestLimits`.
- **#573 with #510.** The call becomes `azpackDropMessage({idx, spawned, tag: name, hasSprites, hasImages, hasSounds, full})`, with the folder's name instead of the manifest's tag. When the pack is taken away while it is being stored, the sentence about reading the files has to go before the early return.
- **#573 with #480.** The browser check of #573 asks `claim.owned` instead of `tankOwner`.
- **#611 with #597.** One touch path in `onTankDown`, with the thermometer strip asked first. The shared feed-or-knock function needs one name.
- **#567 with #572** (`MainActivity.java`). #572's `LifecycleOrder` owns "started" and "paused". #567's `onPanelsChanged` sends `PANELS_COVERED` and `PANELS_UNCOVERED` into it.
- **#588 with #591** (`macos/Finsical.swift`). Keep both handlers, `saveTank` and `exportSavedTank`. `didFinish` keeps `tankReady` and resets `crashPagesShown`. The build copies `crashed.html` and keeps `pack-decoder.worker.js` from #563.
- **#563 with #495, #496, #584 and #602.** Keep the size limits of the decoders and the pauses between slices. `importDroppedFiles` returns the queue's promise and notes the epoch when it is called; the byte limit of #584 runs before a pack is read.
- **#558, #575 and #608.** One record per event, in `collectEvents`. The diary line stands before the branch that leaves the first frame. `docwin.ts` is the only home of the document window.
- **#481 with #511.** The feeder clock now appears in `toJSON().clocks`; the test from #511 has to expect it.
- **#596 with #563.** Dropped photos queue one after another, so two scenarios of `verify:photo-backdrop` check the order in the queue instead of two decodings at once.
- **`package.json`.** Keep all new `verify:` scripts. After #608, git leaves the build and dev lines twice.

### Owner decisions and behavior changes
No draft below is permission to merge. Each paragraph records the current behavior, the proposal and its measurements, and what changes for an existing tank. Drafts marked as owner decisions remain drafts until the owner decides.

- **Feeder clock and high-speed movement (#481, #578).** Today the feeder uses swim ticks while hunger uses the speed-scaled aquarium clock. The proposal moves the feeder to a persisted aquarium clock and makes #578 feed only when fish are hungry and no pellets remain. #481 uses 45 aquarium minutes and one event per 360-minute catch-up chunk; #578's real-app 100x one-fish run improved from quality 0 and dirt 99 to quality 0.993 and dirt 5. A separate measurement found that at 100x fish receive only 0.3 movement ticks per tank-second, and a 24-fish feeder-only tank loses 20 fish even with clean water. Existing tanks change feeding after speed changes and long absences; the new feeder clock is optional and defaults to zero on old saves. The owner must decide the remaining movement/catch-up policy before further tuning. #595 changes only the hint's amount wording; it does not settle feeder quantity or finite supply.

- **Sickness vitality knockdown (#483).** Today infection lowers vitality once, and the next age step recomputes it from the age curve. The proposal keeps the disease's knockdown until recovery, as the simulation document describes. A probe showed vitality 50 becoming 41 on infection and returning to the curve after one age step. In the 90-day overstocked, underfed 24-fish comparison, the base kept 4/24 alive while the merged tree kept 0/24; isolating #483 reproduced that loss. Existing sick tanks can therefore lose fish sooner in a starving tank. The save format does not change, but the owner must approve the behavior or soften the knockdown.

- **Mineral reading (#509).** Today the mineral reading deliberately reproduces a signed 16-bit wrap, while the water-change shock path uses the unwrapped total. The proposal uses the plain truncated calcium-plus-magnesium total in both paths. The old calculation reads 500 mg/L as -155 mg/L, and reachable totals can flip sign. Existing tanks get different displayed hardness and shock decisions, especially in very hard water. This is a computed reading, not a save-format change; the owner should confirm that removing the historical wrap is the intended fidelity choice.

- **Carbon dioxide production (#512).** Today CO2 uses a different constant and divisor from oxygen use. The proposal makes CO2 follow the same per-litre relationship as O2 consumption. In the recorded 90-day model, CO2 reached 41.0 mg/L in 20 L, 25.4 in 50 L, 20.2 in 100 L and 16.3 in 400 L; the 20 L tank reached pH 6.59. Existing tanks can acidify differently over months, especially small tanks. The original constant should be confirmed before changing balance; saved tanks remain readable.

- **Large-tank medicine doses (#484).** Today a release is capped at 72 ml, so a tank larger than about 432 L can remain below an acting concentration forever. The proposal derives the cap from tank size so a label dose can act. Existing large tanks start dosing when they previously banked medicine indefinitely. This changes dose timing rather than the save format; it should be reviewed together with the catch-up dosing decision.

- **Medicine during a hidden-tank catch-up (#579).** Today a gap over 60 minutes dissolves medicine and applies its water cost without curing fish. The proposal lets the dose act during catch-up. In the recorded probe, a 70-minute gap changed curing from zero to -4/-32/-80 sickness for 1/8/24 fish; a 480-minute gap changed a worsening result to -7/-56/-140. Existing tanks with doses in progress will now cure while hidden. A separate rate issue remains: a 300 ml dose takes about four hours live but about 30 hours in the measured catch-up path, because only one capped chunk is released per visit. The owner must decide both whether curing should occur and whether dissolution should be proportional to elapsed time.

- **Medicine strength and care hints.** The latest 20-seed report shows that all medicines cure every covered disease on both live and catch-up paths when #579 is present. The useful differences are dose count and oxygen cost, not success versus failure. #562 is closed and contained in #595. The cure-naming policy is listed below as this review's choice, not the owner's. Existing tanks keep their current medicine behavior unless a separate dosing change is approved.

- **Chlorine Remover's ammonia tradeoff (#595).** The medicine table adds 2.5 mg of tank-total ammonia per dissolved ml; at the 100 L label dose (50 ml), that is +1.25 mg/L and a 2.5 mg/L oxygen cost. The earlier #562 hint sent owners to dose after water changes, and the saved twice-daily grid recorded 122 ammonia deaths. Current #595 makes the chlorine hint silent below 0.3 mg/L and otherwise says it gasses off, never naming Chlorine Remover; its recorded after-grid had zero ammonia deaths. A copy-only hint change does not alter tank chemistry. Any change to the dose or water chemistry remains a separate owner decision.

- **Feeding and water-change routine (#595).** Today's one-pinch hint is too small for the faithful hunger clock: in the recorded 100 L, 90-day model, daily hint-following produced 798 deaths, all starvation; weekend-only visits still starve fish between visits. #595 changed mean daily survivors from 0.5/3.2/5.1/7.6 to 1.0/6.0/11.7/23.0 of 1/6/12/24 fish; twice-daily after-values were 1.0/6.0/11.9/23.9. It now names about two pellets per fish per day and warns that more rot. A fixed routine of two pellets per fish per day, a 25% water change every three days and first-sick dosing kept 100/98/92/98% alive in the recorded control runs. The measurement used real Sim plus `deriveStats()`, 100 L, 90 days and 10 seeds per cell. Real browser clicks, real-art fish and auto-feeder behavior remain unchecked. Existing tanks keep their simulation behavior because #595 changes hint text only; feeder quantity and finite supply remain separate owner decisions.

- **Murk, gasping and food refusal (#560).** Today these gates appear only after weeks of overfeeding; casual care keeps organics at or below about 0.05 mg/L and oxygen near saturation. Variant D proposes `MURK_ORGANICS = 1.2` for visible murk and gasping while keeping a separate `REFUSE_ORGANICS = 3.5` refusal edge. The recorded measurements say deaths were identical in all 24 runs and both safety continuations, but the feeder table also lists small A/D differences (34/35, 43/44 and 9/10 deaths), so that summary is not independently reconciled. Visible murk arrived earlier, while refusal days stayed 23/33/90. An early refusal edge was rejected because it starved overfed tanks. Existing tanks see cloudier water earlier but do not lose the old refusal threshold or gain a save-format change. The owner must approve the visible default and see this evidence caveat. Together with the new care hints it needs the feeding gate named under "Conflicts"; without it the hints starve a tank of 24 fish.

- **Fish resilience (#561).** Today resilience is rolled, saved, reduced by sickness and restored by cure, but no simulation rule reads it. #561 documents and pins that behavior. The alternative is to wire it as a sickness-damage damper, `damage *= 1.5 - resilience/99`, or remove the field deliberately. The measured damper changed disease deaths from six to three in one starving 24-fish care run, with total deaths unchanged and no effect in the feeder run. Wiring it changes existing sick tanks; removing it requires a save-field decision. The owner must choose a consumer or removal rather than inventing semantics.

- **Sex, coupling, pregnancy and parents (#568).** Today a healthy breeding-age pair gets a daily roll and produces fry immediately, with no sex, coupling, eggs or ancestry. The draft derives sex from the fish id, uses a 15% then 50% coupling roll and makes fry arrive one tank day later as a placeholder for the unparsed species egg time. The documented healthy-pair interval is about 13 tank days. Existing tanks would breed only from male/female pairs and would pace the next birth differently; optional save fields are ignored by the older released reader in the draft's compatibility check. The owner must approve this product change and the remaining original rules.

- **Zen desk fill (#590).** Today Zen hides the chrome but leaves the case visible, uses fractional letterboxing and never rests the pointer. The proposal shows only the glass at the largest whole-number device scale, centers it on a black surround and hides the pointer after 2.5 seconds without movement. The draft reports a 960x600 glass at 3x in a 1000x760 window, 1600x1000 at 5x in 1920x1080, and a centered 320x200 glass on a phone; its browser check went from five failures on the base to nine passes. This changes what Zen looks like, not saved tank state. The owner must decide whether that new meaning is wanted. The remaining Zen follow-ups are listed in the residual backlog.

- **First-run backdrop.** The starter set currently chooses a dark `Back03` image that can make the foreground plant hard to read. The proposal is a clearer backdrop or no backdrop for a new tank. This is a content and first-impression decision, not a simulation fix. It should affect only newly created starter tanks; an owner's existing saved backdrop should remain untouched.

- **CRT and non-CRT raster scaling.** Today the non-CRT path snaps to integer device pixels while the CRT path can use fractional scale. At device pixel ratio 2 and a 1.9 fit, the recorded paths drew at 1.5x and 1.9x respectively, a 128 CSS-pixel difference. Aligning them would change the raster and the look of every existing tank. The owner must choose the intended crispness/fill policy and measure both paths before changing either one.

- **Case art at night.** Today only machines with a glass-render marker dim their case art; other cases stay at daytime brightness. A mockup using the shared sun factor changed the measured plastic color from (213,202,188) to (128,118,102), or (110,97,74) with the lamp treatment, while the water rectangle stayed pixel-identical within one level. Applying that treatment would change every existing tank's night appearance, including rear-shell and menu-bar choices. The owner must approve the rule and those scope choices; no mockup is a merged default.

- **Daytime effects and CRT cost.** Daytime shaft, caustic and glint work measured about twice the night script cost, and CRT-on work measured about 0.16-0.25 seconds per second versus 0.020-0.030 with CRT off in software rendering. Caching static shafts, quantizing caustics, merging decor sway or adding a simpler tube would change pixels or defaults. The owner must decide whether to trade appearance for all-day cost after a real-GPU measurement; the software numbers do not prove a hardware improvement.

- **Hidden demo day/night cycle.** Today hidden ticks freeze the demo light phase while biology catches up. The proposal is either to document that deliberate behavior or drive large gaps from the wall clock. Changing it alters what an owner sees when returning to a hidden tank, although it does not alter saved fish state. The owner must choose the behavior explicitly.

- **Care-hint layout.** The two-hint cap is a deliberate small-window layout choice. #537 and #562 improve priority and medicine context, but critical hints can still be crowded out. The owner must decide whether to enlarge or reflow the layout rather than silently dropping information. This is an interface decision; it does not require changing tank simulation state.

- **Dead-fish ammonia hint.** The hint asks the keeper to remove a body, but the review calculated only about 0.1 mg of ammonia per day for a 20-pixel fish in a 100 L tank, too small to explain the reading by itself. The owner must decide whether the constant is wrong or the hint should be reworded. Changing the constant would alter existing tanks' water chemistry; rewording would not.

- **Your own picture as a backdrop (#596).** The base drop path accepts the supported BMP and Mac picture forms, not a general PNG/JPEG/GIF photo pipeline. #596 implements the requested EXIF-aware decode, cover-crop, Mac 256-color palette with Bayer 8x8 dither, one indexed backdrop in IndexedDB, one-session undo, 40 MP/30 MB pre-decode limits, keeps the newest of several dropped photos, and keeps an unreadable photo at launch instead of deleting it. An undo stores the old photo before it shows it. Its 20 browser scenarios and 1,389 unit tests pass. The photo is not included in tank export. Existing tanks are unaffected until a picture is explicitly imported. The owner must approve this new feature and the export limitation.

- **Installed add-on packs and cache eviction.** Installed packs are only marked recently used on restore and can still be evicted, which can break offline restore. Pinning installed packs is recommended but changes cache behavior. No eviction regression has been run for this policy. The owner must decide whether installed add-ons deserve a hard offline guarantee; the listing-cache cap in #589 is a separate issue.

- **Live-mode hunger clock.** Today `stepHunger` returns `wait` for live steps of 60 minutes or less, so continuous live simulation does not digest or starve fish in the same way as catch-up. The proposal is to accumulate a live hunger clock like the filter, food and waste clocks. That changes hunger, waste and nitrate behavior in existing continuously running tanks. The owner must decide whether the present live/catch-up asymmetry is intentional before changing it.

- **Cased-layout resize transient (#607).** Today the window resize event can fire before `machineEl` has settled, leaving `layoutMachine` with a stale height: the recorded 1000x760 to 340x330 probe stayed at 295 px instead of 310 px after 5000 ms. Across 200 window sizes, main was wrong in 100 of 200 and #607 in 0 of 200. #607 adds a `ResizeObserver` and produced the fresh-open 310 px layout. A throwaway union with #542 kept both device-ratio and element-size observers and passed four tests plus typecheck. Any broader shared overflow rule still needs an owner decision and desktop/phone regression evidence.

- **Reduced-motion Clean Up.** Some ripples, splashes and the grid line-up still animate while other effects are gated by reduced motion. The proposal is to make Clean Up snap under that setting while retaining direct-manipulation feedback. This is an accessibility choice and does not change saved tank state; the owner should approve it rather than having a broad animation change slipped into a performance patch.

- **Unusable add-on row contrast.** The dimmed row color is about 3.54:1 against white. It may be an intentional disabled-state exemption rather than a defect. The owner or a designer must sign off the retro disabled style before changing it; no tank behavior is involved.

- **Synthesized sounds and Turn On Sound.** An alert's synthesized beep can create an audio context and leave the Turn On Sound hint visible on a tank with no sound files. The owner must decide whether synthesized sounds count for that hint, and whether to suppress or explain it for synthesized-only tanks. This is a copy and audio-state policy, not a saved-tank change.

- **Ambient volume and Defaults.** There is only master volume and an ambience switch; a separate ambient-volume slider and a Defaults action that preserves Mute do not exist. Adding them changes the Sound pane layout and must preserve existing Mute semantics. This is a product decision, not an automatic consequence of the sound-cache work.

- **Go Away and scheduled care.** #558 supplies a return report, but there is no Go Away lock, away start/end model, or feeder and water-change schedule. Adding one changes what happens while a tank is hidden. The owner must decide that behavior before implementation; the return report alone does not settle it.

- **Crash exhaustion and saved-tank recovery (#588, #591).** The shells can show a blank window or different panel wording after repeated renderer failure. The drafts propose a common title and text, a saved-tank line read from the store, `Try Again` and `Export Saved Tank…`, and, after a second consecutive failure, `Start with an Empty Tank` while preserving the old save under a sidecar key. They must not promise that nothing was lost. Current #588 and #591 have textual conflicts in `macos/Finsical.swift:545-558` and `724-821`; no Mac build or native crash/export runtime check was available. The owner must decide the recovery and storage-failure behavior before a combined landing. Existing saves must never be deleted.



- **Startup storage rule.** An earlier #551 head called `localStorage.setItem` during module evaluation; with a full or forbidden store the tank page threw `QuotaExceededError` and did not become visible. Current #551 reads at boot, writes only when the owner changes the switch, and guards both the write and bridge call. For all future code: do not write storage at startup, guard storage and bridge failures, and test with every write throwing. The recorded passing probe reported `tankVisible=true` and no page errors; it was not independently rerun here.

- **Care-hint cure naming (#595, contains #562 and #601).** This is a choice of this review, not the owner: care hints name only cures that cost little oxygen. Methylene Blue at the label dose costs 13.5 mg/L of O2 at 100 L and cures nothing Green Remedy does not, so it is not named even with a warning. The owner has not decided this and can still choose otherwise. This is a hint-text policy, not permission to change dosing or existing tank chemistry.

### Residual ideas and unfinished remainders

These entries are not merged work. A draft reference means that an open draft covers part of the subject; the listed remainder still needs implementation, verification or an owner decision. Entries are grouped like the original backlog, with correctness and ownership before optional novelty. Repeated reports of the same subject have been consolidated. Found-by labels name review areas, not people.

#### Priority queue: correctness and responsive behavior

1. **Use one byte limit for desktop tank imports** — `web/tankmodel.ts:69-82`, `web/main.ts:566-575` (current desktop drafts #491/#552). Known: the closed alternative exposed a UTF-16-character versus UTF-8-byte mismatch, and the current picker path still needs a pre-read byte check. A valid 6,000,038-byte file with 3,000,038 characters was accepted by that alternative's page but rejected by its shell. Next: check `File.size` and UTF-8 bytes before reading, align shell and page, and add a multibyte boundary test. Found by: docs/scripts review.

2. **Finish native desktop file limits and failure reporting** — `linux/finsical_shell/shell.py:526-628`, `macos/Finsical.swift` import/export (#491/#552). Known: #491 still only logs an over-8-MiB export instead of calling its saveFailed alert; native shell reads and portal/Mac panel failures need current-head verification. #552 now reports non-truncating writes and best-effort chmod, but that does not prove every dialog path. Next: bound reads, make over-limit and write failures visible, and test portal and Mac panels. Found by: docs/scripts and native shell review.

3. **Preserve or explicitly specify truncated Python sprite-stream behavior** — `tools/az/fsh.py`, `tools/az/emit.py`, `core/data/fsh.ts` (#495/#563). Known: the pre-decode atlas cap works, but a truncated Python stream can change a formerly valid prefix into rejection; #563 also rewrites this decoder and currently conflicts with #495. Next: preserve prefix compatibility or document and test the new limit, then resolve the decoder integration. Found by: test review, import review.

4. **Prove the Python BMP flood fix with a resource assertion** — `tools/az/img.py`, `core/data/bmp.ts` (#496/#563). Known: the current #496 adds a peak-memory assertion to the Python RLE flood test, but it still needs to be shown failing on the old code; #563 also changes this decoder and conflicts with #496. Next: run that failing-first check and resolve the decoder integration. Found by: test review, import review.

5. **Complete the import-body budget and partial-import decision** — `web/import.ts`, `core/data/zip.ts` (#500/#523). Known: the current #500 refuses an over-budget archive instead of installing a silent subset, but stored-entry/body-less allocation paths and the #523 integration still need review; the owner must sign off the refusal policy. Next: close those paths and test the boundary cases. Found by: test review, import review.

6. **Do not resurrect a corrupt sick record on load** — `core/aquarium/life.ts:377-415` (#540/#548 are tests only). Known: invalid sick disease IDs become `null`, while corrupt dead records deliberately stay dead. Next: preserve/reject corrupt sick records and add a production regression. Found by: documentation review, test review.

7. **Verify the consolidated narrow Preferences layout** — `web/app.css` (#519; closed #524/#574/#576). Known: #519 is now the consolidated candidate and its description reports no horizontal overflow in the six-pane, twelve-size matrix. The older #576 measurement still showed 110 px overflow at 340 px before it was closed, so it is not an open alternative. Next: independently inspect current #519 at desktop, 340x330 and phone sizes with normal and large text, including all six panes and the tab strip; do not land the closed variants as well. Found by: rendering, window and display review.

8. **Verify the painted body box for extents and hit testing** — `core/data/swimsheet.ts`, `web/main.ts` `bindExtents` (#603). Known: #603 now derives the painted box and routes simulation extents, wall clamps, hover and hit testing through it. Next: run the five new tests in the combined tree and check glass approach and large fish in a browser; the earlier unimplemented remainder is covered by the draft. Found by: documentation review.

9. **Keep the gravel depth record unapplied unless the owner chooses otherwise** — `web/render.ts`, `web/main.ts` `fitGravel` (#604). Known: #604 documents why the 20 px cap ignores the `Grvl` front-height/depth-span record and keeps the formula unchanged. Applying the record later would require lifting the cap and checking fish and decor visibility. Next: retain the documentation; make any future layout change an explicit owner decision. Found by: documentation review.

10. **Scope care by pack entry, not only pack URL** — `web/main.ts:336-342`, `sim.careOf`. Known: multi-species packs still share URL-level physiology. Next: entry-qualified care with URL fallback for old saves, including offline catch-up. Found by: documentation review.

11. **Finish bounded pack decoding off the UI thread** — `web/main.ts`, `web/packworker.ts`, `web/packdecode.ts` (#563). Known: #563 adds a Worker plus sliced fallback, decodes dropped packs one at a time and notices a silent worker; its heavy-pack timing test is load-sensitive and the drop-path combinations still need integration review. Next: repeat cold/cached long-task measurements in the merged drop paths and cover any remaining raster preparation. Found by: import review, documentation review, docs/scripts review.

12. **Replace the hardcoded panel hello/connection heuristic** — `web/addons.ts:44-45,149-167`. Known: the 2000 ms poll and `TANK_QUIET_MS` heuristic remain coupled. Next: derive timing from the shared quiet contract and test hidden panels. Found by: documentation review.

13. **Check shared-payload resource aliases** — `core/data/resfork.ts:261`, `core/data/sndbank.ts:94-101`. Known: payload-offset deduplication can drop a second resource ID that shares bytes. Next: verify with a synthetic alias and preserve distinct IDs if required. Found by: documentation review.

14. **Review machine-name fit and the known narrow truncations** — `web/machines.ts`, `web/prefs.ts` (#594 adds a regression test). Known: the test passes at the designed 190 px width, but it documents six names that truncate at 140 px. Next: decide whether the ellipsis is acceptable or adjust the narrow list, and keep the regression test current. Found by: documentation and display review.

15. **Browser menu checkmarks and shortcut column** — `web/menubar.ts:350-420`, upstream osmium-ui `MenuItem` (C25-18). Known: action titles remain and no checked/shortcut fields exist. Next: extend the upstream item model compatibly or accept and document the compromise. Found by: desktop review, window review, documentation review.

16. **Verify the shared alert keyboard listener** — `web/alert.ts` (#598, with #525). Known: #598 replaces per-alert bindings with one page-owned listener, and the #525/#598 throwaway tree passed 23 alert tests. Source-pinning does not prove stacked-alert behavior. Next: run a real browser check that only the frontmost alert answers Return/Escape, inputs and menus keep their keys, and listeners do not accumulate. Found by: desktop, care, window and documentation review.

17. **Verify the scenery fit-order fix in the combined tree** — `web/sceneryfit.ts`, `web/main.ts` `pickBackdrop`/`pickGravel` (#593). Known: current #593 fits before deleting the old map entry and has five behavioral tests, including a throwing fit. The #593/#596 combined run passed 71 tests. Next: retain the pure fit-first regression and check the actual backdrop/gravel paths after other scenery drafts land. Found by: window and documentation review.

- **Reconcile local add-on storage accounting and the Android byte cap** — `web/azpackstore.ts`, `web/store.ts`, `web/import.ts` (#573/#584). Known: local pack blobs bypass the ordinary LRU budget, and large drops can exhaust memory before `packPut`. #584 sets `MAX_DROP_BYTES = 32 MB`, while the storage measurements cite Android's approximately 25 MB app-data quota. Next: choose one platform-safe byte budget, account for local bytes before allocation, and test large-drop, reload, removal and restore without changing old saves. Found by: storage and native shell review.

- **Verify the chosen care-hint cure naming in the combined tree** — `web/statsmodel.ts` `advice`, `formatCures`, `curesFor` (#595, contains #562 and #601). Known: this review chose low-oxygen cures only; the owner can still decide otherwise, and #539/#580 share the hint order. Next: verify the combined hint order and keep the test pinning that Methylene Blue is not named beside Green Remedy. Found by: closing pair review.

#### Fidelity and convenience: independent product slices

1. **Named foods and species preferences** — `web/main.ts` feeding, `web/water.ts`. Known: pellets remain anonymous and no selected-food preference exists. Next: parse one food first, enforce compatibility, and make manual and automatic feeding agree. Found by: documentation review.

2. **Individual/species cards and a specimen cabinet** — `web/main.ts` Get Info, `web/overview.ts`, species metadata (#568 adds family details). Known: access and layout improved in #499/#506/#611/#547 and #568 adds sex/pregnancy/parents, but validated names, provenance, notes and cabinet remain. Next: define metadata and implement offline cards without changing pack identity. Found by: documentation review, accessibility review.

3. **Printable AquaZone Fish Cards (W-19)** — fish portrait/life-sign models and the Print panel. Known: no 3x5 printable card or shared F-02 metadata pipeline exists. Next: build after the card metadata slice and reuse the clean renderer. Found by: documentation review.

4. **Portable local-asset tank export (F-26)** — `web/main.ts` export/drop, `web/store.ts` (#491/#552 cover URL-based state). Known: dropped local art and sounds are not carried by `.fins`. Next: duplicate/restore with an explicit portable asset bundle, owner gating and recoverable replacement. Found by: storage review, first-run review, test review.

5. **Durable .azpack folder identity and removal (B-54/B-13 remainder)** — `web/main.ts`, `web/azpackstore.ts`, `web/store.ts` (#573, with #545 picking). Known: #573 stores and restores a zip blob, associates spawned fish and keeps their pictures across a restart, lists fish, backdrop, gravel and sound folders under their real kind, and lets Empty Tank and Remove win over a store still running (8/8 browser scenarios). Removing a sound folder after a restart and directory picking still need verification. Local-blob accounting and the Android byte-cap conflict are tracked in the priority storage entry. Next: test the removal of picture and sound folders after a restart, and add a `webkitdirectory` picker where supported. Found by: first-run, native shell, storage and documentation review.

6. **Display hardware and fill controls (A-02/V-05)** — `web/main.ts`, `web/crt.ts`, `web/machines.ts` (#542/#543 improve mapping only). Known: no Match machine/CRT/LCD or integer/fill control exists. Next: design the controls, compare hardware references and preserve legacy settings. Found by: display review, documentation review.

7. **Mac OS 8/9 widget goldens (A-05/T-06)** — `web/app.css`, `web/machines.ts`, upstream osmium-ui. Known: no original-system 1x golden suite exists. Next: capture documented widget/state goldens and check Firefox/WebKit without modernizing the pixels. Found by: documentation review, display review.

8. **Overview Get Info and a pinned card** — `web/overview.ts`, `web/main.ts` (#499/#611 cover tank-page keyboard/touch paths). Known: no Overview action or pinned-card path exists. Next: route every path through the same card action and persist edits/notes. Found by: documentation review, accessibility review.

9. **Compact keeper Tool Bar (U-39)** — `web/menubar.ts`. Known: commands remain spread across menus and keys. Next: add a collapsible Platinum-style palette using existing commands, with touch/keyboard access and remembered placement. Found by: documentation review.

10. **Add-on catalog identity and previews** — `web/import.ts`, `web/main.ts` (#517/#545 are partial). Known: basename collisions, raw stems and capability/preview uncertainty remain. Next: stable qualified identity, meaningful names, sorting/capability and actual-object previews. Found by: first-run review, documentation review.

11. **Feeder quantity and finite supply** — `core/sim.ts`, `web/main.ts` (#481 covers the clock). Known: schedule timing is addressed, but quantity/finite supply and original food data are not. Next: define the policy and validate food data before changing it. Found by: long-run review, documentation review.

12. **Tank postcard (D-09)** — `web/picture.ts` clean capture. Known: no optional case/name/date/caption postcard exists. Next: reuse clean rendering and exclude torch, pause scrim and pointer. Found by: documentation review, display review.

13. **Persistent keeper scrapbook (F-13/D-22)** — `web/main.ts` journal, `web/diary.ts`, `web/stats.ts` (#575 and #608). Known: #575 adds the 200-entry diary and window; #608 moves death recording into `collectEvents` before save. The throwaway union passed 49 tests and the corrected restart probe kept four deaths without duplicates. When two of #608, #575 and #558 are merged, the diary line must stand before the branch that leaves the first frame. Next: verify old-save compatibility and keyboard/small-screen behavior, then add a Copy/share path if wanted. Found by: desktop review, documentation review.

14. **Two-line fish notes and behavior observations** — Get Info/card model. Known: notes and behavior-derived keeper observations are absent. Next: add editable notes while keeping simulation state authoritative. Found by: documentation review.

15. **Compact keeper card (D-15/U-39)** — Stats models and existing commands. Known: no single fullness/thermometer/next-feeder card exists. Next: compose existing models without duplicate simulation logic. Found by: documentation review.

16. **Hand/knock cursor and Finder zoom rects** — `web/main.ts`, `web/app.css`. Known: no original-inspired pixel cursor/zoom treatment exists. Next: use own pixel art, avoid per-frame allocation and provide a reduced-motion cue. Found by: documentation review.

17. **Fish portrait/zoom-follow (F-28/D-09)** — tank render path. Known: no optional portrait or zoom-follow mode exists. Next: propose it explicitly as a 2005 Seven Seas-inspired modern feature, not Mac Deluxe parity. Found by: documentation review.

18. **Windowed tanks (W-17)** — tank window/bus identity and sizing. Known: multiple real Platinum tanks remain blocked on tank identity and window management. Next: establish the bus tank ID first, then add zoom/size boxes and side-by-side tanks. Found by: documentation review.

19. **Live tank icon in Get Info (W-20)** — Get Info/icon and Overview labels. Known: no animated 32x32 tank thumbnail, Kind/Size/Where/Contents card or Finder label exists. Next: define the icon/card and label behavior separately from per-fish cards. Found by: documentation review.

20. **Say something to the fish (W-21)** — `web/curiosity.ts`, audio recording/interest model. Known: no corked-bottle recording or fish response exists. Next: design an opt-in 10 s local bottle with waveform and interest, with nothing leaving the device. Found by: documentation review.

21. **Grab a fish as an animated PICT (W-22)** — sprite ring, PICT writer/Clipboard. Known: no animated Scrapboard picture or browser clipboard fallback exists. Next: restore a PICT writer and define reduced scope before implementation. Found by: documentation review.

22. **Rewind (W-23)** — seeded `core/rng.ts` and simulation clock. Known: no brass-slider backward simulation exists. Next: prototype only with an explicit fidelity warning and a save-safe design. Found by: documentation review.

23. **Birthdays and old-age notices** — `web/main.ts` journal/care hints, `core/aquarium/life.ts` age. Known: age exists but no birthday or 90%-lifespan notice was found. Next: use existing age/journal data and add tests for old saves. Found by: desktop review.

24. **Fish provenance in the diary** — install/journal path in `web/main.ts`. Known: installs do not record when a species/fish was added. Next: add an “Added” entry linked to the species-card work. Found by: desktop review.

25. **Week view of water quality and hunger** — `web/stats.ts`, journal/storage. Known: no daily-sample week view exists. Next: define bounded daily samples and a small chart using existing Stats models. Found by: desktop review.

26. **Keep cat and snail visits out of the diary** — `recordMilestone` in `web/main.ts`. Known: mood visits can be mistaken for history. Next: filter non-history events while retaining real fish events. Found by: desktop review.

27. **Sleeping name tags and overlay visibility** — `web/main.ts` `syncNameTags`, `web/nametags.ts` (#600). Known: #600 skips tags for sleeping fish and returns them on waking; #566 separately guards style writes without a measured speed win. Next: verify the sleeping/day transition and stand down tags under menus, panels and alerts if that is the chosen behavior. Found by: simulation review, window review, documentation review.

28. **Feed-zone overlay in pictures (#242 remainder)** — `web/main.ts:4365,4386-4391` (#554 changes capture source only). Known: the torch is excluded but the brightened feed-zone waterline is not given the same picture guard. Next: apply the guard and verify a real picture. Found by: documentation review.

29. **Pause/ripple and pointer-hover curiosities** — `web/surface.ts`, `web/curiosity.ts`. Known: optional paused-ripple split and hover hysteresis remain product ideas. Next: decide deliberately and rebuild hover behavior on the current per-rank standoff. Found by: documentation review.

30. **Equipment art, tank volume and Accessory Maker output** — equipment/import models. Known: no validated equipment-art, volume-edit or Accessory Maker pipeline exists. Next: define format failure, concentration scaling and legacy preset behavior. Found by: documentation review.

31. **Broaden the persistent diary and latest-entry selection** — `recordMilestone`/`collectEvents` in `web/main.ts`, `web/diary.ts`, Stats (#575 and #608). Known: #575 records illness, recovery, medicine and water changes; #608 records life events before save and avoids a second dead record in `tickSim`. With #558, the diary line must stand before the branch that leaves the first frame. Next: verify event coverage, old saves and the diary window's keyboard/small-screen behavior. Found by: desktop review, documentation review.

#### Reliability, performance and observability follow-ups

1. **Finish nonmodal save/restore status and cross-platform crash verification** — `web/main.ts` save path, `web/tankclaim.ts` and shell restart limiters (#482/#526/#588/#591). Known: #482 and #526 cover alerts and the autosave ring; #588 and #591 propose crash panels but currently conflict in the Mac shell. Next: resolve one crash-panel contract, add owner-gated nonmodal status, and verify quota and crash exhaustion on every shell without deleting saves. Found by: storage and native shell review.

2. **Make backup and unreadable sidecars recoverable** — `web/main.ts` load/save, `web/tanksave.ts` (#482/#526 partial). Known: #482/#526 now offer a newer kept-aside tank with "Use Newer Tank" / "Keep This Tank"; `.bak` and `.unreadable` still lack a complete owner-facing recovery flow. Next: expose validated recovery/removal and test stale-sidecar cleanup. Found by: desktop review, storage review.

3. **Finish decoded-audio eviction and pack-buffer removal** — `web/audio.ts` `buffers`, `imported`, `removeWavs`, pack loading (#582 adds a shared 24 MB LRU budget). Known: the draft protects playing sources and reports a slight over-budget protected loop; pack manifest sounds still need a removal/association path and alias checks. Next: verify the current head, pack removal and skipped-record reporting. Found by: long-run and native shell review.

4. **Document the sleep/save-clock caveat** — `web/main.ts` 60 s save guard. Known: `performance.now()` may not advance across system sleep; mutations/pagehide still save. Next: document the behavior or use a wall-clock fallback after measuring platform semantics. Found by: long-run review.

5. **Decide whether the name-tag write guard is worth keeping for its tests** — `web/nametags.ts` `mountNameTags` (#566). Known: the guard is pixel-identical, but swimming task time only moved from 0.0282 to 0.0281 seconds per second and style/layout counts from 29.9 to 30 per second. Next: keep the five DOM tests if wanted, but do not claim a performance win; compare screenshots and frame cost before any further optimization. Found by: rendering review.

6. **Trim per-frame/per-tick allocations only with measurements** — `web/main.ts` render/frame/tickSim. Known: several small arrays and `new Date()` allocations remain, individually trivial. Next: profile before changing and keep the 30 Hz design. Found by: rendering review.

7. **Key shaft/murk gradients on their context** — `web/main.ts`/water drawing (#501 provides the pattern). Known: latent context-key omission with one production canvas. Next: key like `airShade` and add a context-change test. Found by: rendering review.

8. **Decide whether a borderless or second-monitor tank mode is wanted** — browser fullscreen API and tank chrome (#590 covers only the Zen desk-fill slice). Known: there is still no borderless maximized or second-monitor mode. Next: make that a separate product decision and preserve the existing Zen exit paths; the other Zen follow-ups are listed separately below. Found by: display review.

9. **Unlit-glass backplate tint** — `web/app.css:23`, `web/machines.ts:150` `PV_BACKPLATE`. Known: pure `#050505` lacks a faint phosphor tint. Next: bundle a very dark desaturated green-gray suggestion with a visual test. Found by: display review.

10. **Glare threshold steppiness** — `web/main.ts` 0.02 update threshold. Known: dawn/dusk has about 17 discrete glare steps. Next: bundle with night dimming or leave documented. Found by: display review.

11. **Machine-specific CRT mask suggestions** — `web/crt.ts` presets and Monitor pane. Known: presets are generic and hardware mask claims are unverified. Next: add only an informational, verified caption after hardware research. Found by: display review.

12. **Verify the menu-bar clock across sleep and wake** — `web/menubar.ts` `mountClock` (#570). Known: the draft uses wall-second timeouts and repaints on visibility, but a real sleep/wake gap and its integration with #612's light model were not run. Next: test a real gap and resolve the shared light-model integration. Found by: long-run and rendering review.

13. **Complete multi-window performance traces** — `web/main.ts`, companion windows/audio (#501/#521/#547 target individual costs). Known: 0/1/4-window traces, unchanged-state coalescing, focus preservation and muted-audio work remain unmeasured. Next: run the trace matrix and optimize only measured costs. Found by: documentation review, rendering review.

14. **Interpolation and hardware energy decision (RT-11)** — frame/render path. Known: no opt-in interpolation or hardware 60/120 Hz energy measurement exists. Next: measure real GPU/energy after decode work and keep Classic 30 Hz as default. Found by: documentation review, rendering review.

15. **Complete entry-flow browser coverage (T-06/T-08)** — verify scripts (#529/#611/#543 cover slices). Known: first-run, install acknowledgement, restore, removal, drops, keyboard and touch are not one complete matrix. Next: add fixture-backed end-to-end scenarios and failure injection. Found by: documentation review.

16. **Reproduce the install/remove async race end to end** — `web/import.ts`, `web/main.ts` (#523 unit-tested). Known: deferred fetch and sound decode were not driven through a real browser race. Next: defer each separately, remove/empty, resolve, and assert no restored URL/fish/scenery/sound or false acknowledgement. Found by: first-run review, documentation review.

17. **Offer an immediate Put Back for a removed fish** — `removeFish` bus path and Overview in `web/overview.ts` (#526 provides dated recovery, not a session undo). Known: removal is final in the current session and renamed fish do not return. Next: keep the removed fish briefly and offer Put Back until the next removal, or explicitly choose the larger Revert flow only. Found by: desktop review, storage review.

18. **Surface preference-write failures too** — `savePreference` in `web/main.ts` (#482 changes tank persistence). Known: preference `setItem` errors are still swallowed, so a full store can lose a setting without a warning. Next: return/report write success and test a blocked preference store. Found by: desktop review, storage review.

19. **Avoid decoding a BinHex file twice just to sniff it** — `core/data/resfork.ts` `hasMacPictures`/`macPictures` (#564). Known: #564 memoizes the fork peel per input array, but memory use, alias handling and large wrapped-file measurements remain. Next: verify distinct resource IDs and measure the cache before keeping it. Found by: import review.

20. **Bound aggregate azpack image decoding** — `core/data/azpack.ts` chunk/image loading. Known: each PNG is capped, but many chunks and distinct images can still accumulate within one bundle. Next: add an aggregate pixel/byte budget and test many-chunk synthetic packs. Found by: import review.

- **Move remote-pack decoding off the UI thread too** — `web/import.ts`, `web/packworker.ts`, `web/packdecode.ts` (#563 covers dropped packs). Known: the remote-install path still decodes on the tank thread. Next: apply the same bounded Worker/sliced path to remote installs, cancel it on removal and measure cold and cached packs. Found by: import review.

- **Measure and reduce the fixed CRT upload cost on real hardware** — `web/crt.ts`, `web/main.ts` render path. Known: software rendering measured about 19 ms/frame at dpr 1 and 35 ms at dpr 2, with a per-frame canvas-to-texture upload; the fixed part is about 14 ms in the software profile. Next: measure a real GPU and test uploading only when the 2D canvas changed, without changing the default tube pixels. Found by: display and rendering review.

#### Accessibility and interface details

1. **Grow touch menu targets without stealing feed taps** — `web/app.css`, `web/menubar.ts`, `web/import.ts` (#571). Known: #571 adds a coarse-pointer 44 px menu box and bar-aware placement, but phone screenshots and feed-strip hit testing are still needed. Next: inspect those at phone and small-window sizes and check the import overlay. Found by: accessibility review.

2. **Finish tank canvas accessibility copy and focus** — `web/index.html` canvas label and `web/main.ts` focus path (#586 adds a tab stop and initial label). Known: the label still needs the bare-I action when #499 lands, and the new focus ring needs a browser check in the retro style. Next: add I/N/S and Overview directions, then test Tab, focus return and small windows. Found by: accessibility review.

3. **Finish and verify the thermometer reading path** — `web/main.ts` `tipForPoint`, `web/thermometer.ts` and `web/thermoread.ts` (#597 adds bare T and a 500 ms long press, stacked on #518). Known: the draft reports 18 pure tests and nine browser checks, but real screen readers, touch hardware and merged #611/#565 behavior remain unchecked. Its touch strip press now knocks on release instead of press, a visible behavior change for existing tanks that needs owner sign-off. Next: merge #518 first, deduplicate the press constants and ideal-band helper, and test keyboard, touch, paused and small-window behavior. Found by: accessibility and care review.

4. **Deduplicate and verify the thermometer ideal-band reading** — `web/thermometer.ts`, `web/main.ts` and `web/thermoread.ts` (#565 draws the bracket; #597 speaks the intersection). Known: both drafts compute the same species intersection in separate files, and the merged helper, small-size marker and spoken-reading behavior remain unchecked. Next: share one helper after #518/#565/#597 land and verify the marker and reading at desktop, 340x330 and phone sizes. Found by: care and accessibility review.

5. **Share and verify species-relative care thresholds** — `web/statsmodel.ts:180-218`, `core/data/species.ts` (#539 covers out-of-band readings; #580 changes ammonia and nitrate). Known: the old fixed ammonia >1 and nitrate >20 thresholds disagreed with ideal maxima 2 and 8; #580 now takes both limits from the most sensitive living fish, for default fish 2 mg/L ammonia (the ideal edge) and 20 mg/L nitrate (37.5% from 8 to 40), building on #595. Next: share one formula across #539/#580 and test the combined hint order and boundary values. Found by: care and chemistry review.

6. **Upstream menubar arrow-along-the-bar keyboard model** — osmium-ui menubar. Known: only the first title is tabbable; other menus require opening the first. Next: change upstream or document the accepted keyboard model. Found by: accessibility review.

7. **Unify the window footer rhythms (W-09)** — `web/app.css` Preferences/Stats/Overview/Add-ons/dialog/diary footers (#527 fixes Overview alignment only; #575 adds a diary footer). Known: footer baselines, gaps and default-button widths differ. Next: introduce shared rules and verify 1 px alignment at 1440x900 and small sizes. Found by: window review, documentation review.

8. **Overview Rename Return-key hint (I-3)** — `web/overview.ts`, Shortcuts. Known: the small Return-key hint remains missing. Next: add the hint and a keyboard regression without changing rename behavior. Found by: window review.

9. **Give blocked-network retry an immediate offline alternative** — `web/welcome.ts` starter error path (#532 addresses the slow-listing timer). Known: the immediate Try Again path can loop without naming direct file import or Import Add-ons. Next: include the offline choice in the blocked error as well as the slow hint. Found by: first-run review.

10. **Diary window keyboard, focus and small-screen layout** — `web/docwin.ts`, `web/stats.ts`, `web/app.css` (#575). Known: the new diary window has custom document-window and date-column behavior, while #559's focus-trap draft conflicts with #575's menubar changes. Next: test Tab/Escape/focus return and the diary at 340x330 and 390x844. Found by: accessibility review, window review.

11. **Verify the narrow Overview Status fix** — `web/app.css` `.ohead-kind`/`.ocell-kind` (#577). Known: the current draft only narrows Kind below 400 px; its clean merges with the Preferences/diary drafts use different selectors, but the claimed ~94 px Status result was not browser-measured. Next: inspect 340x330 and phone size and check Accessory/status truncation. Found by: docs/scripts review.

- **Short menu lists need fit or scroll behavior** — `web/menubar.ts` and the upstream menu list model. Known: at 340x330 the last Tank menu items, including file exchange and add-on import, sit below the viewport and keyboard highlight does not scroll into view. Next: fit or scroll the list and scroll the highlighted item into view; test desktop short windows as well as coarse pointers. Found by: accessibility review.

- **Verify the small-window resize and Sit Report rendering paths** — `web/main.ts` `layoutMachine`, `web/relayout.ts`, `web/sitreport.ts` (#607 and #558). Known: #607 addresses the stale resize layout with a `ResizeObserver`; across 200 window sizes it was wrong in 0 of 200 while main was wrong in 100 of 200, and the earlier probe reached the fresh-open 310 px shell. The #542/#607 union passed four tests and typecheck. The Sit Report browser trigger also remains unverified in the recorded checks. Next: repeat combined resize/resolution checks and report capture at desktop, 340x330 and phone sizes before calling either path browser-proven. Found by: care and window review.

- **Decide whether Zen needs an OLED pixel-shift cue** — `web/zenfill.ts`, `web/main.ts` and the Zen CSS (#590 leaves this out). Known: a slow 1-2 px drift was proposed to reduce burn-in risk but is not implemented. Next: prototype only with a reduced-motion alternative and a visible owner choice. Found by: display review.

- **Decide whether Zen should enter automatically at night** — `web/main.ts`, `core/light.ts` and the Zen layout (#590 leaves this out). Known: the simulation keeps its light schedule, but automatic entry would change the window state without a direct action. Next: write the owner recommendation and test day/night transitions before implementing. Found by: display and long-run review.

#### Sound and small delight

1. **Cap long-buffer `bufferKey` hashing** — `web/audio.ts:107` `bufferKey`/ambient selection. Known: a long file named like the short bubbling clip can be hashed sample-by-sample on the UI thread. Next: cap hashing for long buffers and benchmark load/add/remove. Found by: sound review.

2. **Thermometer cell blink** — `web/thermometer.ts`, shade-key redraw. Known: a changed green cell has no one-second liquid-crystal blink. Next: add the effect with a reduced-motion alternative and tests. Found by: sound review.

3. **Pop pitch by bubble size** — bubble creation in `web/main.ts`, `audio.pop()`. Known: every bubble uses a fixed chirp. Next: pass size into pitch and verify big bubbles sound lower. Found by: sound review.

4. **Fish-music duets** — `web/fishmusic.ts`. Known: the pentatonic gate is consonant but no companion duet rule exists. Next: tune against `BURST_MAX` and propose rather than default it on. Found by: sound review.

5. **Clean Filter sound and unused sound-bank features** — `web/main.ts:3233`, `core/data/sndbank.ts`. Known: Clean Filter plays nothing despite an unused `WashFilter`; several other bank events remain unwired. Next: wire the filter sound with a bus-op test, then either implement or document the remaining events. Found by: sound review, documentation review.

6. **Review sit-report wording and death handling** — `web/sitreport.ts`, `web/main.ts` (#558 current head). Known: the current head uses natural long-absence wording and suppresses cheerful text after death, but small-window wording and old-save behavior were not browser-checked. Next: inspect death and long-absence cases at 340x330 and phone size. Found by: sound review, docs/scripts review.

#### Native shells, packaging and tooling

1. **Share the resource-map walker** — `core/data/resfork.ts`, `core/data/sndbank.ts`, `core/data/rsrc.ts` (#494/#515 add bounds only). Known: Mac-fork and little-endian parsers remain separate. Next: extract a tested walker while preserving their format differences. Found by: documentation review.

2. **Reconcile fetchZip/fetchAddon memoization after budget work** — `web/import.ts:352-378,1063-1082` (#500 changes budgets). Known: separate zip and pack caches remain. Next: decide whether they should share one in-flight memo after the new caps land. Found by: documentation review.

3. **Verify old-WebKit storage hardening** — `web/lru.ts:31`, `web/store.ts:379-397`. Known: throw handling and IndexedDB promise ordering are deliberate but old WKWebView behavior is unverified. Next: run the old-engine check or document the unsupported assumption. Found by: documentation review.

4. **Share Linux packaging and smoke staging** — `linux/build-deb.sh`, `linux/build-tarball.sh`, `linux/finsical_shell/smoke.py`, `linux/finsical_shell/web.py` (#520 adds only a drift guard). Known: WEB_FILES/staging setup is duplicated. Next: share staging and compare artifact hashes in CI. Found by: Linux review, documentation review.

5. **Extract duplicated verify-script setup** — `scripts/verify-pr-integration.mjs`, `scripts/verify-spectator.mjs`, newer verify scripts (#504/#529 fix specific failures). Known: server/seed/openPage setup is still copied. Next: extract a tested shared helper without changing the checks. Found by: documentation review, Linux review.

6. **Clean stale comments after checking behavior** — `core/sim.ts:326,579`, `web/main.ts:3420`, `web/audio.ts`, `linux/finsical_shell/dbusmenu.py`. Known: several comments describe removed or renamed behavior. Next: update only after a code reading confirms the current contract. Found by: documentation review.

7. **Use the resource-map reader for the pack trailer** — `tools/az/pack.py:74-86`. Known: the trailer scanner misses the sound bank's Mac resource-map entries. Next: build on the shared walker and add a synthetic sound-bank fixture. Found by: documentation review.

8. **Optional REUSE license filename migration** — `LICENSES/LGPL-2.1.txt`. Known: the filename does not include `-or-later`. Next: rename only if REUSE tooling is adopted, with notice checks. Found by: documentation review.

9. **Document sparkColumns input order** — `web/statsmodel.ts:334-344`. Known: the implementation expects time-ordered samples but the comment does not say so. Next: document and test the ordering contract. Found by: documentation review.

10. **Add AppStream screenshots** — `linux/dev.finsical.app.metainfo.xml`. Known: no screenshots element exists. Next: add reviewed synthetic screenshots and validate the metainfo. Found by: Linux review, documentation review.

11. **Clamp absurd aspect-ratio sizes defensively** — `linux/finsical_shell/logic.py:399-450` `aspect_snapped`/`stepped_tank_size`. Known: zero-size results are possible only for extreme ratios not bundled with the app. Next: clamp to at least 1 px and add a synthetic geometry test or record the non-goal. Found by: Linux review.

12. **Remove X11 sub-pixel position drift** — `linux/finsical_shell/x11.py:149` `position`. Known: flooring scaled coordinates can drift by 1 px on HiDPI. Next: use a consistent rounding rule and test scaled coordinates. Found by: Linux review.

13. **Finish native Linux window behavior** — `linux/finsical_shell/tank.py`, `clients.py` (#536/#544 cover work areas/case swaps). Known: native Wayland floating/sticking/reopening and real compositor behavior remain unverified. Next: test GNOME/KDE/Wayland and implement the missing window operations. Found by: Linux review, documentation review.

14. **Size folded Android panels** — `android/app/src/main/java/dev/finsical/app/PanelLayer.java:29-36,170`. Known: a windowshaded panel retains its full transparent hit area; the page's shade op is macOS-only. Next: add a shell-side window-op bridge and osmium-ui shade support, with a device test. Found by: native shell review, documentation review.

15. **Browser Wake Lock for Keep Screen On** — `web/keepscreen.ts`, Preferences (#551 is Android-app only). Known: phone browsers have no keep-screen-on implementation. Next: add `navigator.wakeLock` with a visible fallback and permission tests. Found by: native shell review.

16. **Recover Android page state and lease after full process death** — `MainActivity.java`, page lease and `sessionStorage` (#550/#567/#572). Known: #572 saves from lifecycle callbacks but does not release the lease; #567 and #572 currently conflict in `MainActivity.java:702-756` and `770-780`. Full process death can lose `sessionStorage`, leaving the page view-only for up to the four-second lease TTL. Next: resolve the lifecycle contract, persist and reopen panel state, and test rotation, process death and old saves on a device or emulator. Found by: native shell and storage review.

17. **Fix the Bare-case Mac smoke probe** — `macos/Finsical.swift` `didFinish`, shell markup. Known: the smoke test requires `#shell > *`, which the Bare case leaves empty. Next: loosen the probe or provide a Bare-case fixture and run the smoke test. Found by: native shell review.

18. **Verify native export/import on real platforms** — current #491/#552 page and shell paths. Known: earlier browser probes passed, but the current #491 probe and merged web checks were stopped while queued. WKWebView file-input activation, NSSavePanel/NSOpenPanel, GTK dialogs and the Flatpak portal were not run. Next: rerun the current merged page probe and real Mac/Linux smoke and panel flows after the over-limit and write-failure findings are addressed. Found by: docs/scripts, Linux and native shell review.

19. **Run the native platform matrix** — Linux GNOME/KDE/HiDPI/install sessions and Android panels/Back/picture/links/insets/rotation. Known: no physical device or full native session was available in this review. Next: perform the matrix after the related drafts land; do not treat CI compilation as runtime proof. Found by: Linux review, native shell review.

20. **Add native menu parity for the remaining tank commands** — `web/menubar.ts`, `macos/Finsical.swift`, `linux/finsical_shell/logic.py` (#491/#552 cover desktop export/import and Auto-Feed). Known: Zen, Clean Up, Degauss, the tap sign, hints and startup controls still have no native menu/bridge path. Next: add them with the established reply pattern or move the switches to Preferences. Found by: desktop review.

21. **Keep the Preferences bundle free of core/render imports (#517 residue)** — `web/machines.ts`, `web/placeholder.ts`, `web/render.ts`. Known: the real-sprite preview pulls `core/tuning` and render code into Preferences, adding about 4 kB. Next: split raw placeholder frames from the renderer and verify the prefs bundle. Found by: rendering review.

22. **Ship and verify worker assets in every package** — `linux/build-deb.sh`, `linux/build-tarball.sh`, `macos/Makefile`, `package.json` (#563). Known: the decoder adds worker source files and build-list changes, but package contents and native Worker fallback were not run here. Next: compare staged artifacts and smoke both worker and sliced fallback. Found by: import review, Linux review, native shell review.

23. **Coordinate Linux save-error smoke propagation** — `linux/finsical_shell/logic.py`, `shell.py`, `smoke.py`, `linux/tests/test_logic.py` (#514 with #482/#526/#552). Known: the pair snapshot has quit/save callback conflicts, and current heads have moved. Next: choose one save-reply contract, rerun the pairs and execute the synthetic smoke test, including a failed save and a page that is still starting. Found by: Linux and docs/scripts review.

24. **Validate Android lifecycle pause and save together** — `android/app/src/main/java/dev/finsical/app/MainActivity.java` (#567/#572). Known: the current drafts have textual conflicts at `MainActivity.java:702-756` and `770-780`; reports disagree about whether a covered pause advances the full gap or lets tank time stand still. The clean #551/#572 tree passed 11 focused JVM tests, but that is not a device lifecycle proof. Next: resolve the conflict, test full-coverage pause/resume and duplicate callbacks, then choose one clock contract. Found by: native shell and docs/scripts review.

- **Verify the HFS drop integration and keep the StuffIt limitation explicit** — `core/data/hfs.ts`, `web/drop.ts`, `web/main.ts`, `web/addons.ts` (#592 and #602). Known: #602 now supplies the drop integration on top of #592; their clean tree passed 39 HFS/drop tests. StuffIt 5 methods 13/15 remain out of reach without a license-clean specification. Next: run hostile-image, storage-limit, removal and native drop checks, and keep the `unar` workaround documented. Found by: import review.

- **Give Linux quit a grace after hang recovery** — `linux/finsical_shell/smoke.py` and `shell.py` (#514 addresses save errors, not this timeout). Known: the first Flatpak launch can take about four seconds to reach its launch chain, while the quit probe allows about two seconds; the smoke job has timed out intermittently after a hang restart. Next: let the page settle or give quit its own grace, then run ten consecutive smoke jobs. Found by: desktop and Linux review.

- **Extend GTK tests beyond callback signatures** — `linux/tests/gtkstandin.py`, `tank.py`, `clients.py`, `web.py` (#581). Known: the stand-in accepts any method name and cannot prove real GDK geometry, bus failures or the `finsical://` handler. Next: add real geometry values, a fake bus connection and WebHost scheme tests, while keeping the no-GTK unit suite. Found by: Linux review.

- **Add native-shell Zen entry if the owner wants it** — `macos/Finsical.swift`, Android shell and the page bridge (#590 provides only the page behavior). Known: the bridge member exists but native menu/window behavior is not implemented; bare Z works only with keyboard focus. Next: define the native menu item and window behavior, then test exit and case restoration. Found by: native shell review.

#### Verification baselines and visual goldens

1. **Turn the window gallery into reviewed visual goldens** — `scripts/window-gallery.mjs` (#569 adds the contact-sheet tool). Known: the tool exists, but no reviewed synthetic golden set or small-window/phone matrix has been captured with it. Next: generate fixtures, inspect every window and retain only reviewed images. Found by: window review.

#### Scripts, tests and documentation

- **Correct the README save-cadence statement** — `README.md:409-410` and `web/main.ts:619-637`. Known: the README says saved every 10 seconds, but the code checks every 10 seconds and persists idle state only after 60 seconds; mutations and page-hide/visibility saves are separate. Next: describe immediate mutation saves, the idle guard and hide saves, and add a documentation check if practical. Found by: docs/scripts review.

- **Complete the first-hour browser and install-race checks** — `scripts/verify-first-hour.mjs`, `web/import.ts` (#585 and #523). Known: #585 was extended with a synthetic add-on server, mouse/keyboard/touch installs, late and failing listings, dropped packs and rubbish (27 checks on its branch, 31 on the all-drafts tree), but individual repair reverts, slow-listing hint timing and the full install/remove race with held pack and sound responses remain unchecked. Next: run each repair alone and drive the async race with held responses. Found by: first-run and docs/scripts review.

- **Strengthen the truncated resource-map regression** — `core/data/rsrc.test.ts` (#515). Known: the truncated-prefix case also passed after the relevant guards were removed, so it does not prove that guard. Next: add a mutation check that fails when the bounds check is removed, then rerun the malformed-map suite with #494. Found by: docs/scripts review.
