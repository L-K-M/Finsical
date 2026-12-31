import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bufferBytes, FEEDBACK_MAX_S, gainForVolume, loadSoundConfig,
         panFor, planSoundEvict, SLEEP_AFTER_MS, SOUND_CACHE_BYTES,
         SOUND_DEFAULTS, SOURCE_CACHE_BYTES, sanitizeSoundConfig,
         TankAudio }
  from "./audio.js";
import type { AzpackManifest } from "../core/data/azpack.js";

// A minimal stand-in for WebAudio: records connections, gain values,
// scheduled fades and start()/stop() calls so the routing can be read
// back without an audio device.
class FakeParam {
  value = 1;
  targets: [number, number, number][] = [];
  /** setValueAtTime and exponential ramps, as [value, time]. */
  points: [number, number][] = [];
  setTargetAtTime(v: number, t: number, tau: number): void {
    this.targets.push([v, t, tau]);
  }
  setValueAtTime(v: number, t: number): void { this.points.push([v, t]); }
  exponentialRampToValueAtTime(v: number, t: number): void {
    this.points.push([v, t]);
  }
}
class FakeNode {
  out: FakeNode[] = [];
  connect<T extends FakeNode>(n: T): T { this.out.push(n); return n; }
}
class FakeGain extends FakeNode { gain = new FakeParam(); }
class FakePanner extends FakeNode { pan = new FakeParam(); }
class FakeFilter extends FakeNode {
  type = "lowpass";
  frequency = new FakeParam();
}
class FakeBuffer {
  readonly numberOfChannels = 1;
  constructor(readonly duration: number,
              readonly sampleRate: number,
              private readonly bytes: Uint8Array) {}
  getChannelData(_ch: number): Float32Array {
    return Float32Array.from(this.bytes);
  }
}
class FakeSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  playbackRate = new FakeParam();
  onended: (() => void) | null = null;
  starts = 0;
  stops: (number | undefined)[] = [];
  start(): void { this.starts++; }
  stop(t?: number): void { this.stops.push(t); }
}
class FakeOsc extends FakeSource {
  type = "sine";
  frequency = new FakeParam();
}
class FakeContext {
  static last: FakeContext | null = null;
  state = "running";
  onstatechange: (() => void) | null = null;
  currentTime = 10;
  destination = new FakeNode();
  gains: FakeGain[] = [];
  sources: FakeSource[] = [];
  oscs: FakeOsc[] = [];
  constructor() { FakeContext.last = this; }
  createOscillator(): FakeOsc {
    const o = new FakeOsc();
    this.oscs.push(o);
    return o;
  }
  createGain(): FakeGain {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  createBiquadFilter(): FakeFilter { return new FakeFilter(); }
  panners: FakePanner[] = [];
  createStereoPanner(): FakePanner {
    const p = new FakePanner();
    this.panners.push(p);
    return p;
  }
  createBufferSource(): FakeSource {
    const s = new FakeSource();
    this.sources.push(s);
    return s;
  }
  // The "WAV" byte count doubles as the clip's length in seconds.
  decodeAudioData(buf: ArrayBuffer): Promise<FakeBuffer> {
    return Promise.resolve(
      new FakeBuffer(buf.byteLength, 8000, new Uint8Array(buf)));
  }
  // State changes settle on a microtask, like the real ones.
  resume(): Promise<void> {
    return Promise.resolve().then(() => { this.state = "running"; });
  }
  suspend(): Promise<void> {
    return Promise.resolve().then(() => { this.state = "suspended"; });
  }
  /** Looping sources started and not stopped: live ambient loops. */
  loops(): number {
    return this.sources
      .filter((s) => s.loop && s.starts > 0 && !s.stops.length).length;
  }
}

const wav = (seconds: number): Uint8Array => new Uint8Array(seconds);
/** The original's filter bubbling, the one sound it loops. */
const LOOP = "AZ bubble 9003";

async function tank(names: Record<string, number>):
    Promise<{ audio: TankAudio; ac: FakeContext; master: FakeGain }> {
  const audio = new TankAudio();
  await audio.addWavs(Object.entries(names)
    .map(([name, s]) => ({ name, wav: wav(s) })));
  const ac = FakeContext.last!;
  // The first gain node is the master, wired straight to the device.
  const master = ac.gains[0]!;
  expect(master.out).toEqual([ac.destination]);
  return { audio, ac, master };
}

/** Where a gain is headed: its last glide target, else its value. */
const level = (p: FakeParam): number => p.targets.at(-1)?.[0] ?? p.value;

/** The master gain a source's chain ends in (source -> gain -> ?). */
const sinkOf = (s: FakeSource): FakeNode => s.out[0]!.out[0]!;

beforeEach(() => {
  FakeContext.last = null;
  vi.stubGlobal("AudioContext", FakeContext);
});
// restoreAllMocks too: a spy (console.warn in the load test) would
// otherwise stay mocked for every later test in the file.
afterEach(() => {
  vi.unstubAllGlobals(); vi.restoreAllMocks();
  delete (navigator as { userActivation?: unknown }).userActivation;
});

// Shadow only userActivation on the real navigator — stubGlobal would
// blank every other navigator property for the test's duration.
const stubActivation = (isActive: boolean): void => {
  Object.defineProperty(navigator, "userActivation",
    { configurable: true, get: () => ({ isActive }) });
};

describe("gainForVolume", () => {
  it("is quadratic over the slider range", () => {
    expect(gainForVolume(0)).toBe(0);
    expect(gainForVolume(1)).toBe(1);
    expect(gainForVolume(0.5)).toBe(0.25);
  });
});

describe("TankAudio master gain", () => {
  it("routes every sound through the master and maps the volume", async () => {
    const { audio, ac, master } = await tank({ bubble: 1, drop: 1 });
    expect(master.gain.value).toBe(gainForVolume(SOUND_DEFAULTS.volume));
    audio.bubble();
    audio.feed();
    expect(ac.sources).toHaveLength(2);
    for (const s of ac.sources) expect(sinkOf(s)).toBe(master);
    audio.setVolume(0.5);
    expect(level(master.gain)).toBe(0.25); // quadratic: -12 dB at 50%
    audio.setVolume(3);
    expect(level(master.gain)).toBe(1);
  });

  it("applies settings made before the context existed", async () => {
    const audio = new TankAudio();
    audio.setVolume(0.4);
    audio.setMuted(true);
    await audio.addWavs([{ name: "bubble", wav: wav(1) }]);
    expect(FakeContext.last!.gains[0]!.gain.value).toBe(0);
    audio.setMuted(false);
    expect(level(FakeContext.last!.gains[0]!.gain))
      .toBe(gainForVolume(0.4));
  });

  it("mute sets the master to 0 and unmute restores the volume", async () => {
    const { audio, master } = await tank({ bubble: 1 });
    audio.setVolume(0.5);
    audio.setMuted(true);
    expect(level(master.gain)).toBe(0);
    audio.setVolume(0.9); // adjusting while muted stays silent
    expect(level(master.gain)).toBe(0);
    audio.setMuted(false);
    expect(level(master.gain)).toBe(gainForVolume(0.9));
  });

  it("glides a live level change instead of stepping it", async () => {
    const { audio, ac, master } = await tank({ bubble: 1 });
    const before = master.gain.value;
    audio.setMuted(true);
    expect(master.gain.value).toBe(before); // no instant write
    const [v, t] = master.gain.targets.at(-1)!;
    expect([v, t]).toEqual([0, ac.currentTime]);
  });
});

describe("TankAudio.load", () => {
  it("decodes a pack's sounds concurrently, through the master", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const manifest: AzpackManifest = {
      format: "azpack/1", tag: "T", version: 1, chunks: [], names: [],
      sounds: [{ name: "bubble", file: "s/bubble.wav" },
               { name: "bad", file: "s/bad.wav" }],
    };
    const audio = new TankAudio();
    await audio.load(async (path) => {
      if (path.includes("bad")) throw new Error("unreadable");
      return wav(1);
    }, manifest);
    const ac = FakeContext.last!;
    // A bare AudioContext here would leave no master for play() to use.
    const master = ac.gains[0]!;
    expect(master.out).toEqual([ac.destination]);
    audio.bubble(); // the bad entry is skipped, the good one plays
    expect(ac.sources).toHaveLength(1);
    expect(sinkOf(ac.sources[0]!)).toBe(master);
  });

  const manifestOf = (...names: string[]): AzpackManifest => ({
    format: "azpack/1", tag: "T", version: 1, chunks: [], names: [],
    sounds: names.map((name) => ({ name, file: `s/${name}.wav` })),
  });
  const wavs = new Map<string, Uint8Array>();
  beforeEach(() => wavs.clear());
  const readWav = async (path: string): Promise<Uint8Array> => {
    const w = wavs.get(path);
    if (!w) throw new Error(`no fixture for ${path}`); // loud, not a decode-skip
    return w;
  };

  it("a second pack's load keeps the first pack's other sounds", async () => {
    // Manifests merge: pack B replaces its same-named entries, not the
    // whole table — dropping two .azpacks must not mute pack A.
    const audio = new TankAudio();
    wavs.set("s/drop.wav", wav(1)); wavs.set("s/bubble.wav", wav(1));
    await audio.load(readWav, manifestOf("drop"));
    await audio.load(readWav, manifestOf("bubble"));
    const ac = FakeContext.last!;
    audio.bubble();
    audio.feed(); // plays pack A's "drop" — wiped before the fix
    expect(ac.sources).toHaveLength(2);
  });

  it("restarts the ambient loop when a pack replaces its bubbling",
     async () => {
    const audio = new TankAudio();
    wavs.set(`s/${LOOP}.wav`, wav(30));
    await audio.load(readWav, manifestOf(LOOP));
    audio.startAmbient();
    const ac = FakeContext.last!;
    expect(ac.loops()).toBe(1);
    wavs.set(`s/${LOOP}.wav`, wav(60)); // same name, new take
    await audio.load(readWav, manifestOf(LOOP));
    const loops = ac.sources.filter((s) => s.loop);
    expect(loops[0]!.stops).toHaveLength(1); // old loop stopped
    expect(loops[1]!.starts).toBe(1);        // replacement running
    expect(ac.loops()).toBe(1);
  });

  it("leaves the loop alone when a load doesn't touch its bubbling",
     async () => {
    const audio = new TankAudio();
    wavs.set(`s/${LOOP}.wav`, wav(30)); wavs.set("s/bubble.wav", wav(1));
    await audio.load(readWav, manifestOf(LOOP));
    audio.startAmbient();
    const ac = FakeContext.last!;
    await audio.load(readWav, manifestOf("bubble"));
    const loop = ac.sources.filter((s) => s.loop)[0]!;
    expect(loop.stops).toHaveLength(0);
  });

  it("re-loading the same pack leaves the loop running", async () => {
    // A re-drop decodes to a fresh AudioBuffer for identical bytes —
    // object identity would restart the loop on a semantic no-op.
    const audio = new TankAudio();
    wavs.set(`s/${LOOP}.wav`, wav(30));
    await audio.load(readWav, manifestOf(LOOP));
    audio.startAmbient();
    const ac = FakeContext.last!;
    await audio.load(readWav, manifestOf(LOOP)); // same take again
    const loop = ac.sources.filter((s) => s.loop)[0]!;
    expect(loop.stops).toHaveLength(0);
  });

  it("restarts the loop on a same-length re-encode", async () => {
    // Same name and duration, and identical endpoints — a remaster
    // that only differs mid-clip. Duration or an endpoint probe can't
    // tell it from the original; the sparse probe can.
    const audio = new TankAudio();
    wavs.set(`s/${LOOP}.wav`, wav(30));
    await audio.load(readWav, manifestOf(LOOP));
    audio.startAmbient();
    const ac = FakeContext.last!;
    // Derive the remaster from the original bytes and flip a middle
    // run — identical endpoints by construction, so an endpoint-only
    // probe would wrongly call this the same clip.
    const remaster = wavs.get(`s/${LOOP}.wav`)!.slice();
    for (let i = 8; i < 16; i++) remaster[i] = 255 - remaster[i]!;
    wavs.set(`s/${LOOP}.wav`, remaster);
    await audio.load(readWav, manifestOf(LOOP));
    const loops = ac.sources.filter((s) => s.loop);
    expect(loops[0]!.stops).toHaveLength(1); // old loop stopped
    expect(loops[1]!.starts).toBe(1);        // replacement running
    // And it's the new clip looping, not a stale restart of the old.
    expect(loops[1]!.buffer).not.toBe(loops[0]!.buffer);
    expect(loops[1]!.buffer!.getChannelData(0)[12]).toBe(remaster[12]);
    expect(ac.loops()).toBe(1);
  });

  it("starts ambient once bubbling arrives after an empty start", async () => {
    // startAmbient on an empty bank records ambientKey "" — the state
    // that must trigger a late start when bubbling lands.
    const audio = new TankAudio();
    wavs.set("s/bubble.wav", wav(1)); // a pack without the bubbling loop
    await audio.load(readWav, manifestOf("bubble"));
    audio.startAmbient();
    expect(FakeContext.last!.loops()).toBe(0); // empty start stays silent
    wavs.set(`s/${LOOP}.wav`, wav(30));
    await audio.load(readWav, manifestOf(LOOP));
    expect(FakeContext.last!.loops()).toBe(1); // begins, not silent
  });

  it("an evicted pack sound re-decodes through its pack reader on demand",
     async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    // Each fill decodes to > budget/2 at 8 kHz mono float32.
    const big = Math.ceil(SOUND_CACHE_BYTES / (8000 * 4) / 2) + 1;
    wavs.set("s/drop.wav", wav(1));
    for (const m of ["m0", "m1", "m2", "m3", "m4", "m5"])
      wavs.set(`s/${m}.wav`, wav(big));
    const audio = new TankAudio();
    // drop sits oldest in the manifest, so the budget pressure the
    // big fills bring evicts it while they survive.
    await audio.load(readWav,
      manifestOf("drop", "m0", "m1", "m2", "m3", "m4", "m5"));
    expect(audio.decodedNames("buffers")).toEqual(["m5"]);
    const ac = FakeContext.last!;
    const decodes = vi.spyOn(ac, "decodeAudioData");
    // The first feed after the eviction can only kick the rebuild;
    // the next one plays the refilled sound.
    audio.feed();
    expect(ac.sources).toHaveLength(0); // a rebuild kicked, not a play
    await flush();
    expect(decodes).toHaveBeenCalledTimes(1);
    expect(audio.decodedNames("buffers")).toContain("drop");
    audio.feed();
    expect(ac.sources).toHaveLength(1);
    expect(decodes).toHaveBeenCalledTimes(1);
  });

