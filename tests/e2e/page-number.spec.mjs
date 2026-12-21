// The page number: shown on each page card and in the crop view as it will be
// stamped on the export, at a size the settings sheet adjusts — default twice
// the old size — and left off the last page unless the setting says otherwise.
import { test, expect } from "@playwright/test";
import { openApp, sceneJpeg, addPhotos, expectPages } from "./app-helpers.mjs";

const DEFAULT_SHARE = 0.044;
const MARGIN_SHARE = 0.045;

test.beforeEach(async ({ page }) => {
  await openApp(page);
  const scan = await sceneJpeg(page, "plain-wood-tilt");
  await addPhotos(page, [scan, scan]);
  await expectPages(page, 2);
  await expect(page.locator(".page-thumb-wrap img").first()).toBeVisible();
});

const firstStamp = (page) => page.locator(".page-card").first().locator(".page-stamp");
const lastStamp = (page) => page.locator(".page-card").last().locator(".page-stamp");
const firstImage = (page) => page.locator(".page-card").first().locator(".page-thumb-wrap img");

async function openSettings(page) {
  await page.locator("#settingsBtn").click();
  await expect(page.locator("#settingsSheet")).toBeVisible();
}

async function closeSettings(page) {
  await page.locator("#settingsDoneBtn").click();
  await expect(page.locator("#settingsSheet")).toBeHidden();
}

async function turnNumbersOn(page) {
  await openSettings(page);
  await page.locator("#pageNumberCheck").check();
  await closeSettings(page);
}

/** Moves the slider to a step the way a drag would: a value, then `input`. */
async function dragSizeTo(page, step) {
  await page.locator("#pageNumberSize").evaluate((slider, value) => {
    slider.value = String(value);
    slider.dispatchEvent(new Event("input", { bubbles: true }));
  }, step);
}

const fontSizeOf = (stamp) => stamp.evaluate((element) => parseFloat(getComputedStyle(element).fontSize));
const stampFontSize = (page) => fontSizeOf(firstStamp(page));

const longestOf = async (picture) => {
  const { width, height } = await picture.boundingBox();
  return Math.max(width, height);
};
const longestSide = (page) => longestOf(firstImage(page));

test("the number is not on the cards until the setting is on", async ({ page }) => {
  await expect(firstStamp(page)).toBeHidden();
  await turnNumbersOn(page);
  await expect(firstStamp(page)).toBeVisible();
  await expect(firstStamp(page)).toHaveText("1");
  await openSettings(page);
  await page.locator("#pageNumberCheck").uncheck();
  await closeSettings(page);
  await expect(firstStamp(page)).toBeHidden();
});

test("the last page has no number unless that setting is on", async ({ page }) => {
  await openSettings(page);
  await expect(page.locator("#numberLastCheck")).toBeDisabled();
  await page.locator("#pageNumberCheck").check();
  await expect(page.locator("#numberLastCheck")).toBeEnabled();
  await expect(page.locator("#numberLastCheck")).not.toBeChecked();
  await closeSettings(page);
  await expect(firstStamp(page)).toBeVisible();
  await expect(lastStamp(page)).toBeHidden();

  await openSettings(page);
  await page.locator("#numberLastCheck").check();
  await closeSettings(page);
  await expect(lastStamp(page)).toBeVisible();
  await expect(lastStamp(page)).toHaveText("2");

  await page.reload();
  await expectPages(page, 2);
  await expect(lastStamp(page)).toBeVisible();
});

test("the preview sits in the page's own bottom-right corner, at the stamp's size", async ({ page }) => {
  await turnNumbersOn(page);
  const image = await firstImage(page).boundingBox();
  const stamp = await firstStamp(page).boundingBox();
  const longest = await longestSide(page);

  expect(Math.abs(await stampFontSize(page) - longest * DEFAULT_SHARE)).toBeLessThan(0.5);
  const margin = longest * MARGIN_SHARE;
  expect(Math.abs(image.x + image.width - margin - (stamp.x + stamp.width))).toBeLessThan(3);
  expect(Math.abs(image.y + image.height - margin - (stamp.y + stamp.height))).toBeLessThan(4);
});

test("the size slider rescales the preview at once, and is live only while numbers are on", async ({ page }) => {
  await openSettings(page);
  await expect(page.locator("#pageNumberSize")).toBeDisabled();
  await page.locator("#pageNumberCheck").check();
  await expect(page.locator("#pageNumberSize")).toBeEnabled();
  await expect(page.locator("#pageNumberSizeValue")).toHaveText("2\u00d7");

  const longest = await longestSide(page);
  await dragSizeTo(page, 5);
  await expect(page.locator("#pageNumberSizeValue")).toHaveText("4\u00d7");
  expect(Math.abs(await stampFontSize(page) - longest * 0.088)).toBeLessThan(0.5);
  await dragSizeTo(page, 1);
  await expect(page.locator("#pageNumberSizeValue")).toHaveText("1\u00d7");
  expect(Math.abs(await stampFontSize(page) - longest * 0.022)).toBeLessThan(0.5);
});

