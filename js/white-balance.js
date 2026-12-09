/* white-balance.js — makes the page of a shot come out the same whichever
 * lens took it.
 *
 * Each rear lens is its own sensor with its own automatic white balance and
 * tone curve, and iOS Safari gives a page no way to lock either. The
 * ultra-wide in particular renders the very page the main lens took bright
 * and dark flatter: its blacks sit well off zero and its paper runs lighter,
 * which also drains the colour from everything between. What can be held
 * constant is the result. The page's own white and its own black are found in
 * the shot, and both are moved to fixed targets — the same ones for every
 * lens — so one page comes out one way, from any of them.
 *
 * Nothing is assumed about the light. The white is read from the page (the
 * brightest part of it that is not burnt out), the black from its darkest
 * ink. A page that is not near-white — a yellow pad, a coloured sheet — is
 * left alone rather than whitened, and a page with no ink on it keeps its
 * black where it is rather than stretching noise.
 *
 * `levelsFor` and `apply` work on ImageData and need no DOM. Exposes
 * window.WhiteBalance.
 */
(function () {
  "use strict";

  const { CORNER_KEYS, mapCorners } = ImageUtils;

  // Pixels read to judge a page: a few thousand say as much as all of them.
  const SAMPLE_COUNT = 20000;

  // The page is judged this far in from its outline, towards its middle: the
  // outline's edge is the printed border and the desk behind it.
  const PAGE_INSET = 0.96;

  // The brightest share of the page, burnt-out pixels left out, is its paper.
  const PAPER_SHARE = 0.15;
  const BURNT_OUT = 250;
  const MIN_SAMPLES = 500;
  // A page whose paper is dimmer than this is too dark to judge a white from.
  const MIN_PAPER = 90;

  // The most the paper may differ from neutral, red or blue against green, and
  // still be taken for a cast. Beyond it the page is coloured on purpose.
  const MAX_CAST = 1.35;

  // Where every lens's paper and ink land: near-white with room above it for
  // what is brighter, and a black that is ink rather than a hole.
  const TARGET_WHITE = 247;
  const TARGET_BLACK = 28;

  // The darkest ink is the darkest 0.5% of the page — a few stray pixels are
  // not it. It counts only when it is clearly ink, darker than this share of
  // the paper: a page without ink has no black to find, and pale pencil is
  // not worth stretching.
  const BLACK_SHARE = 0.005;
  const INK_BELOW_PAPER = 0.5;

  const LEVELS = 256;

  function luminance(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }

  /** `page` pulled in towards its middle, as a convex quad in pixels. */
  function insetPage(page) {
    const middle = { x: 0, y: 0 };
    for (const key of CORNER_KEYS) { middle.x += page[key].x / 4; middle.y += page[key].y / 4; }
    return mapCorners(page, (point) => ({
      x: middle.x + (point.x - middle.x) * PAGE_INSET,
      y: middle.y + (point.y - middle.y) * PAGE_INSET,
    }));
  }

  /** Whether (x, y) lies inside the convex quad tl→tr→br→bl, either way round. */
  function isInside(page, x, y) {
    let sign = 0;
    for (let i = 0; i < CORNER_KEYS.length; i++) {
      const from = page[CORNER_KEYS[i]], to = page[CORNER_KEYS[(i + 1) % CORNER_KEYS.length]];
      const side = Math.sign((to.x - from.x) * (y - from.y) - (to.y - from.y) * (x - from.x));
      if (side !== 0 && sign !== 0 && side !== sign) return false;
      if (side !== 0) sign = side;
    }
    return true;
  }

  /** Where to look: the part of the image the page covers, as the box around
   *  it and a test for a point being on it. The whole image when there is no
   *  page. */
  function areaOf(imageData, page) {
    if (!page) {
      return { x: 0, y: 0, width: imageData.width, height: imageData.height, contains: () => true };
    }
    const inner = insetPage(page);
    const xs = CORNER_KEYS.map((key) => inner[key].x), ys = CORNER_KEYS.map((key) => inner[key].y);
    const x = Math.max(0, Math.floor(Math.min(...xs))), y = Math.max(0, Math.floor(Math.min(...ys)));
    const right = Math.min(imageData.width, Math.ceil(Math.max(...xs)));
    const bottom = Math.min(imageData.height, Math.ceil(Math.max(...ys)));
    return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y), contains: (px, py) => isInside(inner, px, py) };
  }

  /** The page's pixels by luminance: how many fall at each level, and their
   *  red, green and blue sums, with the burnt-out ones left out. */
  function histogramOf(imageData, page) {
    const area = areaOf(imageData, page);
    const stride = Math.max(1, Math.floor(Math.sqrt(area.width * area.height / SAMPLE_COUNT)));
    const count = new Float64Array(LEVELS);
    const sums = [new Float64Array(LEVELS), new Float64Array(LEVELS), new Float64Array(LEVELS)];
    let total = 0;
    for (let y = area.y; y < area.y + area.height; y += stride) {
      for (let x = area.x; x < area.x + area.width; x += stride) {
        if (!area.contains(x, y)) continue;
        const p = (y * imageData.width + x) * 4;
        const r = imageData.data[p], g = imageData.data[p + 1], b = imageData.data[p + 2];
        if (r >= BURNT_OUT || g >= BURNT_OUT || b >= BURNT_OUT) continue;
        const level = Math.min(LEVELS - 1, Math.round(luminance(r, g, b)));
        count[level]++;
        sums[0][level] += r; sums[1][level] += g; sums[2][level] += b;
        total++;
      }
    }
    return { count, sums, total };
  }

  /** The mean red, green and blue of the brightest PAPER_SHARE of the pixels. */
  function paperOf({ count, sums, total }) {
    const wanted = Math.max(1, Math.round(total * PAPER_SHARE));
    let taken = 0;
    const sum = [0, 0, 0];
    for (let level = LEVELS - 1; level >= 0 && taken < wanted; level--) {
      taken += count[level];
      for (let c = 0; c < 3; c++) sum[c] += sums[c][level];
    }
    return sum.map((value) => value / taken);
  }

  /** The luminance the darkest BLACK_SHARE of the pixels reaches. */
  function darkestOf({ count, total }) {
    const wanted = Math.max(1, Math.round(total * BLACK_SHARE));
    let taken = 0;
    for (let level = 0; level < LEVELS; level++) {
      taken += count[level];
      if (taken >= wanted) return level;
    }
    return 0;
  }

  /**
   * What `apply` needs to bring the page in `imageData` to the one white and
   * black, or null when it should be left as it is: too few pixels to judge,
   * a page too dark to have a white, or one that is coloured rather than
   * tinted.
   * @param page  { tl, tr, br, bl } where the page is, in the image's pixels;
   *              the whole image is judged when null
   * @returns { black, white: [r, g, b] } | null
   */
  function levelsFor(imageData, page) {
    const histogram = histogramOf(imageData, page);
    if (histogram.total < MIN_SAMPLES) return null;
    const white = paperOf(histogram);
    const [r, g, b] = white;
    const paper = luminance(r, g, b);
    if (paper < MIN_PAPER) return null;
    const isTinted = (channel) => channel / g <= MAX_CAST && channel / g >= 1 / MAX_CAST;
    if (!isTinted(r) || !isTinted(b)) return null;
    const darkest = darkestOf(histogram);
    return { black: darkest < INK_BELOW_PAPER * paper ? darkest : 0, white };
  }

  /** Brings `imageData`'s pixels to `levels`, in place: the page's black to
   *  TARGET_BLACK, and its white, in each channel, to TARGET_WHITE. */
  function apply(imageData, levels) {
    const tables = levels.white.map((white) => {
      const table = new Uint8ClampedArray(LEVELS);
      const scale = (TARGET_WHITE - TARGET_BLACK) / Math.max(1, white - levels.black);
      for (let value = 0; value < LEVELS; value++) table[value] = Math.round(TARGET_BLACK + (value - levels.black) * scale);
      return table;
    });
    const { data } = imageData;
    for (let p = 0; p < data.length; p += 4) {
      data[p] = tables[0][data[p]];
      data[p + 1] = tables[1][data[p + 1]];
      data[p + 2] = tables[2][data[p + 2]];
    }
  }

  window.WhiteBalance = { levelsFor, apply, TARGET_WHITE, TARGET_BLACK };
})();
