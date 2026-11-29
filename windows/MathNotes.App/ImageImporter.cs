using System.Text.RegularExpressions;
using MathNotes.Core;
using Windows.Graphics.Imaging;
using Windows.Storage;
using Windows.Storage.Streams;

namespace MathNotes.App;

/// <summary>
/// Bildgroesse lesen und Bilder in PNG umwandeln (TIFF, HEIC u. a. kann der Browser nicht anzeigen).
/// Nutzt die Windows-Bildcodecs; fehlt ein Codec, wird das als Fehler gemeldet, die Originaldatei bleibt erhalten.
/// </summary>
public static class ImageImporter
{
    public static async Task<(int W, int H)> ReadSizeAsync(string path)
    {
        try
        {
            if (Path.GetExtension(path).Equals(".svg", StringComparison.OrdinalIgnoreCase))
                return ReadSvgSize(await File.ReadAllTextAsync(path));
            var file = await StorageFile.GetFileFromPathAsync(path);
            using var stream = await file.OpenReadAsync();
            var decoder = await BitmapDecoder.CreateAsync(stream);
            return ((int)decoder.PixelWidth, (int)decoder.PixelHeight);
        }
        catch
        {
            return (800, 600);   // Groesse unbekannt: Standardgroesse, das Bild wird trotzdem eingefuegt
        }
    }

    /// <summary>Breite/Hoehe aus width/height oder viewBox einer SVG-Datei.</summary>
    public static (int W, int H) ReadSvgSize(string svg)
    {
        var vb = Regex.Match(svg, "viewBox\\s*=\\s*\"\\s*[-0-9.]+[ ,]+[-0-9.]+[ ,]+([0-9.]+)[ ,]+([0-9.]+)");
        if (vb.Success &&
            double.TryParse(vb.Groups[1].Value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var w) &&
            double.TryParse(vb.Groups[2].Value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var h) &&
            w > 0 && h > 0)
            return ((int)Math.Round(w), (int)Math.Round(h));
        return (800, 600);
    }

    /// <summary>Wandelt eine Bilddatei in PNG um (Anzeigekopie). Gibt Dateiname und Pixelgroesse zurueck.</summary>
    public static async Task<(string Name, int W, int H)> ConvertToPngAsync(string sourcePath, MediaLibrary lib)
    {
        var file = await StorageFile.GetFileFromPathAsync(sourcePath);
        using var stream = await file.OpenReadAsync();
        return await SavePngAsync(stream, lib);
    }

    /// <summary>Speichert einen Bildstrom (z. B. aus der Zwischenablage) als PNG in der Medienablage.</summary>
    public static async Task<(string Name, int W, int H)> SavePngAsync(IRandomAccessStream source, MediaLibrary lib)
    {
        var decoder = await BitmapDecoder.CreateAsync(source);
        using var bitmap = await decoder.GetSoftwareBitmapAsync(BitmapPixelFormat.Bgra8, BitmapAlphaMode.Premultiplied);
        var name = MediaLibrary.NewName(".png");
        var folder = await StorageFolder.GetFolderFromPathAsync(lib.Dir);
        var target = await folder.CreateFileAsync(name, CreationCollisionOption.ReplaceExisting);
        using var outStream = await target.OpenAsync(FileAccessMode.ReadWrite);
        var encoder = await BitmapEncoder.CreateAsync(BitmapEncoder.PngEncoderId, outStream);
        encoder.SetSoftwareBitmap(bitmap);
        await encoder.FlushAsync();
        return (name, (int)decoder.PixelWidth, (int)decoder.PixelHeight);
    }
}