test("the chosen size is kept across a reload", async ({ page }) => {
  await turnNumbersOn(page);
  await openSettings(page);
  await dragSizeTo(page, 4);
  await closeSettings(page);
  await page.reload();
  await expectPages(page, 2);
  const longest = await longestSide(page);
  expect(Math.abs(await stampFontSize(page) - longest * 0.066)).toBeLessThan(0.5);
  await openSettings(page);
  await expect(page.locator("#pageNumberSize")).toHaveValue("4");
});

/** What stampAll draws on `count` scans of 1000 x 1400, one entry per number. */
async function numbersDrawnOn(page, count) {
  return page.evaluate(async (scanCount) => {
    const calls = [];
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
      calls.push({ text, x, y, font: this.font, width: this.canvas.width, height: this.canvas.height });
      return original.call(this, text, x, y);
    };
    const canvas = document.createElement("canvas");
    canvas.width = 1000;
    canvas.height = 1400;
    const scan = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    try {
      await PageNumber.stampAll(Array.from({ length: scanCount }, () => scan));
    } finally {
      CanvasRenderingContext2D.prototype.fillText = original;
    }
    return calls;
  }, count);
}

test("the exported number is stamped at the size and place the preview shows", async ({ page }) => {
  await turnNumbersOn(page);
  await openSettings(page);
  await dragSizeTo(page, 5);
  expect(await numbersDrawnOn(page, 2)).toEqual([{
    text: "1", x: 1000 - 63, y: 1400 - 63, font: "600 123px sans-serif", width: 1000, height: 1400,
  }]);
});

test("the export numbers the last page only when that setting is on, and a lone page not at all", async ({ page }) => {
  await turnNumbersOn(page);
  expect((await numbersDrawnOn(page, 3)).map((drawn) => drawn.text)).toEqual(["1", "2"]);
  expect(await numbersDrawnOn(page, 1)).toEqual([]);

  await openSettings(page);
  await page.locator("#numberLastCheck").check();
  expect((await numbersDrawnOn(page, 3)).map((drawn) => drawn.text)).toEqual(["1", "2", "3"]);
  expect((await numbersDrawnOn(page, 1)).map((drawn) => drawn.text)).toEqual(["1"]);
});

/** Opens the page on screen and shows its cropped result, as Apply does. */
async function openCropped(page, cardIndex) {
  await page.locator(".page-thumb-wrap").nth(cardIndex).click();
  await page.locator("#applyCropBtn").click();
  await expect(page.locator("#resultCanvas")).toBeVisible();
  await expect.poll(() => page.locator("#resultCanvas").evaluate((canvas) => canvas.width)).toBeGreaterThan(0);
}

const cropStamp = (page) => page.locator("#editorStage .page-stamp");

test("the crop preview shows the number in the result's own corner", async ({ page }) => {
  await turnNumbersOn(page);
  await openCropped(page, 0);
  await expect(cropStamp(page)).toBeVisible();
  await expect(cropStamp(page)).toHaveText("1");

  const result = await page.locator("#resultCanvas").boundingBox();
  const stamp = await cropStamp(page).boundingBox();
  const longest = Math.max(result.width, result.height);
  expect(Math.abs(await fontSizeOf(cropStamp(page)) - longest * DEFAULT_SHARE)).toBeLessThan(0.5);
  expect(Math.abs(result.x + result.width - longest * MARGIN_SHARE - (stamp.x + stamp.width))).toBeLessThan(3);
  expect(Math.abs(result.y + result.height - longest * MARGIN_SHARE - (stamp.y + stamp.height))).toBeLessThan(4);
});

test("the crop preview leaves the last page's number off, as the export does", async ({ page }) => {
  await turnNumbersOn(page);
  await openCropped(page, 1);
  await expect(cropStamp(page)).toBeHidden();
  await page.locator("#cancelEditBtn").click();

  await openSettings(page);
  await page.locator("#numberLastCheck").check();
  await closeSettings(page);
  await openCropped(page, 1);
  await expect(cropStamp(page)).toBeVisible();
  await expect(cropStamp(page)).toHaveText("2");
});

test("the crop preview has no number while the whole photo is edited", async ({ page }) => {
  await turnNumbersOn(page);
  await page.locator(".page-thumb-wrap").first().click();
  await expect(page.locator("#applyCropBtn")).toBeVisible();
  await expect(cropStamp(page)).toBeHidden();
});