  it("an evicted exact-name sound refills through its pack reader too",
     async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const big = Math.ceil(SOUND_CACHE_BYTES / (8000 * 4) / 2) + 1;
    wavs.set("s/switch.wav", wav(1));
    for (const m of ["m0", "m1", "m2", "m3", "m4", "m5"])
      wavs.set(`s/${m}.wav`, wav(big));
    const audio = new TankAudio();
    await audio.load(readWav,
      manifestOf("switch", "m0", "m1", "m2", "m3", "m4", "m5"));
    const ac = FakeContext.last!;
    audio.lampSwitch(); // evicted: the first call only kicks the rebuild
    expect(ac.sources).toHaveLength(0);
    await flush();
    audio.lampSwitch();
    expect(ac.sources).toHaveLength(1);
  });
});

describe("TankAudio options", () => {
  it("bubbles off makes bubble() silent", async () => {
    const { audio, ac } = await tank({ bubble: 1 });
    audio.setOptions({ bubbles: false });
    audio.bubble();
    expect(ac.sources).toHaveLength(0);
    audio.setOptions({ bubbles: true });
    audio.bubble();
    expect(ac.sources).toHaveLength(1);
  });

  it("ambient off stops a live loop and startAmbient does nothing",
     async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.startAmbient();
    const loop = ac.sources[0]!;
    expect(loop.loop).toBe(true);
    audio.setOptions({ ambient: false });
    expect(loop.stops).toHaveLength(1);
    audio.startAmbient();
    expect(ac.sources).toHaveLength(1);
    // Turning it back on restarts the loop, once.
    audio.setOptions({ ambient: true });
    audio.setOptions({ ambient: true });
    expect(ac.sources).toHaveLength(2);
    expect(ac.sources[1]!.loop).toBe(true);
  });

  it("ambient off fades the loop out instead of cutting it", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.startAmbient();
    const loop = ac.sources[0]!;
    audio.setOptions({ ambient: false });
    // A hard stop() mid-waveform clicks: the loop's own gain glides to
    // zero and the stop is scheduled past the glide's tail, not cut on
    // the spot.
    expect(loop.stops).toHaveLength(1);
    expect(loop.stops[0]).toBeGreaterThan(ac.currentTime);
    const g = loop.out[0] as FakeGain;
    expect(g.gain.targets.at(-1)?.[0]).toBe(0);
  });

  it("ambient off aborts a loop waiting on a locked context", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    ac.state = "suspended";
    let finishResume!: () => void;
    ac.resume = () => new Promise<void>((resolve) => {
      finishResume = () => { ac.state = "running"; resolve(); };
    });
    audio.startAmbient(); // queues a resume() retry
    audio.setOptions({ ambient: false });
    finishResume();
    // Drain the resume and its continuation without coupling the test
    // to the number of promise turns in TankAudio.
    await flush();
    expect(ac.sources).toHaveLength(0);
  });
});

