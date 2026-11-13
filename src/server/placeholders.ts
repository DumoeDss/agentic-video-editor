// Placeholder media for project templates (ave init --template …), made with ffmpeg so a template renders
// at once: moving color gradients for shots, a beat track at the template's tempo with a final hit,
// speech-like sound for a talking head, a whoosh, a logo. Replace them with your own media.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { FFMPEG } from './ffmpeg.ts';

export type PlaceholderSpec =
  /** a moving gradient (and, with voice, a speech-like sound) */
  | { file: string; kind: 'video'; size: [number, number]; duration: number; colors: string[]; type?: 'linear' | 'radial' | 'circular' | 'spiral'; seed?: number; voice?: boolean }
  /** a beat track: kick on every beat, hats between, a four-chord pad; a crash at `hitAt` seconds */
  | { file: string; kind: 'music'; duration: number; bpm: number; hitAt?: number }
  | { file: string; kind: 'whoosh' }
  /** a ring in a color on a transparent square */
  | { file: string; kind: 'logo'; color: string; size?: number };

const hex = (c: string) => '0x' + c.replace(/^#/, '').slice(0, 6);

function args(s: PlaceholderSpec): string[] {
  switch (s.kind) {
    case 'video': {
      const [w, h] = s.size;
      const cs = s.colors.slice(0, 8).map((c, i) => `c${i}=${hex(c)}`).join(':');
      const v = ['-f', 'lavfi', '-i', `gradients=s=${w}x${h}:r=30:d=${s.duration}:${cs}:n=${Math.min(8, s.colors.length)}:speed=0.012:type=${s.type ?? 'radial'}:seed=${s.seed ?? 1}`];
      const a = s.voice
        ? ['-f', 'lavfi', '-i', `anoisesrc=d=${s.duration}:c=pink:a=0.6:r=48000:seed=${s.seed ?? 1},bandpass=f=900:w=700,volume=40dB,volume='(0.55+0.45*sin(2*PI*4.3*t))*if(lt(mod(t,3.5),2.8),1,0.03)':eval=frame`]
        : [];
      return [...v, ...a, '-vf', 'noise=alls=5:allf=t,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '26', ...(s.voice ? ['-c:a', 'aac', '-b:a', '96k', '-shortest'] : [])];
    }
    case 'music': {
      const beat = 60 / s.bpm;
      const bar = beat * 4;
      const hit = s.hitAt ?? s.duration - 2;
      // st(0): position in the beat; st(1): position in four bars; st(2): the chord's root
      const e =
        `st(0,mod(t,${beat}));st(1,mod(t,${bar * 4}));st(2,if(lt(ld(1),${bar}),110,if(lt(ld(1),${bar * 2}),87.31,if(lt(ld(1),${bar * 3}),130.81,98))));` +
        `0.55*sin(2*PI*(45+90*exp(-25*ld(0)))*ld(0))*exp(-9*ld(0))` +
        `+0.07*(random(0)*2-1)*exp(-60*mod(t+${beat / 2},${beat}))` +
        `+0.06*(sin(2*PI*ld(2)*t)+sin(3*PI*ld(2)*t)+sin(4*PI*ld(2)*t))` +
        `+if(gte(t,${hit}),0.4*(random(1)*2-1)*exp(-2.5*(t-${hit}))+0.5*sin(2*PI*55*(t-${hit}))*exp(-4*(t-${hit})),0)`;
      return ['-f', 'lavfi', '-i', `aevalsrc=exprs='${e}':s=44100:d=${s.duration}`, '-af', `afade=t=out:st=${s.duration - 0.5}:d=0.5`, '-ac', '2', '-c:a', 'libmp3lame', '-q:a', '5'];
    }
    case 'whoosh':
      return ['-f', 'lavfi', '-i', `anoisesrc=d=0.7:c=pink:a=0.9:r=48000:seed=7,highpass=f=500,lowpass=f=6000,volume='if(lt(t,0.45),pow(t/0.45,2),max(0,1-(t-0.45)/0.25))':eval=frame`, '-ac', '2', '-c:a', 'pcm_s16le'];
    case 'logo': {
      const n = s.size ?? 512;
      const c = s.color.replace(/^#/, '');
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16));
      const R = n / 2;
      return [
        '-f', 'lavfi', '-i', `color=c=black@0:s=${n}x${n}:d=1,format=rgba,geq=r=${r}:g=${g}:b=${b}:a='255*clip((${R * 0.16}-abs(hypot(X-${R},Y-${R})-${R * 0.62}))*1.5,0,1)'`,
        '-frames:v', '1',
      ];
    }
  }
}

/** Make every placeholder that does not exist yet under `dir` (one ffmpeg at a time). Returns the files made. */
export async function makePlaceholders(dir: string, specs: PlaceholderSpec[]): Promise<string[]> {
  const made: string[] = [];
  for (const s of specs) {
    const file = path.join(dir, s.file);
    if (fs.existsSync(file)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.part' + path.extname(file);
    const err = await new Promise<string | null>((resolve) => {
      const p = spawn(FFMPEG, ['-v', 'error', '-y', ...args(s), tmp], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      let e = '';
      p.stderr!.on('data', (d) => (e += d));
      p.on('error', (x) => resolve(x.message));
      p.on('close', (code) => resolve(code === 0 ? null : e.trim() || `exit ${code}`));
    });
    if (err) {
      fs.rmSync(tmp, { force: true });
      throw new Error(`could not make the placeholder ${s.file} with ffmpeg: ${err.slice(0, 400)}`);
    }
    fs.renameSync(tmp, file);
    made.push(file);
  }
  return made;
}
