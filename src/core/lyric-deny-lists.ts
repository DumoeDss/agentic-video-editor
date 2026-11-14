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
//   @flashes screen effects that flash the frame, and entrances / exits / transitions that sweep it with a block
//            of the style's colour — they can fail ave check's flash safety: in a whole-song test the diagonal
//            wipe's orange block (sunset style, 40 % of the frame for a few frames) was a saturated red flash.
//            The flash effects by name; the wipes that move a solid block (not the ones that only reveal text).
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
      effect: ['flash', 'bloomFlash', 'mirrorFlash', 'panelWipe', 'tzRuleFlash', 'tzGridFlash'],
      enter: ['diagWipe'],
      exit: ['diagWipeOut'],
      transition: ['diagonalWipe'],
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
