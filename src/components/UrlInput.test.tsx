import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const invoke = vi.fn();
vi.mock("../api/transport", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  listen: vi.fn(async () => () => {}),
  openPath: vi.fn(async () => {}),
}));

import { UrlInput } from "./UrlInput";
import { useDownloadStore } from "../stores/downloadStore";

const URL_OK = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

describe("UrlInput", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invoke.mockResolvedValue({});
    window.localStorage.clear();
    useDownloadStore.setState({ queue: [], probeInfo: null, probeError: null, toasts: [] });
  });

  it("explains playlist links instead of silently disabling Add", () => {
    render(<UrlInput />);
    fireEvent.change(screen.getByLabelText("YouTube URL"), {
      target: { value: "https://www.youtube.com/playlist?list=PLabc" },
    });
    expect(screen.getByText(/Playlist links aren't supported yet/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Add/ })).toBeDisabled();
  });

  it("shows a generic hint for non-YouTube text, none for a valid link", () => {
    render(<UrlInput />);
    const input = screen.getByLabelText("YouTube URL");
    fireEvent.change(input, { target: { value: "hello" } });
    expect(screen.getByText(/doesn't look like a YouTube video link/)).toBeInTheDocument();
    fireEvent.change(input, { target: { value: URL_OK } });
    expect(screen.queryByText(/doesn't look like/)).toBeNull();
  });

  it("paste button fills the field from the clipboard", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockResolvedValue(` ${URL_OK} `) } });
    render(<UrlInput />);
    fireEvent.click(screen.getByRole("button", { name: "Paste from clipboard" }));
    await waitFor(() => expect(screen.getByLabelText("YouTube URL")).toHaveValue(URL_OK));
  });

  it("paste button falls back to a toast when the clipboard is blocked", async () => {
    Object.assign(navigator, { clipboard: { readText: vi.fn().mockRejectedValue(new Error("denied")) } });
    render(<UrlInput />);
    fireEvent.click(screen.getByRole("button", { name: "Paste from clipboard" }));
    await waitFor(() => expect(useDownloadStore.getState().toasts.length).toBe(1));
  });

  it("sends the trim window with the download request", async () => {
    render(<UrlInput />);
    fireEvent.change(screen.getByLabelText("YouTube URL"), { target: { value: URL_OK } });
    fireEvent.click(screen.getByRole("button", { name: /Trim to a clip/ }));
    fireEvent.change(screen.getByLabelText("Start"), { target: { value: "0:10" } });
    fireEvent.change(screen.getByLabelText("End"), { target: { value: "1:30" } });
    fireEvent.click(screen.getByRole("button", { name: /^Add/ }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("start_download", expect.anything()));
    const payload = invoke.mock.calls.find((c) => c[0] === "start_download")![1];
    expect(payload).toMatchObject({ trim_start: 10, trim_end: 90 });
  });

  it("omits trim when the fields are empty", async () => {
    render(<UrlInput />);
    fireEvent.change(screen.getByLabelText("YouTube URL"), { target: { value: URL_OK } });
    fireEvent.click(screen.getByRole("button", { name: /^Add/ }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("start_download", expect.anything()));
    const payload = invoke.mock.calls.find((c) => c[0] === "start_download")![1];
    expect(payload).toMatchObject({ trim_start: null, trim_end: null });
  });

  it("blocks Add while the trim window is invalid", () => {
    render(<UrlInput />);
    fireEvent.change(screen.getByLabelText("YouTube URL"), { target: { value: URL_OK } });
    fireEvent.click(screen.getByRole("button", { name: /Trim to a clip/ }));
    fireEvent.change(screen.getByLabelText("Start"), { target: { value: "2:00" } });
    fireEvent.change(screen.getByLabelText("End"), { target: { value: "1:00" } });
    expect(screen.getByRole("alert")).toHaveTextContent("End must be after start");
    expect(screen.getByRole("button", { name: /^Add/ })).toBeDisabled();
  });

  it("remembers format and quality choices", () => {
    render(<UrlInput />);
    fireEvent.change(screen.getByLabelText("Format"), { target: { value: "opus" } });
    expect(JSON.parse(window.localStorage.getItem("ytdl-flow:prefs:v1")!)).toMatchObject({
      mode: "audio",
      format: "opus",
    });
  });
});
