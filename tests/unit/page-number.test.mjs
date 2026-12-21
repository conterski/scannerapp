// The page number (PageNumber): its size, a step of five, twice the old size by
// default; one share of the page's longest side for the stamp and the preview
// alike; a stored step that is not one of the five is ignored; and the last
// page left without a number unless the setting says otherwise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadScripts } from "../helpers/load-script.mjs";

const SIZE_KEY = "scannerapp:pageNumberSize";
const LAST_PAGE_KEY = "scannerapp:numberLastPage";

/** @param stored what the browser kept, by storage key */
function loadPageNumber(stored = {}) {
  const localStorage = { getItem: (key) => stored[key] ?? null, setItem() {} };
  const ResizeObserver = class { observe() {} }; // the preview's, never used here
  const { PageNumber } = loadScripts(["js/persisted-flag.js", "js/page-number.js"], { localStorage, ResizeObserver });
  PageNumber.loadPersistedSetting();
  return PageNumber;
}

const closeTo = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`);

test("the number is twice its old size unless the setting says otherwise", () => {
  const pageNumber = loadPageNumber();
  assert.equal(pageNumber.sizeStep(), 3);
  assert.equal(pageNumber.sizeMultiplierAt(3), 2);
  closeTo(pageNumber.sizeShareAt(3), 0.044);
});

test("five sizes, from the old size up to four times it", () => {
  const pageNumber = loadPageNumber();
  const multipliers = [1, 2, 3, 4, 5].map((step) => pageNumber.sizeMultiplierAt(step));
  assert.deepEqual(multipliers, [1, 1.5, 2, 3, 4]);
  closeTo(pageNumber.sizeShareAt(1), 0.022);
  closeTo(pageNumber.sizeShareAt(5), 0.088);
});

test("the stamp is its share of the longest side, and its margin stays the same size", () => {
  const pageNumber = loadPageNumber();
  assert.deepEqual({ ...pageNumber.markMetrics(2850, 3) }, { size: 125, margin: 128 });
  assert.deepEqual({ ...pageNumber.markMetrics(2850, 5) }, { size: 251, margin: 128 });
  assert.deepEqual({ ...pageNumber.markMetrics(2850, 1) }, { size: 63, margin: 128 });
});

test("a floor keeps the stamp legible on a tiny scan, and applies only when asked for", () => {
  const pageNumber = loadPageNumber();
  assert.equal(pageNumber.markMetrics(200, 3).size, 9);
  assert.equal(pageNumber.markMetrics(200, 3, 12).size, 12);
});

test("a stored step is kept, and one that is not a step is the default", () => {
  const stepStored = (text) => loadPageNumber({ [SIZE_KEY]: text }).sizeStep();
  assert.equal(stepStored("5"), 5);
  assert.equal(stepStored("1"), 1);
  assert.equal(stepStored("0"), 3);
  assert.equal(stepStored("6"), 3);
  assert.equal(stepStored("big"), 3);
});

test("a step set out of range is stored as the default", () => {
  const pageNumber = loadPageNumber();
  pageNumber.setSizeStep(9);
  assert.equal(pageNumber.sizeStep(), 3);
  pageNumber.setSizeStep(4);
  assert.equal(pageNumber.sizeStep(), 4);
});

test("the last page goes without a number until the setting is turned on", () => {
  assert.equal(loadPageNumber().isLastPageNumbered(), false);
  assert.equal(loadPageNumber({ [LAST_PAGE_KEY]: "1" }).isLastPageNumbered(), true);
  assert.equal(loadPageNumber({ [LAST_PAGE_KEY]: "0" }).isLastPageNumbered(), false);
});
