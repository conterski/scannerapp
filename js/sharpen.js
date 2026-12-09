/* sharpen.js — gives back the crispness the ultra-wide lens loses up close.
 *
 * At macro distance the ultra-wide is soft, and Macro then crops into it, so
 * thin ink strokes blur into the paper and read as grey beside the main
 * lens's. An unsharp mask answers that: how far each pixel's brightness
 * stands from the average of those around it is added back to it.
 *
 * Only brightness is sharpened. The same amount is added to red, green and
 * blue, so no colour fringes appear, and a pixel that differs from its
 * surroundings by no more than sensor noise does is left alone, so noise is
 * not turned up with the detail. The brightness and its blur are held as one
 * byte per pixel, which keeps a full-size frame's working memory small enough
 * for a phone.
 *
 * Works on ImageData and needs no DOM. Exposes window.Sharpen.
 */
(function () {
  "use strict";

  // How much of the difference is added back, and how far "around" reaches, in pixels.
  const AMOUNT = 0.6;
  const RADIUS = 2;

  // A pixel this close to its surroundings, of 255, is noise, not detail.
  const NOISE = 3;

  function clamp(value, low, high) { return Math.min(Math.max(value, low), high); }

  function lumaOf(data) {
    const luma = new Uint8Array(data.length / 4);
    for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
      luma[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    return luma;
  }

  /** Averages each run of `radius` either side of every value along `lineCount`
   *  lines of `lineLength` values, from `source` into `target`, with a sliding
   *  window and the line's own ends repeated past its edges. A line starts at
   *  i · `lineStep` and its values are `itemStep` apart. */
  function blurLines(source, target, { lineCount, lineLength, lineStep, itemStep }, radius) {
    const size = 2 * radius + 1;
    const last = lineLength - 1;
    for (let line = 0; line < lineCount; line++) {
      const start = line * lineStep;
      const at = (index) => source[start + clamp(index, 0, last) * itemStep];
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += at(k);
      for (let i = 0; i <= last; i++) {
        target[start + i * itemStep] = Math.round(sum / size);
        sum += at(i + radius + 1) - at(i - radius);
      }
    }
  }

  /** `values`, `width` by `height`, averaged over a box of 2 · radius + 1. */
  function boxBlur(values, width, height, radius) {
    const across = new Uint8Array(values.length);
    const blurred = new Uint8Array(values.length);
    blurLines(values, across, { lineCount: height, lineLength: width, lineStep: width, itemStep: 1 }, radius);
    blurLines(across, blurred, { lineCount: width, lineLength: height, lineStep: 1, itemStep: width }, radius);
    return blurred;
  }

  /** Sharpens `imageData` in place. */
  function apply(imageData) {
    const { data, width, height } = imageData;
    const luma = lumaOf(data);
    const blurred = boxBlur(luma, width, height, RADIUS);
    for (let i = 0, p = 0; i < luma.length; i++, p += 4) {
      const difference = luma[i] - blurred[i];
      if (Math.abs(difference) <= NOISE) continue;
      const boost = Math.round(AMOUNT * difference);
      data[p] += boost; // a Uint8ClampedArray: kept within 0..255
      data[p + 1] += boost;
      data[p + 2] += boost;
    }
  }

  window.Sharpen = { apply };
})();
