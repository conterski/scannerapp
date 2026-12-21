// The page number: shown on each page card as it will be stamped on the
// export, at a size the settings sheet adjusts — default twice the old size.
import { test, expect } from "@playwright/test";
import { openApp, sceneJpeg, addPhotos, expectPages } from "./app-helpers.mjs";

const DEFAULT_SHARE = 0.044;
const MARGIN_SHARE = 0.022;

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await addPhotos(page, [await sceneJpeg(page, "plain-wood-tilt")]);
  await expectPages(page, 1);
  await expect(page.locator(".page-thumb-wrap img")).toBeVisible();
});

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

const stampFontSize = (page) => page.locator(".page-stamp").evaluate((stamp) => parseFloat(getComputedStyle(stamp).fontSize));

const longestSide = async (page) => {
  const { width, height } = await page.locator(".page-thumb-wrap img").boundingBox();
  return Math.max(width, height);
};

test("the number is not on the cards until the setting is on", async ({ page }) => {
  await expect(page.locator(".page-stamp")).toBeHidden();
  await turnNumbersOn(page);
  await expect(page.locator(".page-stamp")).toBeVisible();
  await expect(page.locator(".page-stamp")).toHaveText("1");
  await openSettings(page);
  await page.locator("#pageNumberCheck").uncheck();
  await closeSettings(page);
  await expect(page.locator(".page-stamp")).toBeHidden();
});

test("the preview sits in the page's own bottom-right corner, at the stamp's size", async ({ page }) => {
  await turnNumbersOn(page);
  const image = await page.locator(".page-thumb-wrap img").boundingBox();
  const stamp = await page.locator(".page-stamp").boundingBox();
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
  await expectPages(page, 1);
  const longest = await longestSide(page);
  expect(Math.abs(await stampFontSize(page) - longest * 0.066)).toBeLessThan(0.5);
  await openSettings(page);
  await expect(page.locator("#pageNumberSize")).toHaveValue("4");
});

test("the exported number is stamped at the size the preview shows", async ({ page }) => {
  await turnNumbersOn(page);
  await openSettings(page);
  await dragSizeTo(page, 5);
  const drawn = await page.evaluate(async () => {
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
      await PageNumber.stampAll([scan]);
    } finally {
      CanvasRenderingContext2D.prototype.fillText = original;
    }
    return calls;
  });
  expect(drawn).toEqual([{
    text: "1", x: 1000 - 31, y: 1400 - 31, font: "600 123px sans-serif", width: 1000, height: 1400,
  }]);
});
