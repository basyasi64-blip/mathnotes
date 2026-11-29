namespace MathNotes.Core;

/// <summary>
/// Ablage fuer importierte Bilder. Die Originaldatei wird unveraendert kopiert (unter neuem eindeutigem Namen);
/// Bilder, die der Browser nicht anzeigen kann (z. B. TIFF), bekommt die App zusaetzlich als PNG-Anzeigekopie.
/// </summary>
public sealed class MediaLibrary
{
    /// <summary>Formate, die die Vorschau (WebView2) und die Zeichenflaeche direkt anzeigen.</summary>
    public static readonly string[] WebFormats =
        { ".png", ".jpg", ".jpeg", ".jpe", ".jfif", ".gif", ".bmp", ".webp", ".svg", ".ico", ".avif" };

    /// <summary>Formate, die per Windows-Bildcodec in PNG umgewandelt werden muessen (falls der Codec installiert ist).</summary>
    public static readonly string[] ConvertFormats = { ".tif", ".tiff", ".heic", ".heif", ".jxr", ".wdp", ".hdp" };

    public string Dir { get; }

    public MediaLibrary(string dir)
    {
        Dir = dir;
        Directory.CreateDirectory(dir);
    }

    public static string DefaultDir() => Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MathNotes", "media");

    public static bool IsWebFormat(string ext) => WebFormats.Contains(ext.ToLowerInvariant());

    public static bool IsSupported(string ext) =>
        IsWebFormat(ext) || ConvertFormats.Contains(ext.ToLowerInvariant());

    /// <summary>Alle Endungen fuer den Datei-Dialog.</summary>
    public static IEnumerable<string> AllFormats => WebFormats.Concat(ConvertFormats);

    public static string NewName(string ext) => Guid.NewGuid().ToString("N") + ext.ToLowerInvariant();

    /// <summary>Voller Pfad zu einer gespeicherten Datei; Pfadanteile im Namen werden verworfen.</summary>
    public string PathOf(string storedName) => Path.Combine(Dir, Path.GetFileName(storedName));

    /// <summary>Kopiert die Datei unveraendert in die Ablage. Gibt (gespeicherter Name, Originalname) zurueck.</summary>
    public (string StoredName, string OriginalName) Import(string sourcePath)
    {
        var ext = Path.GetExtension(sourcePath);
        if (!IsSupported(ext)) throw new NotSupportedException($"Dateiformat '{ext}' wird nicht unterstuetzt");
        var stored = NewName(ext);
        File.Copy(sourcePath, PathOf(stored), overwrite: false);
        return (stored, Path.GetFileName(sourcePath));
    }
}
