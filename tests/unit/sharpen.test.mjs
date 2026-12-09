// The sharpening the ultra-wide's shots get (Sharpen): an edge is steepened, as
// hard as it is told to, and flat areas, noise and hue are left as they were.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadScripts } from "../helpers/load-script.mjs";

const { Sharpen } = loadScripts(["js/sharpen.js"]);

const SIZE = 40;

/** A SIZE × SIZE ImageData whose pixel at (x, y) is `colourAt(x, y)`. */
function image(colourAt) {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) data.set([...colourAt(x, y), 255], (y * SIZE + x) * 4);
  }
  return { width: SIZE, height: SIZE, data };
}

const colour = (imageData, x, y) => [...imageData.data.slice((y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3)];
const grey = (value) => [value, value, value];

test("an edge is steepened: the dark side gets darker and the light side lighter", () => {
  const soft = (x) => grey(x < 19 ? 80 : x === 19 ? 110 : x === 20 ? 170 : 200);
  const shot = image((x) => soft(x));
  const before = image((x) => soft(x));
  Sharpen.apply(shot);
  assert.ok(colour(shot, 19, 20)[0] < colour(before, 19, 20)[0]);
  assert.ok(colour(shot, 20, 20)[0] > colour(before, 20, 20)[0]);
});

test("the boost stops at black and white", () => {
  const shot = image((x) => grey(x < 20 ? 2 : 253));
  Sharpen.apply(shot);
  assert.ok(colour(shot, 19, 20)[0] >= 0 && colour(shot, 20, 20)[0] <= 255);
  assert.equal(colour(shot, 20, 20)[0], 255);
});

test("a flat area, and noise as faint as a sensor makes it, are left alone", () => {
  const flat = image(() => grey(128));
  Sharpen.apply(flat);
  assert.deepEqual(colour(flat, 20, 20), grey(128));
  const noisy = image((x, y) => grey((x + y) % 2 === 0 ? 128 : 130));
  const original = image((x, y) => grey((x + y) % 2 === 0 ? 128 : 130));
  Sharpen.apply(noisy);
  assert.deepEqual([...noisy.data], [...original.data]);
});

test("a stronger amount steepens an edge more, and none given is the default strength", () => {
  const soft = (x) => grey(x < 19 ? 80 : x === 19 ? 110 : x === 20 ? 170 : 200);
  const sharpenedBy = (strength) => {
    const shot = image((x) => soft(x));
    Sharpen.apply(shot, strength);
    return colour(shot, 20, 20)[0];
  };
  assert.ok(sharpenedBy({ amount: 0.9 }) > sharpenedBy({ amount: 0.3 }));
  assert.ok(sharpenedBy({ amount: 0.3 }) > soft(20)[0]);
  assert.equal(sharpenedBy(undefined), sharpenedBy({ amount: 0.6, radius: 2 }));
});

test("a larger radius reaches pixels further from the edge", () => {
  const stepEdge = (x) => grey(x < 20 ? 80 : 200);
  const threeAway = (radius) => {
    const shot = image((x) => stepEdge(x));
    Sharpen.apply(shot, { radius });
    return colour(shot, 17, 20)[0];
  };
  assert.equal(threeAway(1), 80);   // the window never meets the edge
  assert.ok(threeAway(4) < 80);     // it does, and the dark side is pushed darker
});

test("only brightness is sharpened: red, green and blue move together, so no colour fringes", () => {
  const edge = (x) => (x < 20 ? [90, 60, 40] : [200, 170, 150]);
  const shot = image((x) => edge(x));
  Sharpen.apply(shot);
  const [r, g, b] = colour(shot, 20, 20);
  const original = edge(20);
  assert.equal(r - original[0], g - original[1]);
  assert.equal(g - original[1], b - original[2]);
  assert.ok(r > original[0]);
});
