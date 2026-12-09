// The in-page camera on a synthetic scene: the stream opens at the frame
// that puts the most pixels on a page, the live outline finds the page where
// it is on screen, the hints and the auto shutter read it, a tap becomes a
// photo, and Done hands the shots to the pipeline as cropped pages.
import { test, expect } from "@playwright/test";
import { openApp, expectPages } from "./app-helpers.mjs";

// Phones as the camera sees them, portrait: one that offers a full-size 4:3
// frame, one that offers 16:9 only, and one whose 4:3 frames are all small.
const FULL_4_3 = [[3024, 4032], [2160, 3840], [1080, 1920]];
const ONLY_16_9 = [[2160, 3840], [1080, 1920]];
const SMALL_4_3 = [[1440, 1920], [2160, 3840]];

// A page pushed off the right of the frame, for the cut-off cases.
const RUNS_OFF = { paper: "a4", background: "dark", fill: 0.55, offset: [0.32, 0] };

// An iPhone's cameras as the browser lists them: the fused camera a plain
// request is answered by, the lenses, and the front one.
const IPHONE_CAMERAS = [
  { label: "Back Triple Camera", deviceId: "triple" },
  { label: "Back Ultra Wide Camera", deviceId: "ultra" },
  { label: "Back Camera", deviceId: "main" },
  { label: "Front Camera", deviceId: "front" },
];
const ONE_LENS_CAMERAS = [{ label: "Back Camera", deviceId: "main" }, { label: "Front Camera", deviceId: "front" }];

async function openCamera(page, { scene = "plain-wood-flat", formats = FULL_4_3, cameras = null, capabilities = {} } = {}) {
  await page.evaluate(({ scene, formats, cameras, capabilities }) => { window.cameraLog = FakeCamera.install({ scene, formats, cameras, capabilities }); }, { scene, formats, cameras, capabilities });
  await page.locator("#cameraBtn").click();
  await expect(page.locator("#shutterBtn")).toBeEnabled({ timeout: 60_000 });
}

const outlineShown = (page) => expect(page.locator("#captureOutline")).not.toHaveAttribute("hidden", "", { timeout: 30_000 });

test("a phone with a full-size 4:3 frame is given it", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { formats: FULL_4_3 });
  await expect(page.locator("#frameInfo")).toHaveText("3024×4032 · 30 fps → 2850 · no lock");
  expect(await page.evaluate(() => window.cameraLog.applied.length)).toBe(0);
});

test("a phone offering only 16:9 keeps its 16:9 frame, asked once", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { formats: ONLY_16_9 });
  await expect(page.locator("#frameInfo")).toHaveText("2160×3840 · 30 fps → 2850 · no lock");
  expect(await page.evaluate(() => window.cameraLog.applied.length)).toBe(0);
});

test("a phone whose 4:3 frames are small is switched to its larger 16:9 frame, once", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { formats: SMALL_4_3 });
  await expect(page.locator("#frameInfo")).toHaveText("2160×3840 · 30 fps → 2850 · no lock");
  expect(await page.evaluate(() => window.cameraLog.applied.length)).toBe(1);
});

test("a phone that keeps its small 4:3 frame when asked to switch is not waited on", async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => { window.cameraLog = FakeCamera.install({ scene: "plain-wood-flat", formats: [[1440, 1920]] }); });
  const clicked = Date.now();
  await page.locator("#cameraBtn").click();
  await expect(page.locator("#shutterBtn")).toBeEnabled({ timeout: 60_000 });
  expect(Date.now() - clicked).toBeLessThan(1500); // the resize deadline is 2 s
  await expect(page.locator("#frameInfo")).toHaveText("1440×1920 · 30 fps · no lock");
});

test("the outline sits on the page as the letterboxed preview shows it", async ({ page }) => {
  await openApp(page);
  await openCamera(page);
  await outlineShown(page);
  await page.waitForTimeout(1000); // let the fused outline settle
  const { drawn, expected, width } = await page.evaluate(() => {
    const video = document.getElementById("captureVideo");
    const box = { width: video.clientWidth, height: video.clientHeight };
    const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight);
    const offsetX = (box.width - video.videoWidth * scale) / 2, offsetY = (box.height - video.videoHeight * scale) / 2;
    const truth = window.cameraLog.truthInFrame();
    const points = document.querySelector("#captureOutline polygon").getAttribute("points").trim().split(/\s+/)
      .map((pair) => pair.split(",").map(Number));
    return {
      drawn: points,
      expected: ["tl", "tr", "br", "bl"].map((key) => [truth[key].x * scale + offsetX, truth[key].y * scale + offsetY]),
      width: box.width,
    };
  });
  drawn.forEach(([x, y], i) => {
    expect(Math.hypot(x - expected[i][0], y - expected[i][1]), `corner ${i}`).toBeLessThan(0.03 * width);
  });
});

