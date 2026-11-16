// Named lists for "deny" of lyric motion clips (docs/lyric-motion.md, "Choosing what the engine picks"):
// parts that cover the picture under a lyric layer, written as "@name" in "deny". Curated for JIZURA
// 0.13.0 — ids another engine version does not have are ignored (ave list lyric-parts @name shows what a
// list holds in your copy).
//   @opaque  measured: parts whose own preview (the engine's preview plan of that one part, a transparent
//            layer, styles noir and paper, three moments) covers 35 % or more of the frame with opaque pixels
//            — cards, plates, signs, paper, windows, and transitions that fill the frame — leaving out those
//            where it is the text itself (oversized glyphs: layout huge, exit knDiveGlyph, enter stamp).
//            (out of the measurement: the plain centre layout covers 3.7 %.) Added after a whole song over an
//            illustration (styles ocean, sunset, rouge, sumi): layout curtain (two panels of the style's colour
//            close over the frame), layout crossBands (warning tapes across the frame) — their one-part previews
//            stayed under the threshold in noir and paper.
//   @slates  production / data labels drawn as part of the lyric: SCENE / CUT / TAKE boards, REC monitors,
//            screenplay slugs, timecodes, data columns, a news ticker (found in the parts' drawing code). The engine's
//            HUD frame (title, REC, counter) is not a part: "fx": { "hud": "off" }.
//   @3d      faux-3D objects: cubes, cylinders, isometric stacks, a perspective wall, the cube transition.
//   @ui      app / web interface gimmicks: search bar, chat, notifications, browser windows, dialogs,
//            progress bars, cursors, like counters …
//   @still-mv parts that looked cheap or broke the words apart over one illustration in a whole-song still MV,
//            checked one by one, each pinned on a line over a picture: plates, tapes, tags and capsules; text cut,
//            split, stacked, repeated, rotated or flown along a path; giant glyphs that cover the subject; counters,
//            dates, QR codes, lower thirds; screen effects that flash, burn, posterize or shift the hue; entrances
//            and exits that shatter, spin, fall or assemble glyphs from pieces; trailing copies (exit zoomFar,
//            drift). A coarse filter an agent may choose for a restrained section — it also removes parts that make
//            a chorus (huge) — never a default. Not a judgement of the parts in other films.
// None of these lists is used unless a clip names it.
//   @flashes screen effects that flash the frame, and entrances / exits / transitions that sweep it with a block
//            of the style's colour — they can fail ave check's flash safety: in a whole-song test the diagonal
//            wipe's orange block (sunset style, 40 % of the frame for a few frames) was a saturated red flash.
//            The flash effects by name; the wipes that move a solid block (not the ones that only reveal text).
//            Added after a whole song failed the check: the transition knCornerSwing and the effect posterize —
//            each pinned alone on a test film (sunset look over a dark picture) gave a saturated red flash. The
//            transition knStripSlam and the effect filmBurn were suspected with them; alone, in the looks sunset,
//            crimson and sumi, they passed: not in the list (deny them by id if ave check names them).
import type { CatKey } from './lyric-parts.ts';

export interface DenyList {
  en: string;
  zh: string;
  ids: Partial<Record<CatKey, string[]>>;
}

