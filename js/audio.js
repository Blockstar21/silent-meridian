// All sound is made live with Web Audio, no files.
let ctx = null, master = null, sfx = null, mus = null, noiseBuf = null;
let musicOn = false, musicTimer = 0, step = 0;
export const audio = { vol: 0.8, music: 0.5 };

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain(); master.connect(ctx.destination);
  sfx = ctx.createGain(); sfx.connect(master);
  mus = ctx.createGain(); mus.connect(master);
  const len = ctx.sampleRate * 1.5;
  noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  setVolumes(audio.vol, audio.music);
}
export function setVolumes(v, m) {
  audio.vol = v; audio.music = m;
  if (!ctx) return;
  sfx.gain.value = v; mus.gain.value = m * 0.35;
}
function env(g, t, a, peak, dec) {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + a + dec);
}
function noise(t, dur, freq, q, peak, type = 'bandpass', dest = sfx, pan = 0) {
  const s = ctx.createBufferSource(); s.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain(); env(g, t, 0.003, peak, dur);
  let out = g;
  if (pan && ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); out = p; }
  s.connect(f); f.connect(g); out.connect(dest);
  s.start(t, Math.random()); s.stop(t + dur + 0.05);
}
function tone(t, dur, f0, f1, peak, type = 'sine', dest = sfx) {
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx.createGain(); env(g, t, 0.004, peak, dur);
  o.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.05);
}
// dist in metres, pan -1..1
function att(dist) { return 1 / (1 + (dist || 0) * 0.08); }
export const sfxPlay = {
  whisper() { if (!ctx) return; const t = ctx.currentTime; noise(t, 0.09, 1800, 0.8, 0.5); tone(t, 0.06, 300, 120, 0.25, 'triangle'); noise(t + 0.02, 0.05, 5000, 2, 0.12, 'highpass'); },
  smg() { if (!ctx) return; const t = ctx.currentTime; noise(t, 0.12, 900, 0.6, 0.9, 'lowpass'); tone(t, 0.1, 180, 50, 0.6, 'sawtooth'); noise(t, 0.05, 4000, 1, 0.3, 'highpass'); },
  enemyShot(dist, pan) { if (!ctx) return; const t = ctx.currentTime; const a = att(dist); noise(t, 0.14, 700, 0.7, 0.7 * a, 'lowpass', sfx, pan); tone(t, 0.1, 150, 45, 0.4 * a, 'sawtooth'); },
  click() { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.03, 1800, 1200, 0.15, 'square'); },
  reload() { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.04, 900, 600, 0.2, 'square'); tone(t + 0.35, 0.05, 1300, 700, 0.25, 'square'); noise(t + 0.6, 0.06, 2500, 2, 0.3); },
  hit() { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.05, 1400, 900, 0.18, 'triangle'); },
  head() { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.08, 2200, 1500, 0.22, 'triangle'); noise(t, 0.06, 600, 1, 0.3); },
  ric(dist) { if (!ctx) return; const t = ctx.currentTime; const a = att(dist); tone(t, 0.18, 3000 + Math.random() * 2000, 900, 0.08 * a, 'sine'); noise(t, 0.05, 3000, 3, 0.15 * a); },
  hurt() { if (!ctx) return; const t = ctx.currentTime; noise(t, 0.12, 300, 1, 0.6, 'lowpass'); tone(t, 0.15, 160, 70, 0.4, 'sine'); },
  armor() { if (!ctx) return; const t = ctx.currentTime; noise(t, 0.08, 3500, 4, 0.35); },
  step(soft, snow) { if (!ctx) return; const t = ctx.currentTime; noise(t, soft ? 0.05 : 0.08, snow ? 900 : 400, snow ? 0.7 : 1.4, soft ? 0.05 : 0.13, snow ? 'bandpass' : 'lowpass'); },
  shout(dist, pan, hi) { if (!ctx) return; const t = ctx.currentTime; const a = att(dist); const f = hi ? 330 : 240; tone(t, 0.22, f, f * 0.8, 0.12 * a, 'sawtooth'); tone(t + 0.18, 0.25, f * 1.2, f * 0.7, 0.1 * a, 'sawtooth'); },
  grunt(dist) { if (!ctx) return; const t = ctx.currentTime; const a = att(dist); tone(t, 0.25, 210, 90, 0.18 * a, 'sawtooth'); noise(t, 0.2, 500, 1, 0.12 * a); },
  pickup() { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.08, 660, 880, 0.2, 'triangle'); tone(t + 0.08, 0.12, 990, 1320, 0.2, 'triangle'); },
  beep() { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.06, 1500, 1500, 0.12, 'sine'); },
  done() { if (!ctx) return; const t = ctx.currentTime; [523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.09, 0.18, f, f, 0.18, 'triangle')); },
  fail() { if (!ctx) return; const t = ctx.currentTime; [392, 330, 262].forEach((f, i) => tone(t + i * 0.15, 0.3, f, f * 0.97, 0.2, 'sawtooth')); },
  emp() { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.6, 1200, 60, 0.35, 'sawtooth'); noise(t, 0.5, 2000, 0.5, 0.3); },
  scan() { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.4, 400, 2400, 0.15, 'sine'); },
  siren(p) { if (!ctx) return; const t = ctx.currentTime; tone(t, 0.45, p ? 700 : 520, p ? 520 : 700, 0.12, 'square'); },
  glass() { if (!ctx) return; const t = ctx.currentTime; noise(t, 0.25, 6000, 1, 0.3, 'highpass'); tone(t, 0.2, 2600, 1800, 0.1, 'sine'); },
  thud(dist) { if (!ctx) return; const t = ctx.currentTime; const a = att(dist); tone(t, 0.18, 90, 40, 0.4 * a, 'sine'); noise(t, 0.1, 200, 1, 0.2 * a, 'lowpass'); }
};

