// Wind, water, crickets, footsteps and a shutter, all synthesised.
export function createAudio() {
  const ac = new AudioContext();
  const out = ac.createGain();
  out.gain.value = 0.7;
  out.connect(ac.destination);

  const noise = ac.createBuffer(1, ac.sampleRate * 4, ac.sampleRate);
  {
    const d = noise.getChannelData(0);
    let b = 0;
    for (let i = 0; i < d.length; i++) {
      b = b * 0.97 + (Math.random() * 2 - 1) * 0.03;
      d[i] = b * 6;
    }
  }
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
    s.connect(fl).connect(g).connect(out);
    s.start(0, Math.random() * 3);
    return { g, fl };
  };
  const wind = loop('bandpass', 380, 0.6);
  const hiss = loop('highpass', 2600, 0.3, 2);
  const water = loop('bandpass', 720, 1.4, 1.6);

  // two crickets, slightly out of step
  const crickets = ac.createGain();
  crickets.gain.value = 0;
  crickets.connect(out);
  let dead = false;
  const chirp = (f: number, pan: number, gap: number) => {
    if (dead) return;
    const p = ac.createStereoPanner();
    p.pan.value = pan;
    p.connect(crickets);
    if (ac.state === 'running')
      for (let i = 0; i < 3; i++) {
        const o = ac.createOscillator();
        const g = ac.createGain();
        const t = ac.currentTime + i * 0.055;
        o.frequency.value = f;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.05, t + 0.012);
        g.gain.linearRampToValueAtTime(0, t + 0.04);
        o.connect(g).connect(p);
        o.start(t);
        o.stop(t + 0.05);
      }
    setTimeout(() => chirp(f, pan, gap), gap * (0.85 + Math.random() * 0.3));
  };
  chirp(4300, -0.6, 640);
  chirp(3900, 0.5, 810);

  const burst = (at: number, len: number, f: number, vol: number, type: BiquadFilterType = 'bandpass', q = 1) => {
    const s = ac.createBufferSource();
    s.buffer = noise;
    s.playbackRate.value = 3;
    const fl = ac.createBiquadFilter();
    fl.type = type;
    fl.frequency.value = f;
    fl.Q.value = q;
    const g = ac.createGain();
    const t = ac.currentTime + at;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + len);
    s.connect(fl).connect(g).connect(out);
    s.start(t, Math.random() * 3);
    s.stop(t + len + 0.02);
  };

  return {
    resume: () => ac.resume(),
    mute(m: boolean) { out.gain.setTargetAtTime(m ? 0 : 0.7, ac.currentTime, 0.05); },
    ambience(night: number, shore: number, winter: boolean) {
      const t = ac.currentTime;
      const gust = 0.5 + 0.5 * Math.sin(t * 0.23) * Math.sin(t * 0.11 + 1);
      wind.g.gain.setTargetAtTime(0.08 + gust * 0.13, t, 0.8);
      wind.fl.frequency.setTargetAtTime(260 + gust * 320, t, 0.8);
      hiss.g.gain.setTargetAtTime(0.02 + gust * 0.05, t, 0.8);
      water.g.gain.setTargetAtTime(shore * (0.1 + 0.07 * Math.sin(t * 1.7)), t, 0.4);
      crickets.gain.setTargetAtTime(winter ? 0 : night * 0.8, t, 1.5);
    },
    step(hard: boolean) {
      burst(0, 0.09, hard ? 900 : 480, 0.22, 'bandpass', 0.8);
      burst(0.02, 0.12, 3200, hard ? 0.09 : 0.14, 'highpass', 0.4);
    },
    open() {
      burst(0, 0.03, 1900, 0.9);
      burst(0.028, 0.05, 700, 0.8);
    },
    close() {
      burst(0, 0.03, 2300, 0.8);
      burst(0.03, 0.06, 600, 0.6);
      // winding on
      for (let i = 0; i < 9; i++) burst(0.32 + i * 0.042, 0.02, 2800, 0.25, 'bandpass', 4);
    },
    tick: () => burst(0, 0.014, 3200, 0.35, 'bandpass', 5),
    destroy() { dead = true; ac.close(); },
  };
}
export type Audio = ReturnType<typeof createAudio>;
