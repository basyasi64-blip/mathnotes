using System.Diagnostics;
using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using MathNotes.Core;
using Microsoft.UI;
using Microsoft.UI.Dispatching;
using Microsoft.UI.Text;
using Microsoft.UI.Windowing;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Microsoft.UI.Xaml.Shapes;
using Microsoft.Web.WebView2.Core;
using Windows.ApplicationModel.DataTransfer;
using Windows.Foundation;
using Windows.Storage;
using Windows.Storage.Pickers;

namespace MathNotes.App;

public sealed partial class MainWindow : Window
{
    private const double EraseRadius = 14;

    private readonly NotebookStore _store;
    private readonly long _page;
    private readonly RecognizerService _service;
    private readonly Microsoft.UI.Dispatching.DispatcherQueue _dispatcher;
    private readonly DispatcherQueueTimer _analysisTimer;

    // Zeichnen / Radieren
    private List<PointData>? _current;
    private Polyline? _currentLine;
    private long _startTicks;
    private bool _erasing;
    private HashSet<long>? _pendingErase;
    private readonly Stack<(char Kind, long Id)> _undo = new();   // 'D' = Strich gezeichnet, 'E' = Radiergruppe

    // Formeln / Erkennung
    private int _generation;
    private bool _analyzing;
    private bool _rerun;
    private bool _forceRecognize;
    private bool _previewReady;
    private bool _updatingUi;
    private bool _draftActive;
    private List<StrokeGroup> _groups = new();
    private List<FormulaRecord> _formulas = new();
    private long? _selectedId;
    private readonly Dictionary<long, string> _states = new();
    private readonly HashSet<string> _failed = new();

    // Praesentation
    private PresentationWindow? _presentation;
    private double _lectureScale = 1.0;

    // Scrollen: die Seite ist laenger als das Fenster; die Striche liegen in Seitenkoordinaten
    private readonly TranslateTransform _scroll = new();
    private double _scrollY;
    private double _contentBottom;

    // Seiten-Objekte (Bilder, Koerper)
    private readonly MediaLibrary _media = new(MediaLibrary.DefaultDir());
    private List<PageObject> _objects = new();
    private readonly Dictionary<long, Image> _objImages = new();
    private long? _selectedObjectId;
    private (long Id, bool Resize, Point Start, double X, double Y, double W, double H)? _objDrag;
    private (double X, double Y, double W, double H)? _dragBox;
    private int _solidRev;

    public MainWindow()
    {
        InitializeComponent();
        Title = "MathNotes";
        if (AppWindow.Presenter is OverlappedPresenter presenter) presenter.Maximize();

        var dbPath = System.IO.Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MathNotes", "notebook.db");
        _store = new NotebookStore(dbPath);
        var nb = _store.FirstNotebook() ?? _store.CreateNotebook("Mein Notizbuch");
        _page = _store.FirstPage(nb);

        _dispatcher = Microsoft.UI.Dispatching.DispatcherQueue.GetForCurrentThread();
        _service = new RecognizerService(
            Pix2TexClient.DefaultPythonPath(),
            System.IO.Path.Combine(AppContext.BaseDirectory, "Assets", "recognizer", "recognize.py"));
        _service.StatusChanged += msg => _dispatcher.TryEnqueue(() => StatusText.Text = msg);

        _analysisTimer = _dispatcher.CreateTimer();
        _analysisTimer.Interval = TimeSpan.FromMilliseconds(1000);
        _analysisTimer.IsRepeating = false;
        _analysisTimer.Tick += async (_, _) => await AnalyzeAsync();

        Closed += (_, _) =>
        {
            _analysisTimer.Stop();
            _presentation?.Close();
            _service.Dispose();
            _store.Dispose();
        };

        ObjectSurface.RenderTransform = _scroll;
        InkSurface.RenderTransform = _scroll;
        OverlaySurface.RenderTransform = _scroll;
        ReloadCanvas();
        ReloadObjects();
        LiveToggle.IsOn = true;
        LiveToggle.Toggled += OnLiveToggled;
        _ = InitPreviewAsync();
        StatusText.Text = $"Datenbank: {dbPath}. Jeder Strich wird sofort gespeichert. " +
                          "Schreibe mehrere Formeln neben- und untereinander (mit etwas Abstand).";
        OnStrokesChanged();
    }

    // ---------------------------------------------------------------- Vorschau (KaTeX in WebView2)

    private async Task InitPreviewAsync()
    {
        try
        {
            await Preview.EnsureCoreWebView2Async();
            var folder = System.IO.Path.Combine(AppContext.BaseDirectory, "Assets", "preview");
            Preview.CoreWebView2.SetVirtualHostNameToFolderMapping(
                "mathnotes.local", folder, CoreWebView2HostResourceAccessKind.Allow);
            Preview.CoreWebView2.SetVirtualHostNameToFolderMapping(
                "mathnotes.media", _media.Dir, CoreWebView2HostResourceAccessKind.Allow);
            Preview.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
            Preview.CoreWebView2.WebMessageReceived += (_, args) =>
            {
                if (long.TryParse(args.TryGetWebMessageAsString(), out var id)) SelectFormula(id);
            };
            Preview.NavigationCompleted += async (_, _) =>
            {
                _previewReady = true;
                ReloadObjects();   // Koerper brauchen die Vorschau-Seite zum Zeichnen
                await RefreshPreviewAsync();
            };
            Preview.Source = new Uri("https://mathnotes.local/preview.html");
        }
        catch (Exception ex)
        {
            StatusText.Text = "Formelvorschau nicht verfuegbar: " + ex.Message;
        }
    }

    private static string KindFromIndex(int i) => i switch { 1 => "text", 2 => "graph", 3 => "figure", _ => "formula" };
    private static int IndexFromKind(string k) => k switch { "text" => 1, "graph" => 2, "figure" => 3, _ => 0 };
    private string DefaultKind => KindFromIndex(ModeBox.SelectedIndex);

    private Task PushLectureAsync() =>
        _presentation is null
            ? Task.CompletedTask
            : _presentation.PushAsync(LectureBuilder.Build(_groups, _formulas, _objects, Math.Max(Viewport.ActualWidth, 1), _lectureScale));

