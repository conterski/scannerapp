/* white-balance.js — makes the page of a shot come out the same white
 * whichever lens took it.
 *
 * Each rear lens is its own sensor with its own automatic white balance and
 * tone curve, and iOS Safari gives a page no way to lock either. The ultra-wide
 * in particular renders white paper dull and tinted, and lifts its blacks
 * (glare and a flat curve), so a Macro shot of the very page the main lens
 * took bright and dark looks washed out. What can be held constant is the
 * result: the page's own white is found in the shot and scaled to one neutral
 * white, and — for the ultra-wide only — its darkest ink is pulled back
 * towards black.
 *
 * Nothing is assumed about the light. The white is read from the page (the
 * brightest part of it that is not burnt out), a page that is not near-white —
 * a yellow pad, a coloured sheet — is left alone rather than whitened, and a
 * page with no ink on it is never stretched into noise.
 *
 * `levelsFor` and `apply` work on ImageData and need no DOM. Exposes
 * window.WhiteBalance.
 */
(function () {
  "use strict";

  // Pixels read to judge a page: a few thousand say as much as all of them.
  const SAMPLE_COUNT = 20000;

  // The brightest share of the page, burnt-out pixels left out, is its paper.
  const PAPER_SHARE = 0.15;
  const BURNT_OUT = 250;
  const MIN_SAMPLES = 500;
  // A page whose paper is dimmer than this is too dark to judge a white from.
  const MIN_PAPER = 90;

  // The most the paper may differ from neutral, red or blue against green, and
  // still be taken for a cast. Beyond it the page is coloured on purpose.
  const MAX_CAST = 1.35;

  // Where paper lands: near-white, with room above it for what is brighter.
  const TARGET_WHITE = 247;

  // The darkest ink is the darkest 0.5% of the page — a few stray pixels are
  // not it. It is only lifted when it is well darker than the paper (a page
  // without ink has no black to find), and no further than this: a page whose
  // darkest part is mid-grey is a dark scene, not lifted blacks.
  const BLACK_SHARE = 0.005;
  const INK_BELOW_PAPER = 0.6;
  const MAX_BLACK = 60;

  const LEVELS = 256;

  function luminance(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }

  /** `box` clipped to the image, or the whole image when it holds no pixels.
   *  @param box  { x, y, width, height } in the image's pixels, or null */
  function samplingBox(imageData, box) {
    const whole = { x: 0, y: 0, width: imageData.width, height: imageData.height };
    if (!box) return whole;
    const x0 = Math.max(0, Math.floor(box.x)), y0 = Math.max(0, Math.floor(box.y));
    const x1 = Math.min(imageData.width, Math.ceil(box.x + box.width));
    const y1 = Math.min(imageData.height, Math.ceil(box.y + box.height));
    return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : whole;
  }

  /** The page's pixels by luminance: how many fall at each level, and their
   *  red, green and blue sums, with the burnt-out ones left out. */
  function histogramOf(imageData, box) {
    const area = samplingBox(imageData, box);
    const stride = Math.max(1, Math.floor(Math.sqrt(area.width * area.height / SAMPLE_COUNT)));
    const count = new Float64Array(LEVELS);
    const sums = [new Float64Array(LEVELS), new Float64Array(LEVELS), new Float64Array(LEVELS)];
    let total = 0;
    for (let y = area.y; y < area.y + area.height; y += stride) {
      for (let x = area.x; x < area.x + area.width; x += stride) {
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
   * What `apply` needs to bring the page in `imageData` to a neutral white,
   * or null when it should be left as it is: too few pixels to judge, a page
   * too dark to have a white, or one that is coloured rather than tinted.
   * @param box      { x, y, width, height } where the page is, in the image's
   *                 pixels; the whole image when null
   * @param options  { liftBlack } also pulls the darkest ink back towards black
   * @returns { black, white: [r, g, b] } | null
   */
  function levelsFor(imageData, box, options) {
    const histogram = histogramOf(imageData, box);
    if (histogram.total < MIN_SAMPLES) return null;
    const white = paperOf(histogram);
    const [r, g, b] = white;
    if (luminance(r, g, b) < MIN_PAPER) return null;
    const isTinted = (channel) => channel / g <= MAX_CAST && channel / g >= 1 / MAX_CAST;
    if (!isTinted(r) || !isTinted(b)) return null;
    let black = 0;
    if (options && options.liftBlack) {
      const darkest = darkestOf(histogram);
      if (darkest < INK_BELOW_PAPER * luminance(r, g, b)) black = Math.min(darkest, MAX_BLACK);
    }
    return { black, white };
  }

  /** Brings `imageData`'s pixels to `levels`, in place: black to 0, the
   *  paper's white in each channel to TARGET_WHITE. */
  function apply(imageData, levels) {
    const tables = levels.white.map((white) => {
      const table = new Uint8ClampedArray(LEVELS);
      const scale = TARGET_WHITE / Math.max(1, white - levels.black);
      for (let value = 0; value < LEVELS; value++) table[value] = Math.round((value - levels.black) * scale);
      return table;
    });
    const { data } = imageData;
    for (let p = 0; p < data.length; p += 4) {
      data[p] = tables[0][data[p]];
      data[p + 1] = tables[1][data[p + 1]];
      data[p + 2] = tables[2][data[p + 2]];
    }
  }

  /** Corrects `canvas` in place; false when its page was left alone. See
   *  levelsFor for `box` and `options`. */
  function balanceCanvas(canvas, box, options) {
    const context = canvas.getContext("2d");
    const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
    const levels = levelsFor(imageData, box, options);
    if (!levels) return false;
    apply(imageData, levels);
    context.putImageData(imageData, 0, 0);
    return true;
  }

  window.WhiteBalance = { levelsFor, apply, balanceCanvas, TARGET_WHITE };
})();
