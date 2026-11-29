// Prueft die beiden HTML-Seiten (Praesentation und Arbeitsliste) in einer DOM-Umgebung mit allen Blockarten.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');

let JSDOM = null;
try { ({ JSDOM } = require('jsdom')); } catch (e) { /* ohne jsdom werden die Tests uebersprungen */ }
const skip = JSDOM ? false : 'jsdom nicht installiert (npm install --prefix tests/js)';
const PREVIEW = path.join(__dirname, '..', '..', 'windows', 'MathNotes.App', 'Assets', 'preview');

async function load(file) {
  const dom = await JSDOM.fromFile(path.join(PREVIEW, file), { runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true });
  const errors = [];
  dom.window.addEventListener('error', e => errors.push(e.message));
  await new Promise(r => dom.window.addEventListener('load', r));
  return { w: dom.window, doc: dom.window.document, errors };
}
const P = (o) => Object.assign({ scale: 1, bold: false, italic: false, underline: false }, o || {});
const FIG = JSON.stringify({ v: 1, prims: [{ t: 'circle', cx: 50, cy: 50, r: 30 }, { t: 'rect', x: 10, y: 100, w: 80, h: 40, rot: 0 }] });

test('Praesentation zeigt alle Blockarten, versteckt Unfertiges und meldet Fehler sichtbar', { skip }, async () => {
  const { w, doc, errors } = await load('lecture.html');
  w.setLecture({ scale: 1, rows: [
    { blocks: [{ kind: 'text', align: 'left', content: 'Wir betrachten', pending: false, props: P({ bold: true, italic: true, underline: true, scale: 1.3 }) },
               { kind: 'formula', align: 'right', content: '\\int_0^1 x^2\\,dx=\\frac13', pending: false, props: P() }] },
    { blocks: [{ kind: 'graph', align: 'center', content: 'z = \\sin x \\cos y', pending: false, props: P({ xmin: -3, xmax: 3, ymin: -3, ymax: 3, az: 40 }) }] },
    { blocks: [{ kind: 'graph', align: 'left', content: 'F(x,y)=(-y,x)', pending: false, props: P() },
               { kind: 'figure', align: 'right', content: FIG, pending: false, props: P() }] },
    { blocks: [{ kind: 'image', align: 'center', src: 'https://mathnotes.media/bild%201.png', wfrac: 0.4, ratio: 0.6, content: '', pending: false, props: P(), data: {} },
               { kind: 'solid', align: 'right', wfrac: 0.25, ratio: 1, content: '', pending: false, props: P(), data: { type: 'cylinder', az: 30, el: 25 } }] },
    { blocks: [{ kind: 'formula', align: 'left', content: '', pending: true, props: P() }] },
    { blocks: [{ kind: 'formula', align: 'left', content: '\\frac{', pending: false, props: P() }] },
  ] });
  const q = (s) => doc.querySelectorAll(s).length;
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(q('.row'), 5, 'Zeile mit nur unfertigem Inhalt darf nicht erscheinen');
  const text = doc.querySelector('.block.text');
  assert.strictEqual(text.textContent, 'Wir betrachten');
  assert.strictEqual(text.style.fontWeight, '700'); assert.strictEqual(text.style.fontStyle, 'italic');
  assert.strictEqual(text.style.textDecoration, 'underline');
  assert.ok(parseFloat(text.style.fontSize) > 1.0, 'Groesse 130 % wirkt');
  assert.ok(q('.block.formula .katex') >= 1);
  assert.strictEqual(q('.block.graph svg'), 2);                                  // Flaeche und Vektorfeld
  assert.strictEqual(q('.block.figure svg circle') + q('.block.figure svg rect'), 2);
  assert.strictEqual(q('.block.image img'), 1);
  assert.strictEqual(doc.querySelector('.block.image img').getAttribute('src'), 'https://mathnotes.media/bild%201.png');
  assert.ok(doc.querySelector('.block.image').style.width.startsWith('36.8'), 'Breite = 40 % von 92 vw');
  assert.strictEqual(q('.block.solid svg'), 1);
  assert.strictEqual(q('.pending'), 0);
  assert.strictEqual(q('.err'), 1, 'kaputtes LaTeX: sichtbare Fehlermeldung statt Absturz');
  assert.ok(doc.querySelector('.row.mixed'), 'gemischte Ausrichtung nutzt drei Zellen');
  // zweimal rendern ersetzt statt zu verdoppeln
  w.setLecture({ scale: 2, rows: [{ blocks: [{ kind: 'text', align: 'center', content: 'neu', pending: false, props: P() }] }] });
  assert.strictEqual(q('.row'), 1); assert.strictEqual(doc.querySelector('.block.text').textContent, 'neu');
  w.setLecture({ scale: 1, rows: [] });
  assert.strictEqual(q('.row'), 0);
  w.close();
});

