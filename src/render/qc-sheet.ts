// Pure Node zero-dependency anomaly contact sheet PNG renderer for `ave qc --sheet`.
// Renders a 5-panel row per visual defect (full frame + bbox, t-1 crop, t crop, t+1 crop,
// 4x amplified diff) plus a dBFS level strip highlighting sound defects. MIT clean-room.
import type { DefectBbox, PictureDefect, PictureDefectKind, PictureQcReport } from '../core/qc-picture.ts';
import type { SoundDefect, SoundDefectKind, SoundQcReport } from '../core/qc-sound.ts';
import { formatTime } from '../core/time.ts';
import { PixelCanvas, type RGBA } from './spectrogram-draw.ts';

export interface QcSheetInput {
  title: string;
  picture?: PictureQcReport | null;
  sound?: SoundQcReport | null;
  /** Raw RGB24 or RGBA32 frames matching `picture` (frames[0] = picture.firstFrame) */
  frames?: Uint8Array[];
  frameWidth?: number;
  frameHeight?: number;
  channels?: 3 | 4;
  /** Maximum number of visual defect rows to include on the sheet (default 12) */
  maxRows?: number;
  /** Width of each of the 5 panels in a visual defect row (default 220) */
  panelWidth?: number;
}

const PIC_COLORS: Record<PictureDefectKind, RGBA> = {
  black_frame: [248, 113, 113, 255],
  repeated_frame: [251, 191, 36, 255],
  flash: [244, 63, 94, 255],
  flicker: [251, 146, 60, 255],
  soft_frame: [167, 139, 250, 255],
};

const SOUND_COLORS: Record<SoundDefectKind, RGBA> = {
  sound_empty: [248, 113, 113, 255],
  sound_length: [251, 146, 60, 255],
  sound_silent: [96, 165, 250, 255],
  sound_clipping: [255, 59, 59, 255],
  sound_true_peak: [244, 63, 94, 255],
  sound_gap: [251, 191, 36, 255],
  sound_jump: [232, 121, 249, 255],
};

/** Compute a padded crop rectangle around `bbox`, clamped to frame bounds and matching panel aspect. */
function cropRectFor(bbox: DefectBbox, fw: number, fh: number, targetAspect: number): { x: number; y: number; w: number; h: number } {
  const padX = Math.max(12, Math.round(bbox.w * 0.35));
  const padY = Math.max(12, Math.round(bbox.h * 0.35));
  let rw = Math.min(fw, Math.max(32, bbox.w + padX * 2));
  let rh = Math.min(fh, Math.max(32, bbox.h + padY * 2));
  const curAspect = rw / rh;
  if (curAspect < targetAspect) {
    rw = Math.min(fw, Math.round(rh * targetAspect));
  } else {
    rh = Math.min(fh, Math.round(rw / targetAspect));
  }
  const cx = bbox.x + bbox.w * 0.5;
  const cy = bbox.y + bbox.h * 0.5;
  const x = Math.max(0, Math.min(fw - rw, Math.round(cx - rw * 0.5)));
  const y = Math.max(0, Math.min(fh - rh, Math.round(cy - rh * 0.5)));
  return { x, y, w: Math.max(1, rw), h: Math.max(1, rh) };
}

/** Build a 4x amplified RGB diff buffer between `curr` and `ref` (either linear interp or prev). */
function buildAmplifiedDiff(
  curr: Uint8Array,
  prev: Uint8Array,
  next: Uint8Array,
  w: number,
  h: number,
  ch: 3 | 4,
  useMidpoint: boolean,
  gain = 4,
): Uint8Array {
  const out = new Uint8Array(w * h * 3);
  for (let i = 0, pi = 0; i < w * h; i++, pi += ch) {
    const o = i * 3;
    for (let c = 0; c < 3; c++) {
      const ref = useMidpoint ? 0.5 * (prev[pi + c] + next[pi + c]) : prev[pi + c];
      const d = Math.abs(curr[pi + c] - ref) * gain;
      out[o + c] = d >= 255 ? 255 : Math.round(d);
    }
  }
  return out;
}

function niceStep(seconds: number, px: number): number {
  const target = (seconds / Math.max(1, px)) * 95;
  for (const s of [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]) if (s >= target) return s;
  return 600;
}