describe("TankAudio install feedback", () => {
  it("a second playImported stops the first", async () => {
    const { audio, ac, master } = await tank({ a: 1, b: 2 });
    audio.playImported("a");
    audio.playImported("b");
    const [first, second] = ac.sources;
    expect(first!.stops).toHaveLength(1);
    expect(second!.starts).toBe(1);
    expect(second!.stops).toHaveLength(0); // short clips play out
    expect(sinkOf(second!)).toBe(master);
  });

  it("a superseded cue fades out instead of cutting", async () => {
    // A long record already carries its own 4 s fade and stop; a newer
    // cue must replace both with a short fade, not cut mid-waveform.
    const { audio, ac } = await tank({ a: 205, b: 2 });
    audio.playImported("a");
    audio.playImported("b");
    const first = ac.sources[0]!;
    expect(first.stops.length).toBeGreaterThanOrEqual(1);
    const stop = first.stops.at(-1);
    expect(stop).toBeGreaterThan(ac.currentTime);
    expect(stop).toBeLessThan(ac.currentTime + FEEDBACK_MAX_S);
    const g = first.out[0] as FakeGain;
    expect(g.gain.targets.at(-1)?.[0]).toBe(0);
    expect(g.gain.targets.at(-1)?.[1]).toBe(ac.currentTime);
  });

  it("an ended clip is not stopped again", async () => {
    const { audio, ac } = await tank({ a: 1, b: 1 });
    audio.playImported("a");
    ac.sources[0]!.onended!();
    audio.playImported("b");
    expect(ac.sources[0]!.stops).toHaveLength(0);
  });

  it("fades a long record and stops it after 4 s", async () => {
    const { audio, ac } = await tank({ Macinfish: 205 });
    audio.playImported("Macinfish");
    const src = ac.sources[0]!;
    expect(src.stops).toEqual([ac.currentTime + FEEDBACK_MAX_S]);
    const fade = (src.out[0] as FakeGain).gain.targets;
    expect(fade).toHaveLength(1);
    expect(fade[0]![0]).toBe(0);
    expect(fade[0]![1]).toBeGreaterThan(ac.currentTime);
    expect(fade[0]![1]).toBeLessThan(ac.currentTime + FEEDBACK_MAX_S);
  });

  it("drops the cue and samples while muted, at volume 0 or hidden",
     async () => {
    const { audio, ac } = await tank({ a: 1, side: 1 });
    audio.setMuted(true);
    audio.playImported("a");
    audio.tap(10, 100, 320, 200);
    audio.setMuted(false);
    audio.setVolume(0);
    audio.playImported("a");
    audio.tap(10, 100, 320, 200);
    audio.setVolume(0.5);
    audio.setHidden(true);
    audio.playImported("a");
    audio.tap(10, 100, 320, 200);
    expect(ac.sources).toHaveLength(0);
  });

  it("stays silent while the context is locked", async () => {
    const { audio, ac } = await tank({ a: 1 });
    ac.state = "suspended";
    audio.playImported("a");
    ac.state = "running";
    await Promise.resolve();
    expect(ac.sources).toHaveLength(0);
  });

  it("waits out the lock when the install gesture is still held",
     async () => {
    // The Add-to-Tank click/drop is a user activation: the cue it
    // triggered must resume and play, not drop on the locked context.
    const { audio, ac } = await tank({ a: 1 });
    ac.state = "suspended";
    stubActivation(true);
    audio.playImported("a");
    await flush();
    expect(ac.sources).toHaveLength(1);
  });

  it("rides an unlock() resume already in flight after the gesture " +
     "lapses", async () => {
    // The drop handler unlocks during the gesture; the WAV decode can
    // finish after isActive lapses — the cue must still land.
    const { audio, ac } = await tank({ a: 1 });
    ac.state = "suspended";
    audio.unlock(); // gesture's resume: pending, no activation needed
    audio.playImported("a"); // decode landing late
    await flush();
    expect(ac.sources).toHaveLength(1);
  });

  it("a pack load kills a feedback cue still waiting on resume",
     async () => {
    const { audio, ac } = await tank({ a: 1 });
    ac.state = "suspended";
    stubActivation(true);
    audio.playImported("a"); // deferred behind the locked context
    await audio.load(async () => wav(1), {
      format: "azpack/1", tag: "T", version: 1, chunks: [], names: [],
      sounds: [{ name: "b", file: "s/b.wav" }],
    });
    await flush();
    expect(ac.sources).toHaveLength(0); // superseded — must not play
  });

  it("a live gesture starts a fresh resume rather than riding a " +
     "parked one", async () => {
    const { audio, ac } = await tank({ a: 1 });
    ac.state = "suspended";
    // A gesture-less unlock() resume can stay pending forever on an
    // autoplay-blocked context.
    ac.resume = () => new Promise<void>(() => {});
    audio.unlock();
    // The gesture arrives with the decode — the cue must not wait on
    // the parked promise.
    ac.resume = () =>
      Promise.resolve().then(() => { ac.state = "running"; });
    stubActivation(true);
    audio.playImported("a");
    await flush();
    expect(ac.sources).toHaveLength(1);
  });

  it("drops the cue rather than looping when resume leaves the " +
     "context suspended", async () => {
    const { audio, ac } = await tank({ a: 1 });
    ac.state = "suspended";
    let resumes = 0;
    // A quirky embedder can resolve resume() without running.
    ac.resume = () => { resumes++; return Promise.resolve(); };
    stubActivation(true);
    audio.playImported("a");
    await flush();
    expect(ac.sources).toHaveLength(0);
    expect(resumes).toBe(1); // retried once, then dropped — no loop
  });

  it("a pack load stops the previous pack's feedback", async () => {
    // load() merges sound tables; the old pack's feedback must not
    // overlap the new one's install cue.
    const { audio, ac } = await tank({ a: 1 });
    audio.playImported("a");
    await audio.load(async () => wav(1), {
      format: "azpack/1", tag: "T", version: 1, chunks: [], names: [],
      sounds: [{ name: "b", file: "s/b.wav" }],
    });
    expect(ac.sources[0]!.stops).toHaveLength(1);
    expect(ac.sources).toHaveLength(1); // load decodes nothing live
  });
});

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe("TankAudio behind a locked context", () => {
  it("drops one-shots instead of bursting them at the first gesture",
     async () => {
    const { audio, ac } = await tank({ drop: 1, IntoWater: 2 });
    ac.state = "suspended"; // no user gesture yet
    audio.feed();
    audio.splash();
    audio.tap(160, 100, 320, 200);
    ac.state = "running";
    await flush();
    expect(ac.sources).toHaveLength(0);
    // The first gesture unlocks only what is still wanted.
    audio.unlock();
    await flush();
    expect(ac.sources).toHaveLength(0);
  });

  it("still defers only the ambient loop behind the lock", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    ac.state = "suspended";
    audio.startAmbient();
    audio.feed(); // a one-shot in between — dropped, never queued
    await flush();
    // Only the loop's deferred start replayed; the feed is gone.
    expect(ac.sources).toHaveLength(1);
    expect(ac.loops()).toBe(1);
    audio.unlock();
    await flush();
    expect(ac.loops()).toBe(1); // no stacking, no burst
  });

  it("keeps a deferred tap's stereo pan when the lock lifts", async () => {
    // The first knock after a browser unlock answers the gesture that
    // is still held: it waits out the lock and replays — with its pan.
    const { audio, ac } = await tank({ center: 1 });
    ac.state = "suspended";
    stubActivation(true);
    audio.tap(10, 100, 320, 200); // hard against the left glass
    await flush();
    const src = ac.sources[0]!;
    expect(src.out[0]).toBeInstanceOf(FakePanner);
    expect((src.out[0] as FakePanner).pan.value).toBeCloseTo(-0.75);
  });

  it("keeps a deferred bubble's pitch jitter when the lock lifts", async () => {
    const { audio, ac } = await tank({ bubble: 1 });
    ac.state = "suspended";
    stubActivation(true);
    vi.spyOn(Math, "random").mockReturnValue(0.25); // rate 0.94 + 0.03
    audio.bubble(0.5);
    await flush();
    const src = ac.sources[0]!;
    expect(src.playbackRate.value).toBeCloseTo(0.97);
    expect(src.out[0]).toBeInstanceOf(FakePanner);
  });
});

describe("TankAudio ambient restarts", () => {
  it("does not restart the loop for an identical re-import", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.startAmbient();
    const loop = ac.sources[0]!;
    expect(loop.loop).toBe(true);
    // soundsLoaded reloads re-decode the same bytes — a new buffer
    // object for the same record. The loop keeps playing, no blip.
    await audio.addWavs([{ name: LOOP, wav: wav(30) }]);
    expect(loop.stops).toHaveLength(0);
    expect(ac.loops()).toBe(1);
  });

  it("restarts the loop when the bubbling record actually changes",
     async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.startAmbient();
    const loop = ac.sources[0]!;
    // A different recording under the same name takes the slot.
    await audio.addWavs([{ name: LOOP, wav: wav(45) }]);
    expect(loop.stops).toHaveLength(1);
    expect(ac.loops()).toBe(1);
    expect(ac.sources[1]!.buffer?.duration).toBe(45);
  });

  it("does not blip when the changed record re-imports identically",
     async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.startAmbient();
    await audio.addWavs([{ name: LOOP, wav: wav(45) }]); // record changes
    const loop = ac.sources[1]!;
    // A reload of the new record and removing an unrelated name must
    // leave the live loop alone — the restart refreshed ambientKey.
    await audio.addWavs([{ name: LOOP, wav: wav(45) }]);
    audio.removeWavs(["unrelated"]);
    expect(loop.stops).toHaveLength(0);
    expect(ac.loops()).toBe(1);
  });

  it("stops the loop when every bubbling record is removed", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.startAmbient();
    const loop = ac.sources[0]!;
    audio.removeWavs([LOOP]);
    expect(loop.stops).toHaveLength(1);
    expect(ac.loops()).toBe(0);
  });
});

describe("TankAudio.blocked", () => {
  it("is false for a tank with no sounds, which has nothing to unlock",
     () => {
    // No sound ever loaded: no context, so no click would play anything.
    expect(new TankAudio().blocked).toBe(false);
  });

  it("is true only while a loaded tank waits on a gesture", async () => {
    const { audio, ac } = await tank({ drop: 1 });
    expect(audio.blocked).toBe(false); // running: nothing to ask for
    ac.state = "suspended"; // the browser's autoplay lock
    expect(audio.blocked).toBe(true);
    audio.unlock();
    await flush();
    expect(ac.state).toBe("running");
    expect(audio.blocked).toBe(false);
  });

  it("is false while muted, at volume 0 or hidden", async () => {
    const { audio, ac } = await tank({ drop: 1 });
    ac.state = "suspended";
    audio.setMuted(true);
    expect(audio.blocked).toBe(false);
    audio.setMuted(false);
    audio.setVolume(0);
    expect(audio.blocked).toBe(false);
    audio.setVolume(0.5);
    expect(audio.blocked).toBe(true);
    // Hidden suspends the device on purpose; it isn't a lock to lift.
    audio.setHidden(true);
    await flush();
    expect(audio.blocked).toBe(false);
  });
});

describe("TankAudio.setHidden", () => {
  it("keeps the device asleep when a gesture unlocks while hidden", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, bubble: 1 });
    audio.setHidden(true);
    await flush();
    audio.unlock();
    await flush();
    expect(ac.state).toBe("suspended");
    expect(ac.loops()).toBe(0);
  });

  it("suspends while hidden and resumes the same loop", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, bubble: 1 });
    audio.startAmbient();
    expect(ac.loops()).toBe(1);

    audio.setHidden(true);
    await flush();
    expect(ac.state).toBe("suspended");

    audio.setHidden(false);
    await flush();
    expect(ac.state).toBe("running");
    expect(ac.loops()).toBe(1);
  });

  it("plays nothing and doesn't wake the device while hidden", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, bubble: 1 });
    audio.setHidden(true);
    await flush();
    audio.bubble();
    audio.startAmbient();
    await flush();
    expect(ac.state).toBe("suspended");
    expect(ac.sources).toHaveLength(0);

    // The ambient asked for while hidden starts once on return.
    audio.setHidden(false);
    await flush();
    expect(ac.loops()).toBe(1);
  });

  it("never stacks a second loop when a pending start races the hide",
     async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, bubble: 1 });
    ac.state = "suspended"; // autoplay-gated until a gesture
    audio.startAmbient();   // queues a resume() retry
    audio.setHidden(true);
    await flush();
    expect(ac.loops()).toBe(0);

    audio.setHidden(false);
    audio.unlock();         // a click right on return races the resume
    await flush();
    expect(ac.loops()).toBe(1);
  });

  it("creates the context suspended when hidden", async () => {
    const audio = new TankAudio();
    audio.setHidden(true);
    await audio.addWavs([{ name: LOOP, wav: wav(30) }]);
    audio.startAmbient();
    await flush();
    const ac = FakeContext.last!;
    expect(ac.state).toBe("suspended");
    expect(ac.loops()).toBe(0);
    audio.setHidden(false);
    await flush();
    expect(ac.loops()).toBe(1);
  });
});

