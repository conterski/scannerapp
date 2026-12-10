// The message shared after the scans: a name, two dates picked from the
// phone's calendar and an amount, instead of a text box — kept with the tab,
// and sent as the second tap of an export.
import { test, expect } from "@playwright/test";
import { openApp, sceneJpeg, addPhotos, expectPages } from "./app-helpers.mjs";

test.beforeEach(async ({ page }) => {
  await openApp(page);
  await addPhotos(page, [await sceneJpeg(page, "plain-wood-tilt")]);
  await expectPages(page, 1);
});

const todayInPage = (page) => page.evaluate(() => PaymentNote.todayAsInputValue());

test("four fields stand where the text box was: a name, two calendar dates, an amount", async ({ page }) => {
  await expect(page.locator("#shareNote")).toBeVisible();
  await expect(page.locator("#shareNote textarea")).toHaveCount(0);
  await expect(page.locator("#noteName")).toHaveAttribute("type", "text");
  await expect(page.locator("#noteFrom")).toHaveAttribute("type", "date");
  await expect(page.locator("#noteTo")).toHaveAttribute("type", "date");
  await expect(page.locator("#noteAmount")).toHaveAttribute("type", "text");

  // A new batch starts on the day it begins, both dates alike; the rest is empty.
  const today = await todayInPage(page);
  await expect(page.locator("#noteFrom")).toHaveValue(today);
  await expect(page.locator("#noteTo")).toHaveValue(today);
  await expect(page.locator("#noteName")).toHaveValue("");
  await expect(page.locator("#noteAmount")).toHaveValue("");
});

test("the form is compact: name beside amount, the two dates beneath, all inside the screen", async ({ page }) => {
  const boxOf = (selector) => page.locator(selector).boundingBox();
  const [name, amount, from, to] = await Promise.all(
    ["#noteName", "#noteAmount", "#noteFrom", "#noteTo"].map(boxOf),
  );
  const sameRow = (left, right) => Math.abs(left.y - right.y) < 4 && left.x < right.x;
  expect(sameRow(name, amount)).toBe(true);
  expect(sameRow(from, to)).toBe(true);
  expect(from.y).toBeGreaterThan(name.y);

  const viewportWidth = page.viewportSize().width;
  for (const field of [name, amount, from, to]) {
    expect(field.x + field.width).toBeLessThanOrEqual(viewportWidth);
  }
  expect((await boxOf("#shareNote")).height).toBeLessThan(110);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("what is typed is kept with the tab across a reload", async ({ page }) => {
  await page.locator("#noteName").fill("Budi");
  await page.locator("#noteFrom").fill("2026-12-01");
  await page.locator("#noteTo").fill("2026-12-09");
  await page.locator("#noteAmount").fill("1.500.000");
  await page.waitForTimeout(500); // the save is fire-and-forget
  await page.reload();
  await expectPages(page, 1);
  await expect(page.locator("#noteName")).toHaveValue("Budi");
  await expect(page.locator("#noteFrom")).toHaveValue("2026-12-01");
  await expect(page.locator("#noteTo")).toHaveValue("2026-12-09");
  await expect(page.locator("#noteAmount")).toHaveValue("1.500.000");
});

test("the second tap of an export shares the message made from the fields", async ({ page }) => {
  // A share sheet that takes everything and records it.
  await page.evaluate(() => {
    window.shared = [];
    Object.defineProperty(navigator, "canShare", { value: () => true, configurable: true });
    Object.defineProperty(navigator, "share", {
      value: async (data) => { window.shared.push({ files: data.files ? data.files.length : 0, text: data.text }); },
      configurable: true,
    });
  });
  await page.locator("#noteName").fill("Budi");
  await page.locator("#noteFrom").fill("2026-12-01");
  await page.locator("#noteTo").fill("2026-12-09");
  await page.locator("#noteAmount").fill("1.500.000");

  await page.locator("#photosBtn").click(); // the scans first…
  await expect(page.locator("#noteProgress")).toBeVisible({ timeout: 60_000 });
  // …and the fields can still be changed before the message goes.
  await page.locator("#noteAmount").fill("2.000.000");
  await page.locator("#photosBtn").click();
  await expect.poll(() => page.evaluate(() => window.shared.length)).toBe(2);

  const [scans, message] = await page.evaluate(() => window.shared);
  expect(scans.files).toBe(1);
  expect(message).toEqual({
    files: 0,
    text: "Siang Budi, mohon bantuannya untuk pembayaran nota tanggal 1/12/26 - 9/12/26 dengan jumlah *Rp 2.000.000*",
  });
  await expect(page.locator("#noteProgress")).toBeHidden();
});
