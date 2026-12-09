// Effetti sonori sintetizzati (WebAudio), ripresi dalla v1.
export function makeSFX(isOn) {
  let ctx, master, unlocked = false;
  // il browser vieta l'audio prima di un gesto dell'utente: niente AudioContext finché non tocca lo schermo
  for (const ev of ['pointerdown', 'touchstart', 'keydown']) addEventListener(ev, () => { unlocked = true; }, {once: true, capture: true, passive: true});
  function a() {
    if (!ctx && !unlocked) return null;
    if (!ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      ctx = new C();
      master = ctx.createGain(); master.gain.value = .5;
      const d = ctx.createDelay(); d.delayTime.value = .17;
      const fb = ctx.createGain(); fb.gain.value = .22;
      master.connect(ctx.destination); master.connect(d); d.connect(fb); fb.connect(d); d.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(f, t, dur, type = 'square', vol = .12, slideTo) {
    const c = a(); if (!c) return;
    const o = c.createOscillator(), g = c.createGain(), T = c.currentTime + t;
    o.type = type; o.frequency.setValueAtTime(f, T);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, T + dur);
    g.gain.setValueAtTime(.0001, T);
    g.gain.exponentialRampToValueAtTime(vol, T + .015);
    g.gain.exponentialRampToValueAtTime(.0001, T + dur);
    o.connect(g); g.connect(master); o.start(T); o.stop(T + dur + .05);
  }
  function noise(t, dur, vol = .15, from = 800, to = 6000) {
    const c = a(); if (!c) return;
    const len = Math.floor(c.sampleRate * dur), b = c.createBuffer(1, len, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const s = c.createBufferSource(); s.buffer = b;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
    const T = c.currentTime + t;
    f.frequency.setValueAtTime(from, T); f.frequency.exponentialRampToValueAtTime(to, T + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(.0001, T); g.gain.exponentialRampToValueAtTime(vol, T + dur * .6); g.gain.exponentialRampToValueAtTime(.0001, T + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(T); s.stop(T + dur);
  }
  const on = () => isOn();
  return {
    unlock() { try { a(); } catch (e) {} },
    complete() {
      if (!on()) return;
      noise(0, .6, .2, 300, 5000);
      tone(120, 0, .9, 'sine', .45, 38);
      [392, 523.25, 659.25, 783.99].forEach((f, i) => { tone(f, .42 + i * .11, .22, 'square', .085); tone(f / 2, .42 + i * .11, .22, 'triangle', .08); });
      [523.25, 659.25, 783.99, 1046.5].forEach(f => { tone(f, .9, 1.7, 'sawtooth', .03); tone(f, .9, 1.7, 'triangle', .07); });
      tone(65.4, .9, 1.7, 'sine', .32);
      noise(.9, .25, .08, 5000, 9000);
    },
    levelUp() { if (!on()) return; [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(f, i * .07, .18, 'square', .08)); tone(1568, .38, .6, 'triangle', .1); },
    blip() { if (!on()) return; tone(880, 0, .08, 'square', .08); tone(1320, .09, .14, 'square', .08); },
    coin() { if (!on()) return; tone(988, 0, .08, 'square', .1); tone(1319, .08, .35, 'square', .1); },
    click() { if (!on()) return; tone(700, 0, .05, 'triangle', .07); },
    incoming() { if (!on()) return; [0, .16, .32].forEach(t => tone(660, t, .1, 'square', .07)); tone(990, .5, .3, 'square', .08); noise(0, .4, .05, 2000, 300); },
    credits() { if (!on()) return; [784, 988, 1175, 1568].forEach((f, i) => tone(f, i * .06, .12, 'square', .07)); noise(.2, .3, .05, 4000, 9000); },
    radar() { if (!on()) return; tone(440, 0, .5, 'sine', .12, 880); tone(880, .3, .2, 'triangle', .06); }
  };
}