test('Praesentation: fehlendes Bild zeigt Hinweis, ungueltige Daten stuerzen nicht ab', { skip }, async () => {
  const { w, doc, errors } = await load('lecture.html');
  w.setLecture({ scale: 1, rows: [{ blocks: [
    { kind: 'image', align: 'left', src: 'file:///gibt/es/nicht.png', wfrac: 0.3, ratio: 1, content: '', pending: false, props: P(), data: {} },
    { kind: 'solid', align: 'left', wfrac: 0.2, ratio: 1, content: '', pending: false, props: P(), data: { type: 'dodekaeder' } },
    { kind: 'figure', align: 'left', content: '{"v":1,"prims":[]}', pending: false, props: P() },
    { kind: 'graph', align: 'left', content: 'x^2+y^2=1', pending: false, props: P() },
  ] }] });
  assert.deepStrictEqual(errors, []);
  assert.ok(doc.querySelectorAll('.err').length >= 3, 'Koerper, Figur und Graph melden ihren Fehler sichtbar');
  w.close();
});

test('Arbeitsliste: Eintraege aller Arten, Auswahl, Entwurf und Beschriftung', { skip }, async () => {
  const { w, doc, errors } = await load('preview.html');
  const items = [
    { id: 1, n: 1, kind: 'formula', latex: 'x^2', state: 'erkannt (ungeprueft)', selected: false, align: 'left', props: P() },
    { id: 2, n: 2, kind: 'text', latex: 'Hallo', state: 'von dir korrigiert', selected: true, align: 'center', props: P({ bold: true }) },
    { id: 3, n: 3, kind: 'graph', latex: 'z = x^2 + y^2', state: 'erkannt (ungeprueft)', selected: false, align: 'center', props: P() },
    { id: 4, n: 4, kind: 'figure', latex: FIG, state: 'erkannt (ungeprueft)', selected: false, align: 'right', props: P() },
    { id: 5, n: 5, kind: 'formula', latex: '', state: 'wartet auf Erkennung', selected: false, align: 'left', props: P() },
  ];
  w.renderAll(items);
  const q = (s) => doc.querySelectorAll(s).length;
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(q('.item'), 5);
  assert.strictEqual(q('.item.sel'), 1);
  const metas = [...doc.querySelectorAll('.meta')].map(e => e.textContent);
  assert.ok(metas[0].startsWith('Formel 1') && metas[1].startsWith('Text 2') && metas[2].startsWith('Graph 3') && metas[3].startsWith('Figur 4'), metas.join(' | '));
  assert.ok(metas[0].includes('links') && metas[1].includes('Mitte') && metas[3].includes('rechts'));
  assert.ok(q('.katex') >= 1); assert.strictEqual(q('.item svg') >= 2, true);
  assert.ok(doc.querySelectorAll('.item')[1].textContent.includes('Hallo'));
  assert.ok(doc.querySelectorAll('.item')[4].textContent.includes('noch kein Inhalt'));
  // Klick meldet die Id an die App
  let got = null;
  w.chrome = { webview: { postMessage: (m) => { got = m; } } };
  doc.querySelectorAll('.item')[2].dispatchEvent(new w.Event('click'));
  assert.strictEqual(got, '3');
  w.close();
});
