# Architektur (Stand v0.1)

Prinzip: einfachste Architektur je Modul, lokal/offline, Originalstriche unveraenderlich.

| Modul | Technologie | Aufgabe |
|---|---|---|
| `mathnotes.storage` | SQLite (WAL) | Notizbuecher, Seiten, Originalstriche (Trigger-geschuetzt), Formeln, Versionsverlauf, Backup, Integritaetspruefung |
| `mathnotes.recognition` | Python-Protocol | Austauschbare Erkenner (`Recognizer`); `NullRecognizer` erkennt bewusst nichts |
| `mathnotes.export` | LaTeX (pdflatex) | .tex-Erzeugung, echte PDF-Kompilierung, Fehler werden gemeldet |
| `mathnotes.cli` | argparse | Demo des Kernablaufs ohne Stift |
| UI (geplant) | WinUI 3, InkCanvas, WebView2+KaTeX | Stifteingabe, Original/LaTeX nebeneinander; spricht den Kern ueber lokale Schnittstelle (Named Pipe/gRPC) an |

Drei verknuepfte Repraesentationen pro Formel: Originalstriche (`strokes`) -> erkanntes LaTeX
(`formulas.recognized_latex`) -> Nutzerkorrektur (`formulas.edited_latex`). Das Erkenner-Ergebnis
wird nie ueberschrieben; jede Aenderung landet in `formula_versions`.

Entscheidungen: SQLite statt Dateiformat-Eigenbau (robust, atomar); pdflatex jetzt, Tectonic spaeter
fuer die Windows-Auslieferung zu pruefen; Erkenner-Modell (z. B. pix2tex/ONNX) ist noch nicht integriert.

## Korrektur v0.2: Stifteingabe
WinUI 3 besitzt keinen `InkCanvas` (der ist UWP-only). v0.2 erfasst Striche deshalb direkt ueber
Pointer-Ereignisse (`PointerPoint.Properties.Pressure`) und zeichnet sie als `Polyline`.
Neigung, Palm Rejection, Radierer, Lasso und niedrige Latenz (Win2D/Direct2D) folgen spaeter.

## Windows-Schicht (windows/)
- `MathNotes.Core` (net8.0): `NotebookStore` mit demselben SQLite-Schema wie der Python-Kern.
- `MathNotes.Core.Tests` (xUnit): Roundtrip, Unveraenderlichkeit, Verlauf.
- `MathNotes.App` (WinUI 3, unpackaged, self-contained): Oberflaeche; speichert jeden Strich sofort.
Die App haengt in v0.2 nicht von Python ab. Der PDF-Export laeuft vorerst ueber den Python-Kern (CLI).