export const DENY_LISTS: Record<string, DenyList> = {
  opaque: {
    en: 'opaque cards, plates and full-frame transitions (cover the picture under a text layer)',
    zh: '不透明卡片、底板与整屏转场（会盖住文字层下面的画面）',
    ids: {
      layout: [
        'billboard', 'bookSpine', 'calendar', 'cassette', 'clapper', 'contour', 'crossword', 'filmstrip', 'glitchGrid', 'hrCctv', 'hrDoorGap', 'hrFlashlight', 'hrOuija',
        'hrRisingDark', 'hrSpiritPhoto', 'hrStaticTv', 'hzFogWindow', 'hzKeyhole', 'hzStreetLamp', 'hzVoicemail', 'kakejiku', 'karuta', 'knGearWords', 'ledScroll',
        'letterPaper', 'magazine', 'magnets', 'mosaicTiles', 'nameTag', 'newspaper', 'noren', 'omikuji', 'panels', 'postcard', 'shoji', 'splitScreen', 'stampSheet',
        'stationSign', 'subtitleBar', 'ticket', 'vinyl', 'wall', 'warningLabel', 'wordSearch', 'wzAndon', 'wzBanzuke', 'wzByobu', 'wzChikkan', 'wzNoshi', 'wzShikishi',
        'wzShogi', 'wzSudare', 'wzTenugui', 'xaAirmail', 'xaCatalogCard', 'xaDogEar', 'xaHalfKnock', 'xaPunchCard', 'xaReceipt', 'xaSwatchFan', 'xaTearTabs',
        'xaWaybill', 'xbCircleFit', 'xbDiagSplit', 'xbGradBars', 'xbHalfDisc', 'xbVenn', 'xcBlackboard', 'xcBrowser', 'xcChipCard', 'xcDrawers', 'xcDropdown',
        'xcFloppy', 'xcFolder', 'xcHandheld', 'xcLoading', 'xcMapPin', 'xcPlate', 'xcPoll', 'xcPopups', 'xcRadio', 'xcScoreboard', 'xcSheet', 'xcTruck', 'xcVending',
        'xcWeather', 'zipper', 'curtain', 'crossBands',
      ],
      transition: [
        'cubeTurn', 'doorsOpen', 'hrBlink', 'hrStaticCut', 'inkBlob', 'knCornerSwing', 'knStutterCut', 'kzCarousel', 'kzCrushDown', 'kzShoveOff', 'spinOut',
        'tzBaselineFold', 'uncover', 'whipPan', 'wzFusumaPass', 'wzMawariButai', 'xqAccordion', 'xqDiagSplit', 'xqFlipOver', 'xqLightLeak', 'xqStripShuffle',
        'xqWindowZoom', 'zoomThrough',
      ],
    },
  },
  slates: {
    en: 'SCENE / CUT / TAKE boards, REC monitors, screenplay slugs, timecodes, data columns, a news ticker',
    zh: 'SCENE / CUT / TAKE 字牌、REC 监视器、剧本场景标题、时间码、数据栏、新闻滚动条',
    ids: { layout: ['subtitleBar', 'clapper', 'xaScreenplay', 'hrCctv', 'ticker'], decor: ['timecodeBar', 'dataColumns'] },
  },
  '3d': {
    en: 'faux-3D objects: cubes, cylinders, isometric stacks, a perspective wall',
    zh: '假 3D 物体：立方体、圆柱、等轴堆叠、透视墙面',
    ids: { layout: ['cube', 'cylinder', 'knTumble', 'xbIsoStack', 'wall'], enter: ['cylinder'], decor: ['xmIsoCubes'], background: ['isoCubes'], transition: ['cubeTurn'] },
  },
  flashes: {
    en: 'screen flashes and blocks of colour swept across the frame (they can fail the flash-safety check of ave check)',
    zh: '整屏闪光、扫过画面的大色块（可能通不过 ave check 的闪烁安全检查）',
    ids: {
      effect: ['flash', 'bloomFlash', 'mirrorFlash', 'panelWipe', 'tzRuleFlash', 'tzGridFlash', 'posterize'],
      enter: ['diagWipe'],
      exit: ['diagWipeOut'],
      transition: ['diagonalWipe', 'knCornerSwing'],
    },
  },
  'still-mv': {
    en: 'parts that look cheap or break the words apart over an illustration (still MVs): plates, tapes, split / stacked / rotated / repeated text, giant glyphs, counters, flashes, shattering entrances and exits',
    zh: '在插画上显得廉价或把字打碎的部件（静止系）：底板、胶带、拆开 / 叠放 / 旋转 / 重复的字、巨字、计数器、闪光、碎裂的入场与退场',
    ids: {
      layout: [
        'pill', 'tape', 'bubbles', 'gloss', 'circleWords', 'orbit', 'tunnel', 'knPadGrid', 'knFlowSnap', 'huge', 'tyBandHide', 'knPathRide', 'depthStack',
        'tyMargin', 'knZoomDive', 'circle', 'lowerThird', 'tySplitType', 'tyKeySplit', 'sideways', 'knSlamStack', 'columnsBig', 'kanjiFocus', 'hanging',
        'tyErode', 'knRhythmCuts',
      ],
      enter: ['assemble'],
      exit: ['shatterLite', 'spinOut', 'fall', 'zoomFar', 'drift'],
      decor: ['tapePieces', 'qrBlock', 'dateStamp', 'heartsStars', 'lightLeak', 'stripes', 'counter', 'blobs', 'concentricSquares', 'spiralLine', 'dimension'],
      background: ['polka', 'splitH', 'splitV', 'bigStripes'],
      effect: ['whiteFrame', 'blackFrame', 'strobe', 'posterize', 'filmBurn', 'crtOff', 'trackingNoise', 'hueShift', 'gridRepeat', 'rgbSplit'],
    },
  },
  ui: {
    en: 'app / web interface gimmicks: search bar, chat, notifications, browser windows, dialogs, progress bars, cursors, like counters',
    zh: 'App / 网页界面元素：搜索栏、聊天、通知、浏览器窗口、对话框、进度条、光标、点赞计数',
    ids: {
      layout: ['searchBar', 'chat', 'notification', 'keycaps', 'xcBrowser', 'xcLoading', 'xcWeather', 'xcPopups', 'xcDropdown', 'xcSelect'],
      enter: ['cursorSweep', 'loadingBar'],
      decor: ['progressRing', 'spinner', 'cursorClick', 'windowChrome', 'progressBar', 'toggleSwitch', 'notifBell', 'likeCounter', 'volumeBars', 'mediaControls', 'xnDropdown', 'xnKeycaps'],
      background: ['xpLoadBars'],
    },
  },
};

