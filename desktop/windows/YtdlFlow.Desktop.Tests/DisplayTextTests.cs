using YtdlFlow.Desktop.Models;
using Xunit;

namespace YtdlFlow.Desktop.Tests;

public sealed class DisplayTextTests
{
    [Theory]
    [InlineData("mp3", "MP3")]
    [InlineData("webm", "WebM")]
    [InlineData("best", "Best available")]
    [InlineData("720p", "720p")]
    [InlineData(null, "")]
    public void OptionLabelsAreFriendlyAndFallBackToTheValue(string? value, string expected) =>
        Assert.Equal(expected, OptionLabels.For(value));

    [Fact]
    public void FinishedJobsDoNotShowSpeed()
    {
        var item = new DownloadItem("1", "https://youtu.be/aZEOgHDHfUs", "audio", "mp3", "high");
        item.ApplyProgress(1024, 2048, 1024, null);
        Assert.Contains("/s", item.ProgressSummary);
        Assert.Contains("0:01 left", item.ProgressSummary);

        item.ApplyResult("Title", null);

        Assert.Equal("2 KB", item.ProgressSummary);
    }

    [Fact]
    public void CompletedJobUsesFinalFileSizeFromResult()
    {
        var item = new DownloadItem("1", "https://youtu.be/jNQXAC9IVRw", "video", "mp4", "720p");
        item.ApplyProgress(246 * 1024, 246 * 1024, 1024, null);

        item.ApplyResult("Me at the zoo", @"C:\downloads\Me at the zoo.mp4", 494223);

        Assert.Equal(494223, item.TotalBytes);
        Assert.Equal(494223, item.DownloadedBytes);
        Assert.Equal("482.64 KB", item.ProgressSummary);
    }

    [Fact]
    public void HistorySummaryUsesReadableSizeAndDuration()
    {
        var record = new DownloadHistoryRecord
        {
            Type = "video",
            Format = "mp4",
            Size = 10485760,
            Duration = 221,
        };

        Assert.Equal("Video · MP4 · 10 MB · 3:41", record.SummaryDisplay);
    }

    [Theory]
    [InlineData("https://www.youtube.com/watch?v=jNQXAC9IVRw", true)]
    [InlineData("https://youtube.com/watch?list=PL1&v=jNQXAC9IVRw&t=4", true)]
    [InlineData("https://youtu.be/jNQXAC9IVRw?si=abc", true)]
    [InlineData("https://www.youtube.com/shorts/jNQXAC9IVRw", true)]
    [InlineData("https://example.com/watch?v=jNQXAC9IVRw", false)]
    [InlineData("https://youtube.com.example.com/watch?v=jNQXAC9IVRw", false)]
    [InlineData("https://www.youtube.com/watch?v=short", false)]
    [InlineData(null, false)]
    public void HistoryThumbnailOnlyComesFromAYouTubeVideoAddress(string? url, bool expected)
    {
        var uri = new DownloadHistoryRecord { Url = url }.ThumbnailUri;

        Assert.Equal(expected ? "https://i.ytimg.com/vi/jNQXAC9IVRw/mqdefault.jpg" : null, uri?.AbsoluteUri);
    }
}