test("a page running off the frame is called out, and its shot flagged for a check", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { scene: RUNS_OFF });
  await expect(page.locator("#captureHint")).toHaveText("Move back — the page runs off the edge", { timeout: 30_000 });
  await page.locator("#shutterBtn").click();
  await expect(page.locator("#shotStrip img")).toHaveCount(1, { timeout: 30_000 });
  await page.locator("#captureDoneBtn").click();
  await expectPages(page, 1);
  await expect(page.locator(".page-card--check")).toHaveCount(1);
});

test("glare on the page is called out", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { scene: "glare-on-page" });
  await expect(page.locator("#captureHint")).toHaveText(/^Glare on the page/, { timeout: 30_000 });
});

test("auto capture takes a steady page once, and not again while it stays", async ({ page }) => {
  await openApp(page);
  await openCamera(page);
  await page.locator("#autoBtn").click();
  await expect(page.locator("#autoBtn")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#shotCount")).toHaveText("1 photo", { timeout: 30_000 });
  await page.waitForTimeout(3000);
  await expect(page.locator("#shotCount")).toHaveText("1 photo");
  // A look at the shots and back, the page still under the camera: not taken again.
  await expect(page.locator("#shotStrip img")).toHaveCount(1, { timeout: 30_000 });
  await page.locator("#shotStrip").click();
  await page.locator("#galleryCloseBtn").click();
  await page.waitForTimeout(3000);
  await expect(page.locator("#shotCount")).toHaveText("1 photo");
});

test("a tap on the shutter becomes a cropped page", async ({ page }) => {
  await openApp(page);
  await openCamera(page);
  await outlineShown(page);
  await expect(page.locator("#captureHint")).toBeHidden();

  await page.locator("#shutterBtn").click();
  await expect(page.locator("#shotCount")).toHaveText("1 photo");
  await expect(page.locator("#shotStrip img")).toHaveCount(1, { timeout: 30_000 });

  await page.locator("#captureDoneBtn").click();
  await expect(page.locator("#captureView")).toBeHidden({ timeout: 30_000 });
  await expectPages(page, 1);
  await expect(page.locator(".page-card--check")).toHaveCount(0);
});

test("leaving the camera releases the stream", async ({ page }) => {
  await openApp(page);
  await openCamera(page);
  await page.locator("#captureDoneBtn").click();
  await expect(page.locator("#captureView")).toBeHidden();
  expect(await page.evaluate(() => document.getElementById("captureVideo").srcObject)).toBeNull();
  await expect(page.locator(".page-card")).toHaveCount(0);
});

const activeCamera = (page) => page.evaluate(() => window.cameraLog.activeDeviceId);

/** The zoom the viewfinder is showing: how far it is magnified, and how far in from its box's edges the kept part lies. */
async function zoomShown(page) {
  const { zoom, clip } = await page.evaluate(() => {
    const style = document.getElementById("captureView").style;
    return { zoom: style.getPropertyValue("--capture-zoom"), clip: style.getPropertyValue("--capture-clip") };
  });
  const [vertical, horizontal] = clip.split(" ").map(parseFloat);
  return { zoom, vertical, horizontal };
}

test("the main lens is pinned at the start, not left to the phone's fused camera", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: IPHONE_CAMERAS });
  expect(await activeCamera(page)).toBe("main");
  const requests = await page.evaluate(() => window.cameraLog.requests.map((request) => request.video.deviceId || null));
  expect(requests).toEqual([null, { exact: "main" }]); // one open to learn the lenses, one pinned
  await expect(page.locator('.zoom-chip[data-step="1"]')).toHaveClass(/is-on/);
  await expect(page.locator("#macroBtn")).toHaveAttribute("aria-pressed", "false");
});

