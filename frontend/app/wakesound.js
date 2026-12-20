/* First-run sound design. Each gesture owns its gain and its finite sources.
   Schedule on the audio clock so a late canvas frame never bunches cues. */
'use strict';
const WakeSound = (() => {
  let active = null;
  function fade() {
    if (active) active.release();
    active = null;
  }

  function layer(atmosphere) {
    if (typeof SFX === 'undefined' || !SFX.on || !SFX.ctx || !SFX.master) return;
    if (atmosphere && !SFX._ambience.hum) return;
    const c = SFX.ctx, at = c.currentTime, bus = c.createGain(), playing = new Set();
    bus.gain.value = SFX.vol;
    const out = atmosphere ? SFX._ambienceOut('hum') : SFX.master;
    bus.connect(out);
    // Early reflections on the same mute bus as the direct sound. The two
    // unequal paths give the metal room a little depth without a music bed.
    if (atmosphere && c.createDelay && c.createStereoPanner) {
      for (const side of [-1,1]) {
        const delay = c.createDelay(.2), wall = c.createBiquadFilter();
        const level = c.createGain(), pan = c.createStereoPanner();
        delay.delayTime.value = side < 0 ? .047 : .086;
        wall.type = 'bandpass'; wall.frequency.value = 750; wall.Q.value = .39;
        level.gain.value = .22; pan.pan.value = side*.88;
        bus.connect(delay); delay.connect(wall); wall.connect(level); level.connect(pan); pan.connect(out);
      }
    }
    function envelope(source, signal, t, peak, attack, decay, pan) {
      const g = c.createGain(), start = at + t, end = start + attack + decay;
      g.gain.setValueAtTime(0, start);
      g.gain.linearRampToValueAtTime(peak, start + attack);
      g.gain.exponentialRampToValueAtTime(.00005, end);
      signal.connect(g);
      if (pan && c.createStereoPanner) {
        const p = c.createStereoPanner();
        p.pan.setValueAtTime(pan, start);
        p.pan.linearRampToValueAtTime(pan * .28, end);
        g.connect(p); p.connect(bus);
      } else g.connect(bus);
      playing.add(source);
      source.onended = () => { playing.delete(source); if (!playing.size) bus.disconnect(); };
      source.start(start);
      source.stop(end + .01);
    }
    function tone(t, hz, target, peak, attack, decay, pan = 0, shape = 'sine') {
      const src = c.createOscillator();
      src.type = shape;
      src.frequency.setValueAtTime(hz, at + t);
      src.frequency.exponentialRampToValueAtTime(target, at + t + attack + decay * .24);
      envelope(src, src, t, peak, attack, decay, pan);
    }
    // Sweep a narrow band of air. Offset the loops so the two sides of a
    // stereo sweep have different grains even when they share a start time.
    function air(t, hz, target, q, peak, attack, decay, pan = 0) {
      if (!SFX._noise) return;
      const src = c.createBufferSource(), band = c.createBiquadFilter();
      src.buffer = SFX._noise; src.loop = true;
      src.playbackRate.value = 1 + pan * .12;
      band.type = 'bandpass'; band.Q.value = q;
      band.frequency.setValueAtTime(hz, at+t);
      band.frequency.exponentialRampToValueAtTime(target, at+t+attack+decay*.33);
      src.connect(band);
      envelope(src, band, t, peak, attack, decay, pan);
    }
    function release() {
      if (!playing.size) return;
      bus.gain.setTargetAtTime(0, c.currentTime, .029);
      for (const src of playing) src.stop(c.currentTime + .17);
    }
    return { tone, air, release };
  }

  // The sound follows the amount already held, including a partial re-press.
  function hold(down, progress) {
    fade();
    if (!down || typeof SFX === 'undefined') return;
    SFX.boot();
    const sound = active = layer(true);
    if (!sound) return;
    const { tone, air } = sound, left = Math.max(.035, 1.5 * (1-progress));
    air(0, 180+progress*820, 1850, 1.2, .55, left, .45, -.5);
    air(0, 270+progress*740, 2100, 2.6, .45, left, .4, .6);
    tone(0, 48+progress*21, 78, .22, left*.85, 1.7);
    tone(0, 130+progress*27, 165, .082, left, .7, -.22, 'triangle');
    tone(.015, 340-progress*8, 330, .048, left, .58, .24);
  }

  function ignite(reduced) {
    fade();
    const sound = active = layer(true);
    if (!sound) return;
    const { tone, air } = sound;
    // A weighted first contact. The air opens out as the slit widens.
    tone(0, 108, 41.2, .36, .018, 1.65);
    tone(.005, 213, 82.4, .127, .011, 1.15, 0, 'triangle');
    air(0, 2100, 160, .75, .68, .028, 1.41);
    for (const side of [-1,1]) {
      air(.04, 240, 1540, 2.3, .36, reduced ? .34 : 1.32, 2.2, side*.8);
      tone(.08, 219 + 6*side, 220+side*.7, .053, reduced ? .28 : .94, 3.4, side*.53);
    }
    if (reduced) {
      tone(1.22, 88, 55, .19, .026, .94);
      air(1.35, 1800, 350, 1.8, .23, .08, .7);
      return;
    }
    // Fine, irregular glass resonances collect from both sides of the room
    // as the head and hands form. Each partial resolves towards the center.
    const partials = [440, 661, 883, 1112, 1342, 1793, 2324];
    for (let i=0; i<18; i++) {
      const t = 1.37 + Math.sqrt(i/17)*2.81;
      const hz = partials[(i*5 + Math.floor(i/4)) % partials.length];
      const side = Math.sin(i*2.4)*(.95-i*.032);
      tone(t, hz*1.013, hz, .011 + .008*Math.sin(i*1.5)**2, .012, .48 + i*.03, side);
      air(t-.014, hz*2, hz, 2, .087, .007, .095, side);
    }
    tone(1.42, 79, 82.4, .137, 1.51, 3.6);
    tone(1.84, 156, 164.8, .075, 1.48, 3.3, -.35, 'triangle');
    air(2.85, 3200, 250, 1.2, .37, 1.18, 1.64, .27);
    air(4.36, 130, 1000, .9, .4, .99, .31, -.22);
    // Boot contact, deck resonance, then two small movements of the suit.
    tone(5.54, 103, 46, .46, .015, 1.64);
    tone(5.55, 164.8, 81, .136, .007, .78, 0, 'triangle');
    air(5.54, 1300, 170, .77, .8, .008, .73);
    air(5.586, 2450, 330, 1.95, .25, .006, .46, -.32);
    for (const [time, side] of [[6.46,-.33],[7.2,.18]]) {
      air(time, 380, 1900, 2.4, .21, .15, .52, side);
      tone(time+.04, 155, 116, .044, .098, .38, side, 'triangle');
      air(time+.21, 1950, 390, 1.4, .25, .006, .18, side);
    }
    // As the agent looks up, a soft reflection spreads into the interview.
    for (const side of [-1,1]) {
      tone(7.44, 329+side*2, 329.6+side*.6, .065, .22, 3.6, side*.56);
      air(7.56, 480, 1830, .92, .16, .67, 2.75, side*.77);
    }
    tone(7.47, 110, 110, .13, .32, 3.3);
    air(7.88, 1600, 360, 1.8, .24, .98, 1.65, .73);
    tone(7.5, 495, 494, .03, .36, 3, .36);
  }

  // Small in-room interactions, scoped to the first conversation. No
  // keyboard sample on each letter or extra click from the UI delegate.
  function reply(kind) {
    if (typeof SFX === 'undefined' || !SFX.on || !SFX.ctx) return;
    const tick = kind === 'type';
    if (!SFX._gate('wake-'+kind, tick ? 130 : kind === 'filed' ? 800 : 65, tick)) return;
    const sound = layer(false);
    if (!sound) return;
    const {tone,air} = sound;
    if (tick) {
      air(0, 1250, 550, 1.7, .063, .005, .063, .22);
    } else if (kind === 'filed') {
      tone(0, 493, 495, .036, .035, .64, -.25);
      tone(.027, 741, 740, .017, .033, .58, .24);
    } else if (kind === 'click') {
      air(0, 1620, 400, 1.2, .26, .004, .13, .15);
      tone(0, 260, 170, .079, .006, .16, .14, 'triangle');
    } else {
      const done = kind === 'dawn';
      tone(.018, 330, 329.6, done ? .1 : .052, .018, done ? 1.9 : .55, -.2);
      tone(.047, 496, 494, done ? .07 : .025, .021, done ? 2 : .46, .21);
      if (done) tone(.16, 220, 220, .115, .12, 2.06);
    }
  }
  return { hold, ignite, fade, reply };
})();
if(typeof module!=='undefined' && module.exports)module.exports=WakeSound;