## Erkennung (v0.4)
Windows 11 (Build 26200) hat keinen Mathe-Erkenner (per `math-probe.ps1` geprueft). Daher pix2tex als lokaler Sidecar:
`MainWindow` -> `Pix2TexClient` (C#) -> Prozess `recognizer/recognize.py` in einer eigenen venv
(`%LOCALAPPDATA%\MathNotes\recognizer\venv`, Einrichtung per `setup-recognizer.ps1` nach Nutzerzustimmung).
Striche werden als JSON uebergeben und in Python (Pillow) zu einem Bild gerastert; Ausgabe ist eine JSON-Zeile.
- Ergebnis ist immer ein *ungeprueft* gekennzeichneter Vorschlag; Uebernahme nur durch den Nutzer.
- Ein vorhandener Nutzertext (`edited_latex`) wird nie ueberschrieben, jede Erkennung steht im Versionsverlauf.
- pix2tex liefert keinen Konfidenzwert (`confidence` = NULL). Es ist auf gedruckte Formeln trainiert; Handschrift-Genauigkeit offen.
- Fehler/Absturz/Zeitueberschreitung des Erkenners werden als Fehlermeldung gezeigt und blockieren die App nicht.
- Modell wird pro Aufruf geladen (Wartezeit von Sekunden); ein dauerhafter Dienst waere eine spaetere Optimierung.

## Korrektur v0.6: Erkenner
Praxistest: pix2tex erkennt Handschrift nicht (f(x) -> nabla(s)). Standard ist jetzt TexTeller 3 (`pip install texteller`,
laut Projekt fuer Handschrift trainiert; Modell ca. 1,2 GB von huggingface.co). `recognize.py --engine pix2tex` bleibt waehlbar.
Dieselben Striche werden in zwei Darstellungen (duenn/dick, supersampled) erkannt; unterschiedliche Ergebnisse erscheinen als Kandidatenliste.
Das Eingabebild liegt in `%LOCALAPPDATA%\MathNotes\last_recognition.png` zur Fehlersuche.
Falls auch TexTeller bei Handschrift scheitert, waeren naechste Optionen: Strich-basierte Erkenner (nutzen Zeitverlauf) oder ein
freiwillig zuschaltbarer Online-Dienst mit ausdruecklicher Zustimmung (widerspricht dem Offline-Standard).

## v0.7: Mehrere Formeln, Live-Erkennung
- `StrokeGrouping` (C#, Referenz `segmentation.py`): Striche -> Gruppen. Regel: Umrandungen horizontal <= 1,5 s und vertikal <= 0,5 s
  auseinander (s = Median der Strichgroessen). Zwei Formeln brauchen also etwas Abstand. Matrizen mit grossem Zeilenabstand koennen zerfallen.
- `NotebookStore.SyncFormulas`: Gruppen werden per groesster Ueberlappung bestehenden Formeln zugeordnet; neue Striche aendern Id und
  Nutzerkorrektur nicht. Spalte `recognized_ids` merkt, mit welchen Strichen zuletzt erkannt wurde (Migration beim Oeffnen).
  Formeln ohne Gruppe bleiben in der Datenbank, erscheinen aber nicht mehr.
- `RecognizerService`: `recognize.py --serve` als Dauerprozess, Anfragen/Antworten als JSON-Zeilen mit Id.
  Ein Fehler/Absturz wird als Fehlermeldung gezeigt; der naechste Aufruf startet den Prozess neu.
- Live-Ablauf: 1 s Pause nach dem letzten Strich -> gruppieren -> synchronisieren -> nur Formeln mit geaenderten Strichen erkennen
  (nacheinander). Wird waehrenddessen weitergeschrieben, bricht die Schleife ab und die Analyse startet neu.
  Fehlgeschlagene Erkennungen werden fuer dieselben Striche nicht automatisch wiederholt ('Jetzt erkennen' setzt das zurueck).
- Ergebnisse sind immer 'ungeprueft'. Eine Korrektur des Nutzers (`edited_latex`) wird nie ueberschrieben; sie bleibt auch,
  wenn spaeter Striche zur Formel hinzukommen (dann kann sie veraltet sein; es gibt dafuer noch keine Warnung).

## v0.8: Bloecke (Formel/Text), Ausrichtung, Praesentation
- Tabelle `formulas` bekommt `kind` ('formula'|'text', Standard 'formula') und `align` (NULL = automatisch, sonst left/center/right).
  Bei kind='text' enthalten `recognized_latex`/`edited_latex` normalen Text (Spaltennamen historisch). Migration beim Oeffnen.
- Schreibmodus-Auswahl bestimmt den Typ NEUER Bloecke (`SyncFormulas(..., defaultKind)`); vorhandene behalten ihren Typ.
- Text: `InkTextRecognizer` (App, Windows.UI.Input.Inking, bevorzugt 'Microsoft-Handschrifterkennung - Deutsch'); Woerter werden zeilenweise
  geordnet; Alternative = jeweils zweitbester Kandidat. Formeln: weiterhin TexTeller im Dauerprozess.
- Ausrichtung automatisch: Mitte des Blocks im linken Drittel der Seitenbreite = links, rechtes Drittel = rechts, sonst Mitte
  (`BlockAlignment`). Manuelle Wahl hat Vorrang.
- `StrokeGroup.Row` (Zeilenindex) -> `LectureBuilder` erzeugt Zeilen/Bloecke als JSON -> `lecture.html` (KaTeX) im `PresentationWindow`.
  Zeilen mit einheitlicher Ausrichtung fliessen in einer Reihe; gemischte Ausrichtung nutzt drei Zellen (links/Mitte/rechts).
- Die Praesentation zeigt gespeicherten Inhalt (erkannt oder korrigiert), keine ungespeicherten Entwuerfe. Unerkannte Bloecke erscheinen blass als '...'.

## v0.9: Scrollen, Formate, Graphen
- Schreibflaeche: `Viewport` (fest, mit Clip) enthaelt `InkSurface`/`OverlaySurface` mit gemeinsamer `TranslateTransform`. Pointer-Positionen werden
  als Seitenkoordinaten (y + Scroll) gespeichert, nicht ueber Transform-Rechnung. Automatisches Weiterrucken beim Loslassen eines Strichs
  nahe dem unteren Rand; Mausrad/Knoepfe scrollen bis (unterster Strich + 60 % Fensterhoehe).
- `formulas.props` (JSON, `BlockProps`): scale, bold, italic, underline, xmin/xmax/ymin/ymax. Nur Abweichungen vom Standard werden gespeichert.
- Blocktyp `graph`: wie `formula` erkannt (TexTeller), Anzeige als Funktionsgraph. Wechsel formula<->graph behaelt den LaTeX-Inhalt; Wechsel von/zu `text` leert ihn (Verlauf bleibt).
- `Assets/preview/plot.js`: ein Parser (LaTeX -> AST) fuer Auswertung, SVG-Zeichnung und pgfplots-Ausgabe, damit Anzeige und TikZ dasselbe meinen.
  Polstellen/Sprung: Linie wird unterbrochen; TikZ nutzt `unbounded coords=jump`, `restrict y to domain`, `trig format plots=rad`.
- Tests: `tests/js/plot.test.js` (Node), `tests/test_tikz.py` kompiliert erzeugten TikZ-Code mit pdflatex (wird ohne Node/pgfplots uebersprungen).

## v0.10: Mehrere Variablen, Vektorfunktionen, Figuren
- `plot.js`: Parser erweitert um Variablen x,y,z,t und Vektorschreibweisen; `analyze()` ordnet jede Eingabe einer Art zu
  (graph2d, surface, curve2d, curve3d, field2d, field3d). Dieselbe AST dient Auswertung, SVG und pgfplots-Ausgabe.
- 3D: orthogonale Projektion, Blickrichtung Az/El (Grad, Standard 30/25); Flaechen per Painter-Algorithmus (hinten nach vorn) mit Hoehenfarbe
  und Schattierung; pgfplots-Winkel: `view={-Az}{El}` (aus Testbild abgeleitet). Kurven in 3D brauchen `samples y=0`, sonst rechnet pgfplots ein 2D-Gitter.
- `shapes.js`: Strichfolge -> Grundform (Linie, Kreis, Ellipse, Rechteck, Polygon, Pfad). Ueberstand am Strichende wird abgeschnitten,
  Ellipse per PCA, Ecken per Douglas-Peucker; Ergebnis JSON `{v:1, prims:[...]}` in `formulas.recognized_latex` (Typ `figure`, eigene Familie).
- Die Erkennung laeuft in der WebView (JavaScript) und braucht keine Einrichtung; C# ruft `figureRecognizeResult(...)` auf.

## v0.11: Seiten-Objekte
- Tabelle `objects` (kind image|solid, x,y,w,h in Seitenkoordinaten, align, data JSON, deleted). Loeschen setzt nur `deleted=1`.
- `MediaLibrary`: kopiert Originaldateien unveraendert nach `%LOCALAPPDATA%\\MathNotes\\media` (GUID-Name, Endung klein); Formatlisten fuer Browser-Formate
  und Umwandlungsformate. Nicht browser-faehige Formate bekommen eine PNG-Anzeigekopie (`ImageImporter`, Windows.Graphics.Imaging).
- Zeichenflaeche: `ObjectSurface` (unter den Strichen, gleiche Scroll-Transformation). Bilder als `Image`; Koerper werden in der Vorschau-Seite per
  `solidSvgResult` als SVG erzeugt, als Datei abgelegt und als `SvgImageSource` angezeigt.
- Praesentation: Virtueller Host `https://mathnotes.media/` zeigt auf die Medienablage (Vorschau und Praesentationsfenster). `LectureBuilder` ordnet Objekte
  zusammen mit den Strichgruppen per `ReadingOrder` in Zeilen ein; Breite = Anteil an der Seitenbreite (`wfrac`).
- Objektmodus: Schalter 'Objekte verschieben' (Schreiben aus). Griff unten rechts aendert die Groesse bei festem Seitenverhaeltnis.