// A muted or volume-0 tank suspends its device: nothing to hear, so
// no stream to keep running. The suspend lands SLEEP_AFTER_MS (60 ms)
// after the level hits zero; the tests sit it out in real time.
describe("TankAudio silent sleep", () => {
  const sleepBeat = (): Promise<void> =>
    new Promise((r) => setTimeout(r, SLEEP_AFTER_MS + 40));

  it.each(["mute", "volume zero", "hidden"])(
    "ends live one-shots before %s sleep without ending continuous sound", async (mode) => {
      vi.useFakeTimers();
      try {
        const { audio, ac } = await tank({ [LOOP]: 30, drop: 8,
          pipopa: 1, feedback: 8 });
        audio.startAmbient();
        audio.setFlyback(true);
        const tube = [...ac.oscs];
        audio.setOptions({ music: true });
        audio.feed();
        audio.playImported("feedback");
        audio.alertBeep();
        audio.note(440);
        audio.bubble();
        audio.pop();
        audio.degauss();
        const voices = [...ac.sources.filter(s => !s.loop),
          ...ac.oscs.filter(o => !tube.includes(o))];
        expect(voices.length).toBeGreaterThan(5);
        if (mode === "hidden") audio.setHidden(true);
        else {
          if (mode === "mute") audio.setMuted(true);
          else audio.setVolume(0);
          expect(voices.every(s => !s.stops.includes(undefined))).toBe(true);
        }
        await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS + 1);
        expect(ac.state).toBe("suspended");
        for (const voice of voices) expect(voice.stops).toContain(undefined);
        expect(ac.loops()).toBe(1);
        expect(tube.every(o => o.stops.length === 0)).toBe(true);

        if (mode === "hidden") audio.setHidden(false);
        else if (mode === "mute") audio.setMuted(false);
        else audio.setVolume(SOUND_DEFAULTS.volume);
        await vi.advanceTimersByTimeAsync(0);
        expect(ac.state).toBe("running");
        expect(ac.loops()).toBe(1);
        expect(ac.sources.filter(s => !s.loop)).toHaveLength(
          voices.filter(s => !(s instanceof FakeOsc)).length);
      } finally { vi.useRealTimers(); }
    });

  it("keeps live one-shots when a quick unmute cancels sleep", async () => {
    vi.useFakeTimers();
    try {
      const { audio, ac } = await tank({ drop: 8 });
      audio.feed();
      audio.setMuted(true);
      audio.setMuted(false);
      await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS + 1);
      expect(ac.state).toBe("running");
      expect(ac.sources[0]!.stops).toEqual([]);
    } finally { vi.useRealTimers(); }
  });

  it("drops a deferred gesture cue superseded by sleep and wake", async () => {
    vi.useFakeTimers();
    try {
      const { audio, ac } = await tank({ drop: 8 });
      stubActivation(true);
      ac.state = "suspended";
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      vi.spyOn(ac, "resume").mockReturnValueOnce(held);
      audio.feed();
      audio.setMuted(true);
      await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS + 1);
      audio.setMuted(false);
      await vi.advanceTimersByTimeAsync(0);
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect(ac.state).toBe("running");
      expect(ac.sources).toHaveLength(0);
    } finally { vi.useRealTimers(); }
  });

  it("forgets naturally ended one-shots before sleeping", async () => {
    vi.useFakeTimers();
    try {
      const { audio, ac } = await tank({ drop: 8 });
      audio.feed();
      const source = ac.sources[0]!;
      expect(source.onended).not.toBeNull();
      source.onended!();
      const stop = vi.spyOn(source, "stop");
      audio.setMuted(true);
      await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS + 1);
      expect(stop).not.toHaveBeenCalled();
      expect(ac.state).toBe("suspended");
    } finally { vi.useRealTimers(); }
  });

  it.each(["mute", "volume zero"])(
    "drops synthesized notes during the %s fade before sleep", async (mode) => {
      const { audio, ac } = await tank({ [LOOP]: 30 });
      audio.setOptions({ music: true });
      if (mode === "mute") audio.setMuted(true);
      else audio.setVolume(0);
      // The device is still fading. New envelopes would survive its
      // suspension and sound as stale events when it wakes much later.
      audio.note(440);
      audio.bubble();
      audio.pop();
      audio.degauss();
      expect(ac.oscs).toHaveLength(0);
    });

  it("does not create a device for an alert while muted", async () => {
    const before = FakeContext.last;
    const audio = new TankAudio();
    audio.setMuted(true);
    audio.alertBeep();
    await flush();
    expect(FakeContext.last).toBe(before);
  });

  it("an alert cannot wake a muted device", async () => {
    const { audio, ac } = await tank({ IntoWater: 1 });
    audio.setMuted(true);
    await sleepBeat();
    const resumes = vi.spyOn(ac, "resume");
    audio.alertBeep();
    await flush();
    expect(resumes).not.toHaveBeenCalled();
    expect(ac.state).toBe("suspended");
    expect(ac.oscs).toHaveLength(0);
  });

  it("suspends on mute after the glide, and wakes on unmute", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.open();
    expect(ac.loops()).toBe(1);
    const suspends = vi.spyOn(ac, "suspend");
    audio.setMuted(true);
    await flush();
    expect(suspends).not.toHaveBeenCalled(); // fade still playing out
    await sleepBeat();
    expect(suspends).toHaveBeenCalledTimes(1);
    await flush();
    expect(ac.state).toBe("suspended");

    audio.setMuted(false);
    await flush();
    expect(ac.state).toBe("running");
    expect(ac.loops()).toBe(1); // the paused loop continues
  });

  it("drops event sounds and unlocks instead of resuming", async () => {
    const { audio, ac } = await tank({ side: 1, center: 2, drop: 3 });
    audio.setMuted(true);
    await sleepBeat();
    await flush();
    const resumes = vi.spyOn(ac, "resume");
    audio.tap(5, 5, 100, 100);
    audio.feed();
    audio.unlock();
    await sleepBeat();
    expect(resumes).not.toHaveBeenCalled();
    expect(ac.state).toBe("suspended");
    expect(ac.sources).toHaveLength(0); // nothing was even scheduled
  });

  it("a quick unmute before the beat keeps the device awake", async () => {
    const { audio, ac } = await tank({ bubble: 1 });
    const suspends = vi.spyOn(ac, "suspend");
    audio.setMuted(true);
    await flush();
    audio.setMuted(false);
    await sleepBeat();
    expect(suspends).not.toHaveBeenCalled();
    expect(ac.state).toBe("running");
  });

  it("sleeps on volume 0 like on mute", async () => {
    const { audio, ac } = await tank({ bubble: 1 });
    audio.setVolume(0);
    await sleepBeat();
    await flush();
    expect(ac.state).toBe("suspended");
    audio.setVolume(0.5);
    await flush();
    expect(ac.state).toBe("running");
  });

  it("creates the context suspended when muted at launch", async () => {
    const audio = new TankAudio();
    audio.setMuted(true);
    await audio.addWavs([{ name: LOOP, wav: wav(30) }]);
    await flush();
    expect(FakeContext.last!.state).toBe("suspended");
    audio.setMuted(false);
    await flush();
    expect(FakeContext.last!.state).toBe("running");
  });

  it("stays asleep when unmuted while hidden", async () => {
    const { audio, ac } = await tank({ bubble: 1 });
    audio.setHidden(true);
    await flush();
    audio.setMuted(true);
    audio.setMuted(false);
    await sleepBeat();
    expect(ac.state).toBe("suspended");
    audio.setHidden(false);
    await flush();
    expect(ac.state).toBe("running");
  });

  it("plays no opening on the first unmute of a muted launch", async () => {
    const { audio, ac } = await tank({ aqua: 5 });
    audio.setMuted(true);
    audio.open();
    audio.setMuted(false);
    await flush();
    audio.unlock(); // the first gesture, long after launch
    await flush();
    expect(ac.sources.filter((s) => s.starts > 0)).toHaveLength(0);
  });

  it("starts the wanted loop on unmute even before it slept", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.setMuted(true);       // sleep timer armed, device still up
    audio.open();               // muted open latches ambientWanted only
    audio.setMuted(false);      // unmute before the suspend landed
    await flush();
    expect(ac.state).toBe("running");
    expect(ac.loops()).toBe(1); // no resume happened, wake still ran
  });

  it("plays a pending opening when the unmute wakes the device",
     async () => {
    const { audio, ac } = await tank({ aqua: 5, [LOOP]: 30 });
    ac.state = "suspended"; // autoplay-gated at launch
    audio.open();           // opening stays owed behind the lock
    audio.setMuted(true);
    audio.setMuted(false);  // the unmute itself is the wake
    await flush();
    expect(ac.state).toBe("running");
    expect(ac.sources.filter((s) => s.starts > 0 && !s.loop))
      .toHaveLength(1); // the opening played at unmute, not hours later
    expect(ac.loops()).toBe(1);
  });

  it("keeps the wake's ambient restart through a volume tweak",
     async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.setMuted(true);
    audio.open();              // muted: wanted, no source, no retry
    await sleepBeat();
    await flush();
    expect(ac.state).toBe("suspended");
    audio.setMuted(false);     // resume in flight…
    audio.setVolume(0.7);      // …and a slider tick lands before it ends
    await flush();
    expect(ac.state).toBe("running");
    expect(ac.loops()).toBe(1);
  });
});

describe("TankAudio.setFlyback", () => {
  /** Oscillators still started and not stopped: the live whine. */
  const live = (ac: FakeContext): FakeOsc[] =>
    ac.oscs.filter((o) => o.starts > 0 && !o.stops.length);

  it("sings line frequency and mains hum into the master", async () => {
    // One clip builds the context and its master; the whine is pure
    // oscillator and needs nothing from the bank.
    const { audio, ac, master } = await tank({ tone: 1 });
    audio.setFlyback(true);
    const oscs = live(ac);
    expect(oscs).toHaveLength(2);
    const [fund, harm] = oscs;
    expect(fund!.frequency.value).toBe(15734);
    expect(harm!.frequency.value).toBe(120);
    // Each oscillator rides its own gain into the master, so volume
    // and mute reach the whine like every other sound.
    for (const o of oscs) {
      const g = o.out[0] as FakeGain;
      expect(g.out[0]).toBe(master);
    }
    expect((fund!.out[0] as FakeGain).gain.value).toBeCloseTo(0.006, 6);
    expect((harm!.out[0] as FakeGain).gain.value).toBeCloseTo(0.002, 6);

    audio.setFlyback(false);
    expect(live(ac)).toHaveLength(0);
    expect(oscs.every((o) => o.stops.length === 1)).toBe(true);
    // Switching on again builds a fresh pair; off with none live is a
    // quiet no-op either way.
    audio.setFlyback(false);
    audio.setFlyback(true);
    expect(live(ac)).toHaveLength(2);
  });

  it("builds one pair however often it is switched on", async () => {
    // The tank page re-sends the switch on every Sound pane change.
    const { audio, ac } = await tank({ tone: 1 });
    audio.setFlyback(true);
    audio.setFlyback(true);
    expect(live(ac)).toHaveLength(2);
    expect(ac.oscs).toHaveLength(2);
  });

  it("is off unless asked for, whatever the tank plays", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, bubble: 1 });
    audio.open();
    await flush();
    expect(live(ac)).toHaveLength(0);
  });

  it("holds its breath in a hidden tab: built, but the device asleep", async () => {
    // No sounds installed, so the context exists only for the whine.
    const audio = new TankAudio();
    audio.setHidden(true);
    await flush();
    audio.setFlyback(true);
    await flush(); // context() suspends on a promise, like the real one
    const ac = FakeContext.last!;
    // context() suspends a context made while hidden; the pair is
    // already built, silent until the page returns.
    expect(ac.state).toBe("suspended");
    expect(live(ac)).toHaveLength(2);

    audio.setHidden(false);
    await flush();
    expect(ac.state).toBe("running");
    expect(live(ac)).toHaveLength(2);
  });
});

