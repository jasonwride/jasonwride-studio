// All synthesised: wind, a sliding tray, an avalanche, one goat, and a small band.
export function createSound() {
  const ac = new AudioContext();
  const squash = ac.createDynamicsCompressor();
  squash.threshold.value = -14;
  squash.ratio.value = 5;
  const out = ac.createGain();
  out.gain.value = 0.75;
  squash.connect(out).connect(ac.destination);

  const noise = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate);
  noise.getChannelData(0).forEach((_, i, d) => (d[i] = Math.random() * 2 - 1));
  const loop = (type: BiquadFilterType, f: number, q: number, rate = 1) => {
    const s = ac.createBufferSource();
    s.buffer = noise;
    s.loop = true;
    s.playbackRate.value = rate;
    const fl = ac.createBiquadFilter();
    fl.type = type;
    fl.frequency.value = f;
    fl.Q.value = q;
    const g = ac.createGain();
    g.gain.value = 0;
    s.connect(fl).connect(g).connect(squash);
    s.start();
    return { g: g.gain, f: fl.frequency };
  };
  const wind = loop('bandpass', 500, 0.7);
  const tray = loop('bandpass', 1500, 0.9);
  const scrape = loop('bandpass', 2100, 6, 0.8);
  const rumble = loop('lowpass', 90, 0.8, 0.5);

  const hit = (at: number, len: number, f: number, vol: number, type: BiquadFilterType = 'bandpass', q = 1, to: AudioNode = squash) => {
    const s = ac.createBufferSource();
    s.buffer = noise;
    const fl = ac.createBiquadFilter();
    fl.type = type;
    fl.frequency.value = f;
    fl.Q.value = q;
    const g = ac.createGain();
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.0006, at + len);
    s.connect(fl).connect(g).connect(to);
    s.start(at, Math.random() * 2);
    s.stop(at + len + 0.02);
  };
  const tone = (at: number, len: number, f0: number, f1: number, vol: number, type: OscillatorType = 'sine', to: AudioNode = squash) => {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, at);
    o.frequency.exponentialRampToValueAtTime(f1, at + len);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0006, at + len);
    o.connect(g).connect(to);
    o.start(at);
    o.stop(at + len + 0.02);
  };

  // ---- the band: bass, drums and a twangy little lead over four bars
  const band = ac.createBiquadFilter();
  band.type = 'lowpass';
  band.frequency.value = 500;
  const bandG = ac.createGain();
  bandG.gain.value = 0;
  band.connect(bandG).connect(squash);
  const STEP = 60 / 156 / 4;
  const midi = (n: number) => 440 * 2 ** ((n - 69) / 12);
  const roots = [40, 40, 43, 38];
  const bass = [0, -1, 12, 0, -1, 7, 0, -1, 0, -1, 12, 0, 10, -1, 7, -1];
  const lead = [
    [64, 0, 67, 0, 71, 0, 0, 69, 0, 67, 0, 64, 0, 0, 0, 0],
    [64, 0, 67, 0, 71, 0, 0, 74, 0, 71, 0, 69, 0, 67, 0, 0],
    [67, 0, 71, 0, 74, 0, 0, 76, 0, 74, 0, 71, 0, 0, 0, 0],
    [66, 0, 69, 0, 74, 0, 0, 73, 0, 69, 0, 66, 0, 62, 0, 63],
  ];
  let step = 0;
  let next = 0;
  let playing = false;
  let heat = 1;
  const timer = setInterval(() => {
    if (!playing || ac.state !== 'running') return;
    if (next < ac.currentTime) next = ac.currentTime + 0.05;
    while (next < ac.currentTime + 0.18) {
      const i = step % 16;
      const bar = Math.floor(step / 16) % 4;
      const swing = i % 2 ? STEP * 0.14 : 0;
      const t = next + swing;
      if (i % 8 === 0 || (i === 10 && bar % 2)) tone(t, 0.16, 150, 42, 0.55, 'sine', band);
      if (i % 8 === 4) hit(t, 0.13, 1900, 0.3, 'bandpass', 0.6, band);
      if (i % 2 === 0 || heat > 3) hit(t, 0.03, 8000, i % 4 === 2 ? 0.12 : 0.06, 'highpass', 0.5, band);
      if (bass[i] >= 0) tone(t, STEP * 1.5, midi(roots[bar] + bass[i]), midi(roots[bar] + bass[i]), 0.2, 'sawtooth', band);
      const l = lead[bar][i];
      if (l && (heat > 1 || Math.floor(step / 64) % 2)) {
        tone(t, 0.22, midi(l) * 1.02, midi(l), 0.085, 'square', band);
        tone(t + STEP * 3, 0.16, midi(l), midi(l), 0.022, 'square', band);
      }
      step++;
      next += STEP;
    }
  }, 50);

  const set = (p: AudioParam, v: number, k = 0.08) => p.setTargetAtTime(v, ac.currentTime, k);
  let bark = 0;
  return {
    resume: () => ac.resume(),
    mute: (m: boolean) => set(out.gain, m ? 0 : 0.75, 0.03),
    band(on: boolean) {
      if (on && !playing) { step = 0; next = 0; }
      playing = on;
      set(bandG.gain, on ? 0.6 : 0, 0.1);
    },
    ride(speed: number, air: boolean, lean: number, gap: number, mult: number, rail = false) {
      const v = Math.min(1, speed / 42);
      set(wind.g, 0.015 + v * v * 0.29 + (air ? 0.06 : 0));
      set(wind.f, 300 + v * 1100 + (air ? 300 : 0));
      set(scrape.g, rail ? 0.32 : 0, 0.02);
      set(scrape.f, 1500 + v * 1300, 0.05);
      set(tray.g, air || rail ? 0 : v * (0.055 + Math.min(1, lean) * 0.25), 0.03);
      set(tray.f, 900 + v * 1300 + lean * 900);
      set(rumble.g, Math.min(1.6, 1.8 * Math.max(0, 1 - gap / 65) ** 1.6), 0.2);
      heat = mult;
      set(band.frequency, air ? 750 : 1400 + mult * 700, air ? 0.05 : 0.15);
    },
    quiet() {
      for (const p of [wind.g, tray.g, scrape.g, rumble.g]) set(p, 0, 0.3);
    },
    roar() { set(rumble.g, 2.4, 0.1); hit(ac.currentTime, 2.6, 260, 1.4, 'lowpass', 0.4); },
    /** A saw through two throat formants, shaken hard */
    bleat(len = 0.62, pitch = 1) {
      const t = ac.currentTime;
      if (t < bark) return;
      bark = t + 0.12;
      const f = (310 + Math.random() * 70) * pitch;
      const o = ac.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f * 0.8, t);
      o.frequency.linearRampToValueAtTime(f * 1.15, t + 0.08);
      o.frequency.linearRampToValueAtTime(f * 0.82, t + len);
      const wob = ac.createOscillator();
      wob.frequency.value = 17;
      const wobP = ac.createGain();
      wobP.gain.value = f * 0.07;
      wob.connect(wobP).connect(o.frequency);
      const shake = ac.createGain();
      shake.gain.value = 0.55;
      const wobA = ac.createGain();
      wobA.gain.value = 0.42;
      wob.connect(wobA).connect(shake.gain);
      const env = ac.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(1, t + 0.04);
      env.gain.setValueAtTime(1, t + len * 0.65);
      env.gain.exponentialRampToValueAtTime(0.001, t + len);
      for (const [ff, q, v] of [[860, 5, 0.7], [1750, 7, 0.55], [2900, 6, 0.2]]) {
        const b = ac.createBiquadFilter();
        b.type = 'bandpass';
        b.frequency.setValueAtTime(ff * 0.7, t);
        b.frequency.linearRampToValueAtTime(ff, t + 0.09);
        b.Q.value = q;
        const g = ac.createGain();
        g.gain.value = v;
        o.connect(b).connect(g).connect(shake);
      }
      shake.connect(env).connect(squash);
      o.start(t); wob.start(t);
      o.stop(t + len + 0.02); wob.stop(t + len + 0.02);
    },
    crunch(n: number) {
      const t = ac.currentTime;
      const f = 620 * 2 ** ([0, 2, 4, 7, 9, 12][Math.min(5, n - 1)] / 12);
      tone(t, 0.09, f, f, 0.12, 'triangle');
      hit(t, 0.05, 3600, 0.35, 'bandpass', 4);
      hit(t + 0.05, 0.04, 2500, 0.2, 'bandpass', 4);
    },
    jump(p: number) { tone(ac.currentTime, 0.18, 170, 420 + p * 260, 0.18, 'triangle'); },
    land(h: number) {
      const t = ac.currentTime;
      hit(t, 0.12 + h * 0.2, 500, 0.4 + h * 0.8, 'lowpass', 0.6);
      tone(t, 0.14, 130, 48, 0.3 + h * 0.5);
    },
    trick(big: number) {
      const t = ac.currentTime;
      [0, 4, 7, 12, 16].slice(0, 3 + Math.round(big * 2)).forEach((n, i) => tone(t + i * 0.055, 0.24, midi(76 + n), midi(76 + n), 0.1, 'square'));
    },
    /** the golden can: a run up, then a held chord */
    gold() {
      const t = ac.currentTime;
      [0, 4, 7, 12, 16, 19, 24].forEach((n, i) => tone(t + i * 0.05, 0.3, midi(72 + n), midi(72 + n), 0.12, 'square'));
      [0, 7, 16].forEach((n) => tone(t + 0.36, 0.9, midi(84 + n), midi(84 + n), 0.08, 'triangle'));
    },
    /** a goal stamped done */
    stamp() {
      const t = ac.currentTime;
      hit(t, 0.12, 420, 0.8, 'lowpass', 1);
      [0, 5, 9].forEach((n, i) => tone(t + 0.1 + i * 0.09, 0.28, midi(77 + n), midi(77 + n), 0.1, 'square'));
    },
    crash() {
      const t = ac.currentTime;
      hit(t, 0.4, 900, 1.1, 'bandpass', 0.5);
      for (let i = 0; i < 5; i++) hit(t + i * 0.09 + Math.random() * 0.03, 0.08, 2700 + Math.random() * 1500, 0.5, 'bandpass', 9);
    },
    clank() {
      const t = ac.currentTime;
      for (const f of [820, 1370, 2210]) tone(t, 0.22, f, f * 0.99, 0.07, 'triangle');
      hit(t, 0.05, 2600, 0.35, 'bandpass', 3);
    },
    kick() {
      const t = ac.currentTime;
      hit(t, 0.04, 1500, 0.5, 'bandpass', 2);
      tone(t, 0.3, 300, 760, 0.09, 'triangle');
    },
    toss() { tone(ac.currentTime, 0.75, 160, 900, 0.2, 'triangle'); hit(ac.currentTime, 0.2, 500, 0.8, 'lowpass', 0.7); },
    /** Same throat trick as the goat, two octaves down */
    roar2(scared = false) {
      const t = ac.currentTime;
      const len = scared ? 0.7 : 1.0;
      const o = ac.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(scared ? 190 : 75, t);
      o.frequency.linearRampToValueAtTime(scared ? 330 : 120, t + 0.2);
      o.frequency.linearRampToValueAtTime(scared ? 210 : 62, t + len);
      const env = ac.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(0.9, t + 0.07);
      env.gain.exponentialRampToValueAtTime(0.001, t + len);
      for (const [f, q, v] of [[420, 3, 1], [980, 5, 0.6], [2300, 4, 0.2]]) {
        const b = ac.createBiquadFilter();
        b.type = 'bandpass';
        b.frequency.value = f;
        b.Q.value = q;
        const g = ac.createGain();
        g.gain.value = v;
        o.connect(b).connect(g).connect(env);
      }
      env.connect(squash);
      o.start(t);
      o.stop(t + len + 0.02);
    },
    thud() { hit(ac.currentTime, 0.2, 700, 0.9, 'lowpass', 0.8); },
    destroy() { clearInterval(timer); void ac.close(); },
  };
}
export type Sound = ReturnType<typeof createSound>;