test("0.5× is the whole ultra-wide view, and the zoom row and the Macro button take turns", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: IPHONE_CAMERAS });

  await page.locator('.zoom-chip[data-step="0.5"]').click();
  await expect.poll(() => activeCamera(page)).toBe("ultra");
  await expect(page.locator("#shutterBtn")).toBeEnabled();
  await expect(page.locator('.zoom-chip[data-step="0.5"]')).toHaveClass(/is-on/);
  await expect(page.locator("#macroBtn")).toHaveAttribute("aria-pressed", "false");
  expect(await zoomShown(page)).toMatchObject({ zoom: "1" }); // nothing cropped

  await page.locator('.zoom-chip[data-step="2"]').click();
  await expect.poll(() => activeCamera(page)).toBe("main");
  await expect(page.locator('.zoom-chip[data-step="2"]')).toHaveClass(/is-on/);
});

test("Macro is the ultra-wide cropped to its middle four fifths, a little wider than 1×", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: IPHONE_CAMERAS });

  await page.locator("#macroBtn").click();
  await expect.poll(() => activeCamera(page)).toBe("ultra");
  await expect(page.locator("#shutterBtn")).toBeEnabled();
  await expect(page.locator("#macroBtn")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".zoom-chip[data-step].is-on")).toHaveCount(0); // macro is a view of its own
  const shown = await zoomShown(page);
  expect(shown.zoom).toBe("1.25");
  // A 3:4 frame letterboxed on 390×844 is 390×520; four fifths of it is 312×416, centred.
  expect(shown.vertical).toBeCloseTo(214, 1);
  expect(shown.horizontal).toBeCloseTo(39, 1);

  // What is kept is what is shown: the middle four fifths of the ultra-wide's
  // 3024×4032 frame, 2419×3226, brought to the 2850 long edge the photo is capped at.
  await page.locator("#shutterBtn").click();
  await expect(page.locator("#shotStrip img")).toHaveCount(1, { timeout: 30_000 });
  const size = await page.locator("#shotStrip img").evaluate((image) => [image.naturalWidth, image.naturalHeight]);
  expect(size).toEqual([2138, 2850]);

  // Off again: the zoom step it was on, on its own lens.
  await page.locator("#macroBtn").click();
  await expect.poll(() => activeCamera(page)).toBe("main");
  await expect(page.locator("#macroBtn")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('.zoom-chip[data-step="1"]')).toHaveClass(/is-on/);

  // Macro from the ultra-wide at 0.5× needs no new camera, only the crop.
  await page.locator('.zoom-chip[data-step="0.5"]').click();
  await expect.poll(() => activeCamera(page)).toBe("ultra");
  const opened = await page.evaluate(() => window.cameraLog.requests.length);
  await page.locator("#macroBtn").click();
  await expect(page.locator("#macroBtn")).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => window.cameraLog.requests.length)).toBe(opened);
  expect((await zoomShown(page)).zoom).toBe("1.25");
});

test("the lens choice is remembered for the next time the camera opens", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: IPHONE_CAMERAS });
  await page.locator("#macroBtn").click();
  await expect.poll(() => activeCamera(page)).toBe("ultra");
  await page.locator("#captureDoneBtn").click();
  await expect(page.locator("#captureView")).toBeHidden();
  await openCamera(page, { cameras: IPHONE_CAMERAS });
  expect(await activeCamera(page)).toBe("ultra");
  await expect(page.locator("#macroBtn")).toHaveAttribute("aria-pressed", "true");
});

test("2× stays on the main lens, shows the middle of the frame, and keeps exactly that", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: IPHONE_CAMERAS });
  const opened = await page.evaluate(() => window.cameraLog.requests.length);

  await page.locator('.zoom-chip[data-step="2"]').click();
  expect(await page.evaluate(() => window.cameraLog.requests.length)).toBe(opened); // a crop, not a new camera
  const shown = await page.evaluate(() => {
    const style = document.getElementById("captureView").style;
    return { zoom: style.getPropertyValue("--capture-zoom"), clip: style.getPropertyValue("--capture-clip") };
  });
  expect(shown.zoom).toBe("2");
  // A 3:4 frame letterboxed on 390×844: 390 wide, 520 tall, so the half of it kept is 97.5px in from the sides.
  const [vertical, horizontal] = shown.clip.split(" ").map(parseFloat);
  expect(vertical).toBeCloseTo(292, 1);
  expect(horizontal).toBeCloseTo(97.5, 1);

  await page.locator("#shutterBtn").click();
  await expect(page.locator("#shotStrip img")).toHaveCount(1, { timeout: 30_000 });
  const size = await page.locator("#shotStrip img").evaluate((image) => [image.naturalWidth, image.naturalHeight]);
  expect(size).toEqual([1512, 2016]); // the middle quarter of the 3024×4032 frame
});

