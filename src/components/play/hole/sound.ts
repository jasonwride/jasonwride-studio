// A low chord that sinks as you do. Everything is synthesised.
export function createSound() {
  const ac = new AudioContext();
  const out = ac.createGain(); out.gain.value = 0.7; out.connect(ac.destination);
  const low = ac.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 420; low.connect(out);
  // octaves that slide down and fade into each other, so it can sink forever
  const voices = Array.from({ length: 7 }, () => { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'triangle'; g.gain.value = 0; o.connect(g).connect(low); o.start(); return { o, g }; });
  const noise = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate);
  noise.getChannelData(0).forEach((_, i, d) => (d[i] = Math.random() * 2 - 1));
  const src = ac.createBufferSource(); src.buffer = noise; src.loop = true;
  const air = ac.createBiquadFilter(), airG = ac.createGain(); air.type = 'bandpass'; air.Q.value = 0.7; airG.gain.value = 0; src.connect(air).connect(airG).connect(out); src.start();
  let place = 0;
  const set = (p: AudioParam, v: number, k = 0.1) => p.setTargetAtTime(v, ac.currentTime, k);
  const ping = (f: number, vol: number, len: number, to = f) => {
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0004, t + len);
    o.connect(g).connect(out); o.start(t); o.stop(t + len + 0.05);
  };
  return {
    resume: () => ac.resume(),
    mute: (m: boolean) => set(out.gain, m ? 0 : 0.7, 0.05),
    tick(dt: number, r: number, falling: boolean) {
      place += dt * (falling ? 0.05 + 0.22 / Math.max(0.5, r) : 0.012);
      voices.forEach((v, i) => {
        const k = (((i - place) % 7) + 7) % 7;
        set(v.o.frequency, 27.5 * 2 ** k * (i % 2 ? 1.004 : 1), 0.02);
        set(v.g.gain, 0.09 * Math.exp(-((k - 2.4) ** 2) / 2.2) * (falling ? 1.25 : 0.75), k < 0.1 || k > 6.9 ? 0.005 : 0.06);
      });
      set(low.frequency, 260 + 1400 / Math.max(0.6, r)); set(air.frequency, 180 + 900 / Math.max(0.4, r)); set(airG.gain, 0.012 + (falling ? 0.09 / Math.max(0.7, r) : 0.02 / Math.max(1, r)));
    },
    pluck() { ping(1320, 0.12, 0.09, 900); ping(330, 0.12, 0.7, 294); },
    shutter(open: boolean) { ping(open ? 2100 : 1500, 0.16, 0.035, 500); },
    whoosh() { ping(520, 0.1, 0.5, 90); },
    found() { [660, 880, 1320].forEach((f, i) => setTimeout(() => ping(f, 0.1, 1.4), i * 130)); },
    cross() { ping(55, 0.5, 3.5, 27); },
    stop() { voices.forEach((v) => set(v.g.gain, 0, 0.02)); set(airG.gain, 0, 0.02); },
    destroy() { void ac.close(); },
  };
}
export type Sound = ReturnType<typeof createSound>;
