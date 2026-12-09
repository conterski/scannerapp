/* capture-lens.js — which lens the in-page camera is on and how far it is
 * zoomed, in the terms of the phone's own Camera app.
 *
 * Two settings carry both. The zoom step — 0.5×, 1×, 2× or 3× — is the
 * Camera app's row: 0.5× is the ultra-wide lens in full, every other step
 * the main lens, zoomed in for 2× and 3×. Macro is separate: the ultra-wide
 * lens again, for how close it can focus, but cropped to its middle four
 * fifths, a little wider than the standard 1× view, so a page is framed much
 * as usual from a little closer.
 * Nothing here switches lens by itself — the lens is whatever these say —
 * which is the point: a camera left to choose its own lens swaps it
 * mid-session.
 *
 * Browsers expose each rear lens as a camera of its own, named by label
 * ("Back Ultra Wide Camera"), and iOS Safari has no zoom control to ask, so
 * every zoom here is a centred crop of the frame (see viewFor).
 *
 * Exposes window.CaptureLens. The decisions are pure; only the step and
 * macro are remembered, like the other capture settings.
 */
(function () {
  "use strict";

  const STEPS = [0.5, 1, 2, 3];
  const MAIN_STEP = STEPS[1];

  // The lenses a phone offers, as they are named here.
  const ULTRA_WIDE = "ultra-wide";
  const MAIN = "main";

  // How far Macro crops into the ultra-wide. It sees twice as wide as the
  // main lens (0.5× against 1×), so a 2× crop would frame exactly as 1× does
  // — but keeps a quarter of the pixels, which reads as soft. 1.5× framed
  // about as 0.75× and kept 44% of them. 1.25× frames wider still (about
  // 0.63×, so the phone is held closer) and keeps 64%: 2419×3226 of the
  // ultra-wide's 3024×4032, which the photo's size cap then brings to
  // 2138×2850. The wider the crop, the more of the lens's soft, distorted edge
  // it takes in.
  const MACRO_CROP = 1.25;

  // How hard each lens's shots are sharpened (see Sharpen). Only the
  // ultra-wide is: it is soft up close. The main lens's shots are left as the
  // camera gives them — a lens with no entry here is not sharpened.
  const SHARPENING = {
    [ULTRA_WIDE]: { amount: 0.6, radius: 2 },
  };

  const BACK_CAMERA = /back|rear|environment/i;
  const ULTRA_WIDE_LABEL = /ultra[\s-]?wide/i;
  // iOS names the lenses it fuses into one switching camera, and the
  // telephoto on its own; none of them is the plain main lens.
  const NOT_THE_MAIN_LENS = /ultra[\s-]?wide|tele|dual|triple/i;
  const MAIN_LABEL = /^back camera$/i;

  const stepSetting = PersistedFlag.createNumber({
    storageKey: "scannerapp:captureZoomStep",
    label: "capture zoom",
    defaultValue: STEPS.indexOf(MAIN_STEP),
  });
  const macroSetting = PersistedFlag.create({
    storageKey: "scannerapp:captureMacro",
    label: "macro lens",
    defaultEnabled: false,
  });

  function loadPersistedSetting() {
    stepSetting.load();
    macroSetting.load();
  }

  /** The step the camera is on, whatever was stored. */
  function step() {
    return STEPS[stepSetting.get()] || MAIN_STEP;
  }

  /** Remembers `next`; a value that is not a step leaves the setting alone. */
  function setStep(next) {
    const index = STEPS.indexOf(next);
    if (index >= 0) stepSetting.set(index);
  }

  function isMacro() { return macroSetting.isEnabled(); }
  function setMacro(on) { macroSetting.setEnabled(on); }

  /** The lens a step asks for on its own. */
  function lensFor(zoomStep) {
    return zoomStep < MAIN_STEP ? ULTRA_WIDE : MAIN;
  }

  /** The lens the camera should be on: Macro is the ultra-wide whatever the
   *  step says. */
  function currentLens() {
    return isMacro() ? ULTRA_WIDE : lensFor(step());
  }

  /** The { amount, radius } `lens`'s shots are sharpened by, or null for a
   *  lens whose shots are not. */
  function sharpeningFor(lens) {
    return SHARPENING[lens] || null;
  }

  /** The crop-zoom of a step and macro setting: 0.5× and 1× are each lens's
   *  own full view, 2× and 3× zoom the main lens in, and Macro crops the
   *  ultra-wide to look like 1×. */
  function zoomFor(zoomStep, macro) {
    return macro ? MACRO_CROP : Math.max(1, zoomStep);
  }

  function zoom() {
    return zoomFor(step(), isMacro());
  }

  /** The part of the frame a zoom shows, centred, as fractions of it —
   *  { x, y, width, height } in 0..1. */
  function viewFor(zoomFactor) {
    const share = 1 / Math.max(1, zoomFactor);
    return { x: (1 - share) / 2, y: (1 - share) / 2, width: share, height: share };
  }

  /** How far in from each edge of the viewfinder's box (`box`, CSS pixels) the
   *  photo's part of the frame lies at `zoomFactor`. The video is shown whole
   *  and letterboxed, so magnifying it about the box's centre shows more of
   *  the frame, top to bottom, than the photo keeps — the rest is hidden, so
   *  that what is on screen is exactly what a shot keeps.
   *  @param frame  { width, height } of the video's own pixels */
  function clipFor(box, frame, zoomFactor) {
    const scale = Math.min(box.width / frame.width, box.height / frame.height);
    const x = (box.width - frame.width * scale / zoomFactor) / 2;
    const y = (box.height - frame.height * scale / zoomFactor) / 2;
    return { top: y, right: x, bottom: y, left: x };
  }

  /** The camera for `lens` among what enumerateDevices() lists, or null when
   *  the phone has none the page can tell apart — Macro and 0.5× are then
   *  hidden, and the main lens is left to the browser's own choice. */
  function pickDevice(devices, lens) {
    const matches = (pattern, exclude) => devices.find((device) =>
      device.kind === "videoinput" && BACK_CAMERA.test(device.label) &&
      pattern.test(device.label) && !(exclude && exclude.test(device.label)));
    const found = lens === ULTRA_WIDE ? matches(ULTRA_WIDE_LABEL) : matches(MAIN_LABEL, NOT_THE_MAIN_LENS);
    return found ? found.deviceId : null;
  }

  window.CaptureLens = {
    STEPS, ULTRA_WIDE, MAIN, MACRO_CROP,
    loadPersistedSetting,
    step, setStep, isMacro, setMacro, lensFor, currentLens, sharpeningFor, zoomFor, zoom, viewFor, clipFor, pickDevice,
  };
})();
