import * as THREE from 'three';
// Procedural canvas textures, made once and shared.
const cache = {};
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function rnd(a, b) { return a + Math.random() * (b - a); }
function speckle(g, w, h, n, cols, size = 2) {
  for (let i = 0; i < n; i++) { g.fillStyle = cols[i % cols.length]; const s = rnd(0.5, size); g.globalAlpha = rnd(0.05, 0.25); g.fillRect(rnd(0, w), rnd(0, h), s, s); }
  g.globalAlpha = 1;
}
function blotch(g, w, h, n, col, r0, r1, a = 0.08) {
  for (let i = 0; i < n; i++) {
    const x = rnd(0, w), y = rnd(0, h), r = rnd(r0, r1);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalAlpha = a; g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  g.globalAlpha = 1;
}
function make(name, w, h, draw, rep = [1, 1], srgb = true) {
  if (cache[name]) return cache[name];
  const [c, g] = canvas(w, h); draw(g, w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping; t.repeat.set(rep[0], rep[1]); // mirrored repeats hide tile seams
  t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  cache[name] = t; return t;
}
export const tex = {
  grime: (base, key) => make('grime' + key, 256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(90,60,35,0)'); gr.addColorStop(0.65, 'rgba(110,75,45,0.25)'); gr.addColorStop(1, 'rgba(90,60,35,0.7)'); g.fillStyle = gr; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) { const x = rnd(0, w), y = rnd(0, h * 0.6), l = rnd(20, 90); const sg = g.createLinearGradient(x, y, x, y + l); sg.addColorStop(0, 'rgba(120,60,25,0.35)'); sg.addColorStop(1, 'rgba(120,60,25,0)'); g.fillStyle = sg; g.fillRect(x, y, rnd(1, 3), l); }
    blotch(g, w, h, 30, 'rgba(80,55,35,1)', 6, 30, 0.25); speckle(g, w, h, 1500, ['#3a2a1a', '#d8c8a8'], 2);
  }, [1, 1], true),
  sand: () => make('sand', 512, 512, (g, w, h) => {
    g.fillStyle = '#c9a678'; g.fillRect(0, 0, w, h);
    blotch(g, w, h, 70, '#a8845a', 20, 90, 0.2); blotch(g, w, h, 50, '#e2c49a', 20, 80, 0.22);
    speckle(g, w, h, 7000, ['#7a5f40', '#f0dcb8', '#9a7b55'], 2.2);
    g.strokeStyle = 'rgba(120,90,55,.16)'; g.lineWidth = 2;
    for (let i = 0; i < 18; i++) { g.beginPath(); let y = rnd(0, h); g.moveTo(0, y); for (let x = 0; x <= w; x += 32) g.lineTo(x, y + Math.sin(x * 0.03 + i) * 8); g.stroke(); }
  }),
  grass: () => make('grass', 512, 512, (g, w, h) => {
    g.fillStyle = '#3f5a2c'; g.fillRect(0, 0, w, h);
    blotch(g, w, h, 80, '#2c4220', 20, 80, 0.25); blotch(g, w, h, 60, '#5d7a3a', 20, 70, 0.22);
    for (let i = 0; i < 9000; i++) { const x = rnd(0, w), y = rnd(0, h), l = rnd(3, 8); g.strokeStyle = ['#56763a', '#2f4722', '#6b8a45', '#3b5428'][i % 4]; g.globalAlpha = rnd(0.25, 0.6); g.lineWidth = 1; g.beginPath(); g.moveTo(x, y); g.lineTo(x + rnd(-1.5, 1.5), y - l); g.stroke(); }
    g.globalAlpha = 1;
  }),
  paving: () => make('paving', 512, 512, (g, w, h) => {
    g.fillStyle = '#b9ab95'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 64) for (let x = (y / 64 % 2) * 32; x < w; x += 64) { const v = rnd(-12, 12); g.fillStyle = `rgb(${172 + v},${160 + v},${140 + v})`; g.fillRect(x + 2, y + 2, 60, 60); }
    speckle(g, w, h, 5000, ['#6d6252', '#e4d9c4'], 2); blotch(g, w, h, 40, '#5f6a40', 6, 30, 0.15);
  }),
  snow: () => make('snow', 512, 512, (g, w, h) => {
    g.fillStyle = '#e9eef4'; g.fillRect(0, 0, w, h);
    blotch(g, w, h, 60, '#c9d4e2', 20, 90, 0.18); blotch(g, w, h, 40, '#ffffff', 20, 70, 0.3);
    speckle(g, w, h, 4000, ['#ffffff', '#b8c6d8'], 2);
    g.strokeStyle = 'rgba(150,170,195,.18)'; g.lineWidth = 3;
    for (let i = 0; i < 14; i++) { g.beginPath(); let x = rnd(0, w), y = rnd(0, h); g.moveTo(x, y); for (let k = 0; k < 6; k++) { x += rnd(-40, 40); y += rnd(10, 40); g.lineTo(x, y); } g.stroke(); }
  }),
  concrete: () => make('concrete', 512, 512, (g, w, h) => {
    g.fillStyle = '#8d9196'; g.fillRect(0, 0, w, h);
    blotch(g, w, h, 70, '#5d6268', 10, 70, 0.15); blotch(g, w, h, 40, '#b5b8bc', 10, 60, 0.12);
    speckle(g, w, h, 6000, ['#3d4247', '#c8cbcf'], 2.5);
    g.strokeStyle = 'rgba(40,44,50,.35)'; g.lineWidth = 2;
    for (let y = 0; y < h; y += 128) { g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
    for (let x = 0; x < w; x += 256) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, h); g.stroke(); }
  }),
  metal: () => make('metal', 256, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, w, 0);
    for (let i = 0; i <= 16; i++) gr.addColorStop(i / 16, i % 2 ? '#9aa3ad' : '#c6ced6');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    blotch(g, w, h, 30, '#6b5640', 6, 30, 0.12); speckle(g, w, h, 1500, ['#555', '#ddd'], 1.5);
  }),
  ribs: () => make('ribs', 256, 256, (g, w, h) => {
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 16) { const gr = g.createLinearGradient(x, 0, x + 16, 0); gr.addColorStop(0, '#9a9a9a'); gr.addColorStop(0.3, '#ffffff'); gr.addColorStop(0.7, '#d8d8d8'); gr.addColorStop(1, '#808080'); g.fillStyle = gr; g.fillRect(x, 0, 16, h); }
    blotch(g, w, h, 25, '#5a3b22', 5, 30, 0.25); speckle(g, w, h, 1200, ['#444', '#fff'], 1.5);
  }),
  container: () => make('container', 256, 256, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 21) { const gr = g.createLinearGradient(x, 0, x + 21, 0); gr.addColorStop(0, '#b9b9b9'); gr.addColorStop(0.18, '#f4f4f4'); gr.addColorStop(0.5, '#ffffff'); gr.addColorStop(0.62, '#dcdcdc'); gr.addColorStop(0.82, '#c9c9c9'); gr.addColorStop(1, '#a8a8a8'); g.fillStyle = gr; g.fillRect(x, 8, 21, h - 16); }
    g.fillStyle = '#9a9a9a'; g.fillRect(0, 0, w, 8); g.fillRect(0, h - 8, w, 8);
    for (let i = 0; i < 10; i++) { const x = rnd(0, w), y = rnd(0, 30), l = rnd(30, 120); const gr = g.createLinearGradient(0, y, 0, y + l); gr.addColorStop(0, 'rgba(110,55,25,.35)'); gr.addColorStop(1, 'rgba(110,55,25,0)'); g.fillStyle = gr; g.fillRect(x, y, rnd(1.5, 4), l); }
    blotch(g, w, h, 8, 'rgba(0,0,0,1)', 10, 40, 0.05);
    // road grime splashed up the bottom, rust on the corner posts and a few dents catching dirt
    const bg = g.createLinearGradient(0, h * 0.7, 0, h); bg.addColorStop(0, 'rgba(60,45,30,0)'); bg.addColorStop(1, 'rgba(60,45,30,.45)'); g.fillStyle = bg; g.fillRect(0, h * 0.7, w, h * 0.3);
    for (const x of [0, w - 10]) { const rg = g.createLinearGradient(x, 0, x + 10, 0); rg.addColorStop(0, 'rgba(120,58,22,.45)'); rg.addColorStop(1, 'rgba(120,58,22,0)'); g.fillStyle = rg; g.fillRect(x, 0, 10, h); }
    for (let i = 0; i < 14; i++) { const x = rnd(0, w), y = rnd(h * 0.2, h * 0.9); g.fillStyle = 'rgba(70,40,20,.18)'; g.beginPath(); g.ellipse(x, y, rnd(3, 10), rnd(2, 6), rnd(0, 3), 0, Math.PI * 2); g.fill(); }
    speckle(g, w, h, 900, ['#5a3a1e', '#2a2018'], 1.6);
  }),
  glow: (hex, name) => make('glow' + name, 64, 64, (g, w, h) => {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, hex); gr.addColorStop(0.25, hex.replace(/,1\)$/, ',.45)')); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  }),
  asphalt: () => make('asphalt', 512, 512, (g, w, h) => {
    g.fillStyle = '#2a2e33'; g.fillRect(0, 0, w, h);
    speckle(g, w, h, 9000, ['#50565d', '#15181b', '#6b7178'], 2.2);
    blotch(g, w, h, 30, '#0d0f12', 30, 110, 0.25);
    g.strokeStyle = 'rgba(230,190,60,.7)'; g.lineWidth = 8; g.setLineDash([60, 40]);
    g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke(); g.setLineDash([]);
  }),
  wood: () => make('wood', 256, 256, (g, w, h) => {
    g.fillStyle = '#8a6438'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 2) { g.fillStyle = `rgba(${60 + Math.random() * 40},${35 + Math.random() * 20},15,${0.15 + Math.random() * 0.2})`; g.fillRect(0, y, w, 1); }
    g.fillStyle = 'rgba(40,25,10,.6)'; for (let y = 0; y < h; y += 64) g.fillRect(0, y, w, 3);
    g.strokeStyle = 'rgba(40,25,10,.7)'; g.lineWidth = 10; g.strokeRect(5, 5, w - 10, h - 10);
    g.beginPath(); g.moveTo(8, 8); g.lineTo(w - 8, h - 8); g.stroke();
  }),
  fabric: (hex, name) => make('fab' + name, 128, 128, (g, w, h) => {
    g.fillStyle = hex; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 2) { g.fillStyle = 'rgba(0,0,0,.06)'; g.fillRect(0, y, w, 1); }
    for (let x = 0; x < w; x += 2) { g.fillStyle = 'rgba(255,255,255,.04)'; g.fillRect(x, 0, 1, h); }
    blotch(g, w, h, 12, 'rgba(0,0,0,1)', 6, 20, 0.06);
    // soft creases and seams so cloth reads as cloth
    for (let i = 0; i < 9; i++) { const x = rnd(0, w), y = rnd(0, h), l = rnd(14, 40), a = rnd(-0.5, 0.5); const gr = g.createLinearGradient(x, y, x + 6, y); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, 'rgba(0,0,0,.16)'); gr.addColorStop(1, 'rgba(255,255,255,.06)'); g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = gr; g.fillRect(0, 0, 6, l); g.restore(); }
    g.strokeStyle = 'rgba(0,0,0,.18)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.stroke(); g.setLineDash([]);
  }, [2, 2]),
  skin: (hex, name) => make('skin' + name, 128, 128, (g, w, h) => {
    g.fillStyle = hex; g.fillRect(0, 0, w, h);
    g.globalAlpha = 0.35; speckle(g, w, h, 500, ['rgba(120,60,40,1)', 'rgba(255,230,210,1)'], 1.0); g.globalAlpha = 1;
    blotch(g, w, h, 6, 'rgba(190,80,70,1)', 10, 26, 0.04);
  }),
  bark: () => make('bark', 128, 256, (g, w, h) => {
    g.fillStyle = '#4a3527'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(20,12,8,${rnd(0.3, 0.6)})`; g.lineWidth = rnd(1, 3); const x = rnd(0, w); g.beginPath(); g.moveTo(x, 0); g.bezierCurveTo(x + rnd(-8, 8), h / 3, x + rnd(-8, 8), h * 2 / 3, x, h); g.stroke(); }
  }),
  rock: () => make('rock', 256, 256, (g, w, h) => {
    g.fillStyle = '#6f7378'; g.fillRect(0, 0, w, h);
    blotch(g, w, h, 50, '#3a3e44', 10, 50, 0.25); blotch(g, w, h, 30, '#a9adb2', 8, 30, 0.2);
    speckle(g, w, h, 3000, ['#222', '#ccc'], 2);
  }),
  water: () => make('water', 256, 256, (g, w, h) => {
    g.fillStyle = '#0b1a24'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 300; i++) { g.strokeStyle = `rgba(120,170,200,${rnd(0.05, 0.2)})`; g.lineWidth = 1; const x = rnd(0, w), y = rnd(0, h), l = rnd(6, 24); g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + l / 2, y - 2, x + l, y); g.stroke(); }
  }),
  screen: (lines, name, col = '#38d1c4') => make('scr' + name, 256, 160, (g, w, h) => {
    g.fillStyle = '#04121a'; g.fillRect(0, 0, w, h);
    g.fillStyle = col; g.font = '600 16px monospace';
    lines.forEach((l, i) => g.fillText(l, 12, 26 + i * 22));
    for (let y = 0; y < h; y += 3) { g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, y, w, 1); }
  }),
  sign: (text, bg, fg, name) => make('sign' + name, 256, 96, (g, w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = fg; g.font = '700 40px Oswald, Impact, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2 + 2);
  }),
  sky: (top, mid, bot, name, stars) => make('sky' + name, 64, 512, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, top); gr.addColorStop(0.55, mid); gr.addColorStop(1, bot);
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
    if (stars) speckle(g, w, h * 0.5, 120, ['#fff'], 1.2);
  }, [1, 1])
};