// An original moody spy-style loop: walking minor bass, muted guitar stabs, brushed hats.
const bassline = [45, 0, 48, 0, 47, 0, 45, 52, 45, 0, 48, 0, 50, 0, 47, 0];
const stabs = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0];
function mtof(m) { return 440 * Math.pow(2, (m - 69) / 12); }
export function setMusic(on, tense) {
  musicOn = on; audio.tense = !!tense;
  if (!ctx) return;
  if (on && !musicTimer) { step = 0; nextT = ctx.currentTime + 0.1; musicTimer = setInterval(tick, 50); }
  if (!on && musicTimer) { clearInterval(musicTimer); musicTimer = 0; }
}
let nextT = 0;
function tick() {
  if (!ctx || !musicOn) return;
  const bpm = audio.tense ? 132 : 104;
  const dt = 60 / bpm / 4;
  while (nextT < ctx.currentTime + 0.15) {
    const i = step % 16, bar = Math.floor(step / 16) % 4;
    const shift = [0, 0, -2, 3][bar];
    const b = bassline[i];
    if (b) { const t = nextT; tone(t, dt * 1.6, mtof(b - 12 + shift), mtof(b - 12 + shift) * 0.98, 0.5, 'triangle', mus); }
    if (stabs[i]) { const t = nextT; const r = 57 + shift; [r, r + 3, r + 7, r + 10].forEach(n => tone(t, 0.12, mtof(n), mtof(n), 0.06, 'square', mus)); }
    if (i % 2 === 0) noise(nextT, 0.03, 8000, 1, i % 4 === 0 ? 0.06 : 0.03, 'highpass', mus);
    if (audio.tense && i % 4 === 0) noise(nextT, 0.08, 120, 1, 0.3, 'lowpass', mus);
    nextT += dt; step++;
  }
}

