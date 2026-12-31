// WebAudio playback for 'snd ' resources emitted as WAVs by
// tools/azpack.py. Buffers stay keyed by their resource name; the sim
// maps events (feed, glass tap zone, ambient loop) onto names lazily.
import type { AzpackManifest } from "../core/data/azpack.js";

/** The tank's sound settings, owned and persisted by the tank page and
 * edited from Preferences' Sound pane. */
export interface SoundConfig {
  /** Master level, 0 (silent) to 1 (each sound at its mixed gain).
   * This is the slider position — the heard level is
   * `gainForVolume(volume)`. */
  volume: number;
  /** Silences everything but keeps `volume` for unmuting. */
  muted: boolean;
  bubbles: boolean;
  ambient: boolean;
  /** Fish music: each fish that turns plays one soft note (the Fish
   * music switch, Preferences' Sound pane). Off by default — the
   * tank's sounds come from the original's bank. */
  music: boolean;
  /** The CRT's flyback whine — off by default, and only while the tube
   * runs. Part of the sound settings so Mute and the volume slider
   * reach it, though its checkbox lives in the Monitor pane. */
  flyback: boolean;
  /** Schema marker: 2 since the gain curve turned quadratic. Absent
   * on older saves; only sanitizeSoundConfig reads it. Required, so a
   * hand-built config can't silently opt back into the migration. */
  v: number;
}

export const SOUND_DEFAULTS: Readonly<SoundConfig> =
  Object.freeze<SoundConfig>({
    volume: 0.84, muted: false, bubbles: true, ambient: true,
    music: false, flyback: false, v: 2,
  });

/** Slider position → master gain. Quadratic: the ear hears roughly
 * logarithmically, so half the slider's travel no longer covers just
 * one halving of loudness — 50% is -12 dB, 25% is -24 dB. */
export function gainForVolume(v: number): number { return v * v; }

/** Trust boundary for localStorage payloads and bus messages: unknown
 * keys drop, wrong types fall back to the defaults, volume clamps.
 * Never migrates — a bus message carrying no marker is a partial
 * update, not a legacy save; only loadSoundConfig rewrites volumes. */
export function sanitizeSoundConfig(raw: unknown): SoundConfig {
  const c = { ...SOUND_DEFAULTS };
  if (!raw || typeof raw !== "object") return c;
  const r = raw as Record<string, unknown>;
  if (typeof r.volume === "number" && Number.isFinite(r.volume))
    c.volume = Math.min(1, Math.max(0, r.volume));
  // A newer marker than we know survives the round-trip, so a config
  // written by a future build keeps its schema stamp.
  const mark = r.v;
  if (typeof mark === "number" && Number.isInteger(mark) &&
      mark > SOUND_DEFAULTS.v) c.v = mark;
  for (const k of ["muted", "bubbles", "ambient", "music", "flyback"] as const) {
    const v = r[k];
    if (typeof v === "boolean") c[k] = v;
  }
  return c;
}

/** Sanitize a stored config and apply the v: 1 volume migration. A
 * volume saved before v: 2 was the gain itself; it becomes the slider
 * position that reproduces that level under the new curve. Only the
 * two legacy shapes migrate — a malformed or future marker keeps the
 * clamped volume rather than being sqrt'd a second time or
 * reinterpreted on a guess. Bus messages must use the sanitizer
 * directly: a v-less partial there is an update, not a legacy save. */
export function loadSoundConfig(raw: unknown): SoundConfig {
  const c = sanitizeSoundConfig(raw);
  if (!raw || typeof raw !== "object") return c;
  const r = raw as Record<string, unknown>;
  if ((r.v === undefined || r.v === 1) &&
      typeof r.volume === "number" && Number.isFinite(r.volume))
    c.volume = Math.sqrt(c.volume);
  return c;
}

/** Install feedback is a taste of the sound, not the whole record: the
 * only Sounds add-on is a ~205 s song. Longer clips fade out and stop
 * after this many seconds. */
export const FEEDBACK_MAX_S = 4;
const FEEDBACK_FADE_S = 0.6;
/** Time constant of a master level change (about 3 tau to settle). */
const LEVEL_GLIDE_S = 0.01;
/** Stopping a sound that is still sounding: its own gain glides out
 * with this time constant and the source is stopped STOP_AFTER_S
 * later — five tau on, about 0.7% of full level left at the cut, far
 * below hearing. A hard stop() mid-waveform clicks. */
const STOP_FADE_S = 0.02;
const STOP_AFTER_S = 0.1;
/** How long after silence (mute/volume 0) the device suspends: six
 * time constants of the level glide, by when the fade's tail is
 * inaudible — suspending sooner could clip it into a click. */
export const SLEEP_AFTER_MS = LEVEL_GLIDE_S * 6 * 1000;
/** Event sounds are short. A recording longer than this can only be an
 * imported song, so find() never picks it for a knock or a splash, no
 * matter what it is named. */
export const EVENT_MAX_S = 20;

/** Byte budget for decoded PCM across both sound banks (`buffers` +
 * `imported`): a window left open for weeks must not accumulate every
 * sound it has ever decoded. Float32 per channel: ~10 s of 44.1 kHz
 * stereo is ~1.7 MB, so this is roughly two to three minutes of music.
 * The oldest unused sounds evict first; a sound that is playing never
 * evicts (see planSoundEvict). */
export const SOUND_CACHE_BYTES = 24 * 1024 * 1024;

/** Bound the original audio kept for replay independently of decoded PCM.
 * Older imported WAVs can be read back from the saved sound bank. */
const SOURCE_COUNT_MAX = 512;
export const SOURCE_CACHE_BYTES = 24 * 1024 * 1024;

/** Decoded size of a buffer in bytes: frames x channels x float32. */
export function bufferBytes(b: { duration: number; sampleRate: number;
                                   numberOfChannels: number }): number {
  return Math.round(b.duration * b.sampleRate) * b.numberOfChannels * 4;
}

/** One bank entry considered for eviction, in eviction-priority order
 *  (oldest/least-recently-used first — Map order, with find()/pick
 *  moving a used entry to the end). */
export interface SoundEntry {
  bank: "imported" | "buffers";
  name: string;
  bytes: number;
  /** True while a live source plays this buffer: never evicted. */
  protected: boolean;
}

/** The entries to drop so the banks total at most `budget` bytes:
 *  oldest unprotected first, stopping as soon as the budget holds.
 *  Protected entries are skipped even when that leaves the total over
 *  budget — a playing sound must never be pulled from under its
 *  source (the source keeps the object alive, but the bank could not
 *  find it again for a loop restart). */
export function planSoundEvict(entries: readonly SoundEntry[],
                               budget: number): SoundEntry[] {
  let total = 0;
  for (const e of entries) total += e.bytes;
  const drop: SoundEntry[] = [];
  for (const e of entries) {
    if (total <= budget) break;
    if (e.protected) continue;
    drop.push(e);
    total -= e.bytes;
  }
  return drop;
}

