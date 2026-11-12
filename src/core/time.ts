// Time parsing/formatting shared by the CLI and the preview.

export type TimeSpec = { seconds: number } | { frame: number };

/**
 * Parse a time argument:
 *   "2.5" / "2.5s"  -> seconds
 *   "75f"           -> frame 75
 *   "1:02.5"        -> 62.5 s (m:ss.xxx)
 *   "0:01:02.5"     -> 62.5 s (h:mm:ss.xxx)
 * Returns null when unparseable.
 */
export function parseTimeSpec(input: string): TimeSpec | null {
  const s = input.trim();
  let m = /^(\d+)f$/i.exec(s);
  if (m) return { frame: parseInt(m[1], 10) };
  m = /^(\d*\.?\d+)s?$/i.exec(s);
  if (m) return { seconds: parseFloat(m[1]) };
  m = /^(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)$/.exec(s);
  if (m) {
    const h = m[1] ? parseInt(m[1], 10) : 0;
    return { seconds: h * 3600 + parseInt(m[2], 10) * 60 + parseFloat(m[3]) };
  }
  return null;
}

/** Frame index for a time spec. Seconds map to the frame being displayed at that time. */
export function specToFrame(spec: TimeSpec, fps: number): number {
  if ('frame' in spec) return spec.frame;
  return Math.floor(spec.seconds * fps + 1e-6);
}

/** "00:02.533" (or "1:00:02.533" past an hour). */
export function formatTime(seconds: number): string {
  const neg = seconds < 0;
  let ms = Math.round(Math.abs(seconds) * 1000);
  const h = Math.floor(ms / 3600000);
  ms -= h * 3600000;
  const m = Math.floor(ms / 60000);
  ms -= m * 60000;
  const sec = Math.floor(ms / 1000);
  ms -= sec * 1000;
  const core = `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  return (neg ? '-' : '') + (h > 0 ? `${h}:${core}` : core);
}

/** Seconds with 3 decimals, trailing zeros trimmed. */
export function fmtSec(seconds: number): string {
  return String(Math.round(seconds * 1000) / 1000);
}
