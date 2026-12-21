/* app.js — orchestration: the add-photos pipeline, the editor navigation loop,
 * the capture hand-off, export wiring and session restore. Image work lives in
 * ImageUtils, quality settings in ScanQuality, the grid in PageListView, the
 * warp in ScanRenderer, persistence in Store, the busy overlay and status line
 * in AppChrome, decoded originals in SourceCache, render bookkeeping in
 * RenderTracker, the message box sent after the scans in ShareNote, the
 * numbering of exported scans in PageNumber.
 */
(function () {
  "use strict";

  // Bounds decoded photos so iOS Safari doesn't run out of canvas memory with
  // many 12 MP originals: 2850px is 6.1 MP for a 4:3 photo, 24 MB a canvas,
  // and the source cache holds three. Standard-quality scans are capped at the same size,
  // which makes the output cap a no-op unless Compact is on, and high-detail
  // capture keeps this many pixels — the three move together.
  const DECODE_MAX_EDGE = 2850;

  // A camera shot whose crop reaches this close to the photo's edge (a share
  // of each dimension) has the page running out of the picture: something
  // may be missing, however sure the detector is of the edges it did see.
  // Tighter than the viewfinder's "Move back" (CaptureGuidance): that one is
  // advice, read off a rough quick look, and wants room to spare; this one
  // reads the full detection, whose corners are clamped to the photo's edge
  // exactly where the page ran off it.
  const CUT_OFF_MARGIN = 0.005;

  // Some pickers report no MIME type at all, so an extension is the fallback.
  // A type that IS present and isn't an image must still lose.
  const IMAGE_FILE_EXTENSIONS = /\.(jpe?g|png|gif|bmp|webp|heic|heif|avif|tiff?)$/i;

  /** @type {Array<{id:number, blob:Blob, corners:Object, viewfinderCorners:Object|null,
   *  quarterTurns:number, outputBlob:Blob, outputURL:string, renderedSig:string,
   *  renderFailed:boolean, needsCheck:boolean}>} — see createPage. Stored as
   *  `quarter` on disk — Store's page record maps the name; needsCheck is not
   *  stored, it lasts until the crop is edited. */
  const pages = [];
  let nextPageId = 1;

  // Tabs: independent page sets, each its own order record in the store (see
  // store.js). `pages` holds the tab on screen; `tabs` every tab there is.
  // The tab last shown is remembered across reloads.
  const TAB_KEY = "scannerapp:tab";
  let tab = 1;
  let tabs = [1];
  try { tab = Math.max(1, Number(localStorage.getItem(TAB_KEY)) || 1); } catch (error) { /* private mode: tab 1 */ }

  // Decoded originals for the editing session, and which renders are current
  // or still in flight. Both are bookkeeping the pipeline reads constantly and
  // neither is anyone else's business, so they are created here and passed
  // nowhere.
  const sources = SourceCache.create(
    (page) => ImageUtils.decodeImageToCanvas(page.blob, DECODE_MAX_EDGE));
  const renders = RenderTracker.create();

  // Work that walks the whole document runs one job at a time. Two passes
  // interleaved would each be reading a list the other is changing, and both
  // would be driving the same OpenCV worker.
  const libraryJobs = JobQueue.create();

  // Where the batch now being chosen should land. ASK_FOR_POSITION means the
  // user hasn't said, so addFiles raises the picker. It lives here rather than
  // travelling with the files because a file input reports back through an
  // event, long after the button that opened it.
  const ASK_FOR_POSITION = undefined;
  let pendingInsertAt = ASK_FOR_POSITION;

  const $ = (id) => document.getElementById(id);

  // ---------------------------------------------------------------
  // Startup
  // ---------------------------------------------------------------

  document.addEventListener("DOMContentLoaded", () => {
    // An init() that throws leaves the app half-wired: some buttons live, some
    // dead, and nothing on screen to say why. Say so instead.
    startApp().catch((error) => {
      console.error("Startup failed:", error);
      AppChrome.showTemporaryStatus("Something went wrong starting up — reload the page.");
    });
  });

  async function startApp() {
    Editor.init();
    ChoicePrompt.init();
    CaptureQuality.loadPersistedSetting();
    CaptureRotation.loadPersistedSetting();
    CaptureLens.loadPersistedSetting();
    AutoShutter.loadPersistedSetting();
    ScanQuality.loadPersistedSetting();
    PageNumber.loadPersistedSetting();
    $("highDetailCheck").checked = CaptureQuality.isEnabled();
    $("compactCheck").checked = ScanQuality.isEnabled();
    $("pageNumberCheck").checked = PageNumber.isEnabled();
    paintPageNumberSize();
    PageListView.init({
      onEditPage: editPage,
      onDeletePage: deletePage,
      onMovePage: movePage,
      onInsertAfterPage: insertAfterPage,
      onDeleteSelected: deleteSelectedPages,
      onClearAll: clearAllPages,
      onClearAllTabs: clearAllTabs,
      onSelectModeChanged: renderPageList,
    });
    wirePhotoInputs();
    wireOutputToggles();
    wireExportControls();
    // The box is part of the tab's record, so an edit saves the tab — once
    // there is one: with no pages there is no record to hold the text.
    ShareNote.init({ onChange: () => { if (pages.length) persistTab(); } });
    await restoreSavedSession(); // repopulate pages before the first paint
    renderPageList();
    registerOfflineCopy();
  }

  /** The service worker (sw.js) that keeps the app usable offline — on a
   *  deployed copy only. Served from this machine, the files change under
   *  the same stamp while they are being worked on, and a cache would hand
   *  back the old ones. */
  function registerOfflineCopy() {
    const isThisMachine = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
    if (isThisMachine || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("sw.js")
      .catch((error) => console.warn("Offline copy unavailable:", error));
  }

  /** Asks, once, for the scans to be kept even when the device is short of
   *  space — and in Safari, which otherwise clears a site's storage after
   *  seven days without a visit. The browser decides and says nothing;
   *  either way the app carries on as it was. */
  let isPersistenceAsked = false;
  function askToKeepScans() {
    if (isPersistenceAsked || !(navigator.storage && navigator.storage.persist)) return;
    isPersistenceAsked = true;
    navigator.storage.persisted()
      .then((isKept) => isKept || navigator.storage.persist())
      .catch((error) => console.warn("Couldn't ask for the scans to be kept:", error));
  }

  function wirePhotoInputs() {
    const fileInput = $("fileInput");
    const cameraInput = $("cameraInput");
    $("addPhotosBtn").addEventListener("click", () => startAdd(ASK_FOR_POSITION, openLibrary));
    $("cameraBtn").addEventListener("click", () => startAdd(ASK_FOR_POSITION, openCamera));
    fileInput.addEventListener("change", () => {
      addFilesReportingFailure(fileInput.files, pendingInsertAt);
      fileInput.value = "";
    });
    // Fallback path only (no in-page camera): the system camera returns one
    // photo per trip, with its own Retake/Use Photo confirmation.
    cameraInput.addEventListener("change", () => {
      const file = cameraInput.files[0]; // grab the ref BEFORE resetting value
      cameraInput.value = "";
      if (file) addFilesReportingFailure([file], pendingInsertAt);
    });
  }

  function openLibrary() { $("fileInput").click(); }
  function openCamera() { startCapture($("cameraInput")); }

  /** Begins an add from any entry point. Setting the position here rather than
   *  clearing it afterwards is what keeps a picker the user backs out of from
   *  leaving a stale one behind: the next add overwrites it regardless. */
  function startAdd(insertAt, openSource) {
    pendingInsertAt = insertAt;
    preloadScannerEngine();
    openSource();
  }

  /** A card's + button: the position is already known, so only the source has
   *  to be asked for. The prompt hands control back inside the button's own
   *  click, which is what lets the picker open at all. */
  function insertAfterPage(index) {
    ChoicePrompt.open({
      title: `Insert after page ${index + 1}`,
      choices: [
        { label: "📷 Camera", onChoose: () => startAdd(index + 1, openCamera) },
        { label: "🖼 Photos", onChoose: () => startAdd(index + 1, openLibrary) },
      ],
    });
  }

  function wireOutputToggles() {
    // Capture resolution is fixed when a photo is taken, so unlike the other
    // two this changes new photos only and re-renders nothing.
    $("highDetailCheck").addEventListener("change", (event) => {
      CaptureQuality.setEnabled(event.target.checked);
    });
    $("compactCheck").addEventListener("change", async (event) => {
      await setCompactEnabled(event.target.checked);
      event.target.checked = ScanQuality.isEnabled(); // reverts if cancelled
    });
    // The numbers are stamped as a document is exported, but the cards show
    // them as they will be, so the setting is applied to the cards at once.
    $("pageNumberCheck").addEventListener("change", (event) => {
      PageNumber.setEnabled(event.target.checked);
      paintPageNumberSize();
    });
    $("numberLastCheck").addEventListener("change", (event) => {
      PageNumber.setLastPageNumbered(event.target.checked);
      paintPageNumberSize();
    });
    $("pageNumberSize").addEventListener("input", (event) => {
      PageNumber.setSizeStep(Number(event.target.value));
      paintPageNumberSize();
    });
  }

  /** The cards' preview, and the controls that go with it: the slider says
   *  what size the number is, the box whether the last page has one, and both
   *  are only live while numbers are on. */
  function paintPageNumberSize() {
    const step = PageNumber.sizeStep();
    $("pageNumberSize").value = String(step);
    $("pageNumberSize").disabled = !PageNumber.isEnabled();
    $("numberLastCheck").checked = PageNumber.isLastPageNumbered();
    $("numberLastCheck").disabled = !PageNumber.isEnabled();
    $("pageNumberSizeValue").textContent = `${PageNumber.sizeMultiplierAt(step)}\u00d7`;
    PageNumber.applyPreview();
  }

  function wireExportControls() {
    $("pdfBtn").addEventListener("click", () => runExport({
      busyText: "Building PDF…",
      deliver: Exporter.exportPdf,
      failurePrefix: "PDF export failed: ",
    }));
    $("photosBtn").addEventListener("click", () => runExport({
      busyText: "Preparing images…",
      deliver: Exporter.exportPhotos,
      failurePrefix: "Export failed: ",
      onDownloadFallback: () => AppChrome.showTemporaryStatus(
        "Sharing unavailable — images downloaded in order instead."),
    }));

    if (!(navigator.canShare && navigator.share)) {
      $("exportHint").textContent =
        "Sharing isn't available in this browser — images will download in page order instead.";
    }
  }

  // ---------------------------------------------------------------
  // Adding photos
  // ---------------------------------------------------------------

  function isImageFile(file) {
    if (file.type) return file.type.startsWith("image/");
    return IMAGE_FILE_EXTENSIONS.test(file.name || "");
  }

  /** Entry points that run inside a DOM event can't await the add, so a
   *  failure outside its own try would be an unhandled rejection with the busy
   *  overlay left up and nothing on screen to explain it. */
  function reportingFailure(adding) {
    adding.catch((error) => {
      console.error("Adding photos failed:", error);
      AppChrome.showTemporaryStatus("Couldn't add those photos.");
    });
  }

  function addFilesReportingFailure(fileList, insertAt) {
    reportingFailure(addFiles(fileList, insertAt));
  }

  /** Photos from the picker or the single-shot fallback: files alone, so the
   *  crop of each is the detector's to find. */
  function addFiles(fileList, insertAt) {
    return addPhotos(Array.from(fileList).map((file) => ({ file, viewfinderCorners: null })), insertAt);
  }

  /**
   * @param items    [{ file, viewfinderCorners, stability, quarterTurns,
   *                 fromCamera }] — the outline shown when a camera shot was
   *                 taken, as fractions of the frame, and how steadily it
   *                 held: the prior the detector weighs that page's crop
   *                 against; null leaves the crop to the detector alone.
   *                 `quarterTurns` is how the camera screen was set to save
   *                 that shot; a photo from the library brings its own
   *                 orientation and has none. `fromCamera` marks the in-page
   *                 camera's shots, whose frame is the whole of what was seen.
   * @param insertAt where the new pages go, as an index into `pages`. Omit it
   *                 to ask the user — the picker, rapid capture and the
   *                 single-shot fallback all come through here, so asking once
   *                 here covers all three. Passing it explicitly skips the
   *                 dialog, which is what the console and tests use.
   */
  async function addPhotos(items, insertAt) {
    const photos = items.filter((item) => isImageFile(item.file));
    if (!photos.length) {
      if (items.length) {
        AppChrome.showTemporaryStatus(items.length === 1
          ? "That file isn't an image — nothing was added."
          : "Those files aren't images — nothing was added.");
      }
      return;
    }
    const position = insertAt === undefined
      ? await chooseInsertPosition(photos.length)
      : insertAt;
    if (position === null) return; // cancelled — the photos are discarded
    // Only the processing queues: asking where the photos go has already
    // happened, so the dialog never waits behind another job.
    return libraryJobs.run(() => processChosenPhotos(photos, position));
  }

  async function processChosenPhotos(items, position) {
    const busy = AppChrome.beginBusy(`Processing 1 / ${items.length}…`);
    try {
      if (!(await loadScannerEngine())) return;
      const wasAppended = position === pages.length;
      const tally = await addPhotoBatch(items, position, busy);
      persistTab();
      askToKeepScans(); // there is now something worth keeping
      if (!wasAppended) reportInsertPosition(position);
      // Last, so it replaces the placement note: an uncropped page is the more
      // useful thing to know about.
      if (tally.detectionFailures) reportDetectionFailures(tally.detectionFailures);
      else if (tally.needsCheck) AppChrome.showTemporaryStatus(`${AppChrome.plural(tally.needsCheck, "page")} may need a crop check — look for the marker.`);
    } finally {
      busy.end();
    }
  }

  /** @returns whether the engine is ready; a failure is reported here and the
   *  caller simply stops. */
  async function loadScannerEngine() {
    AppChrome.setStatus("Loading OpenCV…");
    let isReady = false;
    try {
      await Detect.ensureOpenCV();
      isReady = true;
    } catch (error) {
      console.error(error);
    }
    AppChrome.setStatus("");
    if (!isReady) {
      alert("Couldn't load the scanner engine (OpenCV). Check your connection and try again.");
    }
    return isReady;
  }

  /** Nothing to insert among on an empty list, so the dialog is skipped and
   *  the photos simply start the document. */
  function chooseInsertPosition(photoCount) {
    if (!pages.length) return Promise.resolve(0);
    return new Promise((resolve) => {
      ChoicePrompt.open({
        title: `Add ${AppChrome.plural(photoCount, "photo")}`,
        choices: positionChoices(resolve),
        onCancel: () => resolve(null),
      });
    });
  }

  /** One entry per slot: before the first page, after each page, and after the
   *  last — the default, so the quickest answer is the one photos have always
   *  had. */
  function positionChoices(choose) {
    const end = pages.length;
    const choices = [{ label: "At the beginning", onChoose: () => choose(0) }];
    for (let position = 1; position < end; position++) {
      choices.push({
        label: `After page ${position}`,
        onChoose: () => choose(position),
      });
    }
    choices.push({
      label: `At the end (after page ${end})`,
      onChoose: () => choose(end),
      isDefault: true,
    });
    return choices;
  }

  /** Says where the photos landed, since they aren't where the eye expects. */
  function reportInsertPosition(position) {
    AppChrome.showTemporaryStatus(position === 0
      ? "Added at the beginning — now page 1."
      : `Inserted after page ${position} — now page ${position + 1}.`);
  }

  /** Pipelined: detection in the worker is the long pole, so the next photo's
   *  decode and the previous page's warp+encode run on the main thread while
   *  the worker detects — their cost hides almost entirely. */
  async function addPhotoBatch(items, insertAt, busy) {
    const pageRenders = [];
    // Counted rather than reported per photo: a dead worker fails every
    // remaining photo, and one message is enough to explain the whole run.
    const tally = { detectionFailures: 0, needsCheck: 0 };
    // Advances only when a page is actually registered, so a photo that fails
    // to process leaves no gap in the run.
    let cursor = insertAt;
    let nextDecode = decodeOrCaptureError(items[0].file);
    for (let index = 0; index < items.length; index++) {
      busy.update(`Processing ${index + 1} / ${items.length}…`);
      const decoded = await nextDecode;
      if (index + 1 < items.length) nextDecode = decodeOrCaptureError(items[index + 1].file);
      const page = await registerPage(items[index], decoded, cursor, tally);
      if (!page) continue;
      cursor++;
      pageRenders.push(renderAndPersistNewPage(page, decoded, items[index].file));
    }
    await Promise.all(pageRenders);
    return tally;
  }

  /** A decode failure travels with the queue rather than rejecting it, so one
   *  unreadable photo cannot abort the whole batch. */
  function decodeOrCaptureError(file) {
    return ImageUtils.decodeImageToCanvas(file, DECODE_MAX_EDGE).catch((error) => error);
  }

  /** The detector runs on the saved photo; a camera shot's outline, the crop
   *  the user framed against, goes along as the prior the detector must beat
   *  clearly to depart from. */
  async function registerPage({ file, viewfinderCorners, stability, quarterTurns, fromCamera }, decoded, index, tally) {
    try {
      if (decoded instanceof Error) throw decoded;
      const outline = viewfinderCorners && cornersAtSize(viewfinderCorners, decoded);
      const detected = await detectCornersTallying(decoded, tally, outline && { prior: { quad: outline, stability } });
      const page = createPage(await blobToStore(file, decoded), detected.corners, outline, quarterTurns);
      // The card asks for a look. A library photo reaching its own edge is
      // most often a scan or a crop already, so only a camera shot counts.
      page.needsCheck = detected.confidence.overall < Detect.CONFIDENCE_HIGH ||
        (fromCamera && ImageUtils.touchesFrameEdge(detected.corners, decoded, CUT_OFF_MARGIN));
      if (page.needsCheck) tally.needsCheck++;
      // splice at pages.length is a push, so appending needs no special case.
      pages.splice(index, 0, page);
      return page;
    } catch (error) {
      reportPhotoFailure(file, error);
      return null;
    }
  }

  async function detectCornersTallying(decoded, tally, options) {
    const detected = await Detect.detectCorners(decoded, options);
    if (detected.failed) tally.detectionFailures++;
    return detected;
  }

  /** Corners given as fractions of the frame, in the pixels of `size`. The
   *  saved photo is the frame scaled uniformly, so the fractions carry over. */
  function cornersAtSize(fractions, { width, height }) {
    return ImageUtils.mapCorners(fractions, (point) => ({ x: point.x * width, y: point.y * height }));
  }

  /** Deliberately not awaited by the batch loop: the render overlaps the next
   *  photo's detection, which is what makes the pipeline fast. `decoded` is
   *  the batch's own decode of the photo, released once rendered. */
  function renderAndPersistNewPage(page, decoded, file) {
    return regenerateOutput(page, decoded).then(() => {
      // addPage writes the original blob as well, so persisting a page that
      // has since been deleted would leave megabytes nothing ever reclaims.
      if (isPagePresent(page)) persist(Store.addPage(page));
      renderPageList();
    }, (error) => {
      discardPage(page);
      reportPhotoFailure(file, error);
    }).finally(() => ImageUtils.releaseCanvas(decoded));
  }

  /** Compact stores a re-encoded (smaller) original; standard keeps the raw
   *  file. Resolution is unchanged either way, so the detected corners stay
   *  valid against the stored blob. */
  function blobToStore(file, decoded) {
    if (!ScanQuality.isEnabled()) return Promise.resolve(file);
    return ImageUtils.encodeCanvasToJpeg(decoded, ScanQuality.COMPACT_ORIGINAL_QUALITY);
  }

  /** A render outlives the edit that started it, so by the time its output
   *  lands the page may already have been deleted. Everything that persists
   *  after an await checks this first. */
  function isPagePresent(page) { return pages.indexOf(page) >= 0; }

  /** @param viewfinderCorners the crop the viewfinder proposed, kept apart
   *                           from `corners` so the editor's Auto can return
   *                           to it after the user has dragged; null for a
   *                           photo that had no viewfinder
   *  @param quarterTurns      the rotation the page starts at — set for a
   *                           shot taken with the phone held sideways, and
   *                           none for a photo that arrives upright */
  function createPage(blob, corners, viewfinderCorners, quarterTurns) {
    return {
      id: nextPageId++,
      blob,
      corners,
      viewfinderCorners: viewfinderCorners || null,
      quarterTurns: quarterTurns || 0,
      outputBlob: null,
      outputURL: null,
    };
  }

  /** Detection falling back to the whole image is normal; the engine failing
   *  is not, and it leaves a run of uncropped pages that otherwise looks like
   *  the app just ignored the document. */
  function reportDetectionFailures(count) {
    AppChrome.showTemporaryStatus(count === 1
      ? "Couldn't find the edges on 1 photo — crop it by hand."
      : `Couldn't find the edges on ${count} photos — crop them by hand.`);
  }

  function reportPhotoFailure(file, error) {
    console.error("Couldn't add photo:", error);
    alert(`Couldn't process "${file.name || "photo"}": ${error.message}`);
  }

  // ---------------------------------------------------------------
  // Rapid capture: the in-page camera (CaptureUI) runs the whole session and
  // hands back the shots in one go, so detection never runs between shots.
  // ---------------------------------------------------------------

  /** Starts OpenCV's load the moment the user reaches for a photo, so
   *  the batch doesn't wait on the compile after Done. Fire-and-forget: a
   *  failure here surfaces later, where it is already handled. */
  function preloadScannerEngine() {
    PromiseUtils.markRejectionHandled(Detect.ensureOpenCV());
  }

  /** Must be called straight from a user gesture — both getUserMedia and the
   *  native-input fallback require one. */
  function startCapture(cameraInput) {
    if (!CameraStream.isSupported()) { cameraInput.click(); return; }
    // Fixed for the whole session: a capture run lasts far longer than the tap
    // that started it, so the destination is read now rather than at Done.
    const insertAt = pendingInsertAt;
    CaptureUI.open(PhotoStore.create(), { onFallback: () => cameraInput.click() })
      .then((shots) => { if (shots.length) reportingFailure(addPhotos(shots, insertAt)); });
  }

  // ---------------------------------------------------------------
  // Editing
  // ---------------------------------------------------------------

  /** The editor's ◀/▶ arrows loop here: navigating applies the current page's
   *  edits (same as Done) and opens the adjacent page. Indices stay stable —
   *  the list is hidden while the editor is open. */
  async function editPage(startIndex) {
    // First, before anything moves: hiding the toolbar alone shortens the
    // header enough to clamp the scroll, so reading the position afterwards
    // stashes an already-clamped value and the list creeps up the page a
    // couple of pixels on every visit to the editor.
    PageScroll.remember();
    PageListView.setListChromeVisible(false); // header actions don't apply while editing
    try {
      let index = startIndex;
      while (index !== null) index = await editOnePage(index);
    } finally {
      sources.clear();
      PageListView.setListChromeVisible(true);
      renderPageList(); // the grid has to be back to full height before restoring
      PageScroll.restore();
    }
  }

  /** @returns the next index to open, or null when the session ends */
  async function editOnePage(index) {
    const page = pages[index];
    if (!page) return null;
    sources.keepAround(pages, index); // this page and its neighbours, decoded ahead
    const source = await sourceForEditing(page);
    if (!source) return null;
    const result = await Editor.open(source, page,
      { hasPrev: index > 0, hasNext: index < pages.length - 1, pageNumber: index + 1 });
    if (!result) return null;
    applyEditorResult(page, result, source);
    return result.nav ? index + result.nav : null;
  }

  /** A cached decode opens instantly; only a miss shows the spinner. */
  async function sourceForEditing(page) {
    const alreadyDecoded = sources.cached(page);
    if (alreadyDecoded) return alreadyDecoded;
    const busy = AppChrome.beginBusy("Opening…");
    try {
      const source = await sources.get(page);
      await Detect.ensureOpenCV();
      return source;
    } catch (error) {
      alert("Couldn't open this page: " + error.message);
      return null;
    } finally {
      busy.end();
    }
  }

  function applyEditorResult(page, result, source) {
    page.corners = result.corners;
    page.quarterTurns = result.quarterTurns;
    page.needsCheck = false; // the user has looked
    // Skip the warp entirely when nothing changed (e.g. paging through to
    // review scans); otherwise render off the critical path and persist.
    if (page.outputBlob && page.renderedSig === renderSig(page)) return;
    renders.track(regenerateOutput(page, source).then(
      () => {
        PageListView.refreshThumbnail(page);
        if (isPagePresent(page)) persist(Store.savePage(page));
      },
      (error) => console.error("Rendering failed:", error)));
  }

  // ---------------------------------------------------------------
  // Page operations
  // ---------------------------------------------------------------

  function deletePage(index) {
    const page = pages[index];
    if (!page) return; // splice would return [] and forgetPage would throw
    if (!confirm(`Delete page ${index + 1}?`)) return;
    pages.splice(index, 1);
    forgetPage(page);
    persist(Store.removePages([page.id]));
    persistTab();
    renderPageList();
  }

  function movePage(from, to) {
    // `from` as well as `to`: an out-of-range splice returns [] and would put
    // an undefined hole in `pages` that breaks render, persist and export.
    if (from < 0 || from >= pages.length) return;
    if (to < 0 || to >= pages.length || from === to) return;
    const [page] = pages.splice(from, 1);
    pages.splice(to, 0, page);
    persistTab();
    renderPageList();
  }

  function deleteSelectedPages() {
    const selectedIds = PageListView.getSelectedPageIds();
    const selectedCount = selectedIds.size;
    if (!selectedCount) return;
    if (!confirm(`Delete ${AppChrome.plural(selectedCount, "page")}?`)) return;
    for (let index = pages.length - 1; index >= 0; index--) {
      if (!selectedIds.has(pages[index].id)) continue;
      forgetPage(pages[index]);
      pages.splice(index, 1);
    }
    persist(Store.removePages([...selectedIds]));
    persistTab();
    PageListView.exitSelectMode();
  }

  function clearAllPages() {
    if (!pages.length) return;
    if (!confirm(`Delete all ${pages.length} pages on this tab? This can't be undone.`)) return;
    persist(Store.removePages(pages.map((page) => page.id)));
    pages.splice(0).forEach(forgetPage);
    persistTab(); // an emptied tab loses its record
    PageListView.exitSelectMode();
  }

  function clearAllTabs() {
    if (!confirm(`Delete every page on all ${tabs.length} tabs? This can't be undone.`)) return;
    persist(Store.clear());
    pages.splice(0).forEach(forgetPage);
    sources.clear();
    ShareNote.set(null);
    showTab(1);
    tabs = [1];
    PageListView.exitSelectMode();
  }

  function showTab(next) {
    tab = next;
    try { localStorage.setItem(TAB_KEY, String(tab)); } catch (error) { /* remembered for this visit only */ }
  }

  /** Shows another tab: the one on screen is let go — its pages persist as
   *  they are — and the other's pages are restored in its place. Queued with
   *  the whole-document work so a switch never lands mid-batch or mid-pass,
   *  and two quick taps run in turn; and it waits for the renders in flight,
   *  since an edit is persisted when its render lands and only while its
   *  page is still on screen. */
  function switchTab(next) {
    libraryJobs.run(async () => {
      if (next === tab) return;
      await renders.whenSettled();
      pages.splice(0).forEach(forgetPage);
      sources.clear();
      showTab(next);
      PageListView.exitSelectMode(); // paints the empty list at once: no stale card to tap
      await restoreSavedSession();
      renderPageList();
    }).catch((error) => console.error("Switching tabs failed:", error));
  }

  /** The strip: every tab, the one on screen marked, and "+" for the next.
   *  Without a store there are no tabs to switch between, so it stays empty. */
  function renderTabs() {
    if (!Store || !Store.isAvailable) return;
    $("clearAllTabsBtn").hidden = tabs.length < 2; // one tab: "Clear tab" already says it all
    $("tabStrip").replaceChildren(...[...tabs, "+"].map((label) => {
      const button = document.createElement("button");
      button.className = label === tab ? "btn btn-tiny btn-primary" : "btn btn-tiny";
      button.textContent = label;
      if (label === tab) button.setAttribute("aria-current", "page");
      button.onclick = () => switchTab(label === "+" ? Math.max(...tabs) + 1 : label);
      return button;
    }));
  }

  function discardPage(page) {
    const index = pages.indexOf(page);
    if (index >= 0) pages.splice(index, 1);
    forgetPage(page);
    renderPageList();
  }

  function releasePageURL(page) {
    if (page.outputURL) URL.revokeObjectURL(page.outputURL);
  }

  /** Releases a page for good. Distinct from releasePageURL, which
   *  regenerateOutput uses to swap a URL and must keep the render token it is
   *  currently guarding. */
  function forgetPage(page) {
    releasePageURL(page);
    renders.forget(page.id);
  }

  function renderPageList() {
    PageListView.render(pages);
    renderTabs();
  }

  // ---------------------------------------------------------------
  // Compact scans (storage saver)
  // ---------------------------------------------------------------

  async function setCompactEnabled(enabled) {
    if (enabled === ScanQuality.isEnabled()) return;
    if (enabled && !confirmLossyCompression()) return;
    ScanQuality.setEnabled(enabled);
    // Turning it off only changes future scans — existing ones stay compact
    // rather than promising a restore that isn't possible.
    if (enabled && pages.length) await recompressAllPages();
  }

  function confirmLossyCompression() {
    if (!pages.length) return true;
    return confirm(
      `Compress ${AppChrome.plural(pages.length, "saved scan")} on this tab to save space?` +
      `\n\nThis lowers their resolution and can't be undone.`);
  }

  function recompressAllPages() {
    return libraryJobs.run(recompressEveryPage);
  }

  async function recompressEveryPage() {
    const busy = AppChrome.beginBusy("Compressing…");
    try {
      await Detect.ensureOpenCV();
      await forEachPageWithSource(busy, "Compressing", recompressPage);
      persistTab();
    } catch (error) {
      console.error("Compression failed:", error);
      alert("Couldn't compress scans: " + error.message);
    } finally {
      busy.end();
      renderPageList();
    }
  }

  /** Walks every page in order, decoding the next original while the current
   *  one is processed — the same overlap addPhotoBatch uses. */
  async function forEachPageWithSource(busy, busyLabel, processPage) {
    // A snapshot rather than live indices: walking `pages` itself would process
    // one page twice and skip another if the list changed underneath.
    const queued = pages.slice();
    let nextDecode = queued.length ? prefetchOriginal(queued[0]) : null;
    for (let index = 0; index < queued.length; index++) {
      busy.update(`${busyLabel} ${index + 1} / ${queued.length}…`);
      const source = await nextDecode;
      // Advanced before the skip below, so a removed page never breaks the
      // decode overlap that makes the pass fast.
      if (index + 1 < queued.length) nextDecode = prefetchOriginal(queued[index + 1]);
      try {
        if (isPagePresent(queued[index])) await processPage(queued[index], source); // else deleted since we started
      } finally {
        ImageUtils.releaseCanvas(source); // this pass's own decode, not the editor's cache
      }
    }
  }

  /** Decodes the next page's original while the current one warps and encodes,
   *  the same overlap addPhotoBatch uses. Marking the rejection handled keeps a
   *  prefetch abandoned by an earlier failure quiet; awaiting it later still
   *  throws, so one unreadable page aborts the run exactly as before. */
  function prefetchOriginal(page) {
    return PromiseUtils.markRejectionHandled(
      ImageUtils.decodeImageToCanvas(page.blob, DECODE_MAX_EDGE));
  }

  async function recompressPage(page, source) {
    page.blob = await ImageUtils.encodeCanvasToJpeg(source, ScanQuality.COMPACT_ORIGINAL_QUALITY);
    await regenerateOutput(page, source);
    // The blob changed → rewrite the full record, but only while the page is
    // still part of the document.
    if (isPagePresent(page)) persist(Store.addPage(page));
  }

  // ---------------------------------------------------------------
  // Rendering a page's output
  // ---------------------------------------------------------------

  /** Re-runs the render pipeline for a page and refreshes its JPEG output.
   *  Guards against a newer edit landing while this one is mid-flight. */
  async function regenerateOutput(page, sourceCanvas) {
    const isCurrent = renders.claim(page.id);
    const source = sourceCanvas || (await sources.get(page));
    if (!isCurrent()) return; // superseded while the photo was decoding: no render to pay for
    const profile = ScanQuality.currentProfile();
    const blob = await ScanRenderer.renderScanJpeg(source, page.corners, {
      quarterTurns: page.quarterTurns, maxDim: profile.maxDim, quality: profile.quality,
    });
    if (!isCurrent()) return; // superseded by a newer edit
    releasePageURL(page);
    page.outputBlob = blob;
    page.outputURL = URL.createObjectURL(blob);
    page.renderedSig = renderSig(page);
  }

  /** Signature of everything a render depends on — lets us skip a re-warp when
   *  nothing actually changed (e.g. paging through scans to review them). */
  function renderSig(page) {
    const { tl, tr, br, bl } = page.corners;
    return JSON.stringify([tl, tr, br, bl, page.quarterTurns]);
  }

  // ---------------------------------------------------------------
  // Export
  // ---------------------------------------------------------------

  function outputBlobs() { return pages.map((page) => page.outputBlob); }

  /** The scans as they should leave the app: numbered when the setting asks
   *  for it, and the stored scans themselves when it doesn't — nothing is
   *  decoded or re-encoded while it is off. */
  function numberedOutputs(busy) {
    const blobs = outputBlobs();
    if (!PageNumber.isEnabled()) return Promise.resolve(blobs);
    return PageNumber.stampAll(blobs, (done, total) => busy.update(`Numbering ${done} / ${total}…`));
  }

  /** Pages that have no rendered scan. Once renders have settled these are the
   *  ones that never will, so exporting them would put a hole in the file. */
  function unexportablePages() { return pages.filter((page) => !page.outputBlob); }

  function describeUnexportable(count) {
    return `${AppChrome.plural(count, "page")} couldn't be processed, so the export was ` +
      `cancelled.\n\nRemove ${count === 1 ? "it" : "them"} from the list and try again.`;
  }

  /** Shares the scans first, then each message on its own tap — the name
   *  alone, if it was asked for, and the request. One share per
   *  tap is the platform's rule, not a choice — a share sheet needs its own
   *  user gesture, and text sent along with files is dropped or captioned by
   *  the receiving app rather than sent as a message of its own.
   *  @param options { busyText, deliver, failurePrefix, onDownloadFallback? } —
   *  `deliver` takes the scans and hands them to the share sheet or a
   *  download. */
  async function runExport(options) {
    const message = ShareNote.pendingMessage();
    if (message !== null) {
      await shareMessage(message);
      return;
    }
    const busy = AppChrome.beginBusy(options.busyText);
    try {
      await renders.whenSettled(); // never bundle a page that is still rendering
      // A page with no scan would reach the exporter as a null blob: the PDF
      // path throws, and Save to Photos silently writes a 4-byte file named
      // like a real scan. Refuse instead.
      const unexportable = unexportablePages();
      if (unexportable.length) {
        alert(describeUnexportable(unexportable.length));
        return;
      }
      const result = await options.deliver(await numberedOutputs(busy));
      if (result.method === "download" && options.onDownloadFallback) {
        options.onDownloadFallback();
      }
      // Only a share can be followed by the message: where files download,
      // text has nowhere to go either.
      if (result.method === "share") ShareNote.markScansSent();
    } catch (error) {
      alert(options.failurePrefix + error.message);
    } finally {
      busy.end();
    }
  }

  /** No busy overlay: there is nothing to prepare, and a dismissed sheet
   *  simply leaves the message for the next tap. A share that can't happen
   *  at all ends the run too — holding the message would only block the
   *  next export. */
  async function shareMessage(text) {
    const { method } = await Exporter.shareText(text);
    if (method === "cancelled") return;
    if (method === "unavailable") {
      AppChrome.showTemporaryStatus("Couldn't share the message.");
      ShareNote.resetProgress();
      return;
    }
    ShareNote.markMessageSent();
  }

  // ---------------------------------------------------------------
  // Persistence
  // ---------------------------------------------------------------

  /** Fire-and-forget: never let a storage hiccup break the app. */
  function persist(operation) {
    if (!Store || !Store.isAvailable) return;
    operation.catch((error) => console.warn("Persist failed:", error));
  }

  /** The tab's record: its page order and its message box. An emptied tab
   *  loses the record, so its box goes back to the default with it — the
   *  next batch starts with a fresh template rather than the last one's. */
  function persistTab() {
    if (!pages.length) ShareNote.set(null);
    persist(Store.saveOrder(pages, tab, ShareNote.get()));
  }

  /** The tab on screen, from the store: its pages, the tabs there are, and
   *  the next free page id — free across every tab, since ids are unique. */
  async function restoreSavedSession() {
    if (!Store || !Store.isAvailable) return;
    let loaded;
    try {
      loaded = await Store.loadAll(tab);
    } catch (error) {
      console.warn("Session restore failed:", error);
      return;
    }
    for (const record of loaded.pages) {
      if (record.corners) pages.push(pageFromRecord(record));
    }
    tabs = loaded.tabs;
    ShareNote.set(loaded.note);
    nextPageId = Math.max(nextPageId, loaded.maxId + 1);
    rerenderPagesMissingOutput();
  }

  function pageFromRecord(record) {
    const page = {
      id: record.id,
      blob: record.blob,
      corners: record.corners,
      viewfinderCorners: record.viewfinderCorners || null,
      quarterTurns: record.quarter || 0,
      outputBlob: record.outputBlob || null,
      outputURL: record.outputBlob ? URL.createObjectURL(record.outputBlob) : null,
    };
    if (page.outputBlob) page.renderedSig = renderSig(page);
    return page;
  }

  /** Best-effort: a page whose output never got persisted (the tab was closed
   *  mid-render last visit) is re-rendered in the background. */
  function rerenderPagesMissingOutput() {
    const missing = pages.filter((page) => !page.outputBlob);
    if (!missing.length) return;
    // Tracked as ONE promise spanning the OpenCV load as well as the renders,
    // so an export during restore waits instead of seeing an empty in-flight
    // set and bundling pages that have no output yet.
    // Queued like the other whole-document passes: this one runs with no busy
    // overlay, so it is the one job the user really can act during.
    renders.track(libraryJobs.run(() => Detect.ensureOpenCV().then(
      () => rerenderInTurn(missing),
      (error) => console.warn("Couldn't re-render restored pages:", error))));
  }

  /** One at a time on purpose: every re-render decodes a full-resolution
   *  original, so starting them all at once would hold one large canvas per
   *  restored page. The warps queue in the worker either way, so this bounds
   *  memory without costing time. A page that fails is skipped, not fatal. */
  async function rerenderInTurn(pagesToRender) {
    for (const page of pagesToRender) {
      // Deleted while we worked: skip the decode and the warp entirely.
      if (!isPagePresent(page)) continue;
      try {
        await regenerateOutput(page);
        PageListView.refreshThumbnail(page);
        if (isPagePresent(page)) persist(Store.savePage(page));
      } catch (error) {
        // The original can't be decoded, so this page will never render. Mark
        // it so the grid shows why, and so export refuses rather than writing
        // a hole into the file.
        page.renderFailed = true;
        renderPageList();
        console.error("Re-render failed:", error);
      }
    }
  }

  // Exposed for debugging/testing.
  window.Scanner = {
    pages, addFiles, addPhotos, startCapture, movePage, switchTab,
    renderList: renderPageList, clearAll: clearAllPages,
  };
})();