// The original game's event sounds, by the names its 'snd ' resources
// carry (core/data/sndbank.ts). Durations tell the buffers apart.
describe("TankAudio event sounds", () => {
  it("a real recovery uses the original recovery sound", async () => {
    const { audio, ac } = await tank({ EventTiyu: 7, EventBirth: 8 });
    audio.recovery();
    expect(ac.sources.map((s) => s.buffer?.duration)).toEqual([7]);
  });

  const played = (ac: FakeContext): (number | undefined)[] =>
    ac.sources.map((s) => s.buffer?.duration);

  it("plays each event's own sound", async () => {
    const { audio, ac } = await tank({
      ChangeWater: 1, Switch: 2, IntoWaterBig: 3, letoutWater: 4,
    });
    audio.changeWater();
    audio.lampSwitch();
    audio.sceneryIn();
    audio.fishOut();
    expect(played(ac)).toEqual([1, 2, 3, 4]);
  });

  it("matches names exactly, so a song can't take an event", async () => {
    const { audio, ac } = await tank({
      "Switchfoot live": 1, "IntoWaterBig remix": 2, IntoWater: 3,
    });
    audio.lampSwitch();
    audio.sceneryIn();
    audio.fishOut();
    expect(ac.sources).toHaveLength(0);
  });

  it("bounds substring matches so song titles can't hijack a tap",
     async () => {
    const { audio, ac } = await tank({
      "Top of the World": 1, "Sideways Stories": 2,
    });
    audio.tap(160, 100, 320, 200); // center glass — nothing close named
    audio.tap(10, 100, 320, 200);  // side — "Sideways" is too long too
    expect(ac.sources).toHaveLength(0);
  });

  it("still reaches bank names a few characters past the needle",
     async () => {
    const { audio, ac } = await tank({ "TOP*": 4, IntoWaterBig: 3 });
    audio.tap(160, 10, 320, 200); // near the top edge
    audio.sceneryIn();
    expect(ac.sources.map((s) => s.buffer?.duration)).toEqual([4, 3]);
  });

  it("splashes for a water change when the set has no sound for it",
     async () => {
    const { audio, ac } = await tank({ IntoWater: 5 });
    audio.changeWater();
    expect(played(ac)).toEqual([5]);
  });

  it("a song can't take the glass-tap sound", async () => {
    const { audio, ac } = await tank({
      "Centerfold": 1, "CENTER*": 7, "SIDE": 8,
    });
    audio.tap(160, 100, 320, 200); // middle of the glass -> center
    audio.tap(10, 100, 320, 200); // near the edge -> side
    expect(played(ac)).toEqual([7, 8]);
  });

  it("an alert plays the game's pipopa, faded out before its cut end",
     async () => {
    const { audio, ac } = await tank({ pipopa: 1 });
    audio.alertBeep();
    expect(ac.sources).toHaveLength(1);
    const src = ac.sources[0]!;
    expect(src.buffer?.duration).toBe(1);
    // The bank's caution sound ends mid-tone; the fade must land
    // before the buffer's last samples. The envelope gain is the last
    // one the context made for this source.
    const fade = ac.gains.at(-1)!.gain.targets[0]!;
    expect(fade[0]).toBe(0);
    expect(fade[1]).toBeLessThan(11);
    expect(ac.oscs).toHaveLength(0);
  });

  it("an alert without any sound set synthesizes the classic beep",
     async () => {
    const { audio, ac } = await tank({ IntoWater: 1 });
    audio.alertBeep();
    expect(ac.sources).toHaveLength(0); // no buffer played
    expect(ac.oscs).toHaveLength(1);
    const osc = ac.oscs[0]!;
    expect(osc.type).toBe("square");
    expect(osc.frequency.value).toBeGreaterThan(150);
    expect(osc.frequency.value).toBeLessThan(300);
    // Into the master chain, so Mute and the volume hold.
    expect(osc.out[0]!.out[0]).toBe(ac.gains[0]);
    expect(osc.stops[0]).toBeGreaterThan(10); // stops after it starts
  });

  it("a tank that owns no context yet still gets its first beep",
     async () => {
    // No addWavs: the audio device is created on demand by the alert
    // itself. The fake context runs from birth, so this beeps at once.
    const audio = new TankAudio();
    audio.alertBeep();
    const ac = FakeContext.last!;
    expect(ac).toBeDefined();
    expect(ac.oscs).toHaveLength(1);
  });

  it("a suspended context beeps once its resume settles", async () => {
    const { audio, ac } = await tank({ IntoWater: 1 });
    ac.state = "suspended";
    audio.alertBeep();
    expect(ac.oscs).toHaveLength(0); // nothing while suspended
    await new Promise((r) => setTimeout(r, 0)); // resume settles
    expect(ac.oscs).toHaveLength(1);
  });

  it("an exact-name match still wins for the alert beep", async () => {
    const { audio, ac } = await tank({ "Pipopa remix": 2 });
    audio.alertBeep();
    expect(ac.sources).toHaveLength(0); // not a substring match
    expect(ac.oscs).toHaveLength(1);
  });

  it("a hidden tank stays silent — no context, no beep", async () => {
    const { audio, ac } = await tank({ IntoWater: 1 });
    audio.setHidden(true);
    audio.alertBeep();
    expect(ac.sources).toHaveLength(0);
    expect(ac.oscs).toHaveLength(0);
  });

  it("a hidden tank stays silent even with pipopa installed", async () => {
    const { audio, ac } = await tank({ pipopa: 1 });
    audio.setHidden(true);
    audio.alertBeep();
    expect(ac.sources).toHaveLength(0); // the guard fires first
    expect(ac.oscs).toHaveLength(0);
  });

  it("stays silent on tap with only a song installed", async () => {
    const { audio, ac } = await tank({ "Centerfold": 1 });
    audio.tap(160, 100, 320, 200);
    audio.tap(10, 100, 320, 200);
    expect(ac.sources).toHaveLength(0);
  });

  // The original game's sound bank ships these names (sndbank.ts) —
  // the ones TankAudio has events for each resolve through their own
  // event, and the unexercised ones prove nothing hijacks a needle
  // from outside its family.
  it("reaches each exercised 'snd ' bank name through its event",
     async () => {
    const { audio, ac } = await tank({
      "CENTER*": 1, SIDE: 2, "TOP*": 3, "BOTTOM*": 4, Drop: 5,
      IntoWater: 6, ChangeWater: 7, Switch: 8, IntoWaterBig: 9,
      letoutWater: 10, "AZ bubble 9003": 30, aqua: 12, TimerOnOff: 13,
      WashFilter: 14, pipopa: 15, EventPreg: 16, EventSick: 17, add: 18,
      set: 19, EventTiyu: 20, EventCouple: 21, EventEgg: 22,
      TimerSet: 23, EventDead: 24,
    });
    audio.tap(160, 100, 320, 200); // center
    audio.tap(10, 100, 320, 200);  // side
    audio.tap(160, 10, 320, 200);  // top
    audio.tap(160, 190, 320, 200); // bottom
    audio.feed();        // Drop
    audio.splash();      // IntoWater
    audio.changeWater(); // ChangeWater
    audio.lampSwitch();  // Switch
    audio.sceneryIn();   // IntoWaterBig
    audio.fishOut();     // letoutWater
    expect(ac.sources.map((s) => s.buffer?.duration))
      .toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

describe("TankAudio behind a locked context", () => {
  it("drops stale one-shots instead of bursting them on the first click",
     async () => {
    const { audio, ac } = await tank({ bubble: 1, "center": 1 });
    ac.state = "suspended"; // autoplay-gated, like a fresh browser tab
    audio.bubble();         // sim-driven sounds while the user hasn't
    audio.bubble();         // clicked yet must not queue
    audio.tap(160, 100, 320, 200);
    audio.unlock();         // first real gesture
    await flush();
    expect(ac.sources).toHaveLength(0);
  });

  it("still waits out the lock for a sound answering the gesture itself",
     async () => {
    const { audio, ac } = await tank({ "center": 1 });
    ac.state = "suspended";
    stubActivation(true);
    audio.tap(160, 100, 320, 200); // the click that unlocks also taps
    await flush();
    expect(ac.sources).toHaveLength(1);
  });

  it("always waits for the ambient loop", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    ac.state = "suspended";
    audio.startAmbient();
    await flush();
    expect(ac.sources).toHaveLength(1);
    expect(ac.sources[0]!.loop).toBe(true);
  });
});

describe("TankAudio event-sound name matching", () => {
  it("a long recording that merely contains an event name is skipped",
     async () => {
    const { audio, ac } = await tank({
      "Center stage (live at the Fillmore)": 240, "knock on the side": 1,
    });
    audio.tap(160, 100, 320, 200); // wants "center" — the song is no knock
    expect(ac.sources.map((s) => s.buffer?.duration)).toEqual([1]);
  });

  it("a long record stays out even under an event's exact name",
     async () => {
    const { audio, ac } = await tank({ center: 240 });
    audio.tap(160, 100, 320, 200);
    expect(ac.sources).toHaveLength(0);
  });
});

describe("TankAudio bubbles, as the original plays them", () => {
  const played = (ac: FakeContext) =>
    ac.sources.map((s) => [s.buffer?.duration, s.loop]);

  it("loops the filter's bubbling and never plays it per bubble",
     async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, aqua: 5 });
    audio.bubble();
    expect(ac.sources).toHaveLength(0);
    audio.startAmbient();
    expect(played(ac)).toEqual([[30, true]]);
  });

  it("pops a clicked bubble with a short synthesized plip", async () => {
    const { audio, ac, master } = await tank({ [LOOP]: 30 });
    audio.pop();
    expect(ac.sources).toHaveLength(0); // the loop is never a pop
    expect(ac.oscs).toHaveLength(1);
    const o = ac.oscs[0]!;
    expect(o.starts).toBe(1);
    expect(o.stops[0]).toBeLessThan(ac.currentTime + 0.1);
    // It glides up, and its gain starts and ends near silence.
    const [from, to] = o.frequency.points;
    expect(to![0]).toBeGreaterThan(from![0]);
    const g = (o.out[0] as FakeGain).gain.points;
    expect(g[0]![0]).toBeLessThan(0.001);
    expect(g.at(-1)![0]).toBeLessThan(0.001);
    expect(sinkOf(o)).toBe(master);
  });

  it("pans the plip to the popped bubble", async () => {
    const { audio, ac, master } = await tank({ [LOOP]: 30 });
    audio.pop(-0.5);
    const panner = ac.oscs[0]!.out[0] as FakePanner;
    expect(panner).toBeInstanceOf(FakePanner);
    expect(panner.pan.value).toBe(-0.5);
    expect(panner.out[0]!.out[0]).toBe(master);
  });

  it("pops with the user's own pop sound when there is one", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, "Pop!": 3 });
    audio.pop(0.4);
    expect(played(ac)).toEqual([[3, false]]);
    expect(ac.panners[0]!.pan.value).toBe(0.4);
    expect(ac.oscs).toHaveLength(0);
  });

  it("stays quiet with bubble sounds off or the tank hidden", async () => {
    // Both paths: the synthesized plip and a sound of the user's own.
    for (const set of [{ [LOOP]: 30 }, { [LOOP]: 30, "Pop!": 3 }]) {
      const { audio, ac } = await tank(set);
      audio.setOptions({ bubbles: false });
      audio.pop();
      audio.setOptions({ bubbles: true });
      audio.setHidden(true);
      audio.pop();
      expect(ac.sources).toHaveLength(0);
      expect(ac.oscs).toHaveLength(0);
    }
  });

  it("makes no sound in a tank with no sounds at all", () => {
    new TankAudio().pop();
    expect(FakeContext.last).toBeNull();
  });

  it("plays a separate bubble sound for single bubbles", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, "bubble pop": 2 });
    audio.bubble();
    expect(played(ac)).toEqual([[2, false]]);
  });

  it("bloops a synthesized chirp when no bubble sound exists",
     async () => {
    const { audio, ac, master } = await tank({ [LOOP]: 30 });
    audio.bubble();
    expect(ac.sources).toHaveLength(0); // the loop is never a bubble
    expect(ac.oscs).toHaveLength(1);
    const o = ac.oscs[0]!;
    expect(o.starts).toBe(1);
    expect(o.stops[0]).toBeLessThan(ac.currentTime + 0.11);
    // The chirp rises through its fifth (500-1300 Hz → ×1.5).
    const [from, to] = o.frequency.points;
    expect(from![0]).toBeGreaterThanOrEqual(500);
    expect(from![0]).toBeLessThanOrEqual(1300);
    expect(to![0]).toBe(from![0] * 1.5);
    // Its gain starts and ends near silence so it never clicks.
    const g = (o.out[0] as FakeGain).gain.points;
    expect(g[0]![0]).toBeLessThan(0.001);
    expect(g.at(-1)![0]).toBeLessThan(0.001);
    expect(sinkOf(o)).toBe(master);
  });

  it("pans the bloop to the bubble that rose", async () => {
    const { audio, ac, master } = await tank({ [LOOP]: 30 });
    audio.bubble(0.6);
    const panner = ac.oscs[0]!.out[0] as FakePanner;
    expect(panner).toBeInstanceOf(FakePanner);
    expect(panner.pan.value).toBe(0.6);
    expect(panner.out[0]!.out[0]).toBe(master);
  });

  it("prefers the user's own bubble sound over the bloop", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, "bubble pop": 2 });
    audio.bubble();
    expect(played(ac)).toEqual([[2, false]]);
    expect(ac.oscs).toHaveLength(0);
  });

  it("makes no bloop with bubbles off, while hidden or suspended, " +
     "or without a device", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.setOptions({ bubbles: false });
    audio.bubble();
    audio.setOptions({ bubbles: true });
    audio.setHidden(true);
    audio.bubble();
    audio.setHidden(false);
    ac.state = "suspended"; // gated, waiting on a gesture
    audio.bubble();
    ac.state = "running";
    expect(ac.oscs).toHaveLength(0);
    audio.bubble(); // running again — the gate must reopen
    expect(ac.oscs).toHaveLength(1);
    new TankAudio().bubble(); // no context yet — never creates one
    expect(FakeContext.last).toBe(ac);
  });

  it("plays the opening sound once as the tank opens", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, aqua: 5 });
    audio.open();
    audio.unlock();
    await flush();
    expect(played(ac)).toEqual([[30, true], [5, false]]);
  });

  it("holds the opening sound for the first unlock when audio is locked",
     async () => {
    const { audio, ac } = await tank({ aqua: 5 });
    ac.state = "suspended";
    audio.open();
    await flush();
    expect(ac.sources).toHaveLength(0);
    audio.unlock();
    await flush();
    audio.unlock();
    await flush();
    expect(played(ac)).toEqual([[5, false]]);
  });

  it("owes no opening sound for a set installed after opening",
     async () => {
    const audio = new TankAudio();
    audio.open();
    await audio.addWavs([{ name: "aqua", wav: wav(5) }]);
    audio.unlock();
    await flush();
    expect(FakeContext.last!.sources).toHaveLength(0);
  });
});