interface SoundSource {
  bank: SoundEntry["bank"];
  name: string;
  /** Known source size in bytes, for the prune's accounting. */
  bytes: number;
  /** Decoded length in seconds, so event lookups can skip recordings
   *  they would never pick (find's EVENT_MAX_S rule) pre-decode. */
  duration: number;
  get: () => Promise<Uint8Array | undefined>;
}

// The original game's sounds, by the names its 'snd ' resources carry
// (core/data/sndbank.ts), lowercased for lookup.
/** The filter's bubbling: the one sound the original loops, under all
 * the others. */
const FILTER_BUBBLING = "az bubble 9003";

/** Identity key for a decoded clip. name+duration alone can't tell a
 * same-length re-encode from the original, so the key FNV-1a-hashes
 * every sample of every channel — exact content identity, so nothing
 * can slip between probe points. Runs once per load/ambient start. */
function bufferKey(name: string, buf: AudioBuffer): string {
  let h = 0x811c9dc5;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++)
      h = Math.imul(h ^ (((d[i] ?? 0) * 32768) | 0), 0x01000193);
  }
  return `${name}:${buf.sampleRate}:${buf.duration}:${h >>> 0}`;
}
/** Played once as an aquarium opens. */
const OPENING = "aqua";
/** The bubbling's own level is close to the effects', so it loops at
 * the gain single bubbles play at, under them. */
const AMBIENT_GAIN = 0.4;
/** The synthesized pop: a sine gliding up an octave and a bit, gone in
 * 60 ms, at about a single bubble's level. */
const POP_HZ = [700, 1600] as const;
const POP_S = 0.06;
const POP_GAIN = 0.25;
/** The classic Mac alert beep, synthesized when no sound set is
 * installed: the compact Macs' simple beep was a square wave about a
 * tenth of a second long. */
const BEEP_HZ = 223;
const BEEP_S = 0.13;
const BEEP_GAIN = 0.5;

/** A fish's note: a plucked string, not a chime. Long enough for the
 * tail to carry, quiet enough to sit under the water ambience, and
 * soft to strike so notes can overlap into a chord. */
const NOTE_S = 1.2;
const NOTE_ATTACK_S = 0.005;
export const NOTE_GAIN = 0.16;
/** The grace note a fish plays when it eats: an octave up, quieter,
 * so a feeding moment reads as a spark on top of the turn notes. */
export const NOTE_GRACE_GAIN = 0.1;
/** The octave partial's share of the fundamental. */
const PARTIAL_MIX = 0.22;

/** The synthesized bloop under a rising bubble: a sine chirping up
 * through a fifth, gone in 90 ms, quieter than the pop. */
const BLOOP_HZ = [500, 1300] as const;
const BLOOP_S = 0.09;
const BLOOP_GAIN = 0.12;

/** The flyback transformer's whine: NTSC line frequency with the
 * mains hum beside it. Levels sit around -44 dBFS — as loud as a real
 * tube's, which younger ears find and older ones don't. */
const FLYBACK_HZ = 15734;
const FLYBACK_MAINS_HZ = 120;
const FLYBACK_GAIN = 0.006;
const FLYBACK_MAINS_GAIN = 0.002;

/** Stereo position of a tank event at x in a w-wide tank: the edges
 * pan to ±0.8 — a clear sense of side without a hard pan. */
export function panFor(x: number, w: number): number {
  if (!(w > 0)) return 0;
  return Math.min(0.8, Math.max(-0.8, 0.8 * (2 * x / w - 1)));
}

/** A running context and its master gain, as liveContext() hands
 * them to a synthesized sound. */
interface LiveAudio { ac: AudioContext; master: GainNode; }

/** Per-play color: stereo pan (-1..1) and a playback-rate jitter. */
interface PlayFx { pan?: number; rate?: number;
  /** Seconds of fade-out to schedule before the buffer's end, hiding
   * a truncated tail (pipopa ends mid-tone). */
  fadeSec?: number; }

/** True while a user activation is held, so a sound answering that
 * gesture may wait out a locked AudioContext. Older WebKit and test
 * fakes have no userActivation — treated as no gesture. */
function gestureActive(): boolean {
  return navigator.userActivation?.isActive === true;
}

/** Substring hit bounded by word edges: the needle may not hide inside
 * a longer word — what follows it must be the end of the name, a
 * separator, or a camelCase capital, and what precedes it a boundary
 * the same way (or a capital of its own). "Sideways Stories" can't
 * answer a side tap while "IntoWaterBig" and "knock on the side" still
 * reach their events. */
function substringHit(name: string, needle: string): boolean {
  const lower = name.toLowerCase();
  let i = lower.indexOf(needle);
  while (i >= 0) {
    const before = name[i - 1], after = name[i + needle.length];
    const beforeOk = before === undefined || !/[a-z]/.test(before) ||
                     /[A-Z]/.test(name[i]!);
    const afterOk = after === undefined || !/[a-z]/.test(after);
    if (beforeOk && afterOk) return true;
    i = lower.indexOf(needle, i + 1);
  }
  return false;
}

export class TankAudio {
  private readonly readStored?: (name: string) => Promise<Uint8Array | undefined>;

  constructor(readStored?: (name: string) => Promise<Uint8Array | undefined>) {
    if (readStored) this.readStored = readStored;
  }

  private ctx: AudioContext | null = null;
  // Every sound's per-play gain feeds this one node, created with the
  // context, so volume and mute also reach sounds already playing.
  private master: GainNode | null = null;
  private volume = SOUND_DEFAULTS.volume;
  private muted = SOUND_DEFAULTS.muted;
  private bubblesOn = SOUND_DEFAULTS.bubbles;
  private ambientOn = SOUND_DEFAULTS.ambient;
  private musicOn = SOUND_DEFAULTS.music;
  // The flyback pair while live: the 15.7 kHz fundamental and the
  // mains hum beside it, stopped and dropped on every switch off.
  private flybackOscs: OscillatorNode[] | null = null;
  // Suspension freezes a source mid-tail. Only continuous sounds may
  // survive it; finite voices end before sleep instead of replaying
  // their stale tails on the next wake.
  private oneShots = new Set<AudioScheduledSourceNode>();
  private oneShotGen = 0;
  // The one install-feedback source still playing, so a newer install
  // (or Add Again) replaces it instead of stacking copies. Its gain is
  // kept beside it so the replace can fade the old cue out.
  private feedbackSrc: AudioBufferSourceNode | null = null;
  private feedbackGain: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  // Dropped/imported 'snd ' sets persist across pack loads — load()
  // only swaps manifest sounds, never user-supplied ones.
  private imported = new Map<string, AudioBuffer>();
  // Original sources (pack reader fetches, dropped bytes) so a sound
  // evicted from the banks above can re-decode on demand. Bounded by
  // SOURCE_CACHE_BYTES in evictSounds; removeWavs drops a name's
  // source with its entry.
  private sources = new Map<string, SoundSource>();
  // Re-decodes in flight, so repeated lookups during one decode don't
  // stack copies of the same rebuild.
  private refilling = new Set<SoundSource>();
  private ambientSrc: AudioBufferSourceNode | null = null;
  // The loop's own gain, kept so a stop fades it out (play() records
  // it for the loop — the only looping sound is the ambient bubbling).
  private ambientGain: GainNode | null = null;
  // Name:duration of the buffer the ambient loop plays — content
  // identity, so re-decoding the same file doesn't restart it (each
  // decode mints a fresh AudioBuffer object for identical bytes).
  private ambientKey = "";
  private ambientWanted = false;
  // Bumped by each startAmbient so a stale pending resume() retry can
  // tell it lost the race instead of starting a second loop.
  private ambientGen = 0;
  // Bumped whenever a feedback cue is superseded (newer cue or a pack
  // load): a deferred retry must not resurrect a cue that was stopped.
  private feedbackGen = 0;
  // A resume() already in flight — a deferred cue may ride it even
  // after the user activation that started it has lapsed.
  private resuming: Promise<void> | null = null;
  // Page hidden: rAF stops and the sim freezes, so the device sleeps too.
  private hidden = false;
  // Bumped on every level/visibility transition; a deferred suspend
  // checks it so a quick unmute cancels the pending sleep.
  private sleepGen = 0;
  // The opening sound plays once per session: due from open() when the
  // set has one, and played as soon as audio runs.
  private openingDue = false;

