// The white balance a shot is brought to (WhiteBalance): where the page's
// white is found, when a page is left alone, and how the ultra-wide's lifted
// blacks are pulled back — on ImageData-shaped pages, no browser needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadScripts } from "../helpers/load-script.mjs";

const { WhiteBalance } = loadScripts(["js/white-balance.js"]);

const WIDTH = 100, HEIGHT = 100;
const INK_EVERY = 12; // about 8% of the page is ink

/** A page of paper with ink on one pixel in INK_EVERY, as ImageData. */
function page({ paper, ink = null, width = WIDTH, height = HEIGHT }) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const colour = ink && i % INK_EVERY === 0 ? ink : paper;
    data.set([...colour, 255], i * 4);
  }
  return { width, height, data };
}

const pixel = (imageData, index) => [...imageData.data.slice(index * 4, index * 4 + 3)];
const PAPER_PIXEL = 1, INK_PIXEL = 0; // by the page() layout

function balanced(imageData, box = null, options = undefined) {
  const levels = WhiteBalance.levelsFor(imageData, box, options);
  if (levels) WhiteBalance.apply(imageData, levels);
  return levels;
}

test("a warm page's paper comes out neutral, at the one white every lens is brought to", () => {
  const shot = page({ paper: [235, 220, 170], ink: [70, 65, 50] });
  const levels = balanced(shot);
  assert.deepEqual([...levels.white].map(Math.round), [235, 220, 170]);
  for (const value of pixel(shot, PAPER_PIXEL)) assert.equal(value, WhiteBalance.TARGET_WHITE);
});

test("a neutral near-white page is hardly moved", () => {
  const shot = page({ paper: [240, 240, 240], ink: [40, 40, 40] });
  balanced(shot);
  for (const value of pixel(shot, PAPER_PIXEL)) assert.ok(Math.abs(value - WhiteBalance.TARGET_WHITE) <= 1);
});

test("black is only lifted when asked: the main lens's ink is left where it is", () => {
  const withoutLift = page({ paper: [200, 200, 200], ink: [70, 70, 70] });
  const withLift = page({ paper: [200, 200, 200], ink: [70, 70, 70] });
  balanced(withoutLift);
  const levels = balanced(withLift, null, { liftBlack: true });
  assert.equal(levels.black, 60); // the darkest ink, held to the cap
  // Without the lift the ink only scales with the paper: 70 → about 86.
  assert.ok(pixel(withoutLift, INK_PIXEL)[0] > 80);
  // With it, ink is pulled well down and the paper still lands on the same white.
  assert.ok(pixel(withLift, INK_PIXEL)[0] < 30);
  assert.equal(pixel(withLift, PAPER_PIXEL)[0], WhiteBalance.TARGET_WHITE);
});

test("a page with no ink has no black to find: nothing is stretched", () => {
  const blank = page({ paper: [200, 200, 200] });
  for (let i = 0; i < blank.width * blank.height; i += 7) blank.data[i * 4] = 197; // a little noise
  assert.equal(WhiteBalance.levelsFor(blank, null, { liftBlack: true }).black, 0);
});

test("a page that is coloured, not tinted, is left alone", () => {
  // A yellow legal pad: blue far below green.
  assert.equal(WhiteBalance.levelsFor(page({ paper: [240, 230, 120], ink: [40, 40, 40] }), null), null);
});

test("a page too dark, burnt out, or too small to judge is left alone", () => {
  assert.equal(WhiteBalance.levelsFor(page({ paper: [60, 60, 60], ink: [10, 10, 10] }), null), null);
  assert.equal(WhiteBalance.levelsFor(page({ paper: [255, 255, 255] }), null), null);
  assert.equal(WhiteBalance.levelsFor(page({ paper: [220, 220, 220] }), { x: 0, y: 0, width: 10, height: 10 }), null);
});

test("only the box is judged, so the desk around a page does not set its white", () => {
  // Warm paper on the left, a cold bluish page on the right.
  const shot = page({ paper: [235, 220, 170] });
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 50; x < WIDTH; x++) shot.data.set([190, 220, 240, 255], (y * WIDTH + x) * 4);
  }
  const left = WhiteBalance.levelsFor(shot, { x: 0, y: 0, width: 50, height: HEIGHT });
  assert.deepEqual([...left.white].map(Math.round), [235, 220, 170]);
  // A box off the image is no box at all: the whole image is judged.
  assert.ok(WhiteBalance.levelsFor(shot, { x: 500, y: 500, width: 10, height: 10 }));
});
