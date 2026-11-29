using System.Text.Json.Nodes;

namespace MathNotes.Core;

/// <summary>
/// Baut die Daten fuer die Vorlesungsansicht: Zeilen in Lesereihenfolge, je Block Typ, Ausrichtung, Inhalt.
/// Seiten-Objekte (Bilder, Koerper) werden anhand ihrer Position in dieselbe Lesereihenfolge einsortiert.
/// </summary>
public static class LectureBuilder
{
    public const string MediaHost = "https://mathnotes.media/";

    public static string Build(
        IReadOnlyList<StrokeGroup> groups, IReadOnlyList<FormulaRecord> formulas, double pageWidth, double scale) =>
        Build(groups, formulas, Array.Empty<PageObject>(), pageWidth, scale);

    public static string Build(
        IReadOnlyList<StrokeGroup> groups, IReadOnlyList<FormulaRecord> formulas,
        IReadOnlyList<PageObject> objects, double pageWidth, double scale)
    {
        var items = new List<(int Row, StrokeBox Box, FormulaRecord? F, PageObject? O)>();
        var n = Math.Min(groups.Count, formulas.Count);
        if (objects.Count == 0)
        {
            for (var i = 0; i < n; i++) items.Add((groups[i].Row, groups[i].Box, formulas[i], null));
        }
        else
        {
            // Striche und Objekte gemeinsam in Zeilen ordnen (Objekte als Gruppen mit negativer Kennung)
            var combined = new List<StrokeGroup>();
            var byKey = new Dictionary<long, (FormulaRecord? F, PageObject? O)>();
            for (var i = 0; i < n; i++)
            {
                combined.Add(groups[i]);
                byKey[groups[i].Ids[0]] = (formulas[i], null);
            }
            foreach (var o in objects)
            {
                combined.Add(new StrokeGroup(new long[] { -o.Id }, o.Box, 0));
                byKey[-o.Id] = (null, o);
            }
            var heights = groups.Select(g => g.Box.MaxY - g.Box.MinY).OrderBy(h => h).ToList();
            var s = Math.Max(12.0, heights.Count > 0 ? heights[heights.Count / 2] : 40.0);
            foreach (var g in StrokeGrouping.ReadingOrder(combined, s))
            {
                var (f, o) = byKey[g.Ids[0]];
                items.Add((g.Row, g.Box, f, o));
            }
        }

        var rows = new JsonArray();
        JsonArray? current = null;
        JsonObject? last = null;
        BlockProps? lastProps = null;
        var lastRow = int.MinValue;
        foreach (var (row, box, f, o) in items)
        {
            if (row != lastRow || current is null)
            {
                current = new JsonArray();
                rows.Add(new JsonObject { ["blocks"] = current });
                lastRow = row;
                last = null;
                lastProps = null;
            }

            if (o is not null)
            {
                var data = o.DataNode();
                var block = new JsonObject
                {
                    ["kind"] = o.Kind,
                    ["align"] = BlockAlignment.Resolve(o.Align, box, pageWidth),
                    ["content"] = "",
                    ["pending"] = false,
                    ["props"] = new BlockProps().ToNode(),
                    ["wfrac"] = pageWidth > 0 ? Math.Min(1.0, o.W / pageWidth) : 0.3,
                    ["ratio"] = o.W > 0 ? o.H / o.W : 1.0,
                    ["data"] = data,
                };
                if (o.Kind == "image" && o.File is string file)
                    block["src"] = MediaHost + Uri.EscapeDataString(file);
                last = null;
                lastProps = null;
                current.Add(block);
                continue;
            }

            var content = f!.CurrentLatex ?? "";
            var align = BlockAlignment.Resolve(f.Align, box, pageWidth);
            var pending = string.IsNullOrWhiteSpace(content);

            // Woerter einer Handschrift-Zeile stehen oft als getrennte Bloecke: zu einer Textzeile verbinden
            if (last is not null && !pending && f.Kind == "text" &&
                last["kind"]!.GetValue<string>() == "text" &&
                last["align"]!.GetValue<string>() == align &&
                lastProps == f.Props &&
                !last["pending"]!.GetValue<bool>())
            {
                last["content"] = last["content"]!.GetValue<string>() + " " + content;
                continue;
            }

            last = new JsonObject
            {
                ["kind"] = f.Kind,
                ["align"] = align,
                ["content"] = content,
                ["pending"] = pending,
                ["props"] = f.Props.ToNode(),
            };
            lastProps = f.Props;
            current.Add(last);
        }
        return new JsonObject { ["scale"] = scale, ["rows"] = rows }.ToJsonString();
    }
}