  /** Merge a pack's manifest sounds into the table — a later pack
   * replaces only its same-named entries instead of wiping an earlier
   * pack's bindings. The ambient loop restarts when the bubbling pick
   * changed (ambientAfterMerge); callers still run startAmbient() for
   * the not-yet-playing case. */
  async load(read: (path: string) => Promise<Uint8Array>,
             manifest: AzpackManifest): Promise<void> {
    const sounds = manifest.sounds ?? [];
    // A new pack supersedes whatever feedback is still playing — the
    // old tail would overlap this pack's install cue. The generation
    // bump also kills a cue still waiting on a pending resume().
    this.feedbackGen++;
    this.stopFeedbackSource();
    if (sounds.length) {
      // context(), not a bare AudioContext: it also builds the master
      // gain every play() connects to.
      const ac = this.context();
      // Decode concurrently — sequential awaits made a 25-sound set
      // ~25x slower than the decoders allow. Each entry still fails
      // alone so one bad file keeps the rest.
      const decoded = await Promise.all(sounds.map(async (s) => {
        try {
          const raw = await read(s.file);
          // A copy: decodeAudioData detaches the buffer it is given.
          return { name: s.name, file: s.file, srcBytes: raw.length,
                   data: await ac.decodeAudioData(raw.slice().buffer) };
        } catch (e) {
          console.warn(`audio skip ${s.file}:`, e);
          return null; // undecodable entry — keep the rest
        }
      }));
      for (const d of decoded) {
        if (!d) continue;
        this.buffers.set(d.name, d.data);
        // The reader stays reachable so an evicted sound can decode
        // again on demand (SOURCE_CACHE_BYTES bounds how long it is
        // kept; see evictSounds).
        this.remember({ bank: "buffers", name: d.name, bytes: d.srcBytes,
                        duration: d.data.duration,
                        get: () => read(d.file) });
      }
    }
    this.evictSounds();
    this.ambientAfterMerge();
  }

  /** Merge decoded WAVs (e.g. from a dropped .rsrc) under their resource
   * names; same-name entries replace. Keeps manifest sounds loaded. */
  async addWavs(records: { name: string; wav: Uint8Array }[]): Promise<void> {
    if (records.length) {
      const ac = this.context();
      // Decode concurrently; each record still fails alone.
      const decoded = await Promise.all(records.map(async (r) => {
        try {
          // A copy: decodeAudioData detaches the buffer it is given.
          return { name: r.name, srcBytes: r.wav.length,
                   data: await ac.decodeAudioData(r.wav.slice().buffer) };
        } catch (e) {
          console.warn(`audio skip imported ${r.name}:`, e);
          return null; // undecodable entry — keep the rest
        }
      }));
      decoded.forEach((d, i) => {
        if (!d) return;
        this.imported.set(d.name, d.data);
        // The dropped bytes stay reachable for an on-demand rebuild
        // after eviction (see evictSounds).
        const wav = records[i]!.wav;
        this.remember({ bank: "imported", name: d.name, bytes: d.srcBytes,
                        duration: d.data.duration,
                        get: async () => wav });
      });
    }
    this.evictSounds();
    // A dropped bubbling sound can replace what's looping (or supply the
    // loop an earlier startAmbient found missing) — restart when the
    // buffer that would play now differs from the one currently selected.
    this.ambientAfterMerge();
  }

  /** Mark `name` in `map` as just used: Map order is the LRU order, so
   *  delete+set moves it to the newest end. */
  private touch(map: Map<string, AudioBuffer>, name: string): void {
    const b = map.get(name);
    if (b !== undefined) { map.delete(name); map.set(name, b); }
    const bank = map === this.imported ? "imported" : "buffers";
    const src = this.sources.get(bank + "/" + name);
    if (src) this.remember(src);
  }

  /** Names still decoded in `bank` — the maps are private, so this is
   *  eviction's observable for shells and tests. */
  decodedNames(bank: "imported" | "buffers"): string[] {
    return [...(bank === "imported" ? this.imported : this.buffers).keys()];
  }

  /** Drop the oldest unused decoded sounds until both banks together
   *  fit SOUND_CACHE_BYTES, then prune the original-source cache past
   *  SOURCE_CACHE_BYTES the same way. A buffer backing a live source
   *  (the ambient loop, install feedback, a one-shot in flight) is
   *  protected: the source keeps its object alive regardless, but the
   *  bank must still find it for a loop restart. Evicting a bank
   *  entry drops only the decoded copy — its original source stays
   *  reachable so the sound can re-decode on demand — until the
   *  source's own budget or removeWavs ends that life. `keep` marks
   *  names protected for this round only: a just-rebuilt sound must
   *  not evict itself the moment it lands, yet stays evictable later. */
  private evictSounds(keep?: Set<string>): void {
    const live = new Set<AudioBuffer>();
    if (this.ambientSrc?.buffer) live.add(this.ambientSrc.buffer);
    if (this.feedbackSrc?.buffer) live.add(this.feedbackSrc.buffer);
    for (const s of this.oneShots) {
      // Oscillators in the set carry no buffer; only buffer sources do.
      const b = (s as { buffer?: AudioBuffer | null }).buffer;
      if (b) live.add(b);
    }
    // Imported (user-dropped) entries evict before manifest ones; within
    // a bank, Map order is oldest first because find()/pick touch on use.
    const entries: SoundEntry[] = [];
    for (const bank of ["imported", "buffers"] as const) {
      const map = bank === "imported" ? this.imported : this.buffers;
      for (const [name, buf] of map)
        entries.push({ bank, name, bytes: bufferBytes(buf),
                       protected: live.has(buf) || keep?.has(name) === true });
    }
    for (const e of planSoundEvict(entries, SOUND_CACHE_BYTES))
      (e.bank === "imported" ? this.imported : this.buffers).delete(e.name);
    let total = 0;
    for (const src of this.sources.values()) total += src.bytes;
    for (const [key, src] of this.sources) {
      if (total <= SOURCE_CACHE_BYTES && this.sources.size <= SOURCE_COUNT_MAX) break;
      if (!src.bytes && this.sources.size <= SOURCE_COUNT_MAX) continue;
      total -= src.bytes;
      const read = this.readStored;
      if (read && src.bank === "imported" && this.sources.size <= SOURCE_COUNT_MAX) {
        const name = src.name;
        src.bytes = 0;
        src.get = () => read(name);
      } else this.sources.delete(key);
    }
  }

