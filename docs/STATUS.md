# Implementierungsstatus (ehrlich)

| Funktion | Status |
|---|---|
| SQLite-Speichern/Laden, Neustart-Roundtrip | Vollstaendig implementiert und getestet (Linux) |
| Unveraenderliche Originalstriche | Vollstaendig implementiert und getestet |
| Versionsverlauf Formeln, Nutzerkorrektur | Vollstaendig implementiert und getestet |
| Backup + Integritaetspruefung | Vollstaendig implementiert und getestet (unverschluesselt) |
| LaTeX-/PDF-Export | Vollstaendig implementiert und getestet (pdflatex, Linux) |
| Erkenner-Schnittstelle | Implementiert und getestet; **kein echtes Modell** (NullRecognizer) |
| Handschrifterkennung Mathematik: Windows-eigener Mathe-Erkenner | Nicht moeglich (auf Windows 11 Build 26200 nicht vorhanden, per Skript geprueft) |
| Handschrifterkennung Mathematik: pix2tex (lokal, Python-Sidecar) | Im Praxistest (Nutzer): "f(x)" wurde als "nabla(s)" erkannt, also fuer Handschrift unbrauchbar; als Alternative im Skript behalten |
| Handschrifterkennung Mathematik: TexTeller 3 (lokal, Python-Sidecar, fuer Handschrift trainiert) | Implementiert nach API-Dokumentation (Kandidaten aus zwei Darstellungen, Eingabebild als Debug-Datei); **nie ausgefuehrt, Genauigkeit unbekannt** |
| (alt) pix2tex-Eintrag | Implementiert (Strich-Rasterisierung, Aufruf, Parser, Speicherung, Einrichtungsskript); Rasterisierung/Parser/Fehlerpfade getestet; **echter Modelllauf und Genauigkeit bei Handschrift ungetestet** |
| WinUI-3-Oberflaeche (Strich-Canvas mit Druck, Original links, LaTeX-Feld rechts, Sofort-Speichern) | CI-Build gruen; vom Nutzer manuell geprueft: Start, Stiftschreiben, Speichern-Button |
| C#-Speicherschicht (gleiches SQLite-Schema) + xUnit-Tests | Implementiert; xUnit-Tests laufen in der CI |
| Radierer (Strich-Radierer, Stift-Radierende), Rueckgaengig, Alles loeschen (Soft-Delete, Original bleibt, wiederherstellbar) | Implementiert; Speicher-/Geometrie-Logik getestet (Python lokal, C# in CI), Bedienung ungetestet |
| Neigung, Palm Rejection, Lasso, Farben, Strichstaerken | Noch nicht implementiert |
| Gerenderte Formelvorschau (KaTeX 0.16.11 offline in WebView2) | Implementiert; KaTeX-Rendering per node getestet, WebView2-Anbindung noch ungetestet |
| Windows-Installer, Portable Version | Noch nicht implementiert |
| Windows-CI (Python-Tests, C#-Tests, App-Publish als portable Version) | Vorbereitet, **noch nie gelaufen** |
| Verschluesselung, Auto-Backup, Wissensnetz, Simulation u. a. | Noch nicht implementiert |

## v0.7: mehrere Formeln und Live-Erkennung
| Funktion | Status |
|---|---|
| Striche zu Formeln gruppieren (neben-/untereinander, Lesereihenfolge) | Python-Referenz getestet (8 Faelle); C#-Port mit gleichen Tests, laeuft erst in der CI |
| Zuordnung Gruppen <-> Formeln (Id und Nutzerkorrektur bleiben beim Weiterschreiben erhalten) | Python getestet; C#-Port mit gleichen Tests, laeuft erst in der CI |
| Erkenner als Dauerprozess (Modell einmal laden, Protokoll per JSON-Zeilen) | Protokoll und Fehlerverhalten getestet (mit Test-Erkenner); **echtes TexTeller-Modell hier nie gelaufen** |
| Live-Erkennung (Pause 1 s nach dem Schreiben, nur geaenderte Formeln) | Implementiert, **Bedienung ungetestet** |
| Formelliste mit gerenderter Vorschau, Auswahl, Korrektur, Kandidaten; gestrichelte Rahmen mit Nummern auf der Schreibflaeche | Implementiert, **ungetestet** (C#/WinUI nur in der CI kompiliert) |
| PDF/LaTeX-Export: sichtbare Formeln in Lesereihenfolge | Python getestet; der Export ist weiterhin nur per Kommandozeile erreichbar, nicht aus der App |
| Schreibflaeche = sichtbarer Fensterbereich (App startet maximiert); kein Scrollen/Zoomen | Bekannte Einschraenkung |

## v0.8: Text, Ausrichtung, Praesentation
| Funktion | Status |
|---|---|
| Blocktyp Formel/Text (Schreibmodus fuer neue Bloecke, Typ pro Block aenderbar; Typwechsel leert den Inhalt, Verlauf bleibt) | Speicherlogik getestet (C#-Tests laufen in der CI); Bedienung ungetestet |
| Normaler Text: Windows-Handschrifterkennung (Deutsch bevorzugt), lokal, ohne Einrichtung | Implementiert nach Windows-API-Dokumentation, **nie ausgefuehrt, Genauigkeit unbekannt** |
| Ausrichtung links/Mitte/rechts: automatisch aus der Schreibposition (Drittel der Seitenbreite), pro Block von Hand aenderbar | Logik getestet (CI); Bedienung ungetestet |
| Praesentationsfenster (gesetzte Seite, gross, live; mehrere Bloecke je Zeile mit gemischter Ausrichtung; Schriftgroesse A-/A+; Vollbild per Knopf oder F11) | Datenaufbau getestet (CI); Darstellung/Fenster **ungetestet** |
| PDF/LaTeX-Export beruecksichtigt Text-Bloecke und Ausrichtung | Noch nicht implementiert (Export ist ohnehin nur per Kommandozeile erreichbar) |

Nachtrag v0.8.1: Praesentationsfenster zeigt nur erkannte/korrigierte Inhalte (keine Nummern, keine Handschrift, keine Platzhalter);
aufeinanderfolgende Text-Bloecke einer Zeile werden zu einer Textzeile verbunden (Test in der CI).

## v0.9: scrollende Seite, Textformate, Funktionsgraphen (TikZ)
| Funktion | Status |
|---|---|
| Seite rueckt nach oben, wenn unten geschrieben wird (ab 82 % der Hoehe um 45 %); Mausrad und Pfeil-Knoepfe zum Blaettern; Striche in Seitenkoordinaten | Implementiert, **ungetestet** (nur in der CI kompiliert) |
| Textformat pro Block: Groesse (70-200 %), fett, kursiv, unterstrichen; Groesse auch fuer Formeln/Graphen; wirkt in Arbeitsliste und Praesentation | Speicherlogik getestet (C# in der CI); Darstellung ungetestet |
| Blocktyp Graph: Funktion handschriftlich schreiben (wie eine Formel erkannt), Koordinatensystem mit Kurve wird gezeichnet; mehrere Funktionen mit Komma; Achsenbereiche einstellbar (leer = automatisch) | Parser/Auswertung/Zeichnung/Bereiche: 7 JS-Tests + Bildkontrolle (Tangens, 1/x, Glockenkurve u. a.); Anbindung an die App ungetestet |
| TikZ/pgfplots-Code kopieren (Zwischenablage) | Code-Erzeugung getestet: 8 Beispielfunktionen werden mit echtem LaTeX (pdflatex + pgfplots) kompiliert; Zwischenablage-Knopf ungetestet |
| Freihand-Skizzen zu TikZ/Vektorgrafik erkennen (Geometrie, Schaltungen, Skizzen) | Noch nicht implementiert |
| Export (PDF/LaTeX) kennt Text, Graph, Ausrichtung, Format | Noch nicht implementiert |
Bekannte Grenzen des Graph-Parsers: nur Funktionen y=f(x) mit Variable x (keine impliziten Kurven, keine Parameter wie a, b); Ableitungen, Summen, Integrale werden nicht ausgewertet.

## v0.10: Funktionen mehrerer Variablen, Vektorfunktionen, Freihand-Figuren
| Funktion | Status |
|---|---|
| Flaeche z=f(x,y) (3D, Farbverlauf, Schattierung, drehbar per Knopf), Parameterkurven r(t) in 2D/3D, Vektorfelder F(x,y) und F(x,y,z); Eingabe als y=..., (a,b), <a,b> oder pmatrix/array-Matrix, auch von Hand geschrieben (TexTeller liefert pmatrix) | JS-Tests (13) + Bildkontrolle aller Arten; Anbindung an die App ungetestet |
| TikZ/pgfplots dafuer (surf, addplot3, quiver); Blickwinkel entspricht der App | **21 Beispiele kompilieren mit echtem pdflatex+pgfplots** (CI-Test) |
| Freihand-Figuren: Linie (rastet waagerecht/senkrecht ein), Kreis, Ellipse, Rechteck (auch gedreht), Dreieck/Viereck/Vieleck, sonst geglaettete Freihandlinie; saubere Vektorgrafik + TikZ | Algorithmus: 10 Tests + Trefferquote 83-100 % auf **kuenstlich verwackelten** Strichen; **echte Handschrift ungetestet**; TikZ kompiliert (CI-Test) |
| Blocktyp Figur, Schreibmodus Figur, Drehknoepfe, TikZ-Knopf fuer Graph/Figur in der App | Implementiert, ungetestet (CI kompiliert und testet nur den Kern) |
Bekannte Grenzen: jeder Strich wird einzeln erkannt (Kreis aus zwei Halbbogen bleibt Freihand); Pfeile sind Linien; Vielecke ab 5 Ecken nur bei sauberen Kanten;
Matrizen im Graph-Parser nur als Vektor (2 oder 3 Komponenten); 3D-Zeichnung ohne Verdeckung durch Beschriftung perfekt (Beschriftung kann auf der Flaeche liegen).
Noch nicht: Bilder importieren/zeigen, 3D-Koerper (Wuerfel, Kugel, Zylinder, ...) einfuegen (geplant v0.11, braucht Seiten-Objekte mit Position/Groesse).

## v0.11: Bilder und Koerper auf der Seite, in der Praesentation
| Funktion | Status |
|---|---|
| Koerper einfuegen: Wuerfel, Quader, Pyramide, Prisma, Zylinder, Kegel, Kugel (verdeckte Kanten gestrichelt, drehbar/kippbar, SVG + TikZ) | JS-Tests (6) + Bildkontrolle; **42 TikZ-Dateien kompilieren** (21 Kombinationen x2 Ansichten laufen im Test); Einfuegen in der App ungetestet |
| Bilder importieren: Datei-Dialog (mehrere), Drag&Drop, Zwischenablage (Bild oder kopierte Dateien); PNG, JPG, GIF, BMP, WEBP, SVG, ICO, AVIF direkt; TIFF/HEIC/JXR per Windows-Codec in PNG umgewandelt | Medienablage und Formatlogik getestet (C# in der CI); Dialog, Drop, Zwischenablage, Umwandlung **ungetestet** |
| Objekte auf der Seite: verschieben, Groesse (Griff, +/-), Ausrichtung, Entfernen (nur ausgeblendet, Datei bleibt), Rueckgaengig | Speicherlogik getestet (C# in der CI); Bedienung ungetestet |
| Praesentation zeigt Bilder und Koerper in Lesereihenfolge mit Ausrichtung und Breite wie auf der Seite | Datenaufbau (C# in der CI) und Seite (jsdom-Tests mit allen Blockarten) getestet; Anzeige im Fenster ungetestet |
Grenzen: Bilder werden nicht zugeschnitten oder gedreht; Zeilenzuordnung von Objekten nach Mittelpunkt (ein sehr hohes Bild neben einer Zeile landet oft in eigener Zeile); Originaldateien liegen unveraendert unter %LOCALAPPDATA%\\MathNotes\\media.
