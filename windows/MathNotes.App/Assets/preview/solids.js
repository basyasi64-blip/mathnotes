/* MathNotes: geometrische Koerper (Wuerfel, Quader, Pyramide, Prisma, Zylinder, Kegel, Kugel) als SVG und TikZ.
 *   solidSvg({type, az, el})  -> SVG-String        solidTikz({type, az, el}) -> TikZ-Code
 * Orthogonale Projektion; verdeckte Kanten gestrichelt. Blickrichtung wie in plot.js (Az/El in Grad, Standard 30/25).
 * Koerper sind frei drehbar um die senkrechte Achse (Az) und kippbar (El 5..85). */
(function (root) {
  'use strict';
  var RAD = Math.PI / 180, S = 200;

  function view(props) {
    var az = (typeof props.az === 'number' ? props.az : 30) * RAD;
    var el = Math.min(85, Math.max(5, typeof props.el === 'number' ? props.el : 25)) * RAD;
    var V = { ca: Math.cos(az), sa: Math.sin(az), ce: Math.cos(el), se: Math.sin(el) };
    V.toViewer = [-V.sa * V.ce, -V.ca * V.ce, V.se];
    return V;
  }
  function proj(V, p) { var y1 = p[0] * V.sa + p[1] * V.ca; return [p[0] * V.ca - p[1] * V.sa, p[2] * V.ce + y1 * V.se]; }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

  // ---------------------------------------------------------------- Vielflaechner (konvex)
  function polyhedron(V, verts, faces) {
    var center = [0, 0, 0], prims = [], edges = {}, lines = [];
    verts.forEach(function (v) { center = [center[0] + v[0], center[1] + v[1], center[2] + v[2]]; });
    center = center.map(function (c) { return c / verts.length; });
    faces.forEach(function (f) {
      var pts = f.map(function (i) { return verts[i]; });
      var n = cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])), cen = [0, 0, 0];
      pts.forEach(function (p) { cen = [cen[0] + p[0], cen[1] + p[1], cen[2] + p[2]]; });
      cen = cen.map(function (c) { return c / pts.length; });
      if (dot(n, sub(cen, center)) < 0) n = [-n[0], -n[1], -n[2]];       // Normale nach aussen
      var front = dot(n, V.toViewer) > 1e-9;
      if (front) prims.push({ k: 'poly', pts: f.map(function (i) { return proj(V, verts[i]); }), fill: true });
      for (var k = 0; k < f.length; k++) {
        var a = f[k], b = f[(k + 1) % f.length], key = Math.min(a, b) + '-' + Math.max(a, b);
        if (!edges[key]) edges[key] = { a: a, b: b, front: false };
        if (front) edges[key].front = true;
      }
    });
    Object.keys(edges).forEach(function (key) {
      var e = edges[key];
      lines.push({ k: 'line', a: proj(V, verts[e.a]), b: proj(V, verts[e.b]), hidden: !e.front });
    });
    lines.sort(function (p, q) { return (q.hidden ? 1 : 0) - (p.hidden ? 1 : 0); });        // verdeckte zuerst
    return prims.concat(lines);
  }
  function boxFaces() {            // Quader: Eckpunkte 0..7 (x,y,z jeweils +-), Flaechen als Kreise
    var faces = [], axis, s, i, j, verts = [];
    function idx(a, b, c) { return (a > 0 ? 4 : 0) + (b > 0 ? 2 : 0) + (c > 0 ? 1 : 0); }
    for (axis = 0; axis < 3; axis++) for (s = -1; s <= 1; s += 2) {
      i = (axis + 1) % 3; j = (axis + 2) % 3;
      var cyc = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(function (q) { var c = [0, 0, 0]; c[axis] = s; c[i] = q[0]; c[j] = q[1]; return idx(c[0], c[1], c[2]); });
      faces.push(cyc);
    }
    return faces;
  }
  function boxVerts(a, b, c) {
    var v = [], x, y, z;
    for (x = -1; x <= 1; x += 2) for (y = -1; y <= 1; y += 2) for (z = -1; z <= 1; z += 2) v.push([x * a / 2, y * b / 2, z * c / 2]);
    return v;
  }

  // ---------------------------------------------------------------- Rotationskoerper (analytisch)
  function ellipseArcs(prims, V, vb, r, thetaR) {
    var q = r * V.se, tr = thetaR / RAD;
    prims.push({ k: 'arc', c: [0, vb], rx: r, ry: q, a0: 180 - tr, a1: 360 + tr, hidden: false });
    prims.push({ k: 'arc', c: [0, vb], rx: r, ry: q, a0: tr, a1: 180 - tr, hidden: true });
  }
  function arcPoints(c, rx, ry, a0, a1, n) {
    var pts = [], i;
    for (i = 0; i <= n; i++) { var a = (a0 + (a1 - a0) * i / n) * RAD; pts.push([c[0] + rx * Math.cos(a), c[1] + ry * Math.sin(a)]); }
    return pts;
  }

  function build(props) {
    var V = view(props), type = props.type || 'cube', prims = [], r = 0.5, hh = 0.5, vt = hh * V.ce, vb = -hh * V.ce, q = r * V.se, i;
    switch (type) {
      case 'cube': return polyhedron(V, boxVerts(1, 1, 1), boxFaces());
      case 'cuboid': return polyhedron(V, boxVerts(1.6, 1, 0.8), boxFaces());
      case 'pyramid': {
        var vs = [[-.5, -.5, -.5], [.5, -.5, -.5], [.5, .5, -.5], [-.5, .5, -.5], [0, 0, .5]];
        return polyhedron(V, vs, [[0, 1, 2, 3], [0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]]);
      }
      case 'prism': {
        var T = [[-.55, -.4], [.55, -.4], [0, .5]], pv = [], f = [[0, 1, 2], [3, 4, 5]];
        T.forEach(function (t) { pv.push([t[0], -.7, t[1]]); });
        T.forEach(function (t) { pv.push([t[0], .7, t[1]]); });
        for (i = 0; i < 3; i++) f.push([i, (i + 1) % 3, 3 + (i + 1) % 3, 3 + i]);
        return polyhedron(V, pv, f);
      }
      case 'cylinder': {
        prims.push({ k: 'poly', pts: [[-r, vt], [r, vt], [r, vb], [-r, vb]], fill: true });
        prims.push({ k: 'poly', pts: arcPoints([0, vb], r, q, 180, 360, 24), fill: true });
        prims.push({ k: 'ellipse', c: [0, vt], rx: r, ry: q, fill: true });
        ellipseArcs(prims, V, vb, r, 0);
        prims.push({ k: 'line', a: [-r, vt], b: [-r, vb], hidden: false });
        prims.push({ k: 'line', a: [r, vt], b: [r, vb], hidden: false });
        return prims;
      }
      case 'cone': {
        var s0 = q / (vt - vb);                       // sin(theta) der Beruehrpunkte
        if (s0 < 0.999) {
          var th = Math.asin(s0), tx = r * Math.cos(th), ty = vb + q * s0;
          var body = [[0, vt], [-tx, ty]].concat(arcPoints([0, vb], r, q, 180 - th / RAD, 360 + th / RAD, 28).slice(1, -1), [[tx, ty]]);
          prims.push({ k: 'poly', pts: body, fill: true });
          ellipseArcs(prims, V, vb, r, th);
          prims.push({ k: 'line', a: [0, vt], b: [-tx, ty], hidden: false });
          prims.push({ k: 'line', a: [0, vt], b: [tx, ty], hidden: false });
        } else {
          prims.push({ k: 'ellipse', c: [0, vb], rx: r, ry: q, fill: true });
        }
        return prims;
      }
      case 'sphere':
        prims.push({ k: 'ball', c: [0, 0], r: r });
        prims.push({ k: 'arc', c: [0, 0], rx: r, ry: q, a0: 180, a1: 360, hidden: false });
        prims.push({ k: 'arc', c: [0, 0], rx: r, ry: q, a0: 0, a1: 180, hidden: true });
        return prims;
      default:
        throw new Error('Unbekannter Koerper: ' + type);
    }
  }

  // ---------------------------------------------------------------- Ausgabe
  function extent(prims) {
    var b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    function add(x, y) { b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); }
    prims.forEach(function (p) {
      if (p.k === 'line') { add(p.a[0], p.a[1]); add(p.b[0], p.b[1]); }
      else if (p.k === 'poly') p.pts.forEach(function (q) { add(q[0], q[1]); });
      else if (p.k === 'ball') { add(p.c[0] - p.r, p.c[1] - p.r); add(p.c[0] + p.r, p.c[1] + p.r); }
      else { add(p.c[0] - p.rx, p.c[1] - p.ry); add(p.c[0] + p.rx, p.c[1] + p.ry); }
    });
    return b;
  }
  function f1(v) { return Math.round(v * 100) / 100; }

  function solidSvg(props) {
    props = props || {};
    var prims = build(props), b = extent(prims), pad = 0.08, w = b.x1 - b.x0 + 2 * pad, h = b.y1 - b.y0 + 2 * pad;
    function X(x) { return f1((x - b.x0 + pad) * S); }
    function Y(y) { return f1((b.y1 - y + pad) * S); }
    var out = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + f1(w * S) + ' ' + f1(h * S) + '" fill="none" stroke="#111" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">',
      '<defs><radialGradient id="sg" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#a9bff0"/></radialGradient></defs>'];
    prims.forEach(function (p) {
      var pts;
      switch (p.k) {
        case 'poly': out.push('<polygon points="' + p.pts.map(function (q) { return X(q[0]) + ',' + Y(q[1]); }).join(' ') + '" fill="#e9efff" stroke="none"/>'); break;
        case 'ball': out.push('<circle cx="' + X(p.c[0]) + '" cy="' + Y(p.c[1]) + '" r="' + f1(p.r * S) + '" fill="url(#sg)"/>'); break;
        case 'ellipse': out.push('<ellipse cx="' + X(p.c[0]) + '" cy="' + Y(p.c[1]) + '" rx="' + f1(p.rx * S) + '" ry="' + f1(p.ry * S) + '"' + (p.fill ? ' fill="#e9efff"' : '') + '/>'); break;
        case 'arc':
          pts = arcPoints(p.c, p.rx, p.ry, p.a0, p.a1, 40);
          out.push('<polyline points="' + pts.map(function (q) { return X(q[0]) + ',' + Y(q[1]); }).join(' ') + '"' + (p.hidden ? ' stroke="#777" stroke-dasharray="9 8"' : '') + '/>');
          break;
        default: out.push('<line x1="' + X(p.a[0]) + '" y1="' + Y(p.a[1]) + '" x2="' + X(p.b[0]) + '" y2="' + Y(p.b[1]) + '"' + (p.hidden ? ' stroke="#777" stroke-dasharray="9 8"' : '') + '/>');
      }
    });
    out.push('</svg>');
    return out.join('');
  }

  function solidTikz(props) {
    props = props || {};
    var prims = build(props), b = extent(prims), s = 4 / Math.max(b.x1 - b.x0, b.y1 - b.y0, 1e-6);
    function X(x) { return f1((x - b.x0) * s * 100) / 100; }
    function Y(y) { return f1((y - b.y0) * s * 100) / 100; }
    function C(p) { return '(' + X(p[0]) + ',' + Y(p[1]) + ')'; }
    var L = ['% benoetigt: \\usepackage{tikz}', '\\begin{tikzpicture}[line cap=round, line join=round]'];
    prims.forEach(function (p) {
      var dash = p.hidden ? '[dashed, gray]' : '';
      switch (p.k) {
        case 'poly': L.push('\\fill[blue!8] ' + p.pts.map(C).join(' -- ') + ' -- cycle;'); break;
        case 'ball': L.push('\\shade[ball color=blue!30] ' + C(p.c) + ' circle (' + f1(p.r * s * 100) / 100 + ');'); break;
        case 'ellipse': L.push('\\' + (p.fill ? 'filldraw[fill=blue!8]' : 'draw') + ' ' + C(p.c) + ' ellipse (' + f1(p.rx * s * 100) / 100 + ' and ' + f1(p.ry * s * 100) / 100 + ');'); break;
        case 'arc': {
          var st = [p.c[0] + p.rx * Math.cos(p.a0 * RAD), p.c[1] + p.ry * Math.sin(p.a0 * RAD)];
          L.push('\\draw' + dash + ' ' + C(st) + ' arc[start angle=' + f1(p.a0) + ', end angle=' + f1(p.a1) + ', x radius=' + f1(p.rx * s * 100) / 100 + ', y radius=' + f1(p.ry * s * 100) / 100 + '];');
          break;
        }
        default: L.push('\\draw' + dash + ' ' + C(p.a) + ' -- ' + C(p.b) + ';');
      }
    });
    L.push('\\end{tikzpicture}');
    return L.join('\n');
  }

  var TYPES = ['cube', 'cuboid', 'pyramid', 'prism', 'cylinder', 'cone', 'sphere'];
  var api = { solidSvg: solidSvg, solidTikz: solidTikz, build: build, TYPES: TYPES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.MathSolids = api;
    root.renderSolid = function (el, props) {
      try { el.innerHTML = solidSvg(props || {}); }
      catch (e) { el.innerHTML = '<div class="err">Koerper-Fehler: ' + String(e.message).replace(/</g, '&lt;') + '</div>'; }
    };
    root.solidSvgResult = function (props) {
      try {
        var svg = solidSvg(props || {}), m = svg.match(/viewBox="0 0 ([0-9.]+) ([0-9.]+)"/);
        return { ok: true, svg: svg, w: m ? parseFloat(m[1]) : 1, h: m ? parseFloat(m[2]) : 1 };
      } catch (e) { return { ok: false, error: e.message }; }
    };
    root.solidTikzResult = function (props) { try { return { ok: true, text: solidTikz(props || {}) }; } catch (e) { return { ok: false, error: e.message }; } };
  }
})(typeof window !== 'undefined' ? window : globalThis);
