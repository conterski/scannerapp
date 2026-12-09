// The white and black every lens's shot is brought to (WhiteBalance): where
// the page's white and ink are found, what is left alone, and that two lenses
// rendering one page differently end up rendering it the same — driven with
// ImageData-shaped pages and, for the lenses, the numbers measured off a real
// 1× and Macro shot of one receipt. No browser needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadScripts } from "../helpers/load-script.mjs";

const { WhiteBalance } = loadScripts(["js/image-utils.js", "js/white-balance.js"]);
const { TARGET_WHITE, TARGET_BLACK } = WhiteBalance;

const SIZE = 100;
const INK_EVERY = 12;      // about 8% of a page is ink
const BAND = [60, 70];     // the rows of a page a colour band covers

// Paper, ink and a coloured band as one lens rendered a receipt: measured off
// a 1× and a Macro shot of the same page. Macro's paper runs lighter, its ink
// is lifted off black, and its red is lighter and less saturated.
const MAIN_LENS = { paper: [227, 228, 223], ink: [75, 75, 75], red: [178, 71, 59] };
const MACRO_LENS = { paper: [238, 237, 233], ink: [90, 90, 90], red: [195, 82, 74] };

/** A SIZE × SIZE ImageData whose pixel at (x, y) is `pixelAt(x, y)`. */
function image(pixelAt) {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) data.set([...pixelAt(x, y), 255], (y * SIZE + x) * 4);
  }
  return { width: SIZE, height: SIZE, data };
}

/** A printed page: paper, ink on one pixel in INK_EVERY, and a red band. */
function printed({ paper, ink, red }) {
  return (x, y) => {
    if ((y * SIZE + x) % INK_EVERY === 0) return ink;
    return red && y >= BAND[0] && y < BAND[1] ? red : paper;
  };
}

const rectangle = (left, top, right, bottom) => ({
  tl: { x: left, y: top }, tr: { x: right, y: top }, br: { x: right, y: bottom }, bl: { x: left, y: bottom },
});

const pixel = (imageData, x, y) => [...imageData.data.slice((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3)];

/** `imageData` brought to its levels; the levels, or null when it was left. */
function balanced(imageData, page = null) {
  const levels = WhiteBalance.levelsFor(imageData, page);
  if (levels) WhiteBalance.apply(imageData, levels);
  return levels;
}

test("a lens's page lands on the one white and the one black, whatever the lens rendered", () => {
  for (const lens of [MAIN_LENS, MACRO_LENS]) {
    const shot = image(printed(lens));
    balanced(shot);
    // (1, 0) is paper and (0, 0) is ink in printed()'s layout.
    for (const value of pixel(shot, 1, 0)) assert.equal(value, TARGET_WHITE);
    for (const value of pixel(shot, 0, 0)) assert.ok(Math.abs(value - TARGET_BLACK) <= 1, `ink ${value}`);
  }
});

test("a colour comes out the same from the main lens and from Macro", () => {
  const rendered = [MAIN_LENS, MACRO_LENS].map((lens) => {
    const shot = image(printed(lens));
    balanced(shot);
    return pixel(shot, 1, BAND[0]); // the band's red, away from any ink
  });
  // Macro's red was 17, 11 and 15 levels off the main lens's; corrected it is within a few.
  rendered[0].forEach((value, channel) => assert.ok(Math.abs(value - rendered[1][channel]) <= 9, `channel ${channel}: ${rendered}`));
});

test("Macro's blacks are found where they really are, however far off zero", () => {
  const levels = WhiteBalance.levelsFor(image(printed(MACRO_LENS)), null);
  assert.equal(levels.black, 90);
});

test("a page with no ink has no black to find, and light pencil is not stretched", () => {
  const noise = (x, y) => ((x + y) % 7 === 0 ? [197, 197, 197] : [200, 200, 200]);
  assert.equal(WhiteBalance.levelsFor(image(noise), null).black, 0);
  assert.equal(WhiteBalance.levelsFor(image(printed({ paper: [230, 230, 230], ink: [140, 140, 140] })), null).black, 0);
});

test("only the page is judged: the desk around it sets neither its white nor its black", () => {
  const onPage = printed(MAIN_LENS);
  const bright = [240, 240, 170], dark = [10, 10, 10];
  // The page is 20..80 square; the desk, which is most of the picture, is warm and bright, or nearly black.
  const page = rectangle(20, 20, 80, 80);
  const onDesk = (desk) => (x, y) => (x >= 20 && x < 80 && y >= 20 && y < 80 ? onPage(x, y) : desk);
  const warmDesk = WhiteBalance.levelsFor(image(onDesk(bright)), page);
  assert.deepEqual([...warmDesk.white].map(Math.round), MAIN_LENS.paper);
  const darkDesk = WhiteBalance.levelsFor(image(onDesk(dark)), page);
  assert.equal(darkDesk.black, 75);
  // The same pictures without the page: the dark desk is taken for ink.
  assert.ok(WhiteBalance.levelsFor(image(onDesk(dark)), null).black <= 10);
});

test("a page turned on its corner is judged by the diamond it is, not the box around it", () => {
  const onPage = printed(MAIN_LENS);
  const diamond = { tl: { x: 50, y: 5 }, tr: { x: 95, y: 50 }, br: { x: 50, y: 95 }, bl: { x: 5, y: 50 } };
  const inDiamond = (x, y) => Math.abs(x - 50) + Math.abs(y - 50) < 45;
  const shot = image((x, y) => (inDiamond(x, y) ? onPage(x, y) : [5, 5, 5])); // black corners of desk
  assert.equal(WhiteBalance.levelsFor(shot, diamond).black, 75);
});

test("a page that is coloured, too dark, burnt out or too small to judge is left alone", () => {
  assert.equal(WhiteBalance.levelsFor(image(printed({ paper: [240, 230, 120], ink: [40, 40, 40] })), null), null); // a yellow pad
  assert.equal(WhiteBalance.levelsFor(image(printed({ paper: [60, 60, 60], ink: [10, 10, 10] })), null), null);
  assert.equal(WhiteBalance.levelsFor(image(printed({ paper: [255, 255, 255], ink: [255, 255, 255] })), null), null);
  assert.equal(WhiteBalance.levelsFor(image(printed(MAIN_LENS)), rectangle(40, 40, 50, 50)), null);
});
