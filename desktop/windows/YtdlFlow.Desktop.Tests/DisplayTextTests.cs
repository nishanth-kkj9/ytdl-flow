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
}
