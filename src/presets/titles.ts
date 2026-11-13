// The title components that come with ave: HTML clips in presets/titles/<id>/clip.html, written for
// the tool (MIT, like the rest). Each declares its vars (text, colors, position …) and moves with
// ave.onSeek + ave.progress — no GSAP, no web fonts (system-ui), resolution independent (rem scaled
// to the clip box). The library lists them under "Title components"; a drop copies the folder into
// the project's components/ (as for imported components). Chinese names: src/i18n/fx-zh-CN.ts "title".
import path from 'node:path';
import { TOOL_ROOT } from '../server/paths.ts';

export interface TitlePreset {
  id: string;
  title: string;
  description: string;
  category: 'opening' | 'chapter' | 'lower-third' | 'corner' | 'info' | 'list' | 'ending';
  /** default clip length (s) */
  duration: number;
}

export const TITLES_DIR = path.join(TOOL_ROOT, 'presets', 'titles');

export const TITLE_PRESETS: TitlePreset[] = [
  { id: 'title-hero', title: 'Opening title', description: 'a large title, an accent rule and a spaced-out subtitle, centered or left', category: 'opening', duration: 4 },
  { id: 'title-kicker', title: 'Kicker and headline', description: 'a colored kicker label above a one- or two-line headline', category: 'opening', duration: 4 },
  { id: 'title-chapter', title: 'Chapter title', description: 'chapter number, a divider and the chapter name with a caption', category: 'chapter', duration: 3.5 },
  { id: 'lt-bar', title: 'Lower third — bar', description: 'name and role next to an accent bar, sliding in', category: 'lower-third', duration: 5 },
  { id: 'lt-line', title: 'Lower third — rule', description: 'minimal: name above and role below a drawn accent rule', category: 'lower-third', duration: 5 },
  { id: 'lt-plate', title: 'Lower third — plate', description: 'name and role on a dark plate with an accent edge', category: 'lower-third', duration: 5 },
  { id: 'lt-name', title: 'Name tag', description: 'news style: the name on a light plate, the role on an accent tag', category: 'lower-third', duration: 5 },
  { id: 'caption-plate', title: 'Caption', description: 'one or two lines of caption on a soft plate, bottom or top', category: 'lower-third', duration: 4 },
  { id: 'badge-location', title: 'Place and date', description: 'a pin with the place and the date in a corner', category: 'corner', duration: 4 },
  { id: 'badge-tag', title: 'Corner tag', description: 'a small tag with a pulsing dot: LIVE, REC, exclusive …', category: 'corner', duration: 6 },
  { id: 'watermark', title: 'Watermark', description: 'a quiet wordmark in a corner for the whole clip', category: 'corner', duration: 10 },
  { id: 'progress-bar', title: 'Progress bar', description: 'a thin bar filling over the clip with a label riding on it', category: 'corner', duration: 10 },
  { id: 'card-data', title: 'Key figure', description: 'a number counting up with a label, a bar and a note', category: 'info', duration: 5 },
  { id: 'card-quote', title: 'Quote', description: 'a quotation with its source on a card', category: 'info', duration: 6 },
  { id: 'card-compare', title: 'Comparison', description: 'two values side by side with bars to scale', category: 'info', duration: 5 },
  { id: 'card-bars', title: 'Bar chart card', description: 'up to six labelled bars growing one after another', category: 'info', duration: 5 },
  { id: 'list-steps', title: 'List', description: 'a heading and numbered items appearing one by one', category: 'list', duration: 5 },
  { id: 'timeline-steps', title: 'Timeline steps', description: 'a row of steps with the progress up to the current one', category: 'list', duration: 5 },
  { id: 'credits-roll', title: 'End credits', description: 'credits (role: name, headings) rolling up over the clip', category: 'ending', duration: 12 },
  { id: 'end-card', title: 'End card', description: 'thank-you title, subtitle and a handle or link', category: 'ending', duration: 5 },
];