describe("TankAudio stereo placement", () => {
  it("panFor maps tank x to ±0.8 and clamps outside it", () => {
    expect(panFor(0, 320)).toBe(-0.8);
    expect(panFor(160, 320)).toBe(0);
    expect(panFor(320, 320)).toBe(0.8);
    expect(panFor(-50, 320)).toBe(-0.8);
    expect(panFor(999, 320)).toBe(0.8);
    expect(panFor(10, 0)).toBe(0); // degenerate width, centered
  });

  it("a tap near an edge plays through a panner at that edge",
     async () => {
    const { audio, ac } = await tank({ side: 1, center: 2 });
    audio.tap(10, 100, 320, 200);
    const src = ac.sources[0]!;
    const panner = src.out[0]! as FakePanner;
    expect(panner).toBeInstanceOf(FakePanner);
    expect(panner.pan.value).toBeCloseTo(-0.75, 5);
    expect(panner.out[0]!.out[0]).toBe(ac.gains[0]); // into the master
  });

  it("a centre tap keeps the direct path — no panner at all",
     async () => {
    const { audio, ac } = await tank({ center: 1 });
    audio.tap(160, 100, 320, 200);
    expect(ac.panners).toHaveLength(0);
    expect(ac.sources[0]!.out[0]).toBeInstanceOf(FakeGain);
  });

  it("bubbles get a small random pitch", async () => {
    const { audio, ac } = await tank({ "bubble pop": 2 });
    audio.bubble(0.5);
    const rate = ac.sources[0]!.playbackRate.value;
    expect(rate).toBeGreaterThanOrEqual(0.94);
    expect(rate).toBeLessThanOrEqual(1.06);
  });
});

describe("Fish music", () => {
  it("stays silent until the user asks for it", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.note(440);
    expect(ac.oscs).toHaveLength(0);
    audio.setOptions({ music: true });
    audio.note(440);
    expect(ac.oscs).toHaveLength(2); // the note and its partial
  });

  it("builds one plucked voice into the master gain", async () => {
    const { audio, ac, master } = await tank({ [LOOP]: 30 });
    audio.setOptions({ music: true });
    audio.note(440);
    const [body, partial] = ac.oscs;
    expect(body!.type).toBe("triangle");
    expect(body!.frequency.value).toBe(440);
    // The octave partial is the struck string a kalimba carries.
    expect(partial!.frequency.value).toBe(880);
    // Both share one envelope, so a note cannot click on or off.
    const env = body!.out[0] as FakeGain;
    expect(partial!.out[0]!.out[0]).toBe(env);
    const g = env.gain.points;
    expect(g[0]![0]).toBeLessThan(0.001);
    expect(g.at(-1)![0]).toBeLessThan(0.001);
    expect(sinkOf(body!)).toBe(master);
    expect(body!.stops[0]).toBeGreaterThan(ac.currentTime);
  });

  it("pans the note to the fish that played it", async () => {
    const { audio, ac, master } = await tank({ [LOOP]: 30 });
    audio.setOptions({ music: true });
    audio.note(440, -0.5);
    const panner = ac.oscs[0]!.out[0]!.out[0] as FakePanner;
    expect(panner).toBeInstanceOf(FakePanner);
    expect(panner.pan.value).toBe(-0.5);
    expect(panner.out[0]).toBe(master);
    // Dead centre skips the panner, as pop() does.
    audio.note(440, 0);
    expect(ac.oscs[2]!.out[0]).toBeInstanceOf(FakeGain);
  });

  it("stays quiet while hidden, and never on a silent context", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.setOptions({ music: true });
    audio.setHidden(true);
    audio.note(440);
    audio.setHidden(false);
    ac.state = "suspended";
    audio.note(440);
    expect(ac.oscs).toHaveLength(0);
  });

  it("ignores a pitch or level that is not a note", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.setOptions({ music: true });
    for (const f of [0, -1, NaN, Infinity])
      audio.note(f);
    // An exponential ramp throws on a zero or negative target, so a
    // bad level has to be refused rather than crash the caller.
    for (const g of [0, -1, NaN, Infinity])
      audio.note(440, 0, g);
    expect(ac.oscs).toHaveLength(0);
  });

  it("carries the flag through the config's trust boundary", () => {
    expect(SOUND_DEFAULTS.music).toBe(false);
    expect(sanitizeSoundConfig({ music: true }).music).toBe(true);
    expect(sanitizeSoundConfig({ music: "yes" }).music).toBe(false);
    // A save written before the switch existed keeps it off.
    expect(loadSoundConfig({ volume: 0.5 }).music).toBe(false);
  });
});