    private async Task RefreshPreviewAsync()
    {
        _ = PushLectureAsync();
        if (!_previewReady) return;
        try
        {
            var items = new JsonArray();
            for (var i = 0; i < _formulas.Count; i++)
            {
                var f = _formulas[i];
                var isSel = _selectedId == f.Id;
                var draft = isSel && _draftActive;
                var latex = draft ? LatexBox.Text : f.CurrentLatex;
                _states.TryGetValue(f.Id, out var running);

                string state;
                if (draft) state = "bearbeitet, noch nicht gespeichert";
                else if (f.EditedLatex is not null) state = "von dir korrigiert";
                else if (f.RecognizedLatex is not null) state = "erkannt (ungeprueft)";
                else state = running ?? "wartet auf Erkennung";
                if (running is not null && f.CurrentLatex is not null && !draft) state += " | " + running;

                items.Add(new JsonObject
                {
                    ["id"] = f.Id,
                    ["n"] = i + 1,
                    ["latex"] = latex ?? "",
                    ["state"] = state,
                    ["selected"] = isSel,
                    ["kind"] = f.Kind,
                    ["props"] = f.Props.ToNode(),
                    ["align"] = i < _groups.Count
                        ? BlockAlignment.Resolve(f.Align, _groups[i].Box, Math.Max(Viewport.ActualWidth, 1))
                        : "center",
                });
            }
            await Preview.CoreWebView2.ExecuteScriptAsync("renderAll(" + items.ToJsonString() + ")");
        }
        catch (Exception ex)
        {
            StatusText.Text = "Vorschau-Fehler: " + ex.Message;
        }
    }

    // ---------------------------------------------------------------- Formel-Auswahl und Bearbeitung

    private void SelectFormula(long id)
    {
        _selectedObjectId = null;
        ObjectPanel.Visibility = Visibility.Collapsed;
        var f = _formulas.FirstOrDefault(x => x.Id == id);
        if (f is null) return;
        _selectedId = id;
        _draftActive = false;
        SetEditorFor(f);
        DrawOverlay();
        _ = RefreshPreviewAsync();
    }

    private void SetEditorFor(FormulaRecord f)
    {
        _updatingUi = true;
        var idx = _formulas.FindIndex(x => x.Id == f.Id);
        SelectedLabel.Text = $"Block {idx + 1} ({(f.Kind == "text" ? "Text" : f.Kind == "graph" ? "Graph" : f.Kind == "figure" ? "Figur" : "Formel")})" +
            (f.EditedLatex is not null ? " (von dir korrigiert)"
             : f.RecognizedLatex is not null ? " (erkannt, ungeprueft)" : "");
        KindBox.IsEnabled = true;
        AlignBox.IsEnabled = true;
        KindBox.SelectedIndex = IndexFromKind(f.Kind);
        var pr = f.Props;
        var isText = f.Kind == "text";
        SizeBox.IsEnabled = true;
        SizeBox.SelectedIndex = NearestScaleIndex(pr.Scale);
        BoldToggle.IsEnabled = ItalicToggle.IsEnabled = UnderlineToggle.IsEnabled = isText;
        BoldToggle.IsChecked = pr.Bold;
        ItalicToggle.IsChecked = pr.Italic;
        UnderlineToggle.IsChecked = pr.Underline;
        GraphPanel.Visibility = f.Kind == "graph" ? Visibility.Visible : Visibility.Collapsed;
        XMinBox.Text = pr.XMin?.ToString(CultureInfo.InvariantCulture) ?? "";
        XMaxBox.Text = pr.XMax?.ToString(CultureInfo.InvariantCulture) ?? "";
        YMinBox.Text = pr.YMin?.ToString(CultureInfo.InvariantCulture) ?? "";
        YMaxBox.Text = pr.YMax?.ToString(CultureInfo.InvariantCulture) ?? "";
        AlignBox.SelectedIndex = f.Align switch { "left" => 1, "center" => 2, "right" => 3, _ => 0 };
        LatexBox.PlaceholderText = f.Kind == "text" ? "Text des Blocks" : f.Kind == "figure" ? "Figur wird aus den Strichen erkannt" : f.Kind == "graph" ? "Funktion, z. B. f(x)=x^2 oder \\sin x (mehrere mit Komma)" : "LaTeX der gewaehlten Formel";
        LatexBox.IsEnabled = true;
        SaveButton.IsEnabled = true;
        var isFigure = f.Kind == "figure";
        TikzButton.Visibility = f.Kind == "graph" || isFigure ? Visibility.Visible : Visibility.Collapsed;
        LatexBox.IsReadOnly = isFigure;
        SaveButton.IsEnabled = !isFigure;
        LatexBox.Text = isFigure ? FigureSummary(f.CurrentLatex) : f.CurrentLatex ?? "";
        CandidateBox.Items.Clear();
        var cands = new[] { f.RecognizedLatex }.Concat(f.Alternatives)
            .Where(t => !string.IsNullOrWhiteSpace(t)).Distinct().ToList();
        foreach (var c in cands) CandidateBox.Items.Add(c);
        CandidateBox.Visibility = cands.Count > 1 ? Visibility.Visible : Visibility.Collapsed;
        CandidateBox.SelectedIndex = -1;
        _updatingUi = false;
    }

    private void ClearEditor()
    {
        _updatingUi = true;
        _selectedId = null;
        _draftActive = false;
        SelectedLabel.Text = "Kein Block gewaehlt (in der Liste oben anklicken)";
        KindBox.IsEnabled = false;
        AlignBox.IsEnabled = false;
        SizeBox.IsEnabled = false;
        BoldToggle.IsEnabled = false;
        ItalicToggle.IsEnabled = false;
        UnderlineToggle.IsEnabled = false;
        GraphPanel.Visibility = Visibility.Collapsed;
        TikzButton.Visibility = Visibility.Collapsed;
        LatexBox.IsReadOnly = false;
        LatexBox.Text = "";
        LatexBox.IsEnabled = false;
        SaveButton.IsEnabled = false;
        CandidateBox.Items.Clear();
        CandidateBox.Visibility = Visibility.Collapsed;
        _updatingUi = false;
    }

    private async void OnLatexChanged(object sender, TextChangedEventArgs e)
    {
        if (_updatingUi || _selectedId is null) return;
        var f = _formulas.FirstOrDefault(x => x.Id == _selectedId);
        if (f is null || f.Kind == "figure") return;   // Figuren haben keinen Text zum Bearbeiten
        _draftActive = LatexBox.Text != (f.CurrentLatex ?? "");   // nur echte Aenderungen sind ein Entwurf
        await RefreshPreviewAsync();
    }

