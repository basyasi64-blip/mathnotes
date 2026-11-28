/* MathNotes: Funktionsgraphen aus LaTeX-Ausdruecken.
 *   MathPlot.parseFunctions("f(x)=x^2, g(x)=\\sin x")  -> [{name, ast}]
 *   MathPlot.graphSvg(text, props)                      -> SVG-String (wirft Error bei ungueltigem Ausdruck)
 *   MathPlot.graphToTikz(text, props)                   -> pgfplots/TikZ-Code (wirft Error)
 * props: {xmin,xmax,ymin,ymax} (null/fehlend = automatisch)
 * Gleicher Parser fuer Anzeige und TikZ, damit beide dasselbe meinen. */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- Tokenizer
  function tokenize(src) {
    var t = [], i = 0, n = src.length, j, c;
    while (i < n) {
      c = src[i];
      if (/\s/.test(c) || c === '~') { i++; continue; }
      if (c === '\u2212') { t.push({ k: 'op', v: '-' }); i++; continue; }
      if (c === '\\') {
        j = i + 1;
        if (j < n && /[A-Za-z]/.test(src[j])) {
          while (j < n && /[A-Za-z]/.test(src[j])) j++;
          var name = src.slice(i + 1, j);
          i = j;
          if (name === 'left' || name === 'right' || name === 'displaystyle' || name === 'limits') {
            if (src[i] === '.') i++;
            continue;
          }
          if (name === 'vec' || name === 'mathbf' || name === 'boldsymbol' || name === 'bm' || name === 'overrightarrow') continue;
          if (name === 'begin' || name === 'end') {          // \begin{pmatrix} ... \end{pmatrix}
            while (i < n && /\s/.test(src[i])) i++;
            var env = '';
            if (src[i] === '{') { j = src.indexOf('}', i); env = src.slice(i + 1, j < 0 ? n : j); i = j < 0 ? n : j + 1; }
            if (name === 'begin' && env === 'array') {      // Spaltenangabe {c} ueberspringen
              while (i < n && /\s/.test(src[i])) i++;
              if (src[i] === '{') { j = src.indexOf('}', i); i = j < 0 ? n : j + 1; }
            }
            t.push({ k: 'cmd', v: name, env: env });
            continue;
          }
          if (name === 'cdot' || name === 'times') { t.push({ k: 'op', v: '*' }); continue; }
          if (name === 'div') { t.push({ k: 'op', v: '/' }); continue; }
          t.push({ k: 'cmd', v: name });
          continue;
        }
        var d = src[j] || '';
        if (d === '\\') { t.push({ k: 'op', v: ';' }); i = j + 1; continue; }   // Zeilenumbruch trennt Funktionen
        if (d === '|') { t.push({ k: 'op', v: '|' }); i = j + 1; continue; }
        i = j + 1;                                                              // \, \; \! \  \{ \} ...
        continue;
      }
      if (/[0-9.]/.test(c)) {
        j = i;
        while (j < n && /[0-9.]/.test(src[j])) j++;
        var s = src.slice(i, j);
        if (s !== '.') t.push({ k: 'num', v: parseFloat(s) });
        i = j;
        continue;
      }
      if (/[A-Za-z]/.test(c)) { t.push({ k: 'id', v: c }); i++; continue; }
      if ('+-*/^_(){}[]|=,;&'.indexOf(c) >= 0) { t.push({ k: 'op', v: c }); i++; continue; }
      throw new Error('Unbekanntes Zeichen: ' + c);
    }
    return t;
  }

  // ---------------------------------------------------------------- Parser
  var FUNCS = ['sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
    'sinh', 'cosh', 'tanh', 'exp', 'ln', 'log', 'lg'];
  var INVERSE = { sin: 'arcsin', cos: 'arccos', tan: 'arctan' };

  function Parser(toks) { this.t = toks; this.i = 0; this.abs = 0; }
  Parser.prototype.peek = function () { return this.t[this.i]; };
  Parser.prototype.isOp = function (v) { var k = this.t[this.i]; return !!k && k.k === 'op' && k.v === v; };
  Parser.prototype.expect = function (v) {
    if (!this.isOp(v)) throw new Error("'" + v + "' erwartet");
    this.i++;
  };
  Parser.prototype.parseExpr = function () {
    var a = this.parseTerm();
    while (this.isOp('+') || this.isOp('-')) {
      var op = this.t[this.i++].v;
      a = { t: 'bin', op: op, a: a, b: this.parseTerm() };
    }
    return a;
  };
  Parser.prototype.startsFactor = function () {
    var k = this.peek();
    if (!k) return false;
    if (k.k === 'num' || k.k === 'id' || k.k === 'cmd') return true;
    if (k.k === 'op') return k.v === '(' || k.v === '{' || k.v === '[' || (k.v === '|' && this.abs === 0);
    return false;
  };
  Parser.prototype.parseTerm = function () {
    var a = this.parseUnary();
    for (;;) {
      if (this.isOp('*') || this.isOp('/')) {
        var op = this.t[this.i++].v;
        a = { t: 'bin', op: op, a: a, b: this.parseUnary() };
      } else if (this.startsFactor()) {
        a = { t: 'bin', op: '*', a: a, b: this.parsePower() };   // implizite Multiplikation: 2x, (x+1)(x-1)
      } else break;
    }
    return a;
  };
  Parser.prototype.parseUnary = function () {
    if (this.isOp('-')) { this.i++; return { t: 'neg', a: this.parseUnary() }; }
    if (this.isOp('+')) { this.i++; return this.parseUnary(); }
    return this.parsePower();
  };
  Parser.prototype.parsePower = function () {
    var base = this.parsePrimary();
    if (this.isOp('^')) { this.i++; return { t: 'pow', a: base, b: this.parseExponent() }; }
    return base;
  };
  Parser.prototype.parseExponent = function () {
    if (this.isOp('{')) return this.parseGroup();
    if (this.isOp('-')) { this.i++; return { t: 'neg', a: this.parseExponent() }; }
    if (this.isOp('+')) { this.i++; return this.parseExponent(); }
    var k = this.peek();
    if (k && k.k === 'num') { this.i++; return { t: 'num', v: k.v }; }
    return this.parsePrimary();
  };
  Parser.prototype.parseGroup = function () {
    this.expect('{');
    var e = this.parseExpr();
    this.expect('}');
    return e;
  };
  Parser.prototype.readNameGroup = function () {
    this.expect('{');
    var s = '';
    while (this.peek() && this.peek().k === 'id') s += this.t[this.i++].v;
    this.expect('}');
    return s;
  };
  Parser.prototype.parseFnArg = function () {
    if (this.isOp('(')) { this.i++; var e = this.parseExpr(); this.expect(')'); return e; }
    if (this.isOp('{')) return this.parseGroup();
    var first = this.peek();
    if (first && first.k === 'num') {          // \sin 2x  ->  sin(2x)
      var a = this.parsePower();
      for (;;) {
        var k = this.peek();
        if (k && (k.k === 'id' || (k.k === 'cmd' && k.v === 'pi') || (k.k === 'op' && k.v === '('))) {
          a = { t: 'bin', op: '*', a: a, b: this.parsePower() };
        } else break;
      }
      return a;
    }
    return this.parsePower();                  // \sin x, \sin x^2
  };
  Parser.prototype.parseFunction = function (name) {
    var pexp = null, base = null;
    if (this.isOp('^')) { this.i++; pexp = this.parseExponent(); }
    if (this.isOp('_')) { this.i++; base = this.isOp('{') ? this.parseGroup() : this.parseExponent(); }
    var arg = this.parseFnArg();
    var node;
    if (name === 'log' && base) node = { t: 'logb', a: arg, b: base };
    else node = { t: 'fn', n: name === 'lg' ? 'log' : name, a: arg };
    if (pexp) {
      if (pexp.t === 'neg' && pexp.a.t === 'num' && pexp.a.v === 1 && INVERSE[name]) node = { t: 'fn', n: INVERSE[name], a: arg };
      else node = { t: 'pow', a: node, b: pexp };
    }
    return node;
  };
  Parser.prototype.parsePrimary = function () {
    var k = this.t[this.i++];
    if (!k) throw new Error('Ausdruck ist unvollstaendig');
    if (k.k === 'num') return { t: 'num', v: k.v };
    if (k.k === 'id') {
      if (k.v === 'x' || k.v === 'y' || k.v === 'z' || k.v === 't') return { t: 'var', n: k.v };
      if (k.v === 'e') return { t: 'const', n: 'e' };
      throw new Error('Unbekannte Variable "' + k.v + '" (erlaubt: x, y, z, t)');
    }
    if (k.k === 'op') {
      if (k.v === '(' || k.v === '[') {
        var e = this.parseExpr();
        this.expect(k.v === '(' ? ')' : ']');
        return e;
      }
      if (k.v === '{') { var g = this.parseExpr(); this.expect('}'); return g; }
      if (k.v === '|') {
        this.abs++;
        var inner = this.parseExpr();
        this.expect('|');
        this.abs--;
        return { t: 'abs', a: inner };
      }
      throw new Error("Unerwartetes Zeichen '" + k.v + "'");
    }
    var c = k.v;
    if (c === 'pi') return { t: 'const', n: 'pi' };
    if (c === 'frac' || c === 'dfrac' || c === 'tfrac') {
      var num = this.parseGroup(), den = this.parseGroup();
      return { t: 'bin', op: '/', a: num, b: den };
    }
    if (c === 'sqrt') {
      var n = null;
      if (this.isOp('[')) { this.i++; n = this.parseExpr(); this.expect(']'); }
      var arg = this.isOp('{') ? this.parseGroup() : this.parsePrimary();
      return { t: 'root', a: arg, n: n };
    }
    if (c === 'mathrm' || c === 'operatorname' || c === 'text' || c === 'mathit') {
      var nm = this.readNameGroup();
      if (nm === 'e') return { t: 'const', n: 'e' };
      if (FUNCS.indexOf(nm) >= 0) return this.parseFunction(nm);
      throw new Error('Unbekannter Name ' + nm);
    }
    if (FUNCS.indexOf(c) >= 0) return this.parseFunction(c);
    throw new Error('Unbekannter Befehl \\' + c);
  };

  function lhsName(toks) {
    var s = toks.filter(function (t) { return !(t.k === 'op' && (t.v === '{' || t.v === '}')); })
      .map(function (t) { return t.v; }).join('');
    if (/^[A-Za-z]$/.test(s) && s !== 'x') return s;
    if (/^[A-Za-z]\([xyzt](,[xyzt])*\)$/.test(s)) return s;
    throw new Error('Nur Funktionen wie y = f(x), z = f(x,y) oder r(t) = (..) werden gezeichnet');
  }

  function isOpener(tk) {
    return (tk.k === 'op' && (tk.v === '(' || tk.v === '{' || tk.v === '[')) || (tk.k === 'cmd' && (tk.v === 'begin' || tk.v === 'langle'));
  }
  function isCloser(tk) {
    return (tk.k === 'op' && (tk.v === ')' || tk.v === '}' || tk.v === ']')) || (tk.k === 'cmd' && (tk.v === 'end' || tk.v === 'rangle'));
  }

  function splitTop(toks, isSep) {
    var parts = [], cur = [], depth = 0;
    toks.forEach(function (tk) {
      if (isOpener(tk)) depth++;
      else if (isCloser(tk)) depth--;
      if (depth === 0 && tk.k === 'op' && isSep(tk.v)) { parts.push(cur); cur = []; return; }
      cur.push(tk);
    });
    parts.push(cur);
    return parts;
  }

  // Vektorschreibweisen: (a, b), <a, b>, \begin{pmatrix} a \\ b \end{pmatrix}; sonst null (Skalar)
  function splitVector(body) {
    if (body.length < 2) return null;
    var first = body[0], last = body[body.length - 1], inner, d, k;
    if (first.k === 'cmd' && first.v === 'begin' && last.k === 'cmd' && last.v === 'end') {
      return splitTop(body.slice(1, -1), function (v) { return v === ';' || v === '&'; });
    }
    if (first.k === 'cmd' && first.v === 'langle' && last.k === 'cmd' && last.v === 'rangle') {
      return splitTop(body.slice(1, -1), function (v) { return v === ','; });
    }
    if (first.k === 'op' && first.v === '(' && last.k === 'op' && last.v === ')') {
      d = 0;
      for (k = 0; k < body.length; k++) {                 // schliesst die erste Klammer erst am Ende?
        if (isOpener(body[k])) d++;
        else if (isCloser(body[k])) { d--; if (d === 0 && k < body.length - 1) return null; }
      }
      inner = body.slice(1, -1);
      var parts = splitTop(inner, function (v) { return v === ','; });
      if (parts.length > 1) return parts;
      return splitVector(inner);                          // \left( \begin{array}.. \right)
    }
    return null;
  }

  function parseBody(toks) {
    var p = new Parser(toks);
    var ast = p.parseExpr();
    if (p.i < toks.length) throw new Error('Unerwartetes Zeichen im Ausdruck');
    return ast;
  }

  function parseOne(toks) {
    var depth = 0, eq = -1, i;
    for (i = 0; i < toks.length; i++) {
      var tk = toks[i];
      if (isOpener(tk)) depth++;
      else if (isCloser(tk)) depth--;
      else if (tk.k === 'op' && tk.v === '=' && depth === 0) { eq = i; break; }
    }
    var name = null, body = toks;
    if (eq >= 0) { name = lhsName(toks.slice(0, eq)); body = toks.slice(eq + 1); }
    var parts = splitVector(body), comps;
    if (parts) {
      parts = parts.filter(function (q) { return q.length; });
      if (parts.length < 2 || parts.length > 3) throw new Error('Ein Vektor braucht 2 oder 3 Komponenten');
      comps = parts.map(parseBody);
    } else {
      comps = [parseBody(body)];
    }
    return { name: name, ast: comps[0], comps: comps };
  }

  function parseFunctions(src) {
    var toks = tokenize(src);
    var parts = splitTop(toks, function (v) { return v === ';' || v === ','; })
      .filter(function (p) { return p.length; });
    if (!parts.length) throw new Error('Keine Funktion angegeben');
    return parts.map(parseOne);
  }

  // ---------------------------------------------------------------- Auswertung
  var FN = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    cot: function (v) { return 1 / Math.tan(v); }, sec: function (v) { return 1 / Math.cos(v); }, csc: function (v) { return 1 / Math.sin(v); },
    arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
    exp: Math.exp, ln: Math.log, log: Math.log10
  };

  // comp(ast, names): Funktion, die ein Array mit den Variablenwerten (in der Reihenfolge von names) auswertet
  function comp(n, names) {
    var a, b, f;
    switch (n.t) {
      case 'num': var v = n.v; return function () { return v; };
      case 'var':
        var idx = names.indexOf(n.n);
        if (idx < 0) throw new Error('Variable ' + n.n + ' ist hier nicht erlaubt');
        return function (vals) { return vals[idx]; };
      case 'const': var c = n.n === 'pi' ? Math.PI : Math.E; return function () { return c; };
      case 'neg': f = comp(n.a, names); return function (x) { return -f(x); };
      case 'abs': f = comp(n.a, names); return function (x) { return Math.abs(f(x)); };
      case 'fn': f = comp(n.a, names); var g = FN[n.n]; return function (x) { return g(f(x)); };
      case 'logb': a = comp(n.a, names); b = comp(n.b, names); return function (x) { return Math.log(a(x)) / Math.log(b(x)); };
      case 'pow': a = comp(n.a, names); b = comp(n.b, names); return function (x) { return Math.pow(a(x), b(x)); };
      case 'root':
        a = comp(n.a, names);
        if (!n.n) return function (x) { return Math.sqrt(a(x)); };
        b = comp(n.n, names);
        return function (x) {
          var r = a(x), k = b(x);
          if (r < 0 && Number.isInteger(k) && k % 2 !== 0) return -Math.pow(-r, 1 / k);
          return Math.pow(r, 1 / k);
        };
      case 'bin':
        a = comp(n.a, names); b = comp(n.b, names);
        switch (n.op) {
          case '+': return function (x) { return a(x) + b(x); };
          case '-': return function (x) { return a(x) - b(x); };
          case '*': return function (x) { return a(x) * b(x); };
          default: return function (x) { return a(x) / b(x); };
        }
    }
    throw new Error('Interner Fehler: ' + n.t);
  }

  function compile(n) {
    var f = comp(n, ['x']);
    return function (x) { return f([x]); };
  }

  // ---------------------------------------------------------------- Bereiche, Ticks
  function niceStep(span) {
    var raw = span / 8, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p;
    return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
  }
  function clean(v) { return parseFloat(v.toPrecision(10)); }

  function autoY(fs, xmin, xmax) {
    var ys = [], N = 800, i, k;
    for (k = 0; k < fs.length; k++) {
      for (i = 0; i <= N; i++) {
        var y = fs[k].f(xmin + (xmax - xmin) * i / N);
        if (isFinite(y) && Math.abs(y) < 1e6) ys.push(y);
      }
    }
    if (!ys.length) return [-5, 5];
    ys.sort(function (p, q) { return p - q; });
    var lo = Math.min(0, ys[Math.floor(0.02 * (ys.length - 1))]);
    var hi = Math.max(0, ys[Math.ceil(0.98 * (ys.length - 1))]);
    if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
    var pad = 0.1 * (hi - lo);
    return [lo < 0 ? lo - pad : lo, hi > 0 ? hi + pad : hi];
  }

  function ranges(fs, props) {
    props = props || {};
    var xmin = isNum(props.xmin) ? props.xmin : -5, xmax = isNum(props.xmax) ? props.xmax : 5;
    if (xmax <= xmin) { xmin = -5; xmax = 5; }
    var ymin = props.ymin, ymax = props.ymax;
    if (!isNum(ymin) || !isNum(ymax)) {
      var auto = autoY(fs, xmin, xmax);
      if (!isNum(ymin)) ymin = auto[0];
      if (!isNum(ymax)) ymax = auto[1];
    }
    if (ymax <= ymin) { var a2 = autoY(fs, xmin, xmax); ymin = a2[0]; ymax = a2[1]; }
    return { xmin: xmin, xmax: xmax, ymin: clean(ymin), ymax: clean(ymax) };
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }

  function compileAll(text) {
    return parseFunctions(text).map(function (p) { return { name: p.name, ast: p.ast, f: compile(p.ast) }; });
  }

  // ---------------------------------------------------------------- Klassifizierung
  function varsOf(n, set) {
    switch (n.t) {
      case 'var': set[n.n] = 1; break;
      case 'neg': case 'abs': case 'fn': varsOf(n.a, set); break;
      case 'bin': case 'pow': case 'logb': varsOf(n.a, set); varsOf(n.b, set); break;
      case 'root': varsOf(n.a, set); if (n.n) varsOf(n.n, set); break;
    }
  }

  /* Art der Eingabe:
   *   y = f(x)                    graph2d   (Kurve in der Ebene)
   *   z = f(x,y)                  surface   (Flaeche im Raum)
   *   r(t) = (x(t), y(t))         curve2d   (Parameterkurve)    r(t) = (x(t), y(t), z(t))  curve3d
   *   F(x,y) = (P, Q)            field2d   (Vektorfeld)         F(x,y,z) = (P, Q, R)       field3d */
  function analyze(text) {
    var items = parseFunctions(text);
    var types = items.map(function (it) {
      var set = {};
      it.comps.forEach(function (c) { varsOf(c, set); });
      var has = function (v) { return !!set[v]; };
      var n = it.comps.length;
      if (n === 1) {
        if (has('t')) throw new Error('Die Variable t gibt es nur in Vektorfunktionen r(t) = (..)');
        if (has('z')) throw new Error('Die Variable z ist nur in 3D-Vektorfeldern erlaubt');
        return has('y') ? 'surface' : 'graph2d';
      }
      if (n === 2) {
        if (has('t')) {
          if (has('x') || has('y') || has('z')) throw new Error('Bei einer Kurve r(t) ist nur die Variable t erlaubt');
          return 'curve2d';
        }
        if (has('z')) throw new Error('2D-Vektorfeld: nur x und y erlaubt');
        return 'field2d';
      }
      if (has('t')) {
        if (has('x') || has('y') || has('z')) throw new Error('Bei einer Kurve r(t) ist nur die Variable t erlaubt');
        return 'curve3d';
      }
      return 'field3d';
    });
    var type = types[0];
    types.forEach(function (t) { if (t !== type) throw new Error('Alle Funktionen eines Blocks muessen von derselben Art sein'); });
    if ((type === 'surface' || type === 'field2d' || type === 'field3d') && items.length > 1)
      throw new Error('Pro Block ist hier nur eine Funktion moeglich');
    return { type: type, items: items };
  }

  function evalComps(item, names) {
    var fs = item.comps.map(function (c) { return comp(c, names); });
    return function (vals) { return fs.map(function (f) { return f(vals); }); };
  }

  // ---------------------------------------------------------------- Gemeinsames fuer SVG
  var COLORS = ['#1f4fd8', '#d62828', '#2a9d3f', '#9b5de5'];
  var VIRIDIS = [[68, 1, 84], [59, 82, 139], [33, 145, 140], [94, 201, 98], [253, 231, 37]];
  function viridis(h, shade) {          // h in [0,1]
    h = Math.min(1, Math.max(0, h)); shade = shade === undefined ? 1 : shade;
    var f = h * (VIRIDIS.length - 1), i = Math.min(VIRIDIS.length - 2, Math.floor(f)), r = f - i, c = [0, 1, 2].map(function (k) {
      return Math.round((VIRIDIS[i][k] + (VIRIDIS[i + 1][k] - VIRIDIS[i][k]) * r) * shade);
    });
    return 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')';
  }
  function fmt(v) { return String(clean(v)).replace('-', '\u2212'); }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }
  function num3(v) { return String(Math.round(v * 1000) / 1000); }
  function svgOpen(W, H) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" font-family="Segoe UI, sans-serif" font-size="15">' +
      '<rect width="' + W + '" height="' + H + '" fill="#fff"/>';
  }

  // Ebenes Koordinatensystem mit Gitter, Achsen, Pfeilen
  function frame2d(R, W, H) {
    var ml = 44, mr = 24, mt = 24, mb = 36, pw = W - ml - mr, ph = H - mt - mb, out = [], v;
    function px(x) { return ml + (x - R.xmin) / (R.xmax - R.xmin) * pw; }
    function py(y) { return mt + (R.ymax - y) / (R.ymax - R.ymin) * ph; }
    var ax = Math.min(Math.max(0, R.xmin), R.xmax), ay = Math.min(Math.max(0, R.ymin), R.ymax);
    var sx = niceStep(R.xmax - R.xmin), sy = niceStep(R.ymax - R.ymin);
    out.push(svgOpen(W, H));
    out.push('<defs><clipPath id="plotclip"><rect x="' + ml + '" y="' + mt + '" width="' + pw + '" height="' + ph + '"/></clipPath></defs>');
    for (v = Math.ceil(R.xmin / sx) * sx; v <= R.xmax + 1e-9; v += sx) {
      var X = px(v);
      out.push('<line x1="' + X + '" y1="' + mt + '" x2="' + X + '" y2="' + (mt + ph) + '" stroke="#e3e3e3"/>');
      if (Math.abs(v) > 1e-9) out.push('<text x="' + X + '" y="' + (py(ay) + 18) + '" text-anchor="middle" fill="#444">' + fmt(v) + '</text>');
    }
    for (v = Math.ceil(R.ymin / sy) * sy; v <= R.ymax + 1e-9; v += sy) {
      var Y = py(v);
      out.push('<line x1="' + ml + '" y1="' + Y + '" x2="' + (ml + pw) + '" y2="' + Y + '" stroke="#e3e3e3"/>');
      if (Math.abs(v) > 1e-9) out.push('<text x="' + (px(ax) - 8) + '" y="' + (Y + 5) + '" text-anchor="end" fill="#444">' + fmt(v) + '</text>');
    }
    out.push('<line x1="' + ml + '" y1="' + py(ay) + '" x2="' + (ml + pw) + '" y2="' + py(ay) + '" stroke="#111" stroke-width="1.6"/>');
    out.push('<line x1="' + px(ax) + '" y1="' + (mt + ph) + '" x2="' + px(ax) + '" y2="' + mt + '" stroke="#111" stroke-width="1.6"/>');
    out.push('<polygon points="' + (ml + pw + 6) + ',' + py(ay) + ' ' + (ml + pw - 6) + ',' + (py(ay) - 4) + ' ' + (ml + pw - 6) + ',' + (py(ay) + 4) + '" fill="#111"/>');
    out.push('<polygon points="' + px(ax) + ',' + (mt - 6) + ' ' + (px(ax) - 4) + ',' + (mt + 6) + ' ' + (px(ax) + 4) + ',' + (mt + 6) + '" fill="#111"/>');
    out.push('<text x="' + (ml + pw - 4) + '" y="' + (py(ay) - 8) + '" text-anchor="end" font-style="italic">x</text>');
    out.push('<text x="' + (px(ax) + 10) + '" y="' + (mt + 12) + '" font-style="italic">y</text>');
    return { out: out, px: px, py: py, pw: pw, ph: ph };
  }

  // gleiche Massstaebe in x und y (damit Kreise rund und Pfeile richtig geneigt sind)
  function equalize(R, W, H) {
    var pw = W - 68, ph = H - 60;
    var rx = R.xmax - R.xmin, ry = R.ymax - R.ymin;
    var want = rx / pw > ry / ph ? rx / pw : ry / ph;
    var nx = want * pw, ny = want * ph, cx = (R.xmin + R.xmax) / 2, cy = (R.ymin + R.ymax) / 2;
    return { xmin: cx - nx / 2, xmax: cx + nx / 2, ymin: cy - ny / 2, ymax: cy + ny / 2 };
  }
  function boundsOf(points) {
    var b = { xmin: Infinity, xmax: -Infinity, ymin: Infinity, ymax: -Infinity };
    points.forEach(function (p) {
      if (p[0] < b.xmin) b.xmin = p[0]; if (p[0] > b.xmax) b.xmax = p[0];
      if (p[1] < b.ymin) b.ymin = p[1]; if (p[1] > b.ymax) b.ymax = p[1];
    });
    if (!isFinite(b.xmin)) return { xmin: -1, xmax: 1, ymin: -1, ymax: 1 };
    var px = (b.xmax - b.xmin) * 0.1 || 1, py = (b.ymax - b.ymin) * 0.1 || 1;
    return { xmin: b.xmin - px, xmax: b.xmax + px, ymin: b.ymin - py, ymax: b.ymax + py };
  }

  // ---------------------------------------------------------------- 2D: y = f(x)
  function svgGraph2d(spec, props) {
    var fs = spec.items.map(function (p) { return { name: p.name, ast: p.ast, f: compile(p.ast) }; });
    var R = ranges(fs, props), W = 640, H = 480, fr = frame2d(R, W, H), out = fr.out, span = R.ymax - R.ymin, N = 700;
    fs.forEach(function (fn, idx) {
      var d = '', pen = false, i;
      for (i = 0; i <= N; i++) {
        var x = R.xmin + (R.xmax - R.xmin) * i / N, y = fn.f(x);
        var ok = isFinite(y) && y > R.ymin - span && y < R.ymax + span;
        if (ok) { d += (pen ? 'L' : 'M') + fr.px(x).toFixed(1) + ' ' + fr.py(y).toFixed(1) + ' '; pen = true; } else pen = false;
      }
      out.push('<path d="' + d + '" fill="none" stroke="' + COLORS[idx % COLORS.length] + '" stroke-width="2.8" stroke-linejoin="round" clip-path="url(#plotclip)"/>');
    });
    legend(out, fs.map(function (f) { return f.name; }), W, fr);
    out.push('</svg>');
    return out.join('');
  }
  function legend(out, names, W, fr) {
    if (names.length < 2) return;
    names.forEach(function (nm, idx) {
      var y = 24 + 18 + idx * 22;
      out.push('<line x1="' + (W - 24 - 110) + '" y1="' + (y - 5) + '" x2="' + (W - 24 - 84) + '" y2="' + (y - 5) + '" stroke="' + COLORS[idx % COLORS.length] + '" stroke-width="3"/>');
      out.push('<text x="' + (W - 24 - 78) + '" y="' + y + '" fill="#222">' + esc(nm || ('f' + (idx + 1))) + '</text>');
    });
  }

  // ---------------------------------------------------------------- 2D: Parameterkurve r(t)
  function tRange(props) {
    var t0 = isNum(props.xmin) ? props.xmin : 0, t1 = isNum(props.xmax) ? props.xmax : 2 * Math.PI;
    return t1 > t0 ? [t0, t1] : [0, 2 * Math.PI];
  }
  function sampleCurve(item, t0, t1, N) {
    var f = evalComps(item, ['t']), pts = [], i;
    for (i = 0; i <= N; i++) {
      var v = f([t0 + (t1 - t0) * i / N]);
      pts.push(v.every(isFinite) ? v : null);
    }
    return pts;
  }
  function svgCurve2d(spec, props) {
    var tr = tRange(props), N = 600;
    var curves = spec.items.map(function (it) { return sampleCurve(it, tr[0], tr[1], N); });
    var all = [];
    curves.forEach(function (c) { c.forEach(function (p) { if (p) all.push(p); }); });
    var W = 640, H = 480, R = equalize(boundsOf(all), W, H), fr = frame2d(R, W, H), out = fr.out;
    curves.forEach(function (c, idx) {
      var d = '', pen = false;
      c.forEach(function (p) {
        if (p) { d += (pen ? 'L' : 'M') + fr.px(p[0]).toFixed(1) + ' ' + fr.py(p[1]).toFixed(1) + ' '; pen = true; } else pen = false;
      });
      out.push('<path d="' + d + '" fill="none" stroke="' + COLORS[idx % COLORS.length] + '" stroke-width="2.8" stroke-linejoin="round" clip-path="url(#plotclip)"/>');
    });
    legend(out, spec.items.map(function (i) { return i.name; }), W, fr);
    out.push('</svg>');
    return out.join('');
  }

  // ---------------------------------------------------------------- 2D: Vektorfeld F(x,y) = (P, Q)
  function fieldDomain(props) {
    var x0 = isNum(props.xmin) ? props.xmin : -3, x1 = isNum(props.xmax) ? props.xmax : 3;
    var y0 = isNum(props.ymin) ? props.ymin : -3, y1 = isNum(props.ymax) ? props.ymax : 3;
    if (x1 <= x0) { x0 = -3; x1 = 3; }
    if (y1 <= y0) { y0 = -3; y1 = 3; }
    return { xmin: x0, xmax: x1, ymin: y0, ymax: y1 };
  }
  function fieldData2d(item, props) {
    var D = fieldDomain(props), n = 13, f = evalComps(item, ['x', 'y']), pts = [], i, j, maxLen = 0;
    var dx = (D.xmax - D.xmin) / (n - 1), dy = (D.ymax - D.ymin) / (n - 1);
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) {
      var x = D.xmin + i * dx, y = D.ymin + j * dy, v = f([x, y]);
      if (!v.every(isFinite)) continue;
      var m = Math.hypot(v[0], v[1]);
      if (m > maxLen) maxLen = m;
      pts.push({ x: x, y: y, u: v[0], v: v[1], m: m });
    }
    var scale = maxLen > 0 ? 0.85 * Math.min(dx, dy) / maxLen : 1;
    pts.forEach(function (p) { p.su = p.u * scale; p.sv = p.v * scale; });
    return { D: D, pts: pts, maxLen: maxLen, scale: scale };
  }
  function svgField2d(spec, props) {
    var data = fieldData2d(spec.items[0], props), W = 640, H = 480;
    var pad = 0.35 * Math.min(data.D.xmax - data.D.xmin, data.D.ymax - data.D.ymin) / 12;
    var R = equalize({ xmin: data.D.xmin - pad, xmax: data.D.xmax + pad, ymin: data.D.ymin - pad, ymax: data.D.ymax + pad }, W, H);
    var fr = frame2d(R, W, H), out = fr.out;
    data.pts.forEach(function (p) {
      if (p.m < 1e-12) return;
      var x0 = fr.px(p.x), y0 = fr.py(p.y), x1 = fr.px(p.x + p.su), y1 = fr.py(p.y + p.sv);
      var ang = Math.atan2(y1 - y0, x1 - x0), hl = 7, col = viridis(data.maxLen ? p.m / data.maxLen : 0, 0.9);
      out.push('<line x1="' + x0.toFixed(1) + '" y1="' + y0.toFixed(1) + '" x2="' + x1.toFixed(1) + '" y2="' + y1.toFixed(1) + '" stroke="' + col + '" stroke-width="2"/>');
      out.push('<polygon points="' + x1.toFixed(1) + ',' + y1.toFixed(1) + ' ' +
        (x1 - hl * Math.cos(ang - 0.4)).toFixed(1) + ',' + (y1 - hl * Math.sin(ang - 0.4)).toFixed(1) + ' ' +
        (x1 - hl * Math.cos(ang + 0.4)).toFixed(1) + ',' + (y1 - hl * Math.sin(ang + 0.4)).toFixed(1) + '" fill="' + col + '"/>');
    });
    out.push('</svg>');
    return out.join('');
  }

  // ---------------------------------------------------------------- 3D (orthogonale Projektion)
  function makeView(props, hb, W, H) {
    var az = (isNum(props.az) ? props.az : 30) * Math.PI / 180, el = (isNum(props.el) ? props.el : 25) * Math.PI / 180;
    var V = { ca: Math.cos(az), sa: Math.sin(az), ce: Math.cos(el), se: Math.sin(el) };
    function proj(p) {
      var x1 = p[0] * V.ca - p[1] * V.sa, y1 = p[0] * V.sa + p[1] * V.ca;
      return { u: x1, v: p[2] * V.ce + y1 * V.se, d: y1 * V.ce - p[2] * V.se };
    }
    var umin = Infinity, umax = -Infinity, vmin = Infinity, vmax = -Infinity, a, b, c;
    for (a = -1; a <= 1; a += 2) for (b = -1; b <= 1; b += 2) for (c = -1; c <= 1; c += 2) {
      var q = proj([a * hb[0], b * hb[1], c * hb[2]]);
      umin = Math.min(umin, q.u); umax = Math.max(umax, q.u); vmin = Math.min(vmin, q.v); vmax = Math.max(vmax, q.v);
    }
    var pad = 36, s = Math.min((W - 2 * pad) / (umax - umin), (H - 2 * pad - 20) / (vmax - vmin));
    var cu = (umin + umax) / 2, cv = (vmin + vmax) / 2;
    function P(p) { var q = proj(p); return { x: W / 2 + (q.u - cu) * s, y: H / 2 - 10 - (q.v - cv) * s, d: q.d }; }
    return { P: P, hb: hb };
  }
  function box3d(view, out) {
    var hb = view.hb, P = view.P, a, b, c, i, j;
    var corners = [];
    for (a = -1; a <= 1; a += 2) for (b = -1; b <= 1; b += 2) for (c = -1; c <= 1; c += 2) corners.push([a * hb[0], b * hb[1], c * hb[2]]);
    for (i = 0; i < 8; i++) for (j = i + 1; j < 8; j++) {
      var diff = 0;
      for (var k = 0; k < 3; k++) if (corners[i][k] !== corners[j][k]) diff++;
      if (diff === 1) {
        var p = P(corners[i]), q = P(corners[j]);
        out.push('<line x1="' + p.x.toFixed(1) + '" y1="' + p.y.toFixed(1) + '" x2="' + q.x.toFixed(1) + '" y2="' + q.y.toFixed(1) + '" stroke="#c8c8c8" stroke-width="1"/>');
      }
    }
    for (i = -3; i <= 3; i++) {                                         // Bodengitter
      var t = i / 4, f1 = P([-hb[0], t * hb[1], -hb[2]]), f2 = P([hb[0], t * hb[1], -hb[2]]);
      var g1 = P([t * hb[0], -hb[1], -hb[2]]), g2 = P([t * hb[0], hb[1], -hb[2]]);
      out.push('<line x1="' + f1.x.toFixed(1) + '" y1="' + f1.y.toFixed(1) + '" x2="' + f2.x.toFixed(1) + '" y2="' + f2.y.toFixed(1) + '" stroke="#ececec"/>');
      out.push('<line x1="' + g1.x.toFixed(1) + '" y1="' + g1.y.toFixed(1) + '" x2="' + g2.x.toFixed(1) + '" y2="' + g2.y.toFixed(1) + '" stroke="#ececec"/>');
    }
  }
  function labels3d(view, out) {
    var hb = view.hb, P = view.P;
    [['x', [0, -1.22 * hb[1], -hb[2]]], ['y', [1.22 * hb[0], 0, -hb[2]]], ['z', [-1.12 * hb[0], -1.12 * hb[1], 1.1 * hb[2]]]].forEach(function (l) {
      var q = P([l[1][0], l[1][1], l[1][2]]);
      out.push('<text x="' + q.x.toFixed(1) + '" y="' + q.y.toFixed(1) + '" text-anchor="middle" font-style="italic" font-size="18" fill="#111" stroke="#fff" stroke-width="4" paint-order="stroke">' + l[0] + '</text>');
    });
  }
  function caption(out, W, H, parts) {
    out.push('<text x="' + (W / 2) + '" y="' + (H - 10) + '" text-anchor="middle" font-size="14" fill="#555">' + esc(parts) + '</text>');
  }
  function fmtN(v) { return String(parseFloat(v.toPrecision(3))).replace('-', '\u2212'); }
  function rangeText(lbl, a, b) { return lbl + ': [' + fmtN(a) + ', ' + fmtN(b) + ']'; }

  function surfaceData(item, props, N) {
    var D = fieldDomain(props), f = comp(item.comps[0], ['x', 'y']), g = [], zs = [], i, j;
    for (i = 0; i <= N; i++) {
      g.push([]);
      for (j = 0; j <= N; j++) {
        var z = f([D.xmin + (D.xmax - D.xmin) * i / N, D.ymin + (D.ymax - D.ymin) * j / N]);
        g[i].push(z);
        if (isFinite(z) && Math.abs(z) < 1e6) zs.push(z);
      }
    }
    var lo = -1, hi = 1;
    if (zs.length) {
      zs.sort(function (a, b) { return a - b; });
      lo = zs[Math.floor(0.02 * (zs.length - 1))]; hi = zs[Math.ceil(0.98 * (zs.length - 1))];
      if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
      var pad = 0.04 * (hi - lo); lo -= pad; hi += pad;
    }
    return { D: D, g: g, lo: lo, hi: hi };
  }

  function svgSurface(spec, props) {
    var W = 640, H = 500, N = 28, S = surfaceData(spec.items[0], props, N), hb = [1, 1, 0.9];
    var view = makeView(props, hb, W, H), P = view.P, out = [svgOpen(W, H)], quads = [], i, j;
    box3d(view, out);
    var zmid = (S.lo + S.hi) / 2, zh = (S.hi - S.lo) / 2, span = S.hi - S.lo;
    function pt(i, j) {
      var z = S.g[i][j];
      if (!isFinite(z) || z < S.lo - span || z > S.hi + span) return null;
      return [-1 + 2 * i / N, -1 + 2 * j / N, (z - zmid) / zh * 0.9];
    }
    var L = [0.3, -0.5, 0.8], ll = Math.hypot(L[0], L[1], L[2]);
    for (i = 0; i < N; i++) for (j = 0; j < N; j++) {
      var p00 = pt(i, j), p10 = pt(i + 1, j), p11 = pt(i + 1, j + 1), p01 = pt(i, j + 1);
      if (!p00 || !p10 || !p11 || !p01) continue;
      var a = [p10[0] - p00[0], p10[1] - p00[1], p10[2] - p00[2]], b = [p01[0] - p00[0], p01[1] - p00[1], p01[2] - p00[2]];
      var nx = a[1] * b[2] - a[2] * b[1], ny = a[2] * b[0] - a[0] * b[2], nz = a[0] * b[1] - a[1] * b[0], nl = Math.hypot(nx, ny, nz) || 1;
      var shade = 0.55 + 0.45 * Math.abs((nx * L[0] + ny * L[1] + nz * L[2]) / (nl * ll));
      var q = [P(p00), P(p10), P(p11), P(p01)], zavg = (p00[2] + p10[2] + p11[2] + p01[2]) / 4;
      quads.push({ d: (q[0].d + q[1].d + q[2].d + q[3].d) / 4, q: q, col: viridis((zavg / 0.9 + 1) / 2, shade) });
    }
    quads.sort(function (m, n) { return n.d - m.d; });                 // von hinten nach vorn
    quads.forEach(function (c) {
      out.push('<polygon points="' + c.q.map(function (p) { return p.x.toFixed(1) + ',' + p.y.toFixed(1); }).join(' ') + '" fill="' + c.col + '" stroke="rgba(0,0,0,0.28)" stroke-width="0.5"/>');
    });
    labels3d(view, out);
    caption(out, W, H, rangeText('x', S.D.xmin, S.D.xmax) + '   ' + rangeText('y', S.D.ymin, S.D.ymax) + '   ' + rangeText('z', S.lo, S.hi));
    out.push('</svg>');
    return out.join('');
  }

  // gemeinsame Normierung fuer Raumkurven und 3D-Felder: gleiche Skalierung in allen Achsen
  function normBox(ext) {
    var c = ext.map(function (e) { return (e[0] + e[1]) / 2; });
    var h = ext.map(function (e) { return (e[1] - e[0]) / 2 || 1; });
    var s = Math.max(h[0], h[1], h[2]);
    return { c: c, s: s, hb: h.map(function (x) { return x / s; }) };
  }
  function extentOf(pts) {
    var e = [[Infinity, -Infinity], [Infinity, -Infinity], [Infinity, -Infinity]];
    pts.forEach(function (p) { for (var k = 0; k < 3; k++) { e[k][0] = Math.min(e[k][0], p[k]); e[k][1] = Math.max(e[k][1], p[k]); } });
    return e.map(function (x) { return isFinite(x[0]) ? x : [-1, 1]; });
  }

  function svgCurve3d(spec, props) {
    var tr = tRange(props), curves = spec.items.map(function (it) { return sampleCurve(it, tr[0], tr[1], 500); }), all = [];
    curves.forEach(function (c) { c.forEach(function (p) { if (p) all.push(p); }); });
    var ext = extentOf(all), nb = normBox(ext), W = 640, H = 500, view = makeView(props, nb.hb, W, H), out = [svgOpen(W, H)];
    box3d(view, out);
    curves.forEach(function (c, idx) {
      var d = '', pen = false;
      c.forEach(function (p) {
        if (!p) { pen = false; return; }
        var q = view.P([(p[0] - nb.c[0]) / nb.s, (p[1] - nb.c[1]) / nb.s, (p[2] - nb.c[2]) / nb.s]);
        d += (pen ? 'L' : 'M') + q.x.toFixed(1) + ' ' + q.y.toFixed(1) + ' '; pen = true;
      });
      out.push('<path d="' + d + '" fill="none" stroke="' + COLORS[idx % COLORS.length] + '" stroke-width="3" stroke-linejoin="round"/>');
    });
    labels3d(view, out);
    caption(out, W, H, rangeText('x', ext[0][0], ext[0][1]) + '   ' + rangeText('y', ext[1][0], ext[1][1]) + '   ' + rangeText('z', ext[2][0], ext[2][1]));
    out.push('</svg>');
    return out.join('');
  }

  function fieldData3d(item, props) {
    var D = fieldDomain(props), n = 5, f = evalComps(item, ['x', 'y', 'z']), pts = [], i, j, k, maxLen = 0;
    var zmin = D.xmin, zmax = D.xmax;
    var dx = (D.xmax - D.xmin) / (n - 1), dy = (D.ymax - D.ymin) / (n - 1), dz = (zmax - zmin) / (n - 1);
    for (i = 0; i < n; i++) for (j = 0; j < n; j++) for (k = 0; k < n; k++) {
      var x = D.xmin + i * dx, y = D.ymin + j * dy, z = zmin + k * dz, v = f([x, y, z]);
      if (!v.every(isFinite)) continue;
      var m = Math.hypot(v[0], v[1], v[2]);
      maxLen = Math.max(maxLen, m);
      pts.push({ x: x, y: y, z: z, u: v[0], v: v[1], w: v[2], m: m });
    }
    var scale = maxLen > 0 ? 0.8 * Math.min(dx, dy, dz) / maxLen : 1;
    pts.forEach(function (p) { p.su = p.u * scale; p.sv = p.v * scale; p.sw = p.w * scale; });
    return { D: D, zmin: zmin, zmax: zmax, pts: pts, maxLen: maxLen };
  }
  function svgField3d(spec, props) {
    var data = fieldData3d(spec.items[0], props), W = 640, H = 500;
    var ext = [[data.D.xmin, data.D.xmax], [data.D.ymin, data.D.ymax], [data.zmin, data.zmax]], nb = normBox(ext);
    var view = makeView(props, nb.hb, W, H), out = [svgOpen(W, H)];
    box3d(view, out);
    function N3(x, y, z) { return [(x - nb.c[0]) / nb.s, (y - nb.c[1]) / nb.s, (z - nb.c[2]) / nb.s]; }
    var arrows = data.pts.filter(function (p) { return p.m > 1e-12; }).map(function (p) {
      var a = view.P(N3(p.x, p.y, p.z)), b = view.P(N3(p.x + p.su, p.y + p.sv, p.z + p.sw));
      return { a: a, b: b, d: (a.d + b.d) / 2, col: viridis(data.maxLen ? p.m / data.maxLen : 0, 0.9) };
    });
    arrows.sort(function (m, n) { return n.d - m.d; });
    arrows.forEach(function (r) {
      var ang = Math.atan2(r.b.y - r.a.y, r.b.x - r.a.x), hl = 6;
      out.push('<line x1="' + r.a.x.toFixed(1) + '" y1="' + r.a.y.toFixed(1) + '" x2="' + r.b.x.toFixed(1) + '" y2="' + r.b.y.toFixed(1) + '" stroke="' + r.col + '" stroke-width="2"/>');
      out.push('<polygon points="' + r.b.x.toFixed(1) + ',' + r.b.y.toFixed(1) + ' ' +
        (r.b.x - hl * Math.cos(ang - 0.45)).toFixed(1) + ',' + (r.b.y - hl * Math.sin(ang - 0.45)).toFixed(1) + ' ' +
        (r.b.x - hl * Math.cos(ang + 0.45)).toFixed(1) + ',' + (r.b.y - hl * Math.sin(ang + 0.45)).toFixed(1) + '" fill="' + r.col + '"/>');
    });
    labels3d(view, out);
    caption(out, W, H, rangeText('x', ext[0][0], ext[0][1]) + '   ' + rangeText('y', ext[1][0], ext[1][1]) + '   ' + rangeText('z', ext[2][0], ext[2][1]));
    out.push('</svg>');
    return out.join('');
  }

  function graphSvg(text, props) {
    props = props || {};
    var spec = analyze(text);
    switch (spec.type) {
      case 'graph2d': return svgGraph2d(spec, props);
      case 'curve2d': return svgCurve2d(spec, props);
      case 'field2d': return svgField2d(spec, props);
      case 'surface': return svgSurface(spec, props);
      case 'curve3d': return svgCurve3d(spec, props);
      default: return svgField3d(spec, props);
    }
  }

  // ---------------------------------------------------------------- TikZ / pgfplots
  var PGF_FN = { sin: 'sin', cos: 'cos', tan: 'tan', cot: 'cot', sec: 'sec', csc: 'csc', arcsin: 'asin', arccos: 'acos', arctan: 'atan',
    sinh: 'sinh', cosh: 'cosh', tanh: 'tanh', exp: 'exp', ln: 'ln', log: 'log10' };

  function numStr(v) { var s = String(clean(v)); return s.indexOf('e') >= 0 ? v.toFixed(8).replace(/0+$/, '').replace(/\.$/, '') : s; }

  function pgf(n) {
    function wrap(m) {
      var s = pgf(m);
      return (m.t === 'num' || m.t === 'var' || m.t === 'const' || m.t === 'fn' || m.t === 'abs' || (m.t === 'root')) ? s : '(' + s + ')';
    }
    switch (n.t) {
      case 'num': return numStr(n.v);
      case 'var': return n.n === 't' ? 'x' : n.n;          // pgfplots nennt den Parameter einer Kurve immer x
      case 'const': return n.n === 'pi' ? 'pi' : 'exp(1)';
      case 'neg': return '-' + wrap(n.a);
      case 'abs': return 'abs(' + pgf(n.a) + ')';
      case 'fn': return PGF_FN[n.n] + '(' + pgf(n.a) + ')';
      case 'logb': return 'ln(' + pgf(n.a) + ')/ln(' + pgf(n.b) + ')';
      case 'root': return n.n ? wrap(n.a) + '^(1/' + wrap(n.n) + ')' : 'sqrt(' + pgf(n.a) + ')';
      case 'pow': return wrap(n.a) + '^' + wrap(n.b);
      case 'bin': return wrap(n.a) + n.op + wrap(n.b);
    }
    throw new Error('Interner Fehler: ' + n.t);
  }

  var TIKZ_COLORS = ['blue', 'red', 'green!60!black', 'violet'];
  var PREAMBLE = '% benoetigt: \\usepackage{pgfplots} und \\pgfplotsset{compat=1.18}';

  // pgfplots: view={azimut}{elevation}; Winkel so umgerechnet, dass die Ansicht der Zeichnung in der App entspricht
  function pgfView(props) {
    var az = isNum(props.az) ? props.az : 30, el = isNum(props.el) ? props.el : 25;
    return '{' + numStr(-az) + '}{' + numStr(el) + '}';
  }

  function graphToTikz(text, props) {
    props = props || {};
    var spec = analyze(text), L = [PREAMBLE, '\\begin{tikzpicture}', '\\begin{axis}['], items = spec.items, multi = items.length > 1;
    var it = items[0], tr, D, i;
    switch (spec.type) {
      case 'graph2d': {
        var fs = items.map(function (p) { return { name: p.name, ast: p.ast, f: compile(p.ast) }; }), R = ranges(fs, props), span = R.ymax - R.ymin;
        L.push('  axis lines=middle, xlabel={$x$}, ylabel={$y$},');
        L.push('  xmin=' + numStr(R.xmin) + ', xmax=' + numStr(R.xmax) + ', ymin=' + numStr(R.ymin) + ', ymax=' + numStr(R.ymax) + ',');
        L.push('  trig format plots=rad, samples=400, domain=' + numStr(R.xmin) + ':' + numStr(R.xmax) + ',');
        L.push('  unbounded coords=jump, restrict y to domain=' + numStr(R.ymin - span) + ':' + numStr(R.ymax + span) + ',');
        L.push('  grid=major, grid style={gray!25}, width=10cm, height=7.5cm' + (multi ? ', legend pos=north east' : ''));
        L.push(']');
        items.forEach(function (p, idx) {
          L.push('\\addplot[' + TIKZ_COLORS[idx % TIKZ_COLORS.length] + ', thick] {' + pgf(p.ast) + '};');
          if (multi) L.push('\\addlegendentry{$' + (p.name || ('f_' + (idx + 1))) + '$}');
        });
        break;
      }
      case 'curve2d':
        tr = tRange(props);
        L.push('  axis equal image, axis lines=middle, xlabel={$x$}, ylabel={$y$},');
        L.push('  trig format plots=rad, samples=500, grid=major, grid style={gray!25}, width=10cm' + (multi ? ', legend pos=north east' : ''));
        L.push(']');
        items.forEach(function (p, idx) {
          L.push('\\addplot[' + TIKZ_COLORS[idx % TIKZ_COLORS.length] + ', thick, domain=' + numStr(tr[0]) + ':' + numStr(tr[1]) + ']({' +
            pgf(p.comps[0]) + '},{' + pgf(p.comps[1]) + '});');
          if (multi) L.push('\\addlegendentry{$' + (p.name || ('r_' + (idx + 1))) + '$}');
        });
        break;
      case 'curve3d':
        tr = tRange(props);
        L.push('  view=' + pgfView(props) + ', xlabel={$x$}, ylabel={$y$}, zlabel={$z$},');
        L.push('  trig format plots=rad, samples=500, grid=major, width=10cm, height=9cm' + (multi ? ', legend pos=north east' : ''));
        L.push(']');
        items.forEach(function (p, idx) {
          L.push('\\addplot3[' + TIKZ_COLORS[idx % TIKZ_COLORS.length] + ', thick, samples y=0, domain=' + numStr(tr[0]) + ':' + numStr(tr[1]) + ']({' +
            pgf(p.comps[0]) + '},{' + pgf(p.comps[1]) + '},{' + pgf(p.comps[2]) + '});');
          if (multi) L.push('\\addlegendentry{$' + (p.name || ('r_' + (idx + 1))) + '$}');
        });
        break;
      case 'surface':
        D = fieldDomain(props);
        L.push('  view=' + pgfView(props) + ', xlabel={$x$}, ylabel={$y$}, zlabel={$z$},');
        L.push('  trig format plots=rad, colormap/viridis, width=10cm, height=9cm, unbounded coords=jump');
        L.push(']');
        L.push('\\addplot3[surf, domain=' + numStr(D.xmin) + ':' + numStr(D.xmax) + ', y domain=' + numStr(D.ymin) + ':' + numStr(D.ymax) +
          ', samples=30, samples y=30] {' + pgf(items[0].comps[0]) + '};');
        break;
      case 'field2d': {
        var d2 = fieldData2d(items[0], props);
        L.push('  axis equal image, xmin=' + numStr(d2.D.xmin - 0.4) + ', xmax=' + numStr(d2.D.xmax + 0.4) + ', ymin=' + numStr(d2.D.ymin - 0.4) + ', ymax=' + numStr(d2.D.ymax + 0.4) + ',');
        L.push('  axis lines=middle, xlabel={$x$}, ylabel={$y$}, grid=major, grid style={gray!25}, width=10cm');
        L.push(']');
        L.push('\\addplot[blue, quiver={u=\\thisrow{u}, v=\\thisrow{v}}, -stealth] table[row sep=\\\\] {');
        L.push('x y u v \\\\');
        d2.pts.forEach(function (p) { L.push(num3(p.x) + ' ' + num3(p.y) + ' ' + num3(p.su) + ' ' + num3(p.sv) + ' \\\\'); });
        L.push('};');
        break;
      }
      default: {
        var d3 = fieldData3d(items[0], props);
        L.push('  view=' + pgfView(props) + ', xlabel={$x$}, ylabel={$y$}, zlabel={$z$}, grid=major, width=10cm, height=9cm');
        L.push(']');
        L.push('\\addplot3[blue, quiver={u=\\thisrow{u}, v=\\thisrow{v}, w=\\thisrow{w}}, -stealth] table[row sep=\\\\] {');
        L.push('x y z u v w \\\\');
        d3.pts.forEach(function (p) { L.push(num3(p.x) + ' ' + num3(p.y) + ' ' + num3(p.z) + ' ' + num3(p.su) + ' ' + num3(p.sv) + ' ' + num3(p.sw) + ' \\\\'); });
        L.push('};');
      }
    }
    L.push('\\end{axis}');
    L.push('\\end{tikzpicture}');
    return L.join('\n');
  }

  // ---------------------------------------------------------------- Einbindung in die Seiten
  function compileAll(text) {
    return parseFunctions(text).map(function (p) { return { name: p.name, ast: p.ast, f: compile(p.ast) }; });
  }
  var api = { tokenize: tokenize, parseFunctions: parseFunctions, analyze: analyze, compile: compile, comp: comp, ranges: ranges,
    graphSvg: graphSvg, graphToTikz: graphToTikz, compileAll: compileAll, fieldData2d: fieldData2d };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.MathPlot = api;
    root.renderGraph = function (el, text, props) {
      try { el.innerHTML = graphSvg(text, props || {}); }
      catch (e) { el.innerHTML = '<div class="err">Graph-Fehler: ' + esc(e.message) + '</div>'; }
    };
    root.graphTikzResult = function (text, props) {
      try { return { ok: true, text: graphToTikz(text, props || {}) }; }
      catch (e) { return { ok: false, error: e.message }; }
    };
  }
})(typeof window !== 'undefined' ? window : globalThis);
