import { fireEvent, render, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ScrollScrubVideo } from "./scroll-scrub-video";

const useReducedMotionMock = vi.hoisted(() => vi.fn(() => false));

vi.mock("motion/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("motion/react")>()),
  useReducedMotion: useReducedMotionMock,
}));

const videoProps = {
  src: "/media/dexera-seedance.mp4",
  compactSrc: "/media/dexera-seedance-portrait.mp4",
  compactPoster: "/media/dexera-seedance-portrait.jpg",
  poster: "/media/dexera-seedance-still.jpg",
  still: "/media/dexera-seedance-still.jpg",
};

function mockViewportWidth(wide: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: wide && query === "(min-width: 1024px)",
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function prepareMedia(video: HTMLVideoElement, duration: number) {
  Object.defineProperty(video, "duration", { configurable: true, value: duration });
  Object.defineProperty(video, "readyState", {
    configurable: true,
    value: HTMLMediaElement.HAVE_METADATA,
  });
  fireEvent.loadedMetadata(video);
}

function scrollPageTo(progress: number) {
  Object.defineProperty(document.documentElement, "scrollHeight", {
    configurable: true,
    value: 3000,
  });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 1000 });
  Object.defineProperty(window, "scrollY", { configurable: true, value: 2000 * progress });
}

describe("ScrollScrubVideo", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useReducedMotionMock.mockReturnValue(false);
    mockViewportWidth(true);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  });

  it("server-renders a responsive still without preloading either video", () => {
    const markup = renderToString(<ScrollScrubVideo {...videoProps} />);

    expect(markup).not.toContain("<video");
    expect(markup).not.toContain(".mp4");
    expect(markup).toContain('media="(min-width: 1024px)"');
    expect(markup).toContain("/media/dexera-seedance-still.jpg");
    expect(markup).toContain("/media/dexera-seedance-portrait.jpg");
  });

  it("renders a paused, scroll-owned video", async () => {
    const { container } = render(<ScrollScrubVideo {...videoProps} />);
    const video = container.querySelector("video")!;

    expect(video).toHaveAttribute("playsinline");
    expect(video).not.toHaveAttribute("controls");
    expect(video).not.toHaveAttribute("autoplay");
    expect(video).not.toHaveAttribute("loop");
    expect(video).toHaveAttribute("preload", "metadata");
    expect(video.muted).toBe(true);
    expect(video).toHaveAttribute("src", "/media/dexera-seedance.mp4");
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    fireEvent.scroll(window);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
    await waitFor(() => expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled());
  });

  it("eases the playhead toward the page progress instead of jumping to it", () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    const { container } = render(<ScrollScrubVideo {...videoProps} />);
    const video = container.querySelector("video")!;
    prepareMedia(video, 12);
    scrollPageTo(0.5);

    fireEvent.scroll(window);
    expect(frames).toHaveLength(1);

    frames.shift()!(1_000);
    expect(video.currentTime).toBe(0);

    frames.shift()!(1_016);
    expect(video.currentTime).toBeGreaterThan(0);
    expect(video.currentTime).toBeLessThan(6);

    for (let tick = 2; tick <= 200 && frames.length > 0; tick += 1) {
      frames.shift()!(1_000 + tick * 16);
    }
    expect(video.currentTime).toBeCloseTo(6, 2);
  });

  it("scrubs a narrow screen from the portrait cut", () => {
    mockViewportWidth(false);
    const { container } = render(<ScrollScrubVideo {...videoProps} />);
    const video = container.querySelector("video")!;

    expect(video).not.toHaveAttribute("autoplay");
    expect(video).not.toHaveAttribute("loop");
    expect(video).toHaveAttribute("playsinline");
    expect(video.muted).toBe(true);
    expect(video).toHaveAttribute("src", "/media/dexera-seedance-portrait.mp4");
    expect(video).toHaveAttribute("poster", "/media/dexera-seedance-portrait.jpg");
  });

  it("warms the decoder before pausing again", async () => {
    render(<ScrollScrubVideo {...videoProps} />);

    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
    fireEvent.touchStart(window);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    await waitFor(() =>
      expect(
        vi.mocked(HTMLMediaElement.prototype.pause).mock.invocationCallOrder.at(-1),
      ).toBeGreaterThan(vi.mocked(HTMLMediaElement.prototype.play).mock.invocationCallOrder[0]!),
    );
  });

  it("shows a responsive still and no video for reduced motion", () => {
    useReducedMotionMock.mockReturnValue(true);
    const { container } = render(<ScrollScrubVideo {...videoProps} />);

    expect(container.querySelector("video")).toBeNull();
    expect(
      container.querySelector('source[srcset="/media/dexera-seedance-still.jpg"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('img[src="/media/dexera-seedance-portrait.jpg"]'),
    ).not.toBeNull();
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  });
});
