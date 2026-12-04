// nymori equalizer. Injected into SoundCloud's page (every layout) by the main process.
//
// SoundCloud already plays through the browser's audio engine (Web Audio):
//   <audio> → gain → gain → gain → speakers
// This catches the moment SoundCloud connects its chain to the speakers and slots the equalizer
// in between:
//   … → preamp → 10 band filters → limiter → speakers
// When the equalizer is off the filters sit at 0 dB and the limiter is bypassed, so the sound is
// exactly what SoundCloud sends.
// The main process sends settings with window.__cwEq.set({ enabled, preamp, bands }).
(() => {
  if (window.__cwEq) return;

  const FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  let cfg = { enabled: false, preamp: 0, bands: FREQS.map(() => 0) };
  const chains = new Map(); // AudioContext -> { input, pre, filters, limiter }
  // Settings → Audio output: '' is the Windows default device.
  let sink = { id: '', label: '' };

  const connect = AudioNode.prototype.connect;
  const disconnect = AudioNode.prototype.disconnect;
  const dbToGain = (db) => Math.pow(10, db / 20);
  // Chromium's compressor adds automatic make-up gain (+1.14 dB with the settings below); cancel
  // it so turning the equalizer on with flat bands doesn't change the volume.
  const LIMITER_MAKEUP_DB = 1.14;

  function chainFor(ctx) {
    let c = chains.get(ctx);
    if (c) return c;
    const pre = ctx.createGain();
    // Octave-spaced peaking filters with Q 1.4: a band at +6 dB gives +6 dB at its frequency and
    // blends smoothly into its neighbours (Settings draws the curve with the same filters).
    const filters = FREQS.map((f) => {
      const b = ctx.createBiquadFilter();
      b.type = 'peaking';
      b.frequency.value = f;
      b.Q.value = 1.4;
      b.gain.value = 0;
      return b;
    });
    // Catches peaks that boosted bands push over 0 dBFS; idle unless the signal gets that loud.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -2;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.25;
    let node = pre;
    for (const f of filters) {
      connect.call(node, f);
      node = f;
    }
    const wet = ctx.createGain(); // through the limiter (equalizer on)
    const dry = ctx.createGain(); // straight through (equalizer off)
    connect.call(node, limiter);
    connect.call(limiter, wet);
    connect.call(wet, ctx.destination);
    connect.call(node, dry);
    connect.call(dry, ctx.destination);
    c = { input: pre, pre, filters, limiter, wet, dry };
    chains.set(ctx, c);
    if (sink.id) routeTo(ctx);
    apply(c, true);
    return c;
  }

  function apply(c, instant) {
    const ctx = c.pre.context;
    const t = ctx.currentTime;
    const on = cfg.enabled;
    const set = (param, v) => (instant ? (param.value = v) : param.setTargetAtTime(v, t, 0.03));
    // A little headroom for boosted bands, so loud tracks lean on the limiter less.
    const maxBoost = on ? Math.max(0, ...cfg.bands) : 0;
    set(c.pre.gain, on ? dbToGain(cfg.preamp - maxBoost * 0.3) : 1);
    c.filters.forEach((f, i) => set(f.gain, on ? cfg.bands[i] || 0 : 0));
    set(c.wet.gain, on ? dbToGain(-LIMITER_MAKEUP_DB) : 0);
    set(c.dry.gain, on ? 0 : 1);
  }

  // Send a context's sound to the chosen device. Device ids can change (driver updates), so if
  // the saved one is gone, look for a device with the same name; failing that, the default.
  async function routeTo(ctx) {
    if (typeof ctx.setSinkId !== 'function') return;
    try {
      await ctx.setSinkId(sink.id);
    } catch {
      const same = sink.label && window.__cwOutputs ? (await window.__cwOutputs()).find((d) => d.label === sink.label) : null;
      try {
        await ctx.setSinkId(same ? same.id : '');
        if (same) sink = { ...sink, id: same.id };
      } catch {}
    }
  }

  const isSpeakers = (n) => n instanceof AudioDestinationNode;

  // SoundCloud's "connect to speakers" goes into the equalizer instead.
  AudioNode.prototype.connect = function (target, ...rest) {
    if (isSpeakers(target)) {
      connect.call(this, chainFor(target.context).input, ...rest);
      return target;
    }
    return connect.call(this, target, ...rest);
  };
  AudioNode.prototype.disconnect = function (target, ...rest) {
    if (isSpeakers(target)) return disconnect.call(this, chainFor(target.context).input, ...rest);
    return disconnect.call(this, target, ...rest);
  };

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));
  Object.defineProperty(window, '__cwEq', {
    value: Object.freeze({
      FREQS,
      set(next) {
        cfg = {
          enabled: !!next?.enabled,
          preamp: clamp(next?.preamp, -12, 12),
          bands: FREQS.map((_, i) => clamp(next?.bands?.[i], -12, 12)),
        };
        for (const c of chains.values()) apply(c, false);
      },
      setOutput(next) {
        sink = { id: String(next?.id || ''), label: String(next?.label || '') };
        for (const ctx of chains.keys()) routeTo(ctx);
      },
      output: () => ({ ...sink, actual: [...chains.keys()].map((c) => c.sinkId) }),
      // For checking it works (DevTools): is audio running through it, and what comes out?
      active: () => chains.size > 0,
      probe() {
        const c = chains.values().next().value;
        if (!c) return null;
        const a = c.limiter.context.createAnalyser();
        a.fftSize = 8192;
        connect.call(c.limiter, a);
        return a;
      },
    }),
  });
})();
