using System.Text.Json.Nodes;

namespace MathNotes.Core;

/// <summary>
/// Ein Objekt auf der Seite (nicht aus Strichen): Bild oder Koerper. Position und Groesse in Seitenkoordinaten.
/// Daten (JSON): Bild {"file":"gespeicherterName.png","name":"Originalname.jpg"}, Koerper {"type":"cube","az":30,"el":25}.
/// </summary>
public sealed record PageObject(long Id, string Kind, double X, double Y, double W, double H, string? Align, string DataJson)
{
    public StrokeBox Box => new(X, Y, X + W, Y + H);

    /// <summary>Immer ein neues Objekt (ein JsonNode darf nur einen Besitzer haben); kaputtes JSON ergibt ein leeres Objekt.</summary>
    public JsonObject DataNode()
    {
        try
        {
            return JsonNode.Parse(DataJson)?.AsObject() ?? new JsonObject();
        }
        catch
        {
            return new JsonObject();
        }
    }

    public string? File => DataNode()["file"]?.GetValue<string>();
}
