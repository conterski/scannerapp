/* page-list-view.js — everything the page grid draws and handles: the cards,
 * their thumbnails and action buttons, drag-to-reorder, select mode, and the
 * jump-to-either-end anchors that sit over a long list. It owns no page data —
 * it renders the array it is handed and reports what the user did through the
 * handlers given to init().
 * Exposes window.PageListView.
 */
(function () {
  "use strict";

  const FAILED_PAGE_NOTICE = "Couldn't process this photo";

  const GLYPH = {
    moveEarlier: "◀",
    moveLater: "▶",
    adjustCrop: "✂️",
    deletePage: "🗑",
    dragGrip: "≡",
    insertAfter: "+",
    selected: "✓",
  };

  const $ = (id) => document.getElementById(id);

  let handlers = {};
  let isSelectModeActive = false;
  let isListShowing = true; // false while the editor has the screen
  const selectedPageIds = new Set(); // page.id — stable across re-renders

  // ---------------------------------------------------------------
  // Public surface
  // ---------------------------------------------------------------

  /** @param listHandlers { onEditPage, onDeletePage, onMovePage, onInsertAfterPage,
   *                        onDeleteSelected, onClearAll, onClearAllTabs, onSelectModeChanged } */
  function init(listHandlers) {
    handlers = listHandlers;
    wireSettingsSheet();
    $("selectBtn").addEventListener("click", enterSelectMode);
    $("cancelSelectBtn").addEventListener("click", exitSelectMode);
    $("deleteSelectedBtn").addEventListener("click", () => handlers.onDeleteSelected());
    $("clearAllBtn").addEventListener("click", () => handlers.onClearAll());
    $("clearAllTabsBtn").addEventListener("click", () => handlers.onClearAllTabs());
    $("scrollTopBtn").addEventListener("click", PageScroll.jumpToTop);
    $("scrollBottomBtn").addEventListener("click", PageScroll.jumpToBottom);
    // Rotating the phone changes what fits, and so whether the jumps are worth
    // offering. Passive: this listener never blocks the resize.
    window.addEventListener("resize", updateScrollAnchors, { passive: true });
  }

  /** The settings sheet is this view's own chrome — the toggles inside it
   *  wire themselves — so opening and closing it lives here rather than in a
   *  module of its own. */
  function wireSettingsSheet() {
    const sheet = $("settingsSheet");
    // Bound only while the sheet is open, so Escape belongs to whatever is on
    // screen the rest of the time.
    const onKeyDown = (event) => { if (event.key === "Escape") close(); };
    const close = () => {
      sheet.hidden = true;
      document.removeEventListener("keydown", onKeyDown);
    };
    $("settingsBtn").addEventListener("click", () => {
      sheet.hidden = false;
      document.addEventListener("keydown", onKeyDown);
    });
    $("settingsDoneBtn").addEventListener("click", close);
  }

  function render(pages) {
    updateListChrome(pages);
    const grid = $("pageGrid");
    grid.innerHTML = "";
    pages.forEach((page, index) => {
      grid.appendChild(isSelectModeActive
        ? createSelectableCard(page, index)
        : createEditableCard(page, index, pages.length));
    });
    // After the grid, not inside updateListChrome: the document has to be its
    // new height before there is anything worth measuring.
    updateScrollAnchors();
  }

  /** Swaps one page's thumbnail in place — no full grid rebuild. */
  function refreshThumbnail(page) {
    if (!page.outputURL) return;
    const image = $("pageGrid").querySelector(`img[data-page-id="${page.id}"]`);
    if (image) image.src = page.outputURL;
  }

  function enterSelectMode() {
    isSelectModeActive = true;
    selectedPageIds.clear();
    handlers.onSelectModeChanged();
  }

  function exitSelectMode() {
    isSelectModeActive = false;
    selectedPageIds.clear();
    handlers.onSelectModeChanged();
  }

  function getSelectedPageIds() { return new Set(selectedPageIds); }

  /** The editor keeps the header visible, so the list's own controls must step
   *  aside. The jump anchors go with them: the editor is laid out in the flow
   *  rather than over the page, so nothing would cover them. */
  function setListChromeVisible(visible) {
    isListShowing = visible;
    $("listToolbar").hidden = !visible;
    $("settingsBtn").hidden = !visible;
    $("tabStrip").hidden = !visible;
    updateScrollAnchors();
  }

  /** Offered only when the page really does scroll — on a short list they
   *  would be two buttons that do nothing. */
  function updateScrollAnchors() {
    $("scrollAnchors").hidden = !(isListShowing && PageScroll.isScrollable());
  }

  // ---------------------------------------------------------------
  // Chrome around the grid
  // ---------------------------------------------------------------

  function updateListChrome(pages) {
    const hasPages = pages.length > 0;
    $("emptyState").hidden = hasPages;
    $("pdfBtn").disabled = !hasPages;
    $("photosBtn").disabled = !hasPages;
    $("listToolbar").hidden = !hasPages || isSelectModeActive;
    $("settingsBtn").hidden = isSelectModeActive; // the one action an empty tab still has
    $("actionBar").hidden = isSelectModeActive;
    $("exportHint").hidden = isSelectModeActive;
    ShareNote.setVisible(hasPages && !isSelectModeActive); // nothing to send after, otherwise
    $("selectBar").hidden = !isSelectModeActive;
    if (isSelectModeActive) updateSelectBar();
  }

  function updateSelectBar() {
    const selectedCount = selectedPageIds.size;
    const deleteButton = $("deleteSelectedBtn");
    deleteButton.textContent = `Delete (${selectedCount})`;
    deleteButton.disabled = selectedCount === 0;
  }

  // ---------------------------------------------------------------
  // Cards
  // ---------------------------------------------------------------

  function createCardShell(page, index) {
    const card = document.createElement("div");
    card.className = "page-card";
    if (page.renderFailed) card.classList.add("page-card--failed");
    if (page.needsCheck) card.classList.add("page-card--check");
    card.dataset.index = String(index);
    return card;
  }

  function createThumbnail(page, index) {
    const thumbnailWrap = document.createElement("div");
    thumbnailWrap.className = "page-thumb-wrap";
    if (page.renderFailed) {
      thumbnailWrap.appendChild(createFailureNotice());
    } else {
      const image = createThumbnailImage(page, index);
      thumbnailWrap.append(image, createPageStamp(index));
      stampLayout.observe(thumbnailWrap);
      stampLayout.observe(image);
    }
    return thumbnailWrap;
  }

  /** The number as it will be stamped on the exported scan (see PageNumber),
   *  shown only while the setting is on — the style sheet decides that, and
   *  sizes it from the thumbnail's measurements set by placeStamp. */
  function createPageStamp(index) {
    const stamp = document.createElement("span");
    stamp.className = "page-stamp";
    stamp.textContent = String(index + 1);
    return stamp;
  }

  /** The page sits letterboxed in its thumbnail frame, and the stamp belongs
   *  at the page's own corner: hand the style sheet the page's longest side
   *  and the gaps around it. Re-run by the observer whenever either the frame
   *  or the picture changes size — a render landing, the grid reflowing, the
   *  phone turning. */
  const stampLayout = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      placeStamp(target.classList.contains("page-thumb-wrap") ? target : target.parentElement);
    }
  });

  function placeStamp(thumbnailWrap) {
    const image = thumbnailWrap.querySelector("img");
    if (!image) return;
    const { offsetWidth: width, offsetHeight: height } = image;
    thumbnailWrap.style.setProperty("--stamp-longest", `${Math.max(width, height)}px`);
    thumbnailWrap.style.setProperty("--stamp-inset-x", `${(thumbnailWrap.clientWidth - width) / 2}px`);
    thumbnailWrap.style.setProperty("--stamp-inset-y", `${(thumbnailWrap.clientHeight - height) / 2}px`);
  }

  /** Added even before the render lands, so refreshThumbnail can find it by
   *  page id and swap the source in. */
  function createThumbnailImage(page, index) {
    const image = document.createElement("img");
    image.dataset.pageId = String(page.id);
    if (page.outputURL) image.src = page.outputURL; // a render may still be in flight
    image.alt = `Page ${index + 1}`;
    image.draggable = false;
    return image;
  }

  function createFailureNotice() {
    const notice = document.createElement("p");
    notice.className = "page-failed";
    notice.textContent = FAILED_PAGE_NOTICE;
    return notice;
  }

  function createPageNumber(index) {
    const number = document.createElement("span");
    number.className = "page-num";
    number.textContent = String(index + 1);
    return number;
  }

  function createSelectableCard(page, index) {
    const card = createCardShell(page, index);
    const thumbnailWrap = createThumbnail(page, index);
    thumbnailWrap.addEventListener("click", () => toggleSelected(page, card));
    card.classList.toggle("selected", selectedPageIds.has(page.id));

    const badge = document.createElement("span");
    badge.className = "select-badge";
    badge.textContent = GLYPH.selected;

    card.append(thumbnailWrap, createPageNumber(index), badge);
    return card;
  }

  function createEditableCard(page, index, pageCount) {
    const card = createCardShell(page, index);
    const thumbnailWrap = createThumbnail(page, index);
    thumbnailWrap.addEventListener("click", () => handlers.onEditPage(index));

    const grip = document.createElement("div");
    grip.className = "drag-grip";
    grip.textContent = GLYPH.dragGrip;
    attachReorderDrag(grip, card);

    card.append(thumbnailWrap, createPageNumber(index), grip,
      createInsertBadge(index), createPageActions(index, pageCount));
    return card;
  }

  /** Adds photos straight after this page. A card child rather than part of
   *  the thumbnail, so its click never reaches the thumbnail's open-the-editor
   *  handler, and not a fifth entry in the action row, which at 150px cards
   *  would leave every action too small to hit. */
  function createInsertBadge(index) {
    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "insert-badge";
    badge.textContent = GLYPH.insertAfter;
    badge.title = `Insert photos after page ${index + 1}`;
    badge.setAttribute("aria-label", badge.title);
    badge.addEventListener("click", () => handlers.onInsertAfterPage(index));
    return badge;
  }

  function createActionButton(glyph, title, onClick) {
    const button = document.createElement("button");
    button.textContent = glyph;
    button.title = title;
    button.addEventListener("click", onClick);
    return button;
  }

  function createPageActions(index, pageCount) {
    const actions = document.createElement("div");
    actions.className = "page-actions";

    const moveEarlier = createActionButton(GLYPH.moveEarlier, "Move earlier",
      () => handlers.onMovePage(index, index - 1));
    moveEarlier.disabled = index === 0;

    const adjustCrop = createActionButton(GLYPH.adjustCrop, "Adjust crop",
      () => handlers.onEditPage(index));

    const moveLater = createActionButton(GLYPH.moveLater, "Move later",
      () => handlers.onMovePage(index, index + 1));
    moveLater.disabled = index === pageCount - 1;

    const deletePage = createActionButton(GLYPH.deletePage, "Delete page",
      () => handlers.onDeletePage(index));
    deletePage.className = "del-btn";

    actions.append(moveEarlier, adjustCrop, moveLater, deletePage);
    return actions;
  }

  /** Toggling the class directly keeps taps instant — no re-render per tap. */
  function toggleSelected(page, card) {
    if (selectedPageIds.has(page.id)) {
      selectedPageIds.delete(page.id);
      card.classList.remove("selected");
    } else {
      selectedPageIds.add(page.id);
      card.classList.add("selected");
    }
    updateSelectBar();
  }

  // ---------------------------------------------------------------
  // Drag to reorder
  // ---------------------------------------------------------------

  function cardUnderPointer(event, draggedCard) {
    const element = document.elementFromPoint(event.clientX, event.clientY);
    const card = element && element.closest(".page-card");
    return card && card !== draggedCard ? card : null;
  }

  function attachReorderDrag(grip, card) {
    let sourceIndex = -1;
    let cardUnderDrag = null;

    PointerDrag.startPointerDrag(grip, {
      onDragStart: () => {
        sourceIndex = parseInt(card.dataset.index, 10);
        card.classList.add("drag-source");
      },
      onDragMove: (event) => {
        const target = cardUnderPointer(event, card);
        if (cardUnderDrag && cardUnderDrag !== target) {
          cardUnderDrag.classList.remove("drag-over");
        }
        cardUnderDrag = target;
        if (cardUnderDrag) cardUnderDrag.classList.add("drag-over");
      },
      onDragEnd: () => {
        card.classList.remove("drag-source");
        if (cardUnderDrag) {
          const targetIndex = parseInt(cardUnderDrag.dataset.index, 10);
          cardUnderDrag.classList.remove("drag-over");
          cardUnderDrag = null;
          handlers.onMovePage(sourceIndex, targetIndex);
        }
        sourceIndex = -1;
      },
    });
  }

  window.PageListView = {
    init, render, refreshThumbnail,
    exitSelectMode, getSelectedPageIds, setListChromeVisible,
  };
})();
