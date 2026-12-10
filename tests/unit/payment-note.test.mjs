// The payment request shared after the scans (PaymentNote): composed from a
// name, two dates and an amount, with an empty piece leaving its words out,
// and kept as the fields so a saved tab opens on what was typed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadScripts } from "../helpers/load-script.mjs";

const { PaymentNote } = loadScripts(["js/payment-note.js"]);

const FULL = { name: "Budi", from: "2026-12-01", to: "2026-12-09", amount: "1.500.000" };

test("the message is the payment request, dated d/m/yy and unpadded", () => {
  assert.equal(
    PaymentNote.compose(FULL),
    "Siang Budi, mohon bantuannya untuk pembayaran nota tanggal 1/12/26 - 9/12/26 dengan jumlah *Rp 1.500.000*");
});

test("a name or amount with stray spaces is trimmed", () => {
  const message = PaymentNote.compose({ ...FULL, name: "  Budi ", amount: " 750.000  " });
  assert.ok(message.startsWith("Siang Budi, "));
  assert.ok(message.endsWith("*Rp 750.000*"));
});

test("an empty name still gives a message, with no hole where it was", () => {
  assert.equal(
    PaymentNote.compose({ ...FULL, name: "" }),
    "Siang, mohon bantuannya untuk pembayaran nota tanggal 1/12/26 - 9/12/26 dengan jumlah *Rp 1.500.000*");
});

test("an empty amount leaves out the amount's words", () => {
  assert.equal(
    PaymentNote.compose({ ...FULL, amount: "" }),
    "Siang Budi, mohon bantuannya untuk pembayaran nota tanggal 1/12/26 - 9/12/26");
});

test("one date alone is named alone, and no dates leave out the dates' words", () => {
  assert.equal(
    PaymentNote.compose({ ...FULL, to: "" }),
    "Siang Budi, mohon bantuannya untuk pembayaran nota tanggal 1/12/26 dengan jumlah *Rp 1.500.000*");
  assert.equal(
    PaymentNote.compose({ name: "", from: "", to: "", amount: "" }),
    "Siang, mohon bantuannya untuk pembayaran nota");
});

test("a date is read from its text, so no time zone can move the day", () => {
  assert.equal(PaymentNote.compose({ ...FULL, from: "2026-01-05", to: "2026-01-05" }).includes("tanggal 5/1/26 - 5/1/26"), true);
  assert.equal(PaymentNote.compose({ ...FULL, from: "not a date", to: "" }).includes("tanggal"), false);
});

test("a fresh message starts on today, as a date input holds it", () => {
  assert.equal(PaymentNote.todayAsInputValue(new Date(2026, 11, 9)), "2026-12-09");
  assert.equal(PaymentNote.todayAsInputValue(new Date(2026, 0, 5)), "2026-01-05");
  assert.deepEqual({ ...PaymentNote.defaultFields("2026-12-09") },
    { name: "", from: "2026-12-09", to: "2026-12-09", amount: "" });
});

test("the fields survive being stored and read back", () => {
  assert.deepEqual({ ...PaymentNote.parse(PaymentNote.serialize(FULL), "2026-12-09") }, FULL);
});

test("nothing stored, or the old free text, reads as a fresh message", () => {
  const fresh = { name: "", from: "2026-12-09", to: "2026-12-09", amount: "" };
  assert.deepEqual({ ...PaymentNote.parse(null, "2026-12-09") }, fresh);
  assert.deepEqual({ ...PaymentNote.parse("Siang xxx, mohon bantuannya untuk pembayaran nota", "2026-12-09") }, fresh);
  assert.deepEqual({ ...PaymentNote.parse(JSON.stringify({ name: 3 }), "2026-12-09") }, fresh);
});
