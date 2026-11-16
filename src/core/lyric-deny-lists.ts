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
//   @scramble @slow-reveal @count-in @occlude @smear @faint-copies: what keeps words from being read, MEASURED by
//            scripts/lyric-readability.ts (JIZURA 0.13.0, look noir, a 10-character line of 4 s, every other category
//            plain): each part pinned on it, the engine's own glyph log and the picture judged at the moments that
//            category acts (src/server/lyric-readability.ts: characters drawn, opaque, uncovered, in reading order).
//            Their ids come from that run (out of the survey's output, not chosen by name); each list says below which
//            length of a line it should not be used. Not a judgement of the parts on longer lines or as texture.
//   @own-fonts parts that draw text in a font of their own instead of the clip's "fontRoles", MEASURED by
//            scripts/lyric-fonts.ts (JIZURA 0.13.0, look noir, every part pinned on a 10-character line with the three
//            roles pinned to one font each — two sets of roles, five seeds for layouts / decorations / holds /
//            entrances / exits): the page's font probe (the engine's glyph log and text a part writes on a canvas
//            itself) named a family that is none of the roles (the HUD's mono face not counted). 52 measured; 4 more
//            from the parts' code, which pick such a face at random less often than the seeds caught: wzFurin and
//            wzSenjafuda (a brush face 40 % of the time, like the other 和風 boards), tyStatCount and xbPolyTrack (the
//            style's mono face for the lyric among its roles). The rest of the 1,715 parts drew only the roles.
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
  scramble: {
    en: "characters out of reading order: exits that shuffle, gather, spin or drop the glyphs apart (0.1–0.55 s before the line leaves), entrances that drop them in out of order, layouts that set them out of order (measured)",
    zh: "字序打乱：把字打乱 / 聚拢 / 旋转 / 散落着离场的退场（离场前 0.1–0.55 秒），乱序落入的入场，把字摆乱的版式（实测）",
    ids: {
      enter: ['xeBlockDrop', 'xeCeilingFall'],
      exit: ['collapse', 'spinOut', 'gravity', 'shatterLite', 'crumpleOut', 'dominoOut', 'balloonOff', 'deflateOut', 'tornadoOut', 'hrPulledDown', 'hrTurnAway', 'knStackAway', 'xhGather', 'xhShuffle', 'xhCoinSpin', 'xhConcertina', 'xiPistons', 'kzYankOut', 'kzCrashApart'],
      effect: ['squash'],
      layout: ['scatter', 'chochin', 'noren', 'crowdBubbles', 'xbDial', 'xdAxisAlt'],
    },
  },
  'slow-reveal': {
    en: "entrances that need 1.3 s or more before a line of 10 characters is whole (typing, late rises, one glyph at a time) — not for lines shown shorter than that plus a second (measured)",
    zh: "慢出：10 个字要 1.3 秒以上才出全的入场（逐字打出、迟到的上升、一个字一个字）——显示时间短于“出全时间 + 1 秒”的句子别用（实测）",
    ids: {
      enter: ['hrUneasy', 'hrManifest', 'knReplaceIn', 'tyZoomOne', 'tyRetype', 'xeCloneMorph', 'hzAlreadyThere', 'hzUnwatched', 'hzShakyHand', 'hzFloorSeep', 'hzLateSnap', 'hzLampSweep', 'kzSkipStone', 'tzCaretSet'],
    },
  },
  'count-in': {
    en: "entrances that show other characters first (digits of a counter, random letters, a split-flap) — not for lines shown shorter than about 1.5 s (measured)",
    zh: "先显示别的：先跳数字 / 乱码 / 翻牌再落成字的入场——显示不到约 1.5 秒的句子别用（实测）",
    ids: {
      enter: ['scramble', 'splitFlap', 'odometer', 'matrixRain', 'tzCountSet'],
    },
  },
  occlude: {
    en: "screen effects and transitions that cover, replace or displace the frame where the words are, at a shot start (0.05–0.35 s): the words do not show then — not for lines shown shorter than about 1 s, nor for a line that must hit at once (measured)",
    zh: "挡字：镜头开头 0.05–0.35 秒把字所在的画面盖住 / 替换 / 挪开的画面效果和衔接——显示不到约 1 秒的句子、要一下打中的句子别用（实测）",
    ids: {
      effect: ['bulge', 'macroBlock', 'duotone', 'ditherBit', 'kaleido', 'lightRays', 'filmAdvance', 'perspectiveTilt', 'ripple', 'focusLines', 'speedLines', 'negativeRing', 'snapshot', 'squash', 'hrSignalLoss', 'rgbSplit', 'whipBlur', 'lightSweep', 'splitSlide', 'xrShearSnap', 'xrColumnDrop', 'xrQuadCycle', 'xrFlipTiles', 'xrWaist', 'xrSyncBend', 'xrDropBounce', 'xrDiagSlice', 'xrSlotReel', 'xrCrossSplit', 'xrNested', 'xrExposureDip', 'xrDropout', 'xrPixelSparks', 'hzTear', 'hzColdBreath', 'kzKnockSmear', 'kzShockArcs', 'kzDustLanding', 'kzBulldoze', 'tzRuleFlash', 'tzRegTicks', 'wzShojiPass'],
      transition: ['knCornerSwing', 'xqStripShuffle', 'xqLightLeak', 'xqPagePeel', 'xqFlipOver', 'hzBlackout', 'kzCrushDown', 'kzCarousel', 'wzFusumaPass', 'wzMawariButai'],
    },
  },
  smear: {
    en: "exits that break, blur, burn, drop or wipe the words while 0.3–0.55 s of the line remain; holds and layouts that keep some characters faint or covered — not for lines shown shorter than about 2 s (measured)",
    zh: "弄碎 / 弄糊：离场前 0.3–0.55 秒就把字打碎、模糊、烧掉、坠落、擦掉的退场；一直让部分字淡 / 被盖住的保持和版式——显示不到约 2 秒的句子别用（实测）",
    ids: {
      exit: ['fall', 'sinkMask', 'waveOut', 'blurOutStagger', 'undraw', 'burn', 'sweepCover', 'peelOff', 'scorchOut', 'lampOff', 'tornadoOut', 'rollUpOut', 'fanClose', 'mosaicOut', 'candleOut', 'hrTurnAway', 'hrSwallow', 'hrDrain', 'knWordKick', 'knDiveGlyph', 'tyKeyLast', 'xhKanaFirst', 'xhCombOut', 'xhEndsOut', 'xhFlick', 'xhHopFar', 'xhEatAlong', 'xhShutters', 'xhStomp', 'xhCoinSpin', 'xhPageTurn', 'xhTiltSlide', 'xhPieceStrata', 'xhPieceThin', 'xhPieceParts', 'xiCropTurns', 'xiFinder', 'xiMothHoles', 'xiRings', 'xiPistons', 'xiTwinPlates', 'xiRollShutter', 'xiInverseBand', 'xjQuarterTurn', 'xjPuckHit', 'xjRubberSnap', 'xjSlump', 'xjDoubleVision', 'xjThroughFocus', 'xjStepFade', 'hzOutOfLight', 'hzThumbSmear', 'hzRetinal', 'hzFlatline', 'hzBackAway', 'kzYankOut', 'wzShojiKage', 'wzSumiNijimi', 'wzHanaChiru', 'wzKasumi', 'wzFuroshiki', 'wzToro'],
      hold: ['hzPresence'],
      layout: ['tile', 'hrFlashlight', 'cube', 'blocks', 'crowdBubbles', 'tyKeySplit', 'kzWedge', 'xbIsoStack', 'xdHelix', 'tzWarichu'],
    },
  },
  'faint-copies': {
    en: "holds and layouts that draw the line again in rows of about its size, fainter (echoes, reflections, cyclic shifts, tiles): over a picture the copies do not read — fine as a texture under a short phrase (up to about 6 characters), not where every word must read (measured)",
    zh: "重复变淡：把同一句以差不多的大小再画几行、越来越淡的保持和版式（回声、倒影、循环错位、平铺）——叠在画上那几行读不出；短语（约 6 字以内）当纹理可以，每个字都要读的地方别用（实测）",
    ids: {
      hold: ['echoTrail', 'xkDoubleVision', 'xkReflection', 'hzLoom'],
      layout: ['tile', 'wave', 'gloss', 'stack', 'hrRedacted', 'mirror', 'zoomRepeat', 'balloons', 'magnets', 'shadowPlay', 'glitchGrid', 'tyErode', 'hzReflection', 'xdPivotFan', 'xdDrum', 'xdCyclic', 'xdSkewSweep', 'xdStretchEcho', 'xdColumnEcho', 'xdSpiralEcho'],
    },
  },
  'own-fonts': {
    en: "parts that draw text in a font of their own, not the clip's \"fontRoles\" (measured): the lyric itself in a brush, handwriting, pixel or mono face (和風 boards, notes, LED / terminal / receipt type, a type specimen, ransom letters), or labels and numbers in a heavy gothic (signs, price tags, tickets) — deny them where the film keeps one type voice",
    zh: "自带字体：不跟片段的 fontRoles、用自己的字体写字的部件（实测）——歌词本身用毛笔、手写、像素或等宽体（和风的板子、便签、LED / 终端 / 小票、字样本、拼贴信），或者标签和数字用粗黑体（站牌、价签、票）。全片一个字体声音时 deny 它们",
    ids: {
      decor: ['indexNum', 'tyTextRule'],
      layout: [
        'cassette', 'clapper', 'contour', 'crossword', 'dotMatrix', 'edgeFrame', 'ema', 'hrRedacted', 'hrSpiritPhoto', 'hrWallScrawl', 'hzFogWindow', 'hzTornNote', 'kakejiku', 'knTypeSlam', 'kzLineFeed',
        'ledScroll', 'letterPaper', 'nameTag', 'omikuji', 'orbit', 'polaroid', 'postcard', 'priceTag', 'proofread', 'ransom', 'routeMap', 'stationSign', 'stickyNotes', 'tanzaku', 'tySplitType', 'tyStatCount', 'type',
        'typeSpecimen', 'warningLabel', 'wzAndon', 'wzBanzuke', 'wzByobu', 'wzChikkan', 'wzFurin', 'wzGenjiGumo', 'wzNobori', 'wzNoshi', 'wzSenjafuda', 'wzShikishi', 'wzShogi', 'wzSudare', 'wzTenugui', 'wzTorii', 'wzUchiwa',
        'xaPunchCard', 'xaReceipt', 'xbPolyTrack', 'xcHandheld', 'xdSquareWave',
      ],
    },
  },
  stars: {
    en: 'stars and sparkles of a night sky — star and twinkle decorations, a starfield background, a star glint effect (by their names and drawings): a daylight picture has none (the still MV storyboard keeps them off on daylight palettes)',
    zh: '夜空的星星和闪光——星星 / 闪烁装饰、星空背景、星芒效果（按名字和画法挑出）：白天的画面里没有（静止系分镜在白天色板上自动关掉）',
    ids: { decor: ['constellation', 'twinkle', 'starField', 'starburst', 'xnStars', 'heartsStars'], background: ['starfield'], effect: ['starGlint'] },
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
