import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
PLOT = ROOT / "windows" / "MathNotes.App" / "Assets" / "preview" / "plot.js"
NODE = shutil.which("node")
HAVE_TEX = shutil.which("pdflatex") and subprocess.run(["kpsewhich", "pgfplots.sty"], capture_output=True, text=True).stdout.strip()

pytestmark = pytest.mark.skipif(not (NODE and HAVE_TEX), reason="node oder pgfplots nicht installiert")

CASES = [
    ("f(x)=x^{2}-2", {}),
    ("f(x)=\\sin x, g(x)=\\cos x", {"xmin": -7, "xmax": 7, "ymin": -2, "ymax": 2}),
    ("\\frac{1}{x}", {}),
    ("\\tan x", {"xmin": -4, "xmax": 4, "ymin": -4, "ymax": 4}),
    ("e^{-x^{2}}, \\sqrt{x+1}, |x|-1, \\ln x", {}),
    ("\\sin^2 x + \\cos^2 x", {}),
    ("\\frac{x^2-1}{x+1}", {"xmin": -3, "xmax": 3}),
    ("\\log_{2} x", {"xmin": 0.1, "xmax": 8}),
    # Funktionen mehrerer Variablen, Parameterkurven, Vektorfelder
    ("z = \\sin x \\cos y", {"xmin": -3.14, "xmax": 3.14, "ymin": -3.14, "ymax": 3.14}),
    ("f(x,y) = x^{2} - y^{2}", {"xmin": -2, "xmax": 2, "ymin": -2, "ymax": 2, "az": 60, "el": 40}),
    ("e^{-(x^2+y^2)}", {"xmin": -2.5, "xmax": 2.5, "ymin": -2.5, "ymax": 2.5}),
    ("r(t) = (\\cos t, \\sin t)", {}),
    ("(\\sin 3t, \\sin 2t)", {}),
    ("r(t) = (t\\cos t, t\\sin t)", {"xmin": 0, "xmax": 12.566}),
    ("r(t) = (\\cos t, \\sin t, t/5)", {"xmin": 0, "xmax": 18.85}),
    ("\\begin{pmatrix} \\cos t \\\\ \\sin t \\\\ t/5 \\end{pmatrix}", {"xmin": 0, "xmax": 18.85}),
    ("F(x,y) = (-y, x)", {}),
    ("\\vec{F}(x,y)=\\begin{pmatrix} x \\\\ -y \\end{pmatrix}", {}),
    ("F(x,y,z) = (y, -x, z)", {"xmin": -2, "xmax": 2, "ymin": -2, "ymax": 2}),
]


def tikz_for(expr, props):
    js = (f"const P=require({json.dumps(str(PLOT))});"
          f"process.stdout.write(P.graphToTikz({json.dumps(expr)},{json.dumps(props)}));")
    return subprocess.run([NODE, "-e", js], capture_output=True, text=True, check=True).stdout


@pytest.mark.parametrize("expr,props", CASES)
def test_erzeugter_tikz_code_kompiliert_wirklich(expr, props, tmp_path):
    tikz = tikz_for(expr, props)
    (tmp_path / "t.tex").write_text(
        "\\documentclass{article}\n\\usepackage{pgfplots}\\pgfplotsset{compat=1.18}\n"
        "\\begin{document}\n" + tikz + "\n\\end{document}\n", encoding="utf-8")
    r = subprocess.run(["pdflatex", "-interaction=nonstopmode", "-halt-on-error", "t.tex"],
                       cwd=tmp_path, capture_output=True, text=True, timeout=120)
    assert r.returncode == 0 and (tmp_path / "t.pdf").exists(), r.stdout[-1500:]


def test_ungueltiger_ausdruck_gibt_fehler_statt_tikz():
    js = (f"const P=require({json.dumps(str(PLOT))});"
          "try{P.graphToTikz('x^2+y^2=1',{});console.log('KEIN FEHLER')}catch(e){console.log('Fehler: '+e.message)}")
    out = subprocess.run([NODE, "-e", js], capture_output=True, text=True).stdout
    assert out.startswith("Fehler:")


SHAPES = ROOT / "windows" / "MathNotes.App" / "Assets" / "preview" / "shapes.js"

FIGURE = {"v": 1, "prims": [
    {"t": "line", "x1": 10, "y1": 20, "x2": 210, "y2": 24},
    {"t": "circle", "cx": 100, "cy": 120, "r": 40},
    {"t": "ellipse", "cx": 300, "cy": 120, "rx": 70, "ry": 30, "rot": 25},
    {"t": "rect", "x": 40, "y": 200, "w": 120, "h": 70, "rot": 0},
    {"t": "rect", "x": 200, "y": 210, "w": 100, "h": 60, "rot": -20},
    {"t": "poly", "pts": [[340, 200], [420, 280], [330, 290]], "closed": True},
    {"t": "path", "pts": [[20, 320], [60, 300], [100, 330], [140, 300]]},
]}


def test_figuren_tikz_kompiliert_und_zeichnet_alle_formen(tmp_path):
    js = (f"const S=require({json.dumps(str(SHAPES))});"
          f"process.stdout.write(S.figureToTikz({json.dumps(json.dumps(FIGURE))}));")
    tikz = subprocess.run([NODE, "-e", js], capture_output=True, text=True, check=True).stdout
    for needle in ("circle (", "ellipse (", "rectangle", "-- cycle", "rotate around"):
        assert needle in tikz, needle
    (tmp_path / "f.tex").write_text(
        "\\documentclass{article}\n\\usepackage{tikz}\n\\begin{document}\n" + tikz + "\n\\end{document}\n", encoding="utf-8")
    r = subprocess.run(["pdflatex", "-interaction=nonstopmode", "-halt-on-error", "f.tex"],
                       cwd=tmp_path, capture_output=True, text=True, timeout=120)
    assert r.returncode == 0 and (tmp_path / "f.pdf").exists(), r.stdout[-1500:]


SOLIDS = ROOT / "windows" / "MathNotes.App" / "Assets" / "preview" / "solids.js"


@pytest.mark.parametrize("typ", ["cube", "cuboid", "pyramid", "prism", "cylinder", "cone", "sphere"])
@pytest.mark.parametrize("az,el", [(30, 25), (120, 50), (-60, 10)])
def test_koerper_tikz_kompiliert(typ, az, el, tmp_path):
    js = (f"const S=require({json.dumps(str(SOLIDS))});"
          f"process.stdout.write(S.solidTikz({json.dumps({'type': typ, 'az': az, 'el': el})}));")
    tikz = subprocess.run([NODE, "-e", js], capture_output=True, text=True, check=True).stdout
    (tmp_path / "k.tex").write_text(
        "\\documentclass{article}\n\\usepackage{tikz}\n\\begin{document}\n" + tikz + "\n\\end{document}\n", encoding="utf-8")
    r = subprocess.run(["pdflatex", "-interaction=nonstopmode", "-halt-on-error", "k.tex"],
                       cwd=tmp_path, capture_output=True, text=True, timeout=120)
    assert r.returncode == 0 and (tmp_path / "k.pdf").exists(), r.stdout[-1200:]
