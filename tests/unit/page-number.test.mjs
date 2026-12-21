// The page number's size (PageNumber): a step of five, twice the old size by
// default, one share of the page's longest side for the stamp and the cards'
// preview alike, and a stored step that is not one of the five is ignored.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadScripts } from "../helpers/load-script.mjs";

function loadPageNumber(stored = null) {
  const localStorage = { getItem: () => stored, setItem() {} };
  const { PageNumber } = loadScripts(["js/persisted-flag.js", "js/page-number.js"], { localStorage });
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
  assert.deepEqual({ ...pageNumber.markMetrics(2850, 3) }, { size: 125, margin: 63 });
  assert.deepEqual({ ...pageNumber.markMetrics(2850, 5) }, { size: 251, margin: 63 });
  assert.deepEqual({ ...pageNumber.markMetrics(2850, 1) }, { size: 63, margin: 63 });
});

test("a floor keeps the stamp legible on a tiny scan, and applies only when asked for", () => {
  const pageNumber = loadPageNumber();
  assert.equal(pageNumber.markMetrics(200, 3).size, 9);
  assert.equal(pageNumber.markMetrics(200, 3, 12).size, 12);
});

test("a stored step is kept, and one that is not a step is the default", () => {
  assert.equal(loadPageNumber("5").sizeStep(), 5);
  assert.equal(loadPageNumber("1").sizeStep(), 1);
  assert.equal(loadPageNumber("0").sizeStep(), 3);
  assert.equal(loadPageNumber("6").sizeStep(), 3);
  assert.equal(loadPageNumber("big").sizeStep(), 3);
});

test("a step set out of range is stored as the default", () => {
  const pageNumber = loadPageNumber();
  pageNumber.setSizeStep(9);
  assert.equal(pageNumber.sizeStep(), 3);
  pageNumber.setSizeStep(4);
  assert.equal(pageNumber.sizeStep(), 4);
});