/**
 * Named lists for "allow" (random picks only from these parts, in the categories a list names). Curated for
 * JIZURA 0.13.0 by watching the parts over illustrations; parts a later version adds are not in them.
 *   @readable  words you can read at once in every frame (a choice for a quiet section, not a default for a film) — plain horizontal settings (the
 *              vertical one, vcols, repeats the line in faded columns; tyBaseline and justified set it small or
 *              under a texture of repeated lines; tyFullTrack spreads a long line thin across the frame and gives
 *              every glyph its own block or bar when it types in or wipes out), entrances and exits that fade, blur, wipe
 *              or slide whole words (none that break glyphs into
 *              pieces, spin, scatter or stack copies), quiet holds, slow camera moves, no screen effects, no
 *              transitions between shots, a few thin rules for decoration (not tyTextRule: a rule of tiny copies of
 *              the line, more small text in the frame).
 */
export const ALLOW_LISTS: Record<string, DenyList> = {
  readable: {
    en: 'words readable at once in every frame: plain horizontal settings, fades, blurs, wipes and slides, quiet holds, slow camera moves, no screen effects (for a quiet section)',
    zh: '每一帧都一眼可读：横排的简洁版式、淡入淡出 / 模糊 / 擦除 / 平移、安静的保持、慢镜头运动、不加画面特效（给安静的段落）',
    ids: {
      layout: ['center', 'quote'],
      enter: ['fadeStagger', 'blur', 'blurStagger', 'riseMask', 'trackIn', 'wipe', 'slideL', 'type', 'tyLineWipe'],
      exit: ['blur', 'riseOut', 'sinkMask', 'wipe', 'trackOutWide'],
      hold: ['still', 'breathe', 'drift', 'float', 'zoomSlow', 'trackBreathe'],
      decor: ['none', 'cropMarks', 'rulerEdge'],
      treatment: ['none', 'softShadow', 'underline'],
      background: ['none'],
      camera: ['push', 'pullOut', 'panL', 'panR', 'tiltUp', 'dollyIn'],
      effect: ['none'],
      transition: ['none'],
    },
  },
};