  private remember(src: SoundSource): void {
    const key = src.bank + "/" + src.name;
    this.sources.delete(key);
    this.sources.set(key, src);
  }

  private async decodeSource(src: SoundSource): Promise<AudioBuffer | null> {
    if (!this.ctx) return null;
    try {
      const raw = await src.get();
      if (!raw) return null;
      const buf = await this.ctx.decodeAudioData(raw.slice().buffer);
      // Removal or replacement during either await takes precedence.
      return this.sources.get(src.bank + "/" + src.name) === src ? buf : null;
    } catch (e) {
      console.warn("audio re-decode skipped", src.name, e);
      return null;
    }
  }

  /** A synchronous event cannot wait for a decoder. Warm its next play
   * without stacking concurrent decodes of a missing buffer. */
  private refill(src: SoundSource): void {
    if (this.refilling.has(src)) return;
    this.remember(src);
    this.refilling.add(src);
    void this.decodeSource(src).then((buf) => {
      if (!buf || this.sources.get(src.bank + "/" + src.name) !== src) return;
      (src.bank === "imported" ? this.imported : this.buffers).set(src.name, buf);
      this.evictSounds(new Set([src.name]));
      if (src.name.toLowerCase() === FILTER_BUBBLING && this.ambientWanted)
        this.ambientAfterMerge();
    }).finally(() => this.refilling.delete(src));
  }

  /** The restart rule after load() or addWavs() merged sounds in: a
   * wanted loop restarts when the bubbling that would play now differs
   * from the one selected. An empty pick leaves it alone — only
   * removeWavs may take the loop's sound away. */
  private ambientAfterMerge(): void {
    const now = this.ambientPick();
    if (this.ambientWanted && now !== "" && now !== this.ambientKey)
      this.restartAmbient();
  }

  private restartAmbient(): void {
    this.stopAmbientSource();
    this.startAmbient();
  }

  private stopAmbientSource(): void {
    if (!this.ambientSrc) return;
    this.fadeStop(this.ambientSrc, this.ambientGain);
    this.ambientSrc = null;
    this.ambientGain = null;
  }

  /** Fade a sounding source out and stop it past the fade's tail. A
   * hard stop() mid-waveform steps the output to zero between samples
   * and clicks; the glide leaves about 0.7% of full level at the cut.
   * The gain may be null for a source whose node was not kept — the
   * stop is still scheduled rather than immediate. */
  private fadeStop(src: AudioScheduledSourceNode,
                   gain: GainNode | null): void {
    const t = this.ctx!.currentTime;
    gain?.gain.setTargetAtTime(0, t, STOP_FADE_S);
    try { src.stop(t + STOP_AFTER_S); } catch { /* already ended */ }
  }

  /** Cut off the install feedback still playing, if any — faded out,
   * not cut. Callers bump feedbackGen first, so a cue still waiting on
   * resume() dies too. */
  private stopFeedbackSource(): void {
    if (!this.feedbackSrc) return;
    this.fadeStop(this.feedbackSrc, this.feedbackGain);
    this.feedbackSrc = null;
    this.feedbackGain = null;
  }

  private context(): AudioContext {
    if (this.ctx) return this.ctx;
    const ac = new AudioContext();
    this.master = ac.createGain();
    this.master.connect(ac.destination);
    this.ctx = ac;
    // The device can drop the context under us (Bluetooth disconnect,
    // dock, sleep/wake on some WebKit builds): when it lands suspended
    // while the tank should sound, try to take it back.
    ac.onstatechange = () => this.recoverDevice();
    // Nothing plays yet, so the first level can be set outright.
    this.master.gain.value = this.level();
    // Nothing has started, so a tank that can't sound anyway (hidden,
    // or muted at launch) suspends at once — no fade tail to clip.
    if (!this.shouldRun())
      void ac.suspend().catch(() => { /* closed context */ });
    return ac;
  }

  /** Resume a context the device left suspended (or interrupted) while
   * the tank is visible and audible. Deliberate suspends — hidden, or
   * muted/volume 0 — fail the shouldRun check and are left alone. Without
   * a user gesture the resume rejects under the autoplay policy and the
   * tank waits for the next press, as before; in the app shell it
   * succeeds and the ambience returns on its own. */
  private recoverDevice(): void {
    const ac = this.ctx;
    if (!ac || (ac.state !== "suspended" && ac.state !== "interrupted") ||
        !this.shouldRun())
      return;
    void ac.resume()
      .then(() => this.wake())
      .catch(() => { /* resume blocked until a user gesture */ });
  }

  /** Whether the device should be awake: a hidden or silent
   * (muted/volume 0) tank sleeps instead of keeping an audio stream
   * running all day. */
  private shouldRun(): boolean {
    return !this.hidden && this.level() > 0;
  }

  private trackOneShot(source: AudioScheduledSourceNode): void {
    this.oneShots.add(source);
    const ended = source.onended;
    source.onended = (event) => {
      this.oneShots.delete(source);
      ended?.call(source, event);
    };
  }

  private stopOneShots(): void {
    this.oneShotGen++;
    this.feedbackGen++; // also invalidate feedback still waiting on resume
    for (const source of this.oneShots) {
      try { source.stop(); } catch { /* already ended */ }
    }
    this.oneShots.clear();
    this.feedbackSrc = null;
    this.feedbackGain = null;
  }

  /** Suspend the device once the level is zero and stays zero, and
   * resume it when sound comes back. The suspend waits out the level
   * glide — cutting mid-fade clicks; a level that returns first
   * cancels it. Hidden owns suspend itself (immediate, on setHidden),
   * so this stays out of its way. */
  private syncSleep(): void {
    const ac = this.ctx;
    if (!ac || this.hidden) return;
    ++this.sleepGen;
    if (this.shouldRun()) {
      // Already running (the sleep timer was still pending): the wake
      // work still runs — a muted open latches ambientWanted without
      // a loop, and this unmute is the first moment it can sound.
      if (ac.state !== "running")
        void ac.resume().then(() => this.wake())
          .catch(() => { /* resume blocked until a user gesture */ });
      else this.wake();
      return;
    }
    const gen = this.sleepGen;
    setTimeout(() => {
      if (this.sleepGen === gen) {
        this.stopOneShots();
        void ac.suspend().catch(() => { /* closed context */ });
      }
    }, SLEEP_AFTER_MS);
  }

  /** The device is awake again: play an opening still owed and start
   * an ambient loop that was wanted but never got a source. Re-checks
   * live state — a mute or hide that landed since still wins. */
  private wake(): void {
    if (!this.shouldRun()) return;
    this.playOpening();
    if (this.ambientWanted) this.startAmbient();
  }

  private level(): number {
    return this.muted ? 0 : gainForVolume(this.volume);
  }