test("Macro sits beside 3× in the one centred zoom group", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: IPHONE_CAMERAS });
  const labels = await page.locator("#zoomBar button:visible").allTextContents();
  expect(labels).toEqual(["0.5×", "1×", "2×", "3×", "MACRO"]);
  const bar = await page.locator("#zoomBar").boundingBox();
  expect(bar.x + bar.width / 2).toBeCloseTo(195, 0); // the middle of a 390px screen
});

test("a phone without an ultra-wide offers neither Macro nor 0.5×", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: ONE_LENS_CAMERAS });
  await expect(page.locator("#macroBtn")).toBeHidden();
  await expect(page.locator('.zoom-chip[data-step="0.5"]')).toBeHidden();
  await expect(page.locator('.zoom-chip[data-step="3"]')).toBeVisible();
  expect(await activeCamera(page)).toBe("main");
});

test("a lens that will not open is put back, and the camera carries on", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: IPHONE_CAMERAS });
  await page.evaluate(() => {
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (constraints.video.deviceId && constraints.video.deviceId.exact === "ultra") {
        throw Object.assign(new Error("busy"), { name: "NotReadableError" });
      }
      return open(constraints);
    };
  });
  await page.locator('.zoom-chip[data-step="0.5"]').click();
  await expect(page.locator("#captureHint")).toHaveText("That lens wouldn't open");
  await expect(page.locator("#shutterBtn")).toBeEnabled();
  await expect(page.locator('.zoom-chip[data-step="1"]')).toHaveClass(/is-on/);
  expect(await activeCamera(page)).toBe("main");
  await page.locator("#shutterBtn").click();
  await expect(page.locator("#shotStrip img")).toHaveCount(1, { timeout: 30_000 });
});

const HOLDABLE = { exposureMode: ["continuous", "manual"], whiteBalanceMode: ["continuous", "manual"] };
const appliedConstraints = (page) => page.evaluate(() => window.cameraLog.applied.map((next) => next.advanced[0]));

test("a phone that reports no exposure control gets no lock, and the readout says so", async ({ page }) => {
  await openApp(page);
  await openCamera(page);
  await expect(page.locator("#lockBtn")).toBeHidden();
  await expect(page.locator("#frameInfo")).toHaveText(/ · no lock$/);
});

test("a phone that can hold its exposure and white balance gets a lock that does so, and lets go", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { capabilities: HOLDABLE });
  await expect(page.locator("#frameInfo")).toHaveText(/ · lock exposure \+ white balance$/);
  await expect(page.locator("#lockBtn")).toHaveAttribute("aria-pressed", "false");

  await page.locator("#lockBtn").click();
  await expect(page.locator("#lockBtn")).toHaveClass(/is-on/);
  expect(await appliedConstraints(page)).toEqual([{ exposureMode: "manual" }, { whiteBalanceMode: "manual" }]);

  await page.locator("#lockBtn").click();
  await expect(page.locator("#lockBtn")).not.toHaveClass(/is-on/);
  expect((await appliedConstraints(page)).slice(2)).toEqual([{ exposureMode: "continuous" }, { whiteBalanceMode: "continuous" }]);
});

test("a control that only meters once is held by metering once, and one that is missing is left alone", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { capabilities: { exposureMode: ["continuous", "single-shot"] } });
  await expect(page.locator("#frameInfo")).toHaveText(/ · lock exposure$/);
  await page.locator("#lockBtn").click();
  await expect(page.locator("#lockBtn")).toHaveClass(/is-on/);
  expect(await appliedConstraints(page)).toEqual([{ exposureMode: "single-shot" }]);
});

test("a lock the phone refuses is not shown as on", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { capabilities: HOLDABLE });
  await page.evaluate(() => {
    const track = document.getElementById("captureVideo").srcObject.getVideoTracks()[0];
    track.applyConstraints = async () => { throw new Error("refused"); };
  });
  await page.locator("#lockBtn").click();
  await expect(page.locator("#lockBtn")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#lockBtn")).not.toHaveClass(/is-on/);
});

test("a new lens is a new camera: the lock starts off again, for the page to be framed first", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: IPHONE_CAMERAS, capabilities: HOLDABLE });
  await page.locator("#lockBtn").click();
  await expect(page.locator("#lockBtn")).toHaveClass(/is-on/);

  await page.locator('.zoom-chip[data-step="0.5"]').click();
  await expect(page.locator('.zoom-chip[data-step="0.5"]')).toHaveClass(/is-on/);
  await expect(page.locator("#lockBtn")).not.toHaveClass(/is-on/);
  await expect(page.locator("#lockBtn")).toBeVisible();
});

