/** The alert chime: two soft sine notes, synthesized so there is no audio file to load. */

let audio: AudioContext | null = null;

/** Plays the chime at `volume` percent. Browsers allow it once the page has been used. */
export function playChime(volume: number) {
  if (volume <= 0 || typeof window === "undefined" || !("AudioContext" in window)) return;
  audio ??= new AudioContext();
  if (audio.state === "suspended") void audio.resume().catch(() => undefined);
  const start = audio.currentTime + 0.01;
  // Loudness is perceived roughly logarithmically, so the meter's middle sounds like the middle.
  const peak = (volume / 100) ** 2 * 0.3;
  for (const [offset, frequency] of [
    [0, 880],
    [0.11, 1318.5],
  ] as const) {
    const tone = audio.createOscillator();
    const envelope = audio.createGain();
    tone.type = "sine";
    tone.frequency.value = frequency;
    envelope.gain.setValueAtTime(0, start + offset);
    envelope.gain.linearRampToValueAtTime(peak, start + offset + 0.012);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.6);
    tone.connect(envelope).connect(audio.destination);
    tone.start(start + offset);
    tone.stop(start + offset + 0.65);
  }
}
