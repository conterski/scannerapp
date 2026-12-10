/* share-note.js — the fields above the page grid, the payment request sent
 * from them after the scans, the switch that turns it off, and whether the
 * scans have gone yet.
 *
 * A share sheet can't send text alongside files: WhatsApp drops text that
 * arrives with images, or at best captions the first one. So the message is
 * its own share, and since every share needs its own tap, the export buttons
 * take two: the scans, then the message. What is kept here is which of the
 * two the next tap will do.
 *
 * The message itself is PaymentNote's: composed from the name, the two dates
 * and the amount, never typed as a whole. With "name alone" ticked it is two
 * messages — the name, then the request without it — so the run is a count of
 * how many have gone.
 *
 * Exposes window.ShareNote.
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  // The inputs and the field of PaymentNote each one holds.
  const FIELD_INPUTS = { name: "noteName", from: "noteFrom", to: "noteTo", amount: "noteAmount" };
  // The same for the ticks.
  const FIELD_CHECKBOXES = { nameAlone: "noteNameAlone" };

  // Off hides the fields and makes the export a single tap again; what was
  // typed is kept, so switching back on brings it back as it was.
  const flag = PersistedFlag.create({
    storageKey: "scannerapp:messageBox",
    label: "message-box",
    defaultEnabled: true,
  });

  let onChange = () => {};
  let hasPagesToSend = false; // the list's say: the fields only matter with pages under them
  let messagesSent = null; // in the current export run: null until the scans have gone, then how many messages

  // ---------------------------------------------------------------
  // Public surface
  // ---------------------------------------------------------------

  /** @param handlers { onChange } — called on every edit, with the fields as
   *  typed available through get(). */
  function init(handlers) {
    onChange = handlers.onChange;
    // `change` as well as `input`: a date picked from the calendar may only
    // report the one.
    for (const id of Object.values(FIELD_INPUTS)) {
      for (const type of ["input", "change"]) $(id).addEventListener(type, onEdit);
    }
    for (const id of Object.values(FIELD_CHECKBOXES)) $(id).addEventListener("change", onEdit);
    // Wired here rather than with the other settings in app.js: nothing but
    // these fields reacts to it.
    flag.load();
    const check = $("messageCheck");
    check.checked = flag.isEnabled();
    check.addEventListener("change", () => {
      flag.setEnabled(check.checked);
      paint();
    });
    set(null);
  }

  function onEdit(event) {
    if (event.target === $(FIELD_INPUTS.amount)) groupAmountDigits(event.target);
    paint();
    onChange();
  }

  /** Puts the "." between each three digits of the amount as it is typed,
   *  leaving the caret after the same digit it was after — a digit typed in
   *  the middle must not send the caret to the end. */
  function groupAmountDigits(input) {
    const digitsBeforeCaret = countDigits(input.value.slice(0, input.selectionStart));
    input.value = PaymentNote.formatAmount(input.value);
    const caret = positionAfterDigits(input.value, digitsBeforeCaret);
    input.setSelectionRange(caret, caret);
  }

  function countDigits(text) { return text.replace(/\D/g, "").length; }

  /** The index just past the `count`th digit of `text` (0 for none). */
  function positionAfterDigits(text, count) {
    let seen = 0;
    for (let index = 0; index < text.length; index++) {
      if (seen === count) return index;
      if (/\d/.test(text[index])) seen++;
    }
    return text.length;
  }

  /** The fields as typed. */
  function fields() {
    const typed = {};
    for (const [field, id] of Object.entries(FIELD_INPUTS)) typed[field] = $(id).value;
    for (const [field, id] of Object.entries(FIELD_CHECKBOXES)) typed[field] = $(id).checked;
    return typed;
  }

  /** The fields as typed, in the form the store keeps. */
  function get() { return PaymentNote.serialize(fields()); }

  /** Fills the fields from what the store kept; null means a fresh message,
   *  dated today. A different tab's text: any run in progress belonged to the
   *  last one. */
  function set(note) {
    const stored = PaymentNote.parse(note, PaymentNote.todayAsInputValue());
    for (const [field, id] of Object.entries(FIELD_INPUTS)) $(id).value = stored[field];
    for (const [field, id] of Object.entries(FIELD_CHECKBOXES)) $(id).checked = stored[field];
    resetProgress();
  }

  /** Whether there are pages to send the message after. */
  function setVisible(visible) {
    hasPagesToSend = visible;
    paint();
  }

  /** The message the next tap should share: there is one once the scans have
   *  gone, while the fields are on and some message is still to go. Composed
   *  fresh each time, so the fields can still be edited between the taps. */
  function pendingMessage() {
    if (messagesSent === null || !flag.isEnabled()) return null;
    return PaymentNote.composeAll(fields())[messagesSent] ?? null;
  }

  /** The scans have been shared: the first message is next. */
  function markScansSent() {
    messagesSent = 0;
    paint();
  }

  /** One message has gone: the next is up, or the run is over. */
  function markMessageSent() {
    messagesSent += 1;
    if (pendingMessage() === null) resetProgress();
    else paint();
  }

  /** The run is over, or abandoned: the next tap exports again. */
  function resetProgress() {
    messagesSent = null;
    paint();
  }

  // ---------------------------------------------------------------
  // DOM
  // ---------------------------------------------------------------

  /** The fields, and under them the line saying what the next tap sends. */
  function paint() {
    $("shareNote").hidden = !(hasPagesToSend && flag.isEnabled());
    const pending = pendingMessage();
    $("noteProgress").hidden = pending === null;
    if (pending !== null) $("noteProgress").textContent = describeNext();
  }

  /** Whether the name or the request is what the next tap sends. */
  function describeNext() {
    const isNameNext = PaymentNote.composeAll(fields()).length > 1 && messagesSent === 0;
    return `Scans sent \u2014 tap Image or PDF again to send the ${isNameNext ? "name" : "message"}.`;
  }

  window.ShareNote = {
    init, get, set, setVisible, pendingMessage, markScansSent, markMessageSent, resetProgress,
  };
})();
