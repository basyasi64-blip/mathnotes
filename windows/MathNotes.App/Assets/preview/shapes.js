/* MathNotes: Freihand-Figuren erkennen (Linie, Kreis, Ellipse, Rechteck, Dreieck, Vieleck, Freihand),
 * als Vektorgrafik (SVG) darstellen und als TikZ ausgeben. Reine Geometrie, keine KI.
 *   recognizeFigure(strokes)  strokes = [{p:[[x,y,...],...]}, ...]   -> {ok, prims} | {ok:false, error}
 *   figureSvg(content, props) content = JSON-Text {v:1, prims:[...]} -> SVG-String
 *   figureToTikz(content, props)                                    -> TikZ-Code
 * Grenzen: jeder Strich wird einzeln erkannt (ein Kreis aus zwei Halbbogen bleibt Freihand);
 * Vielecke ab 5 Ecken nur bei sauberen Kanten; Pfeile sind (noch) Linien. */
(function (root) {
  'use strict';

  var RAD = Math.PI / 180;
  function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
  function pathLen(pts) { var L = 0, i; for (i = 1; i < pts.length; i++) L += dist(pts[i - 1], pts[i]); return L; }
  function bbox(pts) {
    var b = { minx: Infinity, miny: Infinity, maxx: -Infinity, maxy: -Infinity };
    pts.forEach(function (p) {
      b.minx = Math.min(b.minx, p[0]); b.maxx = Math.max(b.maxx, p[0]);
      b.miny = Math.min(b.miny, p[1]); b.maxy = Math.max(b.maxy, p[1]);
    });
    return b;
  }
  function dedupe(pts, minD) {
    var out = [];
    pts.forEach(function (p) { if (!out.length || dist(out[out.length - 1], p) >= minD) out.push(p); });
    return out;
  }
  function distToSegment(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    var t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  }
  function resample(pts, n) {
    var L = pathLen(pts), step = L / n, out = [pts[0]], acc = 0, i = 1, prev = pts[0];
    while (i < pts.length && out.length < n) {
      var d = dist(prev, pts[i]);
      if (acc + d >= step) {
        var t = (step - acc) / d, q = [prev[0] + t * (pts[i][0] - prev[0]), prev[1] + t * (pts[i][1] - prev[1])];
        out.push(q); prev = q; acc = 0;
      } else { acc += d; prev = pts[i]; i++; }
    }
    return out;
  }
  function rdp(pts, eps) {
    if (pts.length < 3) return pts.slice();
    var a = pts[0], b = pts[pts.length - 1], imax = -1, dmax = 0, i;
    for (i = 1; i < pts.length - 1; i++) {
      var d = distToSegment(pts[i], a, b);
      if (d > dmax) { dmax = d; imax = i; }
    }
    if (dmax <= eps) return [a, b];
    var l = rdp(pts.slice(0, imax + 1), eps), r = rdp(pts.slice(imax), eps);
    return l.slice(0, -1).concat(r);
  }
  // Eckpunkte einer geschlossenen Kurve
  function closedPoly(pts, eps) {
    var k = 0, dm = -1, i;
    for (i = 1; i < pts.length; i++) { var d = dist(pts[0], pts[i]); if (d > dm) { dm = d; k = i; } }
    var l = rdp(pts.slice(0, k + 1), eps), r = rdp(pts.slice(k).concat([pts[0]]), eps);
    var poly = l.slice(0, -1).concat(r.slice(0, -1));
    return poly;
  }
  function polyError(pts, poly) {
    var worst = 0;
    pts.forEach(function (p) {
      var m = Infinity, i;
      for (i = 0; i < poly.length; i++) m = Math.min(m, distToSegment(p, poly[i], poly[(i + 1) % poly.length]));
      worst = Math.max(worst, m);
    });
    return worst;
  }
  function area(poly) {
    var a = 0, i;
    for (i = 0; i < poly.length; i++) { var p = poly[i], q = poly[(i + 1) % poly.length]; a += p[0] * q[1] - q[0] * p[1]; }
    return Math.abs(a) / 2;
  }
  function fitEllipse(pts) {
    var rs = resample(pts, 72), n = rs.length, cx = 0, cy = 0;
    rs.forEach(function (p) { cx += p[0]; cy += p[1]; });
    cx /= n; cy /= n;
    var xx = 0, xy = 0, yy = 0;
    rs.forEach(function (p) { var u = p[0] - cx, v = p[1] - cy; xx += u * u; xy += u * v; yy += v * v; });
    xx /= n; xy /= n; yy /= n;
    var th = 0.5 * Math.atan2(2 * xy, xx - yy);
    var tr = xx + yy, det = xx * yy - xy * xy, disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    var l1 = tr / 2 + disc, l2 = Math.max(tr / 2 - disc, 1e-9);
    var a = Math.sqrt(2 * l1), b = Math.sqrt(2 * l2), c = Math.cos(th), s = Math.sin(th), err = 0;
    rs.forEach(function (p) {
      var u = (p[0] - cx) * c + (p[1] - cy) * s, v = -(p[0] - cx) * s + (p[1] - cy) * c;
      err += Math.abs(Math.sqrt((u / a) * (u / a) + (v / b) * (v / b)) - 1);
    });
    return { cx: cx, cy: cy, a: a, b: b, rot: th / RAD, err: err / n };
  }
  function r1(v) { return Math.round(v * 10) / 10; }
  function simplifyPath(pts, diag) {
    var eps = Math.max(2.5, 0.018 * diag), s = rdp(pts, eps), out = [s[0]], i, minSeg = 3 * eps;
    for (i = 1; i < s.length - 1; i++) if (dist(out[out.length - 1], s[i]) >= minSeg) out.push(s[i]);
    out.push(s[s.length - 1]);
    return out.map(function (p) { return [r1(p[0]), r1(p[1])]; });
  }

  function ellipsePrim(e) {
    var rx = e.a, ry = e.b, rot = e.rot;
    if (rot > 90) rot -= 180; if (rot <= -90) rot += 180;
    if (Math.abs(rot) < 8) rot = 0;
    else if (Math.abs(rot) > 82) { var t = rx; rx = ry; ry = t; rot = 0; }
    if (Math.abs(rx - ry) / Math.max(rx, ry) < 0.12) return { t: 'circle', cx: r1(e.cx), cy: r1(e.cy), r: r1((rx + ry) / 2) };
    return { t: 'ellipse', cx: r1(e.cx), cy: r1(e.cy), rx: r1(rx), ry: r1(ry), rot: r1(rot) };
  }

  function rectPrim(v) {
    function ang(a, b, c) {                       // Winkel bei b in Grad
      var u = [a[0] - b[0], a[1] - b[1]], w = [c[0] - b[0], c[1] - b[1]];
      return Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1]) / (Math.hypot(u[0], u[1]) * Math.hypot(w[0], w[1]) || 1)))) / RAD;
    }
    var ok = true, i;
    for (i = 0; i < 4; i++) { var A = ang(v[(i + 3) % 4], v[i], v[(i + 1) % 4]); if (Math.abs(A - 90) > 22) ok = false; }
    var s0 = dist(v[0], v[1]), s1 = dist(v[1], v[2]), s2 = dist(v[2], v[3]), s3 = dist(v[3], v[0]);
    if (s0 / s2 > 1.5 || s2 / s0 > 1.5 || s1 / s3 > 1.5 || s3 / s1 > 1.5) ok = false;
    if (!ok) return null;
    var cx = (v[0][0] + v[1][0] + v[2][0] + v[3][0]) / 4, cy = (v[0][1] + v[1][1] + v[2][1] + v[3][1]) / 4;
    var w = (s0 + s2) / 2, h = (s1 + s3) / 2;
    var rot = Math.atan2(v[1][1] - v[0][1], v[1][0] - v[0][0]) / RAD;
    while (rot > 45) { rot -= 90; var tmp = w; w = h; h = tmp; }
    while (rot <= -45) { rot += 90; var tmp2 = w; w = h; h = tmp2; }
    if (Math.abs(rot) < 8) {                     // achsenparallel: Ecken einrasten
      var b = bbox(v);
      return { t: 'rect', x: r1(b.minx), y: r1(b.miny), w: r1(b.maxx - b.minx), h: r1(b.maxy - b.miny), rot: 0 };
    }
    return { t: 'rect', x: r1(cx - w / 2), y: r1(cy - h / 2), w: r1(w), h: r1(h), rot: r1(rot) };
  }

  // Endet der Strich ueber dem Anfang hinaus (typisch bei Kreisen), wird der Ueberstand abgeschnitten,
  // sonst verschiebt die doppelt gezeichnete Stelle Mittelpunkt und Masse.
  function trimOverlap(pts) {
    var n = pts.length, from = Math.floor(n * 0.6), best = -1, bd = Infinity, i, per = pathLen(pts);
    for (i = from; i < n; i++) { var d = dist(pts[0], pts[i]); if (d < bd) { bd = d; best = i; } }
    return (best >= 0 && best < n - 1 && bd < 0.1 * per) ? pts.slice(0, best + 1) : pts;
  }

  // eine Strichfolge -> Grundform oder null (Punkt / Kritzel)
  function recognizeStroke(raw) {
    var pts = dedupe(raw.map(function (p) { return [p[0], p[1]]; }), 1.0);
    if (pts.length < 3) return null;
    pts = trimOverlap(pts);
    if (pts.length < 3) return null;
    var bb = bbox(pts), w = bb.maxx - bb.minx, h = bb.maxy - bb.miny, diag = Math.hypot(w, h);
    if (diag < 10) return null;
    var per = pathLen(pts), first = pts[0], last = pts[pts.length - 1], gap = dist(first, last);
    var ar = area(pts) / Math.max(w * h, 1e-9);
    var closed = gap < 0.22 * per && ar > 0.2;

    if (!closed) {
      var chord = gap, maxdev = 0, i;
      for (i = 0; i < pts.length; i++) maxdev = Math.max(maxdev, distToSegment(pts[i], first, last));
      if (chord > 0.5 * diag && maxdev < 0.08 * chord) {            // gerade Linie
        var x1 = first[0], y1 = first[1], x2 = last[0], y2 = last[1];
        if (Math.abs(y2 - y1) < 0.06 * chord) { y1 = y2 = (y1 + y2) / 2; }           // waagerecht einrasten
        else if (Math.abs(x2 - x1) < 0.06 * chord) { x1 = x2 = (x1 + x2) / 2; }      // senkrecht einrasten
        return { t: 'line', x1: r1(x1), y1: r1(y1), x2: r1(x2), y2: r1(y2) };
      }
      return { t: 'path', pts: simplifyPath(pts, diag) };
    }

    var poly = closedPoly(pts, 0.06 * diag), k = poly.length, pe = polyError(pts, poly) / diag, el = fitEllipse(pts);
    if (k === 3 && pe < 0.07) return { t: 'poly', pts: poly.map(function (p) { return [r1(p[0]), r1(p[1])]; }), closed: true };
    if (k === 4 && pe < 0.07) {
      var rc = rectPrim(poly);
      if (rc) return rc;
      return { t: 'poly', pts: poly.map(function (p) { return [r1(p[0]), r1(p[1])]; }), closed: true };
    }
    if (el.err < 0.10) {
      if (k >= 5 && k <= 8 && pe < 0.03 && el.err > 0.025) return { t: 'poly', pts: poly.map(function (p) { return [r1(p[0]), r1(p[1])]; }), closed: true };
      return ellipsePrim(el);
    }
    if (k <= 8 && pe < 0.06) return { t: 'poly', pts: poly.map(function (p) { return [r1(p[0]), r1(p[1])]; }), closed: true };
    if (el.err < 0.16) return ellipsePrim(el);
    return { t: 'path', pts: simplifyPath(pts, diag), closed: true };
  }

  function recognizeFigure(strokes) {
    var prims = [];
    (strokes || []).forEach(function (s) {
      var pts = s.p || s.points || [];
      if (pts.length) { var pr = recognizeStroke(pts); if (pr) prims.push(pr); }
    });
    if (!prims.length) return { ok: false, error: 'keine Figur erkannt (zu kurz oder zu klein)' };
    return { ok: true, prims: prims, content: JSON.stringify({ v: 1, prims: prims }) };
  }

  // ---------------------------------------------------------------- Geometrie fuer Ausgabe
  function parse(content) {
    var o = typeof content === 'string' ? JSON.parse(content) : content;
    if (!o || !Array.isArray(o.prims) || !o.prims.length) throw new Error('Keine Figur vorhanden');
    return o.prims;
  }
  function rectCorners(r) {
    var cx = r.x + r.w / 2, cy = r.y + r.h / 2, c = Math.cos((r.rot || 0) * RAD), s = Math.sin((r.rot || 0) * RAD);
    return [[-r.w / 2, -r.h / 2], [r.w / 2, -r.h / 2], [r.w / 2, r.h / 2], [-r.w / 2, r.h / 2]].map(function (q) {
      return [cx + q[0] * c - q[1] * s, cy + q[0] * s + q[1] * c];
    });
  }
  function primPoints(p) {      // Punkte, die die Ausdehnung der Grundform beschreiben
    switch (p.t) {
      case 'line': return [[p.x1, p.y1], [p.x2, p.y2]];
      case 'circle': return [[p.cx - p.r, p.cy - p.r], [p.cx + p.r, p.cy + p.r]];
      case 'ellipse': {
        var c = Math.cos(p.rot * RAD), s = Math.sin(p.rot * RAD);
        var ex = Math.hypot(p.rx * c, p.ry * s), ey = Math.hypot(p.rx * s, p.ry * c);
        return [[p.cx - ex, p.cy - ey], [p.cx + ex, p.cy + ey]];
      }
      case 'rect': return rectCorners(p);
      default: return p.pts;
    }
  }
  function extent(prims) {
    var all = [];
    prims.forEach(function (p) { all = all.concat(primPoints(p)); });
    return bbox(all);
  }

  function figureSvg(content) {
    var prims = parse(content), b = extent(prims), w = Math.max(b.maxx - b.minx, 1), h = Math.max(b.maxy - b.miny, 1);
    var dim = Math.max(w, h), pad = 0.1 * dim, sw = Math.max(dim / 55, 1.2), out = [];
    out.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + r1(b.minx - pad) + ' ' + r1(b.miny - pad) + ' ' + r1(w + 2 * pad) + ' ' + r1(h + 2 * pad) +
      '" fill="none" stroke="#111" stroke-width="' + r1(sw) + '" stroke-linecap="round" stroke-linejoin="round">');
    prims.forEach(function (p) {
      switch (p.t) {
        case 'line': out.push('<line x1="' + p.x1 + '" y1="' + p.y1 + '" x2="' + p.x2 + '" y2="' + p.y2 + '"/>'); break;
        case 'circle': out.push('<circle cx="' + p.cx + '" cy="' + p.cy + '" r="' + p.r + '"/>'); break;
        case 'ellipse': out.push('<ellipse cx="' + p.cx + '" cy="' + p.cy + '" rx="' + p.rx + '" ry="' + p.ry + '" transform="rotate(' + p.rot + ' ' + p.cx + ' ' + p.cy + ')"/>'); break;
        case 'rect': out.push('<rect x="' + p.x + '" y="' + p.y + '" width="' + p.w + '" height="' + p.h + '" transform="rotate(' + (p.rot || 0) + ' ' + (p.x + p.w / 2) + ' ' + (p.y + p.h / 2) + ')"/>'); break;
        default:
          out.push('<' + (p.closed ? 'polygon' : 'polyline') + ' points="' + p.pts.map(function (q) { return q[0] + ',' + q[1]; }).join(' ') + '"/>');
      }
    });
    out.push('</svg>');
    return out.join('');
  }

  function figureToTikz(content) {
    var prims = parse(content), b = extent(prims), dim = Math.max(b.maxx - b.minx, b.maxy - b.miny, 1), s = 6 / dim;   // groesste Seite = 6 cm
    function X(x) { return r3((x - b.minx) * s); }
    function Y(y) { return r3((b.maxy - y) * s); }
    function r3(v) { return String(Math.round(v * 1000) / 1000); }
    function C(x, y) { return '(' + X(x) + ',' + Y(y) + ')'; }
    var L = ['% benoetigt: \\usepackage{tikz}', '\\begin{tikzpicture}[line width=0.8pt, line cap=round, line join=round]'];
    prims.forEach(function (p) {
      switch (p.t) {
        case 'line': L.push('\\draw ' + C(p.x1, p.y1) + ' -- ' + C(p.x2, p.y2) + ';'); break;
        case 'circle': L.push('\\draw ' + C(p.cx, p.cy) + ' circle (' + r3(p.r * s) + ');'); break;
        case 'ellipse': L.push('\\draw[rotate around={' + r3(-p.rot) + ':' + C(p.cx, p.cy) + '}] ' + C(p.cx, p.cy) + ' ellipse (' + r3(p.rx * s) + ' and ' + r3(p.ry * s) + ');'); break;
        case 'rect':
          if (!p.rot) L.push('\\draw ' + C(p.x, p.y + p.h) + ' rectangle ' + C(p.x + p.w, p.y) + ';');
          else L.push('\\draw ' + rectCorners(p).map(function (q) { return C(q[0], q[1]); }).join(' -- ') + ' -- cycle;');
          break;
        default:
          L.push('\\draw ' + p.pts.map(function (q) { return C(q[0], q[1]); }).join(' -- ') + (p.closed ? ' -- cycle;' : ';'));
      }
    });
    L.push('\\end{tikzpicture}');
    return L.join('\n');
  }

  var api = { recognizeStroke: recognizeStroke, recognizeFigure: recognizeFigure, figureSvg: figureSvg, figureToTikz: figureToTikz };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.MathShapes = api;
    root.renderFigure = function (el, content) {
      try { el.innerHTML = figureSvg(content); }
      catch (e) { el.innerHTML = '<div class="err">Figur-Fehler: ' + String(e.message).replace(/</g, '&lt;') + '</div>'; }
    };
    root.figureRecognizeResult = function (strokes) {
      try { return recognizeFigure(strokes); } catch (e) { return { ok: false, error: e.message }; }
    };
    root.figureTikzResult = function (content) {
      try { return { ok: true, text: figureToTikz(content) }; } catch (e) { return { ok: false, error: e.message }; }
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
