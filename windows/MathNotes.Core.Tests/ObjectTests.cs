using System.Text.Json.Nodes;
using MathNotes.Core;
using Xunit;

namespace MathNotes.Core.Tests;

public class ObjectTests
{
    private static string TempDb() => Path.Combine(Path.GetTempPath(), $"mn_{Guid.NewGuid():N}.db");
    private static string TempDir() => Path.Combine(Path.GetTempPath(), $"mnm_{Guid.NewGuid():N}");
    private static IReadOnlyList<IReadOnlyList<long>> G(params long[][] g) => g.Select(x => (IReadOnlyList<long>)x).ToList();

    [Fact]
    public void Objekte_anlegen_aendern_loeschen_wiederherstellen_und_nach_Neustart_wiederfinden()
    {
        var path = TempDb();
        long page, id;
        using (var s = new NotebookStore(path))
        {
            page = s.FirstPage(s.CreateNotebook("x"));
            id = s.AddObject(page, "image", 10, 20, 300, 200, "{\"file\":\"a.png\",\"name\":\"Folie 1.png\"}");
            s.SetObjectBox(id, 50, 60, 150, 100);
            s.SetObjectAlign(id, "right");
            s.AddObject(page, "solid", 400, 20, 200, 200, "{\"type\":\"cube\",\"az\":30,\"el\":25}");
        }
        using var s2 = new NotebookStore(path);
        var all = s2.Objects(page);
        Assert.Equal(2, all.Count);
        var o = all[0];
        Assert.Equal((50.0, 60.0, 150.0, 100.0), (o.X, o.Y, o.W, o.H));
        Assert.Equal("right", o.Align);
        Assert.Equal("a.png", o.File);
        s2.SetObjectDeleted(id, true);
        Assert.Single(s2.Objects(page));
        Assert.NotNull(s2.GetObject(id));                      // Eintrag bleibt, ist nur ausgeblendet
        s2.SetObjectDeleted(id, false);
        Assert.Equal(2, s2.Objects(page).Count);
    }

    [Fact]
    public void Objekte_pruefen_Eingaben()
    {
        using var s = new NotebookStore(TempDb());
        var page = s.FirstPage(s.CreateNotebook("x"));
        Assert.Throws<ArgumentException>(() => s.AddObject(page, "video", 0, 0, 10, 10, "{}"));
        var id = s.AddObject(page, "solid", 0, 0, 1, 1, "{}");
        Assert.Equal(10.0, s.GetObject(id)!.W);               // Mindestgroesse
        Assert.Throws<ArgumentException>(() => s.SetObjectAlign(id, "oben"));
        Assert.Throws<KeyNotFoundException>(() => s.SetObjectBox(999, 0, 0, 10, 10));
        Assert.Throws<KeyNotFoundException>(() => s.SetObjectDeleted(999, true));
        Assert.Empty(new PageObject(1, "image", 0, 0, 10, 10, null, "{kaputt").DataNode());   // kaputtes JSON stuerzt nicht ab
    }

    [Fact]
    public void Medienablage_kopiert_unveraendert_und_prueft_Formate()
    {
        var dir = TempDir();
        var lib = new MediaLibrary(dir);
        var src = Path.Combine(Path.GetTempPath(), $"Folie_{Guid.NewGuid():N}.PNG");
        var bytes = new byte[] { 1, 2, 3, 4, 5, 250 };
        File.WriteAllBytes(src, bytes);
        var (stored, original) = lib.Import(src);
        Assert.EndsWith(".png", stored);                                  // Endung klein
        Assert.Equal(Path.GetFileName(src), original);
        Assert.Equal(bytes, File.ReadAllBytes(lib.PathOf(stored)));       // bitgenaue Kopie
        var (stored2, _) = lib.Import(src);
        Assert.NotEqual(stored, stored2);                                 // eindeutige Namen

        var bad = Path.Combine(Path.GetTempPath(), $"x_{Guid.NewGuid():N}.exe");
        File.WriteAllBytes(bad, bytes);
        Assert.Throws<NotSupportedException>(() => lib.Import(bad));
    }

    [Fact]
    public void Formate_und_sichere_Pfade()
    {
        foreach (var e in new[] { ".png", ".JPG", ".jpeg", ".gif", ".bmp", ".webp", ".svg" }) Assert.True(MediaLibrary.IsWebFormat(e), e);
        foreach (var e in new[] { ".tif", ".TIFF", ".heic" })
        {
            Assert.False(MediaLibrary.IsWebFormat(e), e);
            Assert.True(MediaLibrary.IsSupported(e), e);
        }
        Assert.False(MediaLibrary.IsSupported(".exe"));
        Assert.False(MediaLibrary.IsSupported(""));
        var lib = new MediaLibrary(TempDir());
        Assert.Equal(lib.PathOf("a.png"), lib.PathOf("..\\..\\Windows\\a.png"));       // kein Verlassen der Ablage
        Assert.Equal(lib.PathOf("a.png"), lib.PathOf("sub/a.png"));
    }

