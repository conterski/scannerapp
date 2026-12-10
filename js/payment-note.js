/* payment-note.js — the payment request shared after the scans, built from
 * the four things that change between one and the next: who it is for, the
 * two dates of the notes it covers, and the amount.
 *
 * Pure: no DOM, no storage. The fields are what the page edits and the store
 * keeps (serialize / parse); the message is only ever composed from them, so
 * the wording lives in one place.
 *
 * Exposes window.PaymentNote.
 */
(function () {
  "use strict";

  /** The fields of a fresh message: both dates on `today`, the day its batch
   *  begins, as yyyy-mm-dd — what a date input holds. */
  function defaultFields(today) {
    return { name: "", from: today, to: today, amount: "", nameAlone: false };
  }

  /** Today in the phone's own calendar, as yyyy-mm-dd. */
  function todayAsInputValue(now = new Date()) {
    const pad = (value) => String(value).padStart(2, "0");
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  }

  /** d/m/yy, unpadded — the way the notes are dated by hand. Read from the
   *  text rather than through a Date, which would shift the day by the zone. */
  function shortDate(inputValue) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(inputValue);
    if (!match) return "";
    const [, year, month, day] = match;
    return `${Number(day)}/${Number(month)}/${year.slice(2)}`;
  }

  /** The dates the message names: "from - to", or the one that is set, or
   *  nothing. */
  function describeDates({ from, to }) {
    return [shortDate(from), shortDate(to)].filter(Boolean).join(" - ");
  }

  /** An amount of rupiah with a "." between each three digits: "1000000" is
   *  "1.000.000". Rupiah has no decimals, so anything but a digit is dropped. */
  function formatAmount(text) {
    return text.replace(/\D/g, "").replace(/\B(?=(\d{3})+$)/g, ".");
  }

  /** The message to send. A piece that is empty leaves its words out rather
   *  than a hole in the sentence, so there is always something to send. */
  function compose(fields) {
    const name = fields.name.trim();
    const amount = formatAmount(fields.amount);
    const dates = describeDates(fields);
    return [
      `Siang${name ? ` ${name}` : ""}, mohon bantuannya untuk pembayaran nota`,
      dates && `tanggal ${dates}`,
      amount && `dengan jumlah *Rp ${amount}*`,
    ].filter(Boolean).join(" ");
  }

  /** Every message to share after the scans, in order. With "name alone" on
   *  the name goes first as a message of its own and the request follows
   *  without it; with no name to send alone there is only the request. */
  function composeAll(fields) {
    const name = fields.name.trim();
    if (fields.nameAlone && name) return [name, compose({ ...fields, name: "" })];
    return [compose(fields)];
  }

  /** The fields as the store keeps them. */
  function serialize(fields) {
    return JSON.stringify(fields);
  }

  /** The fields a stored note held, or a fresh set (on `today`) for none or
   *  for text that isn't fields — a session saved when the message was one
   *  free-text box, which cannot be taken apart again. A note saved before
   *  "name alone" existed has it off. */
  function parse(stored, today) {
    try {
      const { name, from, to, amount, nameAlone } = JSON.parse(stored);
      if ([name, from, to, amount].every((value) => typeof value === "string")) {
        return { name, from, to, amount, nameAlone: nameAlone === true };
      }
    } catch (error) {
      // not JSON: an old note, or none
    }
    return defaultFields(today);
  }

  window.PaymentNote = { defaultFields, todayAsInputValue, formatAmount, compose, composeAll, serialize, parse };
})();