/** Render a zero-dependency QC anomaly contact sheet as a PNG buffer. */
export function drawQcSheetPng(input: QcSheetInput): Buffer {
  const pad = 12;
  const gap = 8;
  const panelW = Math.max(120, Math.min(480, Math.round(input.panelWidth ?? 220)));
  const fw = input.frameWidth ?? input.picture?.width ?? 320;
  const fh = input.frameHeight ?? input.picture?.height ?? 180;
  const aspect = Math.max(0.5, Math.min(2.4, fw / Math.max(1, fh)));
  const panelH = Math.max(68, Math.round(panelW / aspect));
  const maxRows = Math.max(1, input.maxRows ?? 12);

  const picDefects = input.picture?.defects ?? [];
  const shownPic = picDefects.slice(0, maxRows);
  const soundDefects = input.sound?.defects ?? [];
  const hasSoundSection = Boolean(input.sound && (input.sound.levelStrip.rmsDb.length > 0 || soundDefects.length > 0));

  const headerH = 44;
  const rowHeaderH = 18;
  const panelCaptionH = 14;
  const rowTotalH = rowHeaderH + panelH + panelCaptionH + 10;
  const contentW = 5 * panelW + 4 * gap;
  const totalW = pad * 2 + contentW;

  const shownSoundList = soundDefects.slice(0, 12);
  const soundPlotH = 110;
  const soundSectionH = hasSoundSection ? 26 + 18 + soundPlotH + 10 + shownSoundList.length * 14 + (soundDefects.length > shownSoundList.length ? 14 : 0) + 12 : 0;
  const passBannerH = shownPic.length === 0 && soundDefects.length === 0 ? 48 : 0;
  const truncH = picDefects.length > shownPic.length ? 18 : 0;
  const totalH = pad + headerH + passBannerH + shownPic.length * rowTotalH + truncH + soundSectionH + pad;

  const canvas = new PixelCanvas(totalW, totalH, [22, 24, 29, 255]);
  const allOk = (input.picture?.ok ?? true) && (input.sound?.ok ?? true);

  // Header
  canvas.drawText(input.title, pad, pad + 3, [235, 240, 248, 255], 2, totalW - pad * 2 - 90);
  const badgeColor: RGBA = allOk ? [34, 197, 94, 255] : [239, 68, 68, 255];
  const badgeText = allOk ? 'QC PASS' : 'QC FAIL';
  canvas.fillRect(totalW - pad - 76, pad + 2, 76, 20, badgeColor);
  canvas.drawText(badgeText, totalW - pad - 67, pad + 8, [16, 18, 22, 255], 1);

  const summaryParts: string[] = [];
  if (input.picture) {
    summaryParts.push(`picture: ${picDefects.length} defect(s) across ${input.picture.frameCount}f (${input.picture.shots.length} shot(s))`);
  }
  if (input.sound) {
    summaryParts.push(
      `sound: ${soundDefects.length} defect(s)` +
        (input.sound.integratedLufs !== null ? ` . ${input.sound.integratedLufs} LUFS` : '') +
        (input.sound.truePeakDb !== null ? ` . TP ${input.sound.truePeakDb} dBTP` : ''),
    );
  }
  canvas.drawText(summaryParts.join('   |   '), pad, pad + 26, [156, 168, 186, 255], 1, totalW - pad * 2);

  let y = pad + headerH;

  if (passBannerH > 0) {
    canvas.fillRect(pad, y + 4, contentW, 34, [20, 48, 34, 255]);
    canvas.strokeRect(pad, y + 4, contentW, 34, [34, 197, 94, 255]);
    canvas.drawText('NO PICTURE OR SOUND DEFECTS DETECTED', pad + 14, y + 17, [134, 239, 172, 255], 1);
    y += passBannerH;
  }

  // Visual defect 5-panel rows
  const frames = input.frames ?? [];
  const firstFrame = input.picture?.firstFrame ?? 0;
  const ch: 3 | 4 = input.channels ?? (frames[0] && frames[0].length >= fw * fh * 4 ? 4 : 3);
  const panelTitles = ['1. FULL + BBOX', '2. t-1 CROP', '3. t CROP', '4. t+1 CROP', '5. 4x DIFF'];

  for (let idx = 0; idx < shownPic.length; idx++) {
    const d: PictureDefect = shownPic[idx];
    const col = PIC_COLORS[d.kind] ?? [248, 113, 113, 255];

    // Row header bar
    canvas.fillRect(pad, y, contentW, rowHeaderH - 2, [30, 34, 44, 255]);
    canvas.fillRect(pad, y, 4, rowHeaderH - 2, col);
    const hdr = `#${idx + 1} [${d.kind.toUpperCase()}] f${d.frame}${d.endFrame > d.frame ? `-f${d.endFrame}` : ''} (${formatTime(d.time)}) shot ${d.shot} . score ${d.score} . ${d.message}`;
    canvas.drawText(hdr, pad + 10, y + 5, [226, 232, 240, 255], 1, contentW - 14);

    const py = y + rowHeaderH;
    const localIdx = Math.max(0, Math.min(frames.length - 1, d.frame - firstFrame));
    const prevIdx = Math.max(0, localIdx - 1);
    const nextIdx = Math.min(frames.length - 1, localIdx + 1);
    const hasFrames = frames.length > 0 && frames[localIdx] !== undefined;
    const crop = cropRectFor(d.bbox, fw, fh, panelW / panelH);
    const useMidpoint = d.kind === 'flash' || d.kind === 'soft_frame' || d.kind === 'black_frame';

    for (let p = 0; p < 5; p++) {
      const px = pad + p * (panelW + gap);
      canvas.fillRect(px, py, panelW, panelH, [12, 14, 18, 255]);

      if (hasFrames) {
        if (p === 0) {
          // Full frame + anomaly bounding box
          canvas.blitScaled(frames[localIdx], fw, fh, ch, px, py, panelW, panelH);
          const bx = px + Math.round((d.bbox.x / fw) * panelW);
          const by = py + Math.round((d.bbox.y / fh) * panelH);
          const bw = Math.max(4, Math.round((d.bbox.w / fw) * panelW));
          const bh = Math.max(4, Math.round((d.bbox.h / fh) * panelH));
          canvas.strokeRect(bx, by, bw, bh, col, 2);
        } else if (p === 1) {
          canvas.blitScaled(frames[prevIdx], fw, fh, ch, px, py, panelW, panelH, crop);
        } else if (p === 2) {
          canvas.blitScaled(frames[localIdx], fw, fh, ch, px, py, panelW, panelH, crop);
        } else if (p === 3) {
          canvas.blitScaled(frames[nextIdx], fw, fh, ch, px, py, panelW, panelH, crop);
        } else {
          const diffRgb = buildAmplifiedDiff(frames[localIdx], frames[prevIdx], frames[nextIdx], fw, fh, ch, useMidpoint, 4);
          canvas.blitScaled(diffRgb, fw, fh, 3, px, py, panelW, panelH, crop);
        }
      } else {
        canvas.drawText('NO FRAME BUFFER', px + 16, py + Math.floor(panelH / 2) - 4, [110, 120, 138, 255], 1);
      }

      canvas.strokeRect(px, py, panelW, panelH, [62, 68, 82, 255]);
      canvas.drawText(panelTitles[p], px + 2, py + panelH + 3, [154, 166, 184, 255], 1, panelW - 4);
    }

    y += rowTotalH;
  }

  if (picDefects.length > shownPic.length) {
    canvas.drawText(
      `... and ${picDefects.length - shownPic.length} more picture defect(s) omitted (showing first ${shownPic.length})`,
      pad,
      y + 3,
      [154, 166, 184, 255],
      1,
    );
    y += truncH;
  }

  // Sound level strip & sound defect annotations
  if (hasSoundSection && input.sound) {
    const s = input.sound;
    canvas.fillRect(pad, y + 4, contentW, 18, [30, 34, 44, 255]);
    canvas.fillRect(pad, y + 4, 4, 18, soundDefects.length ? [244, 63, 94, 255] : [34, 197, 94, 255]);
    canvas.drawText(
      `SOUND LEVEL STRIP   ${s.duration.toFixed(2)}s   integrated ${s.integratedLufs ?? '-inf'} LUFS   true peak ${s.truePeakDb ?? '-inf'} dBTP   defects: ${soundDefects.length}`,
      pad + 10,
      y + 9,
      [226, 232, 240, 255],
      1,
      contentW - 14,
    );
    y += 26;

    const axisW = 40;
    const plotX = pad + axisW;
    const plotW = contentW - axisW;
    const rulerY = y;
    const plotY = rulerY + 18;

    const strip = s.levelStrip;
    const from = strip.startTime;
    const dur = Math.max(0.01, s.duration > 0 ? s.duration : strip.rmsDb.length * strip.stepSec);
    const to = from + dur;
    const timeToX = (t: number) => plotX + Math.max(0, Math.min(plotW - 1, Math.round(((t - from) / dur) * (plotW - 1))));
    const minDb = -80;
    const maxDb = 0;
    const dbToY = (db: number) => {
      const u = Math.max(0, Math.min(1, (db - minDb) / (maxDb - minDb)));
      return plotY + soundPlotH - 1 - Math.round(u * (soundPlotH - 1));
    };

    // Ruler
    canvas.fillRect(plotX, rulerY, plotW, 18, [18, 21, 28, 255]);
    const step = niceStep(dur, plotW);
    for (let t = Math.ceil(from / step - 1e-9) * step; t <= to + 1e-9; t += step) {
      const x = timeToX(t);
      canvas.drawLine(x, rulerY + 12, x, rulerY + 17, [90, 102, 120, 255]);
      const lbl = step < 1 ? `${t.toFixed(1)}s` : `${Math.round(t)}s`;
      if (x + 3 < plotX + plotW - 20) canvas.drawText(lbl, x + 3, rulerY + 4, [154, 163, 178, 255], 1);
    }

    // Plot background & dB grid
    canvas.fillRect(plotX, plotY, plotW, soundPlotH, [13, 16, 22, 255]);
    for (const db of [0, -20, -40, -60, -80]) {
      const gy = dbToY(db);
      canvas.drawLine(plotX, gy, plotX + plotW - 1, gy, [42, 48, 60, 255], [2, 4]);
      const lbl = `${db}`;
      canvas.drawText(lbl, plotX - canvas.measureText(lbl, 1) - 5, Math.min(plotY + soundPlotH - 8, Math.max(plotY, gy - 3)), [140, 150, 168, 255], 1);
    }

    // Sound defect highlight bands behind curves
    for (const sd of soundDefects) {
      const col = SOUND_COLORS[sd.kind] ?? [248, 113, 113, 255];
      const x0 = timeToX(sd.time);
      const x1 = Math.max(x0 + 2, timeToX(sd.endTime));
      canvas.fillRect(x0, plotY, x1 - x0, soundPlotH, [col[0], col[1], col[2], 64]);
      canvas.drawLine(x0, plotY, x0, plotY + soundPlotH - 1, col);
      if (sd.kind === 'sound_jump' && sd.correlatedCut !== null && sd.correlatedCut !== undefined) {
        const cx = timeToX(sd.correlatedCut);
        canvas.drawLine(cx, plotY, cx, plotY + soundPlotH - 1, [255, 214, 102, 240], [3, 3]);
      }
    }

    // RMS curve & 2s rolling median curve
    if (strip.rmsDb.length > 0) {
      let prevRmsY = dbToY(strip.rmsDb[0]);
      let prevMedY = dbToY(strip.rollingMedianDb[0] ?? strip.rmsDb[0]);
      for (let px = 0; px < plotW; px++) {
        const i = strip.rmsDb.length > 1 ? Math.round((px / (plotW - 1)) * (strip.rmsDb.length - 1)) : 0;
        const ry = dbToY(strip.rmsDb[i]);
        const my = dbToY(strip.rollingMedianDb[i] ?? strip.rmsDb[i]);
        // Subtle area fill under RMS
        canvas.fillRect(plotX + px, ry, 1, Math.max(1, plotY + soundPlotH - ry), [56, 189, 248, 40]);
        if (px > 0) {
          canvas.drawLine(plotX + px - 1, prevRmsY, plotX + px, ry, [94, 234, 212, 240]);
          canvas.drawLine(plotX + px - 1, prevMedY, plotX + px, my, [250, 204, 21, 210]);
        }
        prevRmsY = ry;
        prevMedY = my;
      }
    }
    canvas.strokeRect(plotX, plotY, plotW, soundPlotH, [58, 64, 76, 255]);

    // Defect list under the strip
    let ly = plotY + soundPlotH + 8;
    for (let i = 0; i < shownSoundList.length; i++) {
      const sd: SoundDefect = shownSoundList[i];
      const col = SOUND_COLORS[sd.kind] ?? [248, 113, 113, 255];
      canvas.fillRect(pad, ly + 1, 8, 8, col);
      const line = `[${sd.kind.toUpperCase()}] ${formatTime(sd.time)}-${formatTime(sd.endTime)}  ${sd.message}`;
      canvas.drawText(line, pad + 14, ly + 1, [218, 224, 235, 255], 1, contentW - 16);
      ly += 14;
    }
    if (soundDefects.length > shownSoundList.length) {
      canvas.drawText(`... and ${soundDefects.length - shownSoundList.length} more sound defect(s)`, pad + 14, ly + 1, [154, 166, 184, 255], 1);
    }
  }

  return canvas.toPng();
}
