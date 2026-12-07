using System.Text.Json;
using YtdlFlow.Desktop.Models;
using YtdlFlow.Desktop.Services;
using Xunit;

namespace YtdlFlow.Desktop.Tests;

/// <summary>
/// Golden contract test.
/// references/contracts/download-contract.v1.json is pinned by every layer:
/// Python (engine events), the Node server (persisted record), React
/// (HistoryItem + live events), and these desktop models/services. A rename or
/// dropped field must fail here instead of silently blanking the History page
/// or freezing a progress bar.
/// </summary>
public sealed class ContractTests
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private static JsonDocument LoadFixture()
    {
        var path = Path.Combine(AppContext.BaseDirectory, "contracts", "download-contract.v1.json");
        return JsonDocument.Parse(File.ReadAllText(path));
    }

    [Fact]
    public void HistoryRecordMatchesGoldenContract()
    {
        using var document = LoadFixture();
        var element = document.RootElement.GetProperty("history_record");
        var record = element.Deserialize<DownloadHistoryRecord>(JsonOptions)
            ?? throw new InvalidDataException("the golden history record did not deserialize");

        Assert.Equal("contract-dl-0001", record.Id);
        Assert.Equal("Contract Fixture Title", record.Title);
        Assert.Equal("mp3", record.Format);
        Assert.Equal(1234567L, record.Size);
        Assert.Equal(212.5, record.Duration);
        Assert.Equal("https://www.youtube.com/watch?v=dQw4w9WgXcQ", record.Url);
        Assert.Equal("2026-01-02T03:04:05.000Z", record.DownloadedAt);
        Assert.Equal("downloads\\Contract Fixture Title.mp3", record.FilePath);
        Assert.Equal("audio", record.Type);
        Assert.Equal("completed", record.Status);
        Assert.True(record.CanOpenFile);
    }

    [Fact]
    public void LiveEventsMatchWhatEngineEventClientParses()
    {
        using var document = LoadFixture();
        var events = document.RootElement.GetProperty("events");

        EngineEventMessage Message(string name) => new(name, events.GetProperty(name));

        Assert.Equal("contract-dl-0001", Message("download_started").Id);
        Assert.Equal("contract-dl-0001", Message("cancelled").Id);
        Assert.Equal("contract-dl-0001", Message("download_retry").Id);

        var progress = Message("progress");
        Assert.Equal("contract-dl-0001", progress.Id);
        Assert.Equal(524288L, progress.Payload.GetProperty("downloaded").GetInt64());
        Assert.Equal(1234567L, progress.Payload.GetProperty("total").GetInt64());
        Assert.Equal(1048576.0, progress.Payload.GetProperty("speed").GetDouble());
        Assert.Equal("Contract Fixture Title.mp3", progress.Payload.GetProperty("filename").GetString());

        var error = Message("error");
        Assert.Equal("contract-dl-0002", error.Id);
        Assert.Equal("Sign in to confirm you're not a bot", error.Message);

        var result = Message("result");
        Assert.Equal("contract-dl-0001", result.Id);
        Assert.True(result.Success);
        Assert.Equal("Contract Fixture Title", result.Payload.GetProperty("title").GetString());
        Assert.Equal(
            "downloads\\Contract Fixture Title.mp3",
            result.Payload.GetProperty("filepath").GetString()
        );

        var probe = Message("probe_result");
        Assert.True(probe.Success);
        Assert.NotNull(probe.Info);
        Assert.Equal(
            "Contract Fixture Title",
            probe.Info!.Value.GetProperty("title").GetString()
        );
    }

    [Fact]
    public void ResultEventKeepsTheFieldsTheHistoryMappingReads()
    {
        using var document = LoadFixture();
        var result = document.RootElement.GetProperty("events").GetProperty("result");
        var history = document.RootElement.GetProperty("history_record");

        Assert.Equal(history.GetProperty("id").GetString(), result.GetProperty("id").GetString());
        Assert.Equal(history.GetProperty("title").GetString(), result.GetProperty("title").GetString());
        Assert.Equal(history.GetProperty("fmt").GetString(), result.GetProperty("fmt").GetString());
        Assert.Equal(history.GetProperty("url").GetString(), result.GetProperty("url").GetString());
        Assert.Equal(history.GetProperty("filepath").GetString(), result.GetProperty("filepath").GetString());
        Assert.Equal(history.GetProperty("size").GetString(), result.GetProperty("file_size").GetRawText());
        Assert.Equal(history.GetProperty("duration").GetString(), result.GetProperty("duration").GetRawText());
    }
}