describe("TankAudio synthesized sounds", () => {
  /** What each node on the way to the master is, from `n` to "master".
   * Every node on the path must have exactly one output, so a stray
   * extra edge (a full-level bypass of the envelope) fails here. */
  const path = (n: FakeNode, master: FakeGain): string[] => {
    const kinds: string[] = [];
    for (let at = n; ; at = at.out[0]!) {
      if (at === master) return [...kinds, "master"];
      kinds.push(at instanceof FakeOsc ? "osc"
        : at instanceof FakeSource ? "src"
        : at instanceof FakePanner ? "panner"
        : at instanceof FakeFilter ? "filter"
        : at instanceof FakeGain ? "gain" : "?");
      expect(at.out).toHaveLength(1);
    }
  };

  it("wires every sound through one chain, panned only off-centre",
     async () => {
    const { audio, ac, master } = await tank({ [LOOP]: 30, side: 1,
                                               center: 2 });
    audio.setOptions({ music: true });
    audio.tap(10, 100, 320, 200);
    audio.tap(160, 100, 320, 200);
    expect(path(ac.sources[0]!, master))
      .toEqual(["src", "panner", "gain", "master"]);
    expect(path(ac.sources[1]!, master)).toEqual(["src", "gain", "master"]);

    audio.pop(-0.5);
    audio.bubble(0.6);
    audio.pop(0);
    audio.bubble(0);
    const [pop, bloop, popC, bloopC] = ac.oscs;
    expect(path(pop!, master)).toEqual(["osc", "panner", "gain", "master"]);
    expect(path(bloop!, master))
      .toEqual(["osc", "panner", "gain", "master"]);
    expect(path(popC!, master)).toEqual(["osc", "gain", "master"]);
    expect(path(bloopC!, master)).toEqual(["osc", "gain", "master"]);

    // A note's partial joins the body at the shared envelope, and only
    // the envelope is panned.
    audio.note(440, -0.5);
    const [body, partial] = ac.oscs.slice(4);
    const env = body!.out[0]!;
    expect(path(body!, master))
      .toEqual(["osc", "gain", "panner", "master"]);
    expect(path(partial!, master))
      .toEqual(["osc", "gain", "gain", "panner", "master"]);
    expect(partial!.out[0]!.out[0]).toBe(env);
    audio.note(440, 0);
    expect(path(ac.oscs[6]!, master)).toEqual(["osc", "gain", "master"]);
    expect(path(ac.oscs[7]!, master))
      .toEqual(["osc", "gain", "gain", "master"]);
  });

  it("keeps the direct path where the WebView has no StereoPanner",
     async () => {
    const { audio, ac, master } = await tank({ [LOOP]: 30, side: 1 });
    (ac as unknown as { createStereoPanner?: unknown })
      .createStereoPanner = undefined;
    audio.setOptions({ music: true });
    audio.tap(10, 100, 320, 200);
    audio.pop(-0.5);
    audio.bubble(0.6);
    audio.note(440, 0.3);
    expect(ac.panners).toHaveLength(0);
    expect(path(ac.sources[0]!, master)).toEqual(["src", "gain", "master"]);
    expect(path(ac.oscs[0]!, master)).toEqual(["osc", "gain", "master"]);
    expect(path(ac.oscs[1]!, master)).toEqual(["osc", "gain", "master"]);
    expect(path(ac.oscs[2]!, master)).toEqual(["osc", "gain", "master"]);
    expect(path(ac.oscs[3]!, master))
      .toEqual(["osc", "gain", "gain", "master"]);
  });

  it("schedules the plip, bloop and note exactly", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30 });
    audio.setOptions({ music: true });
    const t = ac.currentTime;
    const gainOf = (o: FakeOsc): FakeParam => {
      let n: FakeNode = o.out[0]!;
      while (!(n instanceof FakeGain)) n = n.out[0]!;
      return n.gain;
    };

    audio.pop(0.2);
    const pop = ac.oscs[0]!;
    expect(pop.type).toBe("sine");
    expect(pop.frequency.points).toEqual([[700, t], [1600, t + 0.06 / 2]]);
    expect(gainOf(pop).points)
      .toEqual([[0.0001, t], [0.25, t + 0.004], [0.0001, t + 0.06]]);
    expect(pop.starts).toBe(1);
    expect(pop.stops).toEqual([t + 0.06 + 0.01]);

    // One draw picks the bloop's pitch: 500 + 0.25 * (1300 - 500).
    const rnd = vi.spyOn(Math, "random").mockReturnValue(0.25);
    audio.bubble();
    expect(rnd).toHaveBeenCalledTimes(1);
    const bloop = ac.oscs[1]!;
    expect(bloop.type).toBe("sine");
    expect(bloop.frequency.points).toEqual([[700, t], [1050, t + 0.09]]);
    expect(gainOf(bloop).points)
      .toEqual([[0.0001, t], [0.12, t + 0.004], [0.0001, t + 0.09]]);
    expect(bloop.starts).toBe(1);
    expect(bloop.stops).toEqual([t + 0.09 + 0.01]);

    audio.note(440);
    const [body, partial] = ac.oscs.slice(2);
    expect(gainOf(body!).points)
      .toEqual([[0.0001, t], [0.16, t + 0.005], [0.0001, t + 1.2]]);
    expect(body!.stops).toEqual([t + 1.2 + 0.01]);
    expect(partial!.stops).toEqual([t + 1.2 + 0.01]);

    // No running device, no draw: the bloop never reaches its pitch.
    rnd.mockClear();
    ac.state = "suspended";
    audio.bubble();
    new TankAudio().bubble();
    expect(rnd).not.toHaveBeenCalled();
    expect(ac.oscs).toHaveLength(4);
  });

  it("degausses only on a running, audible, visible device", async () => {
    const { audio, ac, master } = await tank({ [LOOP]: 30 });
    audio.setHidden(true);
    audio.degauss();
    audio.setHidden(false);
    await flush();
    ac.state = "suspended";
    audio.degauss();
    ac.state = "running";
    audio.setMuted(true);
    audio.degauss();
    audio.setMuted(false);
    audio.setVolume(0);
    audio.degauss();
    audio.setVolume(0.5);
    expect(ac.oscs).toHaveLength(0);
    new TankAudio().degauss(); // no context yet — never creates one
    expect(FakeContext.last).toBe(ac);

    const t = ac.currentTime;
    audio.degauss();
    const [thump, whine] = ac.oscs;
    expect(ac.oscs).toHaveLength(2);
    expect(path(thump!, master)).toEqual(["osc", "gain", "master"]);
    expect(thump!.frequency.value).toBe(55);
    expect((thump!.out[0] as FakeGain).gain.points)
      .toEqual([[0.5, t], [0.001, t + 0.25]]);
    expect(thump!.stops).toEqual([t + 0.3]);
    expect(path(whine!, master))
      .toEqual(["osc", "filter", "gain", "master"]);
    expect(whine!.type).toBe("sawtooth");
    expect(whine!.frequency.points).toEqual([[900, t], [300, t + 0.5]]);
    const lp = whine!.out[0] as FakeFilter;
    expect(lp.frequency.value).toBe(300);
    expect((lp.out[0] as FakeGain).gain.points)
      .toEqual([[0.12, t], [0.001, t + 0.6]]);
    expect(whine!.stops).toEqual([t + 0.7]);
  });
});

// Trust boundary for localStorage and the Preferences bus messages.
describe("sanitizeSoundConfig", () => {
  it("returns defaults for non-objects", () => {
    for (const raw of [null, undefined, 42, "x", [1, 2], true])
      expect(sanitizeSoundConfig(raw)).toEqual(SOUND_DEFAULTS);
  });

  it("keeps valid values and drops unknown keys", () => {
    const c = sanitizeSoundConfig(
      { volume: 0.3, muted: true, bogus: 1, v: 2 });
    expect(c).toEqual({ ...SOUND_DEFAULTS, volume: 0.3, muted: true });
    expect("bogus" in c).toBe(false);
  });

  it("clamps the volume and rejects wrong types", () => {
    expect(sanitizeSoundConfig({ volume: 5, v: 2 }).volume).toBe(1);
    expect(sanitizeSoundConfig({ volume: -1, v: 2 }).volume).toBe(0);
    const c = sanitizeSoundConfig({
      volume: NaN, muted: "yes", bubbles: 0, ambient: null,
      flyback: "loud",
    });
    expect(c).toEqual(SOUND_DEFAULTS);
    // An explicit opt-in survives the round-trip.
    expect(sanitizeSoundConfig({ flyback: true, v: 2 }).flyback)
      .toBe(true);
  });

  it("maps a pre-quadratic volume to the slider that replays it", () => {
    // Before v: 2 the saved number was the gain itself; under the new
    // curve the same level sits at sqrt(volume).
    const c = loadSoundConfig({ volume: 0.49 });
    expect(c.volume).toBeCloseTo(0.7, 10);
    expect(c.v).toBe(2);
    // Idempotent: re-loading the migrated config does not move it.
    expect(loadSoundConfig(c).volume).toBeCloseTo(0.7, 10);
    // A missing or non-numeric volume doesn't migrate the default.
    expect(loadSoundConfig({ muted: true }).volume)
      .toBe(SOUND_DEFAULTS.volume);
  });

  it("migrates an explicit v: 1 marker, but never v: 2 or newer", () => {
    const mig = loadSoundConfig({ volume: 0.49, v: 1 });
    expect(mig.volume).toBeCloseTo(0.7, 10);
    // The output must carry the current marker — copying r.v through
    // would re-migrate an already-quadratic volume on the next load.
    expect(mig.v).toBe(2);
    // A future or malformed marker keeps the volume verbatim — sqrt
    // on an already-quadratic value would be a silent drift.
    for (const v of [2, 3, "2", null])
      expect(loadSoundConfig({ volume: 0.49, v }).volume)
        .toBe(0.49);
    // An integer marker newer than this build survives the round-trip;
    // string/null and non-integer markers normalize to the schema.
    expect(loadSoundConfig({ volume: 0.49, v: 3 }).v).toBe(3);
    for (const v of ["2", 2.5, Infinity])
      expect(loadSoundConfig({ volume: 0.49, v }).v).toBe(2);
  });

  it("never migrates a v-less bus partial", () => {
    // A { volume } update from the Sound pane carries no marker; the
    // sanitizer must treat it as the current schema, not a legacy
    // save — only loadSoundConfig rewrites volumes.
    const c = sanitizeSoundConfig({ volume: 0.49 });
    expect(c.volume).toBe(0.49);
    expect(c.v).toBe(2);
  });

  it("round-trips a full config as a copy", () => {
    const off = { volume: 0, muted: true, bubbles: false,
                  ambient: false, music: false, flyback: true, v: 2 };
    expect(sanitizeSoundConfig(off)).toEqual(off);
    const c = sanitizeSoundConfig(SOUND_DEFAULTS);
    expect(c).toEqual(SOUND_DEFAULTS);
    expect(c).not.toBe(SOUND_DEFAULTS);
  });
});

