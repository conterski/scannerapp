/* page-number.js — the "Page numbers" setting: a small translucent number in
 * the bottom-right corner of every scan that leaves the app, shown on the
 * page cards too so it can be seen before anything is exported.
 *
 * Stamped on the way out rather than into the saved scan. A page's number is
 * its position in the list, and that changes whenever pages are reordered or
 * one is deleted — baking it in would mean re-rendering the whole document
 * every time either happened. Numbering the copy that is exported keeps the
 * number true to the list on screen, costs nothing while the setting is off,
 * and needs no re-render when it is switched on.
 *
 * The size is the user's, in steps; the export and the cards' preview both
 * read it from here, as a share of the page's longest side, so a card shows
 * the number as it will be stamped.
 *
 * Exposes window.PageNumber.
 */
(function () {
  "use strict";

  // Shares of the scan's longest side, so the mark reads the same on a compact
  // scan as on a full-resolution one.
  const BASE_SIZE_SHARE = 0.022;
  const MARGIN_SHARE = 0.022;

  // What each step of the size setting multiplies the base by; the default is
  // twice the size the number had before it could be changed.
  const SIZE_MULTIPLIERS = [1, 1.5, 2, 3, 4];
  const DEFAULT_SIZE_STEP = 3;

  const MARK_MIN_SIZE_PX = 12;
  const MARK_COLOUR = "rgba(51, 51, 51, 0.45)";

  const flag = PersistedFlag.create({
    storageKey: "scannerapp:pageNumbers",
    label: "page-numbers",
    defaultEnabled: false,
  });

  const sizeSetting = PersistedFlag.createNumber({
    storageKey: "scannerapp:pageNumberSize",
    label: "page-number-size",
    defaultValue: DEFAULT_SIZE_STEP,
  });

  // ---------------------------------------------------------------
  // Size
  // ---------------------------------------------------------------

  /** A step is 1 to the number of sizes there are; anything else — a value
   *  left by another version, say — is the default. */
  function normalizeStep(step) {
    return Number.isInteger(step) && step >= 1 && step <= SIZE_MULTIPLIERS.length ? step : DEFAULT_SIZE_STEP;
  }

  function sizeStep() { return normalizeStep(sizeSetting.get()); }

  function setSizeStep(step) { sizeSetting.set(normalizeStep(step)); }

  /** How many times the base size a step is — what the setting shows. */
  function sizeMultiplierAt(step) { return SIZE_MULTIPLIERS[normalizeStep(step) - 1]; }

  /** How large the number is at a step, as a share of the longest side. */
  function sizeShareAt(step) { return BASE_SIZE_SHARE * sizeMultiplierAt(step); }

  /** The number's size and its distance from the corner, in pixels, on a page
   *  whose longest side is `longestSide`. `minSize` keeps it legible on a
   *  scan so small that its share would not be. */
  function markMetrics(longestSide, step, minSize = 0) {
    return {
      size: Math.max(minSize, Math.round(longestSide * sizeShareAt(step))),
      margin: Math.round(longestSide * MARGIN_SHARE),
    };
  }

  /** Tells the page cards what the setting is: the shares go to the style
   *  sheet, which sizes each card's number from its own thumbnail, so nothing
   *  on screen is re-rendered when the setting changes. */
  function applyPreview() {
    const root = document.documentElement;
    root.style.setProperty("--stamp-share", String(sizeShareAt(sizeStep())));
    root.style.setProperty("--stamp-margin-share", String(MARGIN_SHARE));
    document.body.dataset.pageNumbers = flag.isEnabled() ? "on" : "off";
  }

  function loadPersistedSetting() {
    flag.load();
    sizeSetting.load();
  }

  /**
   * The same scans with their page number drawn on, in the order given — the
   * order is the numbering. One at a time on purpose: each page is decoded to
   * a full-resolution canvas, and holding a document's worth of those at once
   * is what exhausts iOS Safari.
   *
   * @param onProgress optional (done, total) — the pass is long enough on a
   *                   large document to be worth reporting
   * @returns Promise<Blob[]>
   */
  async function stampAll(scanBlobs, onProgress) {
    const quality = ScanQuality.currentProfile().quality;
    const stamped = [];
    for (const blob of scanBlobs) {
      stamped.push(await stampOne(blob, stamped.length + 1, quality));
      if (onProgress) onProgress(stamped.length, scanBlobs.length);
    }
    return stamped;
  }

  async function stampOne(blob, pageNumber, quality) {
    // Decoded at its own size: ImageUtils clamps the scale at 1, so a bound of
    // the image's longest side is the image itself, whatever that is.
    const canvas = await ImageUtils.decodeImageToCanvas(blob, Number.MAX_SAFE_INTEGER);
    try {
      draw(canvas, String(pageNumber));
      return await ImageUtils.encodeCanvasToJpeg(canvas, quality);
    } finally {
      ImageUtils.releaseCanvas(canvas);
    }
  }

  function draw(canvas, text) {
    const { size, margin } = markMetrics(Math.max(canvas.width, canvas.height), sizeStep(), MARK_MIN_SIZE_PX);
    const context = canvas.getContext("2d");
    context.font = `600 ${size}px sans-serif`;
    context.fillStyle = MARK_COLOUR;
    context.textAlign = "right";
    context.textBaseline = "bottom";
    context.fillText(text, canvas.width - margin, canvas.height - margin);
  }

  window.PageNumber = {
    loadPersistedSetting,
    isEnabled: flag.isEnabled,
    setEnabled: flag.setEnabled,
    sizeStep,
    setSizeStep,
    sizeMultiplierAt,
    sizeShareAt,
    markMetrics,
    applyPreview,
    stampAll,
  };
})();
