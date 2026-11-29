const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const S = require(path.join(__dirname, '..', '..', 'windows', 'MathNotes.App', 'Assets', 'preview', 'solids.js'));

const lines = (prims) => prims.filter(p => p.k === 'line');
const count = (prims, hidden) => lines(prims).filter(l => !!l.hidden === hidden).length;
const noBad = (s) => assert.ok(!/NaN|Infinity|undefined/.test(s), s.slice(0, 80));

test('Wuerfel und Quader: 12 Kanten, bei jeder schraegen Ansicht 9 sichtbar und 3 verdeckt', () => {
  for (const type of ['cube', 'cuboid']) {
    for (const az of [20, 30, 45, 60, 110, 160, 200, 250, 300, 340]) {
      for (const el of [15, 25, 45, 70]) {
        const p = S.build({ type, az, el });
        assert.strictEqual(lines(p).length, 12, `${type} ${az}/${el}`);
        assert.strictEqual(count(p, false), 9, `${type} ${az}/${el} sichtbar`);
        assert.strictEqual(count(p, true), 3, `${type} ${az}/${el} verdeckt`);
      }
    }
  }
});

test('Pyramide und Prisma: Kantenzahl stimmt (8 bzw. 9), Mindestens eine Kante verdeckt', () => {
  for (const az of [20, 70, 130, 200, 310]) {
    const py = S.build({ type: 'pyramid', az, el: 30 });
    assert.strictEqual(lines(py).length, 8);
    assert.ok(count(py, true) >= 1 && count(py, true) <= 4, 'Pyramide verdeckt ' + count(py, true));
    const pr = S.build({ type: 'prism', az, el: 30 });
    assert.strictEqual(lines(pr).length, 9);
    assert.ok(count(pr, true) >= 1 && count(pr, true) <= 4, 'Prisma verdeckt ' + count(pr, true));
  }
});

test('Rotationskoerper: Zylinder, Kegel und Kugel', () => {
  const cyl = S.build({ type: 'cylinder', az: 10, el: 30 });
  assert.strictEqual(lines(cyl).length, 2);
  assert.strictEqual(cyl.filter(p => p.k === 'arc' && p.hidden).length, 1);        // hintere Haelfte des Bodens gestrichelt
  assert.strictEqual(cyl.filter(p => p.k === 'ellipse').length, 1);                 // Deckel
  const cone = S.build({ type: 'cone', el: 25 });
  assert.strictEqual(lines(cone).length, 2);                                          // zwei Mantellinien
  const steep = S.build({ type: 'cone', el: 85 });                                    // steil von oben: nur Grundkreis
  assert.strictEqual(lines(steep).length, 0);
  const sph = S.build({ type: 'sphere', el: 35 });
  assert.strictEqual(sph.filter(p => p.k === 'ball').length, 1);
  assert.strictEqual(sph.filter(p => p.k === 'arc').length, 2);
});

test('Drehen der Ansicht aendert die Zeichnung, Zylinder bleibt um die Achse gleich', () => {
  assert.notStrictEqual(S.solidSvg({ type: 'cube', az: 30 }), S.solidSvg({ type: 'cube', az: 75 }));
  assert.strictEqual(S.solidSvg({ type: 'cylinder', az: 30 }), S.solidSvg({ type: 'cylinder', az: 140 }));
  assert.notStrictEqual(S.solidSvg({ type: 'sphere', el: 20 }), S.solidSvg({ type: 'sphere', el: 60 }));
});

test('SVG und TikZ sind vollstaendig, auch bei extremen Winkeln', () => {
  for (const type of S.TYPES) {
    for (const [az, el] of [[30, 25], [0, 5], [359, 85], [-45, 0], [720, 200]]) {      // el wird auf 5..85 begrenzt
      const svg = S.solidSvg({ type, az, el });
      assert.ok(svg.startsWith('<svg') && svg.endsWith('</svg>'), type);
      noBad(svg);
      const tikz = S.solidTikz({ type, az, el });
      assert.ok(tikz.includes('\\begin{tikzpicture}') && tikz.includes('\\end{tikzpicture}'));
      noBad(tikz);
    }
  }
  assert.ok(S.solidSvg({ type: 'cube' }).includes('stroke-dasharray'));
  assert.ok(S.solidTikz({ type: 'cube' }).includes('dashed'));
  assert.ok(S.solidTikz({ type: 'sphere' }).includes('ball color'));
  assert.ok(S.solidTikz({ type: 'cylinder' }).includes('ellipse'));
});

test('Unbekannter Koerper wird gemeldet', () => {
  assert.throws(() => S.build({ type: 'dodekaeder' }), /Unbekannter Koerper/);
  assert.strictEqual(S.build({}).length, S.build({ type: 'cube' }).length);          // Standard: Wuerfel
});