    private void OnCandidateChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_updatingUi || CandidateBox.SelectedItem is not string latex) return;
        LatexBox.Text = latex;
    }

    private void OnKindChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_updatingUi || _selectedId is not long id) return;
        var kind = KindFromIndex(KindBox.SelectedIndex);
        var cur = _formulas.FirstOrDefault(x => x.Id == id);
        if (cur is null || cur.Kind == kind) return;
        _store.SetKind(id, kind);   // Inhalt wird geleert, der Verlauf bleibt erhalten
        _failed.RemoveWhere(k => k.StartsWith(id + "|"));
        _draftActive = false;
        var rec = _store.GetFormula(id);
        if (rec is not null) ReplaceFormula(rec);
        OnStrokesChanged();
        StatusText.Text = "Typ geaendert. Der Block wird neu erkannt.";
    }

    private async void OnAlignChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_updatingUi || _selectedId is not long id) return;
        string? align = AlignBox.SelectedIndex switch { 1 => "left", 2 => "center", 3 => "right", _ => null };
        _store.SetAlign(id, align);
        var rec = _store.GetFormula(id);
        if (rec is not null) ReplaceFormula(rec);
        await RefreshPreviewAsync();
    }

    private async void OnOpenPresentation(object sender, RoutedEventArgs e)
    {
        if (_presentation is null)
        {
            _presentation = new PresentationWindow();
            _presentation.Closed += (_, _) => _presentation = null;
        }
        _presentation.Activate();
        await PushLectureAsync();
        StatusText.Text = "Praesentationsfenster geoeffnet. Auf den Projektor ziehen und 'Vollbild' (oder F11) waehlen.";
    }

    private void OnToggleFullscreen(object sender, RoutedEventArgs e) => _presentation?.ToggleFullScreen();

    private async void OnScaleUp(object sender, RoutedEventArgs e)
    {
        _lectureScale = Math.Clamp(_lectureScale + 0.1, 0.5, 2.5);
        await PushLectureAsync();
    }

    private async void OnScaleDown(object sender, RoutedEventArgs e)
    {
        _lectureScale = Math.Clamp(_lectureScale - 0.1, 0.5, 2.5);
        await PushLectureAsync();
    }

    private async Task<RecognitionOutcome> RecognizeFigureAsync(IReadOnlyList<StrokeData> strokes)
    {
        RecognitionOutcome Fail(string msg) => new("geometrie", "1", Array.Empty<RecognitionCandidate>(), msg);
        if (!_previewReady) return Fail("Vorschau noch nicht bereit");
        try
        {
            var arr = new JsonArray();
            foreach (var st in strokes)
            {
                var pts = new JsonArray();
                foreach (var p in st.Points) pts.Add(new JsonArray(p.X, p.Y));
                arr.Add(new JsonObject { ["p"] = pts });
            }
            var raw = await Preview.CoreWebView2.ExecuteScriptAsync("JSON.stringify(figureRecognizeResult(" + arr.ToJsonString() + "))");
            var res = JsonNode.Parse(JsonSerializer.Deserialize<string>(raw)!)!.AsObject();
            if (res["ok"]!.GetValue<bool>())
                return new RecognitionOutcome("geometrie", "1",
                    new[] { new RecognitionCandidate(res["content"]!.GetValue<string>(), null) }, null);
            return Fail(res["error"]?.GetValue<string>() ?? "keine Figur erkannt");
        }
        catch (Exception ex)
        {
            return Fail($"{ex.GetType().Name}: {ex.Message}");
        }
    }

    /// <summary>Kurzbeschreibung fuer das Textfeld, z. B. "3 Formen: Kreis, Rechteck, Linie".</summary>
    private static string FigureSummary(string? content)
    {
        if (string.IsNullOrWhiteSpace(content)) return "";
        try
        {
            var prims = JsonNode.Parse(content)!["prims"]!.AsArray();
            var names = prims.Select(p => p!["t"]!.GetValue<string>() switch
            {
                "line" => "Linie",
                "circle" => "Kreis",
                "ellipse" => "Ellipse",
                "rect" => "Rechteck",
                "poly" => p["pts"]!.AsArray().Count switch { 3 => "Dreieck", 4 => "Viereck", _ => "Vieleck" },
                _ => "Freihandlinie",
            });
            return $"{prims.Count} Form(en): {string.Join(", ", names)}";
        }
        catch
        {
            return "(Figur)";
        }
    }

    private async void OnRotateLeft(object sender, RoutedEventArgs e) => await UpdatePropsAsync(p => p with { Az = (p.Az ?? 30) - 15 });

    private async void OnRotateRight(object sender, RoutedEventArgs e) => await UpdatePropsAsync(p => p with { Az = (p.Az ?? 30) + 15 });

    private async void OnTiltUp(object sender, RoutedEventArgs e) => await UpdatePropsAsync(p => p with { El = Math.Min((p.El ?? 25) + 10, 85) });

    private async void OnTiltDown(object sender, RoutedEventArgs e) => await UpdatePropsAsync(p => p with { El = Math.Max((p.El ?? 25) - 10, 5) });

    private static int NearestScaleIndex(double scale)
    {
        var best = 0;
        for (var i = 1; i < BlockProps.ScaleSteps.Length; i++)
            if (Math.Abs(BlockProps.ScaleSteps[i] - scale) < Math.Abs(BlockProps.ScaleSteps[best] - scale)) best = i;
        return best;
    }

    private async Task UpdatePropsAsync(Func<BlockProps, BlockProps> change)
    {
        if (_selectedId is not long id) return;
        var f = _formulas.FirstOrDefault(x => x.Id == id);
        if (f is null) return;
        _store.SetProps(id, change(f.Props));
        var rec = _store.GetFormula(id);
        if (rec is not null) ReplaceFormula(rec);
        await RefreshPreviewAsync();
    }

    private async void OnSizeChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_updatingUi || SizeBox.SelectedIndex < 0) return;
        var scale = BlockProps.ScaleSteps[SizeBox.SelectedIndex];
        await UpdatePropsAsync(p => p with { Scale = scale });
    }

    private async void OnBoldClick(object sender, RoutedEventArgs e)
    {
        var v = BoldToggle.IsChecked == true;
        await UpdatePropsAsync(p => p with { Bold = v });
    }

    private async void OnItalicClick(object sender, RoutedEventArgs e)
    {
        var v = ItalicToggle.IsChecked == true;
        await UpdatePropsAsync(p => p with { Italic = v });
    }

    private async void OnUnderlineClick(object sender, RoutedEventArgs e)
    {
        var v = UnderlineToggle.IsChecked == true;
        await UpdatePropsAsync(p => p with { Underline = v });
    }

    private async void OnRangeChanged(object sender, RoutedEventArgs e)
    {
        double? Parse(TextBox b) =>
            double.TryParse(b.Text.Trim().Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var v) ? v : null;
        var x0 = Parse(XMinBox);
        var x1 = Parse(XMaxBox);
        var y0 = Parse(YMinBox);
        var y1 = Parse(YMaxBox);
        await UpdatePropsAsync(p => p with { XMin = x0, XMax = x1, YMin = y0, YMax = y1 });
    }

    private async void OnCopyTikz(object sender, RoutedEventArgs e)
    {
        if (_selectedId is not long id || !_previewReady) return;
        var f = _formulas.FirstOrDefault(x => x.Id == id);
        if (f is null || (f.Kind != "graph" && f.Kind != "figure")) return;
        try
        {
            var latex = _draftActive && f.Kind == "graph" ? LatexBox.Text : f.CurrentLatex ?? "";
            var js = f.Kind == "figure"
                ? $"JSON.stringify(figureTikzResult({JsonSerializer.Serialize(latex)}))"
                : $"JSON.stringify(graphTikzResult({JsonSerializer.Serialize(latex)}, {f.Props.ToNode().ToJsonString()}))";
            var raw = await Preview.CoreWebView2.ExecuteScriptAsync(js);   // liefert einen JSON-String
            var res = JsonNode.Parse(JsonSerializer.Deserialize<string>(raw)!)!.AsObject();
            if (res["ok"]!.GetValue<bool>())
            {
                var package = new DataPackage();
                package.SetText(res["text"]!.GetValue<string>());
                Clipboard.SetContent(package);
                StatusText.Text = "TikZ-Code kopiert. In LaTeX einfuegen; benoetigt \\usepackage{pgfplots} (Graph) bzw. \\usepackage{tikz} (Figur).";
            }
            else
            {
                StatusText.Text = "TikZ nicht moeglich: " + res["error"]!.GetValue<string>();
            }
        }
        catch (Exception ex)
        {
            StatusText.Text = "TikZ-Fehler: " + ex.Message;
        }
    }

    private async void OnSaveFormula(object sender, RoutedEventArgs e)
    {
        if (_selectedId is not long id) return;
        _store.EditFormula(id, LatexBox.Text);
        _draftActive = false;
        var rec = _store.GetFormula(id);
        if (rec is not null)
        {
            ReplaceFormula(rec);
            SetEditorFor(rec);
        }
        await RefreshPreviewAsync();
        StatusText.Text = "Korrektur gespeichert (Verlauf bleibt erhalten).";
    }

    private void ReplaceFormula(FormulaRecord rec)
    {
        var idx = _formulas.FindIndex(x => x.Id == rec.Id);
        if (idx < 0) return;
        _formulas[idx] = rec;
        if (_selectedId == rec.Id && !_draftActive) SetEditorFor(rec);
    }

    // ---------------------------------------------------------------- Analyse (Gruppieren + Live-Erkennung)

    private void OnStrokesChanged()
    {
        _generation++;
        _analysisTimer.Stop();
        _analysisTimer.Start();
    }

    private void OnLiveToggled(object sender, RoutedEventArgs e)
    {
        if (LiveToggle.IsOn) OnStrokesChanged();
    }

    private async void OnRecognizeNow(object sender, RoutedEventArgs e)
    {
        _failed.Clear();
        _forceRecognize = true;
        await AnalyzeAsync();
    }

    private async Task AnalyzeAsync()
    {
        if (_analyzing)
        {
            _rerun = true;
            return;
        }
        _analyzing = true;
        try
        {
            do
            {
                _rerun = false;
                await AnalyzeOnceAsync();
            } while (_rerun);
        }
        catch (Exception ex)
        {
            StatusText.Text = "Analysefehler: " + ex.Message;
        }
        finally
        {
            _analyzing = false;
            _forceRecognize = false;
        }
    }

    private static string FailKey(FormulaRecord f) => $"{f.Id}|{string.Join(",", f.StrokeIds)}";

    private async Task AnalyzeOnceAsync()
    {
        var gen = _generation;
        var visible = _store.Strokes(_page);
        _groups = StrokeGrouping.Group(visible);
        _formulas = _store.SyncFormulas(_page, _groups.Select(g => g.Ids).ToList(), DefaultKind);
        _objects = _store.Objects(_page);
        if (_selectedId is long sel && !_formulas.Any(f => f.Id == sel)) ClearEditor();
        DrawOverlay();
        await RefreshPreviewAsync();

        if (_groups.Count == 0)
        {
            StatusText.Text = "Schreibe eine Formel.";
            return;
        }
        if (!(LiveToggle.IsOn || _forceRecognize))
        {
            StatusText.Text = $"{_groups.Count} Formel(n) gefunden. Live-Erkennung ist aus ('Jetzt erkennen' benutzen).";
            return;
        }

        var todo = _formulas.Where(f => f.NeedsRecognition && !_failed.Contains(FailKey(f))).ToList();
        if (todo.Count == 0)
        {
            StatusText.Text = $"{_groups.Count} Block/Bloecke. Alles erkannt (ungeprueft). Anklicken zum Pruefen oder Korrigieren.";
            return;
        }

        var byId = visible.ToDictionary(s => s.Id, s => s.Stroke);
        var needsSetup = false;
        foreach (var f in todo)
        {
            if (gen != _generation) return;   // es wurde weitergeschrieben: der Timer startet eine neue Analyse
            var strokes = f.StrokeIds.Where(byId.ContainsKey).Select(i => byId[i]).ToList();

            RecognitionOutcome outcome;
            if (f.Kind == "text")
            {
                _states[f.Id] = "Text wird erkannt ...";
                await RefreshPreviewAsync();
                outcome = await InkTextRecognizer.RecognizeAsync(strokes);   // Windows, lokal, ohne Einrichtung
            }
            else if (f.Kind == "figure")
            {
                _states[f.Id] = "Figur wird erkannt ...";
                await RefreshPreviewAsync();
                outcome = await RecognizeFigureAsync(strokes);   // reine Geometrie in der Vorschau-Seite, ohne Einrichtung
            }
            else if (!_service.IsInstalled)
            {
                needsSetup = true;
                _failed.Add(FailKey(f));
                _states[f.Id] = "Formel-Erkennung noch nicht eingerichtet";
                continue;
            }
            else
            {
                _states[f.Id] = "wird erkannt ...";
                StatusText.Text = "Erkennung laeuft (lokal) ...";
                await RefreshPreviewAsync();
                outcome = await _service.RecognizeAsync(strokes);
            }

            if (outcome.Recognized)
            {
                _store.SaveRecognitionFor(f.Id, f.StrokeIds, outcome);
                _states.Remove(f.Id);
                var rec = _store.GetFormula(f.Id);
                if (rec is not null) ReplaceFormula(rec);
            }
            else
            {
                _failed.Add(FailKey(f));
                _states[f.Id] = outcome.Error is null ? "nichts erkannt" : "Fehler: " + outcome.Error;
            }
            await RefreshPreviewAsync();
        }
        await RefreshPreviewAsync();
        StatusText.Text = needsSetup
            ? "Formeln brauchen die Formel-Erkennung: bitte 'Erkennung einrichten...' waehlen. (Text funktioniert ohne Einrichtung.)"
            : "Erkennung fertig (ungeprueft). Block in der Liste anklicken, um ihn zu pruefen oder zu korrigieren.";
    }

    private void DrawOverlay()
    {
        OverlaySurface.Children.Clear();
        for (var i = 0; i < _groups.Count; i++)
        {
            var b = _groups[i].Box;
            var isSel = i < _formulas.Count && _formulas[i].Id == _selectedId;
            var brush = new SolidColorBrush(isSel ? Colors.OrangeRed : Colors.DodgerBlue);
            var rect = new Rectangle
            {
                Width = b.MaxX - b.MinX + 12,
                Height = b.MaxY - b.MinY + 12,
                Stroke = brush,
                StrokeThickness = isSel ? 2 : 1,
                StrokeDashArray = new DoubleCollection { 4, 3 },
                RadiusX = 4,
                RadiusY = 4,
            };
            Canvas.SetLeft(rect, b.MinX - 6);
            Canvas.SetTop(rect, b.MinY - 6);
            OverlaySurface.Children.Add(rect);

            var label = new TextBlock
            {
                Text = (i + 1).ToString(),
                Foreground = brush,
                FontSize = 12,
                FontWeight = FontWeights.SemiBold,
            };
            Canvas.SetLeft(label, b.MinX - 6);
            Canvas.SetTop(label, b.MinY - 22);
            OverlaySurface.Children.Add(label);
        }

        if (_selectedObjectId is long oid && _objects.FirstOrDefault(x => x.Id == oid) is PageObject so)
        {
            var box = _dragBox ?? (so.X, so.Y, so.W, so.H);
            var frame = new Rectangle
            {
                Width = box.W,
                Height = box.H,
                Stroke = new SolidColorBrush(Colors.OrangeRed),
                StrokeThickness = 2,
                StrokeDashArray = new DoubleCollection { 5, 3 },
            };
            Canvas.SetLeft(frame, box.X);
            Canvas.SetTop(frame, box.Y);
            OverlaySurface.Children.Add(frame);
            var handle = new Rectangle { Width = 14, Height = 14, Fill = new SolidColorBrush(Colors.OrangeRed) };
            Canvas.SetLeft(handle, box.X + box.W - 7);
            Canvas.SetTop(handle, box.Y + box.H - 7);
            OverlaySurface.Children.Add(handle);
        }
    }

    // ---------------------------------------------------------------- Einrichtung der Erkennung

    private async void OnSetupRecognizer(object sender, RoutedEventArgs e)
    {
        var dialog = new ContentDialog
        {
            XamlRoot = Content.XamlRoot,
            Title = "Erkennung einrichten",
            Content = "Es wird eine lokale Python-Umgebung angelegt und die Erkennung TexTeller installiert (auch fuer Handschrift).\n\n" +
                      "Downloads (einmalig, zusammen einige GB):\n" +
                      "- Python-Pakete von pypi.org (u. a. PyTorch, TexTeller)\n" +
                      "- Modellgewichte (ca. 1,2 GB) von huggingface.co\n\n" +
                      "Es werden keine Notizen oder Striche uebertragen. Die Erkennung selbst laeuft offline.",
            PrimaryButtonText = "Einrichten",
            CloseButtonText = "Abbrechen",
            DefaultButton = ContentDialogButton.Close,
        };
        if (await dialog.ShowAsync() != ContentDialogResult.Primary) return;
        var script = System.IO.Path.Combine(AppContext.BaseDirectory, "Assets", "recognizer", "setup-recognizer.ps1");
        Process.Start(new ProcessStartInfo("powershell.exe")
        {
            UseShellExecute = true,
            Arguments = $"-NoProfile -ExecutionPolicy Bypass -File \"{script}\"",
        });
        StatusText.Text = "Einrichtung laeuft in einem eigenen Fenster. Danach 'Jetzt erkennen' waehlen.";
    }

    // ---------------------------------------------------------------- Scrollen (Seite wandert nach oben)

    private void OnViewportSizeChanged(object sender, SizeChangedEventArgs e) =>
        Viewport.Clip = new RectangleGeometry { Rect = new Rect(0, 0, e.NewSize.Width, e.NewSize.Height) };

    private double MaxScroll() => Math.Max(0, _contentBottom + 0.6 * Viewport.ActualHeight - Viewport.ActualHeight);

    private void ApplyScroll()
    {
        _scroll.Y = -_scrollY;
        _ = RefreshPreviewAsync();   // haelt die Ausrichtung (Seitenbreite) aktuell
    }

    private void ScrollManual(double y)
    {
        _scrollY = Math.Clamp(y, 0, MaxScroll());
        ApplyScroll();
    }

    private void OnScrollUp(object sender, RoutedEventArgs e) => ScrollManual(_scrollY - 0.7 * Viewport.ActualHeight);

    private void OnScrollDown(object sender, RoutedEventArgs e) => ScrollManual(_scrollY + 0.7 * Viewport.ActualHeight);

    private void OnWheel(object sender, PointerRoutedEventArgs e)
    {
        var delta = e.GetCurrentPoint(Viewport).Properties.MouseWheelDelta;   // +120 pro Raste nach oben
        ScrollManual(_scrollY - delta);
        e.Handled = true;
    }

    /// <summary>Wird unten geschrieben, rueckt die Seite nach oben, damit unten wieder Platz ist.</summary>
    private void AutoScrollIfNeeded(double lowestPageY)
    {
        var h = Viewport.ActualHeight;
        if (h <= 0) return;
        if (lowestPageY - _scrollY > 0.82 * h)
        {
            _scrollY += 0.45 * h;
            _scroll.Y = -_scrollY;
        }
    }

    private Point PagePos(PointerRoutedEventArgs e)
    {
        var p = e.GetCurrentPoint(Viewport).Position;
        return new Point(p.X, p.Y + _scrollY);   // Seitenkoordinaten (unabhaengig vom aktuellen Scroll)
    }

    // ---------------------------------------------------------------- Objekte: Bilder und Koerper

    private static string SolidName(string? type) => type switch
    {
        "cube" => "Wuerfel",
        "cuboid" => "Quader",
        "pyramid" => "Pyramide",
        "prism" => "Prisma",
        "cylinder" => "Zylinder",
        "cone" => "Kegel",
        "sphere" => "Kugel",
        _ => "Koerper",
    };

    private void ReloadObjects()
    {
        _objects = _store.Objects(_page);
        ObjectSurface.Children.Clear();
        _objImages.Clear();
        foreach (var o in _objects)
        {
            var img = new Image { Width = o.W, Height = o.H, Stretch = Stretch.Uniform, Tag = o.Id };
            Canvas.SetLeft(img, o.X);
            Canvas.SetTop(img, o.Y);
            ObjectSurface.Children.Add(img);
            _objImages[o.Id] = img;
            _contentBottom = Math.Max(_contentBottom, o.Y + o.H);
            if (o.Kind == "image") SetImageSource(img, o);
            else _ = RenderSolidImageAsync(o, img);
        }
    }

    private void SetImageSource(Image img, PageObject o)
    {
        var file = o.File;
        if (file is null) return;
        var path = _media.PathOf(file);
        if (!File.Exists(path)) return;   // Datei fehlt: leere Flaeche statt Absturz
        img.Source = path.EndsWith(".svg", StringComparison.OrdinalIgnoreCase)
            ? (ImageSource)new SvgImageSource(new Uri(path))
            : new BitmapImage(new Uri(path));
    }

    /// <summary>Koerper werden in der Vorschau-Seite (JavaScript) als SVG erzeugt und als Datei fuer die Zeichenflaeche abgelegt.</summary>
    private async Task RenderSolidImageAsync(PageObject o, Image img)
    {
        if (!_previewReady) return;   // wird nach dem Laden der Vorschau erneut versucht
        try
        {
            var raw = await Preview.CoreWebView2.ExecuteScriptAsync(
                "JSON.stringify(solidSvgResult(" + o.DataNode().ToJsonString() + "))");
            var res = JsonNode.Parse(JsonSerializer.Deserialize<string>(raw)!)!.AsObject();
            if (!res["ok"]!.GetValue<bool>())
            {
                StatusText.Text = "Koerper-Fehler: " + res["error"];
                return;
            }
            var path = _media.PathOf($"solid_{o.Id}_{++_solidRev}.svg");
            await File.WriteAllTextAsync(path, res["svg"]!.GetValue<string>());
            img.Source = new SvgImageSource(new Uri(path));
        }
        catch (Exception ex)
        {
            StatusText.Text = "Koerper-Fehler: " + ex.Message;
        }
    }

    /// <summary>Breite vorgeben, Hoehe aus dem Seitenverhaeltnis der Zeichnung berechnen.</summary>
    private async Task<(double W, double H)> SolidSizeAsync(string dataJson, double width)
    {
        try
        {
            var raw = await Preview.CoreWebView2.ExecuteScriptAsync("JSON.stringify(solidSvgResult(" + dataJson + "))");
            var res = JsonNode.Parse(JsonSerializer.Deserialize<string>(raw)!)!.AsObject();
            if (res["ok"]!.GetValue<bool>())
                return (width, width * res["h"]!.GetValue<double>() / res["w"]!.GetValue<double>());
        }
        catch
        {
            // Standardgroesse
        }
        return (width, width);
    }

    private void AddObject(string kind, double w, double h, string dataJson, Point? at)
    {
        var x = at?.X ?? Math.Max(10, (Viewport.ActualWidth - w) / 2);
        var y = at?.Y ?? _scrollY + Math.Max(10, 0.12 * Viewport.ActualHeight);
        var id = _store.AddObject(_page, kind, x, y, w, h, dataJson);
        _undo.Push(('A', id));
        ReloadObjects();
        OnObjectsChanged();
        SelectObject(id);
        StatusText.Text = "Eingefuegt. Zum Verschieben 'Objekte verschieben' einschalten (Ziehen = verschieben, Quadrat unten rechts = Groesse).";
    }

    private async void OnInsertSolid(object sender, RoutedEventArgs e)
    {
        if (sender is not MenuFlyoutItem item || item.Tag is not string type) return;
        if (!_previewReady) { StatusText.Text = "Die Vorschau ist noch nicht bereit."; return; }
        var data = new JsonObject { ["type"] = type, ["az"] = 30, ["el"] = 25 }.ToJsonString();
        var (w, h) = await SolidSizeAsync(data, 240);
        AddObject("solid", w, h, data, null);
    }

    private async Task AddImageAsync(string path, Point? at)
    {
        try
        {
            var ext = System.IO.Path.GetExtension(path).ToLowerInvariant();
            if (!MediaLibrary.IsSupported(ext))
            {
                StatusText.Text = $"Dateiformat '{ext}' wird nicht unterstuetzt.";
                return;
            }
            var (stored, original) = _media.Import(path);   // Originaldatei bleibt unveraendert erhalten
            var display = stored;
            (int W, int H) size;
            if (MediaLibrary.IsWebFormat(ext))
            {
                size = await ImageImporter.ReadSizeAsync(_media.PathOf(stored));
            }
            else
            {
                var conv = await ImageImporter.ConvertToPngAsync(_media.PathOf(stored), _media);   // Anzeigekopie (z. B. aus TIFF)
                display = conv.Name;
                size = (conv.W, conv.H);
            }
            AddImageObject(display, original, size.W, size.H, at);
        }
        catch (Exception ex)
        {
            StatusText.Text = "Bild konnte nicht eingefuegt werden (" + System.IO.Path.GetFileName(path) + "): " + ex.Message;
        }
    }

    private void AddImageObject(string file, string name, int pixelW, int pixelH, Point? at)
    {
        var w = Math.Min(pixelW, Math.Max(120, 0.45 * Viewport.ActualWidth));
        var h = w * pixelH / Math.Max(pixelW, 1);
        var maxH = Math.Max(120, 0.8 * Viewport.ActualHeight);
        if (h > maxH) { w = w * maxH / h; h = maxH; }
        AddObject("image", w, h, new JsonObject { ["file"] = file, ["name"] = name }.ToJsonString(), at);
    }

    private async void OnInsertImageFile(object sender, RoutedEventArgs e)
    {
        var picker = new FileOpenPicker { SuggestedStartLocation = PickerLocationId.PicturesLibrary };
        WinRT.Interop.InitializeWithWindow.Initialize(picker, WinRT.Interop.WindowNative.GetWindowHandle(this));
        foreach (var ext in MediaLibrary.AllFormats) picker.FileTypeFilter.Add(ext);
        var files = await picker.PickMultipleFilesAsync();
        var i = 0;
        foreach (var f in files)
        {
            await AddImageAsync(f.Path, i == 0 ? null : new Point(60 + 30 * i, _scrollY + 60 + 30 * i));
            i++;
        }
    }

    private async void OnInsertImageClipboard(object sender, RoutedEventArgs e)
    {
        try
        {
            var view = Clipboard.GetContent();
            if (view.Contains(StandardDataFormats.StorageItems))
            {
                var items = await view.GetStorageItemsAsync();
                var n = 0;
                foreach (var f in items.OfType<StorageFile>().Where(sf => MediaLibrary.IsSupported(System.IO.Path.GetExtension(sf.Path))))
                {
                    await AddImageAsync(f.Path, n == 0 ? null : new Point(60 + 30 * n, _scrollY + 60 + 30 * n));
                    n++;
                }
                if (n > 0) return;
            }
            if (view.Contains(StandardDataFormats.Bitmap))
            {
                var reference = await view.GetBitmapAsync();
                using var stream = await reference.OpenReadAsync();
                var saved = await ImageImporter.SavePngAsync(stream, _media);
                AddImageObject(saved.Name, "Zwischenablage.png", saved.W, saved.H, null);
                return;
            }
            StatusText.Text = "In der Zwischenablage ist kein Bild.";
        }
        catch (Exception ex)
        {
            StatusText.Text = "Zwischenablage: " + ex.Message;
        }
    }

    private void OnDragOver(object sender, DragEventArgs e)
    {
        if (e.DataView.Contains(StandardDataFormats.StorageItems))
        {
            e.AcceptedOperation = DataPackageOperation.Copy;
            e.DragUIOverride.Caption = "Bild einfuegen";
        }
    }

    private async void OnDrop(object sender, DragEventArgs e)
    {
        if (!e.DataView.Contains(StandardDataFormats.StorageItems)) return;
        var pos = e.GetPosition(Viewport);
        var items = await e.DataView.GetStorageItemsAsync();
        var i = 0;
        foreach (var f in items.OfType<StorageFile>())
        {
            await AddImageAsync(f.Path, new Point(pos.X + 30 * i, pos.Y + _scrollY + 30 * i));
            i++;
        }
    }

    private void OnObjectToggle(object sender, RoutedEventArgs e)
    {
        if (ObjectToggle.IsChecked == true)
            StatusText.Text = "Objekte verschieben: Objekt anklicken und ziehen, orangefarbenes Quadrat unten rechts = Groesse. Schreiben ist ausgeschaltet.";
        else
            DeselectObject();
    }

    private void SelectObject(long id)
    {
        var o = _objects.FirstOrDefault(x => x.Id == id);
        if (o is null) return;
        ClearEditor();
        _selectedObjectId = id;
        ObjectPanel.Visibility = Visibility.Visible;
        var data = o.DataNode();
        ObjectLabel.Text = o.Kind == "image"
            ? "Bild: " + (data["name"]?.GetValue<string>() ?? "")
            : "Koerper: " + SolidName(data["type"]?.GetValue<string>());
        _updatingUi = true;
        ObjAlignBox.SelectedIndex = o.Align switch { "left" => 1, "center" => 2, "right" => 3, _ => 0 };
        _updatingUi = false;
        ObjSolidPanel.Visibility = o.Kind == "solid" ? Visibility.Visible : Visibility.Collapsed;
        DrawOverlay();
    }

    private void DeselectObject()
    {
        _selectedObjectId = null;
        ObjectPanel.Visibility = Visibility.Collapsed;
        DrawOverlay();
    }

    /// <summary>Nach jeder Aenderung an Objekten: Liste, Auswahl, Rahmen und Praesentation aktualisieren.</summary>
    private void OnObjectsChanged()
    {
        _objects = _store.Objects(_page);
        if (_selectedObjectId is long sid && _objects.All(o => o.Id != sid)) DeselectObject();
        DrawOverlay();
        _ = RefreshPreviewAsync();
    }

    private void ObjectPress(PointerRoutedEventArgs e)
    {
        var p = PagePos(e);
        var sel = _selectedObjectId is long sid ? _objects.FirstOrDefault(x => x.Id == sid) : null;
        if (sel is not null && Math.Abs(p.X - (sel.X + sel.W)) <= 14 && Math.Abs(p.Y - (sel.Y + sel.H)) <= 14)
        {
            _objDrag = (sel.Id, true, p, sel.X, sel.Y, sel.W, sel.H);   // Griff: Groesse aendern
            _dragBox = (sel.X, sel.Y, sel.W, sel.H);
            return;
        }
        var hit = _objects.LastOrDefault(o => p.X >= o.X && p.X <= o.X + o.W && p.Y >= o.Y && p.Y <= o.Y + o.H);
        if (hit is null)
        {
            DeselectObject();
            Viewport.ReleasePointerCapture(e.Pointer);
            return;
        }
        SelectObject(hit.Id);
        _objDrag = (hit.Id, false, p, hit.X, hit.Y, hit.W, hit.H);
        _dragBox = (hit.X, hit.Y, hit.W, hit.H);
    }

    private void ObjectMove(PointerRoutedEventArgs e)
    {
        if (_objDrag is null) return;
        var d = _objDrag.Value;
        var p = PagePos(e);
        double x = d.X, y = d.Y, w = d.W, h = d.H;
        if (d.Resize)
        {
            w = Math.Max(40, d.W + (p.X - d.Start.X));
            h = w * d.H / d.W;   // Seitenverhaeltnis bleibt
        }
        else
        {
            x = d.X + (p.X - d.Start.X);
            y = d.Y + (p.Y - d.Start.Y);
        }
        _dragBox = (x, y, w, h);
        if (_objImages.TryGetValue(d.Id, out var img))
        {
            Canvas.SetLeft(img, x);
            Canvas.SetTop(img, y);
            img.Width = w;
            img.Height = h;
        }
        DrawOverlay();
    }

    private void ObjectRelease(PointerRoutedEventArgs e)
    {
        Viewport.ReleasePointerCapture(e.Pointer);
        if (_objDrag is null) return;
        var d = _objDrag.Value;
        var box = _dragBox ?? (d.X, d.Y, d.W, d.H);
        _objDrag = null;
        _dragBox = null;
        _store.SetObjectBox(d.Id, box.X, box.Y, box.W, box.H);
        _contentBottom = Math.Max(_contentBottom, box.Y + box.H);
        OnObjectsChanged();
    }

    private void OnObjAlignChanged(object sender, SelectionChangedEventArgs e)
    {
        if (_updatingUi || _selectedObjectId is not long id) return;
        string? align = ObjAlignBox.SelectedIndex switch { 1 => "left", 2 => "center", 3 => "right", _ => null };
        _store.SetObjectAlign(id, align);
        OnObjectsChanged();
    }

    private void ScaleSelectedObject(double factor)
    {
        if (_selectedObjectId is not long id) return;
        var o = _objects.FirstOrDefault(x => x.Id == id);
        if (o is null) return;
        _store.SetObjectBox(id, o.X, o.Y, o.W * factor, o.H * factor);
        ReloadObjects();
        OnObjectsChanged();
        SelectObject(id);
    }

    private void OnObjBigger(object sender, RoutedEventArgs e) => ScaleSelectedObject(1.15);

    private void OnObjSmaller(object sender, RoutedEventArgs e) => ScaleSelectedObject(0.87);

    private void OnObjDelete(object sender, RoutedEventArgs e)
    {
        if (_selectedObjectId is not long id) return;
        _store.SetObjectDeleted(id, true);   // nur ausblenden; die Datei bleibt erhalten
        _undo.Push(('X', id));
        DeselectObject();
        ReloadObjects();
        OnObjectsChanged();
        StatusText.Text = "Objekt entfernt. Mit 'Rueckgaengig' holst du es zurueck (die Datei bleibt gespeichert).";
    }

    private async Task RotateSolidAsync(double dAz, double dEl)
    {
        if (_selectedObjectId is not long id) return;
        var o = _objects.FirstOrDefault(x => x.Id == id);
        if (o is null || o.Kind != "solid") return;
        var d = o.DataNode();
        d["az"] = (d["az"]?.GetValue<double>() ?? 30) + dAz;
        d["el"] = Math.Clamp((d["el"]?.GetValue<double>() ?? 25) + dEl, 5, 85);
        var json = d.ToJsonString();
        _store.SetObjectData(id, json);
        var (w, h) = await SolidSizeAsync(json, o.W);   // gleiche Breite, neues Seitenverhaeltnis
        _store.SetObjectBox(id, o.X, o.Y, w, h);
        ReloadObjects();
        OnObjectsChanged();
        SelectObject(id);
    }

    private async void OnObjRotateLeft(object sender, RoutedEventArgs e) => await RotateSolidAsync(-15, 0);

    private async void OnObjRotateRight(object sender, RoutedEventArgs e) => await RotateSolidAsync(15, 0);

    private async void OnObjTiltUp(object sender, RoutedEventArgs e) => await RotateSolidAsync(0, 10);

    private async void OnObjTiltDown(object sender, RoutedEventArgs e) => await RotateSolidAsync(0, -10);

    private async void OnObjTikz(object sender, RoutedEventArgs e)
    {
        if (_selectedObjectId is not long id || !_previewReady) return;
        var o = _objects.FirstOrDefault(x => x.Id == id);
        if (o is null || o.Kind != "solid") return;
        try
        {
            var raw = await Preview.CoreWebView2.ExecuteScriptAsync(
                "JSON.stringify(solidTikzResult(" + o.DataNode().ToJsonString() + "))");
            var res = JsonNode.Parse(JsonSerializer.Deserialize<string>(raw)!)!.AsObject();
            if (res["ok"]!.GetValue<bool>())
            {
                var package = new DataPackage();
                package.SetText(res["text"]!.GetValue<string>());
                Clipboard.SetContent(package);
                StatusText.Text = "TikZ-Code kopiert. Benoetigt \\usepackage{tikz}.";
            }
            else
            {
                StatusText.Text = "TikZ nicht moeglich: " + res["error"];
            }
        }
        catch (Exception ex)
        {
            StatusText.Text = "TikZ-Fehler: " + ex.Message;
        }
    }

    // ---------------------------------------------------------------- Zeichnen, Radieren, Rueckgaengig

    private void ReloadCanvas()
    {
        InkSurface.Children.Clear();
        _contentBottom = 0;
        foreach (var (id, st) in _store.Strokes(_page))
        {
            var pl = ToPolyline(st);
            pl.Tag = id;
            InkSurface.Children.Add(pl);
            if (st.Points.Count > 0) _contentBottom = Math.Max(_contentBottom, st.Points.Max(p => p.Y));
        }
    }

    private void EraseAt(Point pos)
    {
        foreach (var pl in InkSurface.Children.OfType<Polyline>().ToList())
        {
            if (pl.Tag is long id && !_pendingErase!.Contains(id) &&
                StrokeGeometry.Hits(pl.Points.Select(q => (q.X, q.Y)), pos.X, pos.Y, EraseRadius))
            {
                _pendingErase.Add(id);
                InkSurface.Children.Remove(pl);
            }
        }
    }

    private void OnUndo(object sender, RoutedEventArgs e)
    {
        if (_undo.Count == 0) { StatusText.Text = "Nichts zum Rueckgaengigmachen."; return; }
        var (kind, id) = _undo.Pop();
        switch (kind)
        {
            case 'D': _store.EraseStrokes(new[] { id }); break;      // gezeichneten Strich wieder ausblenden
            case 'A': _store.SetObjectDeleted(id, true); break;      // eingefuegtes Objekt wieder entfernen
            case 'X': _store.SetObjectDeleted(id, false); break;     // entferntes Objekt zurueckholen
            default: _store.RestoreGroup(id); break;                 // Radieren rueckgaengig
        }
        ReloadCanvas();
        ReloadObjects();
        OnObjectsChanged();
        OnStrokesChanged();
        StatusText.Text = "Rueckgaengig gemacht.";
    }

    private void OnClearAll(object sender, RoutedEventArgs e)
    {
        var ids = _store.Strokes(_page).Select(s => s.Id).ToList();
        if (ids.Count == 0) return;
        _undo.Push(('E', _store.EraseStrokes(ids)));
        ReloadCanvas();
        _scrollY = 0;
        _scroll.Y = 0;
        OnStrokesChanged();
        StatusText.Text = "Alle Striche ausgeblendet. Mit 'Rueckgaengig' holst du sie zurueck (Originale bleiben gespeichert).";
    }

    private static Polyline ToPolyline(StrokeData s)
    {
        var line = new Polyline
        {
            Stroke = new SolidColorBrush(Colors.Black),
            StrokeThickness = s.Width,
            StrokeLineJoin = PenLineJoin.Round,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round,
        };
        foreach (var p in s.Points) line.Points.Add(new Point(p.X, p.Y));
        return line;
    }

    private void OnPointerPressed(object sender, PointerRoutedEventArgs e)
    {
        Viewport.CapturePointer(e.Pointer);
        if (ObjectToggle.IsChecked == true) { ObjectPress(e); return; }
        var pp0 = e.GetCurrentPoint(Viewport);
        _erasing = EraserToggle.IsChecked == true || pp0.Properties.IsEraser;   // auch Stift-Radierende
        if (_erasing)
        {
            _pendingErase = new HashSet<long>();
            EraseAt(PagePos(e));
            return;
        }
        _analysisTimer.Stop();   // waehrend des Schreibens keine Analyse starten
        _current = new List<PointData>();
        _startTicks = Environment.TickCount64;
        _currentLine = new Polyline
        {
            Stroke = new SolidColorBrush(Colors.Black),
            StrokeThickness = 2.0,
            StrokeLineJoin = PenLineJoin.Round,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round,
        };
        InkSurface.Children.Add(_currentLine);
        AddPoint(e);
    }

    private void OnPointerMoved(object sender, PointerRoutedEventArgs e)
    {
        if (_objDrag is not null) { ObjectMove(e); return; }
        if (_erasing) { EraseAt(PagePos(e)); return; }
        if (_current is null) return;
        AddPoint(e);
    }

    private void OnPointerReleased(object sender, PointerRoutedEventArgs e)
    {
        if (_objDrag is not null) { ObjectRelease(e); return; }
        if (_erasing)
        {
            _erasing = false;
            Viewport.ReleasePointerCapture(e.Pointer);
            if (_pendingErase is { Count: > 0 })
            {
                _undo.Push(('E', _store.EraseStrokes(_pendingErase.ToList())));
                StatusText.Text = $"{_pendingErase.Count} Strich(e) ausgeblendet. Mit 'Rueckgaengig' wiederherstellbar.";
                OnStrokesChanged();
            }
            _pendingErase = null;
            return;
        }
        if (_current is null) return;
        AddPoint(e);
        Viewport.ReleasePointerCapture(e.Pointer);
        var newId = _store.AddStroke(_page, new StrokeData("#000000", 2.0, _current));
        _currentLine!.Tag = newId;
        _undo.Push(('D', newId));
        var lowest = _current.Max(p => p.Y);
        _contentBottom = Math.Max(_contentBottom, lowest);
        _current = null;
        _currentLine = null;
        AutoScrollIfNeeded(lowest);
        OnStrokesChanged();
    }

    private void AddPoint(PointerRoutedEventArgs e)
    {
        var pp = e.GetCurrentPoint(Viewport);
        var pos = new Point(pp.Position.X, pp.Position.Y + _scrollY);
        _current!.Add(new PointData(pos.X, pos.Y, pp.Properties.Pressure, Environment.TickCount64 - _startTicks));
        _currentLine!.Points.Add(pos);
    }
}