  /** Whether the tank's sounds are waiting on a user gesture: some
   * have loaded (the context exists only once they have), the page is
   * visible and audible, and the browser still holds the device
   * suspended. The tank page offers its Turn On Sound button off this;
   * muted or hidden, there is nothing a click would let you hear. */
  get blocked(): boolean {
    return this.ctx !== null && this.ctx.state === "suspended" &&
      this.shouldRun();
  }

  /** Glide the live master to the current level: a hard step in the
   * gain mid-waveform clicks on mute and zippers under a slider drag. */
  private applyLevel(): void {
    if (!this.master || !this.ctx) return;
    this.master.gain.setTargetAtTime(this.level(), this.ctx.currentTime,
                                     LEVEL_GLIDE_S);
  }

  /** Master level, clamped to 0..1. */
  setVolume(v: number): void {
    this.volume = Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
    this.applyLevel();
    this.syncSleep();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyLevel();
    this.syncSleep();
  }

  /** Switch bubble sounds, the ambient loop and fish music. Turning
   * ambience off stops a live loop; turning it back on restarts it.
   * Fish music is synthesized on demand, so its switch only gates
   * note(). */
  setOptions(o: { bubbles?: boolean; ambient?: boolean;
                  music?: boolean }): void {
    if (o.bubbles !== undefined) this.bubblesOn = o.bubbles;
    if (o.music !== undefined) this.musicOn = o.music;
    if (o.ambient === undefined || o.ambient === this.ambientOn) return;
    this.ambientOn = o.ambient;
    if (o.ambient) {
      if (this.ctx) this.startAmbient();
      return;
    }
    this.stopAmbientSource();
    // Also aborts a loop still waiting on a pending resume() in play().
    this.ambientWanted = false;
    this.ambientGen++;
  }

  /** The CRT's flyback whine. The tank page owns the policy — the
   * Sound pane's opt-in and the tube being on — and switches this with
   * the tube. The synth is two oscillators into the master, so Mute
   * and the volume slider reach it like everything else. */
  setFlyback(on: boolean): void {
    if (on) this.startFlyback();
    else this.stopFlyback();
  }

  private startFlyback(): void {
    if (this.flybackOscs) return;
    // Created even while hidden or locked: a suspended context holds
    // the pair silent, and resuming (a gesture, the page returning)
    // sounds it — no retry bookkeeping. This is also the one sound
    // that can create the context: a tank with no sounds installed
    // still has a tube.
    const ac = this.context();
    const mk = (hz: number, gain: number): OscillatorNode => {
      const osc = ac.createOscillator();
      osc.type = "sine";
      osc.frequency.value = hz;
      const g = ac.createGain();
      g.gain.value = gain;
      osc.connect(g).connect(this.master!);
      osc.start();
      return osc;
    };
    this.flybackOscs = [
      mk(FLYBACK_HZ, FLYBACK_GAIN),
      mk(FLYBACK_MAINS_HZ, FLYBACK_MAINS_GAIN),
    ];
  }

  private stopFlyback(): void {
    for (const o of this.flybackOscs ?? []) {
      try { o.stop(); } catch { /* already ended */ }
    }
    this.flybackOscs = null;
  }

  /** Browsers gate audio behind a user gesture; call from pointerdown,
   * a keydown handler, or any other activation path (native menu JS
   * still needs a prior gesture on some WebKit builds). */
  unlock(): void {
    if (!this.ctx) return;
    // Hidden or muted: setHidden(false) / the next unmute resumes on
    // its own; waking the device now would undo the suspend for a
    // tank that cannot sound anyway.
    if (!this.shouldRun()) return;
    // Menu-driven unlock can resume() without a user activation and
    // reject — expected while suspended, quiet. startAmbient() is
    // already idempotent (ambientSrc guard). Log only failures after
    // *this* chain resumed (startAmbient threw, or a later step failed);
    // do not infer success from ctx.state — a concurrent resume() can
    // race this one and flip the state without this chain succeeding.
    let resumed = false;
    // Exposed so a deferred feedback cue can ride this resume rather
    // than dropping once the activation lapses.
    const r = this.ctx.resume();
    this.resuming = r;
    void r.then(() => {
        resumed = true;
        this.playOpening();
        return this.startAmbient();
      })
      .catch((err) => {
        // Quiet only the documented no-activation rejection; surface
        // resume failures (closed context, etc.) and startAmbient throws.
        const expected = !resumed && err instanceof DOMException
          && err.name === "NotAllowedError";
        if (!expected)
          console.warn(resumed ? "audio start failed:" : "audio resume failed:", err);
      })
      .finally(() => { if (this.resuming === r) this.resuming = null; });
  }

