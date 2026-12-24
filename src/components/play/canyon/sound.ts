// Paper, wind, and a kalimba that plays along. All synthesised.
export function createSound() {
  const ac = new AudioContext();
  const out = ac.createGain();
  out.gain.value = 0.8;
  const squash = ac.createDynamicsCompressor();
  squash.threshold.value = -16;
  squash.connect(out).connect(ac.destination);
  const noise = ac.createBuffer(1, ac.sampleRate * 3, ac.sampleRate);
  noise.getChannelData(0).forEach((_, i, d) => (d[i] = Math.random() * 2 - 1));

  // a canyon to ring in
  const room = ac.createConvolver();
  const ir = ac.createBuffer(2, ac.sampleRate * 2.4, ac.sampleRate);
  for (let c = 0; c < 2; c++) ir.getChannelData(c).forEach((_, i, d) => (d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3.2));
  room.buffer = ir;
  const wet = ac.createGain();
  wet.gain.value = 0.16;
  room.connect(wet).connect(squash);

  const windF = ac.createBiquadFilter(), windG = ac.createGain();
  { const s = ac.createBufferSource(); s.buffer = noise; s.loop = true; windF.type = 'bandpass'; windF.Q.value = 0.8; windG.gain.value = 0; s.connect(windF).connect(windG).connect(squash); s.start(); }

  const swish = (at: number, len: number, f0: number, f1: number, vol: number, q = 1.2) => {
    const s = ac.createBufferSource(); s.buffer = noise;
    const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = q;
    f.frequency.setValueAtTime(f0, at); f.frequency.exponentialRampToValueAtTime(f1, at + len);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(vol, at + len * 0.25); g.gain.exponentialRampToValueAtTime(0.0005, at + len);
    s.connect(f).connect(g).connect(squash); s.start(at, Math.random() * 2); s.stop(at + len + 0.02);
  };
  /** a tine: a sine with a quick bright partial on top */
  const pluck = (at: number, n: number, vol: number, len = 1.3) => {
    const f = 440 * 2 ** ((n - 69) / 12);
    for (const [m, v, l] of [[1, 1, len], [5.4, 0.16, 0.12], [2, 0.12, len * 0.5]]) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = f * m;
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol * v, at + 0.004); g.gain.exponentialRampToValueAtTime(0.0004, at + l);
      o.connect(g); g.connect(squash); g.connect(room); o.start(at); o.stop(at + l + 0.02);
    }
  };

  const chords = [[50, 57, 62, 66, 69, 73, 76], [47, 54, 62, 66, 69, 74, 78], [43, 50, 59, 62, 66, 71, 74], [45, 52, 61, 64, 69, 71, 76]];
  const pattern = [0, 3, 5, 2, 4, 6, 3, 5, 1, 4, 6, 3, 5, 2, 4, 3];
  let on = false, step = 0, next = 0, high = 0.5, fast = 0.3;
  const timer = setInterval(() => {
    if (!on || ac.state !== 'running') return;
    if (next < ac.currentTime) next = ac.currentTime + 0.05;
    while (next < ac.currentTime + 0.2) {
      const c = chords[Math.floor(step / 16) % 4], i = step % 16;
      if (i === 0) { pluck(next, c[0], 0.17, 2.6); pluck(next + 0.02, c[1], 0.1, 2.2); }
      // busier the faster you go, brighter the higher
      if (i % 2 === 0 ? Math.random() < 0.55 + fast * 0.5 : Math.random() < fast * 0.75) pluck(next, c[pattern[i]] + (high > 0.62 && i % 3 === 0 ? 12 : 0), 0.06 + Math.random() * 0.04);
      step++; next += 0.168;
    }
  }, 60);
  const set = (p: AudioParam, v: number, k = 0.12) => p.setTargetAtTime(v, ac.currentTime, k);
  return {
    resume: () => ac.resume(),
    mute: (m: boolean) => set(out.gain, m ? 0 : 0.8, 0.03),
    music(v: boolean) { on = v; if (v) { step = 0; next = 0; } },
    fly(v: number, up: number, lift: number) {
      const k = Math.min(1, v / 30);
      set(windG.gain, 0.02 + k * k * 0.2 + lift * 0.008); set(windF.frequency, 260 + k * 900 + lift * 45);
      fast = Math.max(0, Math.min(1, (v - 9) / 16)); high = up / 80;
    },
    still() { set(windG.gain, 0, 0.4); },
    /** paper dragging over paper */
    rub(k: number) { swish(ac.currentTime, 0.07, 2600 + k * 1500, 3800, 0.03 + k * 0.05, 0.8); },
    crease() { const t = ac.currentTime; swish(t, 0.16, 1700, 5200, 0.4, 1.4); swish(t + 0.13, 0.05, 6000, 3000, 0.3, 2); },
    flip() { const t = ac.currentTime; swish(t, 0.34, 500, 2400, 0.32); swish(t + 0.38, 0.09, 1400, 500, 0.4); },
    snap(n: number) { pluck(ac.currentTime, 74 + [0, 2, 4, 7, 9, 12][n % 6], 0.16); },
    throw_(p: number) { swish(ac.currentTime, 0.6, 400, 2200, 0.3 + p * 0.4, 0.9); },
    lift() { [62, 66, 69, 74].forEach((n, i) => pluck(ac.currentTime + i * 0.07, n + 12, 0.1)); },
    arch(n: number) { [0, 4, 7, 11, 14].forEach((k, i) => pluck(ac.currentTime + i * 0.05, 74 + k + Math.min(n - 1, 5), 0.13)); swish(ac.currentTime, 0.7, 300, 2600, 0.4); },
    scrape() { swish(ac.currentTime, 0.18, 3200, 1500, 0.4, 0.7); },
    hit(h: number) { const t = ac.currentTime; for (let i = 0; i < 4; i++) swish(t + i * 0.045, 0.08, 1800 - i * 200, 900, 0.3 + h * 0.4, 1.5); },
    splash() { swish(ac.currentTime, 0.5, 900, 300, 0.5, 0.6); },
    destroy() { clearInterval(timer); void ac.close(); },
  };
}
export type Sound = ReturnType<typeof createSound>;
