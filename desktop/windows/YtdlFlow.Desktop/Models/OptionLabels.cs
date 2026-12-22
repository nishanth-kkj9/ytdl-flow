namespace YtdlFlow.Desktop.Models;

public static class OptionLabels
{
    public static string For(string? value) => value switch
    {
        null or "" => string.Empty,
        "audio" => "Audio",
        "video" => "Video",
        "mp3" => "MP3",
        "opus" => "Opus",
        "m4a" => "M4A",
        "aac" => "AAC",
        "wav" => "WAV",
        "mp4" => "MP4",
        "webm" => "WebM",
        "mkv" => "MKV",
        "maximum" => "Maximum",
        "best" => "Best available",
        "high" => "High",
        "medium" => "Medium",
        "low" => "Low",
        "2160p" => "2160p (4K)",
        _ => value,
    };
}