// ---- ambience: a looping wind bed, rain hiss or harbour water, shaped by the gusts
let amb = null;
export function setAmbience(kind) {
  if (!ctx) return;
  if (amb) { amb.nodes.forEach(n => { try { n.stop ? n.stop() : 0; } catch (e) { } try { n.disconnect(); } catch (e) { } }); amb = null; }
  if (!kind) return;
  const nodes = [], bed = ctx.createGain(); bed.gain.value = 0.0001; bed.connect(sfx); nodes.push(bed);
  const loop = (freq, q, type, gain) => {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true; s.playbackRate.value = 0.7 + Math.random() * 0.3;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.value = gain; s.connect(f); f.connect(g); g.connect(bed); s.start(); nodes.push(s, f, g); return { f, g };
  };
  const wind = loop(kind === 'snow' ? 480 : 300, kind === 'snow' ? 3.5 : 1.2, 'bandpass', kind === 'snow' ? 0.55 : 0.25);
  const low = loop(140, 0.7, 'lowpass', 0.35);
  const hiss = kind === 'rain' ? loop(5200, 0.4, 'highpass', 0.22) : null;
  bed.gain.setTargetAtTime(kind === 'fireflies' ? 0.18 : 0.5, ctx.currentTime, 1.5);
  amb = { kind, nodes, wind, low, hiss, nextEvt: ctx.currentTime + 6 };
}
export function updateAmbience(gust, indoor) {
  if (!ctx || !amb) return; const t = ctx.currentTime;
  const k = amb.kind === 'snow' ? 1 : 0.6;
  amb.wind.f.frequency.setTargetAtTime((amb.kind === 'snow' ? 420 : 260) + gust * 700 * k, t, 0.4);
  amb.wind.g.gain.setTargetAtTime((amb.kind === 'snow' ? 0.35 : 0.15) + gust * 0.9 * k, t, 0.4);
  if (amb.hiss) amb.hiss.g.gain.setTargetAtTime(0.18 + gust * 0.12, t, 0.5);
  if (t > amb.nextEvt) {
    amb.nextEvt = t + 9 + Math.random() * 14;
    if (amb.kind === 'rain') {
      if (Math.random() < 0.35) { tone(t, 2.6, 82, 80, 0.06, 'sawtooth'); tone(t, 2.6, 123, 121, 0.03, 'triangle'); } // far-off ship horn
      else { for (let i = 0; i < 4; i++) tone(t + i * 0.14, 0.2, 900 + Math.random() * 500, 600, 0.015, 'triangle'); noise(t, 0.4, 1200, 3, 0.03); } // chains knocking
    } else if (amb.kind === 'fireflies') {
      amb.nextEvt = t + 2 + Math.random() * 3; // crickets in the hedges
      for (let i = 0; i < 6; i++) tone(t + i * 0.07, 0.04, 4200 + Math.random() * 300, 4100, 0.012, 'sine');
    } else if (amb.kind === 'dust') {
      noise(t, 1.8, 900, 4, 0.06); tone(t, 1.2, 380, 300, 0.008, 'sine'); // a dry gust over the rock
    } else {
      tone(t, 1.6, 700, 520, 0.012, 'sine'); noise(t, 1.4, 1800, 6, 0.05); // a moan of wind through the mast
    }
  }
}

// ---- spoken callouts on the guards' radios: a click, a burst of static and a short line
const lines = {
  spot: ['Contact!', 'Over there!', 'Intruder!', 'I see him!', 'Hostile on site!'],
  search: ['Did you hear that?', 'Checking it out.', 'Something moved.', 'Who is there?'],
  body: ['Man down!', 'We have a body here!', 'Someone took him out!'],
  cover: ['Taking cover!', 'Covering!', 'Pinned down!'],
  lost: ['Lost him.', 'All clear, keep looking.', 'He is gone. Stay sharp.']
};
let lastSay = 0;
export function callout(kind, dist, officer) {
  if (!ctx || dist > 32) return; const now = performance.now(); if (now - lastSay < 3500) return; lastSay = now;
  const t = ctx.currentTime, a = att(dist);
  tone(t, 0.03, 2400, 2400, 0.05 * a, 'square'); noise(t + 0.03, 0.18, 2200, 1.5, 0.07 * a);
  const list = lines[kind] || lines.spot, txt = list[Math.floor(Math.random() * list.length)];
  try {
    if (!window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(txt); u.rate = 1.1; u.pitch = officer ? 0.55 : 0.8; u.volume = Math.min(1, audio.vol * (0.4 + a));
    const vs = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)); if (vs.length) u.voice = vs[Math.floor(dist * 7) % vs.length];
    setTimeout(() => { speechSynthesis.cancel(); speechSynthesis.speak(u); }, 120);
  } catch (e) { }
}