test("a zoom step on the same lens keeps the lock, since the camera is the same", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: IPHONE_CAMERAS, capabilities: HOLDABLE });
  await page.locator("#lockBtn").click();
  await page.locator('.zoom-chip[data-step="2"]').click();
  await expect(page.locator('.zoom-chip[data-step="2"]')).toHaveClass(/is-on/);
  await expect(page.locator("#lockBtn")).toHaveClass(/is-on/);
});

test("a black frame is never saved as a shot", async ({ page }) => {
  await openApp(page);
  await openCamera(page);
  await page.evaluate(() => { window.cameraLog.blank = true; });
  await page.waitForTimeout(300);
  await page.locator("#shutterBtn").click();
  await expect(page.locator("#captureHint")).toHaveText("That shot came out blank — try again");
  await expect(page.locator("#shotCount")).toHaveText("0 photos");
  await expect(page.locator("#shotStrip")).toBeHidden();

  await page.evaluate(() => { window.cameraLog.blank = false; });
  await page.waitForTimeout(300);
  await page.locator("#shutterBtn").click();
  await expect(page.locator("#shotStrip img")).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator("#shotCount")).toHaveText("1 photo");
});

test("a notice keeps the line for its moment: the guidance's advice waits behind it, then comes back", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { scene: RUNS_OFF });
  const hint = page.locator("#captureHint");
  const advice = "Move back — the page runs off the edge";
  await expect(hint).toHaveText(advice, { timeout: 30_000 });

  await page.evaluate(() => { window.cameraLog.blank = true; });
  await page.waitForTimeout(300);
  await page.locator("#shutterBtn").click();
  const notice = "That shot came out blank — try again";
  await expect(hint).toHaveText(notice);

  // The page is back in view, so the guidance wants its advice up again —
  // after the time it takes to settle, which is well inside the notice's own.
  await page.evaluate(() => { window.cameraLog.blank = false; });
  await page.waitForTimeout(1500);
  await expect(hint).toHaveText(notice);

  await expect(hint).toHaveText(advice, { timeout: 10_000 });
});

test("zoomed in, the outline finds a page that fills the zoomed view, and lies where the view shows it", async ({ page }) => {
  await openApp(page);
  // A page covering 15% of the frame sits inside the middle quarter that 2× keeps, and fills most of it.
  await openCamera(page, { scene: { paper: "a4", background: "dark", fill: 0.15 }, cameras: IPHONE_CAMERAS });
  await outlineShown(page);
  await page.locator('.zoom-chip[data-step="2"]').click();
  await outlineShown(page);
  await page.waitForTimeout(1000);
  const { drawn, expected } = await page.evaluate(() => {
    const video = document.getElementById("captureVideo");
    const box = { width: video.clientWidth, height: video.clientHeight };
    const scale = Math.min(box.width / video.videoWidth, box.height / video.videoHeight);
    const offsetX = (box.width - video.videoWidth * scale) / 2, offsetY = (box.height - video.videoHeight * scale) / 2;
    const truth = window.cameraLog.truthInFrame();
    const points = document.querySelector("#captureOutline polygon").getAttribute("points").trim().split(/\s+/)
      .map((pair) => pair.split(",").map(Number));
    return {
      drawn: points,
      expected: ["tl", "tr", "br", "bl"].map((key) => [truth[key].x * scale + offsetX, truth[key].y * scale + offsetY]),
    };
  });
  // The outline stays in the video's own pixels, which the zoom then magnifies with the video.
  drawn.forEach(([x, y], i) => {
    expect(Math.hypot(x - expected[i][0], y - expected[i][1]), `corner ${i}`).toBeLessThan(0.03 * 390);
  });
});

// How two lenses render one page unless it is corrected. The ultra-wide: warm,
// with its blacks lifted well off zero. The main lens: a little warm, a little lifted.
const ULTRA_WIDE_LOOK = { tint: [1, 0.92, 0.72], lift: 45 };
const MAIN_LOOK = { tint: [1, 0.97, 0.95], lift: 8 };
const DIFFERENT_LENSES = [
  { label: "Back Triple Camera", deviceId: "triple" },
  { label: "Back Ultra Wide Camera", deviceId: "ultra", look: ULTRA_WIDE_LOOK },
  { label: "Back Camera", deviceId: "main", look: MAIN_LOOK },
  { label: "Front Camera", deviceId: "front" },
];

