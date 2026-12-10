/** Where the log's view stood when last measured, by a scroll or a layout change. */
export interface ScrollMeasure {
  /** `scrollTop` in px. */
  top: number;
  /** Distance from the bottom of the view to the end of the content, in px. */
  gap: number;
}

/**
 * Whether the log follows new content after a scroll. Moving up and away from the end stops it.
 * Only moving down into the threshold resumes it, so a scroll that is not moving down does not,
 * even near the end: a wheel turn up glides through the threshold first, and a trackpad steps up
 * by a pixel or less. Content that shrinks under the view is a layout change ({@link followsAfterLayout}).
 */
export function followsAfterScroll(
  following: boolean,
  last: ScrollMeasure,
  now: ScrollMeasure,
  threshold: number,
): boolean {
  // A sub-pixel step up is noise from fractional scroll positions, not reading back.
  if (now.top < last.top - 1 && now.gap > threshold) return false;
  if (now.top > last.top && now.gap <= threshold) return true;
  return following;
}

/**
 * Whether the log follows new content after a layout change. One that brings the end into the
 * threshold (a taller panel, collapsed content) resumes it. Growth below the view, such as a
 * streamed chunk, only widens the gap.
 */
export function followsAfterLayout(
  following: boolean,
  lastGap: number,
  gap: number,
  threshold: number,
): boolean {
  return (gap <= threshold && gap < lastGap) || following;
}