    [Fact]
    public void Vorlesung_ordnet_Bild_zwischen_Textzeilen_ein()
    {
        using var s = new NotebookStore(TempDb());
        var page = s.FirstPage(s.CreateNotebook("x"));
        var recs = s.SyncFormulas(page, G(new long[] { 1 }, new long[] { 2 }), "text");
        s.EditFormula(recs[0].Id, "Oben");
        s.EditFormula(recs[1].Id, "Unten");
        var groups = new List<StrokeGroup>
        {
            new(new long[] { 1 }, new StrokeBox(10, 10, 120, 50), 0),
            new(new long[] { 2 }, new StrokeBox(10, 500, 120, 540), 1),
        };
        s.AddObject(page, "image", 100, 150, 450, 300, "{\"file\":\"bild 1.png\",\"name\":\"Folie.png\"}");
        var json = JsonNode.Parse(LectureBuilder.Build(groups, s.Formulas(page), s.Objects(page), 900, 1))!;
        var rows = json["rows"]!.AsArray();
        Assert.Equal(3, rows.Count);                                                     // Text, Bild, Text
        Assert.Equal("Oben", rows[0]!["blocks"]![0]!["content"]!.GetValue<string>());
        var img = rows[1]!["blocks"]![0]!;
        Assert.Equal("image", img["kind"]!.GetValue<string>());
        Assert.Equal("https://mathnotes.media/bild%201.png", img["src"]!.GetValue<string>());   // Leerzeichen maskiert
        Assert.Equal(0.5, img["wfrac"]!.GetValue<double>(), 6);                           // 450 von 900
        Assert.Equal(300.0 / 450.0, img["ratio"]!.GetValue<double>(), 6);
        Assert.Equal("center", img["align"]!.GetValue<string>());                         // Mitte bei x 100..550
        Assert.Equal("Unten", rows[2]!["blocks"]![0]!["content"]!.GetValue<string>());
    }

    [Fact]
    public void Vorlesung_Objekt_neben_Text_steht_in_derselben_Zeile_mit_eigener_Ausrichtung()
    {
        using var s = new NotebookStore(TempDb());
        var page = s.FirstPage(s.CreateNotebook("x"));
        var rec = s.SyncFormulas(page, G(new long[] { 1 }), "text")[0];
        s.EditFormula(rec.Id, "Erklaerung");
        var groups = new List<StrokeGroup> { new(new long[] { 1 }, new StrokeBox(10, 100, 250, 140), 0) };
        var solid = s.AddObject(page, "solid", 600, 70, 200, 100, "{\"type\":\"sphere\",\"az\":30,\"el\":25}");
        s.SetObjectAlign(solid, "right");
        var rows = JsonNode.Parse(LectureBuilder.Build(groups, s.Formulas(page), s.Objects(page), 900, 1))!["rows"]!.AsArray();
        Assert.Single(rows);
        var blocks = rows[0]!["blocks"]!.AsArray();
        Assert.Equal(2, blocks.Count);
        Assert.Equal("text", blocks[0]!["kind"]!.GetValue<string>());                     // links geschrieben
        Assert.Equal("solid", blocks[1]!["kind"]!.GetValue<string>());
        Assert.Equal("right", blocks[1]!["align"]!.GetValue<string>());
        Assert.Equal("sphere", blocks[1]!["data"]!["type"]!.GetValue<string>());
        Assert.Null(blocks[1]!["src"]);                                                   // Koerper haben keine Datei
    }

    [Fact]
    public void Vorlesung_nur_Objekte_ohne_Striche_und_ohne_Objekte_wie_bisher()
    {
        using var s = new NotebookStore(TempDb());
        var page = s.FirstPage(s.CreateNotebook("x"));
        s.AddObject(page, "image", 10, 10, 100, 100, "{\"file\":\"a.png\"}");
        s.AddObject(page, "image", 10, 400, 100, 100, "{\"file\":\"b.png\"}");
        var rows = JsonNode.Parse(LectureBuilder.Build(Array.Empty<StrokeGroup>(), Array.Empty<FormulaRecord>(), s.Objects(page), 900, 1))!["rows"]!.AsArray();
        Assert.Equal(2, rows.Count);                                                      // zwei Zeilen untereinander
        Assert.Contains("a.png", rows[0]!["blocks"]![0]!["src"]!.GetValue<string>());
        Assert.Contains("b.png", rows[1]!["blocks"]![0]!["src"]!.GetValue<string>());
        var none = JsonNode.Parse(LectureBuilder.Build(Array.Empty<StrokeGroup>(), Array.Empty<FormulaRecord>(), 900, 1))!;
        Assert.Empty(none["rows"]!.AsArray());
    }
}
