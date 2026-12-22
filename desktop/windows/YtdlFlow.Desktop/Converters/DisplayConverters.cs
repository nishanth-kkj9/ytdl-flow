using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Data;
using YtdlFlow.Desktop.Models;

namespace YtdlFlow.Desktop.Converters;

/// <summary>Shows a friendly label for an option while the bound value stays the wire value.</summary>
public sealed class OptionLabelConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, string language) =>
        OptionLabels.For(value as string);

    public object ConvertBack(object value, Type targetType, object parameter, string language) =>
        throw new NotSupportedException();
}

/// <summary>Colours the queue status text. The label itself still states the status.</summary>
public sealed class StatusBrushConverter : IValueConverter
{
    public object Convert(object value, Type targetType, object parameter, string language) =>
        Application.Current.Resources[BrushKey(value is DownloadStatus status ? status : DownloadStatus.Unknown)];

    public object ConvertBack(object value, Type targetType, object parameter, string language) =>
        throw new NotSupportedException();

    internal static string BrushKey(DownloadStatus status) => status switch
    {
        DownloadStatus.Completed => "AppSuccessBrush",
        DownloadStatus.Failed => "AppErrorBrush",
        DownloadStatus.Cancelled or DownloadStatus.Unknown => "AppSecondaryTextBrush",
        _ => "AppProgressBrush",
    };
}
