// The payment request shared after the scans (PaymentNote): composed from a
// name, two dates and an amount, with an empty piece leaving its words out,
// and kept as the fields so a saved tab opens on what was typed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadScripts } from "../helpers/load-script.mjs";

const { PaymentNote } = loadScripts(["js/payment-note.js"]);

const FULL = { name: "Budi", from: "2026-12-01", to: "2026-12-09", amount: "1.500.000", nameAlone: false };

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
    { name: "", from: "2026-12-09", to: "2026-12-09", amount: "", nameAlone: false });
});

test("the fields survive being stored and read back", () => {
  assert.deepEqual({ ...PaymentNote.parse(PaymentNote.serialize(FULL), "2026-12-09") }, FULL);
});

test("nothing stored, or the old free text, reads as a fresh message", () => {
  const fresh = { name: "", from: "2026-12-09", to: "2026-12-09", amount: "", nameAlone: false };
  assert.deepEqual({ ...PaymentNote.parse(null, "2026-12-09") }, fresh);
  assert.deepEqual({ ...PaymentNote.parse("Siang xxx, mohon bantuannya untuk pembayaran nota", "2026-12-09") }, fresh);
  assert.deepEqual({ ...PaymentNote.parse(JSON.stringify({ name: 3 }), "2026-12-09") }, fresh);
});

test("an amount gets a dot between each three digits", () => {
  assert.equal(PaymentNote.formatAmount("1000"), "1.000");
  assert.equal(PaymentNote.formatAmount("1000000"), "1.000.000");
  assert.equal(PaymentNote.formatAmount("999"), "999");
  assert.equal(PaymentNote.formatAmount("12345"), "12.345");
});

test("formatting an amount keeps only its digits, and is steady when repeated", () => {
  assert.equal(PaymentNote.formatAmount("Rp 1.500,50"), "150.050");
  assert.equal(PaymentNote.formatAmount("abc"), "");
  assert.equal(PaymentNote.formatAmount(""), "");
  assert.equal(PaymentNote.formatAmount("1.500.000"), "1.500.000");
});

test("an amount saved without dots is still sent with them", () => {
  assert.ok(PaymentNote.compose({ ...FULL, amount: "2500000" }).endsWith("*Rp 2.500.000*"));
});

test("one message after the scans, unless the name is to go alone", () => {
  assert.deepEqual([...PaymentNote.composeAll(FULL)], [PaymentNote.compose(FULL)]);
});

test("name alone: the name first, then the request without it", () => {
  assert.deepEqual([...PaymentNote.composeAll({ ...FULL, name: " Budi ", nameAlone: true })], [
    "Budi",
    "Siang, mohon bantuannya untuk pembayaran nota tanggal 1/12/26 - 9/12/26 dengan jumlah *Rp 1.500.000*",
  ]);
});

test("name alone with no name has nothing to send alone: only the request", () => {
  assert.deepEqual([...PaymentNote.composeAll({ ...FULL, name: "  ", nameAlone: true })], [
    "Siang, mohon bantuannya untuk pembayaran nota tanggal 1/12/26 - 9/12/26 dengan jumlah *Rp 1.500.000*",
  ]);
});

test("name alone is kept with the fields; a note from before it was has it off", () => {
  const ticked = { ...FULL, nameAlone: true };
  assert.deepEqual({ ...PaymentNote.parse(PaymentNote.serialize(ticked), "2026-12-09") }, ticked);
  const { nameAlone, ...old } = FULL;
  assert.equal(nameAlone, false);
  assert.deepEqual({ ...PaymentNote.parse(JSON.stringify(old), "2026-12-09") }, FULL);
});