  /** Suspend the audio device while the tank is hidden and resume it on
   * return. Suspending pauses a live ambient loop in place, so resuming
   * continues it; startAmbient only starts one when none is live (one
   * asked for while hidden, or whose gated start was dropped). */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    // Supersede a silent-suspend timer queued just before hiding —
    // the suspend below owns the sleep now.
    this.sleepGen++;
    const ac = this.ctx;
    if (!ac) return;
    if (hidden || !this.shouldRun()) {
      // Muted while hidden stays asleep on return until an unmute.
      if (hidden || ac.state === "running") {
        this.stopOneShots();
        void ac.suspend().catch(() => { /* closed context */ });
      }
      return;
    }
    void ac.resume()
      .then(() => this.wake())
      .catch(() => { /* resume blocked until a user gesture */ });
  }

  /** Drop imported records (add-on uninstall). If the ambient loop was
   * playing one, restart it on whatever bubbling remains — the
   * ambientAfterMerge rule without its non-empty guard. */
  removeWavs(names: Iterable<string>): void {
    for (const n of names) {
      this.imported.delete(n);
      this.sources.delete("imported/" + n);
    }
    this.evictSounds();
    // No non-empty guard here: deleting the loop's own sound must stop it.
    if (this.ambientWanted && this.ambientPick() !== this.ambientKey)
      this.restartAmbient();
  }

  /** Play one imported sound by name as install feedback: replaces any
   * feedback still playing, and records longer than FEEDBACK_MAX_S
   * fade out and stop there. A clip evicted from the bank (a record
   * too large for SOUND_CACHE_BYTES, or pushed out by newer installs)
   * re-decodes from its original bytes on demand. */
  playImported(name: string): void {
    // A newer cue supersedes both a playing one and a deferred retry.
    this.feedbackGen++;
    this.stopFeedbackSource();
    const buf = this.imported.get(name);
    if (buf) this.touch(this.imported, name); // played now — newest in LRU
    if (!buf) {
      // Evicted (or never decoded): the dropped bytes can rebuild it.
      // Only an imported sound answers here — manifest sounds restore
      // through find()/namedEntry() instead. The generation guard
      // drops a decode overtaken by a newer cue or a pack load; the
      // silence rules below hold for the rebuilt cue the same way.
      const src = this.sources.get("imported/" + name);
      if (!this.ctx || !this.shouldRun() || !src) return;
      this.remember(src);
      const gen = this.feedbackGen;
      void this.decodeSource(src)
        .then((b) => {
          if (!b || this.feedbackGen !== gen ||
              this.sources.get("imported/" + name) !== src) return;
          this.imported.set(name, b);
          // The rebuild obeys the same budget as an install, kept for
          // this round so an oversize clip doesn't evict itself
          // before its cue starts.
          this.evictSounds(new Set([name]));
          this.startFeedback(name, b);
        })
        .catch(() => { /* re-decode failed — the cue drops */ });
      return;
    }
    this.startFeedback(name, buf);
  }

  /** Start an imported cue that is in hand, waiting out a locked
   *  context when it answers the install gesture still held. `buf`
   *  may no longer be in the bank — an oversize rebuild plays from
   *  the held object — so nothing here re-looks the name up. */
  private startFeedback(name: string, buf: AudioBuffer): void {
    // Not through play() — but a feedback that answers the install
    // gesture itself may still wait out the lock, like play()'s
    // gesture retry. Without an activation (a remote relay, a drop
    // whose walk outlasted the gesture) resume() rejects quietly and
    // the cue drops rather than firing long after the install.
    if (!this.ctx || !this.shouldRun()) return;
    if (this.ctx.state === "suspended") {
      // A live gesture always starts a fresh resume — a parked one
      // (a gesture-less unlock() can stay pending forever on an
      // autoplay-blocked context) would never carry the cue. Only
      // without a gesture does the cue ride an in-flight resume.
      const r = gestureActive()
        ? (this.resuming = this.ctx.resume())
        : this.resuming;
      if (!r) return;
      const gen = this.feedbackGen;
      void r.then(() => {
          // Retry only when the context truly started and the cue
          // wasn't superseded meanwhile — a resume that resolves with
          // the context still suspended drops the cue, not loops.
          if (this.ctx?.state === "running" && this.feedbackGen === gen)
            this.playImported(name);
        })
        .catch(() => { /* still locked — the feedback drops */ })
        .finally(() => { if (this.resuming === r) this.resuming = null; });
      return;
    }
    if (this.ctx.state !== "running") return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const g = this.ctx.createGain();
    g.gain.value = 0.8;
    src.connect(g).connect(this.master!);
    src.start();
    if (buf.duration > FEEDBACK_MAX_S) {
      const t = this.ctx.currentTime;
      // Four time constants: down to about 2% when the stop cuts it.
      g.gain.setTargetAtTime(0, t + FEEDBACK_MAX_S - FEEDBACK_FADE_S,
                             FEEDBACK_FADE_S / 4);
      src.stop(t + FEEDBACK_MAX_S);
    }
    src.onended = () => {
      if (this.feedbackSrc === src) {
        this.feedbackSrc = null;
        this.feedbackGain = null;
        this.evictSounds();
      }
    };
    this.feedbackSrc = src;
    this.feedbackGain = g;
    this.trackOneShot(src);
  }

  /** The first sound named one of `subs`, else the first with one as
   * a whole word in its name, passing over the sound named `skip`.
   * Each sub must be a single lowercase word ("center", "drop"):
   * multi-word subs can never match in the word pass.
   * Whole-word: "Centerfold" must not answer a "center" tap, while
   * "CENTER*" (tokens: center) and "bubble pop" still match. */
  private find(subs: readonly string[], skip = ""): AudioBuffer | null {
    // Exact names beat word hits globally — a bundled "drop" keeps
    // the feed slot over an unrelated import that merely contains the
    // substring. Needle order is the caller's stated preference:
    // feed's ["drop", "intowater"] and splash's ["intowater", "drop"]
    // must not collapse onto whichever name decoded first. Within each
    // needle, imported (user-dropped) sounds still outrank bundled
    // manifest ones — the drop is the more deliberate, more recent act.
    for (const exact of [true, false])
      for (const sub of subs)
        for (const map of [this.imported, this.buffers])
          for (const [name, buf] of map) {
            const n = name.toLowerCase();
            if (n === skip) continue;
            if (buf.duration <= EVENT_MAX_S
                && (exact ? n === sub : substringHit(name, sub))) {
              this.touch(map, name); // used now — newest in the LRU
              return buf;
            }
          }
    // Nothing decoded answers: an evicted sound whose name matches
    // re-decodes in the background (from the pack reader or the
    // dropped bytes) so its next event plays again. Only event-length
    // sources qualify — find would never pick a long recording for an
    // event, so rebuilding one would only spend the budget.
    for (const exact of [true, false])
      for (const sub of subs)
        for (const bank of ["imported", "buffers"] as const)
          for (const src of this.sources.values()) {
            const name = src.name;
            if (src.bank !== bank || src.duration > EVENT_MAX_S) continue;
            const n = name.toLowerCase();
            if (n === skip) continue;
            if (exact ? n === sub : substringHit(name, sub)) {
              this.refill(src);
              return null;
            }
          }
    return null;
  }

  /** Exact-name lookup (case-insensitive) for the original game's event
   * sounds. find()'s substring pass would let an unrelated import, a
   * song called "Switchfoot" say, stand in for the lamp's click. */
  private namedEntry(name: string): { name: string; buf: AudioBuffer } |
      null {
    const want = name.toLowerCase();
    for (const map of [this.imported, this.buffers])
      for (const [n, buf] of map)
        if (n.toLowerCase() === want) {
          this.touch(map, n); // the ambient pick counts as a use
          return { name: n, buf };
        }
    // An exact name with no decoded buffer: its original bytes may
    // rebuild it. The kick is fire-and-forget — this lookup still
    // misses, the next one finds the refill. Requests by name accept
    // any length, so no EVENT_MAX_S filter here.
    for (const src of this.sources.values())
      if (src.name.toLowerCase() === want) { this.refill(src); break; }
    return null;
  }

  private named(name: string): AudioBuffer | null {
    return this.namedEntry(name)?.buf ?? null;
  }

  /** Content key of whichever buffer would loop as ambience now, or
   * "" when the bank has no bubbling at all. */
  private ambientPick(e = this.namedEntry(FILTER_BUBBLING)): string {
    return e ? bufferKey(e.name, e.buf) : "";
  }

  private play(buf: AudioBuffer | null, gain = 0.8, loop = false,
               retry = true, fx?: PlayFx): AudioBufferSourceNode | null {
    if (!buf || !this.ctx) return null;
    // Hidden or silent (muted/volume 0): drop the sound rather than
    // resume() the device below for one nobody would hear. A wanted
    // ambient loop restarts from setHidden(false) / syncSleep.
    if (!this.shouldRun()) return null;
    if (this.ctx.state === "suspended" && retry) {
      // Only the ambient loop and a sound answering the gesture in
      // progress wait out the lock. Anything else (bubbles from a
      // tick, a stale feed) drops here — queueing them all fired a
      // burst of stale sounds on the first click.
      if (!loop && !gestureActive()) return null;
      const ac = this.ctx;
      const gen = this.ambientGen;
      const oneShotGen = this.oneShotGen;
      void ac.resume()
        .then(() => {
          // Superseded by load(), a newer ambient call, or a second
          // ambient call that raced in while resume was pending.
          if (loop && (gen !== this.ambientGen || !this.ambientWanted ||
                       this.ambientSrc)) return;
          if (!loop && oneShotGen !== this.oneShotGen) return;
          // The retry keeps the per-play color: a tap that waited out
          // the lock still lands on its side of the glass, a bubble
          // keeps its pitch jitter.
          const n = this.play(buf, gain, loop, false, fx);
          if (n && loop) this.ambientSrc = n; // keep the loop stoppable
        })
        .catch(() => { /* resume blocked until a user gesture */ });
      return null;
    }
    if (this.ctx.state !== "running") return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = loop;
    if (fx?.rate && fx.rate !== 1) src.playbackRate.value = fx.rate;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    // The loop is only ever the ambient bubbling (startAmbient): keep
    // its gain so stopAmbientSource can fade it out instead of cutting
    // it.
    if (loop) this.ambientGain = g;
    if (fx?.fadeSec) {
      // Fade before the buffer's end — in played seconds, so a
      // non-unit rate can't push it past the last sample.
      const end = this.ctx.currentTime +
        Math.max(0, buf.duration / (fx.rate || 1) - fx.fadeSec - 0.02);
      g.gain.setTargetAtTime(0, end, 0.005);
    }
    src.connect(this.panInto(this.ctx, fx?.pan ?? 0, g));
    g.connect(this.master!); // created with ctx
    src.start();
    if (!loop) this.trackOneShot(src);
    return src;
  }

  feed(pan = 0): void {
    this.play(this.find(["drop", "intowater"]), 0.7, false, true,
              { pan });
  }

  /** Fish entering the tank — the original's water-entry sound. */
  splash(pan = 0): void {
    this.play(this.find(["intowater", "drop"]), 0.7, false, true,
              { pan });
  }

  /** A pellet eaten — silent unless a pack or drop ships a bite. */
  eat(pan = 0): void {
    this.play(this.find(["eat", "gulp", "munch"]), 0.5, false, true,
              { pan });
  }

  /** A water change. Sets without the original's own sound for it
   * splash instead. */
  changeWater(): void {
    this.play(this.named("changewater") ?? this.find(["intowater", "drop"]),
              0.7);
  }

  /** The lamp's switch. */
  lampSwitch(): void {
    this.play(this.named("switch"), 0.8);
  }

  /** Scenery going in: a backdrop, gravel, plant or accessory. */
  sceneryIn(): void {
    this.play(this.named("intowaterbig"), 0.7);
  }

  /** A fish taken out of the tank. */
  fishOut(): void {
    this.play(this.named("letoutwater"), 0.7);
  }

  /** Lifecycle events — the original's own event sounds, when a sound
   * set carrying them is installed. */
  sick(): void {
    this.play(this.named("eventsick"), 0.7);
  }
  dead(): void {
    this.play(this.named("eventdead"), 0.8);
  }
  birth(): void {
    this.play(this.named("eventbirth"), 0.8);
  }
  /** A medicine-backed recovery uses the original EventTiyu sound. */
  recovery(): void {
    const sound = this.named("eventtiyu") ?? this.named("eventbirth");
    if (sound) this.play(sound, 0.7);
  }
  /** A golden meal — a rare victory worth a fanfare. */
  golden(): void {
    this.play(this.named("eventcouple") ?? this.named("pipopa"), 0.85);
  }

  /** A Mac OS 8 alert opening: the game's own caution sound
   * (pipopa, fading out before its truncated end) when a sound set
   * carrying it is installed — otherwise the classic Mac beep,
   * synthesized so a tank with no sounds still speaks. An alert
   * follows a user gesture, so the audio device is created (and
   * woken) on demand here — a sound-less tank owns no context until
   * its first alert. Routed through the master gain like everything
   * else, so Mute and the volume slider hold. */
  alertBeep(): void {
    // A silent or hidden alert must not undo the device's sleep.
    if (!this.shouldRun()) return;
    const own = this.named("pipopa");
    if (own) {
      this.play(own, 0.6, false, true, { fadeSec: 0.05 });
      return;
    }
    const ac = this.context();
    // Created mid-gesture the context may still be settling: beep the
    // moment it runs, or drop the sound (an alert nobody can act on
    // shouldn't spend a second resume()).
    if (ac.state === "suspended") {
      const gen = this.oneShotGen;
      void ac.resume()
        .then(() => {
          if (ac.state === "running" && gen === this.oneShotGen)
            this.alertBeep();
        })
        .catch(() => { /* resume blocked until a user gesture */ });
      return;
    }
    if (ac.state !== "running" || !this.master) return;
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    osc.type = "square";
    osc.frequency.value = BEEP_HZ;
    const g = ac.createGain();
    // Exponential ramps can't start from 0: a 4 ms attack and decay
    // keep the square wave from clicking on or off.
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(BEEP_GAIN, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + BEEP_S);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + BEEP_S + 0.01);
    this.trackOneShot(osc);
  }

  /** Fish are begging — the original's timer chime as a dinner bell.
   * Returns false only while audio can't sound, so the caller keeps
   * waiting through a suspended context; a running context latches
   * even if the sample is absent, since a missing buffer isn't worth
   * a per-frame lookup for the whole episode. */
  dinnerBell(): boolean {
    if (!this.ctx || this.ctx.state !== "running") return false;
    const chime = this.named("timeronoff");
    // A missing buffer never appears mid-episode — latch without it.
    if (!chime) return true;
    // Otherwise report whether it actually sounded, so a transient
    // play() decline retries next tick instead of muting the episode.
    return this.play(chime, 0.45) !== null;
  }

  /** Tap sounds are positional in the original app — by zone in its
   * name set, and stereo-panned to the glass that was knocked. */
  tap(x: number, y: number, w: number, h: number): void {
    const dx = Math.min(x, w - x), dy = Math.min(y, h - y);
    let sub = "center";
    if (dx < w / 4 || dy < h / 4)
      // Compare normalized distances — the tank is wider than tall,
      // so raw pixels call near-side taps "top"/"bottom".
      sub = dx / w < dy / h ? "side" : (y < h - y ? "top" : "bottom");
    this.play(this.find([sub]) ?? this.find(["center", "side"]), 0.8,
              false, true, { pan: panFor(x, w) });
  }

  /** The auto-feeder's timer tripped — the original's TimerOnOff
   * chime, decoded but unused until now. */
  feederChime(): void {
    this.play(this.named("timeronoff"), 0.45);
  }

  /** One fish's note (Fish music, off unless the user asks for it):
   * a soft kalimba struck at `freq`, panned to the fish. Synthesized
   * rather than sampled — there is no record of a fish turning — and
   * built the same way pop() is: nothing without a running context,
   * so a note never spends a resume() the user has to make.
   *
   * The voice is a triangle with a quiet sine an octave up, the
   * struck-string partial that makes a kalimba read as plucked. Both
   * share one envelope that starts and ends at a whisper, so a note
   * can never click.
   */
  note(freq: number, pan = 0, gain = NOTE_GAIN): void {
    if (!this.musicOn || !this.shouldRun()) return;
    const live = this.liveContext();
    if (!live || !Number.isFinite(freq) || freq <= 0 ||
        // An exponential ramp throws on a zero or negative target, so
        // the level needs the same guard as the pitch.
        !Number.isFinite(gain) || gain <= 0) return;
    const { ac, master } = live;
    const t = ac.currentTime;
    const env = ac.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(gain, t + NOTE_ATTACK_S);
    env.gain.exponentialRampToValueAtTime(0.0001, t + NOTE_S);
    const body = ac.createOscillator();
    body.type = "triangle";
    body.frequency.value = freq;
    const partial = ac.createOscillator();
    partial.type = "sine";
    partial.frequency.value = freq * 2;
    const partialGain = ac.createGain();
    partialGain.gain.value = PARTIAL_MIX;
    partial.connect(partialGain).connect(env);
    body.connect(env);
    // Pan only off-centre and only where the WebView has a panner, the
    // way pop() and play() do.
    env.connect(this.panInto(ac, pan, master));
    for (const osc of [body, partial]) {
      osc.start(t);
      osc.stop(t + NOTE_S + 0.01);
      this.trackOneShot(osc);
    }
  }

  /** A bubble rising. A short bubble sound the user added wins —
   * never the filter's loop — panned to the bubble and pitched a touch
   * at random. With none, a soft bloop is synthesized, the way pop()
   * falls back to its plip. */
  bubble(pan = 0): void {
    if (!this.bubblesOn || !this.shouldRun()) return;
    const own = this.find(["bubble"], FILTER_BUBBLING);
    if (own) {
      this.play(own, 0.4, false, true,
                { pan, rate: 0.94 + Math.random() * 0.12 });
      return;
    }
    const live = this.liveContext();
    if (!live) return;
    const f0 = BLOOP_HZ[0] + Math.random() * (BLOOP_HZ[1] - BLOOP_HZ[0]);
    // The rising chirp of a real bubble clearing the surface: keep
    // climbing across the whole pulse rather than flattening early.
    this.chirp(live, f0, f0 * 1.5, BLOOP_S, BLOOP_S, BLOOP_GAIN, pan);
  }

  /** A bubble popped by a click, panned to it. A sound the user added
   * with "pop" in its name plays if there is one; otherwise a soft
   * rising plip is synthesized, like the resonance of a small bubble
   * bursting. Off with the other bubble sounds, and silent in a tank
   * without sounds (no context yet) or while hidden, as every other
   * event is. */
  pop(pan = 0): void {
    if (!this.bubblesOn) return;
    const own = this.find(["pop"]);
    if (own) { this.play(own, 0.5, false, true, { pan }); return; }
    const live = this.liveContext();
    if (live)
      this.chirp(live, POP_HZ[0], POP_HZ[1], POP_S / 2, POP_S, POP_GAIN, pan);
  }

  /** The device a synthesized sound may use right now: a running
   * context on a visible, audible tank. Never creates or resumes one —
   * a synthesized sound drops rather than spend a resume(). */
  private liveContext(): LiveAudio | null {
    const ac = this.ctx, master = this.master;
    if (!ac || !master || !this.shouldRun() || ac.state !== "running")
      return null;
    return { ac, master };
  }

  /** `dest`, or a StereoPannerNode feeding it when the sound is panned:
   * connect a source to the returned node, never chain past it.
   * StereoPannerNode needs WebKit 14.1+, fine for macOS 12 — and a
   * pan of 0 keeps the direct path, so the node is opt-in only. */
  private panInto(ac: AudioContext, pan: number, dest: AudioNode): AudioNode {
    if (pan === 0 || typeof ac.createStereoPanner !== "function") return dest;
    const p = ac.createStereoPanner();
    p.pan.value = pan;
    p.connect(dest);
    return p;
  }

  /** A one-shot sine gliding from f0 to f1 over rampS seconds, `durS`
   * long at a `peak` gain, panned, into the master. */
  private chirp({ ac, master }: LiveAudio, f0: number, f1: number,
                rampS: number, durS: number, peak: number,
                pan: number): void {
    const t = ac.currentTime;
    const osc = ac.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(f0, t);
    osc.frequency.exponentialRampToValueAtTime(f1, t + rampS);
    const g = ac.createGain();
    // Exponential ramps can't start from 0: from a whisper to the peak
    // in 4 ms, then away, so it never clicks on or off.
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + durS);
    osc.connect(this.panInto(ac, pan, g));
    g.connect(master);
    osc.start(t);
    osc.stop(t + durS + 0.01);
    this.trackOneShot(osc);
  }

  /** The degauss coil's BWONG — synthesized, not a bank sound: a 55 Hz
   * thump under a whine that sweeps down through a lowpass as the
   * field dies. Silent unless the context is already running — a
   * degauss the user can't hear shouldn't spend a resume(). */
  degauss(): void {
    const live = this.liveContext();
    if (!live) return;
    const { ac, master } = live;
    const t = ac.currentTime;
    const thump = ac.createOscillator();
    thump.type = "sine";
    thump.frequency.value = 55;
    const tg = ac.createGain();
    tg.gain.setValueAtTime(0.5, t);
    tg.gain.exponentialRampToValueAtTime(0.001, t + 0.25);
    thump.connect(tg).connect(master);
    thump.start(t);
    thump.stop(t + 0.3);
    this.trackOneShot(thump);
    const whine = ac.createOscillator();
    whine.type = "sawtooth";
    whine.frequency.setValueAtTime(900, t);
    whine.frequency.exponentialRampToValueAtTime(300, t + 0.5);
    const lp = ac.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 300;
    const wg = ac.createGain();
    wg.gain.setValueAtTime(0.12, t);
    wg.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    whine.connect(lp).connect(wg).connect(master);
    whine.start(t);
    whine.stop(t + 0.7);
    this.trackOneShot(whine);
  }

  /** The tank has opened with its saved sounds loaded: start the
   * bubbling, and play the opening sound now if audio may start by
   * itself (the app), else on the first unlock (a browser). */
  open(): void {
    // Silent at launch: skip the opening outright so the first unmute
    // doesn't play it hours late.
    this.openingDue = this.level() > 0 && this.named(OPENING) !== null;
    this.startAmbient();
    this.playOpening();
  }

  private playOpening(): void {
    if (!this.openingDue || this.hidden || this.ctx?.state !== "running")
      return;
    this.openingDue = false;
    this.play(this.named(OPENING), 0.7, false, false);
  }

  /** Loop the filter's bubbling under everything, as the original does.
   * The "Water ambience" switch (setOptions' `ambient`) turns it off. */
  startAmbient(): void {
    if (!this.ambientOn || this.ambientSrc) return; // off, or already live
    this.ambientWanted = true;
    // One lookup feeds both the key and the source — two independent
    // picks could disagree if tie-breaking ever diverged.
    const e = this.namedEntry(FILTER_BUBBLING);
    // Default params fire on explicit undefined too — guard so an
    // empty bank doesn't trigger a second namedEntry lookup.
    this.ambientKey = e ? this.ambientPick(e) : "";
    this.ambientGen++; // stale pending starts abort in play()
    this.ambientSrc = this.play(e?.buf ?? null, AMBIENT_GAIN, true);
  }
}