/** How the page reads in the middle of an <img> or <video>: the paper's mean
 *  colour (its brightest tenth) and how dark the ink goes (its 5th
 *  percentile). Runs in the page. */
function measurePage(source) {
  const sourceWidth = source.naturalWidth || source.videoWidth, sourceHeight = source.naturalHeight || source.videoHeight;
  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = Math.round(sourceHeight * 400 / sourceWidth);
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const width = Math.round(canvas.width * 0.3), height = Math.round(canvas.height * 0.3);
  const { data } = context.getImageData(Math.round((canvas.width - width) / 2), Math.round((canvas.height - height) / 2), width, height);
  const pixels = [];
  for (let i = 0; i < data.length; i += 4) {
    pixels.push({ rgb: [data[i], data[i + 1], data[i + 2]], light: 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2] });
  }
  pixels.sort((a, b) => a.light - b.light);
  const brightest = pixels.slice(-Math.ceil(pixels.length * 0.1));
  const paper = [0, 1, 2].map((c) => brightest.reduce((sum, pixel) => sum + pixel.rgb[c], 0) / brightest.length);
  return { paper, ink: pixels[Math.floor(pixels.length * 0.05)].light };
}
const castOf = ({ paper }) => Math.max(...paper) - Math.min(...paper);
const difference = (a, b) => Math.max(...a.map((value, channel) => Math.abs(value - b[channel])));

/** The strengths Sharpen is asked for, one per shot taken from now on. */
const recordSharpening = (page) => page.evaluate(() => {
  window.sharpenedWith = [];
  const apply = window.Sharpen.apply;
  window.Sharpen.apply = (imageData, strength) => { window.sharpenedWith.push(strength); return apply(imageData, strength); };
});
const sharpenedWith = (page) => page.evaluate(() => window.sharpenedWith);

test("only the ultra-wide's shots are sharpened: a shot at 1× is left as the camera gave it", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: IPHONE_CAMERAS });
  expect(await activeCamera(page)).toBe("main");
  await recordSharpening(page);
  await page.locator("#shutterBtn").click();
  await expect(page.locator("#shotStrip img")).toHaveCount(1, { timeout: 30_000 });
  expect(await sharpenedWith(page)).toEqual([]);

  await page.locator("#macroBtn").click();
  await expect.poll(() => activeCamera(page)).toBe("ultra");
  await expect(page.locator("#shutterBtn")).toBeEnabled();
  await page.locator("#shutterBtn").click();
  await expect(page.locator("#shotStrip img")).toHaveCount(2, { timeout: 30_000 });
  expect(await sharpenedWith(page)).toEqual([{ amount: 0.6, radius: 2 }]);
});

test("a page shot in Macro is saved the same as shot at 1×, from lenses that render it differently", async ({ page }) => {
  await openApp(page);
  await openCamera(page, { cameras: DIFFERENT_LENSES });
  expect(await activeCamera(page)).toBe("main");
  await page.waitForTimeout(500);
  const rawMain = await page.locator("#captureVideo").evaluate(measurePage);
  await page.locator("#shutterBtn").click();
  await expect(page.locator("#shotStrip img")).toHaveCount(1, { timeout: 30_000 });

  await page.locator("#macroBtn").click();
  await expect.poll(() => activeCamera(page)).toBe("ultra");
  await expect(page.locator("#shutterBtn")).toBeEnabled();
  await page.waitForTimeout(500);
  const rawMacro = await page.locator("#captureVideo").evaluate(measurePage);
  await page.locator("#shutterBtn").click();
  await expect(page.locator("#shotStrip img")).toHaveCount(2, { timeout: 30_000 });

  // The control: the two lenses really do render the page apart, in colour and in black.
  expect(difference(rawMain.paper, rawMacro.paper)).toBeGreaterThan(30);
  expect(rawMacro.ink - rawMain.ink).toBeGreaterThan(25);

  const shots = [await page.locator("#shotStrip img").nth(0).evaluate(measurePage), await page.locator("#shotStrip img").nth(1).evaluate(measurePage)];
  for (const shot of shots) {
    expect(castOf(shot)).toBeLessThan(8); // neutral paper...
    expect(Math.min(...shot.paper)).toBeGreaterThan(235); // ...at the one white...
    expect(shot.ink).toBeLessThan(60); // ...and ink at a real black
  }
  // The same page, from either lens, saved alike.
  expect(difference(shots[0].paper, shots[1].paper)).toBeLessThan(8);
  expect(Math.abs(shots[0].ink - shots[1].ink)).toBeLessThan(15);
});
