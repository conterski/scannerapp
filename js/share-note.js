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
 * and the amount, never typed as a whole.
 *
 * Exposes window.ShareNote.
 */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);

  // The inputs and the field of PaymentNote each one holds.
  const FIELD_INPUTS = { name: "noteName", from: "noteFrom", to: "noteTo", amount: "noteAmount" };

  // Off hides the fields and makes the export a single tap again; what was
  // typed is kept, so switching back on brings it back as it was.
  const flag = PersistedFlag.create({
    storageKey: "scannerapp:messageBox",
    label: "message-box",
    defaultEnabled: true,
  });

  let onChange = () => {};
  let hasPagesToSend = false; // the list's say: the fields only matter with pages under them
  let areScansSent = false; // in the current export run: the message's turn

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

  function onEdit() {
    paint();
    onChange();
  }

  /** The fields as typed. */
  function fields() {
    const typed = {};
    for (const [field, id] of Object.entries(FIELD_INPUTS)) typed[field] = $(id).value;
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
    resetProgress();
  }

  /** Whether there are pages to send the message after. */
  function setVisible(visible) {
    hasPagesToSend = visible;
    paint();
  }

  /** The message the next tap should share: there is one once the scans have
   *  gone, while the fields are on. Composed fresh each time, so they can
   *  still be edited between the two taps. */
  function pendingMessage() {
    return areScansSent && flag.isEnabled() ? PaymentNote.compose(fields()) : null;
  }

  /** The scans have been shared: the message is next. */
  function markScansSent() {
    areScansSent = true;
    paint();
  }

  /** The message has gone, or the run is over: the next tap exports again. */
  function resetProgress() {
    areScansSent = false;
    paint();
  }

  // ---------------------------------------------------------------
  // DOM
  // ---------------------------------------------------------------

  /** The fields, and under them the line saying the message is what the next
   *  tap sends. */
  function paint() {
    $("shareNote").hidden = !(hasPagesToSend && flag.isEnabled());
    $("noteProgress").hidden = pendingMessage() === null;
  }

  window.ShareNote = { init, get, set, setVisible, pendingMessage, markScansSent, resetProgress };
})();