describe("TankAudio device recovery", () => {
  // The device dropped the context (Bluetooth disconnect, dock, wake):
  // it lands suspended while the tank is visible and audible.
  const deviceDrop = (ac: FakeContext): void => {
    ac.state = "suspended";
    ac.onstatechange?.();
  };

  it("resumes a context the device left suspended while the tank should sound",
     async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, bubble: 1 });
    audio.startAmbient();
    expect(ac.loops()).toBe(1);

    deviceDrop(ac);
    await flush();
    expect(ac.state).toBe("running");
    expect(ac.loops()).toBe(1); // the same loop, not a second
  });

  it("leaves a deliberate suspend alone (hidden or muted)", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, bubble: 1 });
    audio.setHidden(true);
    await flush();
    deviceDrop(ac); // a statechange firing on the intentional suspend
    await flush();
    expect(ac.state).toBe("suspended");

    audio.setHidden(false);
    await flush();
    expect(ac.state).toBe("running");
    audio.setMuted(true);
    // The silent sleep lands SLEEP_AFTER_MS after the mute, not at once.
    await new Promise((r) => setTimeout(r, SLEEP_AFTER_MS + 40));
    expect(ac.state).toBe("suspended");
    deviceDrop(ac);
    await flush();
    expect(ac.state).toBe("suspended");
  });

  it("stays quiet when the resume is rejected (no gesture)", async () => {
    const { audio, ac } = await tank({ [LOOP]: 30, bubble: 1 });
    audio.startAmbient();
    ac.resume = () => Promise.reject(
      new DOMException("no gesture", "NotAllowedError"));
    deviceDrop(ac);
    await flush();
    expect(ac.state).toBe("suspended");
    expect(ac.loops()).toBe(1); // started before the drop, not restarted
  });
});

describe("sound cache budget (L-05 / P-04)", () => {
  // A FakeBuffer's duration is its wav byte count at 8 kHz mono, so
  // decoded PCM costs 8000 * 4 = 32000 bytes per wav byte.
  const PCM_PER_WAV_BYTE = 8000 * 4;
  const big = Math.ceil(SOUND_CACHE_BYTES / PCM_PER_WAV_BYTE / 2) + 1;

  it("prices a decoded buffer in bytes: frames x channels x 4", () => {
    expect(bufferBytes({ duration: 2, sampleRate: 8000,
                         numberOfChannels: 1 })).toBe(64000);
    expect(bufferBytes({ duration: 2, sampleRate: 44100,
                         numberOfChannels: 2 })).toBe(705600);
  });

  it("planSoundEvict drops the oldest unprotected entries until the budget holds", () => {
    const entries = [
      { bank: "imported", name: "a", bytes: 10, protected: false },
      { bank: "imported", name: "b", bytes: 10, protected: false },
      { bank: "buffers", name: "c", bytes: 10, protected: false },
      { bank: "buffers", name: "d", bytes: 10, protected: false },
    ] as const;
    // 40 bytes total, budget 25: a and b go (oldest first), c and d stay.
    expect(planSoundEvict(entries, 25).map((e) => e.name))
      .toEqual(["a", "b"]);
    // Budget already met: nothing drops.
    expect(planSoundEvict(entries, 40)).toEqual([]);
  });

  it("planSoundEvict never drops a protected entry, even over budget", () => {
    const entries = [
      { bank: "buffers", name: "loop", bytes: 100, protected: true },
      { bank: "imported", name: "x", bytes: 10, protected: false },
    ] as const;
    expect(planSoundEvict(entries, 50).map((e) => e.name)).toEqual(["x"]);
    // Even a protected entry alone over budget stays: a playing sound
    // must never be pulled from under its source.
    expect(planSoundEvict([entries[0]!], 10)).toEqual([]);
  });

  it("evicts the oldest unused sounds once the banks pass the budget, " +
     "and replays an evicted sound on demand", async () => {
    const audio = new TankAudio();
    // s0/s1 decode to > budget/2 each — two together exceed it — and
    // s2 is small, so exactly the oldest entry evicts.
    await audio.addWavs([{ name: "s0", wav: wav(big) },
                          { name: "s1", wav: wav(big) },
                          { name: "s2", wav: wav(1) }]);
    expect(audio.decodedNames("imported")).toEqual(["s1", "s2"]);
    const ac = FakeContext.last!;
    const decodes = vi.spyOn(ac, "decodeAudioData");
    const before = ac.sources.length;
    audio.playImported("s0"); // evicted — no bank buffer to play...
    expect(ac.sources.length).toBe(before); // ...it decodes instead
    await flush();
    expect(decodes).toHaveBeenCalledTimes(1); // its original bytes re-decoded
    expect(ac.sources.length).toBe(before + 1); // the rebuilt copy plays
    audio.playImported("s2"); // never evicted — straight from the bank
    expect(ac.sources.length).toBe(before + 2);
    expect(decodes).toHaveBeenCalledTimes(1);
  });

  it("a sound that is playing (the ambient loop) is never evicted", async () => {
    const audio = new TankAudio();
    await audio.addWavs([{ name: LOOP, wav: wav(big) }]);
    audio.startAmbient();
    const ac = FakeContext.last!;
    expect(ac.loops()).toBe(1);
    // Push the banks past the budget with newer imports.
    await audio.addWavs(["n0", "n1"].map((name) => ({ name, wav: wav(big) })));
    // The loop's buffer survived: it still answers by name, and the
    // loop itself was never stopped.
    const before = ac.sources.length;
    // The loop's own sound was never dropped from its bank: it plays
    // without a re-decode, while the newer unprotected imports were
    // the ones evicted — n0 must re-decode its original bytes.
    const decodes = vi.spyOn(ac, "decodeAudioData");
    audio.playImported(LOOP);
    expect(ac.sources.length).toBe(before + 1);
    expect(decodes).not.toHaveBeenCalled();
    expect(ac.loops()).toBe(1);
    audio.playImported("n0");
    await flush();
    expect(decodes).toHaveBeenCalledTimes(1);
    expect(ac.sources.length).toBe(before + 2);
    expect(ac.loops()).toBe(1);
  });

  it("using a sound (feed) marks it recent, so it survives eviction", async () => {
    const audio = new TankAudio();
    // Under budget together: nothing evicts yet.
    await audio.addWavs([{ name: "drop", wav: wav(1) },
                          { name: "n0", wav: wav(big) }]);
    audio.feed(); // touches "drop": now newest in the bank
    const ac = FakeContext.last!;
    const played = ac.sources.length;
    expect(played).toBe(1);
    // One more big import pushes past the budget: without the touch,
    // "drop" would be the oldest and evict first; with it, "n0" goes.
    await audio.addWavs([{ name: "n1", wav: wav(big) }]);
    audio.feed();
    expect(ac.sources.length).toBe(played + 1); // "drop" still there
  });

  it("a clip larger than the whole budget still plays right after install",
     async () => {
    const audio = new TankAudio();
    // Decodes past SOUND_CACHE_BYTES on its own: the banks can never
    // hold it, yet an install must not mute its first play.
    const oversize = Math.ceil(SOUND_CACHE_BYTES / PCM_PER_WAV_BYTE) + 1;
    await audio.addWavs([{ name: "song", wav: wav(oversize) }]);
    expect(audio.decodedNames("imported")).toEqual([]); // cache stays bounded
    audio.playImported("song");
    await flush();
    const ac = FakeContext.last!;
    expect(ac.sources.length).toBe(1); // rebuilt from the dropped bytes
    expect(audio.decodedNames("imported")).toEqual(["song"]); // kept this round
  });

  it("removeWavs ends a sound's replay life with its bank entry", async () => {
    const audio = new TankAudio();
    await audio.addWavs(["s0", "s1", "s2"].map((name) => ({
      name, wav: wav(big),
    })));
    const ac = FakeContext.last!;
    const decodes = vi.spyOn(ac, "decodeAudioData");
    const before = ac.sources.length;
    audio.removeWavs(["s0"]); // uninstall: entry and original bytes go
    audio.playImported("s0");
    await flush();
    expect(ac.sources.length).toBe(before);
    expect(decodes).not.toHaveBeenCalled();
  });

  it("does not resurrect a removed cue while its decode is pending", async () => {
    const audio = new TankAudio();
    await audio.addWavs([{ name: "song", wav: wav(big * 2) }]);
    audio.playImported("song");
    audio.removeWavs(["song"]);
    await flush();
    expect(audio.decodedNames("imported")).toEqual([]);
    expect(FakeContext.last!.sources).toHaveLength(0);
  });

  it("can replay a saved sound past the original byte budget", async () => {
    const read = vi.fn(async (_name: string) => wav(2));
    const audio = new TankAudio(read);
    await audio.addWavs([{ name: "song", wav: wav(SOURCE_CACHE_BYTES + 1) }]);
    audio.playImported("song");
    await flush();
    expect(read).toHaveBeenCalledWith("song");
    expect(FakeContext.last!.sources).toHaveLength(1);
  });

  it("the original-bytes cache has its own budget and drops the oldest first",
     async () => {
    // Each source alone fits, both together do not: the older set's
    // bytes prune when the newer arrive, ending its replay life.
    const half = Math.ceil(SOURCE_CACHE_BYTES / 2) + 1;
    const audio = new TankAudio();
    await audio.addWavs([{ name: "old", wav: wav(half) },
                          { name: "new", wav: wav(half) }]);
    const ac = FakeContext.last!;
    const decodes = vi.spyOn(ac, "decodeAudioData");
    const before = ac.sources.length;
    audio.playImported("old"); // pruned — nothing left to re-decode
    await flush();
    expect(ac.sources.length).toBe(before);
    expect(decodes).not.toHaveBeenCalled();
    audio.playImported("new"); // newest bytes survive — rebuilt and played
    await flush();
    expect(ac.sources.length).toBe(before + 1);
    expect(decodes).toHaveBeenCalledTimes(1);
  });
});
