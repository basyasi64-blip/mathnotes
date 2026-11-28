const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const S = require(path.join(__dirname, '..', '..', 'windows', 'MathNotes.App', 'Assets', 'preview', 'shapes.js'));

// Zufall mit festem Startwert, damit die Tests reproduzierbar sind
function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296); }
const jit = (r, a) => (r() * 2 - 1) * a;

// Strich entlang eines Streckenzugs, mit Handzittern und leicht ungenau geschlossen
function walk(vertices, closed, seed, noise, perEdge = 25, round = 0) {
  const r = rng(seed), pts = [], n = vertices.length, m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = vertices[i], b = vertices[(i + 1) % n];
    for (let k = 0; k < perEdge; k++) {
      const t = k / perEdge;
      pts.push([a[0] + (b[0] - a[0]) * t + jit(r, noise), a[1] + (b[1] - a[1]) * t + jit(r, noise), 0.5, pts.length * 8]);
    }
  }
  const last = vertices[closed ? 0 : n - 1];
  pts.push([last[0] + jit(r, noise) + (closed ? 3 : 0), last[1] + jit(r, noise) + (closed ? 2 : 0), 0.5, pts.length * 8]);
  return { p: pts };
}
function arc(cx, cy, rx, ry, rotDeg, a0, a1, seed, noiseFrac) {
  const r = rng(seed), pts = [], N = 80, c = Math.cos(rotDeg * Math.PI / 180), s = Math.sin(rotDeg * Math.PI / 180);
  for (let i = 0; i <= N; i++) {
    const a = a0 + (a1 - a0) * i / N, k = 1 + jit(r, noiseFrac);
    const u = rx * k * Math.cos(a), v = ry * k * Math.sin(a);
    pts.push([cx + u * c - v * s, cy + u * s + v * c, 0.5, i * 8]);
  }
  return { p: pts };
}
const rectV = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
function rotate(vs, deg, cx, cy) {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180);
  return vs.map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
}
const one = (stroke) => { const r = S.recognizeFigure([stroke]); assert.ok(r.ok, r.error); assert.strictEqual(r.prims.length, 1); return r.prims[0]; };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} != ${b} (+-${tol})`);

test('Kreis wird erkannt (mehrere Handzittern, leicht offen)', () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const p = one(arc(300, 200, 80, 80, 0, -1.2, -1.2 + 2 * Math.PI * 1.06, seed, 0.035));
    assert.strictEqual(p.t, 'circle', `Seed ${seed}: ${JSON.stringify(p)}`);
    near(p.r, 80, 6, 'Radius'); near(p.cx, 300, 5, 'Mitte x'); near(p.cy, 200, 5, 'Mitte y');
  }
});

test('Ellipse waagerecht und gedreht', () => {
  for (const seed of [11, 12, 13, 14]) {
    const e = one(arc(300, 200, 130, 60, 0, 0.5, 0.5 + 2 * Math.PI * 1.05, seed, 0.03));
    assert.strictEqual(e.t, 'ellipse', JSON.stringify(e));
    near(e.rx, 130, 12, 'rx'); near(e.ry, 60, 8, 'ry'); assert.strictEqual(e.rot, 0);
    const g = one(arc(300, 200, 130, 60, 30, 0.5, 0.5 + 2 * Math.PI * 1.05, seed, 0.03));
    assert.strictEqual(g.t, 'ellipse', JSON.stringify(g));
    near(g.rot, 30, 6, 'Drehung');
  }
});

test('Rechteck: achsenparallel, gedreht, mit abgerundeten Ecken', () => {
  for (const seed of [21, 22, 23, 24, 25]) {
    const r = one(walk(rectV(100, 100, 220, 130), true, seed, 3));
    assert.strictEqual(r.t, 'rect', `Seed ${seed}: ${JSON.stringify(r)}`);
    near(r.w, 220, 14, 'Breite'); near(r.h, 130, 14, 'Hoehe'); assert.strictEqual(r.rot, 0);
    const g = one(walk(rotate(rectV(100, 100, 220, 130), 25, 210, 165), true, seed, 3));
    assert.strictEqual(g.t, 'rect', `gedreht Seed ${seed}: ${JSON.stringify(g)}`);
    near(g.rot, 25, 6, 'Drehung'); near(g.w, 220, 16, 'Breite'); near(g.h, 130, 16, 'Hoehe');
  }
  // abgerundete Ecken
  const rr = (seed) => {
    const w = 220, h = 130, x0 = 100, y0 = 100, k = 14, pts = [], r = rng(seed);
    const edge = (a, b) => { for (let i = 0; i < 24; i++) { const t = i / 24; pts.push([a[0] + (b[0] - a[0]) * t + jit(r, 2), a[1] + (b[1] - a[1]) * t + jit(r, 2), .5, 0]); } };
    const corner = (cx, cy, a0) => { for (let i = 0; i <= 5; i++) { const a = a0 + (Math.PI / 2) * i / 5; pts.push([cx + k * Math.cos(a), cy + k * Math.sin(a), .5, 0]); } };
    edge([x0 + k, y0], [x0 + w - k, y0]); corner(x0 + w - k, y0 + k, -Math.PI / 2);
    edge([x0 + w, y0 + k], [x0 + w, y0 + h - k]); corner(x0 + w - k, y0 + h - k, 0);
    edge([x0 + w - k, y0 + h], [x0 + k, y0 + h]); corner(x0 + k, y0 + h - k, Math.PI / 2);
    edge([x0, y0 + h - k], [x0, y0 + k]); corner(x0 + k, y0 + k, Math.PI);
    pts.push([x0 + k + 2, y0 + 1, .5, 0]);
    return { p: pts };
  };
  for (const seed of [31, 32, 33]) assert.strictEqual(one(rr(seed)).t, 'rect', `abgerundet Seed ${seed}`);
});

test('Quadrat bleibt Rechteck, Dreieck wird Vieleck mit 3 Ecken', () => {
  const q = one(walk(rectV(100, 100, 150, 150), true, 41, 2));
  assert.strictEqual(q.t, 'rect'); near(q.w, q.h, 12, 'Quadrat');
  for (const seed of [51, 52, 53, 54]) {
    const t = one(walk([[200, 80], [330, 280], [70, 270]], true, seed, 3));
    assert.strictEqual(t.t, 'poly', `Seed ${seed}: ${JSON.stringify(t)}`);
    assert.strictEqual(t.pts.length, 3);
    assert.ok(t.closed);
    // jede Ecke liegt nahe an einer der gezeichneten
    for (const v of [[200, 80], [330, 280], [70, 270]]) assert.ok(t.pts.some(p => Math.hypot(p[0] - v[0], p[1] - v[1]) < 22), 'Ecke ' + v);
  }
});

test('Trapez ist ein Viereck, kein Rechteck', () => {
  const t = one(walk([[120, 100], [300, 100], [350, 220], [70, 220]], true, 61, 2));
  assert.strictEqual(t.t, 'poly'); assert.strictEqual(t.pts.length, 4);
});

test('Linie: gerade, schief, waagerecht und senkrecht einrasten', () => {
  const sl = one(walk([[50, 60], [350, 210]], false, 71, 2, 40));
  assert.strictEqual(sl.t, 'line');
  near(sl.x1, 50, 6); near(sl.y1, 60, 6); near(sl.x2, 350, 6); near(sl.y2, 210, 6);
  const h = one(walk([[50, 100], [350, 108]], false, 72, 1.5, 40));           // 1,5 Grad schief
  assert.strictEqual(h.t, 'line'); assert.strictEqual(h.y1, h.y2);
  const v = one(walk([[100, 40], [105, 300]], false, 73, 1.5, 40));
  assert.strictEqual(v.t, 'line'); assert.strictEqual(v.x1, v.x2);
});

test('Offene Kurven und Zickzack bleiben Freihand-Pfad', () => {
  const bogen = one(arc(200, 200, 100, 100, 0, Math.PI, 2 * Math.PI, 81, 0.02));     // Halbkreis
  assert.strictEqual(bogen.t, 'path'); assert.ok(!bogen.closed);
  const zz = one(walk([[50, 100], [100, 40], [150, 100], [200, 40], [250, 100]], false, 82, 2));
  assert.strictEqual(zz.t, 'path');
  assert.ok(zz.pts.length >= 4 && zz.pts.length <= 12, 'vereinfacht, aber Form bleibt: ' + zz.pts.length);
});

test('Punkte und winzige Kritzel werden ignoriert', () => {
  const dot = { p: [[10, 10], [10.5, 10.2], [10.2, 10.6], [10, 10.4]] };
  assert.strictEqual(S.recognizeFigure([dot]).ok, false);
  assert.strictEqual(S.recognizeFigure([]).ok, false);
});

test('Mehrere Striche: Haus aus Rechteck, Dreieck und Tuer; Reihenfolge bleibt', () => {
  const r = S.recognizeFigure([
    walk(rectV(100, 200, 200, 140), true, 91, 2),                       // Wand
    walk([[90, 200], [200, 110], [310, 200]], false, 92, 2, 25),        // Dach: offener Streckenzug -> Pfad
    walk(rectV(170, 270, 50, 70), true, 93, 1.5),                       // Tuer
  ]);
  assert.ok(r.ok);
  assert.deepStrictEqual(r.prims.map(p => p.t), ['rect', 'path', 'rect']);
});

test('Ausgabe: SVG und TikZ werden aus dem Ergebnis erzeugt', () => {
  const rec = S.recognizeFigure([arc(300, 200, 80, 80, 0, 0, 2 * Math.PI * 1.05, 5, 0.03), walk(rectV(100, 100, 200, 100), true, 6, 2)]);
  const svg = S.figureSvg(rec.content);
  assert.ok(svg.startsWith('<svg') && svg.includes('<circle') && svg.includes('<rect') && !/NaN|undefined/.test(svg));
  const tikz = S.figureToTikz(rec.content);
  assert.ok(tikz.includes('\\begin{tikzpicture}') && tikz.includes('circle (') && tikz.includes('rectangle'));
  assert.ok(!/NaN|undefined/.test(tikz));
  assert.throws(() => S.figureSvg('{"v":1,"prims":[]}'), /Keine Figur/);
});
