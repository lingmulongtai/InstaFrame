/**
 * app.js — InstaFrame Web App
 * Batch photo frame generator with EXIF support
 */

// ─── State ────────────────────────────────────────────────────────────────────
const state = {
  items: [],       // Array of ImageItem objects
  settings: {
    // ── Frame rendering ──────────────────────────────────────────
    frameColor:          '#F0F0F0',
    frameBackground:     'color',   // 'color' | 'blur' | 'none'
    blurRadius:          20,
    blurStyle:           'normal',  // 'normal' | 'grayscale' | 'sepia' | 'saturate'
    blurBrightness:      80,
    // ── Film look ────────────────────────────────────────────────
    filmPreset:          'off',     // 'off' | 'pro400h' | 'superia' | 'classic-neg' | 'c200'
    filmStrength:        100,       // 0–100
    thicknessScale:      1.0,
    imageOffsetY:        0,
    fontFamily:          'Inter',
    shotOnFontScale:     1.0,
    exifFontScale:       1.0,
    lineGapScale:        1.0,
    textOffsetY:         0,
    // Bold / italic for each caption part
    shotOnBold:          false,
    modelBold:           false,
    makerBold:           false,
    exifBold:            false,
    shotOnItalic:        false,
    modelItalic:         false,
    makerItalic:         false,
    exifItalic:          false,
    textColorMode:       'auto',    // 'auto' | 'light' | 'dark' | 'custom'
    textColor:           '#FFFFFF',
    showShotOn:          true,
    showExifInfo:        true,
    cameraNameOnly:      false,
    showLocation:        false,
    locationPosition:    'below-exif',
    locationIconStyle:   'pin',     // 'pin' | 'dot' | 'compass' | 'globe'
    outerPadding:        0,
    aspectRatio:         'original',
    aspectOrientation:   'auto',
    // ── Map overlay ──────────────────────────────────────────────
    showMapOverlay:      false,
    mapOverlayOpacity:   0.7,
    mapOverlayPosition:  'bottom-right',
    // ── Watermark ────────────────────────────────────────────────
    watermarkAsset:      null,     // decoded asset for this page session
    watermarkPosition:   'bottom-right',
    watermarkSize:       20,
    watermarkOpacity:    100,
    watermarkTint:       false,
    watermarkColor:      '#ffffff',
    // ── Export (applied at download time) ────────────────────────
    exportPhotoFormat:   'jpeg',   // 'jpeg' | 'webp' | 'png'
    exportPhotoQuality:  92,       // 60–100 (ignored for PNG)
    exportVideoFormat:   '',       // resolved dynamically from supported MIME types
    exportVideoFps:      60,       // target fps; actual output depends on browser performance
    exportVideoBitrate:  'source', // source estimate or Mbps
    videoMemoryMode:     'memory', // prefer hardware, or preserve the largest output size
    // ── Spatial photos ───────────────────────────────────────────
    exportSpatialMode:   'heic',   // 'heic' | 'sbs' | '2d'
    spatialDepth:        1.0,      // frame pop-out, % of photo width
  },
  // Custom color state
  isCustomColor: false,
  customColorValue: '#e8c49a',
  // Which item is shown in live preview (null = always first)
  selectedItemId: null,
};

// ImageItem extra fields for video:
//   isVideo:   boolean
//   videoBlob: Blob | null   (filled after generation)
//   progress:  number 0..1   (encoding progress)

let itemIdCounter = 0;
let previewZoom   = 1.0;
let previewPan    = { x: 0, y: 0 };
let _previewGestureActive = false;
let _pendingLoadedMediaFocus = false;
let _loadedMediaFocusRetryId = null;
let _loadedMediaFocusRetryCount = 0;
const LOADED_MEDIA_FOCUS_RETRY_LIMIT = 4;
const SETTINGS_HISTORY_LIMIT = 80;
const _settingsUndoStack = [];
const _settingsRedoStack = [];
let _historyLocked = false;
let _syncMobileEditorState = null; // set by setupMobileEditor, called from updateUI / settings sync
let _mobileActiveTool = 'film';
let _mobileOpenSheet = null; // null | 'photos' | 'more'
let _mobileVideoExportManual = null; // null (auto) | true | false
let _setDesktopCustomizeOpen = null; // set by setupCustomizePanel
const MAX_EDITABLE_RANGE_INPUT_LENGTH = 64;
const MAX_SOURCE_ITEMS = 50;
const MAX_SINGLE_SOURCE_BYTES = 256 * 1024 * 1024;
const MAX_TOTAL_SOURCE_BYTES = 512 * 1024 * 1024;
const MAX_SOURCE_IMAGE_PIXELS = 60_000_000;
const MAX_PREVIEW_CACHE_PIXELS = 32_000_000;
const MAX_FRAME_CACHE_PIXELS = 32_000_000;
const MAX_RETAINED_OUTPUT_BYTES = 384 * 1024 * 1024;
const MAX_ZIP_PEAK_BYTES = 512 * 1024 * 1024;
const MAX_LIVE_PREVIEW_PIXELS_DESKTOP = 24_000_000;
const MAX_LIVE_PREVIEW_PIXELS_MOBILE = 12_000_000;
const MAX_LIVE_PREVIEW_DETAIL_PIXELS = 8_000_000;
const MOBILE_PHOTO_OUTPUT_PIXELS = 16_000_000;
const MOBILE_PHOTO_OUTPUT_SIDE = 4_096;
const MOBILE_LAYOUT_MEDIA_QUERY = '(max-width: 768px), (max-width: 1024px) and (max-height: 500px) and (orientation: landscape)';
const MAX_ACTIVE_PHOTO_DECODES = 2;
const MAX_ACTIVE_VIDEO_THUMBNAILS = 2;
const PHOTO_THUMBNAIL_GUARD_MS = 15_000;
const PHOTO_THUMBNAIL_RETRY_LIMIT = 1;
const VIDEO_THUMBNAIL_GUARD_MS = 15_000;
const LIVE_VIDEO_PREVIEW_GUARD_MS = 15_000;
const VIDEO_READ_COPY_CHUNK_BYTES = 4 * 1024 * 1024;
const VIDEO_READ_COPY_GUARD_MS = 90_000;
const METADATA_READ_GUARD_MS = 15_000;
const VENDOR_SCRIPT_GUARD_MS = 12_000;
const LOCATION_FETCH_GUARD_MS = 10_000;
const MAP_IMAGE_LOAD_GUARD_MS = 15_000;
const PREVIEW_IMAGE_DECODE_GUARD_MS = 20_000;
const _vendorScriptLoads = new Map();
const _locationFetchControllers = new Set();
let _importQueueTail = Promise.resolve();
let _importGeneration = 0;
let _reservedImportItems = 0;
let _reservedImportBytes = 0;
const _activeImportReservations = new Set();
let _pageResourcesReleased = false;
const _pageRestoreWaiters = new Set();
let _pageRestoreFocusTarget = null;

function _usesMobileLayout() {
  return window.matchMedia(MOBILE_LAYOUT_MEDIA_QUERY).matches;
}

function _photoExportLimits() {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isPhone = navigator.userAgentData?.mobile || /Mobi/i.test(navigator.userAgent) ||
    window.matchMedia('(pointer: coarse) and (max-width: 768px)').matches;
  return isIOS || isPhone
    ? { maxPixels: MOBILE_PHOTO_OUTPUT_PIXELS, maxSide: MOBILE_PHOTO_OUTPUT_SIDE }
    : { maxPixels: 64_000_000, maxSide: 16_384 };
}
const APP_ASSET_VERSION = (() => {
  try {
    return new URL(document.currentScript?.src || '', document.baseURI).searchParams.get('v') || '';
  } catch (_) {
    return '';
  }
})();

function _versionedAssetUrl(src) {
  const url = new URL(src, document.baseURI);
  if (APP_ASSET_VERSION) url.searchParams.set('v', APP_ASSET_VERSION);
  return url.href;
}

function _getLivePreviewBackingScale(cssWidth, cssHeight) {
  const quality = InstaFrameCore.normalizePreviewQuality(loadPrefs().previewQuality);
  const requested = InstaFrameCore.getPreviewBackingScale(
    quality,
    window.devicePixelRatio,
    previewZoom
  );
  const pixelBudget = _usesMobileLayout()
    ? MAX_LIVE_PREVIEW_PIXELS_MOBILE
    : MAX_LIVE_PREVIEW_PIXELS_DESKTOP;
  return {
    quality,
    requested,
    scale: InstaFrameCore.getBudgetedPreviewBackingScale(
      requested,
      cssWidth,
      cssHeight,
      pixelBudget
    ),
    pixelBudget,
  };
}

function loadVendorScript(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  const assetUrl = _versionedAssetUrl(src);
  if (_vendorScriptLoads.has(assetUrl)) return _vendorScriptLoads.get(assetUrl);

  const pending = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = assetUrl;
    script.async = true;
    let settled = false;
    let timeoutId = null;
    const cleanup = () => {
      clearTimeout(timeoutId);
      script.removeEventListener('load', loaded);
      script.removeEventListener('error', failed);
    };
    const finish = (callback, value, removeScript = false) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (removeScript) script.remove();
      callback(value);
    };
    const loaded = () => {
      if (window[globalName]) finish(resolve, window[globalName]);
      else finish(reject, new Error(`Vendor script did not expose ${globalName}`), true);
    };
    const failed = () => finish(reject, new Error(`Could not load ${src}`), true);
    script.addEventListener('load', loaded);
    script.addEventListener('error', failed);
    timeoutId = setTimeout(() => {
      finish(reject, new Error(`Timed out loading ${src}`), true);
    }, VENDOR_SCRIPT_GUARD_MS);
    document.head.appendChild(script);
  }).catch(error => {
    _vendorScriptLoads.delete(assetUrl);
    throw error;
  });

  _vendorScriptLoads.set(assetUrl, pending);
  return pending;
}

function _waitForAbortablePromise(promise, signal, message = 'Operation cancelled') {
  if (!signal) return Promise.resolve(promise);
  if (signal.aborted) return Promise.reject(new DOMException(message, 'AbortError'));
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', abort);
    const succeed = value => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const fail = error => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const abort = () => fail(new DOMException(message, 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(succeed, fail);
  });
}

function _createSettingsSnapshot() {
  const { watermarkAsset, ...settings } = state.settings;
  return {
    settings,
    isCustomColor: !!state.isCustomColor,
    customColorValue: state.customColorValue,
  };
}

function _settingsSnapshotsEqual(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function _recordSettingsHistory(before) {
  if (_historyLocked) return false;
  const after = _createSettingsSnapshot();
  if (_settingsSnapshotsEqual(before, after)) return false;
  _settingsUndoStack.push(before);
  if (_settingsUndoStack.length > SETTINGS_HISTORY_LIMIT) _settingsUndoStack.shift();
  _settingsRedoStack.length = 0;
  updateHistoryButtons();
  return true;
}

function _isPreviewViewModified() {
  const q = loadPrefs().previewQuality || 'auto';
  return (
    Math.abs(previewZoom - 1) > 0.001 ||
    Math.abs(previewPan.x) > 0.5 ||
    Math.abs(previewPan.y) > 0.5 ||
    q !== 'auto'
  );
}

function updatePreviewViewModifiedState() {
  const zone = document.getElementById('dropZone');
  if (zone) zone.classList.toggle('view-modified', _isPreviewViewModified());
  _syncPreviewControlAvailability();
}

function _syncPreviewControlAvailability() {
  const zone = document.getElementById('dropZone');
  if (!zone) return;
  const mobile = _usesMobileLayout();
  const hasPreview = zone.classList.contains('has-preview');
  const hasVideo = hasPreview && zone.classList.contains('has-video');
  const viewModified = hasPreview && zone.classList.contains('view-modified');
  const hasSpatialToggle = hasPreview && !hasVideo && _isSpatialItem(getSelectedPreviewItem());
  const availability = [
    ['previewHistoryWrap', hasPreview && !mobile],
    ['previewQualityWrap', hasPreview && !hasVideo && (!mobile || hasSpatialToggle)],
    ['previewExifWrap', hasPreview && !mobile],
    ['previewZoomBar', hasPreview && !mobile],
    ['previewResetViewBtn', viewModified],
    ['previewVideoBar', hasVideo],
  ];
  const active = document.activeElement;
  let moveFocus = false;
  for (const [id, available] of availability) {
    const element = document.getElementById(id);
    if (!element) continue;
    if (!available && (element === active || element.contains(active))) moveFocus = true;
    element.inert = !available;
    element.setAttribute('aria-hidden', String(!available));
  }
  _syncCompareAvailability();
  if (!moveFocus) return;
  const fallback = hasVideo
    ? document.getElementById('videoPlayPauseBtn')
    : hasPreview
      ? (mobile
          ? document.querySelector('#mobileToolStrip .mobile-tool-btn.active') || document.getElementById('mobileDownloadBtn')
          : document.getElementById('previewQualityBtn'))
      : document.querySelector('.image-card.selected-preview .card-preview, .image-card .card-preview')
        || _getEmptyImportFocusTarget();
  fallback?.focus();
}

function updateHistoryButtons() {
  const undoBtn = document.getElementById('undoEditBtn');
  const redoBtn = document.getElementById('redoEditBtn');
  const mobileUndoBtn = document.getElementById('mobileUndoBtn');
  const mobileRedoBtn = document.getElementById('mobileRedoBtn');
  const active = document.activeElement;
  const undoDisabled = _settingsUndoStack.length === 0;
  const redoDisabled = _settingsRedoStack.length === 0;
  if (undoBtn) undoBtn.disabled = undoDisabled;
  if (redoBtn) redoBtn.disabled = redoDisabled;
  if (mobileUndoBtn) mobileUndoBtn.disabled = undoDisabled;
  if (mobileRedoBtn) mobileRedoBtn.disabled = redoDisabled;
  if (active === undoBtn && undoDisabled && redoBtn && !redoDisabled) redoBtn.focus();
  if (active === redoBtn && redoDisabled && undoBtn && !undoDisabled) undoBtn.focus();
  if (active === mobileUndoBtn && undoDisabled && mobileRedoBtn && !redoDisabled) mobileRedoBtn.focus();
  if (active === mobileRedoBtn && redoDisabled && mobileUndoBtn && !undoDisabled) mobileUndoBtn.focus();
}

// ─── Preview caches ───────────────────────────────────────────────────────────
const _imgCache      = new Map(); // item.id → { img: HTMLImageElement, objUrl: string }
const _imgLoadEntries = new Map(); // item.id → { promise, controller }
const _transientPreviewImages = new Map(); // one-shot decoded images too large for the LRU
const _frameCache    = new Map(); // "${item.id}|${hash}" → HTMLCanvasElement
const _mapImgCache   = new Map(); // "lat,lon,zoom" → HTMLImageElement (Mapbox static tiles)
const _mapImgLoadCancels = new Set(); // cancellation callbacks for active Mapbox images
const _imgFailed     = new Set(); // item IDs that failed image load — skip retry
const _downloadUrlTimers = new Map(); // active download Blob URL → delayed cleanup timer
let   _renderSeq     = 0;         // increments on each render to cancel stale ones
let   _previewRenderController = null;
let   _activeLivePreviewPromise = null;
let   _activeExportController = null;
let   _globalExportBusy = false;
let   _activePhotoDecodes = 0;
const _photoDecodeQueue = [];
let   _activeVideoThumbnails = 0;
const _videoThumbnailQueue = [];
const _videoThumbnailSources = new WeakMap();
let   _exportProgressPreviousFocus = null;
let   _lastProgressAnnouncement = -1;

// ─── Before/after film compare state ──────────────────────────────────────────
const COMPARE_HOLD_MS = 250;
const COMPARE_MOVE_THRESHOLD_PX = 10;
const MAX_COMPARE_BEFORE_PIXELS = 16_000_000;
const _compareHoldSources = new Set();
let _compareShown = false;
let _compareTouchHoldTimer = null;
const _compareCache = {
  itemId: null,
  beforeHash: '',
  afterHash: '',
  beforeCanvas: null,
  ownsBeforeCanvas: false,
  afterCanvas: null,
  ownsAfterCanvas: false,
  videoPausedAfterCanvas: null,
  videoPausedKey: '',
  prewarmController: null,
};

function _beforeSettings(settings = state.settings) {
  return { ...settings, filmPreset: 'off', filmStrength: 0 };
}

function _isFilmCompareAvailable() {
  if (typeof FilmLook === 'undefined' || !FilmLook.isActive(state.settings)) return false;
  if (!state.items.length) return false;
  const zone = document.getElementById('dropZone');
  if (!zone || !zone.classList.contains('has-preview')) return false;
  const errorEl = document.getElementById('livePreviewError');
  if (errorEl && !errorEl.hidden) return false;
  return true;
}

function _isCompareActive() {
  return _compareShown && _isFilmCompareAvailable();
}

function _releaseCompareCanvas(canvas, owned) {
  if (owned && canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function _clearCompareCache({ keepBefore = false } = {}) {
  _compareCache.prewarmController?.abort();
  _compareCache.prewarmController = null;
  if (!keepBefore) {
    _releaseCompareCanvas(_compareCache.beforeCanvas, _compareCache.ownsBeforeCanvas);
    _compareCache.beforeCanvas = null;
    _compareCache.beforeHash = '';
    _compareCache.ownsBeforeCanvas = false;
    _compareCache.itemId = null;
  }
  _releaseCompareCanvas(_compareCache.afterCanvas, _compareCache.ownsAfterCanvas);
  _compareCache.afterCanvas = null;
  _compareCache.afterHash = '';
  _compareCache.ownsAfterCanvas = false;
  if (_compareCache.videoPausedAfterCanvas) {
    _compareCache.videoPausedAfterCanvas.width = 0;
    _compareCache.videoPausedAfterCanvas.height = 0;
    _compareCache.videoPausedAfterCanvas = null;
  }
  _compareCache.videoPausedKey = '';
}

function _cancelCompareTouchHoldTimer() {
  if (_compareTouchHoldTimer !== null) {
    clearTimeout(_compareTouchHoldTimer);
    _compareTouchHoldTimer = null;
  }
}

function _syncCompareIndicators() {
  const active = _isCompareActive();
  const zone = document.getElementById('dropZone');
  const badge = document.getElementById('previewCompareBadge');
  const btn = document.getElementById('previewCompareBtn');
  if (zone) zone.classList.toggle('is-comparing', active);
  if (badge) badge.hidden = !active;
  if (btn) {
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  }
}

function _syncCompareAvailability() {
  const available = _isFilmCompareAvailable();
  const btn = document.getElementById('previewCompareBtn');
  if (btn) {
    if (!available && document.activeElement === btn) {
      document.getElementById('zoomLabel')?.focus();
    }
    btn.hidden = !available;
    btn.disabled = !available;
  }
  if (!available && (_compareShown || _compareHoldSources.size > 0)) {
    _clearCompareHold();
  } else {
    _syncCompareIndicators();
  }
}

function _setCompareActive(active, source) {
  if (active) {
    if (!_isFilmCompareAvailable()) return;
    if (document.querySelector('.map-modal.open')) return;
    _compareHoldSources.add(source || 'default');
  } else if (source) {
    _compareHoldSources.delete(source);
  } else {
    _compareHoldSources.clear();
  }
  const next = _compareHoldSources.size > 0 && _isFilmCompareAvailable();
  if (next === _compareShown) {
    _syncCompareIndicators();
    return;
  }
  _compareShown = next;
  _syncCompareIndicators();
  _applyComparePreviewState();
}

function _clearCompareHold() {
  _cancelCompareTouchHoldTimer();
  const wasShown = _compareShown;
  _compareHoldSources.clear();
  _compareShown = false;
  _syncCompareIndicators();
  if (wasShown) _applyComparePreviewState();
}

function _snapshotCanvas(source) {
  if (!source || !(source.width > 0 && source.height > 0)) return null;
  const copy = document.createElement('canvas');
  copy.width = source.width;
  copy.height = source.height;
  const ctx = copy.getContext('2d');
  if (!ctx) {
    copy.width = 0;
    copy.height = 0;
    return null;
  }
  ctx.drawImage(source, 0, 0, copy.width, copy.height);
  return copy;
}

function _drawCanvasSwapFast(canvas, pane, emptyEl, src) {
  if (!canvas || !pane || !src || !(src.width > 0 && src.height > 0)) return false;
  const sameComposition = canvas.width > 0 && canvas.height > 0 && canvas.style.display === 'block' &&
    canvas.dataset.compositionWidth === String(src.width) &&
    canvas.dataset.compositionHeight === String(src.height);
  const sameBacking = canvas.width > 0 && canvas.height > 0 && canvas.style.display === 'block' &&
    canvas.width === src.width && canvas.height === src.height;
  if (sameComposition || sameBacking) {
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
    if (sameComposition) {
      _clearLivePreviewDetail();
      _drawVisiblePreviewDetail(canvas, pane, src);
    } else {
      _clearLivePreviewDetail();
    }
    return true;
  }
  _drawFrameToCanvas(canvas, pane, emptyEl, src);
  applyPreviewTransform();
  _drawVisiblePreviewDetail(canvas, pane, src);
  return true;
}

function _bindCompareAfter(item, afterHash, afterCanvas, { retained = true } = {}) {
  if (!item || item.isVideo || !_isFilmCompareAvailable()) {
    _clearCompareCache();
    return;
  }
  const beforeHash = `${item.id}|${_previewSettingsHash(_beforeSettings())}`;
  const keepBefore = _compareCache.itemId === item.id &&
    _compareCache.beforeHash === beforeHash &&
    _compareCache.beforeCanvas?.width > 0 &&
    _compareCache.beforeCanvas?.height > 0;
  _clearCompareCache({ keepBefore });
  _compareCache.itemId = item.id;
  _compareCache.beforeHash = beforeHash;
  _compareCache.afterHash = afterHash;

  if (retained && afterCanvas?.width > 0 && afterCanvas?.height > 0) {
    _compareCache.afterCanvas = afterCanvas;
    _compareCache.ownsAfterCanvas = false;
  } else {
    const liveCanvas = document.getElementById('livePreviewCanvas');
    const snap = _snapshotCanvas(liveCanvas);
    if (snap) {
      _compareCache.afterCanvas = snap;
      _compareCache.ownsAfterCanvas = true;
    }
  }

  if (!keepBefore) {
    const cachedBefore = _frameCache.get(beforeHash);
    if (cachedBefore && cachedBefore.width > 0 && cachedBefore.height > 0) {
      _compareCache.beforeCanvas = cachedBefore;
      _compareCache.ownsBeforeCanvas = false;
    }
  }
}

async function _prewarmCompareBefore(item, {
  previewImage = null,
  mapOverlayImg = null,
  afterCanvas = null,
} = {}) {
  if (!item || item.isVideo || !_isFilmCompareAvailable() || _pageResourcesReleased) return;
  const beforeHash = `${item.id}|${_previewSettingsHash(_beforeSettings())}`;
  if (_compareCache.itemId === item.id &&
      _compareCache.beforeHash === beforeHash &&
      _compareCache.beforeCanvas?.width > 0 &&
      _compareCache.beforeCanvas?.height > 0) {
    return;
  }
  const cachedBefore = _frameCache.get(beforeHash);
  if (cachedBefore && cachedBefore.width > 0 && cachedBefore.height > 0) {
    if (_compareCache.itemId === item.id && _compareCache.beforeHash === beforeHash) {
      _releaseCompareCanvas(_compareCache.beforeCanvas, _compareCache.ownsBeforeCanvas);
      _compareCache.beforeCanvas = cachedBefore;
      _compareCache.ownsBeforeCanvas = false;
    }
    return;
  }

  _compareCache.prewarmController?.abort();
  const controller = new AbortController();
  const { signal } = controller;
  _compareCache.prewarmController = controller;
  let loadedImg = previewImage;
  let releaseLoaded = false;
  let renderedBefore = null;
  try {
    if (!loadedImg) {
      loadedImg = await _waitForPreviewResource(_loadPreviewImage(item), signal);
      releaseLoaded = _imgCache.get(item.id)?.img !== loadedImg;
    }
    if (signal.aborted || _pageResourcesReleased || getSelectedPreviewItem() !== item) return;
    let overlay = mapOverlayImg;
    if (!overlay && state.settings.showMapOverlay && state.settings.showLocation &&
        item.exif && item.exif.latitude != null && item.exif.longitude != null) {
      overlay = await _fetchMapOverlayImage(item.exif.latitude, item.exif.longitude, 13, signal);
    }
    if (signal.aborted || _pageResourcesReleased || getSelectedPreviewItem() !== item) return;

    const liveCanvas = document.getElementById('livePreviewCanvas');
    const afterPixels = afterCanvas ? afterCanvas.width * afterCanvas.height : 0;
    const useFullLayout = afterPixels > 0 && afterPixels <= MAX_COMPARE_BEFORE_PIXELS;
    const maxPx = useFullLayout
      ? PREVIEW_LAYOUT_LONG_EDGE
      : Math.min(PREVIEW_LAYOUT_LONG_EDGE, Math.max(960, liveCanvas?.width || 0, liveCanvas?.height || 0));

    renderedBefore = await FrameEngine.renderFrameWhenReady(
      loadedImg,
      item.exif,
      _beforeSettings(),
      { maxPreviewPx: maxPx, mapOverlayImg: overlay, signal }
    );
    if (signal.aborted || _pageResourcesReleased || getSelectedPreviewItem() !== item) {
      renderedBefore.width = 0;
      renderedBefore.height = 0;
      return;
    }
    const currentBeforeHash = `${item.id}|${_previewSettingsHash(_beforeSettings())}`;
    if (currentBeforeHash !== beforeHash || !_isFilmCompareAvailable()) {
      renderedBefore.width = 0;
      renderedBefore.height = 0;
      return;
    }
    _releaseCompareCanvas(_compareCache.beforeCanvas, _compareCache.ownsBeforeCanvas);
    _compareCache.itemId = item.id;
    _compareCache.beforeHash = beforeHash;
    _compareCache.beforeCanvas = renderedBefore;
    _compareCache.ownsBeforeCanvas = true;
    renderedBefore = null;
    if (_isCompareActive()) _applyComparePreviewState();
  } catch (error) {
    if (error?.name !== 'AbortError') {
      // Compare prewarm is opportunistic; never surface an error over a working preview.
    }
  } finally {
    if (renderedBefore) {
      renderedBefore.width = 0;
      renderedBefore.height = 0;
    }
    if (releaseLoaded && loadedImg) _releaseDecodedImageSource(loadedImg);
    if (_compareCache.prewarmController === controller) _compareCache.prewarmController = null;
  }
}

function _applyComparePreviewState() {
  const item = getSelectedPreviewItem();
  const canvas = document.getElementById('livePreviewCanvas');
  const pane = document.getElementById('dropZone');
  const emptyEl = document.getElementById('previewEmpty');
  if (!item || !canvas || !pane || !pane.classList.contains('has-preview')) return;

  const showingBefore = _isCompareActive();

  if (item.isVideo) {
    _redrawLiveVideoFrameNow();
    return;
  }

  if (_spatialPreview.on && _isSpatialItem(item)) {
    _drawSpatialWiggleFrame({ advance: false });
    return;
  }

  const beforeHash = `${item.id}|${_previewSettingsHash(_beforeSettings())}`;
  const afterHash = `${item.id}|${_previewSettingsHash()}`;

  if (showingBefore) {
    const beforeSrc = (_compareCache.itemId === item.id &&
        _compareCache.beforeHash === beforeHash &&
        _compareCache.beforeCanvas?.width > 0)
      ? _compareCache.beforeCanvas
      : _frameCache.get(beforeHash);
    if (beforeSrc && beforeSrc.width > 0 && beforeSrc.height > 0) {
      _drawCanvasSwapFast(canvas, pane, emptyEl, beforeSrc);
    } else {
      void _prewarmCompareBefore(item);
    }
    return;
  }

  const afterSrc = (_compareCache.itemId === item.id &&
      _compareCache.afterHash === afterHash &&
      _compareCache.afterCanvas?.width > 0)
    ? _compareCache.afterCanvas
    : (!_isSpatialItem(item) && item.status === 'done' && item.canvas?.width > 0)
      ? item.canvas
      : _frameCache.get(afterHash);
  if (afterSrc && afterSrc.width > 0 && afterSrc.height > 0) {
    _drawCanvasSwapFast(canvas, pane, emptyEl, afterSrc);
  } else {
    scheduleLivePreview();
  }
}

// ─── Video canvas preview loop ────────────────────────────────────────────────
let _videoPreviewFrameHandle = null;
let _videoPreviewFrameMode = null; // 'video', 'animation', or 'timeout'
let _videoPreviewFrameGeneration = 0;
let _videoPreviewItemId = null;   // ID of item currently being rendered in the loop

// ─── Location privacy consent ─────────────────────────────────────────────────
let _sessionLocationNetworkConsent = false;
const _locationConsentResolvers = new Set();
let _locationPrivacyPreviousFocus = null;
let _liveDeviceLocationRequestId = 0;
let _liveDeviceLocationItemId = null;
let _liveDeviceLocationTargetId = null;
let _liveDeviceLocationController = null;
let _resolveLiveLocationOperation = null;
let _destructiveConfirmResolver = null;
let _destructiveConfirmPreviousFocus = null;

function _syncModalBackgroundInert() {
  const modalOpen = !!document.querySelector('.map-modal.open');
  const appShell = document.querySelector('.app-shell');
  const sheetBackdrop = document.getElementById('mobileSheetBackdrop');
  if (appShell) appShell.inert = modalOpen;
  if (sheetBackdrop) sheetBackdrop.inert = modalOpen;
}

function _setModalOpen(modal, open) {
  if (!modal) return;
  if (open) _clearCompareHold();
  modal.classList.toggle('open', open);
  _syncModalBackgroundInert();
}

function _restoreModalTriggerFocus(target) {
  if (!target?.isConnected || typeof target.focus !== 'function') return;
  const restore = () => {
    if (!target.isConnected || document.querySelector('.map-modal.open')) return;
    let fallbackTarget = null;
    if (_usesMobileLayout()) {
      if (target.closest?.('#photosPanel')) {
        if (_mobileOpenSheet !== 'photos') _openMobileSheet('photos', { focus: false });
        fallbackTarget = document.getElementById('mobilePhotosBtn');
      } else if (target.closest?.('#customizePanel')) {
        if (_mobileOpenSheet !== 'more') _openMobileSheet('more', { focus: false });
        fallbackTarget = document.getElementById('mobileMoreBtn');
      } else {
        const toolSection = target.closest?.('.settings-section[data-mobile-tool]');
        if (toolSection?.dataset.mobileTool) {
          if (_mobileOpenSheet) _closeMobileSheet({ restoreFocus: false });
          _setMobileTool(toolSection.dataset.mobileTool);
          fallbackTarget = document.querySelector(`#mobileToolStrip .mobile-tool-btn[data-tool="${toolSection.dataset.mobileTool}"]`);
        }
      }
    }
    target.focus();
    if (document.activeElement !== target && fallbackTarget?.getClientRects().length) fallbackTarget.focus();
  };
  restore();
  if (document.activeElement !== target) requestAnimationFrame(restore);
}

function _openLocationPrivacyModal() {
  _locationPrivacyPreviousFocus = document.activeElement;
  _setModalOpen(document.getElementById('locationPrivacyModal'), true);
  document.getElementById('locationPrivacyOnceBtn')?.focus();
}

function _closeLocationPrivacyModal({ restoreFocus = true } = {}) {
  _setModalOpen(document.getElementById('locationPrivacyModal'), false);
  const previousFocus = _locationPrivacyPreviousFocus;
  _locationPrivacyPreviousFocus = null;
  if (restoreFocus) _restoreModalTriggerFocus(previousFocus);
}

function setupModalAccessibility() {
  document.addEventListener('keydown', event => {
    if (event.key !== 'Tab') return;
    const modal = [...document.querySelectorAll('.map-modal.open')].at(-1);
    if (!modal) return;
    const focusable = [...modal.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )].filter(element => (
      element.getClientRects().length > 0 && !element.inert && !element.closest('[inert]')
    ));
    if (!focusable.length) {
      event.preventDefault();
      modal.tabIndex = -1;
      modal.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!modal.contains(document.activeElement)) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
}

function _finishDestructiveConfirmation(confirmed) {
  const modal = document.getElementById('destructiveConfirmModal');
  _setModalOpen(modal, false);
  const resolve = _destructiveConfirmResolver;
  const previousFocus = _destructiveConfirmPreviousFocus;
  _destructiveConfirmResolver = null;
  _destructiveConfirmPreviousFocus = null;
  if (!confirmed) _restoreModalTriggerFocus(previousFocus);
  if (resolve) resolve(confirmed);
}

function requestDestructiveConfirmation({ clearAll = false, filename = '' } = {}) {
  const modal = document.getElementById('destructiveConfirmModal');
  if (!modal || _destructiveConfirmResolver) return Promise.resolve(false);
  const title = document.getElementById('destructiveConfirmTitle');
  const message = document.getElementById('destructiveConfirmMessage');
  const accept = document.getElementById('destructiveConfirmAcceptBtn');
  if (title) title.textContent = t(clearAll ? 'clearConfirmTitle' : 'deleteConfirmTitle');
  if (message) {
    message.textContent = clearAll
      ? t('confirmClearAll')
      : tf('confirmDeleteItemNamed', { name: filename || t('imagesTitle') });
  }
  if (accept) accept.textContent = t(clearAll ? 'clearConfirmAction' : 'deleteConfirmAction');
  _destructiveConfirmPreviousFocus = document.activeElement;
  _setModalOpen(modal, true);
  document.getElementById('destructiveConfirmCancelBtn')?.focus();
  return new Promise(resolve => { _destructiveConfirmResolver = resolve; });
}

function setupDestructiveConfirmation() {
  const modal = document.getElementById('destructiveConfirmModal');
  document.getElementById('destructiveConfirmCancelBtn')?.addEventListener('click', () => _finishDestructiveConfirmation(false));
  document.getElementById('destructiveConfirmAcceptBtn')?.addEventListener('click', () => _finishDestructiveConfirmation(true));
  modal?.addEventListener('click', event => {
    if (event.target === modal) _finishDestructiveConfirmation(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && modal?.classList.contains('open')) {
      event.preventDefault();
      _finishDestructiveConfirmation(false);
    }
  });
}

function setupMapModalActions() {
  document.getElementById('getDeviceLocationBtn')?.addEventListener('click', getLiveDeviceLocation);
  document.getElementById('openMapPickerBtn')?.addEventListener('click', openMapPicker);
  document.getElementById('mapPickerCloseBtn')?.addEventListener('click', closeMapPicker);
  document.getElementById('confirmMapLocationBtn')?.addEventListener('click', confirmMapLocation);
  document.getElementById('selectMapCenterBtn')?.addEventListener('click', () => {
    if (_mapPickerMap) _selectMapCoordinates(_mapPickerMap.getCenter());
  });
  document.getElementById('mapPickerModal')?.addEventListener('click', event => {
    if (event.target === event.currentTarget) closeMapPicker();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.getElementById('mapPickerModal')?.classList.contains('open')) {
      event.preventDefault();
      closeMapPicker();
    }
  });
}

function setupAccessibleFormNames() {
  document.querySelectorAll('input, select, textarea').forEach(control => {
    const generatedName = control.dataset.generatedAccessibleName === 'true';
    if (control.getAttribute('aria-labelledby') || (control.getAttribute('aria-label') && !generatedName)) return;
    const wrappingLabel = control.closest('label');
    if (wrappingLabel) {
      const wrappingText = wrappingLabel.textContent?.trim();
      if (wrappingText) return;
      if (wrappingLabel.title) {
        control.setAttribute('aria-label', wrappingLabel.title);
        control.dataset.generatedAccessibleName = 'true';
        return;
      }
    }
    if (control.id && document.querySelector(`label[for="${control.id}"]`)) return;
    const scope = control.closest('.setting-row, .customize-row, .preview-exif-grid, .video-volume-wrap, .preview-video-bar');
    const visibleLabel = scope?.querySelector('.setting-label, .customize-row-label, label[data-i18n]');
    const text = visibleLabel?.textContent?.trim();
    control.setAttribute('aria-label', text || control.title || control.id || t('appTitleMain'));
    control.dataset.generatedAccessibleName = 'true';
  });
}

function _cancelLocationNetworkRequests() {
  for (const controller of _locationFetchControllers) controller.abort();
  _locationFetchControllers.clear();
  _cancelLocationOperations();
}

async function _fetchLocationJson(url, options = {}, controller = new AbortController()) {
  if (!hasLocationNetworkConsent() || controller.signal.aborted) return null;
  _locationFetchControllers.add(controller);
  const timeoutId = setTimeout(() => controller.abort(), LOCATION_FETCH_GUARD_MS);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    if (!response.ok || controller.signal.aborted || !hasLocationNetworkConsent()) return null;
    const data = await response.json();
    if (controller.signal.aborted || !hasLocationNetworkConsent()) return null;
    return data;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
    _locationFetchControllers.delete(controller);
  }
}

function hasLocationNetworkConsent() {
  return _sessionLocationNetworkConsent || loadPrefs().locationNetworkConsent === 'always';
}

function updateLocationPrivacyStatus() {
  const status = document.getElementById('locationPrivacyStatus');
  if (!status) return;
  const always = loadPrefs().locationNetworkConsent === 'always';
  status.textContent = t(always ? 'privacyAccessAlways' : (_sessionLocationNetworkConsent ? 'privacyAccessSession' : 'privacyAccessOff'));
  const usageStatus = document.getElementById('mapboxUsageStatus');
  const config = window.INSTAFRAME_CONFIG?.mapbox;
  if (usageStatus && config) {
    const usage = _getMapboxUsage();
    usageStatus.textContent = tf('mapboxUsageStatus', {
      day: usage.dayCount,
      dayLimit: config.dailyRequestLimitPerDevice,
      month: usage.monthCount,
      monthLimit: config.monthlyRequestLimitPerDevice,
    });
  }
  const tokenStatus = document.getElementById('mapboxTokenStatus');
  if (tokenStatus) {
    const tokenSource = _getConfiguredMapboxToken()?.source;
    const statusKey = tokenSource === 'user'
      ? 'mapboxTokenConfigured'
      : tokenSource === 'site'
        ? 'mapboxSiteTokenConfigured'
        : 'mapboxTokenNotConfigured';
    tokenStatus.setAttribute('data-i18n', statusKey);
    tokenStatus.textContent = t(statusKey);
  }
}

function _finishLocationConsent(allowed, persist = false) {
  _sessionLocationNetworkConsent = !!allowed;
  const prefs = loadPrefs();
  if (allowed && persist) prefs.locationNetworkConsent = 'always';
  else if (!allowed) {
    delete prefs.locationNetworkConsent;
    const mapToggle = document.getElementById('showMapOverlay');
    if (mapToggle) mapToggle.checked = false;
    state.settings.showMapOverlay = false;
    _cancelLocationNetworkRequests();
    _releaseMapPickerResources();
    _cancelMapImageLoads();
    _clearMapImageCache();
    saveSettings();
    scheduleLivePreview();
  }
  savePrefs(prefs);
  _closeLocationPrivacyModal();
  updateLocationPrivacyStatus();
  const resolvers = [..._locationConsentResolvers];
  _locationConsentResolvers.clear();
  resolvers.forEach(resolve => resolve(!!allowed));
}

function _cancelLocationConsent({ restoreFocus = true } = {}) {
  _closeLocationPrivacyModal({ restoreFocus });
  const resolvers = [..._locationConsentResolvers];
  _locationConsentResolvers.clear();
  resolvers.forEach(resolve => resolve(false));
}

function requestLocationNetworkConsent() {
  if (hasLocationNetworkConsent()) return Promise.resolve(true);
  const modal = document.getElementById('locationPrivacyModal');
  if (!modal) return Promise.resolve(false);
  if (!modal.classList.contains('open')) _openLocationPrivacyModal();
  return new Promise(resolve => { _locationConsentResolvers.add(resolve); });
}

function openLocationPrivacyManager() {
  _openLocationPrivacyModal();
  updateLocationPrivacyStatus();
}

function setupLocationPrivacy() {
  document.getElementById('manageLocationPrivacyBtn')?.addEventListener('click', openLocationPrivacyManager);
  document.getElementById('locationPrivacyOnceBtn')?.addEventListener('click', () => _finishLocationConsent(true, false));
  document.getElementById('locationPrivacyAlwaysBtn')?.addEventListener('click', () => _finishLocationConsent(true, true));
  document.getElementById('locationPrivacyRevokeBtn')?.addEventListener('click', () => _finishLocationConsent(false));
  document.getElementById('locationPrivacyCancelBtn')?.addEventListener('click', _cancelLocationConsent);
  document.getElementById('locationPrivacyCloseBtn')?.addEventListener('click', _cancelLocationConsent);
  const modal = document.getElementById('locationPrivacyModal');
  modal?.addEventListener('click', event => {
    if (event.target === modal) _cancelLocationConsent();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && modal?.classList.contains('open')) {
      event.preventDefault();
      _cancelLocationConsent();
    }
  });
  document.addEventListener('instaframe:languagechange', updateLocationPrivacyStatus);

  const tokenInput = document.getElementById('mapboxTokenInput');
  if (tokenInput) tokenInput.value = loadPrefs().mapboxPublicToken || '';
  tokenInput?.addEventListener('change', () => {
    const value = tokenInput.value.trim();
    if (value && !_isValidMapboxPublicToken(value)) {
      showToast(t('msgMapboxTokenInvalid'), 'warn');
      tokenInput.value = loadPrefs().mapboxPublicToken || '';
      return;
    }
    const prefs = loadPrefs();
    if (value) prefs.mapboxPublicToken = value;
    else {
      delete prefs.mapboxPublicToken;
      const mapToggle = document.getElementById('showMapOverlay');
      if (mapToggle) mapToggle.checked = false;
      state.settings.showMapOverlay = false;
      saveSettings();
      scheduleLivePreview();
    }
    savePrefs(prefs);
    _mapboxUnavailableNotified = false;
    _cancelMapImageLoads();
    _clearMapImageCache();
    updateLocationPrivacyStatus();
    showToast(t(value ? 'msgMapboxTokenSaved' : 'msgMapboxTokenCleared'), 'success');
  });
  document.getElementById('clearMapboxTokenBtn')?.addEventListener('click', () => {
    if (tokenInput) {
      tokenInput.value = '';
      tokenInput.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });
  updateLocationPrivacyStatus();
}

// ─── Mapbox token & client-side usage guard ───────────────────────────────────
const MAPBOX_USAGE_KEY = 'instaframe_mb_usage_v2';
let _mapboxUnavailableNotified = false;

function _isValidMapboxPublicToken(token) {
  return /^pk\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(String(token || '').trim());
}

function _getConfiguredMapboxToken() {
  const config = window.INSTAFRAME_CONFIG?.mapbox;
  const userToken = loadPrefs().mapboxPublicToken;
  if (_isValidMapboxPublicToken(userToken)) {
    return { token: userToken.trim(), source: 'user' };
  }
  const siteToken = config?.publicToken;
  if (!_isValidMapboxPublicToken(siteToken)) return null;
  const origin = window.location.protocol === 'file:' ? 'file://' : window.location.origin;
  if (!InstaFrameCore.isAllowedOrigin(origin, config.allowedOrigins)) return null;
  return { token: siteToken.trim(), source: 'site' };
}

function _getMapboxUsage() {
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const month = day.slice(0, 7);
  try {
    const saved = JSON.parse(localStorage.getItem(MAPBOX_USAGE_KEY) || '{}');
    return {
      day,
      month,
      dayCount: saved.day === day ? Number(saved.dayCount) || 0 : 0,
      monthCount: saved.month === month ? Number(saved.monthCount) || 0 : 0,
    };
  } catch {
    return { day, month, dayCount: 0, monthCount: 0 };
  }
}

function _trackMapboxRequest() {
  try {
    const usage = _getMapboxUsage();
    usage.dayCount += 1;
    usage.monthCount += 1;
    localStorage.setItem(MAPBOX_USAGE_KEY, JSON.stringify(usage));
    updateLocationPrivacyStatus();
  } catch {}
}

function getMapboxToken() {
  if (!hasLocationNetworkConsent()) return null;
  const config = window.INSTAFRAME_CONFIG?.mapbox;
  const configured = _getConfiguredMapboxToken();
  if (!configured) return null;
  const usage = _getMapboxUsage();
  if (usage.dayCount >= config.dailyRequestLimitPerDevice || usage.monthCount >= config.monthlyRequestLimitPerDevice) return null;
  return configured.token;
}

function _cancelMapImageLoads() {
  for (const cancel of [..._mapImgLoadCancels]) cancel();
  _mapImgLoadCancels.clear();
}

function _releaseMapImageSource(img) {
  if (!img) return;
  if (img instanceof HTMLCanvasElement) {
    img.width = 0;
    img.height = 0;
    return;
  }
  img.onload = null;
  img.onerror = null;
  img.removeAttribute('src');
}

function _deleteMapImageCacheEntry(key) {
  const img = _mapImgCache.get(key);
  _releaseMapImageSource(img);
  _mapImgCache.delete(key);
}

function _clearMapImageCache() {
  for (const img of _mapImgCache.values()) _releaseMapImageSource(img);
  _mapImgCache.clear();
}

// ─── Map overlay ──────────────────────────────────────────────────────────────
// Without a Mapbox token the overlay is composed from OpenStreetMap tiles. The
// picture covers the same area as a 400 px wide map at zoom 13, at 2× density.
const OSM_TILE_ORIGIN = 'https://tile.openstreetmap.org';
const OSM_TILE_SIZE = 256;
const MAP_OVERLAY_WIDTH = 800;
const MAP_OVERLAY_HEIGHT = 560;

function _cacheMapOverlay(key, image) {
  const cached = _mapImgCache.get(key);
  if (cached) {
    if (cached !== image) _releaseMapImageSource(image);
    return cached;
  }
  if (_mapImgCache.size >= 12) _deleteMapImageCacheEntry(_mapImgCache.keys().next().value);
  _mapImgCache.set(key, image);
  return image;
}

function _loadMapTile(url, signal) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    let timeoutId = null;
    const finish = (value, error = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', abort);
      _mapImgLoadCancels.delete(abort);
      img.onload = null;
      img.onerror = null;
      if (error) {
        img.removeAttribute('src');
        reject(error);
      } else {
        if (!value) img.removeAttribute('src');
        resolve(value);
      }
    };
    const abort = () => finish(null, new DOMException('Export cancelled', 'AbortError'));
    _mapImgLoadCancels.add(abort);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    timeoutId = setTimeout(() => finish(null), MAP_IMAGE_LOAD_GUARD_MS);
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    try { img.src = url; }
    catch { finish(null); }
  });
}

/** Draw a monochrome OpenStreetMap excerpt centred on lat/lon, with a pin and attribution. */
async function _composeOpenStreetMapOverlay(lat, lon, zoom, signal) {
  const z = zoom + 1;
  const tilesPerSide = 2 ** z;
  const worldSize = tilesPerSide * OSM_TILE_SIZE;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const latRad = clampedLat * Math.PI / 180;
  const centerX = ((lon + 180) / 360) * worldSize;
  const centerY = (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * worldSize;
  const left = centerX - MAP_OVERLAY_WIDTH / 2;
  const top = centerY - MAP_OVERLAY_HEIGHT / 2;
  const tiles = [];
  for (let ty = Math.floor(top / OSM_TILE_SIZE); ty * OSM_TILE_SIZE < top + MAP_OVERLAY_HEIGHT; ty += 1) {
    if (ty < 0 || ty >= tilesPerSide) continue;
    for (let tx = Math.floor(left / OSM_TILE_SIZE); tx * OSM_TILE_SIZE < left + MAP_OVERLAY_WIDTH; tx += 1) {
      const wrappedX = ((tx % tilesPerSide) + tilesPerSide) % tilesPerSide;
      tiles.push({ tx, ty, url: `${OSM_TILE_ORIGIN}/${z}/${wrappedX}/${ty}.png` });
    }
  }
  const images = await Promise.all(tiles.map(tile => _loadMapTile(tile.url, signal)));
  try {
    if (!images.some(Boolean)) return null;
    const canvas = document.createElement('canvas');
    canvas.width = MAP_OVERLAY_WIDTH;
    canvas.height = MAP_OVERLAY_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ebebeb';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // A quiet grey map reads as part of the print rather than a screenshot.
    ctx.filter = 'grayscale(1) contrast(1.04) brightness(1.04)';
    tiles.forEach((tile, index) => {
      const image = images[index];
      if (image) ctx.drawImage(image, Math.round(tile.tx * OSM_TILE_SIZE - left), Math.round(tile.ty * OSM_TILE_SIZE - top));
    });
    ctx.filter = 'none';

    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    ctx.fillStyle = 'rgba(17, 17, 17, 0.14)';
    ctx.beginPath();
    ctx.arc(cx, cy, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#111111';
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.fill();

    const credit = '© OpenStreetMap contributors';
    ctx.font = '500 15px system-ui, -apple-system, "Segoe UI", sans-serif';
    const creditW = ctx.measureText(credit).width;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
    ctx.fillRect(canvas.width - creditW - 16, canvas.height - 26, creditW + 16, 26);
    ctx.fillStyle = '#333333';
    ctx.textBaseline = 'middle';
    ctx.fillText(credit, canvas.width - creditW - 8, canvas.height - 13);
    return canvas;
  } finally {
    images.forEach(image => image?.removeAttribute('src'));
  }
}

/** Return the map overlay picture for lat/lon (Mapbox when configured, otherwise OpenStreetMap). */
async function _fetchMapOverlayImage(lat, lon, zoom = 13, signal = null) {
  if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
  if (!hasLocationNetworkConsent()) return null;
  const token = getMapboxToken();
  const key = `${token ? 'mapbox' : 'osm'},${lat.toFixed(4)},${lon.toFixed(4)},${zoom}`;
  if (_mapImgCache.has(key)) return _mapImgCache.get(key);
  if (!token) {
    const composed = await _composeOpenStreetMapOverlay(lat, lon, zoom, signal);
    if (!composed) {
      if (!_mapboxUnavailableNotified) {
        _mapboxUnavailableNotified = true;
        showToast(t('msgMapOverlayUnavailable'), 'warn');
      }
      return null;
    }
    return _cacheMapOverlay(key, composed);
  }
  const url = `https://api.mapbox.com/styles/v1/mapbox/light-v11/static/${lon.toFixed(5)},${lat.toFixed(5)},${zoom}/400x280@2x?access_token=${token}`;
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    let timeoutId = null;
    const cleanup = () => {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', abort);
      _mapImgLoadCancels.delete(abort);
      img.onload = null;
      img.onerror = null;
    };
    const finish = value => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const abort = () => {
      if (settled) return;
      settled = true;
      img.removeAttribute('src');
      cleanup();
      reject(new DOMException('Export cancelled', 'AbortError'));
    };
    _mapImgLoadCancels.add(abort);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    timeoutId = setTimeout(() => {
      img.removeAttribute('src');
      finish(null);
    }, MAP_IMAGE_LOAD_GUARD_MS);
    img.crossOrigin = 'anonymous';
    img.onload  = () => finish(_cacheMapOverlay(key, img));
    img.onerror = () => {
      img.removeAttribute('src');
      finish(null);
    };
    try {
      img.src = url;
      // Count started requests, including failures and timeouts. A success-only
      // counter would let repeated billable failures bypass the local guard.
      _trackMapboxRequest();
    }
    catch {
      img.removeAttribute('src');
      finish(null);
    }
  });
}

// ImageItem schema:
// {
//   id: number,
//   file: File,
//   exif: { make, model, lensModel, focalLength, fNumber, exposureTime, iso },
//   canvas: HTMLCanvasElement | null,
//   status: 'pending' | 'processing' | 'done' | 'error',
//   errorMsg: string | null,
//   errorKey: string | null,
//   errorValues: object | null,
// }

// ─── HEIF / HEIC photos ───────────────────────────────────────────────────────
// Most browsers cannot decode HEIC. A self-hosted libheif build converts each
// HEIC once into a high-quality JPEG stand-in that every existing decode path
// can read; the original File stays the item's source for EXIF and export.
// Spatial photos keep both eyes of their stereo pair.
const HEIF_SURROGATE_QUALITY = 0.97;
const HEIF_DECODE_GUARD_MS = 90_000;
let _heifWorker = null;
let _heifRequestId = 0;
const _heifRequests = new Map();
let _heifConversionTail = Promise.resolve();

function _isHeifCandidate(file) {
  return /^image\/hei[cf]/i.test(file?.type || '') || /\.(heic|heif|hif)$/i.test(file?.name || '');
}

function _heifDecodeError(message, code = 'IMAGE_DECODE_FAILED') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function _resetHeifWorker(reason) {
  _heifWorker?.terminate();
  _heifWorker = null;
  for (const request of _heifRequests.values()) request.reject(reason);
  _heifRequests.clear();
}

function _getHeifWorker() {
  if (_heifWorker) return _heifWorker;
  const worker = new Worker(_versionedAssetUrl('js/heif-worker.js'));
  worker.onmessage = event => {
    const request = _heifRequests.get(event.data?.requestId);
    if (!request) return;
    _heifRequests.delete(event.data.requestId);
    if (event.data.ok) request.resolve(event.data);
    else request.reject(_heifDecodeError(event.data.message, event.data.code || 'IMAGE_DECODE_FAILED'));
  };
  worker.onerror = event => {
    event.preventDefault?.();
    _resetHeifWorker(_heifDecodeError('HEIF decoder stopped unexpectedly'));
  };
  _heifWorker = worker;
  return worker;
}

/** Decode HEIF items to RGBA in the worker. */
function _decodeHeifItems(bytes, itemIds, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Image load cancelled', 'AbortError'));
      return;
    }
    const requestId = ++_heifRequestId;
    let timeoutId = null;
    const settle = (callback, value) => {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', abort);
      _heifRequests.delete(requestId);
      callback(value);
    };
    const abort = () => settle(reject, new DOMException('Image load cancelled', 'AbortError'));
    _heifRequests.set(requestId, {
      resolve: value => settle(resolve, value),
      reject: error => settle(reject, error),
    });
    signal?.addEventListener('abort', abort, { once: true });
    // A decode that never answers would hold the queue; restart the worker.
    timeoutId = setTimeout(() => {
      _resetHeifWorker(_heifDecodeError('HEIF decode timed out', 'IMAGE_DECODE_TIMEOUT'));
    }, HEIF_DECODE_GUARD_MS);
    try {
      _getHeifWorker().postMessage({
        requestId,
        scriptUrl: new URL(_versionedAssetUrl('vendor/libheif/libheif.js'), document.baseURI).href,
        wasmUrl: new URL(_versionedAssetUrl('vendor/libheif/libheif.wasm'), document.baseURI).href,
        bytes: bytes.buffer,
        itemIds,
        maxPixels: MAX_SOURCE_IMAGE_PIXELS,
      }, [bytes.buffer]);
    } catch (error) {
      settle(reject, error);
    }
  });
}

/** Encode decoded RGBA pixels (sRGB or Display P3) as an sRGB JPEG Blob. */
async function _heifPixelsToJpeg(image, colorSpace, signal) {
  const canvas = document.createElement('canvas');
  try {
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas rendering is unavailable');
    const pixels = new Uint8ClampedArray(image.buffer);
    let imageData;
    // P3 pixels are converted to the canvas's sRGB by putImageData.
    try { imageData = new ImageData(pixels, image.width, image.height, { colorSpace }); }
    catch { imageData = new ImageData(pixels, image.width, image.height); }
    context.putImageData(imageData, 0, 0);
    return await FrameEngine.canvasToBlob(canvas, { format: 'jpeg', quality: HEIF_SURROGATE_QUALITY, signal });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function _convertHeifItem(item, signal) {
  const file = item.file;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (signal?.aborted) throw new DOMException('Image load cancelled', 'AbortError');
  const parsed = InstaFrameHeif.parseHeif(bytes);
  if (!parsed) throw _heifDecodeError('Not a HEIF still image');
  let pair = InstaFrameHeif.stereoPair(parsed);
  const primaryId = parsed.primaryId;
  const primaryIds = primaryId != null ? [primaryId] : [];
  const itemIds = pair ? [pair.left, pair.right] : primaryIds;
  const colorSpaces = new Map([...itemIds, ...primaryIds].map(id => [id, InstaFrameHeif.itemColorSpace(parsed, id)]));
  // The worker takes ownership of the bytes it is sent, so pass a copy when a
  // stereo decode may need a second, primary-only attempt.
  let result;
  try {
    result = await _decodeHeifItems(pair ? bytes.slice() : bytes, itemIds, signal);
  } catch (error) {
    if (!pair || error?.name === 'AbortError' || error?.code === 'MEDIA_RESOURCE_LIMIT') throw error;
    // An unexpected stereo layout still opens as an ordinary photo.
    pair = null;
    result = await _decodeHeifItems(bytes, primaryIds, signal);
  }
  const toFile = (blob, suffix = '') => new File([blob], `${file.name}${suffix}`, {
    type: 'image/jpeg', lastModified: file.lastModified,
  });
  const files = [];
  for (const image of result.images) {
    if (signal?.aborted) throw new DOMException('Image load cancelled', 'AbortError');
    const colorSpace = colorSpaces.get(image.itemId) || 'srgb';
    files.push({ itemId: image.itemId, file: toFile(await _heifPixelsToJpeg(image, colorSpace, signal), files.length ? '#right' : '') });
    image.buffer = null;
  }
  if (pair && files.length === 2) {
    const [left, right] = files;
    return {
      decodeFile: primaryId === pair.right ? right.file : left.file,
      stereo: { left: left.file, right: right.file, pair },
    };
  }
  if (!files.length) throw _heifDecodeError('HEIF file has no decodable image');
  return { decodeFile: files[0].file, stereo: null };
}

/** Start (once) the HEIC conversion for an item; conversions run one at a time. */
function _ensureHeifConversion(item) {
  if (!item?.heif) return Promise.resolve(item?.file || null);
  if (item.decodeFile) return Promise.resolve(item.decodeFile);
  if (!item.heifConversion) {
    const controller = new AbortController();
    item.heifConversionController = controller;
    const run = _heifConversionTail.then(async () => {
      if (!state.items.includes(item)) throw new DOMException('Image load cancelled', 'AbortError');
      const result = await _convertHeifItem(item, controller.signal);
      item.decodeFile = result.decodeFile;
      item.stereo = result.stereo;
      if (item.stereo) {
        _markSpatialCard(item);
        _syncSpatialExportControls();
        _syncSpatialPreviewControl();
      }
      return item.decodeFile;
    });
    item.heifConversion = run.catch(error => {
      item.heifConversion = null;
      throw error;
    }).finally(() => {
      if (item.heifConversionController === controller) item.heifConversionController = null;
    });
    _heifConversionTail = run.catch(() => {});
  }
  return item.heifConversion;
}

function _releaseHeifResources(item) {
  item?.heifConversionController?.abort();
  if (!item) return;
  item.heifConversionController = null;
  item.heifConversion = null;
  item.decodeFile = null;
  item.stereo = null;
}

/** The Blob that browser image decoders should read for a photo item. */
async function _photoDecodeFile(item, signal = null) {
  if (!item.heif) return item.file;
  if (item.decodeFile) return item.decodeFile;
  return _waitForAbortablePromise(_ensureHeifConversion(item), signal, 'Image load cancelled');
}

function _markSpatialCard(item) {
  const preview = document.getElementById(`preview-${item.id}`);
  if (!preview || preview.querySelector('.spatial-badge')) return;
  const badge = document.createElement('span');
  badge.className = 'spatial-badge';
  badge.setAttribute('data-i18n', 'spatialBadge');
  badge.textContent = t('spatialBadge');
  preview.appendChild(badge);
}

// ─── Spatial photos (stereo pairs) ────────────────────────────────────────────
// Each eye is framed separately. The photo sits behind the frame's window: it
// is shifted apart between the eyes by its own nearest disparity plus the
// chosen depth, so the frame and caption appear in front of the picture.
const SPATIAL_WIGGLE_MS = 140;
const SPATIAL_MAX_EYE_SHIFT = 0.06;
const SPATIAL_MODES = ['heic', 'sbs', '2d'];
const _spatialPreview = {
  on: false,
  itemId: null,
  key: '',
  eyes: null,
  beforeKey: '',
  beforeEyes: null,
  beforeController: null,
  timer: null,
  phase: 0,
  controller: null,
};
let _spatialHeicSupportPromise = null;
let _spatialHeicSupported = null;

function _isSpatialItem(item) {
  return !!(item && !item.isVideo && item.stereo);
}

function _spatialEyeShift(item) {
  if (state.settings.frameBackground === 'none') return 0;
  const near = Math.max(-0.05, Math.min(0.1, Number(item?.stereoDisparity?.near) || 0));
  const depth = Math.max(0, Math.min(5, Number(state.settings.spatialDepth) || 0)) / 100;
  return Math.max(0, Math.min(SPATIAL_MAX_EYE_SHIFT, (near + depth) / 2));
}

function _hevcCodecFor(width, height) {
  // Level 5.1 covers up to 8.9 megapixels; 6.1 covers spatial frames beyond it.
  return width * height <= 8_912_896 ? 'hvc1.1.6.L153.B0' : 'hvc1.1.6.L183.B0';
}

/** Whether this browser can encode HEVC stills (needed for spatial HEIC). */
function _detectSpatialHeicSupport() {
  if (!_spatialHeicSupportPromise) {
    _spatialHeicSupportPromise = (async () => {
      if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') return false;
      try {
        const result = await VideoEncoder.isConfigSupported({
          codec: _hevcCodecFor(2560, 2560), width: 2560, height: 2560,
          bitrate: 40_000_000, framerate: 1, hevc: { format: 'hevc' },
        });
        return !!result?.supported;
      } catch {
        return false;
      }
    })().then(supported => {
      _spatialHeicSupported = supported;
      _syncSpatialExportControls();
      return supported;
    });
  }
  return _spatialHeicSupportPromise;
}

function _effectiveSpatialMode() {
  const requested = SPATIAL_MODES.includes(state.settings.exportSpatialMode) ? state.settings.exportSpatialMode : 'heic';
  if (requested === 'heic' && _spatialHeicSupported !== true) return '2d';
  return requested;
}

async function _loadStereoSources(item, signal) {
  const results = await Promise.allSettled([
    FrameEngine.loadImage(item.stereo.left, { signal }),
    FrameEngine.loadImage(item.stereo.right, { signal }),
  ]);
  const failed = results.find(result => result.status === 'rejected');
  if (failed) {
    results.forEach(result => result.value?.removeAttribute('src'));
    throw failed.reason;
  }
  const [left, right] = results.map(result => result.value);
  if (!item.stereoDisparity && state.settings.frameBackground !== 'none') {
    item.stereoDisparity = FrameEngine.estimateStereoDisparity(left, right) || { near: 0, far: 0, samples: 0 };
  }
  return { left, right };
}

/** Render both framed eyes. Returns canvases plus where the photo was placed. */
async function _renderStereoEyes(item, { maxPreviewPx = null, signal = null, settings = state.settings } = {}) {
  await _photoDecodeFile(item, signal);
  if (!_isSpatialItem(item)) throw new Error('Not a spatial photo');
  const sources = await _loadStereoSources(item, signal);
  let left = null;
  try {
    const shift = _spatialEyeShift(item);
    let mapOverlayImg = null;
    if (settings.showMapOverlay && settings.showLocation &&
        item.exif && item.exif.latitude != null && item.exif.longitude != null) {
      mapOverlayImg = await _fetchMapOverlayImage(item.exif.latitude, item.exif.longitude, 13, signal);
    }
    const options = { maxPreviewPx, mapOverlayImg, signal };
    left = await FrameEngine.renderFrameWhenReady(sources.left, item.exif, settings, { ...options, eyeShift: -shift });
    const right = await FrameEngine.renderFrameWhenReady(sources.right, item.exif, settings, { ...options, eyeShift: shift });
    return {
      left,
      right,
      shift,
      sourceWidth: sources.left.naturalWidth,
      sourceHeight: sources.left.naturalHeight,
    };
  } catch (error) {
    if (left) { left.width = 0; left.height = 0; }
    throw error;
  } finally {
    if (typeof FilmLook !== 'undefined') {
      FilmLook.invalidateSource(sources.left);
      FilmLook.invalidateSource(sources.right);
    }
    sources.left.removeAttribute('src');
    sources.right.removeAttribute('src');
  }
}

function _releaseStereoEyes(eyes) {
  if (!eyes) return;
  for (const canvas of [eyes.left, eyes.right]) {
    if (canvas) { canvas.width = 0; canvas.height = 0; }
  }
}

// ── 3D preview: alternate the eyes ("wiggle") so depth reads on any screen ──
function _stopSpatialWiggle({ release = false } = {}) {
  clearInterval(_spatialPreview.timer);
  _spatialPreview.timer = null;
  _spatialPreview.controller?.abort();
  _spatialPreview.controller = null;
  _spatialPreview.beforeController?.abort();
  _spatialPreview.beforeController = null;
  if (release) {
    _releaseStereoEyes(_spatialPreview.eyes);
    _spatialPreview.eyes = null;
    _spatialPreview.key = '';
    _releaseStereoEyes(_spatialPreview.beforeEyes);
    _spatialPreview.beforeEyes = null;
    _spatialPreview.beforeKey = '';
  }
}

function _syncSpatialPreviewControl() {
  const button = document.getElementById('spatialPreviewBtn');
  const item = getSelectedPreviewItem();
  const available = _isSpatialItem(item);
  if (button) {
    button.hidden = !available;
    button.setAttribute('aria-pressed', String(available && _spatialPreview.on));
  }
  if (!available) _stopSpatialWiggle({ release: true });
}

function _drawSpatialWiggleFrame({ advance = true } = {}) {
  const item = getSelectedPreviewItem();
  const eyes = (_isCompareActive() && _spatialPreview.beforeEyes)
    ? _spatialPreview.beforeEyes
    : _spatialPreview.eyes;
  if (!_spatialPreview.on || !eyes || item?.id !== _spatialPreview.itemId || document.hidden) return;
  if (advance) _spatialPreview.phase ^= 1;
  const eye = _spatialPreview.phase ? eyes.right : eyes.left;
  const canvas = document.getElementById('livePreviewCanvas');
  const pane = document.getElementById('dropZone');
  if (!canvas || !pane || !eye?.width) return;
  const sameComposition = canvas.width > 0 && canvas.style.display === 'block' &&
    canvas.dataset.compositionWidth === String(eye.width) &&
    canvas.dataset.compositionHeight === String(eye.height);
  try {
    if (sameComposition) {
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(eye, 0, 0, canvas.width, canvas.height);
    } else {
      _drawFrameToCanvas(canvas, pane, document.getElementById('previewEmpty'), eye);
      applyPreviewTransform();
    }
  } catch {
    _stopSpatialWiggle();
  }
}

async function _prewarmSpatialBeforeEyes(item) {
  if (!_spatialPreview.on || !_isSpatialItem(item) || !_isFilmCompareAvailable()) return;
  const beforeSettings = _beforeSettings();
  const beforeKey = `${item.id}|${_previewSettingsHash(beforeSettings)}|${state.settings.spatialDepth}`;
  if (_spatialPreview.beforeKey === beforeKey && _spatialPreview.beforeEyes) return;
  _spatialPreview.beforeController?.abort();
  const controller = new AbortController();
  _spatialPreview.beforeController = controller;
  let beforeEyes = null;
  try {
    beforeEyes = await _renderStereoEyes(item, {
      maxPreviewPx: PREVIEW_LAYOUT_LONG_EDGE,
      signal: controller.signal,
      settings: beforeSettings,
    });
    if (controller.signal.aborted || getSelectedPreviewItem() !== item || !_spatialPreview.on) {
      _releaseStereoEyes(beforeEyes);
      return;
    }
    _releaseStereoEyes(_spatialPreview.beforeEyes);
    _spatialPreview.beforeEyes = beforeEyes;
    _spatialPreview.beforeKey = beforeKey;
    beforeEyes = null;
    if (_isCompareActive()) _drawSpatialWiggleFrame({ advance: false });
  } catch (_) {
    // Optional prewarm for 3D compare
  } finally {
    if (beforeEyes) _releaseStereoEyes(beforeEyes);
    if (_spatialPreview.beforeController === controller) _spatialPreview.beforeController = null;
  }
}

async function _refreshSpatialPreview() {
  const item = getSelectedPreviewItem();
  _syncSpatialPreviewControl();
  if (!_spatialPreview.on || !_isSpatialItem(item)) {
    _stopSpatialWiggle();
    return;
  }
  const key = `${item.id}|${_previewSettingsHash()}|${state.settings.spatialDepth}`;
  if (_spatialPreview.key !== key || !_spatialPreview.eyes) {
    _spatialPreview.controller?.abort();
    const controller = new AbortController();
    _spatialPreview.controller = controller;
    let eyes;
    try {
      eyes = await _renderStereoEyes(item, { maxPreviewPx: PREVIEW_LAYOUT_LONG_EDGE, signal: controller.signal });
    } catch (error) {
      if (error?.name !== 'AbortError' && !controller.signal.aborted) showToast(t('msgSpatialPreviewFailed'), 'error');
      return;
    }
    if (controller.signal.aborted || getSelectedPreviewItem() !== item || !_spatialPreview.on) {
      _releaseStereoEyes(eyes);
      return;
    }
    _releaseStereoEyes(_spatialPreview.eyes);
    _spatialPreview.eyes = eyes;
    _spatialPreview.key = key;
    _spatialPreview.itemId = item.id;
    if (_spatialPreview.controller === controller) _spatialPreview.controller = null;
  }
  if (_isFilmCompareAvailable()) {
    void _prewarmSpatialBeforeEyes(item);
  } else {
    _spatialPreview.beforeController?.abort();
    _spatialPreview.beforeController = null;
    _releaseStereoEyes(_spatialPreview.beforeEyes);
    _spatialPreview.beforeEyes = null;
    _spatialPreview.beforeKey = '';
  }
  if (!_spatialPreview.timer) {
    _spatialPreview.timer = setInterval(_drawSpatialWiggleFrame, SPATIAL_WIGGLE_MS);
    _drawSpatialWiggleFrame();
  }
}

function toggleSpatialPreview(force) {
  _spatialPreview.on = typeof force === 'boolean' ? force : !_spatialPreview.on;
  _syncSpatialPreviewControl();
  if (_spatialPreview.on) {
    _clearLivePreviewDetail();
    void _refreshSpatialPreview();
  } else {
    _stopSpatialWiggle({ release: true });
    scheduleLivePreview();
  }
}

// ── Export ──────────────────────────────────────────────────────────────────
const NCLX_PRIMARIES = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9, smpte432: 12 };
const NCLX_TRANSFER = { bt709: 1, smpte170m: 6, linear: 8, 'iec61966-2-1': 13, pq: 16, hlg: 18 };
const NCLX_MATRIX = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 };

function _nclxBoxFor(colorSpace) {
  if (!colorSpace) return null;
  const primaries = NCLX_PRIMARIES[colorSpace.primaries];
  const transfer = NCLX_TRANSFER[colorSpace.transfer];
  const matrix = NCLX_MATRIX[colorSpace.matrix];
  if (primaries == null || transfer == null || matrix == null) return null;
  const u16 = value => [(value >> 8) & 255, value & 255];
  return InstaFrameHeif.box('colr', Uint8Array.from([
    ...'nclx'.split('').map(char => char.charCodeAt(0)),
    ...u16(primaries), ...u16(transfer), ...u16(matrix),
    colorSpace.fullRange ? 0x80 : 0,
  ]));
}

/** Encode framed eye canvases as HEVC stills with WebCodecs. */
async function _encodeHevcStills(canvases, width, height, signal) {
  const chunks = [];
  let decoderConfig = null;
  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, metadata) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push(data);
      if (metadata?.decoderConfig?.description) decoderConfig = metadata.decoderConfig;
    },
    error: error => { failure = error; },
  });
  try {
    encoder.configure({
      codec: _hevcCodecFor(width, height),
      width,
      height,
      // A still at 1 frame/s: about 0.7 bytes per pixel keeps fine texture.
      bitrate: Math.round(width * height * 0.7 * 8),
      framerate: 1,
      latencyMode: 'quality',
      hevc: { format: 'hevc' },
    });
    canvases.forEach((canvas, index) => {
      const frame = new VideoFrame(canvas, {
        timestamp: index * 1_000_000,
        visibleRect: { x: 0, y: 0, width, height },
      });
      try { encoder.encode(frame, { keyFrame: true }); }
      finally { frame.close(); }
    });
    await _waitForAbortablePromise(encoder.flush(), signal, 'Export cancelled');
    if (failure) throw failure;
    if (!decoderConfig?.description || chunks.length !== canvases.length) {
      throw new Error('HEVC encoder returned no decodable stills');
    }
    return { chunks, decoderConfig };
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
}

/** Build a spatial HEIC: two framed eyes in a stereo pair group. */
async function _encodeSpatialHeic(item, eyes, signal) {
  const width = eyes.left.width - (eyes.left.width % 2);
  const height = eyes.left.height - (eyes.left.height % 2);
  const { chunks, decoderConfig } = await _encodeHevcStills([eyes.left, eyes.right], width, height, signal);
  const description = new Uint8Array(
    decoderConfig.description instanceof ArrayBuffer
      ? decoderConfig.description
      : decoderConfig.description.buffer.slice(
        decoderConfig.description.byteOffset,
        decoderConfig.description.byteOffset + decoderConfig.description.byteLength
      )
  );
  const H = InstaFrameHeif;
  const original = H.parseHeif(new Uint8Array(await item.file.arrayBuffer()));
  const pair = item.stereo.pair;
  const hvcC = H.box('hvcC', description);
  const ispe = H.imageSizeBox(width, height);
  const pixi = H.fullBox('pixi', 0, 0, Uint8Array.of(3, 8, 8, 8));
  const colr = _nclxBoxFor(decoderConfig.colorSpace);
  // Camera parameters follow the photo into its new place inside the frame.
  const cameraBoxes = (sourceId, eyeCanvas) => {
    const boxes = [];
    const cmin = H.parseCameraIntrinsics(original && H.itemProperty(original, sourceId, 'cmin'));
    const placement = eyeCanvas.photoPlacement;
    if (cmin && placement) {
      const reframed = H.reframeCameraIntrinsics(
        cmin, eyes.sourceWidth, eyes.sourceHeight, placement.x, placement.y, width, height, placement.scale
      );
      boxes.push(H.cameraIntrinsicsBox(reframed));
    }
    const cmex = original && H.itemProperty(original, sourceId, 'cmex');
    if (cmex) boxes.push(cmex.box);
    return boxes;
  };
  const eyeItem = (id, data, sourceId, eyeCanvas) => {
    const properties = [hvcC, ispe, pixi, ...(colr ? [colr] : []), ...cameraBoxes(sourceId, eyeCanvas)];
    return { id, type: 'hvc1', data, properties, essential: properties.map((_, index) => index === 0) };
  };
  const items = [
    eyeItem(1, chunks[0], pair.left, eyes.left),
    eyeItem(2, chunks[1], pair.right, eyes.right),
  ];
  const references = [];
  const exifId = original && [...original.items.values()].find(entry => entry.type === 'Exif')?.id;
  const exifData = exifId != null ? H.readItemData(original, exifId) : null;
  if (exifData?.length) {
    items.push({ id: 3, type: 'Exif', data: exifData, properties: [], hidden: true });
    references.push({ type: 'cdsc', from: 3, to: [1] });
  }
  const bytes = H.buildHeif({
    primaryId: 1,
    items,
    references,
    groups: [{ type: 'ster', groupId: 4, entityIds: [1, 2] }],
  });
  return new Blob([bytes], { type: 'image/heic' });
}

/** Left and right eyes side by side in one picture (cross-platform stereo). */
async function _encodeSideBySide(eyes, opts, signal) {
  const canvas = document.createElement('canvas');
  try {
    canvas.width = eyes.left.width * 2;
    canvas.height = eyes.left.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas rendering is unavailable');
    ctx.drawImage(eyes.left, 0, 0);
    ctx.drawImage(eyes.right, eyes.left.width, 0);
    return await FrameEngine.canvasToBlob(canvas, { ...opts, signal });
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Encode one photo item for download. Spatial photos keep their stereo pair
 * as a spatial HEIC or side-by-side picture when that mode is chosen.
 */
async function _encodePhotoExport(item, opts, signal) {
  const base = item.file.name.replace(/\.[^.]+$/, '');
  const mode = _isSpatialItem(item) ? _effectiveSpatialMode() : '2d';
  if (mode === '2d') {
    const blob = await FrameEngine.canvasToBlob(item.canvas, { ...opts, signal });
    return { blob, name: `${base}_frame.${_photoExt(opts.format)}` };
  }
  const eyes = await _renderStereoEyes(item, { signal });
  try {
    if (mode === 'heic') {
      return { blob: await _encodeSpatialHeic(item, eyes, signal), name: `${base}_frame_spatial.heic` };
    }
    return { blob: await _encodeSideBySide(eyes, opts, signal), name: `${base}_frame_sbs.${_photoExt(opts.format)}` };
  } finally {
    _releaseStereoEyes(eyes);
  }
}

function _syncSpatialExportControls() {
  const row = document.getElementById('spatialExportRow');
  const hasSpatial = state.items.some(_isSpatialItem);
  row?.classList.toggle('is-hidden', !hasSpatial);
  document.getElementById('spatialDepthRow')?.classList.toggle('is-hidden', !hasSpatial);
  const heicOption = document.getElementById('spatial-heic');
  if (heicOption) heicOption.disabled = _spatialHeicSupported === false;
  const note = document.getElementById('spatialExportNote');
  if (note) {
    const fallback = state.settings.exportSpatialMode === 'heic' && _spatialHeicSupported === false;
    note.hidden = !hasSpatial || !fallback;
  }
  if (hasSpatial) void _detectSpatialHeicSupport();
}

// ─── Video codec diagnosis ────────────────────────────────────────────────────
// Browsers report every undecodable video the same way. Reading the container's
// codec lets a failure say what the file is and what will open it.
const VIDEO_CODEC_LABELS = {
  hevc: 'HEVC (H.265)', h264: 'H.264', av1: 'AV1', vp9: 'VP9', vp8: 'VP8',
  prores: 'ProRes', mpeg4: 'MPEG-4 Part 2', mjpeg: 'Motion JPEG',
};
const VIDEO_CODEC_PROBES = {
  hevc: info => [`video/mp4; codecs="${info.profile === 2 ? 'hvc1.2.4.L153.B0' : 'hvc1.1.6.L153.B0'}"`],
  h264: () => ['video/mp4; codecs="avc1.640033"'],
  av1: () => ['video/mp4; codecs="av01.0.12M.10"', 'video/webm; codecs="av01.0.12M.10"'],
  vp9: () => ['video/webm; codecs="vp09.00.51.08"', 'video/mp4; codecs="vp09.00.51.08"'],
  vp8: () => ['video/webm; codecs="vp8"'],
  prores: () => ['video/quicktime; codecs="apcn"'],
};
const MAX_VIDEO_HEADER_BYTES = 32 * 1024 * 1024;

function _browserSupportsVideoCodec(info) {
  const probes = VIDEO_CODEC_PROBES[info?.codec];
  if (!probes) return null;
  const video = document.createElement('video');
  return probes(info).some(type => {
    try {
      if (globalThis.MediaSource?.isTypeSupported?.(type)) return true;
    } catch { /* fall back to canPlayType */ }
    return video.canPlayType(type) !== '';
  });
}

async function _sniffVideoCodec(file) {
  const read = async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer());
  const head = await read(0, 64 * 1024);
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return InstaFrameCore.parseMatroskaVideoCodec(head);
  }
  // ISO BMFF (MP4/MOV): the moov box may come after the media data.
  let offset = 0;
  for (let index = 0; index < 64 && offset + 8 <= file.size; index += 1) {
    const header = offset < head.length - 16 ? head.subarray(offset, offset + 16) : await read(offset, offset + 16);
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    let size = view.getUint32(0);
    const type = String.fromCharCode(header[4], header[5], header[6], header[7]);
    if (size === 1 && header.length >= 16) size = Number(view.getBigUint64(8));
    else if (size === 0) size = file.size - offset;
    if (size < 8) return null;
    if (type === 'moov') {
      if (size > MAX_VIDEO_HEADER_BYTES) return null;
      return InstaFrameCore.parseMp4VideoCodec(await read(offset, offset + size));
    }
    offset += size;
  }
  return null;
}

function _videoCodecLabel(info) {
  const label = VIDEO_CODEC_LABELS[info.codec] || String(info.fourcc || '').trim().toUpperCase();
  const extras = [];
  if (info.codec === 'hevc' && info.profile === 2) extras.push('10-bit');
  if (info.dolbyVision) extras.push('Dolby Vision');
  return extras.length ? `${label} ${extras.join(' ')}` : label;
}

function _ensureVideoCodecInfo(item) {
  if (!item?.isVideo) return Promise.resolve(null);
  if (!item.videoCodecPromise) {
    item.videoCodecPromise = _sniffVideoCodec(item.file)
      .then(info => {
        if (!info) return null;
        item.videoCodecInfo = { ...info, supported: _browserSupportsVideoCodec(info) };
        // A failure reported before the codec was known gets the precise reason.
        if (item.videoFailure && item.status === 'error' && state.items.includes(item)) {
          const message = _setVideoFailureError(item, item.videoFailure);
          updateItemStatus(item);
          if (state.selectedItemId === item.id) _setLivePreviewError(message);
        }
        return item.videoCodecInfo;
      })
      .catch(() => null);
  }
  return item.videoCodecPromise;
}

/** Record a video decode failure with the most specific explanation available. */
function _setVideoFailureError(item, { timedOut = false } = {}) {
  item.videoFailure = { timedOut };
  const name = item.file.name;
  const info = item.videoCodecInfo;
  if (info?.supported === false) {
    const codec = _videoCodecLabel(info);
    if (info.codec === 'hevc') return _setLocalizedItemError(item, 'msgVideoHevcUnsupported', { name, codec });
    if (info.codec === 'prores') return _setLocalizedItemError(item, 'msgVideoProResUnsupported', { name });
    if (info.codec === 'h264') return _setLocalizedItemError(item, 'msgVideoH264Unsupported', { name });
    return _setLocalizedItemError(item, 'msgVideoCodecUnsupported', { name, codec });
  }
  if (timedOut) return _setLocalizedItemError(item, 'msgVideoDecodeTimeout', { name });
  if (info) return _setLocalizedItemError(item, 'msgVideoDecodeFailed', { name, codec: _videoCodecLabel(info) });
  return _setLocalizedItemError(item, 'msgUnsupportedMedia', { name });
}

function _setLocalizedItemError(item, key, values = {}) {
  item.errorDiagnostic = '';
  item.errorKey = key;
  item.errorValues = { ...values };
  item.errorMsg = tf(key, values);
  return item.errorMsg;
}

function _setRawItemError(item, message) {
  item.errorDiagnostic = '';
  item.errorKey = null;
  item.errorValues = null;
  item.errorMsg = message || '';
  return item.errorMsg;
}

function _clearItemError(item) {
  item.errorKey = null;
  item.errorValues = null;
  item.errorMsg = null;
  item.errorDiagnostic = '';
}

function _getItemErrorMessage(item) {
  return item?.errorKey ? tf(item.errorKey, item.errorValues || {}) : (item?.errorMsg || '');
}

// Bold / italic switches for each caption part (settings keys = element ids).
const TEXT_STYLE_SETTING_IDS = [
  'shotOnBold', 'modelBold', 'makerBold', 'exifBold',
  'shotOnItalic', 'modelItalic', 'makerItalic', 'exifItalic',
];

function _syncTextStyleNames() {
  document.querySelectorAll('input[data-style-part]').forEach(input => {
    input.setAttribute('aria-label', tf('textStyleToggleName', {
      part: t(input.dataset.stylePart),
      style: t(input.dataset.styleKind),
    }));
  });
}

// ─── Font popularity ──────────────────────────────────────────────────────────
const FONT_USAGE_KEY = 'instaframe_font_usage';
const ALL_FONTS = [
  'Inter', 'Montserrat', 'DM Sans', 'Lato', 'Poppins', 'Raleway', 'Nunito',
  'Josefin Sans', 'Oswald', 'Work Sans',
  'Playfair Display', 'Cormorant Garamond', 'EB Garamond',
  'Libre Baskerville', 'Cinzel', 'Source Serif 4',
];

function loadFontUsage() {
  try { return JSON.parse(localStorage.getItem(FONT_USAGE_KEY)) || {}; } catch { return {}; }
}
function saveFontUsage(usage) {
  try { localStorage.setItem(FONT_USAGE_KEY, JSON.stringify(usage)); } catch {}
}
function recordFontUsage(family) {
  const usage = loadFontUsage();
  usage[family] = (usage[family] || 0) + 1;
  saveFontUsage(usage);
}

const SERIF_FONTS = new Set([
  'Playfair Display', 'Cormorant Garamond', 'EB Garamond',
  'Libre Baskerville', 'Cinzel', 'Source Serif 4',
]);

function _fontPreviewStack(family) {
  return `'${family}', ${SERIF_FONTS.has(family) ? 'Georgia, serif' : 'system-ui, sans-serif'}`;
}

function _fontOptionId(family) {
  return `fontOption-${family.replace(/[^a-z0-9]+/gi, '-')}`;
}

// The font control is a select-only combobox: each name is drawn in its own
// typeface. Faces download only when the list opens or a photo needs the font.
let _fontPickerOpen = false;
let _fontPickerActive = null;
let _fontPickerTypeahead = '';
let _fontPickerTypeaheadTimer = null;

function _setFontPickerPreviewing(enabled) {
  document.getElementById('fontPicker')?.classList.toggle('has-font-preview', !!enabled);
}

function _syncFontPickerValue(family) {
  const button = document.getElementById('fontFamily');
  const label = document.getElementById('fontFamilyValue');
  if (!button || !label) return;
  button.setAttribute('value', family);
  label.textContent = family;
  // Applied through CSS only once previews are allowed, so the page does not
  // fetch a frame font before it is needed.
  label.style.setProperty('--font-preview', _fontPreviewStack(family));
  document.querySelectorAll('#fontFamilyList [role="option"]').forEach(option => {
    option.setAttribute('aria-selected', String(option.dataset.value === family));
  });
}

function _installFontPickerValue(button) {
  if (button._fontPickerValueInstalled) return;
  button._fontPickerValueInstalled = true;
  // Existing settings code reads and writes `.value`, as it did on the select.
  Object.defineProperty(button, 'value', {
    configurable: true,
    get: () => button.getAttribute('value') || 'Inter',
    set: value => {
      const family = ALL_FONTS.includes(String(value)) ? String(value) : 'Inter';
      _syncFontPickerValue(family);
    },
  });
}

function buildFontSelect() {
  const button = document.getElementById('fontFamily');
  const list = document.getElementById('fontFamilyList');
  if (!button || !list) return;
  _installFontPickerValue(button);
  const usage   = loadFontUsage();
  const sorted  = [...ALL_FONTS].sort((a, b) => (usage[b] || 0) - (usage[a] || 0));
  const popular = sorted.slice(0, 5);
  const rest    = ALL_FONTS.filter(f => !popular.includes(f)).sort();
  const current = ALL_FONTS.includes(button.value) ? button.value : (state.settings.fontFamily || 'Inter');

  const makeGroup = (key, families) => {
    const group = document.createElement('div');
    group.setAttribute('role', 'group');
    const heading = document.createElement('div');
    heading.className = 'font-picker-group-label';
    heading.id = `fontGroup-${key}`;
    heading.textContent = t(key === 'popular' ? 'fontGroupPopular' : 'fontGroupMore');
    group.setAttribute('aria-labelledby', heading.id);
    group.appendChild(heading);
    families.forEach(family => {
      const option = document.createElement('div');
      option.className = 'font-picker-option';
      option.id = _fontOptionId(family);
      option.setAttribute('role', 'option');
      option.dataset.value = family;
      option.textContent = family;
      option.style.fontFamily = _fontPreviewStack(family);
      group.appendChild(option);
    });
    return group;
  };
  list.replaceChildren(
    ...(popular.length ? [makeGroup('popular', popular)] : []),
    ...(rest.length ? [makeGroup('more', rest)] : [])
  );
  _syncFontPickerValue(current);
  if (_fontPickerOpen) _setFontPickerActive(_fontPickerActive || current);
}

function _fontPickerOptions() {
  return [...document.querySelectorAll('#fontFamilyList [role="option"]')];
}

function _setFontPickerActive(family, { scroll = true } = {}) {
  const button = document.getElementById('fontFamily');
  const options = _fontPickerOptions();
  const target = options.find(option => option.dataset.value === family) || options[0];
  options.forEach(option => option.classList.toggle('is-active', option === target));
  _fontPickerActive = target?.dataset.value || null;
  if (target) {
    button?.setAttribute('aria-activedescendant', target.id);
    if (scroll) target.scrollIntoView({ block: 'nearest' });
  } else {
    button?.removeAttribute('aria-activedescendant');
  }
}

function _positionFontPickerList() {
  const button = document.getElementById('fontFamily');
  const list = document.getElementById('fontFamilyList');
  if (!button || !list || list.hidden) return;
  const rect = button.getBoundingClientRect();
  const margin = 8;
  const below = window.innerHeight - rect.bottom - margin;
  const above = rect.top - margin;
  const openUp = below < 220 && above > below;
  const maxHeight = Math.max(120, Math.min(340, openUp ? above : below));
  list.style.left = `${Math.round(rect.left)}px`;
  list.style.width = `${Math.round(rect.width)}px`;
  list.style.maxHeight = `${Math.round(maxHeight)}px`;
  list.style.top = openUp ? '' : `${Math.round(rect.bottom + 4)}px`;
  list.style.bottom = openUp ? `${Math.round(window.innerHeight - rect.top + 4)}px` : '';
}

function openFontPicker() {
  const button = document.getElementById('fontFamily');
  const list = document.getElementById('fontFamilyList');
  if (!button || !list || _fontPickerOpen || button.disabled) return;
  _fontPickerOpen = true;
  _setFontPickerPreviewing(true);
  list.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  document.getElementById('sidebarScroll')?.addEventListener('scroll', _positionFontPickerList, { passive: true });
  _positionFontPickerList();
  _setFontPickerActive(button.value);
}

function closeFontPicker({ restoreFocus = false } = {}) {
  const button = document.getElementById('fontFamily');
  const list = document.getElementById('fontFamilyList');
  if (!_fontPickerOpen) return;
  _fontPickerOpen = false;
  document.getElementById('sidebarScroll')?.removeEventListener('scroll', _positionFontPickerList);
  if (list) list.hidden = true;
  button?.setAttribute('aria-expanded', 'false');
  button?.removeAttribute('aria-activedescendant');
  if (restoreFocus) button?.focus();
}

function _chooseFontFamily(family) {
  const button = document.getElementById('fontFamily');
  closeFontPicker({ restoreFocus: true });
  if (!button || !ALL_FONTS.includes(family) || family === button.value) return;
  button.value = family;
  button.dispatchEvent(new Event('change', { bubbles: true }));
}

function setupFontPicker() {
  const button = document.getElementById('fontFamily');
  const list = document.getElementById('fontFamilyList');
  if (!button || !list) return;
  _installFontPickerValue(button);

  button.addEventListener('click', () => {
    if (_fontPickerOpen) closeFontPicker();
    else openFontPicker();
  });
  button.addEventListener('keydown', event => {
    const options = _fontPickerOptions();
    const index = options.findIndex(option => option.dataset.value === _fontPickerActive);
    const move = next => {
      event.preventDefault();
      if (!_fontPickerOpen) openFontPicker();
      const bounded = Math.max(0, Math.min(options.length - 1, next));
      _setFontPickerActive(options[bounded]?.dataset.value);
    };
    switch (event.key) {
      case 'ArrowDown':
        if (!_fontPickerOpen) { event.preventDefault(); openFontPicker(); return; }
        move(index + 1);
        return;
      case 'ArrowUp':
        if (!_fontPickerOpen) { event.preventDefault(); openFontPicker(); return; }
        move(index - 1);
        return;
      case 'Home':
        if (_fontPickerOpen) move(0);
        return;
      case 'End':
        if (_fontPickerOpen) move(options.length - 1);
        return;
      case 'PageDown':
        if (_fontPickerOpen) move(index + 6);
        return;
      case 'PageUp':
        if (_fontPickerOpen) move(index - 6);
        return;
      case 'Enter':
      case ' ':
        event.preventDefault();
        if (_fontPickerOpen && _fontPickerActive) _chooseFontFamily(_fontPickerActive);
        else openFontPicker();
        return;
      case 'Escape':
        if (_fontPickerOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeFontPicker();
        }
        return;
      case 'Tab':
        closeFontPicker();
        return;
      default:
        break;
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      clearTimeout(_fontPickerTypeaheadTimer);
      _fontPickerTypeahead += event.key.toLowerCase();
      _fontPickerTypeaheadTimer = setTimeout(() => { _fontPickerTypeahead = ''; }, 600);
      const match = options.find(option => option.dataset.value.toLowerCase().startsWith(_fontPickerTypeahead));
      if (match) {
        event.preventDefault();
        if (!_fontPickerOpen) openFontPicker();
        _setFontPickerActive(match.dataset.value);
      }
    }
  });
  button.addEventListener('blur', () => {
    // Clicking an option keeps focus on the button (mousedown is prevented).
    setTimeout(() => {
      if (document.activeElement !== button) closeFontPicker();
    }, 0);
  });
  list.addEventListener('mousedown', event => event.preventDefault());
  list.addEventListener('click', event => {
    const option = event.target.closest('[role="option"]');
    if (option) _chooseFontFamily(option.dataset.value);
  });
  list.addEventListener('mousemove', event => {
    const option = event.target.closest('[role="option"]');
    if (option && option.dataset.value !== _fontPickerActive) {
      _setFontPickerActive(option.dataset.value, { scroll: false });
    }
  });
  document.addEventListener('pointerdown', event => {
    if (_fontPickerOpen && !event.target.closest('#fontPicker')) closeFontPicker();
  }, true);
  window.addEventListener('resize', () => closeFontPicker());
  document.addEventListener('instaframe:languagechange', () => buildFontSelect());
}

// ─── EXIF / Metadata Reading ──────────────────────────────────────────────────
function _withMetadataReadGuard(promise, { signal = null, cancel = null } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId = null;
    const cleanup = () => {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', abort);
    };
    const finish = (callback, value, cancelPending = false) => {
      if (settled) return;
      settled = true;
      if (cancelPending) {
        try { cancel?.(); }
        catch (_) { /* best-effort cancellation */ }
      }
      cleanup();
      callback(value);
    };
    const abort = () => finish(
      reject,
      new DOMException('Metadata read cancelled', 'AbortError'),
      true
    );
    timeoutId = setTimeout(() => finish(
      reject,
      new Error('Metadata read timed out'),
      true
    ), METADATA_READ_GUARD_MS);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(
      value => finish(resolve, value),
      error => finish(reject, error)
    );
  });
}

function _readMetadataWithGuard(parse, signal = null) {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Metadata read cancelled', 'AbortError'));
  }
  const NativeFileReader = window.FileReader;
  if (typeof NativeFileReader !== 'function') {
    return _withMetadataReadGuard(parse(), { signal });
  }

  const activeReaders = new Set();
  class TrackedFileReader extends NativeFileReader {
    constructor(...args) {
      super(...args);
      activeReaders.add(this);
      this.addEventListener('loadend', () => activeReaders.delete(this), { once: true });
    }
  }

  let trackingInstalled = false;
  try {
    window.FileReader = TrackedFileReader;
    trackingInstalled = window.FileReader === TrackedFileReader;
  } catch (_) { /* fall back to the metadata timeout without reader ownership */ }

  const restore = () => {
    if (trackingInstalled && window.FileReader === TrackedFileReader) window.FileReader = NativeFileReader;
  };
  const cancel = () => {
    for (const reader of activeReaders) {
      try {
        if (reader.readyState === 1) reader.abort();
      } catch (_) { /* best-effort cancellation */ }
    }
    activeReaders.clear();
  };

  let parsePromise;
  try {
    parsePromise = parse();
  } catch (error) {
    restore();
    throw error;
  }
  return _withMetadataReadGuard(parsePromise, { signal, cancel }).finally(restore);
}

function isVideoFile(file) {
  const type = String(file?.type || '').toLowerCase();
  if (type.startsWith('video/')) return true;
  if (type.startsWith('image/')) return false;
  return /\.(mp4|mov|webm|avi|mkv|m4v|3gp)$/i.test(String(file?.name || ''));
}

async function readVideoMetadata(file, signal = null) {
  // exifr can read some QuickTime/XMP metadata from MP4/MOV
  try {
    const exifrApi = await _waitForAbortablePromise(
      loadVendorScript('vendor/exifr.js', 'exifr'),
      signal,
      'Metadata read cancelled'
    );
    const raw = await _readMetadataWithGuard(() => exifrApi.parse(file, {
      pick: ['Make', 'Model', 'Software', 'Author'],
    }), signal);
    if (raw) {
      return {
        make:         cleanStr(raw.Make     || raw.Author   || ''),
        model:        cleanStr(raw.Model    || raw.Software || ''),
        lensModel:    '',
        focalLength:  '',
        fNumber:      '',
        exposureTime: '',
        iso:          '',
        location:     '',
      };
    }
  } catch (_) {}
  return emptyExif();
}

async function readExif(file, signal = null) {
  try {
    const exifrApi = await _waitForAbortablePromise(
      loadVendorScript('vendor/exifr.js', 'exifr'),
      signal,
      'Metadata read cancelled'
    );
    const raw = await _readMetadataWithGuard(() => exifrApi.parse(file, {
      pick: ['Make', 'Model', 'LensModel', 'FocalLength',
             'FNumber', 'ExposureTime', 'ISO', 'ISOSpeedRatings',
             'GPSLatitude', 'GPSLongitude', 'GPSLatitudeRef', 'GPSLongitudeRef'],
    }), signal);
    if (!raw) return emptyExif();

    // Parse GPS coordinates if present
    let location  = '';
    let latitude  = null;
    let longitude = null;
    if (raw.GPSLatitude && raw.GPSLongitude) {
      const lat = gpsToDecimal(raw.GPSLatitude, raw.GPSLatitudeRef);
      const lon = gpsToDecimal(raw.GPSLongitude, raw.GPSLongitudeRef);
      if (lat != null && lon != null) {
        latitude  = lat;
        longitude = lon;
        // Keep GPS extraction fully local. Place-name lookup is opt-in from the
        // EXIF editor and never starts automatically when a file is imported.
        location = InstaFrameCore.formatCoordinateLabel(lat, lon);
      }
    }

    return {
      make:         cleanStr(raw.Make || ''),
      model:        cleanStr(raw.Model || ''),
      lensModel:    cleanStr(raw.LensModel || ''),
      focalLength:  raw.FocalLength ? String(Math.round(raw.FocalLength)) : '',
      fNumber:      raw.FNumber     ? formatFNumber(raw.FNumber) : '',
      exposureTime: raw.ExposureTime ? InstaFrameCore.formatExposureTime(raw.ExposureTime) : '',
      iso:          raw.ISO || raw.ISOSpeedRatings || '',
      location,
      latitude,
      longitude,
    };
  } catch (e) {
    return emptyExif();
  }
}

function emptyExif() {
  return { make:'', model:'', lensModel:'', focalLength:'', fNumber:'', exposureTime:'', iso:'', location:'', latitude: null, longitude: null };
}

function _drainPhotoDecodeQueue() {
  while (_activePhotoDecodes < MAX_ACTIVE_PHOTO_DECODES && _photoDecodeQueue.length) {
    const entry = _photoDecodeQueue.shift();
    entry.cleanup();
    if (entry.signal?.aborted) {
      entry.reject(new DOMException('Thumbnail cancelled', 'AbortError'));
      continue;
    }
    _activePhotoDecodes += 1;
    Promise.resolve()
      .then(entry.task)
      .then(entry.resolve, entry.reject)
      .finally(() => {
        _activePhotoDecodes -= 1;
        _drainPhotoDecodeQueue();
      });
  }
}

function _queuePhotoDecode(item, signal, task) {
  return new Promise((resolve, reject) => {
    const entry = { item, signal, task, resolve, reject, cleanup: () => {} };
    const abortQueued = () => {
      const index = _photoDecodeQueue.indexOf(entry);
      if (index < 0) return;
      _photoDecodeQueue.splice(index, 1);
      entry.cleanup();
      reject(new DOMException('Thumbnail cancelled', 'AbortError'));
      _drainPhotoDecodeQueue();
    };
    entry.cleanup = () => signal?.removeEventListener('abort', abortQueued);
    signal?.addEventListener('abort', abortQueued, { once: true });
    _photoDecodeQueue.push(entry);
    _drainPhotoDecodeQueue();
  });
}

function _cancelPhotoThumbnail(item) {
  if (!item) return;
  item.photoThumbnailController?.abort();
  item.photoThumbnailController = null;
}

function _drainVideoThumbnailQueue() {
  while (_activeVideoThumbnails < MAX_ACTIVE_VIDEO_THUMBNAILS && _videoThumbnailQueue.length) {
    const entry = _videoThumbnailQueue.shift();
    if (entry.item.thumbnailController?.signal.aborted) {
      entry.reject(new DOMException('Thumbnail cancelled', 'AbortError'));
      continue;
    }
    _activeVideoThumbnails += 1;
    Promise.resolve()
      .then(entry.task)
      .then(entry.resolve, entry.reject)
      .finally(() => {
        _activeVideoThumbnails -= 1;
        _drainVideoThumbnailQueue();
      });
  }
}

function _queueVideoThumbnail(item, task) {
  return new Promise((resolve, reject) => {
    _videoThumbnailQueue.push({ item, task, resolve, reject });
    _drainVideoThumbnailQueue();
  });
}

function _cancelQueuedVideoThumbnail(item) {
  for (let index = _videoThumbnailQueue.length - 1; index >= 0; index -= 1) {
    const entry = _videoThumbnailQueue[index];
    if (entry.item !== item) continue;
    _videoThumbnailQueue.splice(index, 1);
    entry.reject(new DOMException('Thumbnail cancelled', 'AbortError'));
  }
}

function _videoThumbnailOverlayKey(settings = state.settings) {
  const {
    frameBackground, filmPreset, filmStrength,
    watermarkAsset, watermarkPosition, watermarkSize, watermarkOpacity, watermarkTint, watermarkColor,
  } = settings;
  const frameless = frameBackground === 'none';
  const filmKey = `${filmPreset || 'off'}:${filmStrength ?? 100}`;
  if (!watermarkAsset) return `${frameless}|${filmKey}`;
  return [frameless, filmKey, _watermarkAssetRevision, watermarkPosition, watermarkSize, watermarkOpacity, watermarkTint, watermarkColor].join('|');
}

function _drawVideoThumbnail(canvas, source) {
  const width = source.naturalWidth || source.width;
  const height = source.naturalHeight || source.height;
  const scale = 200 / Math.max(width, height);
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d').drawImage(source, 0, 0, canvas.width, canvas.height);
}

function _refreshVideoThumbnail(item, overlayKey = _videoThumbnailOverlayKey()) {
  if (item.thumbnailOverlayKey === overlayKey) return;
  const preview = document.getElementById(`preview-${item.id}`);
  const thumbnail = preview?.querySelector('canvas.thumb-framed');
  const source = _videoThumbnailSources.get(thumbnail);
  if (!source) return;
  let framed;
  try {
    framed = FrameEngine.renderFrame(source, item.exif, state.settings);
    _drawVideoThumbnail(thumbnail, framed);
    item.thumbnailOverlayKey = overlayKey;
  } catch {
    // The card is optional and must not change the video's export status.
  } finally {
    if (framed) { framed.width = 0; framed.height = 0; }
  }
}

function _startVideoThumbnail(item, { reportFailure = true } = {}) {
  if (!item?.isVideo || !state.items.includes(item) || item.thumbnailPromise) return item?.thumbnailPromise || null;
  const previewDiv = document.getElementById(`preview-${item.id}`);
  if (previewDiv?.querySelector('canvas.thumb-framed')) {
    item.thumbnailNeedsRestart = false;
    return null;
  }

  const thumbnailController = new AbortController();
  const thumbnailSignal = thumbnailController.signal;
  item.thumbnailController = thumbnailController;
  item.thumbnailNeedsRestart = false;
  let thumbnailGuard = null;

  const thumbnailPromise = _queueVideoThumbnail(item, async () => {
    // Queue wait time is not decoder time. Start the guard only after this item
    // receives one of the bounded active-thumbnail slots.
    thumbnailGuard = setTimeout(() => {
      if (!state.items.includes(item) || item.thumbnailController !== thumbnailController) return;
      if (reportFailure) {
        item.status = 'error';
        _setVideoFailureError(item, { timedOut: true });
        updateItemStatus(item);
        showToast(item.errorMsg, 'error');
      }
      thumbnailController.abort();
    }, VIDEO_THUMBNAIL_GUARD_MS);
    let img = null;
    let framed = null;
    let thumbnailCanvas = null;
    let sourceCanvas = null;
    let thumbnailCommitted = false;
    try {
      img = await FrameEngine.captureVideoFrame(item.videoReadSource || item.file, 0, { signal: thumbnailSignal });
      if (Number.isFinite(img.sourceDuration) && img.sourceDuration > 0) item.sourceDuration = img.sourceDuration;
      _recordSourceSize(item, img.sourceWidth, img.sourceHeight);
      let thumbnailSource = img;
      const settings = { ...state.settings };
      const overlayKey = _videoThumbnailOverlayKey(settings);
      try {
        // Render a framed preview at thumbnail resolution
        framed = await FrameEngine.renderFrameWhenReady(
          img, item.exif, settings, { maxPreviewPx: 400, signal: thumbnailSignal });
        thumbnailSource = framed;
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        // The video decoded successfully; only framing failed. Draw the
        // already-decoded image instead of starting the same decode again.
      }
      const currentPreview = document.getElementById(`preview-${item.id}`);
      if (!currentPreview) return;
      const sourceW = thumbnailSource.naturalWidth || thumbnailSource.width;
      const sourceH = thumbnailSource.naturalHeight || thumbnailSource.height;
      if (!(sourceW > 0 && sourceH > 0)) throw new Error('Video thumbnail has no decoded dimensions');
      thumbnailCanvas = currentPreview.querySelector('canvas.thumb-framed');
      if (!thumbnailCanvas) {
        thumbnailCanvas = document.createElement('canvas');
        thumbnailCanvas.className = 'thumb-framed';
        currentPreview.insertBefore(thumbnailCanvas, currentPreview.firstChild);
      }
      _drawVideoThumbnail(thumbnailCanvas, thumbnailSource);
      thumbnailCommitted = true;
      const origThumb = currentPreview.querySelector('img.thumb-orig');
      if (origThumb) origThumb.style.display = 'none';
      // Keep a small unframed poster so editing the overlays never has to
      // open another video decoder for this card.
      sourceCanvas = document.createElement('canvas');
      try {
        _drawVideoThumbnail(sourceCanvas, img);
        _videoThumbnailSources.set(thumbnailCanvas, sourceCanvas);
      } catch {
        // The framed thumbnail is already available if the optional copy fails.
      }
      item.thumbnailOverlayKey = overlayKey;
      _refreshVideoThumbnail(item);
      _refreshMobileFilmstripThumb(item);
    } finally {
      if (!thumbnailCommitted && thumbnailCanvas) {
        thumbnailCanvas.width = 0;
        thumbnailCanvas.height = 0;
        thumbnailCanvas.remove();
      }
      if (sourceCanvas && _videoThumbnailSources.get(thumbnailCanvas) !== sourceCanvas) {
        sourceCanvas.width = 0;
        sourceCanvas.height = 0;
      }
      if (framed) { framed.width = 0; framed.height = 0; }
      img?.removeAttribute('src');
    }
  })
    .catch(error => {
      if (error?.name === 'AbortError') return;
      if (!reportFailure) return;
      if (item.status === 'error' && item.errorMsg) return;
      item.status = 'error';
      _setVideoFailureError(item, { timedOut: error?.code === 'MEDIA_TIMEOUT' || /timed out/i.test(error?.message || '') });
      updateItemStatus(item);
      showToast(item.errorMsg, 'error');
    })
    .finally(() => {
      clearTimeout(thumbnailGuard);
      if (item.thumbnailController === thumbnailController) item.thumbnailController = null;
      if (item.thumbnailPromise === thumbnailPromise) item.thumbnailPromise = null;
    });
  item.thumbnailPromise = thumbnailPromise;
  return thumbnailPromise;
}

function _restartInterruptedVideoThumbnail(item, { reportFailure = true } = {}) {
  if (!item?.thumbnailNeedsRestart || !state.items.includes(item)) return;
  const restart = () => {
    if (!item.thumbnailNeedsRestart || !state.items.includes(item)) return;
    const previewDiv = document.getElementById(`preview-${item.id}`);
    item.thumbnailNeedsRestart = false;
    if (!previewDiv?.querySelector('canvas.thumb-framed')) _startVideoThumbnail(item, { reportFailure });
  };
  if (item.thumbnailPromise) void item.thumbnailPromise.then(restart, restart);
  else restart();
}

function gpsToDecimal(dms, ref) {
  if (!Array.isArray(dms) || dms.length < 3) return null;
  const [d, m, s] = dms;
  const decimal = d + m / 60 + s / 3600;
  return (ref === 'S' || ref === 'W') ? -decimal : decimal;
}

const _geocodeCache = {};
async function reverseGeocode(lat, lon, { signal = null } = {}) {
  if (!hasLocationNetworkConsent() || signal?.aborted) return null;
  const language = currentLang === 'ja' ? 'ja' : 'en';
  const key = `${language}:${lat.toFixed(3)},${lon.toFixed(3)}`;
  if (_geocodeCache[key]) return _geocodeCache[key];
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) controller.abort();
  let data = null;
  try {
    data = await _fetchLocationJson(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json`,
      { headers: { 'Accept-Language': language } },
      controller
    );
  } finally {
    signal?.removeEventListener('abort', abort);
  }
  if (!data) return null;
  const a = data.address || {};
  const city    = a.city || a.town || a.village || a.county || '';
  const country = a.country || '';
  const name    = [city, country].filter(Boolean).join(', ');
  if (name) _geocodeCache[key] = name;
  return name || null;
}

function cleanStr(s) {
  return s.replace(/\0/g, '').trim();
}

function formatFNumber(v) {
  if (typeof v === 'number') return v % 1 === 0 ? String(v) : v.toFixed(1);
  return String(v);
}

// ─── Item Management ──────────────────────────────────────────────────────────
function _isSupportedImportCandidate(file) {
  const type = String(file?.type || '').toLowerCase();
  const name = String(file?.name || '');
  return type.startsWith('image/') || type.startsWith('video/') ||
    /\.(jpe?g|png|heic|heif|webp|mp4|mov|webm|avi|mkv|m4v|3gp)$/i.test(name);
}

function _showImportRejections({ unsupportedCount = 0, rejectedCount = 0 } = {}) {
  if (!unsupportedCount && !rejectedCount) return;
  const messages = [];
  if (unsupportedCount) messages.push(tf('msgMediaTypeUnsupported', { count: unsupportedCount }));
  if (rejectedCount) messages.push(tf('msgMediaInputLimit', { count: rejectedCount }));
  showToast(messages.join(' '), 'error');
}

function _reserveImportFiles(files) {
  const submitted = Array.from(files || []);
  const candidates = submitted.filter(_isSupportedImportCandidate);
  const accepted = [];
  let rejectedCount = 0;
  let reservedBytes = 0;
  const stateBytes = state.items.reduce((sum, item) => sum + (item.file?.size || 0), 0);
  for (const file of candidates) {
    const size = file.size || 0;
    if (
      state.items.length + _reservedImportItems + accepted.length >= MAX_SOURCE_ITEMS ||
      size > MAX_SINGLE_SOURCE_BYTES ||
      stateBytes + _reservedImportBytes + reservedBytes + size > MAX_TOTAL_SOURCE_BYTES
    ) {
      rejectedCount += 1;
      continue;
    }
    accepted.push(file);
    reservedBytes += size;
  }
  _reservedImportItems += accepted.length;
  _reservedImportBytes += reservedBytes;
  const reservation = {
    files: accepted,
    unsupportedCount: submitted.length - candidates.length,
    rejectedCount,
    generation: _importGeneration,
    remainingItems: accepted.length,
    remainingBytes: reservedBytes,
    controller: new AbortController(),
    released: false,
  };
  if (accepted.length) _activeImportReservations.add(reservation);
  return reservation;
}

function _consumeImportReservation(reservation, file) {
  if (reservation.released) return;
  const size = file.size || 0;
  reservation.remainingItems -= 1;
  reservation.remainingBytes -= size;
  _reservedImportItems -= 1;
  _reservedImportBytes -= size;
}

function _releaseImportReservation(reservation) {
  if (reservation.released) return;
  reservation.controller.abort();
  _reservedImportItems -= reservation.remainingItems;
  _reservedImportBytes -= reservation.remainingBytes;
  reservation.remainingItems = 0;
  reservation.remainingBytes = 0;
  reservation.files.length = 0;
  reservation.released = true;
  _activeImportReservations.delete(reservation);
}

function _cancelPendingImports() {
  _importGeneration += 1;
  for (const reservation of [..._activeImportReservations]) {
    _releaseImportReservation(reservation);
  }
}

async function _waitForPageResourcesRestore() {
  while (_pageResourcesReleased) {
    await new Promise(resolve => _pageRestoreWaiters.add(resolve));
  }
}

function addFiles(files) {
  // Reserve aggregate capacity before queueing so repeated drops cannot retain
  // batches that are already known to exceed the browser-safe limits.
  const reservation = _reserveImportFiles(files);
  if (!reservation.files.length) {
    _showImportRejections(reservation);
    return Promise.resolve();
  }
  updateUI();
  const run = _importQueueTail
    .then(() => _addFiles(reservation.files, reservation))
    .finally(() => {
      _releaseImportReservation(reservation);
      updateUI();
    });
  _importQueueTail = run.catch(() => {});
  return run;
}

async function _addFiles(accepted, reservation) {
  const { rejectedCount, unsupportedCount } = reservation;
  const isCurrentImport = () => reservation.generation === _importGeneration;

  const incomingBytes = accepted.reduce((sum, file) => sum + (file.size || 0), 0);
  const existingBytes = state.items.reduce((sum, item) => sum + (item.file?.size || 0), 0);
  if (accepted.length + state.items.length > 30 || incomingBytes + existingBytes > 512 * 1024 * 1024) {
    showToast(t('msgLargeBatch'), 'warn');
  }
  // Rejection is the actionable result when a partial batch exceeds a hard
  // limit, so keep it visible instead of letting the advisory warning replace it.
  _showImportRejections({ rejectedCount, unsupportedCount });

  for (const file of accepted) {
    if (!isCurrentImport()) break;
    const video = isVideoFile(file);
    const exif  = video
      ? await readVideoMetadata(file, reservation.controller.signal)
      : await readExif(file, reservation.controller.signal);
    // Metadata decoders are not uniformly abortable. If they finish after
    // pagehide, retain the queued File but do not create DOM, Blob URLs, or
    // Canvas resources until pageshow restores the workspace.
    await _waitForPageResourcesRestore();
    if (!isCurrentImport()) break;
    const item  = {
      id: ++itemIdCounter,
      file,
      exif,
      canvas:    null,
      videoBlob: null,
      photoThumbnailController: null,
      photoThumbnailPromise: null,
      photoThumbnailNeedsRestart: false,
      photoThumbnailRetryCount: 0,
      thumbnailController: null,
      thumbnailPromise: null,
      thumbnailNeedsRestart: false,
      videoReadController: null,
      videoReadPromise: null,
      videoReadSource: null,
      videoReadAttempted: false,
      exportController: null,
      exportRunToken: null,
      progress:  0,
      status:    'pending',
      errorMsg:  null,
      errorKey:  null,
      errorValues: null,
      isVideo:   video,
      heif:      !video && _isHeifCandidate(file),
    };
    if (video) _ensureVideoCodecInfo(item);
    _consumeImportReservation(reservation, file);
    state.items.push(item);
    renderItem(item);
    // Keep completed entries actionable while a later metadata decoder in the
    // same batch is still pending, so Clear All can cancel the pending batch.
    updateUI();

    // Only the selected first photo benefits from pre-warming. Decoding every
    // batch item eagerly can retain many full-resolution browser decoders.
    if (!video && state.items.length === 1) {
      try {
        await _loadPreviewImage(item, { retainUncached: true });
      } catch (error) {
        if (!isCurrentImport()) break;
        if (!state.items.includes(item)) continue;
        if (error?.name === 'AbortError' && item.exportController) {
          // Export owns the decoded source while the import finishes.
        } else if (error?.name === 'AbortError' && _pageResourcesReleased) {
          item.status = 'pending';
          _clearItemError(item);
          updateItemStatus(item);
        } else {
          item.status = 'error';
          if (error?.code === 'MEDIA_RESOURCE_LIMIT') {
            _setLocalizedItemError(item, 'msgMediaResourceLimit');
          } else {
            _setLocalizedItemError(item, 'msgUnsupportedMedia', { name: file.name });
          }
          updateItemStatus(item);
          showToast(item.errorMsg, 'error', { announce: false });
        }
      }
    }
    if (!isCurrentImport()) break;
    if (!state.items.includes(item)) continue;

    // Auto-select first item added for live preview
    if (state.items.length === 1) selectItem(item.id);

    // Generate framed thumbnail for video cards asynchronously
    if (video) _startVideoThumbnail(item);
  }

  updateUI();
  scheduleLivePreview();
}

async function removeItem(id, options = {}) {
  const { skipConfirm = false } = options;
  const item = state.items.find(candidate => candidate.id === id);
  if (!item) return false;
  if (!skipConfirm && !await requestDestructiveConfirmation({ filename: item.file?.name })) return false;
  _activeExportController?.abort();
  _cancelLocationOperations(id);
  _releaseVideoReadRecovery(item);
  _invalidateItemCache(id);
  const idx = state.items.findIndex(i => i.id === id);
  if (idx !== -1) {
    _cancelPhotoThumbnail(state.items[idx]);
    _releaseItemOutput(state.items[idx]);
    _releaseHeifResources(state.items[idx]);
    state.items.splice(idx, 1);
  }
  const el = document.getElementById(`item-${id}`);
  if (el) {
    _releaseCardPreviewResources(el);
    el.remove();
  }
  // If removed item was selected, select the new first item
  if (state.selectedItemId === id) {
    state.selectedItemId = null;
    if (state.items.length > 0) selectItem(state.items[0].id);
  }
  updateUI();
  scheduleLivePreview();
  if (state.items.length) _requestLoadedMediaFocus();
  else _getEmptyImportFocusTarget()?.focus();
  return true;
}

function _syncLocationIconPicker(value, { focus = false } = {}) {
  const selected = value || 'pin';
  document.querySelectorAll('.icon-pick-btn').forEach(button => {
    const active = button.dataset.icon === selected;
    button.classList.toggle('active', active);
    button.setAttribute('aria-checked', String(active));
    button.tabIndex = active ? 0 : -1;
    if (active && focus) button.focus();
  });
}

async function clearAllItems(skipConfirm = false) {
  const hasPendingImports = _reservedImportItems > 0;
  if (state.items.length === 0 && !hasPendingImports) return false;
  if (!skipConfirm && !await requestDestructiveConfirmation({ clearAll: true })) return false;
  _cancelPendingImports();
  _activeExportController?.abort();
  _cancelLocationOperations();
  const ids = state.items.map(i => i.id);
  ids.forEach(id => _invalidateItemCache(id));
  state.items.forEach(item => {
    _cancelPhotoThumbnail(item);
    _releaseVideoReadRecovery(item);
    _releaseItemOutput(item);
    _releaseHeifResources(item);
  });
  state.items = [];
  state.selectedItemId = null;
  const grid = document.getElementById('imageGrid');
  if (grid) {
    grid.querySelectorAll('.image-card').forEach(_releaseCardPreviewResources);
    grid.innerHTML = '';
  }
  updateUI();
  scheduleLivePreview();
  showToast(t('msgClearedAll'), 'info');
  _getEmptyImportFocusTarget()?.focus();
  return true;
}

function _getEmptyImportFocusTarget() {
  const mobilePhotosOpen = _usesMobileLayout() && _mobileOpenSheet === 'photos';
  return mobilePhotosOpen
    ? document.getElementById('mobileAddBtn')
    : document.getElementById('fileInput');
}

function _getLoadedMediaFocusTarget() {
  if (_usesMobileLayout()) {
    if (_mobileOpenSheet === 'photos') {
      return document.querySelector('.image-card.selected-preview .card-preview, .image-card .card-preview')
        || document.getElementById('mobilePhotosCloseBtn');
    }
    const hasVideo = document.getElementById('dropZone')?.classList.contains('has-video');
    if (hasVideo) return document.getElementById('videoPlayPauseBtn');
    return document.querySelector('#mobileToolStrip .mobile-tool-btn.active')
      || document.getElementById('mobileDownloadBtn');
  }
  return document.querySelector('.image-card.selected-preview .card-preview, .image-card .card-preview');
}

function _tryFocusLoadedMediaTarget() {
  const target = _getLoadedMediaFocusTarget();
  if (!target || target.inert || target.closest('[inert]') || target.getClientRects().length === 0) return false;
  target.focus();
  return document.activeElement === target;
}

function _clearLoadedMediaFocusRequest() {
  _pendingLoadedMediaFocus = false;
  if (_loadedMediaFocusRetryId !== null) clearTimeout(_loadedMediaFocusRetryId);
  _loadedMediaFocusRetryId = null;
  _loadedMediaFocusRetryCount = 0;
}

function _requestLoadedMediaFocus() {
  _clearLoadedMediaFocusRequest();
  _pendingLoadedMediaFocus = true;
  if (_tryFocusLoadedMediaTarget()) _clearLoadedMediaFocusRequest();
}

function _queueLoadedMediaFocus() {
  _clearLoadedMediaFocusRequest();
  _pendingLoadedMediaFocus = true;
}

function _settleLoadedMediaFocus() {
  if (!_pendingLoadedMediaFocus || _loadedMediaFocusRetryId !== null) return;
  if (_tryFocusLoadedMediaTarget()) {
    _clearLoadedMediaFocusRequest();
    return;
  }
  if (_loadedMediaFocusRetryCount >= LOADED_MEDIA_FOCUS_RETRY_LIMIT) {
    _clearLoadedMediaFocusRequest();
    return;
  }
  _loadedMediaFocusRetryCount += 1;
  _loadedMediaFocusRetryId = setTimeout(() => {
    _loadedMediaFocusRetryId = null;
    _settleLoadedMediaFocus();
  }, 16);
}

// ─── Frame Generation ─────────────────────────────────────────────────────────
// onExternalProgress: optional (pct: 0..1) => void — for batch progress tracking
function _isCurrentItemExport(item, runToken, signal) {
  return !signal.aborted && item.exportRunToken === runToken && state.items.includes(item);
}

async function _releaseItemThumbnailBeforeExport(item, signal) {
  const thumbnailPromise = item.thumbnailPromise;
  if (!thumbnailPromise) return;
  item.thumbnailNeedsRestart = true;
  item.thumbnailController?.abort();
  _cancelQueuedVideoThumbnail(item);
  await thumbnailPromise;
  if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
}

async function _loadPhotoForExport(item, signal) {
  // A card thumbnail and the live preview can each decode the full source.
  // Finish or cancel those reads before allocating the export canvas.
  const thumbnailPromise = item.photoThumbnailPromise;
  item.photoThumbnailNeedsRestart = false;
  _cancelPhotoThumbnail(item);

  const previewItem = state.items.find(entry => entry.id === state.selectedItemId) || state.items[0];
  const previewWasShowingItem = previewItem === item;
  if (previewWasShowingItem) {
    _cancelScheduledLivePreview();
    _previewRenderController?.abort();
    _previewRenderController = null;
    _renderSeq += 1;
  }
  await Promise.allSettled([
    thumbnailPromise,
    previewWasShowingItem ? _activeLivePreviewPromise : null,
  ]);
  const previewLoad = _imgLoadEntries.get(item.id);
  if (previewLoad) await Promise.allSettled([previewLoad.promise]);
  if (signal.aborted) throw new DOMException('Export cancelled', 'AbortError');

  const cached = _imgCache.get(item.id);
  if (cached) {
    _imgCache.delete(item.id);
    URL.revokeObjectURL(cached.objUrl);
    return cached.img;
  }
  const transient = _transientPreviewImages.get(item.id);
  if (transient) {
    _transientPreviewImages.delete(item.id);
    return transient;
  }
  return FrameEngine.loadImage(await _photoDecodeFile(item, signal), { signal });
}

async function generateItem(item, onExternalProgress = null, parentSignal = null) {
  if (item.exportController || !state.items.includes(item)) return false;
  if (item.status === 'error') {
    _releaseItemOutput(item);
    _clearItemError(item);
  }
  const controller = new AbortController();
  const runToken = {};
  const abortFromParent = () => controller.abort();
  parentSignal?.addEventListener('abort', abortFromParent, { once: true });
  if (parentSignal?.aborted) controller.abort();
  item.exportController = controller;
  item.exportRunToken = runToken;
  const signal = controller.signal;
  let shouldUpdate = true;
  let recoveredPreviewDecode = false;
  let decodedPhoto = null;
  item.status   = 'processing';
  item.progress = 0;
  item.videoReduced = false;
  item.videoRealtimeFallback = false;
  item.videoMemoryFallback = false;
  item.videoOutputSize = null;
  updateItemStatus(item);

  try {
    if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
    await _releaseItemThumbnailBeforeExport(item, signal);
    if (item.isVideo) {
      _disposeLiveVideoSource();
      if (item.videoReadPromise) await _waitForPreviewResource(item.videoReadPromise, signal);
      const mime    = resolveVideoMime(state.settings.exportVideoFormat);
      if (!mime) {
        const error = new Error(t('msgVideoExportUnavailable'));
        error.code = 'VIDEO_EXPORT_UNAVAILABLE';
        throw error;
      }
      const sourceBitrate = state.settings.exportVideoBitrate === 'source';
      const bitrate = sourceBitrate ? 8_000_000 : state.settings.exportVideoBitrate * 1_000_000;
      // Finished photo frames are cheap to re-render; give their memory to the video.
      _evictPhotoOutputs(item, MAX_RETAINED_OUTPUT_BYTES);
      const maxOutputBytes = MAX_RETAINED_OUTPUT_BYTES - _retainedOutputBytes(item);
      if (maxOutputBytes <= 0) throw _mediaResourceLimitError();
      let reportedVideoPercent = -1;
      const videoBlob = await FrameEngine.renderVideoFrameWhenReady(
        item.videoReadSource || item.file, item.exif, state.settings,
        {
          preferredMime:     mime,
          videoBitsPerSecond: bitrate,
          sourceBitrate,
          frameRate: state.settings.exportVideoFps,
          preferHardware: state.settings.videoMemoryMode === 'memory',
          maxOutputBytes,
          onRetry: () => {
            item.videoReduced = true;
            item.progress = 0;
            reportedVideoPercent = -1;
            updateItemStatus(item);
            showToast(t('msgVideoRetryReduced'), 'warn');
          },
          onAutoScale: (width, height) => {
            item.videoReduced = true;
            showToast(tf('msgVideoEncoderScaled', { width, height }), 'warn');
          },
          onOutputSize: (width, height) => { item.videoOutputSize = { width, height }; },
          onMemoryFallback: () => {
            item.videoMemoryFallback = true;
            showToast(t('msgVideoMemoryFallback'), 'warn');
          },
          onRealtimeFallback: () => {
            item.videoRealtimeFallback = true;
            showToast(t('msgVideoRealtimeFallback'), 'warn');
          },
          onProgress: p => {
            item.progress = p;
            const percent = Math.floor(p * 100);
            if (percent === reportedVideoPercent) return;
            reportedVideoPercent = percent;
            updateItemStatus(item);
            if (onExternalProgress) onExternalProgress(p);
          },
          signal,
        }
      );
      if (_retainedOutputBytes(item) + videoBlob.size > MAX_RETAINED_OUTPUT_BYTES) {
        throw _mediaResourceLimitError();
      }
      if (!_isCurrentItemExport(item, runToken, signal)) {
        throw new DOMException('Export cancelled', 'AbortError');
      }
      item.videoBlob = videoBlob;
    } else {
      decodedPhoto = await _loadPhotoForExport(item, signal);
      _recordSourceSize(item, decodedPhoto.naturalWidth, decodedPhoto.naturalHeight);
      const photoLimits = _isSpatialItem(item) ? null : _photoExportLimits();
      const expectedSize = photoLimits
        ? FrameEngine.computePhotoOutputSize(
          decodedPhoto.naturalWidth, decodedPhoto.naturalHeight,
          state.settings, item.exif, photoLimits
        )
        : FrameEngine.computeOutputSize(
          decodedPhoto.naturalWidth, decodedPhoto.naturalHeight, state.settings, item.exif
        );
      _evictPhotoOutputs(item, expectedSize.width * expectedSize.height * 4);
      // A full export decode proves that a prior live-preview failure was
      // transient. Let the selected item retry instead of remaining blacklisted.
      recoveredPreviewDecode = _imgFailed.delete(item.id);
      if (signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      // Pre-fetch map overlay image if enabled and coordinates are available
      let mapOverlayImg = null;
      if (state.settings.showMapOverlay && state.settings.showLocation &&
          item.exif && item.exif.latitude != null && item.exif.longitude != null) {
        mapOverlayImg = await _fetchMapOverlayImage(item.exif.latitude, item.exif.longitude, 13, signal);
      }
      const rendered = await FrameEngine.renderFrameWhenReady(
        decodedPhoto, item.exif, state.settings, { mapOverlayImg, signal, photoLimits }
      );
      if (!_evictPhotoOutputs(item, rendered.width * rendered.height * 4)) {
        rendered.width = 0;
        rendered.height = 0;
        throw _mediaResourceLimitError();
      }
      if (!_isCurrentItemExport(item, runToken, signal)) {
        rendered.width = 0;
        rendered.height = 0;
        throw new DOMException('Export cancelled', 'AbortError');
      }
      item.canvas = rendered;
      if (signal?.aborted) {
        item.canvas = null;
        rendered.width = 0;
        rendered.height = 0;
        throw new DOMException('Export cancelled', 'AbortError');
      }
      if (onExternalProgress) onExternalProgress(1);
    }
    item.status   = 'done';
    item.outputAt = performance.now();
    _clearItemError(item);
  } catch (e) {
    const isCurrent = item.exportRunToken === runToken && state.items.includes(item);
    if (!isCurrent) shouldUpdate = false;
    const cancelled = e?.name === 'AbortError';
    if (isCurrent) {
      item.status = cancelled ? 'pending' : 'error';
      if (cancelled) _clearItemError(item);
      else if (e?.code === 'MEDIA_RESOURCE_LIMIT') _setLocalizedItemError(item, 'msgMediaResourceLimit');
      else if (e?.code === 'IMAGE_DECODE_TIMEOUT') _setLocalizedItemError(item, 'msgImageDecodeTimeout');
      else if (e?.code === 'VIDEO_EXPORT_UNAVAILABLE') _setLocalizedItemError(item, 'msgVideoExportUnavailable');
      else if (e?.code === 'VIDEO_MP4_FINALIZATION_FAILED') _setLocalizedItemError(item, 'msgVideoMp4FinalizationFailed');
      else if (e?.code === 'VIDEO_RECORDING_INCOMPLETE') _setLocalizedItemError(item, 'msgVideoRecordingIncomplete');
      else if (item.isVideo && (e?.code === 'MEDIA_TIMEOUT' || e?.message === 'Video load failed')) {
        _setVideoFailureError(item, { timedOut: e?.code === 'MEDIA_TIMEOUT' });
      }
      else if (item.heif && e?.code === 'IMAGE_DECODE_FAILED') {
        _setLocalizedItemError(item, 'msgHeifDecodeFailed', { name: item.file.name });
      }
      else _setRawItemError(item, e?.message || t('msgExportFailed'));
      if (!cancelled) {
        item.errorDiagnostic = [e?.name, e?.code, e?.message]
          .filter(value => typeof value === 'string' && value.trim())
          .filter((value, index, values) => values.indexOf(value) === index)
          .join(' · ');
      }
      if (!cancelled && e?.code === 'MEDIA_RESOURCE_LIMIT') showToast(item.errorMsg, 'error');
      if (onExternalProgress) onExternalProgress(1);
    }
  } finally {
    if (decodedPhoto && typeof FilmLook !== 'undefined') FilmLook.invalidateSource(decodedPhoto);
    decodedPhoto?.removeAttribute?.('src');
    parentSignal?.removeEventListener('abort', abortFromParent);
    if (item.exportRunToken === runToken) {
      item.exportController = null;
      item.exportRunToken = null;
    }
  }

  if (shouldUpdate && state.items.includes(item)) {
    updateItemStatus(item);
    updateItemPreview(item);
    updateUI();
    if (item.isVideo || (recoveredPreviewDecode && item.status === 'done' && state.selectedItemId === item.id)) {
      scheduleLivePreview();
    }
    if (item.isVideo && !_pageResourcesReleased) {
      const hasThumbnail = document.getElementById(`preview-${item.id}`)
        ?.querySelector('canvas.thumb-framed');
      if (item.status === 'done' && !hasThumbnail) item.thumbnailNeedsRestart = true;
      _restartInterruptedVideoThumbnail(item, { reportFailure: item.status !== 'done' });
    }
    if (!item.isVideo && item.status === 'pending' && !_pageResourcesReleased) {
      const hasThumbnail = document.getElementById(`preview-${item.id}`)
        ?.querySelector('canvas.thumb-source');
      if (!hasThumbnail) {
        item.photoThumbnailNeedsRestart = true;
        _restartInterruptedPhotoThumbnail(item);
      }
    }
    if (!item.isVideo && item.status !== 'error' && state.selectedItemId === item.id) {
      scheduleLivePreview();
    }
  }
  return shouldUpdate && item.status === 'done';
}

function _ownsGlobalExport(controller) {
  return _activeExportController === controller;
}

function _abortGlobalExportForMutation() {
  if (_globalExportBusy && _activeExportController && !_activeExportController.signal.aborted) {
    _activeExportController.abort();
  }
}

function _showOwnedExportProgress(controller, label, progress) {
  if (_ownsGlobalExport(controller)) showProgress(label, progress);
}

function _finishOwnedGlobalExport(controller) {
  if (!_ownsGlobalExport(controller)) return false;
  _activeExportController = null;
  setGlobalBusy(false);
  hideProgress();
  return true;
}

// Renders every pending item without downloading. The UI exports on demand
// through downloadAll; this remains the batch renderer for automation.
async function generateAll() {
  if (_globalExportBusy || _reservedImportItems > 0) return;
  const candidates = state.items.filter(i => i.status === 'pending' || i.status === 'error');
  if (!candidates.length && state.items.length === 0) {
    showToast(t('msgNoImages'), 'warn');
    return;
  }
  if (!candidates.length) {
    showToast(t('msgNoPending'), 'info');
    return;
  }

  const controller = new AbortController();
  _activeExportController = controller;
  setGlobalBusy(true);
  const total = candidates.length;
  let cancelled = false;
  let failedCount = 0;
  let unexpectedError = null;
  let finishedOwnedExport = false;

  try {
    for (let idx = 0; idx < total; idx++) {
      if (controller.signal.aborted || !_ownsGlobalExport(controller)) break;
      const item     = candidates[idx];
      const basePct  = idx / total;
      const itemSlot = 1 / total;
      const prefix   = `${idx + 1} / ${total}`;

      _showOwnedExportProgress(controller,
        `${prefix}  —  ${item.isVideo ? '▶ ' : ''}${item.file.name}`,
        basePct
      );

      await generateItem(item, p => {
        const pctStr = item.isVideo ? `  ${Math.round(p * 100)}%` : '';
        _showOwnedExportProgress(controller, `${prefix}${pctStr}  —  ${item.file.name}`, basePct + itemSlot * p);
      }, controller.signal);
    }
  } catch (error) {
    unexpectedError = error;
  } finally {
    if (_ownsGlobalExport(controller)) {
      cancelled = controller.signal.aborted;
      failedCount = candidates.filter(item => item.status === 'error').length;
      finishedOwnedExport = _finishOwnedGlobalExport(controller);
    }
  }

  if (!finishedOwnedExport) return;
  if (cancelled) showToast(t('msgExportCancelled'), 'warn');
  else if (unexpectedError) showToast(t('msgExportFailed'), 'error');
  else if (failedCount) showToast(tf('msgBatchFailed', { count: failedCount }), 'error');
  else showToast(t('msgDone'), 'success');
}

async function regenerateItem(id) {
  const item = state.items.find(i => i.id === id);
  if (!item || item.status === 'processing' || item.exportController || _globalExportBusy) return;
  setGlobalBusy(true);
  item.status    = 'pending';
  _releaseItemOutput(item);
  const controller = new AbortController();
  _activeExportController = controller;
  _showOwnedExportProgress(controller, `${item.isVideo ? '▶ ' : ''}${item.file.name}`, 0);
  let cancelled = false;
  let unexpectedError = null;
  let finishedOwnedExport = false;
  try {
    await generateItem(
      item,
      p => _showOwnedExportProgress(controller, `${item.file.name}  ${item.isVideo ? Math.round(p * 100) + '%' : ''}`, p),
      controller.signal
    );
  } catch (error) {
    unexpectedError = error;
  } finally {
    if (_ownsGlobalExport(controller)) {
      cancelled = controller.signal.aborted;
      finishedOwnedExport = _finishOwnedGlobalExport(controller);
    }
  }
  if (!finishedOwnedExport) return;
  if (cancelled) showToast(t('msgExportCancelled'), 'warn');
  else if (unexpectedError) showToast(t('msgExportFailed'), 'error');
}

// Apply frame (if needed) then download — used by per-item Download button
async function applyAndDownloadSingle(id) {
  const item = state.items.find(i => i.id === id);
  if (!item || item.status === 'processing' || item.exportController || _globalExportBusy) return;

  const controller = new AbortController();
  const downloadRunToken = {};
  _activeExportController = controller;
  setGlobalBusy(true);
  _showOwnedExportProgress(controller, `${item.isVideo ? '▶ ' : ''}${item.file.name}`, 0);

  try {
    if (item.status !== 'done') {
      // Generate first
      item.status = 'pending';
      _releaseItemOutput(item);
      await generateItem(
        item,
        p => _showOwnedExportProgress(controller, `${item.file.name}  ${item.isVideo ? Math.round(p * 100) + '%' : ''}`, p),
        controller.signal
      );
    }

    if (_ownsGlobalExport(controller) && !controller.signal.aborted && item.status === 'done') {
      item.exportController = controller;
      item.exportRunToken = downloadRunToken;
      _showOwnedExportProgress(controller, t('progressPreparing'), 1);
      await downloadSingle(id, { signal: controller.signal, runToken: downloadRunToken });
    }
  } catch (error) {
    if (error?.name !== 'AbortError' && _ownsGlobalExport(controller)) showToast(t('msgExportFailed'), 'error');
  } finally {
    const cancelled = controller.signal.aborted;
    if (item.exportRunToken === downloadRunToken) {
      item.exportController = null;
      item.exportRunToken = null;
    }
    if (!_finishOwnedGlobalExport(controller)) return;
    if (cancelled) showToast(t('msgExportCancelled'), 'warn');
  }
}

// Get GPS location from the device and populate the location field
// ─── Download ─────────────────────────────────────────────────────────────────
function _photoExportOpts() {
  const fmt  = state.settings.exportPhotoFormat  || 'jpeg';
  const qual = (state.settings.exportPhotoQuality || 92) / 100;
  return { format: fmt, quality: qual };
}

function _photoExt(fmt) {
  return fmt === 'png' ? 'png' : fmt === 'webp' ? 'webp' : 'jpg';
}

function _videoExt(blob) {
  return blob.type.includes('mp4') ? 'mp4' : 'webm';
}

function _uniqueZipEntryName(name, usedNames) {
  const normalize = value => value.toLowerCase();
  if (!usedNames.has(normalize(name))) {
    usedNames.add(normalize(name));
    return name;
  }

  const extensionIndex = name.lastIndexOf('.');
  const stem = extensionIndex > 0 ? name.slice(0, extensionIndex) : name;
  const extension = extensionIndex > 0 ? name.slice(extensionIndex) : '';
  let copy = 2;
  let candidate;
  do {
    candidate = `${stem} (${copy})${extension}`;
    copy += 1;
  } while (usedNames.has(normalize(candidate)));
  usedNames.add(normalize(candidate));
  return candidate;
}

async function downloadSingle(id, { signal = null, runToken = null } = {}) {
  const item = state.items.find(i => i.id === id);
  if (!item) return;
  const isCurrent = () => !signal?.aborted && state.items.includes(item) &&
    (!runToken || item.exportRunToken === runToken);

  if (!isCurrent()) throw new DOMException('Export cancelled', 'AbortError');
  if (item.isVideo && item.videoBlob) {
    const name = item.file.name.replace(/\.[^.]+$/, '') + '_frame.' + _videoExt(item.videoBlob);
    triggerDownload(item.videoBlob, name);
  } else if (item.canvas) {
    const { blob, name } = await _encodePhotoExport(item, _photoExportOpts(), signal);
    if (!isCurrent()) throw new DOMException('Export cancelled', 'AbortError');
    triggerDownload(blob, name);
  }
}

const ZIP_CHUNK_FOLD_BYTES = 16 * 1024 * 1024;

function _generateZipBlob(zip, signal, onUpdate) {
  return new Promise((resolve, reject) => {
    // Generated bytes are folded into Blobs every few MiB so the browser can
    // keep large archives out of the JavaScript heap.
    let parts = [];
    let chunks = [];
    let chunkBytes = 0;
    let settled = false;
    const stream = zip.generateInternalStream({
      type: 'uint8array',
      compression: 'STORE',
      streamFiles: true,
    });

    const cleanup = () => signal?.removeEventListener('abort', abort);
    const fail = error => {
      if (settled) return;
      settled = true;
      parts = [];
      chunks = [];
      try { stream.pause(); } catch (_) { /* best-effort JSZip stream teardown */ }
      cleanup();
      reject(error);
    };
    const abort = () => fail(new DOMException('Export cancelled', 'AbortError'));

    stream
      .on('data', (data, meta) => {
        if (settled) return;
        if (signal?.aborted) {
          abort();
          return;
        }
        chunks.push(data);
        chunkBytes += data.byteLength || 0;
        if (chunkBytes >= ZIP_CHUNK_FOLD_BYTES) {
          parts.push(new Blob(chunks));
          chunks = [];
          chunkBytes = 0;
        }
        try { onUpdate?.(meta); }
        catch (error) { fail(error); }
      })
      .on('error', fail)
      .on('end', () => {
        if (settled) return;
        if (signal?.aborted) {
          abort();
          return;
        }
        try {
          const blob = new Blob([...parts, ...chunks], { type: 'application/zip' });
          parts = [];
          chunks = [];
          settled = true;
          cleanup();
          resolve(blob);
        } catch (error) {
          fail(error);
        }
      });

    if (signal?.aborted) abort();
    else {
      signal?.addEventListener('abort', abort, { once: true });
      try { stream.resume(); }
      catch (error) { fail(error); }
    }
  });
}

// Batch export streams one item at a time: render, encode, add to the archive,
// then release the full-size photo frame. Memory stays near a single photo no
// matter how many are exported. The batch is saved as one ZIP; if it exceeds
// the browser memory budget, no partial archive is downloaded.
const BATCH_ITEMS_PROGRESS = 0.9;

async function downloadAll() {
  if (_globalExportBusy || _reservedImportItems > 0) return;
  if (!state.items.length) {
    showToast(t('msgNoImages'), 'warn');
    return;
  }
  // Rendering happens on demand, so a lone item skips the ZIP and saves directly.
  if (state.items.length === 1) {
    await applyAndDownloadSingle(state.items[0].id);
    return;
  }

  const controller = new AbortController();
  const { signal } = controller;
  _activeExportController = controller;
  setGlobalBusy(true);

  const items = [...state.items];
  const total = items.length;
  const opts = _photoExportOpts();
  const usedZipEntryNames = new Set();
  const abortError = () => new DOMException('Export cancelled', 'AbortError');
  const isCurrent = () => !signal.aborted && _ownsGlobalExport(controller);
  let JSZipCtor = null;
  let zip = null;
  let partPhotoBytes = 0;
  let partArchiveBytes = 0;
  let partEntries = 0;
  let packedEntries = 0;
  let failedCount = 0;
  let itemsProgress = 0;

  const fitsPeak = (photoBytes, archiveBytes, entries) => InstaFrameCore.estimateZipPeakBytes(
    _retainedOutputBytes(), photoBytes, archiveBytes, entries
  ) <= MAX_ZIP_PEAK_BYTES;

  const saveArchive = async () => {
    const zipBlob = await _generateZipBlob(zip, signal, meta => {
      _showOwnedExportProgress(controller, t('progressZip'),
        BATCH_ITEMS_PROGRESS + (1 - BATCH_ITEMS_PROGRESS) * (meta.percent / 100));
    });
    const actualPeak = InstaFrameCore.estimateZipPeakBytes(
      _retainedOutputBytes(), partPhotoBytes, zipBlob.size, partEntries
    );
    if (actualPeak > MAX_ZIP_PEAK_BYTES) throw _mediaResourceLimitError();
    if (!isCurrent()) throw abortError();
    _showOwnedExportProgress(controller, t('progressZip'), 1);
    triggerDownload(zipBlob, 'instaframe_export.zip');
    zip = null;
  };

  try {
    _showOwnedExportProgress(controller, t('progressPreparing'), 0);
    try {
      JSZipCtor = await _waitForAbortablePromise(
        loadVendorScript('vendor/jszip.min.js', 'JSZip'),
        signal,
        'Export cancelled'
      );
      if (typeof JSZipCtor !== 'function') throw new TypeError('Invalid JSZip constructor');
    } catch (error) {
      if (error?.name !== 'AbortError' && !signal.aborted) error.code = 'DEPENDENCY_LOAD_FAILED';
      throw error;
    }

    for (let index = 0; index < total; index++) {
      if (!isCurrent()) throw abortError();
      const item = items[index];
      if (!state.items.includes(item)) continue;
      const prefix = `${index + 1} / ${total}`;
      const itemStart = BATCH_ITEMS_PROGRESS * (index / total);
      const itemSlot = BATCH_ITEMS_PROGRESS / total;
      itemsProgress = itemStart;
      _showOwnedExportProgress(controller, `${prefix}  —  ${item.isVideo ? '▶ ' : ''}${item.file.name}`, itemStart);

      const hasOutput = item.status === 'done' && (item.isVideo ? !!item.videoBlob : !!item.canvas);
      if (!hasOutput) {
        await generateItem(item, p => {
          const pctStr = item.isVideo ? `  ${Math.round(p * 100)}%` : '';
          itemsProgress = itemStart + itemSlot * 0.8 * p;
          _showOwnedExportProgress(controller, `${prefix}${pctStr}  —  ${item.file.name}`, itemsProgress);
        }, signal);
      }
      if (!isCurrent()) throw abortError();
      if (item.status !== 'done' || !(item.isVideo ? item.videoBlob : item.canvas)) {
        failedCount += 1;
        continue;
      }

      itemsProgress = itemStart + itemSlot * 0.8;
      _showOwnedExportProgress(
        controller,
        tf('progressPacking', { current: index + 1, total, name: item.file.name }),
        itemsProgress
      );
      let blob;
      let name;
      let photoBytes = 0;
      if (item.isVideo) {
        blob = item.videoBlob;
        name = item.file.name.replace(/\.[^.]+$/, '') + '_frame.' + _videoExt(blob);
      } else {
        ({ blob, name } = await _encodePhotoExport(item, opts, signal));
        if (!isCurrent()) throw abortError();
        photoBytes = blob.size || 0;
      }
      const entryBytes = blob.size || 0;

      if (zip && partEntries > 0 && !fitsPeak(partPhotoBytes + photoBytes, partArchiveBytes + entryBytes, partEntries + 1)) {
        const error = new Error(t('msgZipSingleLimit'));
        error.code = 'ZIP_SINGLE_LIMIT';
        throw error;
      }
      if (!zip) {
        zip = new JSZipCtor();
        partPhotoBytes = 0;
        partArchiveBytes = 0;
        partEntries = 0;
      }
      if (!fitsPeak(partPhotoBytes + photoBytes, partArchiveBytes + entryBytes, partEntries + 1)) {
        throw _mediaResourceLimitError();
      }
      zip.file(_uniqueZipEntryName(name, usedZipEntryNames), blob);
      partPhotoBytes += photoBytes;
      partArchiveBytes += entryBytes;
      partEntries += 1;
      packedEntries += 1;

      // The encoded bytes are in the archive; the full-size frame can go.
      if (!item.isVideo) _releasePhotoOutputKeepingThumbnail(item);
      itemsProgress = itemStart + itemSlot;
      _showOwnedExportProgress(controller, `${prefix}  —  ${item.file.name}`, itemsProgress);
    }

    if (!isCurrent()) throw abortError();
    if (!packedEntries) {
      _finishOwnedGlobalExport(controller);
      updateUI();
      showToast(failedCount ? tf('msgBatchFailed', { count: failedCount }) : t('msgNoImages'), failedCount ? 'error' : 'warn');
      return;
    }
    await saveArchive();
  } catch (error) {
    if (!_ownsGlobalExport(controller)) return;
    const cancelled = signal.aborted || error?.name === 'AbortError';
    _finishOwnedGlobalExport(controller);
    updateUI();
    const messageKey = cancelled
      ? 'msgExportCancelled'
      : error?.code === 'ZIP_SINGLE_LIMIT' ? 'msgZipSingleLimit'
        : error?.code === 'MEDIA_RESOURCE_LIMIT' ? 'msgMediaResourceLimit'
          : error?.code === 'DEPENDENCY_LOAD_FAILED' ? 'msgDependencyLoadFailed' : 'msgExportFailed';
    showToast(t(messageKey), cancelled ? 'warn' : 'error');
    return;
  }

  _finishOwnedGlobalExport(controller);
  updateUI();
  if (failedCount) showToast(tf('msgBatchDownloadPartial', { count: failedCount }), 'error');
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a   = document.createElement('a');
  a.href     = url;
  a.download = filename;
  let downloadStarted = false;
  try {
    document.body.appendChild(a);
    a.click();
    downloadStarted = true;
  } finally {
    a.remove();
    if (downloadStarted) {
      const timer = setTimeout(() => _releaseDownloadUrl(url), 5000);
      _downloadUrlTimers.set(url, timer);
    } else {
      URL.revokeObjectURL(url);
    }
  }
}

function _releaseDownloadUrl(url) {
  const timer = _downloadUrlTimers.get(url);
  if (timer == null) return;
  clearTimeout(timer);
  _downloadUrlTimers.delete(url);
  URL.revokeObjectURL(url);
}

function _releasePendingDownloadUrls() {
  for (const url of [..._downloadUrlTimers.keys()]) _releaseDownloadUrl(url);
}

function _mediaResourceLimitError() {
  const error = new Error(t('msgMediaResourceLimit'));
  error.code = 'MEDIA_RESOURCE_LIMIT';
  return error;
}

// Finished full-size photo frames are a cache: they can always be rendered
// again from the source file. Release the oldest ones (never the item being
// exported or one with work in flight) until neededBytes fits the budget.
function _evictPhotoOutputs(item, neededBytes) {
  const fits = () => _retainedOutputBytes(item) + neededBytes <= MAX_RETAINED_OUTPUT_BYTES;
  if (fits()) return true;
  const evictable = state.items
    .filter(other => other !== item && !other.isVideo && other.canvas &&
      other.status === 'done' && !other.exportController)
    .sort((a, b) => (a.outputAt || 0) - (b.outputAt || 0));
  for (const other of evictable) {
    if (fits()) break;
    _releasePhotoOutputKeepingThumbnail(other);
  }
  return fits();
}

// A released photo is rendered again on demand. Its small framed card
// thumbnail still matches the current settings, so the card keeps showing it
// until a setting or EXIF edit makes it stale.
function _releasePhotoOutputKeepingThumbnail(item) {
  _releaseItemOutput(item);
  item.status = 'pending';
  item.framedThumbnailKept = true;
  updateItemStatus(item);
  updateItemPreview(item);
}

function _recordSourceSize(item, width, height) {
  if (!item || !(width > 0) || !(height > 0)) return;
  if (item.sourceWidth === width && item.sourceHeight === height) return;
  item.sourceWidth = width;
  item.sourceHeight = height;
  updateOutputEstimates();
}

function _retainedOutputBytes(excludeItem = null) {
  return state.items.reduce((sum, item) => {
    if (item === excludeItem) return sum;
    if (item.canvas) sum += item.canvas.width * item.canvas.height * 4;
    if (item.videoBlob) sum += item.videoBlob.size || 0;
    return sum;
  }, 0);
}

// ─── Settings persistence ─────────────────────────────────────────────────────
const SETTINGS_KEY = 'instaframe_settings';

function saveSettings() {
  try {
    const { watermarkAsset, ...settings } = state.settings;
    const toSave = Object.assign(settings, {
      isCustomColor:    state.isCustomColor,
      customColorValue: state.customColorValue,
    });
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(toSave));
  } catch (e) {}
}

function _syncPhotoQualityAvailability(format) {
  const qualityRow = document.getElementById('photoQualityRow');
  if (!qualityRow) return;
  const hidden = format === 'png';
  qualityRow.classList.toggle('row-hidden', hidden);
  qualityRow.hidden = hidden;
  qualityRow.querySelectorAll('input, select, button').forEach(control => {
    control.disabled = hidden;
  });
}

function _findRadioByValue(name, value) {
  return Array.from(document.getElementsByName(name)).find(control => (
    control instanceof HTMLInputElement &&
    control.type === 'radio' &&
    control.value === String(value)
  )) || null;
}

function restoreSettings() {
  let saved;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return;
    saved = JSON.parse(raw);
  } catch (e) { return; }

  // Custom color state
  if (saved.isCustomColor != null) state.isCustomColor = saved.isCustomColor;
  if (saved.customColorValue) {
    state.customColorValue = saved.customColorValue;
    const picker = document.getElementById('customColorPicker');
    if (picker) picker.value = saved.customColorValue;
  }

  // Frame color
  if (saved.frameColor != null) {
    if (saved.isCustomColor) {
      // Restore custom color button state
      updateCustomColorBtn(saved.customColorValue || saved.frameColor);
    } else {
      const standardColors = ['#ffffff', '#F0F0F0', '#9E9E9E', '#1a1a1a'];
      if (standardColors.includes(saved.frameColor)) {
        const r = _findRadioByValue('frameColor', saved.frameColor);
        if (r) r.checked = true;
      }
    }
  }

  // Range sliders
  [
    ['thicknessRange',    'thicknessRangeVal',    saved.thicknessScale,  v => parseFloat(v).toFixed(1) + '×'],
    ['imageOffsetRange',  'imageOffsetRangeVal',  saved.imageOffsetY,    v => parseFloat(v).toFixed(0) + '%'],
    ['shotOnFontRange',   'shotOnFontRangeVal',   saved.shotOnFontScale, v => parseFloat(v).toFixed(1) + '×'],
    ['exifFontRange',     'exifFontRangeVal',     saved.exifFontScale,   v => parseFloat(v).toFixed(1) + '×'],
    ['lineGapRange',      'lineGapRangeVal',      saved.lineGapScale,    v => parseFloat(v).toFixed(1) + '×'],
    ['textOffsetRange',   'textOffsetRangeVal',   saved.textOffsetY,     v => parseFloat(v).toFixed(1)],
    ['outerPaddingRange', 'outerPaddingRangeVal', saved.outerPadding,    v => v + '%'],
  ].forEach(([id, valId, val, fmt]) => {
    if (val == null) return;
    const el = document.getElementById(id);
    if (el) el.value = val;
    const valEl = document.getElementById(valId);
    if (valEl) valEl.textContent = fmt(val);
  });

  // Font family
  if (saved.fontFamily) {
    const el = document.getElementById('fontFamily');
    if (el) el.value = saved.fontFamily;
  }

  if (saved.textColorMode) {
    const mode = _findRadioByValue('textColorMode', saved.textColorMode);
    if (mode) mode.checked = true;
  }
  if (saved.textColor) {
    const picker = document.getElementById('textColorPicker');
    if (picker) picker.value = InstaFrameCore.normalizeHexColor(saved.textColor, '#FFFFFF');
  }
  const textPicker = document.getElementById('textColorPicker');
  if (textPicker) textPicker.disabled = (saved.textColorMode || 'auto') !== 'custom';

  const restoredMapOverlay = Boolean(saved.showMapOverlay && hasLocationNetworkConsent());

  // Checkboxes. Older saves had one bold and one italic switch for the
  // camera line: bold covered "Shot on" and the model, italic all three.
  const legacyBold = saved.cameraNameBold;
  const legacyItalic = saved.cameraNameItalic;
  [
    ['shotOnBold',       saved.shotOnBold ?? legacyBold],
    ['modelBold',        saved.modelBold ?? legacyBold],
    ['makerBold',        saved.makerBold],
    ['exifBold',         saved.exifBold],
    ['shotOnItalic',     saved.shotOnItalic ?? legacyItalic],
    ['modelItalic',      saved.modelItalic ?? legacyItalic],
    ['makerItalic',      saved.makerItalic ?? legacyItalic],
    ['exifItalic',       saved.exifItalic],
    ['showShotOn',       saved.showShotOn],
    ['showExifInfo',     saved.showExifInfo],
    ['showLocation',     saved.showLocation],
    ['showMapOverlay',   restoredMapOverlay],
  ].forEach(([id, val]) => {
    if (val == null) return;
    const el = document.getElementById(id);
    if (el) el.checked = val;
  });

  // Location position
  if (saved.locationPosition) {
    const r = _findRadioByValue('locationPos', saved.locationPosition);
    if (r) r.checked = true;
  }
  if (saved.mapOverlayPosition) {
    const r = _findRadioByValue('mapOverlayPos', saved.mapOverlayPosition);
    if (r) r.checked = true;
  }
  // Show/hide location position row and map overlay rows
  const locPosRow   = document.getElementById('locationPositionRow');
  if (locPosRow) locPosRow.classList.toggle('is-hidden', !saved.showLocation);
  const mapOvRow    = document.getElementById('mapOverlayRow');
  if (mapOvRow) mapOvRow.classList.toggle('is-hidden', !saved.showLocation);
  const mapOvOpRow  = document.getElementById('mapOverlayOpacityRow');
  if (mapOvOpRow) mapOvOpRow.classList.toggle('is-hidden', !(saved.showLocation && restoredMapOverlay));
  const mapOvPosRow = document.getElementById('mapOverlayPositionRow');
  if (mapOvPosRow) mapOvPosRow.classList.toggle('is-hidden', !(saved.showLocation && restoredMapOverlay));
  const locIconRow  = document.getElementById('locationIconRow');
  if (locIconRow) locIconRow.classList.toggle('is-hidden', !saved.showLocation);

  // Frame background mode
  if (saved.frameBackground) {
    const r = _findRadioByValue('frameBackground', saved.frameBackground);
    if (r) r.checked = true;
  }
  const watermarkPosition = _findRadioByValue('watermarkPosition', saved.watermarkPosition);
  if (watermarkPosition) watermarkPosition.checked = true;
  if (Number.isFinite(saved.watermarkSize)) document.getElementById('watermarkSize').value = saved.watermarkSize;
  if (Number.isFinite(saved.watermarkOpacity)) document.getElementById('watermarkOpacity').value = saved.watermarkOpacity;
  document.getElementById('watermarkTint').checked = saved.watermarkTint === true;
  document.getElementById('watermarkColor').value = InstaFrameCore.normalizeHexColor(saved.watermarkColor, '#ffffff');
  // Blur sliders
  if (saved.blurRadius != null) {
    const el = document.getElementById('blurRadiusRange');
    if (el) el.value = saved.blurRadius;
    const v = document.getElementById('blurRadiusVal');
    if (v) v.textContent = saved.blurRadius + 'px';
  }
  if (saved.blurStyle) {
    const el = document.getElementById('blurStyleSelect');
    if (el) el.value = saved.blurStyle;
  }
  if (saved.blurBrightness != null) {
    const el = document.getElementById('blurBrightnessRange');
    if (el) el.value = saved.blurBrightness;
    const v = document.getElementById('blurBrightnessVal');
    if (v) v.textContent = saved.blurBrightness + '%';
  }
  // Film preset and strength
  if (saved.filmPreset != null) {
    const preset = typeof FilmLook !== 'undefined' ? FilmLook.normalizePresetId(saved.filmPreset) : 'off';
    const el = document.getElementById('filmPresetSelect');
    if (el) el.value = preset;
    _syncFilmPresetChips(preset);
    const strengthRow = document.getElementById('filmStrengthRow');
    if (strengthRow) strengthRow.classList.toggle('is-hidden', preset === 'off');
  }
  if (saved.filmStrength != null) {
    const strength = typeof FilmLook !== 'undefined' ? FilmLook.normalizeStrength(saved.filmStrength) : 100;
    const el = document.getElementById('filmStrengthRange');
    if (el) el.value = strength;
    const v = document.getElementById('filmStrengthVal');
    if (v) v.textContent = strength + '%';
  }

  // Location icon style
  if (saved.locationIconStyle) {
    _syncLocationIconPicker(saved.locationIconStyle);
  }

  // Map overlay opacity
  if (saved.mapOverlayOpacity != null) {
    const pct = Math.round(saved.mapOverlayOpacity * 100);
    const opEl = document.getElementById('mapOverlayOpacityRange');
    if (opEl) opEl.value = pct;
    const opVal = document.getElementById('mapOverlayOpacityVal');
    if (opVal) opVal.textContent = pct + '%';
  }
  // Aspect ratio
  if (saved.aspectRatio) {
    const r = _findRadioByValue('aspectRatio', saved.aspectRatio);
    if (r) r.checked = true;
  }
  if (saved.aspectOrientation) {
    const r = _findRadioByValue('aspectOrientation', saved.aspectOrientation);
    if (r) r.checked = true;
  }

  // ── Export settings ──────────────────────────────────────────────────────
  // Photo format
  if (saved.exportPhotoFormat) {
    const r = _findRadioByValue('exportPhotoFormat', saved.exportPhotoFormat);
    if (r) {
      r.checked = true;
      _syncPhotoQualityAvailability(saved.exportPhotoFormat);
    }
  }
  // Photo quality
  if (saved.exportPhotoQuality != null) {
    const el = document.getElementById('photoQualityRange');
    if (el) { el.value = saved.exportPhotoQuality; }
    const valEl = document.getElementById('photoQualityRangeVal');
    if (valEl) valEl.textContent = saved.exportPhotoQuality + '%';
  }
  if (saved.exportSpatialMode) {
    const r = _findRadioByValue('exportSpatialMode', saved.exportSpatialMode);
    if (r) r.checked = true;
  }
  if (saved.spatialDepth != null) {
    const el = document.getElementById('spatialDepthRange');
    if (el) el.value = saved.spatialDepth;
    const valEl = document.getElementById('spatialDepthRangeVal');
    if (valEl) valEl.textContent = Number(saved.spatialDepth).toFixed(1) + '%';
  }
  // Video format: defer to after initVideoFormatOptions runs (handled there)
  state.settings.exportVideoFormat = saved.exportVideoFormat || '';
  if (saved.exportVideoFps != null) {
    const r = _findRadioByValue('exportVideoFps', saved.exportVideoFps);
    if (r) { r.checked = true; state.settings.exportVideoFps = Number(r.value); }
  }
  if (saved.videoMemoryMode != null) {
    const r = _findRadioByValue('videoMemoryMode', saved.videoMemoryMode);
    if (r) { r.checked = true; state.settings.videoMemoryMode = r.value; }
  }
  // Video bitrate
  if (saved.exportVideoBitrate != null) {
    const r = _findRadioByValue('exportVideoBitrate', saved.exportVideoBitrate);
    if (r) {
      r.checked = true;
      state.settings.exportVideoBitrate = r.value === 'source' ? 'source' : Number(r.value);
    }
  }
}

// ─── Settings ─────────────────────────────────────────────────────────────────
function markItemsPending(predicate = () => true) {
  const affected = state.items.filter(item =>
    predicate(item) && (item.status === 'done' || item.status === 'processing' || item.framedThumbnailKept)
  );
  if (affected.length) _abortGlobalExportForMutation();
  affected.forEach(item => {
    item.framedThumbnailKept = false;
    item.status = 'pending';
    item.progress = 0;
    _clearItemError(item);
    _releaseItemOutput(item);
    updateItemStatus(item);
    updateItemPreview(item);
  });
}

function markDoneItemsPending() {
  markItemsPending();
}

function _syncFilmPresetChips(preset, { focus = false } = {}) {
  const normalized = typeof FilmLook !== 'undefined' ? FilmLook.normalizePresetId(preset) : 'off';
  const chips = document.querySelectorAll('#filmPresetChips .film-preset-chip');
  chips.forEach(chip => {
    const active = chip.dataset.preset === normalized;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-checked', String(active));
    chip.tabIndex = active ? 0 : -1;
    if (active && focus) chip.focus();
  });
}

function _syncFrameBackgroundControls(mode) {
  const isFrameless = mode === 'none';
  document.getElementById('sidebarScroll').classList.toggle('frame-disabled', isFrameless);
  document.getElementById('frameColorRow').classList.toggle('is-hidden', mode !== 'color');
  document.getElementById('blurOptionsRow').classList.toggle('is-hidden', mode !== 'blur');
  const isDark = mode === 'color' && FrameEngine.isColorDark(state.settings.frameColor);
  document.getElementById('livePreviewCanvas').classList.toggle('frame-dark', isDark);
  const textToolBtn = document.getElementById('toolBtnText');
  if (textToolBtn) {
    textToolBtn.disabled = isFrameless;
    if (isFrameless && _mobileActiveTool === 'text') {
      _setMobileTool('frame');
    }
  }
}

let _watermarkLoad = null;
let _watermarkAssetRevision = 0;

function _syncWatermarkColorControls() {
  const { watermarkAsset, watermarkTint } = state.settings;
  document.getElementById('watermarkColorRow').classList.toggle('is-hidden', !watermarkAsset?.isSvg);
  document.getElementById('watermarkColor').disabled = !watermarkTint;
}

function _setWatermarkAsset(asset) {
  markDoneItemsPending();
  state.settings.watermarkAsset?.image.removeAttribute('src');
  state.settings.watermarkAsset = asset;
  _watermarkAssetRevision += 1;
  document.getElementById('watermarkFileName').textContent = asset?.filename || '';
  document.getElementById('watermarkOptions').classList.toggle('is-hidden', !asset);
  document.getElementById('removeWatermark').classList.toggle('is-hidden', !asset);
  _syncWatermarkColorControls();
  scheduleLivePreview();
}

async function _loadWatermark(file) {
  _watermarkLoad?.abort();
  const controller = new AbortController();
  _watermarkLoad = controller;
  try {
    if (file.size > 16_000_000) {
      showToast(t('msgWatermarkTooLarge'), 'error');
      return;
    }
    const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
    const source = isSvg && file.type !== 'image/svg+xml'
      ? file.slice(0, file.size, 'image/svg+xml')
      : file;
    const image = await FrameEngine.loadImage(source, { signal: controller.signal });
    if (controller.signal.aborted || !image.naturalWidth || !image.naturalHeight ||
        Math.max(image.naturalWidth, image.naturalHeight) > 4096) {
      image.removeAttribute('src');
      if (!controller.signal.aborted) showToast(t('msgWatermarkTooLarge'), 'error');
      return;
    }
    _setWatermarkAsset({ image, isSvg, filename: file.name });
  } catch (error) {
    if (!controller.signal.aborted) showToast(t('msgWatermarkInvalid'), 'error');
  } finally {
    if (_watermarkLoad === controller) _watermarkLoad = null;
  }
}

function applySettings(options = {}) {
  const recordHistory = options?.recordHistory !== false;
  const before = _createSettingsSnapshot();
  // Frame color (custom color button or radio swatches)
  if (state.isCustomColor) {
    state.settings.frameColor = state.customColorValue;
  } else {
    const colorRadio = document.querySelector('input[name="frameColor"]:checked');
    state.settings.frameColor = colorRadio ? colorRadio.value : '#F0F0F0';
  }

  // Frame background mode
  const bgRadio = document.querySelector('input[name="frameBackground"]:checked');
  state.settings.frameBackground = bgRadio ? bgRadio.value : 'color';
  _syncFrameBackgroundControls(state.settings.frameBackground);

  if (state.settings.frameBackground === 'blur') {
    state.settings.blurRadius     = parseInt(document.getElementById('blurRadiusRange')?.value || '20', 10);
    state.settings.blurStyle      = document.getElementById('blurStyleSelect')?.value || 'normal';
    state.settings.blurBrightness = parseInt(document.getElementById('blurBrightnessRange')?.value || '80', 10);
  }

  // Film preset and strength
  const filmPresetRaw = document.getElementById('filmPresetSelect')?.value || 'off';
  state.settings.filmPreset = typeof FilmLook !== 'undefined'
    ? FilmLook.normalizePresetId(filmPresetRaw)
    : 'off';
  _syncFilmPresetChips(state.settings.filmPreset);
  const filmStrengthRaw = document.getElementById('filmStrengthRange')?.value ?? '100';
  state.settings.filmStrength = typeof FilmLook !== 'undefined'
    ? FilmLook.normalizeStrength(filmStrengthRaw)
    : 100;
  const filmStrengthRow = document.getElementById('filmStrengthRow');
  if (filmStrengthRow) filmStrengthRow.classList.toggle('is-hidden', state.settings.filmPreset === 'off');

  state.settings.thicknessScale   = parseFloat(document.getElementById('thicknessRange').value);
  state.settings.imageOffsetY     = parseFloat(document.getElementById('imageOffsetRange').value);
  state.settings.fontFamily       = document.getElementById('fontFamily').value;
  const textColorMode = document.querySelector('input[name="textColorMode"]:checked');
  state.settings.textColorMode = textColorMode ? textColorMode.value : 'auto';
  state.settings.textColor = InstaFrameCore.normalizeHexColor(document.getElementById('textColorPicker')?.value, '#FFFFFF');
  const textColorPicker = document.getElementById('textColorPicker');
  if (textColorPicker) textColorPicker.disabled = state.settings.textColorMode !== 'custom';
  state.settings.shotOnFontScale  = parseFloat(document.getElementById('shotOnFontRange').value);
  state.settings.exifFontScale    = parseFloat(document.getElementById('exifFontRange').value);
  state.settings.lineGapScale     = parseFloat(document.getElementById('lineGapRange').value);
  state.settings.textOffsetY      = parseFloat(document.getElementById('textOffsetRange').value);
  TEXT_STYLE_SETTING_IDS.forEach(id => {
    state.settings[id] = !!document.getElementById(id)?.checked;
  });
  state.settings.showShotOn       = document.getElementById('showShotOn').checked;
  state.settings.showExifInfo     = document.getElementById('showExifInfo').checked;
  state.settings.cameraNameOnly   = false; // removed from UI; always false
  state.settings.showLocation     = document.getElementById('showLocation')?.checked ?? false;
  state.settings.outerPadding     = parseInt(document.getElementById('outerPaddingRange').value, 10);

  // Location icon style
  const activeIconBtn = document.querySelector('.icon-pick-btn.active');
  if (activeIconBtn) state.settings.locationIconStyle = activeIconBtn.dataset.icon || 'pin';

  const locPosRadio = document.querySelector('input[name="locationPos"]:checked');
  state.settings.locationPosition = locPosRadio ? locPosRadio.value : 'below-exif';

  // Map overlay settings
  state.settings.showMapOverlay    = document.getElementById('showMapOverlay')?.checked ?? false;
  state.settings.mapOverlayOpacity = parseInt(document.getElementById('mapOverlayOpacityRange')?.value || '70', 10) / 100;
  const mapOverlayPosRadio = document.querySelector('input[name="mapOverlayPos"]:checked');
  state.settings.mapOverlayPosition = mapOverlayPosRadio ? mapOverlayPosRadio.value : 'bottom-right';
  // Show/hide location position row, map overlay rows, and location icon row
  const locPosRow      = document.getElementById('locationPositionRow');
  const mapOvRow       = document.getElementById('mapOverlayRow');
  const mapOvOpRow     = document.getElementById('mapOverlayOpacityRow');
  const mapOvPosRow    = document.getElementById('mapOverlayPositionRow');
  const locIconRow     = document.getElementById('locationIconRow');
  if (locPosRow) locPosRow.classList.toggle('is-hidden', !state.settings.showLocation);
  if (mapOvRow) mapOvRow.classList.toggle('is-hidden', !state.settings.showLocation);
  if (locIconRow) locIconRow.classList.toggle('is-hidden', !state.settings.showLocation);
  if (mapOvOpRow) mapOvOpRow.classList.toggle('is-hidden', !(state.settings.showLocation && state.settings.showMapOverlay));
  if (mapOvPosRow) mapOvPosRow.classList.toggle('is-hidden', !(state.settings.showLocation && state.settings.showMapOverlay));

  state.settings.watermarkPosition = document.querySelector('input[name="watermarkPosition"]:checked').value;
  for (const id of ['watermarkSize', 'watermarkOpacity']) {
    const value = document.getElementById(id).value;
    state.settings[id] = Number(value);
    document.getElementById(id + 'Val').textContent = value + '%';
  }
  state.settings.watermarkTint = document.getElementById('watermarkTint').checked;
  state.settings.watermarkColor = document.getElementById('watermarkColor').value;
  _syncWatermarkColorControls();

  const ratioRadio = document.querySelector('input[name="aspectRatio"]:checked');
  state.settings.aspectRatio = ratioRadio ? ratioRadio.value : 'original';
  const orientationRadio = document.querySelector('input[name="aspectOrientation"]:checked');
  state.settings.aspectOrientation = orientationRadio ? orientationRadio.value : 'auto';

  // Export settings (photo only — video is handled separately)
  const pFmt = document.querySelector('input[name="exportPhotoFormat"]:checked');
  state.settings.exportPhotoFormat  = pFmt ? pFmt.value : 'jpeg';
  state.settings.exportPhotoQuality = parseInt(document.getElementById('photoQualityRange')?.value || '92', 10);
  const spatialMode = document.querySelector('input[name="exportSpatialMode"]:checked');
  state.settings.exportSpatialMode = spatialMode ? spatialMode.value : 'heic';
  state.settings.spatialDepth = parseFloat(document.getElementById('spatialDepthRange')?.value || '1');
  // (video export settings read via onVideoExportSettingChange)

  // Mark all done items as pending (frame settings changed → need re-render)
  markDoneItemsPending();

  if (recordHistory) _recordSettingsHistory(before);

  if (options?.interactive) {
    _syncCompareAvailability();
    _syncSamplePrint();
    scheduleLivePreview({ interactive: true });
    return;
  }

  saveSettings();
  updateUI();
  scheduleLivePreview({ immediate: !!options?.immediate });
}

function _syncDomWithStateSettings() {
  const s = state.settings;

  if (state.isCustomColor) {
    document.querySelectorAll('input[name="frameColor"]').forEach(r => { r.checked = false; });
    const picker = document.getElementById('customColorPicker');
    if (picker) picker.value = state.customColorValue || '#e8c49a';
    updateCustomColorBtn(state.customColorValue || '#e8c49a');
  } else {
    const r = document.querySelector(`input[name="frameColor"][value="${s.frameColor}"]`);
    if (r) r.checked = true;
    const btn = document.getElementById('customColorBtn');
    if (btn) btn.classList.remove('active');
  }

  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el != null && val != null) el.value = val;
  };
  const setChecked = (id, val) => {
    const el = document.getElementById(id);
    if (el && val != null) el.checked = !!val;
  };

  setVal('thicknessRange', s.thicknessScale);
  setVal('imageOffsetRange', s.imageOffsetY);
  setVal('shotOnFontRange', s.shotOnFontScale);
  setVal('exifFontRange', s.exifFontScale);
  setVal('lineGapRange', s.lineGapScale);
  setVal('textOffsetRange', s.textOffsetY);
  setVal('outerPaddingRange', s.outerPadding);
  setVal('fontFamily', s.fontFamily);
  setVal('textColorPicker', s.textColor || '#FFFFFF');
  setVal('photoQualityRange', s.exportPhotoQuality);

  TEXT_STYLE_SETTING_IDS.forEach(id => setChecked(id, s[id]));
  setChecked('showShotOn', s.showShotOn);
  setChecked('showExifInfo', s.showExifInfo);
  setChecked('showLocation', s.showLocation);
  setChecked('showMapOverlay', s.showMapOverlay);

  const textColorMode = document.querySelector(`input[name="textColorMode"][value="${s.textColorMode || 'auto'}"]`);
  if (textColorMode) textColorMode.checked = true;
  const textColorPicker = document.getElementById('textColorPicker');
  if (textColorPicker) textColorPicker.disabled = (s.textColorMode || 'auto') !== 'custom';

  const locPos = document.querySelector(`input[name="locationPos"][value="${s.locationPosition}"]`);
  if (locPos) locPos.checked = true;
  const mapOvPos = document.querySelector(`input[name="mapOverlayPos"][value="${s.mapOverlayPosition || 'bottom-right'}"]`);
  if (mapOvPos) mapOvPos.checked = true;
  const watermarkPosition = _findRadioByValue('watermarkPosition', s.watermarkPosition);
  if (watermarkPosition) watermarkPosition.checked = true;
  for (const id of ['watermarkSize', 'watermarkOpacity']) {
    setVal(id, s[id]);
    document.getElementById(id + 'Val').textContent = s[id] + '%';
  }
  setChecked('watermarkTint', s.watermarkTint);
  setVal('watermarkColor', s.watermarkColor);
  _syncWatermarkColorControls();
  const ratio = document.querySelector(`input[name="aspectRatio"][value="${s.aspectRatio}"]`);
  if (ratio) ratio.checked = true;
  const orientation = document.querySelector(`input[name="aspectOrientation"][value="${s.aspectOrientation || 'auto'}"]`);
  if (orientation) orientation.checked = true;
  const photoFmt = document.querySelector(`input[name="exportPhotoFormat"][value="${s.exportPhotoFormat}"]`);
  if (photoFmt) photoFmt.checked = true;
  const spatialMode = document.querySelector(`input[name="exportSpatialMode"][value="${s.exportSpatialMode || 'heic'}"]`);
  if (spatialMode) spatialMode.checked = true;
  setVal('spatialDepthRange', s.spatialDepth ?? 1);
  const videoFmt = document.querySelector(`input[name="exportVideoFormat"][value="${s.exportVideoFormat}"]`);
  if (videoFmt) videoFmt.checked = true;
  const bitrate = document.querySelector(`input[name="exportVideoBitrate"][value="${s.exportVideoBitrate}"]`);
  if (bitrate) bitrate.checked = true;
  const fps = _findRadioByValue('exportVideoFps', s.exportVideoFps);
  if (fps) fps.checked = true;
  const memoryMode = _findRadioByValue('videoMemoryMode', s.videoMemoryMode);
  if (memoryMode) memoryMode.checked = true;

  _syncPhotoQualityAvailability(s.exportPhotoFormat);

  const setText = (id, text) => {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  };
  setText('thicknessRangeVal', parseFloat(s.thicknessScale).toFixed(1) + '×');
  setText('imageOffsetRangeVal', parseFloat(s.imageOffsetY || 0).toFixed(0) + '%');
  setText('shotOnFontRangeVal', parseFloat(s.shotOnFontScale).toFixed(1) + '×');
  setText('exifFontRangeVal', parseFloat(s.exifFontScale).toFixed(1) + '×');
  setText('lineGapRangeVal', parseFloat(s.lineGapScale).toFixed(1) + '×');
  setText('textOffsetRangeVal', parseFloat(s.textOffsetY).toFixed(1));
  setText('outerPaddingRangeVal', parseInt(s.outerPadding, 10) + '%');
  setText('photoQualityRangeVal', parseInt(s.exportPhotoQuality, 10) + '%');
  setText('spatialDepthRangeVal', Number(s.spatialDepth ?? 1).toFixed(1) + '%');

  // Frame background mode
  const bgR = _findRadioByValue('frameBackground', s.frameBackground || 'color');
  if (bgR) bgR.checked = true;
  _syncFrameBackgroundControls(s.frameBackground);
  setVal('blurRadiusRange', s.blurRadius ?? 20);
  setText('blurRadiusVal', (s.blurRadius ?? 20) + 'px');
  setVal('blurBrightnessRange', s.blurBrightness ?? 80);
  setText('blurBrightnessVal', (s.blurBrightness ?? 80) + '%');
  const blurStyleEl = document.getElementById('blurStyleSelect');
  if (blurStyleEl) blurStyleEl.value = s.blurStyle || 'normal';

  const filmPreset = typeof FilmLook !== 'undefined' ? FilmLook.normalizePresetId(s.filmPreset) : 'off';
  const filmStrength = typeof FilmLook !== 'undefined' ? FilmLook.normalizeStrength(s.filmStrength) : 100;
  const filmPresetEl = document.getElementById('filmPresetSelect');
  if (filmPresetEl) filmPresetEl.value = filmPreset;
  _syncFilmPresetChips(filmPreset);
  setVal('filmStrengthRange', filmStrength);
  setText('filmStrengthVal', filmStrength + '%');
  const filmStrengthRow = document.getElementById('filmStrengthRow');
  if (filmStrengthRow) filmStrengthRow.classList.toggle('is-hidden', filmPreset === 'off');

  // Location icon
  _syncLocationIconPicker(s.locationIconStyle);

  const locPosRow = document.getElementById('locationPositionRow');
  if (locPosRow) locPosRow.classList.toggle('is-hidden', !s.showLocation);
  const mapOvRow = document.getElementById('mapOverlayRow');
  if (mapOvRow) mapOvRow.classList.toggle('is-hidden', !s.showLocation);
  const mapOvOpRow = document.getElementById('mapOverlayOpacityRow');
  if (mapOvOpRow) mapOvOpRow.classList.toggle('is-hidden', !(s.showLocation && s.showMapOverlay));
  const mapOvPosRow = document.getElementById('mapOverlayPositionRow');
  if (mapOvPosRow) mapOvPosRow.classList.toggle('is-hidden', !(s.showLocation && s.showMapOverlay));
  const locIconRow = document.getElementById('locationIconRow');
  if (locIconRow) locIconRow.classList.toggle('is-hidden', !s.showLocation);
}

function applySettingsSnapshot(snapshot) {
  if (!snapshot) return;
  _historyLocked = true;
  const nextSettings = { ...snapshot.settings, watermarkAsset: state.settings.watermarkAsset };
  if (nextSettings.showMapOverlay && !hasLocationNetworkConsent()) {
    nextSettings.showMapOverlay = false;
  }
  state.settings = nextSettings;
  state.isCustomColor = !!snapshot.isCustomColor;
  state.customColorValue = snapshot.customColorValue || state.customColorValue;
  _syncDomWithStateSettings();
  markDoneItemsPending();
  saveSettings();
  updateUI();
  applyPreviewTransform();
  scheduleLivePreview();
  _historyLocked = false;
}

function undoSettings() {
  if (_settingsUndoStack.length === 0) return;
  const prev = _settingsUndoStack.pop();
  _settingsRedoStack.push(_createSettingsSnapshot());
  if (_settingsRedoStack.length > SETTINGS_HISTORY_LIMIT) _settingsRedoStack.shift();
  applySettingsSnapshot(prev);
  updateHistoryButtons();
}

function redoSettings() {
  if (_settingsRedoStack.length === 0) return;
  const next = _settingsRedoStack.pop();
  _settingsUndoStack.push(_createSettingsSnapshot());
  if (_settingsUndoStack.length > SETTINGS_HISTORY_LIMIT) _settingsUndoStack.shift();
  applySettingsSnapshot(next);
  updateHistoryButtons();
}

// ─── Live EXIF Panel (left edge of preview, desktop only) ─────────────────────
function getSelectedPreviewItem() {
  return (state.selectedItemId && state.items.find(i => i.id === state.selectedItemId))
    || state.items[0]
    || null;
}

function _syncLiveLocationInput() {
  const input = document.getElementById('live-exif-location');
  if (!input) return;
  const item = getSelectedPreviewItem();
  const resolving = !!item && item.id === _liveDeviceLocationItemId;
  input.disabled = resolving;
  input.value = resolving ? '…' : (item?.exif?.location || '');
}

function updateLiveExifPanel() {
  const item = getSelectedPreviewItem();
  const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };
  if (!item) {
    setVal('live-exif-make', '');
    setVal('live-exif-model', '');
    setVal('live-exif-lens', '');
    setVal('live-exif-fl', '');
    setVal('live-exif-fn', '');
    setVal('live-exif-et', '');
    setVal('live-exif-iso', '');
    setVal('live-exif-location', '');
    _syncLiveLocationInput();
    return;
  }
  const ex = item.exif || {};
  setVal('live-exif-make',     ex.make);
  setVal('live-exif-model',    ex.model);
  setVal('live-exif-lens',     ex.lensModel);
  setVal('live-exif-fl',       ex.focalLength);
  setVal('live-exif-fn',       ex.fNumber);
  setVal('live-exif-et',       ex.exposureTime);
  setVal('live-exif-iso',      ex.iso);
  setVal('live-exif-location', ex.location);
  _syncLiveLocationInput();
}

function toggleLiveExifPanel() {
  const wrap = document.getElementById('previewExifWrap');
  if (!wrap) return;
  const open = !wrap.classList.contains('exif-open');
  setLiveExifPanelOpen(open);
  if (!_usesMobileLayout()) {
    const prefs = loadPrefs();
    prefs.exifEditorOpen = open;
    savePrefs(prefs);
  }
}

function setLiveExifPanelOpen(open) {
  const wrap = document.getElementById('previewExifWrap');
  if (!wrap) return;
  const dockedMobile = _usesMobileLayout()
    && !!document.getElementById('mobileExifSection')?.contains(document.getElementById('previewExifDrawer'));
  const effectiveOpen = dockedMobile ? true : open;
  wrap.classList.toggle('exif-open', effectiveOpen);
  document.querySelector('.preview-exif-drawer-header')?.setAttribute('aria-expanded', String(effectiveOpen));
  const content = document.getElementById('previewExifContent');
  if (content) {
    content.inert = !effectiveOpen;
    content.setAttribute('aria-hidden', String(!effectiveOpen));
  }
  if (effectiveOpen) updateLiveExifPanel();
  _syncPreviewControlAvailability();
}

let _liveExifApplyTimer = null;
let _liveExifPendingEdit = null;

function _readLiveExifEdit() {
  const getVal = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  return {
    make:         getVal('live-exif-make'),
    model:        getVal('live-exif-model'),
    lensModel:    getVal('live-exif-lens'),
    focalLength:  getVal('live-exif-fl'),
    fNumber:      getVal('live-exif-fn'),
    exposureTime: getVal('live-exif-et'),
    iso:          getVal('live-exif-iso'),
    location:     getVal('live-exif-location'),
  };
}

function _flushLiveExifEdit() {
  clearTimeout(_liveExifApplyTimer);
  _liveExifApplyTimer = null;
  const pending = _liveExifPendingEdit;
  _liveExifPendingEdit = null;
  if (pending && state.items.includes(pending.item)) {
    applyLiveExifEdit(pending.item, pending.nextExif);
  }
}

function scheduleLiveExifEditApply() {
  const item = getSelectedPreviewItem();
  if (!item) return;
  if (_liveExifPendingEdit?.item !== item) _flushLiveExifEdit();
  clearTimeout(_liveExifApplyTimer);
  _liveExifPendingEdit = { item, nextExif: _readLiveExifEdit() };
  _liveExifApplyTimer = setTimeout(_flushLiveExifEdit, 100);
}

function applyLiveExifEdit(item, nextExif) {
  const prevExif = item.exif || {};
  const changed =
    prevExif.make !== nextExif.make ||
    prevExif.model !== nextExif.model ||
    prevExif.lensModel !== nextExif.lensModel ||
    prevExif.focalLength !== nextExif.focalLength ||
    prevExif.fNumber !== nextExif.fNumber ||
    prevExif.exposureTime !== nextExif.exposureTime ||
    prevExif.iso !== nextExif.iso ||
    prevExif.location !== nextExif.location;
  if (!changed) return;

  _abortGlobalExportForMutation();

  if (!item.exif) item.exif = {};
  const locationChanged = prevExif.location !== nextExif.location;
  Object.assign(item.exif, nextExif);
  if (locationChanged) {
    item.exif.latitude = null;
    item.exif.longitude = null;
  }

  // Sync the per-card EXIF editor inputs if they exist
  const syncCard = (suffix, val) => { const el = document.getElementById(`${suffix}-${item.id}`); if (el) el.value = val; };
  syncCard('exif-make',     item.exif.make);
  syncCard('exif-model',    item.exif.model);
  syncCard('exif-lens',     item.exif.lensModel);
  syncCard('exif-fl',       item.exif.focalLength);
  syncCard('exif-fn',       item.exif.fNumber);
  syncCard('exif-et',       item.exif.exposureTime);
  syncCard('exif-iso',      item.exif.iso);
  syncCard('exif-location', item.exif.location);

  item.framedThumbnailKept = false;
  item.status = 'pending';
  _clearItemError(item);
  _releaseItemOutput(item);
  _invalidateItemCache(item.id);
  updateItemStatus(item);
  updateItemPreview(item);
  updateUI();
  scheduleLivePreview();
}

function _cancelLocationOperations(itemId = null) {
  if (!itemId || _resolveLiveLocationOperation?.itemId === itemId) {
    _resolveLiveLocationOperation?.controller.abort();
    _resolveLiveLocationOperation = null;
  }
  if (!itemId || _liveDeviceLocationTargetId === itemId) {
    _liveDeviceLocationController?.abort();
    _liveDeviceLocationController = null;
    _liveDeviceLocationTargetId = null;
    _liveDeviceLocationItemId = null;
    _liveDeviceLocationRequestId += 1;
    _syncLiveLocationInput();
  }
}

function _applyResolvedLocation(item, latitude, longitude, label) {
  if (!item) return;
  if (_liveExifPendingEdit?.item === item) _flushLiveExifEdit();
  _abortGlobalExportForMutation();
  if (!item.exif) item.exif = {};
  item.exif.latitude = latitude;
  item.exif.longitude = longitude;
  item.exif.location = label || InstaFrameCore.formatCoordinateLabel(latitude, longitude);
  const input = document.getElementById('live-exif-location');
  if (input && getSelectedPreviewItem()?.id === item.id) input.value = item.exif.location;
  const cardInput = document.getElementById(`exif-location-${item.id}`);
  if (cardInput) cardInput.value = item.exif.location;
  item.framedThumbnailKept = false;
  item.status = 'pending';
  _clearItemError(item);
  _releaseItemOutput(item);
  _invalidateItemCache(item.id);
  updateItemStatus(item);
  updateItemPreview(item);
  updateUI();
  scheduleLivePreview();
}

async function resolveLiveExifLocation() {
  const target = (() => {
    const item = getSelectedPreviewItem();
    return item ? {
      itemId: item.id,
      latitude: item.exif?.latitude,
      longitude: item.exif?.longitude,
    } : null;
  })();
  const { itemId, latitude, longitude } = target || {};
  if (latitude == null || longitude == null) {
    showToast(t('msgNoLocationCoordinates'), 'warn');
    return;
  }
  _resolveLiveLocationOperation?.controller.abort();
  const operation = { itemId, latitude, longitude, controller: new AbortController() };
  _resolveLiveLocationOperation = operation;
  const currentItem = () => {
    if (_resolveLiveLocationOperation !== operation || operation.controller.signal.aborted) return null;
    const item = state.items.find(candidate => candidate.id === itemId);
    return item?.exif?.latitude === latitude && item?.exif?.longitude === longitude ? item : null;
  };
  try {
    if (!await requestLocationNetworkConsent() || !currentItem()) return;
    const name = await reverseGeocode(latitude, longitude, { signal: operation.controller.signal });
    const item = currentItem();
    if (!item) return;
    if (!name) {
      showToast(t('msgLocationLookupFailed'), 'warn');
      return;
    }
    _applyResolvedLocation(item, latitude, longitude, name);
    showToast(t('msgLocationResolved'), 'success');
  } finally {
    if (_resolveLiveLocationOperation === operation) _resolveLiveLocationOperation = null;
  }
}

async function getLiveDeviceLocation() {
  if (!navigator.geolocation) { showToast(t('msgGeolocationUnsupported'), 'warn'); return; }
  const itemId = getSelectedPreviewItem()?.id;
  if (!itemId) return;
  _liveDeviceLocationController?.abort();
  const controller = new AbortController();
  _liveDeviceLocationController = controller;
  _liveDeviceLocationTargetId = itemId;
  const requestId = ++_liveDeviceLocationRequestId;
  _liveDeviceLocationItemId = null;
  _syncLiveLocationInput();
  if (!await requestLocationNetworkConsent()) {
    if (_liveDeviceLocationController === controller) _cancelLocationOperations(itemId);
    return;
  }
  if (requestId !== _liveDeviceLocationRequestId || controller.signal.aborted
    || !state.items.some(item => item.id === itemId)) return;
  _liveDeviceLocationItemId = itemId;
  _syncLiveLocationInput();

  const finish = () => {
    if (requestId !== _liveDeviceLocationRequestId || _liveDeviceLocationController !== controller
      || controller.signal.aborted) return null;
    const item = state.items.find(candidate => candidate.id === itemId) || null;
    _liveDeviceLocationController = null;
    _liveDeviceLocationTargetId = null;
    _liveDeviceLocationItemId = null;
    _syncLiveLocationInput();
    return item;
  };
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      if (requestId !== _liveDeviceLocationRequestId || controller.signal.aborted
        || !state.items.some(item => item.id === itemId)) return;
      const { latitude, longitude } = pos.coords;
      const name = await reverseGeocode(latitude, longitude, { signal: controller.signal });
      const item = finish();
      if (!item) return;
      _applyResolvedLocation(item, latitude, longitude, name || InstaFrameCore.formatCoordinateLabel(latitude, longitude));
    },
    () => {
      if (!finish()) return;
      showToast(t('msgGeolocationFailed'), 'warn');
    },
    { timeout: 10000 }
  );
}

// ─── Map Location Picker ──────────────────────────────────────────────────────
let _mapPickerMap    = null;
let _mapPickerMarker = null;
let _mapPickerLat    = null;
let _mapPickerLon    = null;
let _leafletLoadPromise = null;
let _mapPickerLocationRequestId = 0;
let _ipLocationController = null;
let _mapPickerConfirmController = null;

function _setMapPickerBusy(busy, statusKey = null) {
  const modal = document.getElementById('mapPickerModal');
  const container = document.getElementById('mapPickerContainer');
  const selectCenter = document.getElementById('selectMapCenterBtn');
  const confirm = document.getElementById('confirmMapLocationBtn');
  modal?.setAttribute('aria-busy', String(busy));
  if (container) {
    container.inert = busy;
    container.setAttribute('aria-disabled', String(busy));
  }
  if (selectCenter) selectCenter.disabled = busy;
  if (confirm) confirm.disabled = busy;
  if (statusKey) {
    const status = document.getElementById('mapPickerCoords');
    if (status) status.textContent = t(statusKey);
  }
}

function _ensureLeafletStylesheet() {
  const hasLeafletCss = !!document.querySelector('link[href*="leaflet.css"]');
  if (hasLeafletCss) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = _versionedAssetUrl('vendor/leaflet/leaflet.css');
  link.setAttribute('data-leaflet-runtime', '1');
  document.head.appendChild(link);
}

function _loadLeafletScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    let timeout = null;
    let settled = false;
    const cleanup = removeScript => {
      clearTimeout(timeout);
      script.onload = null;
      script.onerror = null;
      if (removeScript) script.remove();
    };
    const finish = (callback, value, removeScript = false) => {
      if (settled) return;
      settled = true;
      cleanup(removeScript);
      callback(value);
    };
    script.onload = () => {
      if (typeof L === 'undefined') {
        finish(reject, new Error('Leaflet runtime is unavailable'), true);
        return;
      }
      finish(resolve, true);
    };
    script.onerror = () => finish(reject, new Error('Leaflet script load failed'), true);
    try {
      script.src = _versionedAssetUrl(src);
      script.async = true;
      timeout = setTimeout(
        () => finish(reject, new Error('Leaflet script load timed out'), true),
        8_000
      );
      document.head.appendChild(script);
    } catch (error) {
      finish(reject, error, true);
    }
  });
}

async function ensureLeafletLoaded() {
  if (typeof L !== 'undefined') return true;
  if (_leafletLoadPromise) return _leafletLoadPromise;

  _leafletLoadPromise = (async () => {
    _ensureLeafletStylesheet();
    try {
      await _loadLeafletScript('vendor/leaflet/leaflet.js');
      return typeof L !== 'undefined';
    } catch (_) {
      return false;
    }
  })();

  const loaded = await _leafletLoadPromise;
  if (!loaded) _leafletLoadPromise = null;
  return loaded;
}

async function openMapPicker() {
  const modal = document.getElementById('mapPickerModal');
  if (!modal) return;
  const activeElement = document.activeElement;
  const previousFocus = activeElement && activeElement !== document.body
    ? activeElement
    : document.getElementById('openMapPickerBtn');
  if (!await requestLocationNetworkConsent()) return;
  _setModalOpen(modal, true);
  _setMapPickerBusy(true, 'mapLoading');
  modal._previousFocus = previousFocus;
  const locationRequestId = ++_mapPickerLocationRequestId;
  _mapPickerLat = null;
  _mapPickerLon = null;
  const coordsEl = document.getElementById('mapPickerCoords');
  document.getElementById('mapPickerCloseBtn')?.focus();
  const leafletReady = await ensureLeafletLoaded();
  if (locationRequestId !== _mapPickerLocationRequestId || !modal.classList.contains('open')) return;
  if (!leafletReady || typeof L === 'undefined') {
    closeMapPicker();
    showToast(t('msgMapLoadFailed'), 'error');
    return;
  }
  // Initialize Leaflet map in the next animation frame so the container
  // has a layout (width/height) before Leaflet tries to measure it.
  await new Promise(r => requestAnimationFrame(r));
  if (locationRequestId !== _mapPickerLocationRequestId || !modal.classList.contains('open')) return;

  // Initialize Leaflet map if not yet created
  if (!_mapPickerMap) {
    _mapPickerMap = L.map('mapPickerContainer').setView([35.6762, 139.6503], 10);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(_mapPickerMap);

    _mapPickerMap.on('click', e => _selectMapCoordinates(e.latlng));
  }

  // Force Leaflet to recalculate size after modal becomes visible
  _mapPickerMap.invalidateSize();
  setTimeout(() => { if (_mapPickerMap) _mapPickerMap.invalidateSize(); }, 120);

  // Pre-fill from current item's lat/lon if available
  const item = getSelectedPreviewItem();
  if (item && item.exif && item.exif.latitude != null && item.exif.longitude != null) {
    const lat = item.exif.latitude, lon = item.exif.longitude;
    _mapPickerLat = lat;
    _mapPickerLon = lon;
    _mapPickerMap.setView([lat, lon], 12);
    if (_mapPickerMarker) {
      _mapPickerMarker.setLatLng([lat, lon]);
    } else {
      _mapPickerMarker = L.marker([lat, lon]).addTo(_mapPickerMap);
    }
    if (coordsEl) coordsEl.textContent = `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}°${lon >= 0 ? 'E' : 'W'}`;
    _setMapPickerBusy(false);
    return;
  }

  if (coordsEl) coordsEl.textContent = t('mapClickHint');
  _setMapPickerBusy(false);

  // Try browser geolocation first, then IP-based fallback. The browser API has
  // no cancellation primitive, so a generation id prevents late callbacks
  // from restarting network work after the modal has closed.
  if (navigator.geolocation) {
    navigator.geolocation.getCurrentPosition(
      pos => {
        if (locationRequestId !== _mapPickerLocationRequestId || !modal.classList.contains('open') || !_mapPickerMap) return;
        const { latitude, longitude } = pos.coords;
        _mapPickerMap.setView([latitude, longitude], 12);
      },
      () => {
        if (locationRequestId === _mapPickerLocationRequestId && modal.classList.contains('open')) {
          void _fetchIpLocation(locationRequestId);
        }
      },
      { timeout: 5000 }
    );
  } else {
    void _fetchIpLocation(locationRequestId);
  }
}

async function _fetchIpLocation(locationRequestId = _mapPickerLocationRequestId) {
  if (!hasLocationNetworkConsent() || locationRequestId !== _mapPickerLocationRequestId) return;
  _ipLocationController?.abort();
  const controller = new AbortController();
  _ipLocationController = controller;
  try {
    const data = await _fetchLocationJson('https://ipapi.co/json/', {}, controller);
    const latitude = Number(data?.latitude);
    const longitude = Number(data?.longitude);
    const validCoordinates = Number.isFinite(latitude) && Math.abs(latitude) <= 90
      && Number.isFinite(longitude) && Math.abs(longitude) <= 180;
    if (validCoordinates && !controller.signal.aborted &&
        locationRequestId === _mapPickerLocationRequestId && _mapPickerMap) {
      _mapPickerMap.setView([latitude, longitude], 10);
    }
  } finally {
    if (_ipLocationController === controller) _ipLocationController = null;
  }
}

function _selectMapCoordinates({ lat, lng }) {
  _mapPickerLat = lat;
  _mapPickerLon = lng;
  if (_mapPickerMarker) _mapPickerMarker.setLatLng([lat, lng]);
  else if (_mapPickerMap) _mapPickerMarker = L.marker([lat, lng]).addTo(_mapPickerMap);
  const coordsEl = document.getElementById('mapPickerCoords');
  if (coordsEl) coordsEl.textContent = `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(4)}°${lng >= 0 ? 'E' : 'W'}`;
}

function _releaseMapPickerResources() {
  _mapPickerLocationRequestId += 1;
  _ipLocationController?.abort();
  _ipLocationController = null;
  _mapPickerConfirmController?.abort();
  _mapPickerConfirmController = null;
  if (_mapPickerMap) _mapPickerMap.remove();
  _mapPickerMap = null;
  _mapPickerMarker = null;
}

function closeMapPicker({ restoreFocus = true } = {}) {
  _releaseMapPickerResources();
  const modal = document.getElementById('mapPickerModal');
  if (modal) {
    _setModalOpen(modal, false);
    _setMapPickerBusy(false);
    const previousFocus = modal._previousFocus;
    modal._previousFocus = null;
    if (restoreFocus) _restoreModalTriggerFocus(previousFocus);
  }
}

async function confirmMapLocation() {
  if (_mapPickerConfirmController) return;
  if (_mapPickerLat == null || _mapPickerLon == null) {
    const coords = document.getElementById('mapPickerCoords');
    if (coords) {
      coords.textContent = '';
      void coords.offsetWidth;
      coords.textContent = t('msgMapSelectLocation');
    }
    return;
  }
  const lat = _mapPickerLat, lon = _mapPickerLon;
  const targetItemId = getSelectedPreviewItem()?.id || null;
  if (targetItemId) _cancelLocationOperations(targetItemId);
  const modal = document.getElementById('mapPickerModal');
  const locationRequestId = _mapPickerLocationRequestId;
  const controller = new AbortController();
  _mapPickerConfirmController = controller;
  _setMapPickerBusy(true, 'mapLocationLookup');
  try {
    // Resolve location name via reverse geocoding. Closing the modal aborts the
    // request and the generation check prevents a late response from updating
    // a different item or a newly opened picker.
    const name = await reverseGeocode(lat, lon, { signal: controller.signal });
    if (controller.signal.aborted || locationRequestId !== _mapPickerLocationRequestId || !modal?.classList.contains('open')) return;
    const locStr = name || InstaFrameCore.formatCoordinateLabel(lat, lon);

    // Store the selection on the item that owned this confirmation. A late
    // device-location callback cannot overwrite this explicit map choice.
    const item = state.items.find(candidate => candidate.id === targetItemId);
    if (item) _applyResolvedLocation(item, lat, lon, locStr);

    _mapPickerConfirmController = null;
    closeMapPicker();
  } finally {
    if (_mapPickerConfirmController === controller) {
      _mapPickerConfirmController = null;
      if (modal?.classList.contains('open')) _setMapPickerBusy(false);
    }
  }
}

// ─── Share Modal ───────────────────────────────────────────────────────────────
let _shareModalGeneration = 0;
let _shareCopyRequestId = 0;

function _buildSharePayload() {
  const url = window.location.href;
  const text = `InstaFrame — ${t('appSubtitle')}`;
  return { url, text };
}

function _refreshShareLinks() {
  const { url, text } = _buildSharePayload();
  const encUrl  = encodeURIComponent(url);
  const encText = encodeURIComponent(text);
  const links = {
    shareXBtn:        `https://twitter.com/intent/tweet?text=${encText}&url=${encUrl}`,
    shareFacebookBtn: `https://www.facebook.com/sharer/sharer.php?u=${encUrl}`,
    shareLineBtn:     `https://social-plugins.line.me/lineit/share?url=${encUrl}`,
    shareLinkedInBtn: `https://www.linkedin.com/sharing/share-offsite/?url=${encUrl}`,
  };
  Object.entries(links).forEach(([id, href]) => {
    const a = document.getElementById(id);
    if (a) a.href = href;
  });
  const input = document.getElementById('shareUrlInput');
  if (input) input.value = url;
}

function openShareAppModal() {
  const modal = document.getElementById('shareAppModal');
  if (!modal) return;
  _shareModalGeneration += 1;
  _refreshShareLinks();
  const status = document.getElementById('shareModalStatus');
  if (status) status.textContent = '';
  modal._previousFocus = document.activeElement;
  _setModalOpen(modal, true);
  document.getElementById('shareAppCloseBtn')?.focus();
}

function closeShareAppModal() {
  const modal = document.getElementById('shareAppModal');
  if (modal) {
    _shareModalGeneration += 1;
    _setModalOpen(modal, false);
    const previousFocus = modal._previousFocus;
    modal._previousFocus = null;
    _restoreModalTriggerFocus(previousFocus);
  }
}

function setupShareAppModal() {
  document.getElementById('shareAppBtn')?.addEventListener('click', openShareAppModal);
  document.getElementById('shareAppCloseBtn')?.addEventListener('click', closeShareAppModal);
  document.getElementById('shareAppModal')?.addEventListener('click', event => {
    if (event.target === event.currentTarget) closeShareAppModal();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !document.getElementById('shareAppModal')?.classList.contains('open')) return;
    event.preventDefault();
    closeShareAppModal();
  });
  document.getElementById('copyShareUrlBtn')?.addEventListener('click', async () => {
    const modal = document.getElementById('shareAppModal');
    const input = document.getElementById('shareUrlInput');
    const status = document.getElementById('shareModalStatus');
    const url = input?.value || window.location.href;
    const generation = _shareModalGeneration;
    const requestId = ++_shareCopyRequestId;
    const ownsResult = () => modal?.classList.contains('open')
      && generation === _shareModalGeneration
      && requestId === _shareCopyRequestId;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const tmp = document.createElement('textarea');
        tmp.value = url;
        tmp.style.position = 'fixed';
        tmp.style.opacity = '0';
        document.body.appendChild(tmp);
        let copied = false;
        try {
          tmp.select();
          copied = document.execCommand('copy');
        } finally {
          tmp.remove();
        }
        if (!copied) throw new Error('Legacy clipboard copy failed');
      }
      if (!ownsResult()) return;
      const message = t('msgLinkCopied');
      if (status) {
        status.textContent = '';
        void status.offsetWidth;
        status.textContent = message;
      }
      showToast(message, 'ok', { announce: false });
    } catch (_) {
      if (!ownsResult()) return;
      const message = t('msgCopyFailed');
      if (status) {
        status.textContent = '';
        void status.offsetWidth;
        status.textContent = message;
      }
      showToast(message, 'warn', { announce: false });
    }
  });
}


let _livePreviewTimer = null;
let _livePreviewRafId = null;
let _interactiveDragInFlight = false;
let _interactiveDragDirty = false;
let _activeSliderDrags = 0;
const INTERACTIVE_PREVIEW_MAX_PX_MOBILE = 800;
const INTERACTIVE_PREVIEW_MAX_PX_DESKTOP = 1280;

function _getInteractivePreviewLongEdge(pane) {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  const cssLongest = Math.max(pane?.clientWidth || 0, pane?.clientHeight || 0, 320);
  const cap = _usesMobileLayout() ? INTERACTIVE_PREVIEW_MAX_PX_MOBILE : INTERACTIVE_PREVIEW_MAX_PX_DESKTOP;
  return Math.min(PREVIEW_LAYOUT_LONG_EDGE, Math.max(480, Math.min(cap, Math.round(cssLongest * dpr))));
}

function _waitForPreviewResource(promise, signal) {
  if (signal.aborted) return Promise.reject(new DOMException('Preview cancelled', 'AbortError'));
  return new Promise((resolve, reject) => {
    let settled = false;
    const cleanup = () => signal.removeEventListener('abort', abort);
    const succeed = value => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(value);
    };
    const fail = error => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const abort = () => fail(new DOMException('Preview cancelled', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(promise).then(succeed, fail);
  });
}

function _cancelScheduledLivePreview() {
  clearTimeout(_livePreviewTimer);
  _livePreviewTimer = null;
  if (_livePreviewRafId !== null) {
    cancelAnimationFrame(_livePreviewRafId);
    _livePreviewRafId = null;
  }
  _interactiveDragDirty = false;
}

function scheduleLivePreview({ interactive = false, immediate = false } = {}) {
  if (_pageResourcesReleased) {
    _cancelScheduledLivePreview();
    _previewRenderController?.abort();
    _previewRenderController = null;
    _renderSeq += 1;
    return;
  }
  if (interactive) {
    clearTimeout(_livePreviewTimer);
    _livePreviewTimer = null;
    if (_interactiveDragInFlight) {
      _interactiveDragDirty = true;
      return;
    }
    if (_livePreviewRafId !== null) return;
    _livePreviewRafId = requestAnimationFrame(() => {
      _livePreviewRafId = null;
      if (_pageResourcesReleased) return;
      _interactiveDragInFlight = true;
      _interactiveDragDirty = false;
      const task = renderLivePreview({ interactive: true });
      _activeLivePreviewPromise = task;
      task
        .catch(_handleLivePreviewRenderFailure)
        .finally(() => {
          if (_activeLivePreviewPromise === task) _activeLivePreviewPromise = null;
          _interactiveDragInFlight = false;
          if (_interactiveDragDirty && _activeSliderDrags > 0 && !_pageResourcesReleased) {
            _interactiveDragDirty = false;
            scheduleLivePreview({ interactive: true });
          }
        });
    });
    return;
  }
  _cancelScheduledLivePreview();
  if (_videoPreviewItemId !== null) _cancelVideoCanvasPreviewFrame();
  _previewRenderController?.abort();
  _previewRenderController = null;
  // Invalidate work immediately, rather than waiting for the debounced render
  // to begin. A removed item must not be able to finish during this window and
  // reinsert a large canvas into the preview cache.
  _renderSeq += 1;
  const run = () => {
    _livePreviewTimer = null;
    const overlayKey = _videoThumbnailOverlayKey();
    state.items.filter(item => item.isVideo).forEach(item => _refreshVideoThumbnail(item, overlayKey));
    const task = renderLivePreview({ interactive: false });
    _activeLivePreviewPromise = task;
    task
      .then(() => { if (_spatialPreview.on) return _refreshSpatialPreview(); })
      .catch(_handleLivePreviewRenderFailure)
      .finally(() => {
        if (_activeLivePreviewPromise === task) _activeLivePreviewPromise = null;
      });
  };
  _livePreviewTimer = setTimeout(run, immediate ? 0 : 80);
}

// ─── Video Preview Bar ────────────────────────────────────────────────────────
function _formatVideoTime(secs) {
  if (!Number.isFinite(secs) || secs < 0) return '0:00';
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function setupVideoPreviewBar() {
  const video        = document.getElementById('livePreviewVideo');
  const playPauseBtn = document.getElementById('videoPlayPauseBtn');
  const playIcon     = document.getElementById('videoPlayIcon');
  const pauseIcon    = document.getElementById('videoPauseIcon');
  const seekRange    = document.getElementById('videoSeekRange');
  const currentEl    = document.getElementById('videoCurrentTime');
  const durationEl   = document.getElementById('videoDuration');
  const muteBtn      = document.getElementById('videoMuteBtn');
  const volIcon      = document.getElementById('videoVolIcon');
  const muteIcon     = document.getElementById('videoMuteIcon');
  const volumeRange  = document.getElementById('videoVolumeRange');
  const speedSelect  = document.getElementById('videoSpeedSelect');
  if (!video || !playPauseBtn || !seekRange) return;
  let lastAudibleVolume = video.volume > 0 ? video.volume : 1;

  function syncControlLabel(button, key) {
    if (!button) return;
    const label = t(key);
    button.dataset.i18n = key;
    button.setAttribute('aria-label', label);
    button.title = label;
  }

  function syncPlayPauseIcon() {
    const paused = video.paused || video.ended;
    if (playIcon)  playIcon.style.display  = paused ? '' : 'none';
    if (pauseIcon) pauseIcon.style.display = paused ? 'none' : '';
    syncControlLabel(playPauseBtn, paused ? 'videoPlay' : 'videoPause');
  }

  function syncMuteIcon() {
    const muted = video.muted || video.volume === 0;
    if (!muted && video.volume > 0) lastAudibleVolume = video.volume;
    if (volIcon)  volIcon.style.display  = muted ? 'none' : '';
    if (muteIcon) muteIcon.style.display = muted ? '' : 'none';
    if (volumeRange) volumeRange.value = video.muted ? '0' : String(video.volume);
    syncControlLabel(muteBtn, muted ? 'videoUnmute' : 'videoMute');
  }

  playPauseBtn.addEventListener('click', e => {
    e.stopPropagation();
    if (video.paused || video.ended) {
      if (video.ended) video.currentTime = 0;
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  });

  // Volume: slider adjusts level, mute button toggles
  if (muteBtn) {
    muteBtn.addEventListener('click', e => {
      e.stopPropagation();
      const muted = video.muted || video.volume === 0;
      if (muted) {
        if (video.volume === 0) video.volume = lastAudibleVolume || 1;
        video.muted = false;
      } else {
        lastAudibleVolume = video.volume;
        video.muted = true;
      }
      syncMuteIcon();
    });
  }
  if (volumeRange) {
    volumeRange.addEventListener('mousedown', e => e.stopPropagation());
    volumeRange.addEventListener('touchstart', e => e.stopPropagation());
    volumeRange.addEventListener('input', () => {
      const volume = parseFloat(volumeRange.value);
      if (volume > 0) lastAudibleVolume = volume;
      video.volume = volume;
      video.muted  = video.volume === 0;
      syncMuteIcon();
    });
  }

  // Playback speed: preview only (not applied to export)
  if (speedSelect) {
    speedSelect.addEventListener('mousedown', e => e.stopPropagation());
    speedSelect.addEventListener('change', () => {
      video.playbackRate = parseFloat(speedSelect.value);
    });
  }

  video.addEventListener('play', () => {
    syncPlayPauseIcon();
    const item = getSelectedPreviewItem();
    if (item?.isVideo) _startVideoCanvasPreview(item);
  });
  video.addEventListener('pause', () => {
    syncPlayPauseIcon();
    _cancelVideoCanvasPreviewFrame();
  });
  video.addEventListener('ended', () => {
    syncPlayPauseIcon();
    _cancelVideoCanvasPreviewFrame();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      _cancelVideoCanvasPreviewFrame();
      return;
    }
    const item = getSelectedPreviewItem();
    if (item?.isVideo && !video.paused && !video.ended) _startVideoCanvasPreview(item);
  });
  video.addEventListener('volumechange', syncMuteIcon);

  video.addEventListener('loadedmetadata', () => {
    if (durationEl) durationEl.textContent = _formatVideoTime(video.duration);
    seekRange.max   = String(video.duration || 100);
    seekRange.value = '0';
    if (currentEl) currentEl.textContent = _formatVideoTime(0);
    // Reset speed to 1× on new video
    if (speedSelect) { speedSelect.value = '1'; video.playbackRate = 1; }
    syncPlayPauseIcon();
    syncMuteIcon();
  });

  let _seeking = false;

  video.addEventListener('timeupdate', () => {
    if (!_seeking) seekRange.value = String(video.currentTime);
    if (currentEl) currentEl.textContent = _formatVideoTime(video.currentTime);
    const item = getSelectedPreviewItem();
    if (item?.isVideo && !video.paused && !video.ended && _videoPreviewFrameHandle === null) {
      _startVideoCanvasPreview(item);
    }
  });

  // Redraw after the browser has decoded the requested frame (even when paused).
  video.addEventListener('seeked', () => {
    const item = getSelectedPreviewItem();
    if (item && item.isVideo && _videoPreviewItemId === item.id) {
      _cancelVideoCanvasPreviewFrame();
      // Cancel a callback queued for the pre-seek frame before drawing the
      // newly selected current frame. A paused video may not emit another
      // decoded-frame callback until playback resumes.
      _startVideoCanvasPreview(item);
    }
  });

  seekRange.addEventListener('mousedown', e => {
    e.stopPropagation();
    _seeking = true;
  });
  seekRange.addEventListener('touchstart', e => {
    e.stopPropagation();
    _seeking = true;
  });
  seekRange.addEventListener('input', () => {
    const t = parseFloat(seekRange.value);
    video.currentTime = t;
    if (currentEl) currentEl.textContent = _formatVideoTime(t);
  });
  seekRange.addEventListener('change', () => { _seeking = false; });
  seekRange.addEventListener('mouseup',  () => { _seeking = false; });
  syncPlayPauseIcon();
  syncMuteIcon();
}

// ─── Preview Zoom & Pan ───────────────────────────────────────────────────────
function applyPreviewTransform() {
  _clearLivePreviewDetail();
  const transform = `scale(${previewZoom}) translate(${previewPan.x / previewZoom}px, ${previewPan.y / previewZoom}px)`;
  const canvas = document.getElementById('livePreviewCanvas');
  if (canvas) {
    canvas.style.transform = transform;
  }
}

function _isHorizontalPreviewZoomControl() {
  return window.matchMedia('(min-width: 1025px) and (max-height: 480px) and (orientation: landscape)').matches;
}

function _syncPreviewZoomControl() {
  const percent = Math.round(previewZoom * 100);
  const minZoom = InstaFrameCore.MIN_PREVIEW_ZOOM || 0.5;
  const maxZoom = InstaFrameCore.MAX_PREVIEW_ZOOM || 12;
  const range = document.getElementById('zoomRange');
  if (range) {
    range.setAttribute('aria-orientation', _isHorizontalPreviewZoomControl() ? 'horizontal' : 'vertical');
    const sliderValue = Math.round(InstaFrameCore.getPreviewSliderValueForZoom(previewZoom));
    const sliderMin = InstaFrameCore.PREVIEW_ZOOM_SLIDER_MIN || minZoom * 100;
    const sliderMax = InstaFrameCore.PREVIEW_ZOOM_SLIDER_MAX || maxZoom * 100;
    range.value = sliderValue;
    range.setAttribute('aria-valuenow', String(percent));
    range.setAttribute('aria-valuetext', `${percent}%`);
    range.style.setProperty(
      '--zoom-slider-progress',
      `${(sliderValue - sliderMin) / (sliderMax - sliderMin) * 100}%`
    );
  }
  const label = document.getElementById('zoomLabel');
  if (label) label.textContent = `${percent}%`;
  const zoomOut = document.getElementById('zoomOutBtn');
  const zoomIn = document.getElementById('zoomInBtn');
  if (zoomOut) zoomOut.disabled = previewZoom <= minZoom;
  if (zoomIn) zoomIn.disabled = previewZoom >= maxZoom;
}

function _clampPreviewZoom(zoom) {
  return Math.min(
    Math.max(zoom, InstaFrameCore.MIN_PREVIEW_ZOOM || 0.5),
    InstaFrameCore.MAX_PREVIEW_ZOOM || 12
  );
}

function _getPreviewTransformCenter() {
  const canvas = document.getElementById('livePreviewCanvas');
  const bounds = canvas?.getBoundingClientRect();
  if (!bounds?.width || !bounds?.height) return null;
  return {
    x: bounds.left + bounds.width / 2 - previewPan.x,
    y: bounds.top + bounds.height / 2 - previewPan.y,
  };
}

function setPreviewZoom(zoom, focalPoint = null) {
  const nextZoom = _clampPreviewZoom(zoom);
  const center = focalPoint && _getPreviewTransformCenter();
  if (center && Number.isFinite(focalPoint.x) && Number.isFinite(focalPoint.y)) {
    previewPan = InstaFrameCore.getPreviewPanForZoomFocus(
      previewPan.x,
      previewPan.y,
      previewZoom,
      nextZoom,
      focalPoint.x,
      focalPoint.y,
      focalPoint.x,
      focalPoint.y,
      center.x,
      center.y
    );
  }
  previewZoom = nextZoom;
  applyPreviewTransform();
  _syncPreviewZoomControl();
  updatePreviewViewModifiedState();
  // Every quality mode derives its backing density from zoom. Re-rendering is
  // required here; otherwise High/Max merely stretch their old bitmap in CSS.
  scheduleLivePreview();
}

function resetPreviewPan() {
  previewPan = { x: 0, y: 0 };
  applyPreviewTransform();
  updatePreviewViewModifiedState();
}

function resetPreviewView() {
  setPreviewZoom(1.0);
  resetPreviewPan();
  setPreviewQuality('auto');
  scheduleLivePreview();
}

// ─── Item Selection for Preview ───────────────────────────────────────────────
function selectItem(id, { switchMobileTab = true } = {}) {
  _flushLiveExifEdit();
  _clearCompareHold();
  state.selectedItemId = id;
  for (const item of state.items) {
    if (item.id !== id && !item.exportController) item.videoReadController?.abort();
  }
  for (const [itemId, entry] of _imgLoadEntries) {
    if (itemId === id) continue;
    entry.controller.abort();
    _imgLoadEntries.delete(itemId);
  }
  document.querySelectorAll('.image-card').forEach(c => c.classList.remove('selected-preview'));
  document.querySelectorAll('.card-preview').forEach(preview => preview.setAttribute('aria-pressed', 'false'));
  const el = document.getElementById(`item-${id}`);
  if (el) {
    el.classList.add('selected-preview');
    el.querySelector('.card-preview')?.setAttribute('aria-pressed', 'true');
  }
  // On mobile: close the Photos sheet when choosing a photo so the pinned preview stays unobstructed
  if (switchMobileTab && _usesMobileLayout() && _mobileOpenSheet === 'photos') {
    _closeMobileSheet({ restoreFocus: false });
    _queueLoadedMediaFocus();
  }
  _syncMobileFilmstripSelection();
  updateLiveExifPanel();
  updateOutputEstimates();
  scheduleLivePreview();
}

// ─── Preview Helpers ──────────────────────────────────────────────────────────
const PREVIEW_LAYOUT_LONG_EDGE = 6144;

function _resizeCanvasBackingStore(canvas, width, height) {
  const nextWidth = Math.max(0, Math.round(width));
  const nextHeight = Math.max(0, Math.round(height));
  if (canvas.width === nextWidth && canvas.height === nextHeight) return false;
  // Reset one axis before an aspect-ratio change. Setting the new width while
  // the old height is still active can briefly allocate a much larger bitmap.
  if (canvas.width > 0 && canvas.height > 0) {
    canvas.width = 0;
    canvas.height = 0;
  }
  canvas.width = nextWidth;
  canvas.height = nextHeight;
  return true;
}

/**
 * Stable hash of settings that affect composition. Preview quality is excluded:
 * it changes backing-store density only, never layout geometry.
 */
function _previewSettingsHash(settings = state.settings) {
  const s = settings;
  const filmActive = typeof FilmLook !== 'undefined' && FilmLook.isActive(s);
  const filmPresetKey = filmActive ? FilmLook.normalizePresetId(s.filmPreset) : 'off';
  const filmStrengthKey = filmActive ? FilmLook.normalizeStrength(s.filmStrength) : 0;
  return ['stable-layout-v2',
    s.frameColor, s.frameBackground, s.blurRadius, s.blurStyle, s.blurBrightness,
    filmPresetKey, filmStrengthKey,
    s.thicknessScale, s.imageOffsetY, s.fontFamily,
    s.shotOnFontScale, s.exifFontScale, s.lineGapScale, s.textOffsetY,
    ...TEXT_STYLE_SETTING_IDS.map(id => !!s[id]), s.textColorMode, s.textColor,
    s.showShotOn, s.showExifInfo, s.cameraNameOnly,
    s.showLocation, s.locationPosition, s.locationIconStyle, s.outerPadding, s.aspectRatio, s.aspectOrientation,
    s.showMapOverlay, s.mapOverlayOpacity, s.mapOverlayPosition,
    _watermarkAssetRevision, s.watermarkPosition, s.watermarkSize, s.watermarkOpacity, s.watermarkTint, s.watermarkColor,
  ].join('|');
}

function _releaseDecodedImageSource(image, objectUrl = null) {
  image?.removeAttribute?.('src');
  if (objectUrl) URL.revokeObjectURL(objectUrl);
}

/** Drop all cached data for one item (call on remove + EXIF edit). */
function _invalidateItemCache(itemId) {
  if (_compareCache.itemId === itemId) _clearCompareCache();
  _imgLoadEntries.get(itemId)?.controller.abort();
  _imgLoadEntries.delete(itemId);
  const transientImg = _transientPreviewImages.get(itemId);
  if (transientImg && typeof FilmLook !== 'undefined') FilmLook.invalidateSource(transientImg);
  _releaseDecodedImageSource(transientImg);
  _transientPreviewImages.delete(itemId);
  const e = _imgCache.get(itemId);
  if (e) {
    if (typeof FilmLook !== 'undefined') FilmLook.invalidateSource(e.img);
    _releaseDecodedImageSource(e.img, e.objUrl);
    _imgCache.delete(itemId);
  }
  _imgFailed.delete(itemId);
  for (const k of [..._frameCache.keys()]) {
    if (k.startsWith(`${itemId}|`)) {
      const canvas = _frameCache.get(k);
      if (canvas) { canvas.width = 0; canvas.height = 0; }
      _frameCache.delete(k);
    }
  }
}

function _releaseItemOutput(item) {
  if (!item) return;
  item.exportController?.abort();
  item.exportController = null;
  item.exportRunToken = null;
  item.thumbnailController?.abort();
  _cancelQueuedVideoThumbnail(item);
  item.thumbnailController = null;
  if (item.canvas && _compareCache.afterCanvas === item.canvas) {
    _compareCache.afterCanvas = null;
    _compareCache.afterHash = '';
    _compareCache.ownsAfterCanvas = false;
  }
  if (item.canvas) { item.canvas.width = 0; item.canvas.height = 0; }
  item.canvas = null;
  item.videoBlob = null;
  item.videoOutputSize = null;
}

/** Load image for an item, sharing in-flight decodes and keeping safe results for re-use. */
async function _loadPreviewImage(item, { retainUncached = false } = {}) {
  if (_imgFailed.has(item.id)) throw new Error('Image load previously failed');
  const cached = _imgCache.get(item.id);
  if (cached) return cached.img;
  const transient = _transientPreviewImages.get(item.id);
  if (transient) {
    _transientPreviewImages.delete(item.id);
    return transient;
  }
  const existingLoad = _imgLoadEntries.get(item.id);
  if (existingLoad) return existingLoad.promise;

  const controller = new AbortController();
  const promise = _queuePhotoDecode(
    item,
    controller.signal,
    () => _decodePreviewImage(item, controller.signal, retainUncached)
  )
    .finally(() => {
      if (_imgLoadEntries.get(item.id)?.promise === promise) _imgLoadEntries.delete(item.id);
    });
  _imgLoadEntries.set(item.id, { promise, controller });
  return promise;
}

async function _decodePreviewImage(item, signal, retainUncached) {
  let source;
  try {
    source = await _photoDecodeFile(item, signal);
  } catch (error) {
    if (error?.name !== 'AbortError') _imgFailed.add(item.id);
    throw error;
  }
  const objUrl = URL.createObjectURL(source);
  const img    = new Image();
  await new Promise((resolve, reject) => {
    let settled = false;
    let timeoutId = null;
    const cleanup = () => {
      clearTimeout(timeoutId);
      signal.removeEventListener('abort', abort);
    };
    const succeed = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const fail = error => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };
    const abort = () => {
      img.onload = null;
      img.onerror = null;
      img.removeAttribute('src');
      URL.revokeObjectURL(objUrl);
      fail(new DOMException('Image load cancelled', 'AbortError'));
    };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) { abort(); return; }
    img.onload  = succeed;
    img.onerror = () => fail(new Error('Image load error'));
    timeoutId = setTimeout(() => {
      img.onload = null;
      img.onerror = null;
      img.removeAttribute('src');
      URL.revokeObjectURL(objUrl);
      fail(new Error('Image load timed out'));
    }, PREVIEW_IMAGE_DECODE_GUARD_MS);
    try {
      img.src = objUrl;
      if (img.complete && img.naturalWidth) succeed();
    } catch (error) {
      fail(error);
    }
  }).catch(e => {
    _releaseDecodedImageSource(img, objUrl);
    if (e?.name !== 'AbortError') _imgFailed.add(item.id);
    throw e;
  });

  const imagePixels = img.naturalWidth * img.naturalHeight;
  if (imagePixels > MAX_SOURCE_IMAGE_PIXELS) {
    _releaseDecodedImageSource(img, objUrl);
    _imgFailed.add(item.id);
    throw _mediaResourceLimitError();
  }

  let cachedPixels = [..._imgCache.values()].reduce(
    (sum, entry) => sum + entry.img.naturalWidth * entry.img.naturalHeight,
    0
  );
  while (_imgCache.size && cachedPixels + imagePixels > MAX_PREVIEW_CACHE_PIXELS) {
    const firstKey = _imgCache.keys().next().value;
    const first = _imgCache.get(firstKey);
    cachedPixels -= first.img.naturalWidth * first.img.naturalHeight;
    _releaseDecodedImageSource(first.img, first.objUrl);
    _imgCache.delete(firstKey);
  }
  if (imagePixels > MAX_PREVIEW_CACHE_PIXELS) {
    URL.revokeObjectURL(objUrl);
    if (retainUncached) _transientPreviewImages.set(item.id, img);
    return img;
  }
  _imgCache.set(item.id, { img, objUrl });
  return img;
}

function _getPreviewStagePadding() {
  return _usesMobileLayout() ? 16 : 40;
}

function _refitLivePreviewCanvas() {
  const pane = document.getElementById('dropZone');
  const canvas = document.getElementById('livePreviewCanvas');
  if (!pane || !canvas || !pane.classList.contains('has-preview')) return;
  if (canvas.style.display === 'none' || !canvas.width || !canvas.height) return;
  const compW = Number(canvas.dataset.compositionWidth) || canvas.width;
  const compH = Number(canvas.dataset.compositionHeight) || canvas.height;
  if (!(compW > 0 && compH > 0)) return;
  const pad = _getPreviewStagePadding();
  const areaW = Math.max(pane.clientWidth - pad, 80);
  const areaH = Math.max(pane.clientHeight - pad, 60);
  const ratio = compH / compW;
  let dispW = Math.min(areaW, Math.round(areaH / ratio));
  let dispH = Math.round(dispW * ratio);
  if (dispH > areaH) { dispH = areaH; dispW = Math.round(areaH / ratio); }
  dispW = Math.max(dispW, 80);
  dispH = Math.max(dispH, 60);
  canvas.style.width = dispW + 'px';
  canvas.style.height = dispH + 'px';
}

/** Draw a rendered frame canvas into the live-preview canvas, DPR-aware. */
function _drawFrameToCanvas(canvas, pane, emptyEl, src, { interactive = false } = {}) {
  const pad = _getPreviewStagePadding();
  const areaW = Math.max(pane.clientWidth  - pad, 80);
  const areaH = Math.max(pane.clientHeight - pad, 60);
  const ratio = src.height / src.width;

  let dispW = Math.min(areaW, Math.round(areaH / ratio));
  let dispH = Math.round(dispW * ratio);
  if (dispH > areaH) { dispH = areaH; dispW = Math.round(areaH / ratio); }
  dispW = Math.max(dispW, 80);
  dispH = Math.max(dispH, 60);

  const backing = _getLivePreviewBackingScale(dispW, dispH);
  const backingScale = interactive
    ? Math.min(backing.scale, Math.min(window.devicePixelRatio || 1, 1.5))
    : backing.scale;

  _resizeCanvasBackingStore(
    canvas,
    Math.round(dispW * backingScale),
    Math.round(dispH * backingScale)
  );
  canvas.style.width  = dispW + 'px';
  canvas.style.height = dispH + 'px';
  canvas.dataset.previewQuality = backing.quality;
  canvas.dataset.previewBackingScale = backingScale.toFixed(3);
  canvas.dataset.previewPixelBudget = String(backing.pixelBudget);
  canvas.dataset.compositionWidth = String(src.width);
  canvas.dataset.compositionHeight = String(src.height);
  canvas.dataset.previewSourceLimit = src.dataset.previewSourceLimit || '';
  if (interactive) canvas.dataset.previewInteractive = 'true';
  else delete canvas.dataset.previewInteractive;

  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas rendering is unavailable');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  } catch (cause) {
    _resizeCanvasBackingStore(canvas, 0, 0);
    const error = new Error('Live preview canvas rendering failed');
    error.code = 'PREVIEW_RENDER_FAILED';
    error.cause = cause;
    throw error;
  }

  // Fade in only on first appearance
  const firstShow = canvas.style.display === 'none' || canvas.style.display === '';
  if (firstShow) canvas.style.opacity = '0';
  canvas.style.display = 'block';
  if (firstShow) { void canvas.offsetWidth; canvas.style.opacity = '1'; }

  if (emptyEl) emptyEl.style.display = 'none';
  pane.classList.add('has-preview');
  _showLayoutIssues(src.layoutIssues);
  _syncPreviewControlAvailability();
  _settleLoadedMediaFocus();
}

function _clearLivePreviewDetail() {
  const detail = document.getElementById('livePreviewDetailCanvas');
  const canvas = document.getElementById('livePreviewCanvas');
  if (detail) {
    detail.style.display = 'none';
    _resizeCanvasBackingStore(detail, 0, 0);
  }
  if (canvas) {
    delete canvas.dataset.previewDetailDensity;
    delete canvas.dataset.previewDetailPixels;
  }
}

function _drawVisiblePreviewDetail(canvas, pane, src) {
  // The 3D preview alternates whole eyes; a 2D detail layer would cover them.
  if (_spatialPreview.on && _isSpatialItem(getSelectedPreviewItem())) {
    _clearLivePreviewDetail();
    return;
  }
  const detail = document.getElementById('livePreviewDetailCanvas');
  if (_previewGestureActive || !detail || !canvas.width || !canvas.height || !src?.width || !src?.height) return;
  const canvasRect = canvas.getBoundingClientRect();
  const paneRect = pane.getBoundingClientRect();
  const plan = InstaFrameCore.getVisiblePreviewDetailPlan({
    sourceWidth: src.width,
    sourceHeight: src.height,
    canvasRect,
    viewportRect: paneRect,
    baseBackingWidth: canvas.width,
    baseBackingHeight: canvas.height,
    devicePixelRatio: window.devicePixelRatio,
    maxPixels: MAX_LIVE_PREVIEW_DETAIL_PIXELS,
  });
  if (!plan) return;

  _resizeCanvasBackingStore(detail, plan.pixelWidth, plan.pixelHeight);
  detail.style.left = `${plan.left - paneRect.left}px`;
  detail.style.top = `${plan.top - paneRect.top}px`;
  detail.style.width = `${plan.width}px`;
  detail.style.height = `${plan.height}px`;

  const radius = (parseFloat(getComputedStyle(canvas).borderTopLeftRadius) || 0) * previewZoom;
  const atLeft = Math.abs(plan.left - canvasRect.left) < 0.5;
  const atTop = Math.abs(plan.top - canvasRect.top) < 0.5;
  const atRight = Math.abs(plan.left + plan.width - canvasRect.right) < 0.5;
  const atBottom = Math.abs(plan.top + plan.height - canvasRect.bottom) < 0.5;
  detail.style.borderTopLeftRadius = atLeft && atTop ? `${radius}px` : '0';
  detail.style.borderTopRightRadius = atRight && atTop ? `${radius}px` : '0';
  detail.style.borderBottomRightRadius = atRight && atBottom ? `${radius}px` : '0';
  detail.style.borderBottomLeftRadius = atLeft && atBottom ? `${radius}px` : '0';

  try {
    const context = detail.getContext('2d');
    if (!context) throw new Error('Canvas rendering is unavailable');
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(
      src,
      plan.sourceX,
      plan.sourceY,
      plan.sourceWidth,
      plan.sourceHeight,
      0,
      0,
      detail.width,
      detail.height
    );
  } catch (_) {
    // The detail layer is an optional high-zoom enhancement. Keep the base
    // preview usable and immediately release a failed detail backing store.
    _clearLivePreviewDetail();
    return;
  }
  detail.style.display = 'block';
  canvas.dataset.previewDetailDensity = plan.density.toFixed(3);
  canvas.dataset.previewDetailPixels = String(detail.width * detail.height);
}

// ─── Canvas-based Video Preview ──────────────────────────────────────────────

function _cancelVideoCanvasPreviewFrame() {
  _videoPreviewFrameGeneration += 1;
  if (_videoPreviewFrameHandle === null) return;
  const handle = _videoPreviewFrameHandle;
  const mode = _videoPreviewFrameMode;
  _videoPreviewFrameHandle = null;
  _videoPreviewFrameMode = null;
  const video = document.getElementById('livePreviewVideo');
  try {
    if (mode === 'video' && typeof video?.cancelVideoFrameCallback === 'function') {
      video.cancelVideoFrameCallback(handle);
    } else if (mode === 'timeout') {
      clearTimeout(handle);
    } else {
      cancelAnimationFrame(handle);
    }
  } catch (_) { /* best-effort cancellation; generation invalidates late callbacks */ }
}

function _scheduleVideoCanvasPreviewFrame(video, callback, waitingForData = false) {
  const generation = ++_videoPreviewFrameGeneration;
  const guardedCallback = (...args) => {
    if (generation !== _videoPreviewFrameGeneration) return;
    _videoPreviewFrameHandle = null;
    _videoPreviewFrameMode = null;
    callback(...args);
  };
  // requestVideoFrameCallback is tied to frame presentation and is not
  // guaranteed to fire for a newly loaded video that remains paused. Poll only
  // the readiness phase so the first decoded frame appears deterministically;
  // subsequent playback frames still use the decoded-frame callback below.
  if (waitingForData) {
    _videoPreviewFrameMode = 'timeout';
    _videoPreviewFrameHandle = setTimeout(guardedCallback, 100);
    return;
  }
  if (!video._previewVideoFrameCallbacksUnavailable &&
      typeof video.requestVideoFrameCallback === 'function') {
    try {
      _videoPreviewFrameMode = 'video';
      _videoPreviewFrameHandle = video.requestVideoFrameCallback(guardedCallback);
      return;
    } catch (_) {
      video._previewVideoFrameCallbacksUnavailable = true;
    }
  }
  _videoPreviewFrameMode = 'animation';
  _videoPreviewFrameHandle = requestAnimationFrame(guardedCallback);
}

function _stopVideoCanvasPreview() {
  _cancelVideoCanvasPreviewFrame();
  _videoPreviewItemId = null;
}

function _clearLiveVideoReadinessGuard(video) {
  if (!video) return;
  clearTimeout(video._previewReadinessGuard);
  video._previewReadinessGuard = null;
}

function _clearLiveVideoSourceHandlers(video) {
  if (!video) return;
  _clearLiveVideoReadinessGuard(video);
  if (video._previewErrorHandler) {
    video.removeEventListener('error', video._previewErrorHandler);
    video._previewErrorHandler = null;
  }
}

function _setLivePreviewError(message = '') {
  const error = document.getElementById('livePreviewError');
  if (!error) return;
  if (message) {
    _showLayoutIssues([]);
    error.hidden = false;
    error.textContent = message;
    _syncCompareAvailability();
    const toast = document.getElementById('toast');
    if (toast?.textContent === message && toast.getAttribute('role') === 'alert') {
      toast.removeAttribute('role');
      toast.removeAttribute('aria-live');
    }
    return;
  }
  error.hidden = true;
  error.textContent = '';
  _syncCompareAvailability();
}

function _handleLivePreviewRenderFailure(error) {
  if (error?.name === 'AbortError') return;
  _clearLivePreviewDetail();
  const canvas = document.getElementById('livePreviewCanvas');
  const pane = document.getElementById('dropZone');
  if (canvas) {
    _resizeCanvasBackingStore(canvas, 0, 0);
    canvas.style.display = 'none';
    canvas.style.opacity = '';
  }
  pane?.classList.remove('has-preview');
  _syncPreviewControlAvailability();
  _setLivePreviewError(t('msgPreviewUnavailable'));
}

function _disposeLiveVideoSource() {
  _stopVideoCanvasPreview();
  const video = document.getElementById('livePreviewVideo');
  if (!video) return;
  _clearLiveVideoSourceHandlers(video);
  video._previewSourceGeneration = (video._previewSourceGeneration || 0) + 1;
  const objUrl = video._objUrl;
  video._objUrl = null;
  video._srcId = null;
  try { video.pause(); } catch (_) { /* best-effort media teardown */ }
  try { video.removeAttribute('src'); } catch (_) { /* best-effort media teardown */ }
  try { video.load(); } catch (_) { /* best-effort media teardown */ }
  if (objUrl) URL.revokeObjectURL(objUrl);
}

function _videoPreviewFailureMessage(item) {
  const failure = item.previewFailure;
  const message = failure.readFailed ? t('msgVideoReadRetryFailed')
    : tf(failure.timedOut ? 'msgVideoPreviewTimeout' : 'msgVideoPreviewFailed', { name: item.file.name });
  return failure.details ? `${message}\n${tf('msgVideoPreviewDetails', { details: failure.details })}` : message;
}

function _releaseVideoReadRecovery(item) {
  item.videoReadController?.abort();
  item.videoReadSource = null;
  item.videoReadAttempted = false;
}

// Some file-picker-backed sources can fail when the media element reads them.
// On that specific failure, make one bounded, byte-backed copy and reuse it
// for preview and export. Reading can still fail if the original is unavailable.
function _startVideoReadRecovery(item) {
  if (item.videoReadPromise || item.videoReadAttempted) return;
  item.videoReadAttempted = true;
  for (const other of state.items) {
    if (other !== item) _releaseVideoReadRecovery(other);
  }
  const controller = new AbortController();
  item.videoReadController = controller;
  let timedOut = false;
  let recovered = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, VIDEO_READ_COPY_GUARD_MS);
  const task = (async () => {
    const parts = [];
    for (let offset = 0; offset < item.file.size; offset += VIDEO_READ_COPY_CHUNK_BYTES) {
      const end = Math.min(item.file.size, offset + VIDEO_READ_COPY_CHUNK_BYTES);
      const bytes = await _waitForPreviewResource(item.file.slice(offset, end).arrayBuffer(), controller.signal);
      if (bytes.byteLength !== end - offset) throw new Error('Incomplete video file read');
      parts.push(new Blob([bytes]));
    }
    if (controller.signal.aborted || !state.items.includes(item) || _pageResourcesReleased) {
      throw new DOMException('Video read cancelled', 'AbortError');
    }
    item.videoReadSource = new File(parts, item.file.name, { type: item.file.type, lastModified: item.file.lastModified });
    recovered = true;
  })().catch(error => {
    if (error?.name === 'AbortError' && !timedOut) {
      item.videoReadAttempted = false;
      return;
    }
    if (item.previewFailure) {
      const diagnostic = timedOut ? 'Video file read timed out' : `${error?.name || 'Error'}: ${error?.message || 'Video file read failed'}`;
      item.previewFailure.details = [item.previewFailure.details, diagnostic].filter(Boolean).join(' · ');
      item.previewFailure.readFailed = true;
    }
  }).finally(() => {
    clearTimeout(timer);
    if (item.videoReadController === controller) item.videoReadController = null;
    if (item.videoReadPromise === task) item.videoReadPromise = null;
    if (_pageResourcesReleased || !state.items.includes(item) || state.selectedItemId !== item.id || item.exportController) return;
    if (recovered) scheduleLivePreview();
    else if (item.previewFailure) _setLivePreviewError(_videoPreviewFailureMessage(item));
  });
  item.videoReadPromise = task;
}

function _failLiveVideoPreview(itemId, generation, { timedOut = false, error = null } = {}) {
  const video = document.getElementById('livePreviewVideo');
  if (!video || video._srcId !== itemId || video._previewSourceGeneration !== generation) return;
  const item = state.items.find(candidate => candidate.id === itemId);
  const mediaError = video.error;
  const details = [error?.name, error?.code, error?.message, mediaError?.code && `MediaError ${mediaError.code}`, mediaError?.message]
    .filter(value => (typeof value === 'string' || typeof value === 'number') && String(value).trim())
    .filter((value, index, values) => values.indexOf(value) === index)
    .join(' · ');
  const readiness = timedOut
    ? `readyState=${video.readyState}, networkState=${video.networkState}, ${video.videoWidth}×${video.videoHeight}`
    : '';
  _disposeLiveVideoSource();

  const canvas = document.getElementById('livePreviewCanvas');
  if (canvas) {
    _resizeCanvasBackingStore(canvas, 0, 0);
    canvas.style.width = '';
    canvas.style.height = '';
    canvas.style.display = 'none';
    canvas.style.opacity = '';
    canvas.style.transform = '';
  }
  const dropZone = document.getElementById('dropZone');
  dropZone?.classList.remove('has-video');
  dropZone?.classList.remove('has-preview');
  _syncPreviewControlAvailability();

  if (!item) return;
  // A separate thumbnail or export may have decoded successfully. Do not
  // classify an isolated preview failure as a damaged input or failed export.
  item.previewFailure = { timedOut, details: [details, readiness].filter(Boolean).join(' · ') };
  if (mediaError?.code === 2 && !item.videoReadAttempted) {
    _setLivePreviewError(t('msgVideoReadRetry'));
    _startVideoReadRecovery(item);
    return;
  }
  _setLivePreviewError(_videoPreviewFailureMessage(item));
}

function _armLiveVideoSourceHandlers(video, item) {
  _clearLiveVideoSourceHandlers(video);
  const generation = (video._previewSourceGeneration || 0) + 1;
  video._previewSourceGeneration = generation;
  video._previewErrorHandler = () => _failLiveVideoPreview(item.id, generation);
  video.addEventListener('error', video._previewErrorHandler);
  video._previewReadinessGuard = setTimeout(
    () => _failLiveVideoPreview(item.id, generation, { timedOut: true }),
    LIVE_VIDEO_PREVIEW_GUARD_MS
  );
  return generation;
}

function _drawLiveVideoFrame(item, video, canvas, pane) {
  const effectiveSettings = _isCompareActive() ? _beforeSettings(state.settings) : state.settings;
  const layout = FrameEngine.computeVideoFrameLayout(
    video.videoWidth, video.videoHeight, effectiveSettings, item.exif || {}
  );

  const pad = _getPreviewStagePadding();
  const areaW = Math.max(pane.clientWidth  - pad, 80);
  const areaH = Math.max(pane.clientHeight - pad, 60);
  const ratio = layout.canvasH / layout.canvasW;

  let dispW = Math.min(areaW, Math.round(areaH / ratio));
  let dispH = Math.round(dispW * ratio);
  if (dispH > areaH) { dispH = areaH; dispW = Math.round(areaH / ratio); }
  dispW = Math.max(dispW, 80);
  dispH = Math.max(dispH, 60);

  const backingScale = _getLivePreviewBackingScale(dispW, dispH).scale;

  const targetW = Math.round(dispW * backingScale);
  const targetH = Math.round(dispH * backingScale);

  canvas.dataset.compositionWidth = String(layout.canvasW);
  canvas.dataset.compositionHeight = String(layout.canvasH);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    _resizeCanvasBackingStore(canvas, targetW, targetH);
    canvas.style.width  = dispW + 'px';
    canvas.style.height = dispH + 'px';
  }

  const firstShow = canvas.style.display === 'none' || canvas.style.display === '';
  if (firstShow) canvas.style.opacity = '0';
  canvas.style.display = 'block';
  if (firstShow) { void canvas.offsetWidth; canvas.style.opacity = '1'; }

  const ctx = canvas.getContext('2d');
  const pausedKey = (video.paused || video.ended)
    ? `${item.id}|${video.currentTime.toFixed(4)}|${targetW}x${targetH}|${_previewSettingsHash()}`
    : '';
  if (!_isCompareActive() && pausedKey &&
      _compareCache.videoPausedKey === pausedKey &&
      _compareCache.videoPausedAfterCanvas?.width === targetW &&
      _compareCache.videoPausedAfterCanvas?.height === targetH) {
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(_compareCache.videoPausedAfterCanvas, 0, 0, targetW, targetH);
  } else {
    ctx.save();
    ctx.scale(targetW / layout.canvasW, targetH / layout.canvasH);
    FrameEngine.drawVideoFrameSync(ctx, video, item.exif || {}, effectiveSettings, layout);
    ctx.restore();
    if (!_isCompareActive() && pausedKey && _isFilmCompareAvailable()) {
      const snap = _snapshotCanvas(canvas);
      if (snap) {
        if (_compareCache.videoPausedAfterCanvas) {
          _compareCache.videoPausedAfterCanvas.width = 0;
          _compareCache.videoPausedAfterCanvas.height = 0;
        }
        _compareCache.videoPausedAfterCanvas = snap;
        _compareCache.videoPausedKey = pausedKey;
      }
    }
  }
  _showLayoutIssues(layout.layoutIssues);
  _clearLiveVideoReadinessGuard(video);
  applyPreviewTransform();
}

function _redrawLiveVideoFrameNow() {
  const item = getSelectedPreviewItem();
  const video = document.getElementById('livePreviewVideo');
  const canvas = document.getElementById('livePreviewCanvas');
  const pane = document.getElementById('dropZone');
  if (!item?.isVideo || !video || !canvas || !pane) return;
  if (!video.videoWidth || !video.videoHeight || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return;
  try {
    _drawLiveVideoFrame(item, video, canvas, pane);
  } catch (error) {
    _failLiveVideoPreview(item.id, video._previewSourceGeneration, { error });
  }
}

/**
 * Render decoded video frames (with EXIF text overlay) onto livePreviewCanvas.
 * Modern browsers schedule one draw per decoded frame; older browsers use a
 * bounded requestAnimationFrame fallback.
 * The hidden <video> element is used purely as a data/audio source.
 */
function _startVideoCanvasPreview(item) {
  if (_videoPreviewItemId === item.id && _videoPreviewFrameHandle !== null) return;
  if (_videoPreviewItemId !== item.id) {
    _stopVideoCanvasPreview();
    _videoPreviewItemId = item.id;
  }

  const video  = document.getElementById('livePreviewVideo');
  const canvas = document.getElementById('livePreviewCanvas');
  const pane   = document.getElementById('dropZone');
  if (!video || !canvas || !pane) return;
  let fallbackLastMediaTime = -1;
  let fallbackUnchangedFrames = 0;

  function drawFrame() {
    if (!video.videoWidth || !video.videoHeight || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      // A decoded video frame is not ready yet — draw loading placeholder
      const areaW = Math.max(pane.clientWidth  - 40, 80);
      const areaH = Math.max(pane.clientHeight - 40, 60);
      if (canvas.style.display === 'none' || canvas.style.display === '') {
        const backingScale = _getLivePreviewBackingScale(areaW, areaH).scale;
        _resizeCanvasBackingStore(
          canvas,
          Math.round(areaW * backingScale),
          Math.round(areaH * backingScale)
        );
        canvas.style.width  = areaW + 'px';
        canvas.style.height = areaH + 'px';
        canvas.style.display = 'block';
        const ctx = canvas.getContext('2d');
        const fc  = state.settings.frameColor || '#F0F0F0';
        ctx.fillStyle = fc;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        // Subtle "loading" pulse text
        const isDark = FrameEngine.isColorDark(fc);
        ctx.fillStyle = isDark ? 'rgba(255,255,255,0.25)' : 'rgba(0,0,0,0.2)';
        ctx.font = `${Math.round(14 * backingScale)}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(t('previewLoading'), canvas.width / 2, canvas.height / 2);
      }
      _scheduleVideoCanvasPreviewFrame(video, draw, true);
      return;
    }

    _drawLiveVideoFrame(item, video, canvas, pane);
    if (video.paused || video.ended || document.hidden) return;
    if (video._previewVideoFrameCallbacksUnavailable ||
        typeof video.requestVideoFrameCallback !== 'function') {
      const mediaTime = Number(video.currentTime) || 0;
      if (mediaTime > fallbackLastMediaTime) {
        fallbackLastMediaTime = mediaTime;
        fallbackUnchangedFrames = 0;
      } else {
        fallbackUnchangedFrames += 1;
        if (fallbackUnchangedFrames >= 30) return;
      }
    }
    _scheduleVideoCanvasPreviewFrame(video, draw);
  }

  function draw() {
    if (_videoPreviewItemId !== item.id) return; // stopped or superseded
    try { drawFrame(); }
    catch (error) { _failLiveVideoPreview(item.id, video._previewSourceGeneration, { error }); }
  }

  draw();
}

async function renderLivePreview({ interactive = false } = {}) {
  const pane    = document.getElementById('dropZone');
  const canvas  = document.getElementById('livePreviewCanvas');
  const emptyEl = document.getElementById('previewEmpty');
  if (!pane || !canvas) return;
  _setLivePreviewError();

  // ── Empty state ────────────────────────────────────────────────────────────
  if (state.items.length === 0) {
    _clearCompareHold();
    _clearCompareCache();
    _disposeLiveVideoSource();
    _clearLivePreviewDetail();
    canvas.style.display = 'none';
    _resizeCanvasBackingStore(canvas, 0, 0);
    canvas.style.width = '';
    canvas.style.height = '';
    if (emptyEl) emptyEl.style.display = '';
    pane.classList.remove('has-preview');
    pane.classList.remove('has-video');
    _syncPreviewControlAvailability();
    return;
  }

  const item = (state.selectedItemId && state.items.find(i => i.id === state.selectedItemId))
             || state.items[0];
  if (!item.isVideo && item.exportController) return;

  // ── Video: canvas-based framed preview ────────────────────────────────────
  const liveVideo = document.getElementById('livePreviewVideo');
  if (item.isVideo && liveVideo) {
    _clearLivePreviewDetail();
    if (state.items.some(candidate => candidate.isVideo && candidate.status === 'processing')) {
      _disposeLiveVideoSource();
      return;
    }
    if (item.videoReadPromise) {
      _disposeLiveVideoSource();
      _setLivePreviewError(t('msgVideoReadRetry'));
      return;
    }
    // A thumbnail opens its own video decoder. Wait for it to release the
    // source before opening the selected video's live preview decoder.
    if (item.thumbnailPromise) {
      _disposeLiveVideoSource();
      await item.thumbnailPromise;
      if (!_pageResourcesReleased && state.items.includes(item) &&
          (state.selectedItemId || state.items[0]?.id) === item.id &&
          !state.items.some(candidate => candidate.isVideo && candidate.status === 'processing')) {
        scheduleLivePreview();
      }
      return;
    }
    // Load video source if it changed (video element stays hidden — audio source only)
    if (!liveVideo._srcId || liveVideo._srcId !== item.id) {
      _disposeLiveVideoSource();
      item.previewFailure = null;
      liveVideo._objUrl = URL.createObjectURL(item.videoReadSource || item.file);
      liveVideo._srcId  = item.id;
      const generation = _armLiveVideoSourceHandlers(liveVideo, item);
      try {
        liveVideo.src = liveVideo._objUrl;
        liveVideo.load();
      } catch (error) {
        _failLiveVideoPreview(item.id, generation, { error });
        return;
      }
    }
    // Video element stays hidden; canvas shows the framed video
    liveVideo.style.display = 'none';
    if (emptyEl) emptyEl.style.display = 'none';
    pane.classList.add('has-preview');
    pane.classList.add('has-video');
    _syncPreviewControlAvailability();
    _settleLoadedMediaFocus();
    _startVideoCanvasPreview(item);
    return;
  }
  // Switching away from video — stop the canvas loop
  _disposeLiveVideoSource();
  if (liveVideo) liveVideo.style.display = 'none';
  pane.classList.remove('has-video');
  _syncPreviewControlAvailability();

  const hash   = `${item.id}|${_previewSettingsHash()}`;
  const beforeHash = `${item.id}|${_previewSettingsHash(_beforeSettings())}`;

  if (!_isSpatialItem(item) && item.status === 'done' && item.canvas) {
    _bindCompareAfter(item, hash, item.canvas, { retained: true });
    const displaySrc = (_isCompareActive() &&
        _compareCache.beforeHash === beforeHash &&
        _compareCache.beforeCanvas?.width > 0)
      ? _compareCache.beforeCanvas
      : item.canvas;
    _drawFrameToCanvas(canvas, pane, emptyEl, displaySrc);
    applyPreviewTransform();
    _drawVisiblePreviewDetail(canvas, pane, displaySrc);
    if (_isFilmCompareAvailable()) void _prewarmCompareBefore(item, { afterCanvas: item.canvas });
    return;
  }

  // ── Canvas preview with caching ────────────────────────────────────────────
  const cached = _frameCache.get(hash);

  // Cache hit: draw immediately and return
  if (cached) {
    _bindCompareAfter(item, hash, cached, { retained: true });
    const displaySrc = (_isCompareActive() &&
        _compareCache.beforeHash === beforeHash &&
        _compareCache.beforeCanvas?.width > 0)
      ? _compareCache.beforeCanvas
      : cached;
    _drawFrameToCanvas(canvas, pane, emptyEl, displaySrc);
    applyPreviewTransform();
    _drawVisiblePreviewDetail(canvas, pane, displaySrc);
    if (_isFilmCompareAvailable()) void _prewarmCompareBefore(item, { afterCanvas: cached });
    return;
  }

  // Cache miss: show any stale frame for this item as a placeholder while re-rendering
  if (!interactive) {
    for (const [k, c] of _frameCache) {
      if (k.startsWith(`${item.id}|`)) {
        _drawFrameToCanvas(canvas, pane, emptyEl, c);
        applyPreviewTransform();
        _drawVisiblePreviewDetail(canvas, pane, c);
        break;
      }
    }
  }

  // Kick off async render
  const seq = ++_renderSeq;
  const controller = new AbortController();
  const signal = controller.signal;
  _previewRenderController = controller;
  let previewImage = null;
  let releasePreviewImage = false;
  let rendered = null;
  let retainRendered = false;
  try {
    previewImage = await _waitForPreviewResource(_loadPreviewImage(item), signal);
    releasePreviewImage = _imgCache.get(item.id)?.img !== previewImage;

    // Pre-fetch map overlay image if enabled and coordinates are available
    let mapOverlayImg = null;
    if (state.settings.showMapOverlay && state.settings.showLocation &&
        item.exif && item.exif.latitude != null && item.exif.longitude != null) {
      if (interactive) {
        const token = getMapboxToken();
        const key = `${token ? 'mapbox' : 'osm'},${item.exif.latitude.toFixed(4)},${item.exif.longitude.toFixed(4)},13`;
        mapOverlayImg = _mapImgCache.get(key) || null;
      } else {
        mapOverlayImg = await _fetchMapOverlayImage(item.exif.latitude, item.exif.longitude, 13, signal);
      }
    }

    const previewMaxPx = interactive ? _getInteractivePreviewLongEdge(pane) : PREVIEW_LAYOUT_LONG_EDGE;
    rendered = await FrameEngine.renderFrameWhenReady(
      previewImage, item.exif, state.settings,
      { maxPreviewPx: previewMaxPx, mapOverlayImg, signal, filmCache: !interactive });

    rendered.dataset.previewSourceLimit = String(previewMaxPx);

    if (signal.aborted || seq !== _renderSeq) {
      rendered.width = 0;
      rendered.height = 0;
      return;
    }

    if (interactive) {
      _drawFrameToCanvas(canvas, pane, emptyEl, rendered, { interactive: true });
      applyPreviewTransform();
      _clearLivePreviewDetail();
      return;
    }

    const renderedPixels = rendered.width * rendered.height;
    let cachedPixels = [..._frameCache.values()].reduce(
      (sum, cachedCanvas) => sum + cachedCanvas.width * cachedCanvas.height,
      0
    );
    while (_frameCache.size && cachedPixels + renderedPixels > MAX_FRAME_CACHE_PIXELS) {
      const oldest = _frameCache.keys().next().value;
      const oldCanvas = _frameCache.get(oldest);
      if (oldCanvas) {
        cachedPixels -= oldCanvas.width * oldCanvas.height;
        const preserveBefore = oldCanvas === _compareCache.beforeCanvas &&
          oldCanvas.width * oldCanvas.height <= MAX_COMPARE_BEFORE_PIXELS;
        const preserveAfter = oldCanvas === _compareCache.afterCanvas &&
          oldCanvas.width * oldCanvas.height <= MAX_COMPARE_BEFORE_PIXELS;
        if (preserveBefore) {
          _compareCache.ownsBeforeCanvas = true;
        } else if (preserveAfter) {
          _compareCache.ownsAfterCanvas = true;
        } else {
          if (oldCanvas === _compareCache.beforeCanvas) {
            _compareCache.beforeCanvas = null;
            _compareCache.beforeHash = '';
            _compareCache.ownsBeforeCanvas = false;
          }
          if (oldCanvas === _compareCache.afterCanvas) {
            _compareCache.afterCanvas = null;
            _compareCache.afterHash = '';
            _compareCache.ownsAfterCanvas = false;
          }
          oldCanvas.width = 0;
          oldCanvas.height = 0;
        }
      }
      _frameCache.delete(oldest);
    }
    if (renderedPixels <= MAX_FRAME_CACHE_PIXELS) {
      _frameCache.set(hash, rendered);
      retainRendered = true;
    }
    _drawFrameToCanvas(canvas, pane, emptyEl, rendered);
    applyPreviewTransform();
    _drawVisiblePreviewDetail(canvas, pane, rendered);
    if (_isFilmCompareAvailable()) {
      _bindCompareAfter(item, hash, rendered, { retained: retainRendered });
      if (_isCompareActive() &&
          _compareCache.beforeHash === beforeHash &&
          _compareCache.beforeCanvas?.width > 0) {
        _drawCanvasSwapFast(canvas, pane, emptyEl, _compareCache.beforeCanvas);
      } else if (releasePreviewImage) {
        await _prewarmCompareBefore(item, { previewImage, mapOverlayImg, afterCanvas: rendered });
      } else {
        void _prewarmCompareBefore(item, { previewImage, mapOverlayImg, afterCanvas: rendered });
      }
    } else {
      _clearCompareCache();
    }
  } catch (error) {
    if (error?.name === 'AbortError' || signal.aborted || seq !== _renderSeq) return;
    if (error?.code === 'PREVIEW_RENDER_FAILED') {
      _handleLivePreviewRenderFailure(error);
      return;
    }
    // Framing, optional map, and isolated live-decoder failures remain
    // non-critical because a fresh export decode may recover. Surface only a
    // failure already confirmed by the independent card decoder, or a hard
    // resource limit that cannot recover on retry.
    if (_imgFailed.has(item.id) && (item.status === 'error' || error?.code === 'MEDIA_RESOURCE_LIMIT')) {
      if (error?.code === 'MEDIA_RESOURCE_LIMIT') {
        item.status = 'error';
        _setLocalizedItemError(item, 'msgMediaResourceLimit');
      }
      updateItemStatus(item);
      _setLivePreviewError(_getItemErrorMessage(item));
    }
  } finally {
    if (rendered && !retainRendered) {
      rendered.width = 0;
      rendered.height = 0;
    }
    if (releasePreviewImage) _releaseDecodedImageSource(previewImage);
    if (_previewRenderController === controller) _previewRenderController = null;
  }
}

// ─── DOM Rendering ────────────────────────────────────────────────────────────
function _releaseCardThumbnailUrl(card) {
  const thumbnail = card?.querySelector?.('img.thumb-orig');
  if (!thumbnail) return;
  if (thumbnail._objectUrl) {
    URL.revokeObjectURL(thumbnail._objectUrl);
    thumbnail._objectUrl = null;
  }
  thumbnail.removeAttribute('src');
}

function _releaseCardPreviewResources(card) {
  _releaseCardThumbnailUrl(card);
  card?.querySelectorAll?.('canvas.thumb-source, canvas.thumb-framed').forEach(canvas => {
    const videoSource = _videoThumbnailSources.get(canvas);
    if (videoSource) {
      videoSource.width = 0;
      videoSource.height = 0;
      _videoThumbnailSources.delete(canvas);
    }
    canvas.width = 0;
    canvas.height = 0;
    canvas.remove();
  });
  card?.querySelector?.('.card-preview')?.classList.remove('thumbnail-unavailable');
}

function _discardCardPhotoThumbnail(card, thumbnail, canvas = null) {
  if (canvas) { canvas.width = 0; canvas.height = 0; }
  _releaseCardThumbnailUrl(card);
  if (thumbnail) {
    thumbnail.style.display = 'none';
    thumbnail.removeAttribute('src');
  }
  card?.querySelector?.('.card-preview')?.classList.add('thumbnail-unavailable');
}

function _compactCardPhotoThumbnail(card, thumbnail) {
  if (!card || !thumbnail?.naturalWidth || !thumbnail?.naturalHeight) {
    _discardCardPhotoThumbnail(card, thumbnail);
    return;
  }
  let canvas = null;
  try {
    const maxWidth = 400;
    const maxHeight = 400;
    const scale = Math.min(1, maxWidth / thumbnail.naturalWidth, maxHeight / thumbnail.naturalHeight);
    canvas = document.createElement('canvas');
    canvas.className = 'thumb-source';
    canvas.width = Math.max(1, Math.round(thumbnail.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(thumbnail.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas rendering is unavailable');
    context.drawImage(thumbnail, 0, 0, canvas.width, canvas.height);
    card.querySelector('.card-preview')?.insertBefore(canvas, thumbnail);
    card.querySelector('.card-preview')?.classList.remove('thumbnail-unavailable');
    thumbnail.style.display = 'none';
    _releaseCardThumbnailUrl(card);
    thumbnail.removeAttribute('src');
    const itemId = Number(card.id.replace(/^item-/, ''));
    const matched = state.items.find(candidate => candidate.id === itemId);
    if (matched) _refreshMobileFilmstripThumb(matched);
  } catch (_) {
    _discardCardPhotoThumbnail(card, thumbnail, canvas);
  }
}

function _startPhotoThumbnail(item) {
  if (!item || item.isVideo || !state.items.includes(item) || item.photoThumbnailPromise) {
    return item?.photoThumbnailPromise || null;
  }
  const card = document.getElementById(`item-${item.id}`);
  const thumbnail = card?.querySelector('img.thumb-orig');
  if (!card || !thumbnail || card.querySelector('canvas.thumb-source')) {
    item.photoThumbnailNeedsRestart = false;
    return null;
  }

  const controller = new AbortController();
  const { signal } = controller;
  item.photoThumbnailController = controller;
  item.photoThumbnailNeedsRestart = false;
  let thumbnailGuard = null;
  let thumbnailTimedOut = false;
  let retryAfterTimeout = false;

  function loadCardPhotoThumbnail(source) { return new Promise((resolve, reject) => {
    if (signal.aborted || !state.items.includes(item) || !card.isConnected) {
      reject(new DOMException('Thumbnail cancelled', 'AbortError'));
      return;
    }
    thumbnailGuard = setTimeout(() => {
      thumbnailTimedOut = true;
      controller.abort();
    }, PHOTO_THUMBNAIL_GUARD_MS);
    const objectUrl = URL.createObjectURL(source);
    thumbnail._objectUrl = objectUrl;
    let settled = false;
    const cleanup = () => {
      thumbnail.removeEventListener('load', loaded);
      thumbnail.removeEventListener('error', failed);
      signal.removeEventListener('abort', aborted);
    };
    const finish = (callback, value, action) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (action === 'compact') _compactCardPhotoThumbnail(card, thumbnail);
      else if (action === 'discard') _discardCardPhotoThumbnail(card, thumbnail);
      callback(value);
    };
    const loaded = () => {
      if (!thumbnail.naturalWidth || !thumbnail.naturalHeight) {
        failed();
        return;
      }
      item.photoThumbnailRetryCount = 0;
      _recordSourceSize(item, thumbnail.naturalWidth, thumbnail.naturalHeight);
      finish(resolve, undefined, 'compact');
    };
    const failed = () => {
      if (signal.aborted || _pageResourcesReleased || !state.items.includes(item)) {
        aborted();
        return;
      }
      const error = new Error('Photo thumbnail decode failed');
      error.code = 'IMAGE_DECODE_FAILED';
      finish(reject, error, 'discard');
    };
    const aborted = () => finish(
      reject,
      new DOMException('Thumbnail cancelled', 'AbortError'),
      'discard'
    );
    thumbnail.addEventListener('load', loaded);
    thumbnail.addEventListener('error', failed);
    signal.addEventListener('abort', aborted, { once: true });
    try {
      thumbnail.src = objectUrl;
      if (thumbnail.complete) queueMicrotask(thumbnail.naturalWidth ? loaded : failed);
    } catch (error) {
      finish(reject, error, 'discard');
    }
  }); }
  // HEIC files are converted first; the decode guard starts once a
  // browser-decodable source exists.
  const thumbnailPromise = _queuePhotoDecode(item, signal, async () => (
    loadCardPhotoThumbnail(await _photoDecodeFile(item, signal))
  ))
    .catch(error => {
      if (!state.items.includes(item)) return;
      if (error?.name === 'AbortError') {
        if (!thumbnailTimedOut) return;
        _discardCardPhotoThumbnail(card, thumbnail);
        if ((item.photoThumbnailRetryCount || 0) < PHOTO_THUMBNAIL_RETRY_LIMIT
            && !_pageResourcesReleased) {
          item.photoThumbnailRetryCount = (item.photoThumbnailRetryCount || 0) + 1;
          item.photoThumbnailNeedsRestart = true;
          retryAfterTimeout = true;
          return;
        }
        _imgFailed.add(item.id);
        item.status = 'error';
        const message = _setLocalizedItemError(item, 'msgImageDecodeTimeout');
        updateItemStatus(item);
        const selected = state.selectedItemId === item.id;
        if (selected) _setLivePreviewError(message);
        showToast(message, 'error', { announce: !selected });
        return;
      }
      _discardCardPhotoThumbnail(card, thumbnail);
      if (error?.code === 'IMAGE_DECODE_FAILED' || error?.code === 'IMAGE_DECODE_TIMEOUT' ||
          error?.code === 'MEDIA_RESOURCE_LIMIT') {
        _imgFailed.add(item.id);
        item.status = 'error';
        const message = error.code === 'MEDIA_RESOURCE_LIMIT'
          ? _setLocalizedItemError(item, 'msgMediaResourceLimit')
          : _setLocalizedItemError(item, item.heif ? 'msgHeifDecodeFailed' : 'msgUnsupportedMedia', { name: item.file.name });
        updateItemStatus(item);
        const selected = state.selectedItemId === item.id;
        if (selected) _setLivePreviewError(message);
        showToast(message, 'error', { announce: !selected });
      }
    })
    .finally(() => {
      clearTimeout(thumbnailGuard);
      if (item.photoThumbnailController === controller) item.photoThumbnailController = null;
      if (item.photoThumbnailPromise === thumbnailPromise) item.photoThumbnailPromise = null;
      if (retryAfterTimeout) _restartInterruptedPhotoThumbnail(item);
    });
  item.photoThumbnailPromise = thumbnailPromise;
  return thumbnailPromise;
}

function _restartInterruptedPhotoThumbnail(item) {
  if (!item?.photoThumbnailNeedsRestart || !state.items.includes(item)) return;
  const restart = () => {
    if (!item.photoThumbnailNeedsRestart || !state.items.includes(item)) return;
    const card = document.getElementById(`item-${item.id}`);
    item.photoThumbnailNeedsRestart = false;
    if (!card?.querySelector('canvas.thumb-source')) _startPhotoThumbnail(item);
  };
  if (item.photoThumbnailPromise) void item.photoThumbnailPromise.then(restart, restart);
  else restart();
}

function renderItem(item) {
  const grid = document.getElementById('imageGrid');
  const emptyMsg = document.getElementById('emptyMsg');
  if (emptyMsg) emptyMsg.remove();

  const card = document.createElement('div');
  card.className = 'image-card';
  card.id = `item-${item.id}`;

  card.innerHTML = `
    <button type="button" class="card-preview" id="preview-${item.id}" aria-pressed="false" aria-label="${escHtml(tf('selectPreview', { name: item.file.name }))}" aria-describedby="status-badge-${item.id}">
      ${item.isVideo ? '<div class="video-badge">▶</div>' : ''}
      <img class="thumb-orig" alt="">
      <div class="card-status" id="status-badge-${item.id}" data-status="pending">
        <span class="status-dot pending"></span>
        <span class="status-text" data-i18n="statusPending">${t('statusPending')}</span>
      </div>
    </button>
    <div class="card-body">
      <div class="card-text">
        <div class="card-filename">${escHtml(item.file.name)}</div>
        <div class="card-meta" id="card-meta-${item.id}"></div>
        <div class="card-error-details" id="error-details-${item.id}" hidden></div>
      </div>
      <div class="card-actions">
        <button type="button" class="card-icon-btn" id="dl-btn-${item.id}" data-action="download" aria-label="${escHtml(tf('downloadSingleNamed', { name: item.file.name }))}" title="${escHtml(t('downloadSingle'))}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14"/></svg>
        </button>
        <button type="button" class="card-icon-btn" data-action="remove" aria-label="${escHtml(tf('removeNamed', { name: item.file.name }))}" title="${escHtml(t('remove'))}">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M9 7V4.5h6V7M6.5 7l.8 12.5h9.4l.8-12.5"/></svg>
        </button>
      </div>
    </div>
  `;

  // Click preview image/video → select for live preview
  card.querySelector('.card-preview').addEventListener('click', () => {
    if (item.status === 'error') {
      selectItem(item.id, { switchMobileTab: false });
      const details = card.querySelector('.card-error-details');
      details.hidden = !details.hidden;
      card.querySelector('.card-preview').setAttribute('aria-expanded', String(!details.hidden));
    } else {
      selectItem(item.id);
    }
  });
  card.querySelector('[data-action="download"]')?.addEventListener('click', () => applyAndDownloadSingle(item.id));
  card.querySelector('[data-action="remove"]')?.addEventListener('click', () => removeItem(item.id));

  // Click card body (not buttons) → select for live preview
  card.addEventListener('click', e => {
    if (e.target.closest('button') || e.target.closest('.card-preview')) return;
    selectItem(item.id);
  });

  grid.appendChild(card);
  if (!item.isVideo) _startPhotoThumbnail(item);
  _syncMobileFilmstrip();
}

function updateItemStatus(item) {
  const badge = document.getElementById(`status-badge-${item.id}`);
  if (!badge) return;

  const dot  = badge.querySelector('.status-dot');
  const text = badge.querySelector('.status-text');
  const preview = document.getElementById(`preview-${item.id}`);
  const details = document.getElementById(`error-details-${item.id}`);

  dot.className = `status-dot ${item.status}`;
  badge.dataset.status = item.status;
  const errorMessage = item.status === 'error' ? _getItemErrorMessage(item) : '';
  if (errorMessage) {
    item.errorMsg = errorMessage;
    badge.setAttribute('aria-label', errorMessage);
    badge.title = errorMessage;
    preview?.setAttribute('aria-expanded', String(!details.hidden));
    preview?.setAttribute('aria-controls', details.id);
    preview?.setAttribute('aria-label', tf('showErrorDetailsNamed', { name: item.file.name }));
    details.textContent = errorMessage;
    if (item.errorDiagnostic && item.errorDiagnostic !== errorMessage) details.textContent += `\n${item.errorDiagnostic}`;
  } else {
    if (details) { details.hidden = true; details.textContent = ''; }
    preview?.removeAttribute('aria-expanded');
    preview?.removeAttribute('aria-controls');
    preview?.setAttribute('aria-label', tf('selectPreview', { name: item.file.name }));
    badge.removeAttribute('aria-label');
    badge.removeAttribute('title');
  }

  if (item.status === 'processing' && item.isVideo && item.progress > 0) {
    text.textContent = `${Math.round(item.progress * 100)}%`;
  } else {
    const statusKey = item.status === 'error' ? 'statusErrorDetails'
      : item.status === 'done' && item.videoRealtimeFallback
        ? (item.videoReduced ? 'statusDoneReducedRealtime' : 'statusDoneRealtime')
        : item.status === 'done' && item.videoMemoryFallback
          ? (item.videoReduced ? 'statusDoneReducedMemoryFallback' : 'statusDoneMemoryFallback')
        : item.status === 'done' && item.videoReduced ? 'statusDoneReduced'
          : `status${capitalize(item.status)}`;
    text.textContent = t(statusKey);
  }
  _refreshMobileFilmstripThumb(item);
}

function _canExportItem(item) {
  return !!item && (!item.isVideo || !!item.videoBlob || !!resolveVideoMime(state.settings.exportVideoFormat));
}

function _hasExportableItems() {
  return state.items.some(_canExportItem);
}

function updateItemPreview(item) {
  const previewDiv = document.getElementById(`preview-${item.id}`);
  const dlBtn      = document.getElementById(`dl-btn-${item.id}`);
  if (!previewDiv) return;

  if (item.status === 'done' && (item.canvas || item.videoBlob)) {
    const sourceCanvas = previewDiv.querySelector('canvas.thumb-source');
    if (sourceCanvas) sourceCanvas.style.display = 'none';
    if (item.isVideo) {
      // Video done: thumbnail stays, add a "ready" overlay on badge; enable download
      const framedCanvas = previewDiv.querySelector('canvas.thumb-framed');
      const origThumb = previewDiv.querySelector('img.thumb-orig');
      if (origThumb) origThumb.style.display = framedCanvas ? 'none' : '';
    } else {
      // Photo done: replace thumbnail with framed canvas preview
      let existing = previewDiv.querySelector('canvas.thumb-framed');
      if (!existing) {
        existing = document.createElement('canvas');
        existing.className = 'thumb-framed';
        previewDiv.insertBefore(existing, previewDiv.firstChild);
      }
      const maxW = 400, maxH = 400;
      const scale = Math.min(maxW / item.canvas.width, maxH / item.canvas.height);
      let framedPreviewReady = false;
      try {
        _resizeCanvasBackingStore(
          existing,
          Math.round(item.canvas.width * scale),
          Math.round(item.canvas.height * scale)
        );
        const context = existing.getContext('2d');
        if (!context) throw new Error('Canvas rendering is unavailable');
        context.clearRect(0, 0, existing.width, existing.height);
        context.drawImage(item.canvas, 0, 0, existing.width, existing.height);
        framedPreviewReady = true;
      } catch (_) {
        _resizeCanvasBackingStore(existing, 0, 0);
        existing.remove();
        if (sourceCanvas) sourceCanvas.style.display = '';
      }
      const origThumb = previewDiv.querySelector('img.thumb-orig');
      if (origThumb) origThumb.style.display = framedPreviewReady || sourceCanvas ? 'none' : '';
    }
    if (dlBtn) dlBtn.disabled = !_canExportItem(item);
  } else {
    const framedCanvas = previewDiv.querySelector('canvas.thumb-framed');
    const sourceCanvas = previewDiv.querySelector('canvas.thumb-source');
    const origThumb = previewDiv.querySelector('img.thumb-orig');
    if (item.isVideo && framedCanvas) {
      if (origThumb) origThumb.style.display = 'none';
    } else if (framedCanvas && item.framedThumbnailKept && item.status === 'pending') {
      if (sourceCanvas) sourceCanvas.style.display = 'none';
      if (origThumb) origThumb.style.display = 'none';
    } else {
      item.framedThumbnailKept = false;
      if (framedCanvas) {
        framedCanvas.width = 0;
        framedCanvas.height = 0;
        framedCanvas.remove();
      }
      if (sourceCanvas) sourceCanvas.style.display = '';
      if (origThumb) origThumb.style.display = sourceCanvas ? 'none' : '';
    }
    // Download stays actionable when this browser can generate the item.
    if (dlBtn) dlBtn.disabled = item.status === 'processing' || !_canExportItem(item);
  }
  _refreshMobileFilmstripThumb(item);
}

function updateImageCounter() {
  const count = state.items.length;
  const visual = document.getElementById('imageCounterVisual');
  const status = document.getElementById('imageCounterStatus');
  if (visual) visual.textContent = count ? String(count) : '';
  if (status) status.textContent = count ? tf('imageCount', { count }) : '';
  const mobileCount = document.getElementById('mobilePhotosCount');
  if (mobileCount) mobileCount.textContent = String(count);
  const mobilePhotosBtn = document.getElementById('mobilePhotosBtn');
  if (mobilePhotosBtn) {
    const label = tf('mobilePhotosCountLabel', { count });
    mobilePhotosBtn.setAttribute('aria-label', label);
    mobilePhotosBtn.title = label;
  }
}

// The empty-state sample print mirrors the main frame settings, so the look
// can be tuned before any media is added. Fonts stay lazy: it uses UI type.
function _syncSamplePrint() {
  const print = document.getElementById('samplePrint');
  if (!print) return;
  const s = state.settings;
  const blur = s.frameBackground === 'blur';
  const frameColor = InstaFrameCore.normalizeHexColor(s.frameColor, '#F0F0F0');
  let tone = s.textColorMode;
  if (tone !== 'light' && tone !== 'dark' && tone !== 'custom') {
    tone = blur || FrameEngine.isColorDark(frameColor) ? 'light' : 'dark';
  }
  print.style.setProperty('--sample-frame', frameColor);
  print.style.setProperty('--sample-thickness', String(Number(s.thicknessScale) || 1));
  print.style.setProperty('--sample-text-custom', InstaFrameCore.normalizeHexColor(s.textColor, '#FFFFFF'));
  print.dataset.background = s.frameBackground;
  print.dataset.frame = s.frameBackground === 'color' && FrameEngine.isColorDark(frameColor) ? 'dark' : 'light';
  print.dataset.tone = tone;
  print.classList.toggle('hide-shot-on', s.showShotOn === false);
  print.classList.toggle('hide-exif', s.showExifInfo === false);
  TEXT_STYLE_SETTING_IDS.forEach(id => {
    print.classList.toggle(`style-${id}`, !!s[id]);
  });
}

// Sidebar sliders paint their filled track from this custom property.
// Ranges that straddle zero (offsets) fill outward from the zero point.
function _syncRangeFill(input) {
  const min = Number(input.min) || 0;
  const max = input.max === '' ? 100 : Number(input.max);
  const span = max - min;
  const toPercent = value => (span > 0 ? Math.min(100, Math.max(0, ((value - min) / span) * 100)) : 0);
  const value = toPercent(Number(input.value));
  const origin = min < 0 && max > 0 ? toPercent(0) : 0;
  input.style.setProperty('--range-start', `${Math.min(origin, value)}%`);
  input.style.setProperty('--range-end', `${Math.max(origin, value)}%`);
}

function _syncRangeFills() {
  document.querySelectorAll('.sidebar input[type="range"], #cardSizeRange').forEach(_syncRangeFill);
}

// ─── Output size estimates ────────────────────────────────────────────────────
// Pixel sizes are exact (same layout as the renderer). File sizes are
// estimates: photos scale this file's own compressibility to the export
// quality, videos use the chosen bitrate over the clip's duration.
function _jpegBytesPerPixel(quality) {
  const q = Math.max(60, Math.min(100, Number(quality) || 92));
  return 0.12 + 0.6 * ((q - 60) / 40) ** 2;
}

function _estimatePhotoBytes(item, width, height, sourceWidth = item.sourceWidth, sourceHeight = item.sourceHeight) {
  const format = state.settings.exportPhotoFormat || 'jpeg';
  const photoPixels = sourceWidth * sourceHeight;
  const framePixels = Math.max(0, width * height - photoPixels);
  // HEIC compresses about twice as well as JPEG; calibrate from its JPEG stand-in.
  const calibration = item.heif
    ? (item.decodeFile ? { file: item.decodeFile, quality: HEIF_SURROGATE_QUALITY * 100 } : null)
    : { file: item.file, quality: 92 };
  const blur = state.settings.frameBackground === 'blur';
  if (format === 'png') return photoPixels * 2.4 + framePixels * (blur ? 1.2 : 0.02);
  const quality = state.settings.exportPhotoQuality ?? 92;
  let photoBpp = _jpegBytesPerPixel(quality);
  const sourceBpp = (calibration?.file?.size || 0) / (item.sourceWidth * item.sourceHeight);
  if (calibration && /jpe?g|webp/i.test(calibration.file.type || '') && sourceBpp > 0.05 && sourceBpp < 3) {
    photoBpp = sourceBpp * (_jpegBytesPerPixel(quality) / _jpegBytesPerPixel(calibration.quality));
  }
  const bytes = photoPixels * photoBpp + framePixels * (blur ? 0.06 : 0.02);
  return format === 'webp' ? bytes * 0.85 : bytes;
}

function _estimateItemOutput(item) {
  if (!item?.sourceWidth || !item?.sourceHeight) return null;
  let size;
  try {
    size = item.isVideo || _isSpatialItem(item)
      ? FrameEngine.computeOutputSize(item.sourceWidth, item.sourceHeight, state.settings, item.exif || {})
      : FrameEngine.computePhotoOutputSize(
        item.sourceWidth, item.sourceHeight, state.settings, item.exif || {}, _photoExportLimits()
      );
  } catch (_) {
    return { tooLarge: true };
  }
  if (item.isVideo && item.status === 'done' && item.videoOutputSize) {
    const scaled = size.width !== item.videoOutputSize.width || size.height !== item.videoOutputSize.height;
    size = { ...size, ...item.videoOutputSize, scaled };
  }
  let bytes = null;
  let spatialMode = null;
  if (item.isVideo) {
    const bitrate = state.settings.exportVideoBitrate === 'source'
      ? InstaFrameCore.estimateVideoBitrateFromFile(item.file.size, item.sourceDuration)
      : state.settings.exportVideoBitrate * 1_000_000;
    if (item.status === 'done' && item.videoBlob) bytes = item.videoBlob.size;
    else if (item.sourceDuration > 0 && bitrate) bytes = item.sourceDuration * bitrate / 8;
  } else {
    bytes = _estimatePhotoBytes(item, size.width, size.height, size.sourceWidth, size.sourceHeight);
    if (_isSpatialItem(item)) {
      spatialMode = _effectiveSpatialMode();
      // Two eyes: side by side doubles the picture; HEVC needs about 60%
      // of a JPEG per eye.
      if (spatialMode === 'sbs') return { width: size.width * 2, height: size.height, bytes: bytes * 2, spatialMode };
      if (spatialMode === 'heic') bytes *= 2 * 0.6;
    }
  }
  return { width: size.width, height: size.height, bytes, spatialMode, scaled: size.scaled };
}

function _formatBytes(bytes) {
  const units = [['GB', 1e9], ['MB', 1e6], ['KB', 1e3]];
  for (const [unit, scale] of units) {
    if (bytes >= scale * 0.95) {
      const value = bytes / scale;
      return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${unit}`;
    }
  }
  return `${Math.max(1, Math.round(bytes))} B`;
}

function _formatEstimate(estimate, { compact = false } = {}) {
  if (!estimate) return t('outputSizePending');
  if (estimate.tooLarge) return t('outputSizeTooLarge');
  const values = { width: estimate.width, height: estimate.height };
  const size = estimate.bytes == null
    ? tf('outputSizePixels', values)
    : tf(compact ? 'outputSizeCompact' : 'outputSizeValue', { ...values, size: _formatBytes(estimate.bytes) });
  return estimate.scaled ? `${size} · ${t(compact ? 'outputSizeAdjustedShort' : 'outputSizeAdjusted')}` : size;
}

function updateOutputEstimates() {
  let totalBytes = 0;
  let allKnown = state.items.length > 0;
  state.items.forEach(item => {
    const estimate = _estimateItemOutput(item);
    if (estimate?.bytes != null) totalBytes += estimate.bytes;
    else allKnown = false;
    const meta = document.getElementById(`card-meta-${item.id}`);
    if (meta) meta.textContent = _formatEstimate(estimate, { compact: true });
  });
  const batch = document.getElementById('batchEstimate');
  if (batch) {
    batch.textContent = state.items.length > 1 && allKnown
      ? tf('outputSizeTotal', { size: _formatBytes(totalBytes) })
      : '';
  }
  const selected = document.getElementById('outputEstimate');
  if (selected) {
    const item = getSelectedPreviewItem();
    selected.textContent = item ? _formatEstimate(_estimateItemOutput(item)) : t('outputSizeNone');
    selected.title = item ? t('outputSizeHint') : '';
  }
}

// ─── Layout warnings ──────────────────────────────────────────────────────────
// The renderer reports caption problems (clipped, overlapping) for the frame it
// just drew; the stage lists them for the photo or video being previewed.
const LAYOUT_WARNING_KEYS = {
  'text-overflow': 'layoutWarningTextOverflow',
  'text-overlaps-photo': 'layoutWarningTextOverlapsPhoto',
  'text-below-frame': 'layoutWarningTextBelowFrame',
  'location-overlaps-camera': 'layoutWarningLocationOverlap',
};
let _shownLayoutIssues = '';
let _lastLayoutIssueCodes = [];

function _showLayoutIssues(issues = []) {
  const panel = document.getElementById('previewWarning');
  const list = document.getElementById('previewWarningList');
  if (!panel || !list) return;
  const known = (Array.isArray(issues) ? issues : []).filter(code => LAYOUT_WARNING_KEYS[code]);
  _lastLayoutIssueCodes = known;
  const key = `${currentLang}|${known.join(',')}`;
  if (key === _shownLayoutIssues) return;
  _shownLayoutIssues = key;
  list.replaceChildren(...known.map(code => {
    const entry = document.createElement('li');
    entry.textContent = t(LAYOUT_WARNING_KEYS[code]);
    return entry;
  }));
  panel.hidden = known.length === 0;
}

// One item downloads as its own file; several are packed into a ZIP.
function _syncDownloadAllLabel() {
  const isBatch = state.items.length > 1;
  const fullText = isBatch ? t('downloadAllZip') : t('downloadSingle');
  const label = document.getElementById('downloadAllLabel');
  if (label) label.textContent = fullText;
  const mobileLabel = document.getElementById('mobileDownloadLabel');
  if (mobileLabel) mobileLabel.textContent = isBatch ? t('mobileSaveZip') : t('mobileSaveSingle');
  const mobileBtn = document.getElementById('mobileDownloadBtn');
  if (mobileBtn) {
    mobileBtn.setAttribute('aria-label', fullText);
    mobileBtn.title = fullText;
  }
}

function updateUI() {
  const hasItems = state.items.length > 0;
  // With media present the selected face is already loaded for the frame.
  if (hasItems) _setFontPickerPreviewing(true);
  _syncSpatialExportControls();
  _syncSpatialPreviewControl();
  _syncCompareAvailability();
  const hasPendingImports = _reservedImportItems > 0;
  const hasWorkspaceItems = hasItems || hasPendingImports;
  const hasExportableItems = _hasExportableItems();
  const fileInput = document.getElementById('fileInput');
  if (fileInput) {
    fileInput.tabIndex = hasItems ? -1 : 0;
    if (hasItems && document.activeElement === fileInput) {
      _requestLoadedMediaFocus();
    }
  }
  const exifWrap = document.getElementById('previewExifWrap');
  if (exifWrap) {
    const exifAvailable = hasItems && !_usesMobileLayout();
    exifWrap.inert = !exifAvailable;
    exifWrap.setAttribute('aria-hidden', String(!exifAvailable));
  }

  const dlBtn   = document.getElementById('downloadAllBtn');
  const clrBtn  = document.getElementById('clearAllBtn');
  const mobileDlBtn = document.getElementById('mobileDownloadBtn');
  const mobileClrBtn = document.getElementById('mobileMoreClearBtn');

  const downloadDisabled = _globalExportBusy || hasPendingImports || !hasExportableItems;
  const clearDisabled = _globalExportBusy || !hasWorkspaceItems;
  if (dlBtn)   dlBtn.disabled   = downloadDisabled;
  if (clrBtn)  clrBtn.disabled  = clearDisabled;
  if (mobileDlBtn) mobileDlBtn.disabled = downloadDisabled;
  if (mobileClrBtn) {
    mobileClrBtn.hidden = !hasWorkspaceItems;
    mobileClrBtn.disabled = clearDisabled;
  }
  updateImageCounter();
  _syncDownloadAllLabel();
  updateOutputEstimates();
  _syncSamplePrint();
  _syncRangeFills();
  document.body.setAttribute('data-workspace', hasWorkspaceItems ? 'active' : 'empty');

  setVisible(document.getElementById('imageSection'), hasWorkspaceItems, 'flex');
  setVisible(document.getElementById('emptyHint'),    !hasWorkspaceItems);
  const resizeHandle = document.getElementById('mainResizeHandle');
  if (resizeHandle) {
    resizeHandle.style.display = hasItems ? 'block' : 'none';
    resizeHandle.tabIndex = hasItems && !_usesMobileLayout() ? 0 : -1;
  }

  if (!hasWorkspaceItems && _mobileOpenSheet === 'photos') {
    _closeMobileSheet({ restoreFocus: false });
  }
  _syncMobileVideoExportVisibility();
  _syncMobileFilmstrip();
  if (typeof _syncMobileEditorState === 'function') {
    _syncMobileEditorState();
  }

  // If no items, reset the drop zone to its empty/clickable state
  if (!hasItems) {
    _showLayoutIssues([]);
    _clearLoadedMediaFocusRequest();
    _disposeLiveVideoSource();
    const dropZone = document.getElementById('dropZone');
    if (dropZone) {
      dropZone.classList.remove('has-preview');
      dropZone.classList.remove('has-video');
    }
    _syncPreviewControlAvailability();
    const previewCanvas = document.getElementById('livePreviewCanvas');
    if (previewCanvas) { previewCanvas.style.display = 'none'; previewCanvas.style.opacity = ''; previewCanvas.style.transform = ''; }
    const liveVideo = document.getElementById('livePreviewVideo');
    if (liveVideo) { liveVideo.style.display = 'none'; liveVideo.pause(); }
    const htmlPreview = document.getElementById('htmlPreview');
    if (htmlPreview) htmlPreview.classList.remove('hp-visible');
    const emptyEl = document.getElementById('previewEmpty');
    if (emptyEl) emptyEl.style.display = '';
    previewZoom = 1.0;
    previewPan  = { x: 0, y: 0 };
    setPreviewZoom(1.0);
    updatePreviewViewModifiedState();
  }

  // Per-item download buttons auto-generate only when this browser can export the media.
  state.items.forEach(item => {
    const dlBtn = document.getElementById(`dl-btn-${item.id}`);
    if (dlBtn) dlBtn.disabled = _globalExportBusy || item.status === 'processing' || !_canExportItem(item);
  });
}

function setGlobalBusy(busy) {
  _globalExportBusy = busy;
  if (busy && !_exportProgressPreviousFocus) {
    const activeElement = document.activeElement;
    if (activeElement && activeElement !== document.body) _exportProgressPreviousFocus = activeElement;
  }
  const hasExportableItems = _hasExportableItems();
  const downloadDisabled = busy || _reservedImportItems > 0 || !hasExportableItems;
  const clearDisabled = busy || state.items.length === 0;
  document.getElementById('downloadAllBtn').disabled = downloadDisabled;
  const mobileDlBtn = document.getElementById('mobileDownloadBtn');
  if (mobileDlBtn) mobileDlBtn.disabled = downloadDisabled;
  const clrBtn = document.getElementById('clearAllBtn');
  if (clrBtn) clrBtn.disabled = clearDisabled;
  const mobileClrBtn = document.getElementById('mobileMoreClearBtn');
  if (mobileClrBtn) mobileClrBtn.disabled = clearDisabled;
  state.items.forEach(item => {
    const itemDownload = document.getElementById(`dl-btn-${item.id}`);
    if (itemDownload) itemDownload.disabled = busy || item.status === 'processing' || !_canExportItem(item);
  });
}

// ─── Export progress bar ──────────────────────────────────────────────────────
function showProgress(label, pct) {
  const wrap  = document.getElementById('exportProgress');
  const fill  = document.getElementById('exportProgressFill');
  const lbl   = document.getElementById('exportProgressLabel');
  const pctEl = document.getElementById('exportProgressPct');
  if (!wrap) return;
  const wasHidden = wrap.classList.contains('is-hidden');
  if (wasHidden) {
    if (!_exportProgressPreviousFocus) _exportProgressPreviousFocus = document.activeElement;
    _lastProgressAnnouncement = -1;
  }
  setVisible(wrap, true);
  document.getElementById('imageSection')?.setAttribute('aria-busy', 'true');
  const cancelBtn = document.getElementById('cancelExportBtn');
  if (cancelBtn) cancelBtn.style.display = '';
  const p = Math.max(0, Math.min(1, pct));
  const pctText = Math.round(p * 100) + '%';
  fill.style.width = pctText;
  const meter = document.getElementById('exportProgressMeter');
  meter?.setAttribute('aria-valuenow', String(Math.round(p * 100)));
  meter?.setAttribute('aria-valuetext', `${pctText} — ${label}`);
  lbl.textContent = label;
  if (pctEl) pctEl.textContent = pctText;
  const mobileBanner = document.getElementById('mobileExportBanner');
  const mobileLabel = document.getElementById('mobileExportBannerLabel');
  const mobilePct = document.getElementById('mobileExportBannerPct');
  const mobileCancelBtn = document.getElementById('mobileCancelExportBtn');
  const showMobileBanner = _usesMobileLayout() && _mobileOpenSheet !== 'photos';
  if (mobileBanner) mobileBanner.hidden = !showMobileBanner;
  if (mobileLabel) mobileLabel.textContent = label;
  if (mobilePct) mobilePct.textContent = pctText;
  const decile = Math.floor(p * 10);
  if (decile !== _lastProgressAnnouncement) {
    _lastProgressAnnouncement = decile;
    const status = document.getElementById('exportProgressStatus');
    if (status) status.textContent = `${pctText} — ${label}`;
  }
  if (wasHidden) {
    if (showMobileBanner && mobileCancelBtn) mobileCancelBtn.focus();
    else cancelBtn?.focus();
  }
}

function hideProgress() {
  const wrap = document.getElementById('exportProgress');
  const cancelBtn = document.getElementById('cancelExportBtn');
  const mobileBanner = document.getElementById('mobileExportBanner');
  const mobileCancelBtn = document.getElementById('mobileCancelExportBtn');
  const activeElement = document.activeElement;
  const shouldRestoreFocus = activeElement === document.body
    || activeElement === cancelBtn
    || activeElement === mobileCancelBtn
    || wrap?.contains(activeElement)
    || mobileBanner?.contains(activeElement);
  setVisible(wrap, false);
  if (mobileBanner) mobileBanner.hidden = true;
  document.getElementById('imageSection')?.setAttribute('aria-busy', 'false');
  if (cancelBtn) cancelBtn.style.display = 'none';
  const previousFocus = _exportProgressPreviousFocus;
  _exportProgressPreviousFocus = null;
  if (shouldRestoreFocus) {
    queueMicrotask(() => previousFocus?.isConnected && previousFocus.focus?.());
  }
}

// ─── Video format helpers ─────────────────────────────────────────────────────
const VIDEO_FORMAT_MAP = {
  'vp9':  'video/webm;codecs=vp9,opus',
  'vp8':  'video/webm;codecs=vp8,opus',
  'mp4':  'video/mp4',
  'webm': 'video/webm',
};

function _supportsVideoExportMime(mime) {
  try {
    return typeof MediaRecorder !== 'undefined' &&
      typeof HTMLCanvasElement?.prototype?.captureStream === 'function' &&
      MediaRecorder.isTypeSupported(mime);
  }
  catch { return false; }
}

function resolveVideoMime(formatKey) {
  if (!formatKey) {
    // Auto: pick best supported
    return ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      .find(_supportsVideoExportMime) || '';
  }
  const mime = VIDEO_FORMAT_MAP[formatKey] || formatKey;
  return _supportsVideoExportMime(mime) ? mime : resolveVideoMime('');
}

function initVideoFormatOptions() {
  const container = document.getElementById('videoFormatPills');
  if (!container) return;

  const candidates = [
    { label: 'MP4',  value: 'mp4',  mime: 'video/mp4' },
    { label: 'VP9',  value: 'vp9',  mime: 'video/webm;codecs=vp9,opus' },
    { label: 'VP8',  value: 'vp8',  mime: 'video/webm;codecs=vp8,opus' },
  ].filter(format => _supportsVideoExportMime(format.mime));
  if (!candidates.some(format => format.value === 'vp9' || format.value === 'vp8') &&
      _supportsVideoExportMime('video/webm')) {
    candidates.push({ label: 'WebM', value: 'webm', mime: 'video/webm' });
  }

  document.querySelectorAll('input[name="exportVideoBitrate"], input[name="exportVideoFps"], input[name="videoMemoryMode"]').forEach(control => {
    control.disabled = candidates.length === 0;
  });
  if (!candidates.length) {
    container.removeAttribute('role');
    container.removeAttribute('aria-labelledby');
    const message = document.createElement('p');
    message.className = 'export-format-unavailable';
    message.setAttribute('role', 'status');
    message.setAttribute('data-i18n', 'videoExportUnavailable');
    message.textContent = t('videoExportUnavailable');
    container.replaceChildren(message);
    state.settings.exportVideoFormat = '';
    return;
  }

  container.setAttribute('role', 'radiogroup');
  container.setAttribute('aria-labelledby', 'exportVideoFormatLabel');
  const selectedFormat = candidates.some(format => format.value === state.settings.exportVideoFormat)
    ? state.settings.exportVideoFormat
    : candidates[0].value;

  container.innerHTML = candidates.map(f => `
    <div class="ratio-pill">
      <input type="radio" name="exportVideoFormat" id="vfmt-${f.value}" value="${f.value}" ${f.value === selectedFormat ? 'checked' : ''}>
      <label for="vfmt-${f.value}">${f.label}</label>
    </div>`).join('');

  state.settings.exportVideoFormat = selectedFormat;

  // Wire listeners (called after DOM is created)
  document.querySelectorAll('input[name="exportVideoFormat"]').forEach(r =>
    r.addEventListener('change', onVideoExportSettingChange)
  );
}

function onVideoExportSettingChange() {
  const before = _createSettingsSnapshot();
  const r = document.querySelector('input[name="exportVideoFormat"]:checked');
  state.settings.exportVideoFormat = r ? r.value : '';
  const vbr = document.querySelector('input[name="exportVideoBitrate"]:checked');
  state.settings.exportVideoBitrate = !vbr || vbr.value === 'source' ? 'source' : Number(vbr.value);
  const fps = document.querySelector('input[name="exportVideoFps"]:checked');
  state.settings.exportVideoFps = fps && fps.value === '30' ? 30 : 60;
  const memoryMode = document.querySelector('input[name="videoMemoryMode"]:checked');
  state.settings.videoMemoryMode = memoryMode?.value === 'quality' ? 'quality' : 'memory';
  _recordSettingsHistory(before);
  saveSettings();
  // Video format change requires re-encoding → mark video items as pending
  markItemsPending(item => item.isVideo);
  updateUI();
}

// ─── Toast Notifications ──────────────────────────────────────────────────────
function showToast(msg, type = 'info', { announce = true } = {}) {
  let toast = document.getElementById('toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'toast';
    document.body.appendChild(toast);
  }
  toast.removeAttribute('role');
  toast.removeAttribute('aria-live');
  toast.textContent = '';
  void toast.offsetWidth;
  if (announce) {
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    toast.setAttribute('aria-live', type === 'error' ? 'assertive' : 'polite');
  }
  toast.textContent = msg;
  toast.className = `toast toast-${type} show`;
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => {
    toast.classList.remove('show');
    toast.textContent = '';
    toast.removeAttribute('role');
    toast.removeAttribute('aria-live');
  }, 3500);
}

// ─── Drag & Drop ──────────────────────────────────────────────────────────────
function setupDropZone() {
  const zone  = document.getElementById('dropZone');
  const input = document.getElementById('fileInput');
  const mobileInput = document.getElementById('mobileFileInput');

  // The file input is an invisible overlay (inset:0) covering the preview area
  // when no files are loaded. Clicking anywhere in the empty area opens the file
  // dialog directly. When files are present, `has-preview` disables the overlay
  // so canvas clicks work normally.

  zone.addEventListener('dragover', e => {
    e.preventDefault();
    zone.classList.add('drag-over');
  });
  zone.addEventListener('dragleave', e => {
    if (!zone.contains(e.relatedTarget)) zone.classList.remove('drag-over');
  });
  zone.addEventListener('drop', e => {
    e.preventDefault();
    zone.classList.remove('drag-over');
    addFiles(e.dataTransfer.files);
  });

  if (mobileInput) {
    mobileInput.accept = input.accept;
    mobileInput.multiple = input.multiple;
  }
  [input, mobileInput].filter(Boolean).forEach(fileInput => {
    fileInput.addEventListener('change', async () => {
      const previousCount = state.items.length;
      const selectedFiles = Array.from(fileInput.files || []);
      fileInput.value = '';
      const importPromise = addFiles(selectedFiles);
      selectedFiles.length = 0;
      await importPromise;
      if (fileInput === mobileInput && state.items.length > previousCount) {
        _requestLoadedMediaFocus();
      }
    });
  });

  // Scroll-wheel zoom (only when preview is active)
  zone.addEventListener('wheel', e => {
    if (!zone.classList.contains('has-preview')) return;
    if (e.deltaY === 0) return;
    e.preventDefault();
    const factor = InstaFrameCore.getPreviewWheelZoomFactor(e.deltaY, e.deltaMode);
    setPreviewZoom(previewZoom * factor, { x: e.clientX, y: e.clientY });
  }, { passive: false });

  // Zoom slider
  const zoomRange = document.getElementById('zoomRange');
  if (zoomRange) {
    const zoomSliderMin = InstaFrameCore.PREVIEW_ZOOM_SLIDER_MIN || 50;
    const zoomSliderMax = InstaFrameCore.PREVIEW_ZOOM_SLIDER_MAX || 1200;
    _syncPreviewZoomControl();
    zoomRange.addEventListener('input', () => {
      setPreviewZoom(InstaFrameCore.getPreviewZoomForSliderValue(zoomRange.value));
    });
    const setZoomFromPointer = event => {
      const bounds = zoomRange.getBoundingClientRect();
      const horizontal = _isHorizontalPreviewZoomControl();
      const extent = horizontal ? bounds.width : bounds.height;
      if (!extent) return;
      const offset = horizontal ? event.clientX - bounds.left : bounds.bottom - event.clientY;
      const progress = Math.max(0, Math.min(1, offset / extent));
      setPreviewZoom(InstaFrameCore.getPreviewZoomForSliderValue(
        zoomSliderMin + progress * (zoomSliderMax - zoomSliderMin)
      ));
    };
    let zoomPointerId = null;
    zoomRange.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      zoomPointerId = event.pointerId;
      zoomRange.setPointerCapture?.(event.pointerId);
      zoomRange.focus({ preventScroll: true });
      setZoomFromPointer(event);
    });
    zoomRange.addEventListener('pointermove', event => {
      if (event.pointerId !== zoomPointerId) return;
      event.preventDefault();
      setZoomFromPointer(event);
    });
    const finishZoomPointer = event => {
      if (event.pointerId !== zoomPointerId) return;
      zoomPointerId = null;
      if (zoomRange.hasPointerCapture?.(event.pointerId)) {
        zoomRange.releasePointerCapture(event.pointerId);
      }
    };
    zoomRange.addEventListener('pointerup', finishZoomPointer);
    zoomRange.addEventListener('pointercancel', finishZoomPointer);
    zoomRange.addEventListener('keydown', event => {
      const sliderStepRatio = Math.pow(
        (InstaFrameCore.MAX_PREVIEW_ZOOM || 12) / (InstaFrameCore.MIN_PREVIEW_ZOOM || 0.5),
        25 / (zoomSliderMax - zoomSliderMin)
      );
      let nextZoom = null;
      if (event.key === 'Home') nextZoom = 0.5;
      else if (event.key === 'End') nextZoom = 12;
      else if (event.key === 'ArrowUp' || event.key === 'ArrowRight') {
        nextZoom = previewZoom * sliderStepRatio;
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowLeft') {
        nextZoom = previewZoom / sliderStepRatio;
      } else if (event.key === 'PageUp') nextZoom = previewZoom * Math.pow(sliderStepRatio, 4);
      else if (event.key === 'PageDown') nextZoom = previewZoom / Math.pow(sliderStepRatio, 4);
      if (nextZoom == null) return;
      event.preventDefault();
      setPreviewZoom(nextZoom);
    });
  }

  // Zoom ± buttons
  document.getElementById('zoomOutBtn')?.addEventListener('click', () => setPreviewZoom(previewZoom / 1.2));
  document.getElementById('zoomInBtn')?.addEventListener('click',  () => setPreviewZoom(previewZoom * 1.2));

  // Click zoom label to reset to 100% and reset pan
  document.getElementById('zoomLabel')?.addEventListener('click', () => {
    resetPreviewView();
  });
  document.getElementById('previewResetViewBtn')?.addEventListener('click', () => {
    resetPreviewView();
  });

  // ── Drag-to-pan on preview area (canvas + background) ──────────────────────
  const previewCanvas = document.getElementById('livePreviewCanvas');
  let _panDragging = false;
  let _panStart    = { x: 0, y: 0 };
  let _panOrigin   = { x: 0, y: 0 };

  // Allow dragging from anywhere in the preview area (canvas or background margin)
  zone.addEventListener('mousedown', e => {
    if (!zone.classList.contains('has-preview')) return;
    // Skip if the click landed on an interactive overlay element
    if (e.target.closest('button, input, select, a, label, .preview-exif-wrap, .preview-zoom-bar, .preview-quality-wrap, .preview-history-wrap, .preview-reset-view-btn')) return;
    if (_isTypingTarget(document.activeElement)) document.activeElement.blur();
    _panDragging = true;
    _previewGestureActive = true;
    _panStart    = { x: e.clientX, y: e.clientY };
    _panOrigin   = { x: previewPan.x, y: previewPan.y };
    zone.classList.add('dragging');
    e.preventDefault();
  });

  window.addEventListener('mousemove', e => {
    if (!_panDragging) return;
    previewPan.x = _panOrigin.x + (e.clientX - _panStart.x);
    previewPan.y = _panOrigin.y + (e.clientY - _panStart.y);
    applyPreviewTransform();
    updatePreviewViewModifiedState();
  });

  window.addEventListener('mouseup', () => {
    if (!_panDragging) return;
    _panDragging = false;
    _previewGestureActive = false;
    zone.classList.remove('dragging');
    scheduleLivePreview();
  });

  // Suppress browser callout, context menu, and drag ghost on active preview media
  zone.addEventListener('contextmenu', e => {
    if (!zone.classList.contains('has-preview')) return;
    if (e.target.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) return;
    e.preventDefault();
  });
  zone.addEventListener('dragstart', e => {
    if (!zone.classList.contains('has-preview')) return;
    if (e.target.closest('input, textarea, [contenteditable="true"], [contenteditable=""]')) return;
    e.preventDefault();
  });

  // Touch: single-finger pan + press-and-hold compare + two-finger pinch-to-zoom (whole preview area)
  let _pinching  = false;
  let _pinchDist = 0;
  let _pinchZoom = 1.0;
  let _pinchPan = { x: 0, y: 0 };
  let _pinchMidpoint = { x: 0, y: 0 };
  let _pinchCenter = { x: 0, y: 0 };
  let _touchPendingPan = false;
  let _touchComparing = false;
  let _touchHoldStart = { x: 0, y: 0 };

  function _touchDist(t) {
    return Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  }

  function _touchMidpoint(t) {
    return {
      x: (t[0].clientX + t[1].clientX) / 2,
      y: (t[0].clientY + t[1].clientY) / 2,
    };
  }

  zone.addEventListener('touchstart', e => {
    if (!zone.classList.contains('has-preview')) return;
    // Skip if touch started on an interactive overlay element
    if (e.target.closest('button, input, select, a, label, .preview-exif-wrap, .preview-zoom-bar, .preview-quality-wrap, .preview-history-wrap, .preview-reset-view-btn, .preview-video-bar')) return;
    if (e.touches.length >= 2) {
      // Two fingers → start pinch; cancel any ongoing pan or compare hold
      _cancelCompareTouchHoldTimer();
      if (_touchComparing) {
        _touchComparing = false;
        _setCompareActive(false, 'touch');
      }
      _panDragging = false;
      _touchPendingPan = false;
      _pinching    = true;
      _previewGestureActive = true;
      _pinchDist   = _touchDist(e.touches);
      _pinchZoom   = previewZoom;
      _pinchPan    = { ...previewPan };
      _pinchMidpoint = _touchMidpoint(e.touches);
      _pinchCenter = _getPreviewTransformCenter() || _pinchMidpoint;
      e.preventDefault();
    } else if (e.touches.length === 1 && !_pinching) {
      // One finger → wait past small threshold to distinguish press-and-hold compare from pan
      const touch = e.touches[0];
      _touchHoldStart = { x: touch.clientX, y: touch.clientY };
      _panStart    = { x: touch.clientX, y: touch.clientY };
      _panOrigin   = { x: previewPan.x, y: previewPan.y };
      _panDragging = false;
      _touchPendingPan = true;
      _touchComparing = false;
      _cancelCompareTouchHoldTimer();
      if (_isFilmCompareAvailable()) {
        _compareTouchHoldTimer = setTimeout(() => {
          _compareTouchHoldTimer = null;
          if (!_touchPendingPan || _pinching || _panDragging) return;
          _touchPendingPan = false;
          _touchComparing = true;
          _setCompareActive(true, 'touch');
        }, COMPARE_HOLD_MS);
      }
      e.preventDefault();
    }
  }, { passive: false });

  zone.addEventListener('touchmove', e => {
    if (!zone.classList.contains('has-preview')) return;
    if (e.touches.length === 2 && _pinching) {
      const dist  = _touchDist(e.touches);
      const scale = dist / _pinchDist;
      const nextZoom = _clampPreviewZoom(_pinchZoom * scale);
      const midpoint = _touchMidpoint(e.touches);
      previewPan = InstaFrameCore.getPreviewPanForZoomFocus(
        _pinchPan.x,
        _pinchPan.y,
        _pinchZoom,
        nextZoom,
        _pinchMidpoint.x,
        _pinchMidpoint.y,
        midpoint.x,
        midpoint.y,
        _pinchCenter.x,
        _pinchCenter.y
      );
      setPreviewZoom(nextZoom);
      e.preventDefault();
    } else if (e.touches.length === 1 && (_touchPendingPan || _panDragging)) {
      const touch = e.touches[0];
      if (_touchPendingPan) {
        const moveDist = Math.hypot(touch.clientX - _touchHoldStart.x, touch.clientY - _touchHoldStart.y);
        if (moveDist < COMPARE_MOVE_THRESHOLD_PX) {
          e.preventDefault();
          return;
        }
        _cancelCompareTouchHoldTimer();
        _touchPendingPan = false;
        _panDragging = true;
        _previewGestureActive = true;
        _panStart  = { x: touch.clientX, y: touch.clientY };
        _panOrigin = { x: previewPan.x, y: previewPan.y };
      }
      previewPan.x = _panOrigin.x + (touch.clientX - _panStart.x);
      previewPan.y = _panOrigin.y + (touch.clientY - _panStart.y);
      applyPreviewTransform();
      updatePreviewViewModifiedState();
      e.preventDefault();
    } else if (e.touches.length === 1 && _touchComparing) {
      const touch = e.touches[0];
      const moveDist = Math.hypot(touch.clientX - _touchHoldStart.x, touch.clientY - _touchHoldStart.y);
      if (moveDist > COMPARE_MOVE_THRESHOLD_PX * 2.5) {
        _touchComparing = false;
        _setCompareActive(false, 'touch');
      }
      e.preventDefault();
    }
  }, { passive: false });

  zone.addEventListener('touchend', e => {
    if (e.touches.length === 0) {
      _cancelCompareTouchHoldTimer();
      if (_touchComparing) {
        _touchComparing = false;
        _setCompareActive(false, 'touch');
      }
      const shouldRefresh = _pinching || _panDragging;
      _panDragging = false;
      _touchPendingPan = false;
      _pinching    = false;
      _previewGestureActive = false;
      if (shouldRefresh) scheduleLivePreview();
    } else if (e.touches.length === 1 && _pinching) {
      // Lifted one finger mid-pinch → switch to pan
      _pinching  = false;
      _panDragging = true;
      _touchPendingPan = false;
      _panStart  = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      _panOrigin = { x: previewPan.x, y: previewPan.y };
    }
  });

  zone.addEventListener('touchcancel', () => {
    _cancelCompareTouchHoldTimer();
    if (_touchComparing) {
      _touchComparing = false;
      _setCompareActive(false, 'touch');
    }
    const shouldRefresh = _pinching || _panDragging;
    _panDragging = false;
    _touchPendingPan = false;
    _pinching = false;
    _previewGestureActive = false;
    if (shouldRefresh) scheduleLivePreview();
  });

  window.addEventListener('blur', () => {
    _cancelCompareTouchHoldTimer();
    _touchComparing = false;
    _touchPendingPan = false;
    const shouldRefresh = _pinching || _panDragging || _previewGestureActive;
    _panDragging = false;
    _pinching = false;
    _previewGestureActive = false;
    zone.classList.remove('dragging');
    if (shouldRefresh) scheduleLivePreview();
  });

  // "Add more files" button (visible in section header when files are loaded)
  const addMoreBtn = document.getElementById('addMoreBtn');
  if (addMoreBtn) {
    addMoreBtn.addEventListener('click', () => input.click());
  }
}

// ─── Settings Listeners ───────────────────────────────────────────────────────
function _decimalPlaces(num) {
  if (!Number.isFinite(num)) return 0;
  const s = String(num);
  if (!s.includes('.')) return 0;
  return s.split('.')[1].length;
}

function _clampRangeInputValue(el, rawValue) {
  const minAttr  = parseFloat(el.min);
  const maxAttr  = parseFloat(el.max);
  const stepAttr = parseFloat(el.step);
  const min = Number.isFinite(minAttr) ? minAttr : -Infinity;
  const max = Number.isFinite(maxAttr) ? maxAttr : Infinity;
  let val = Number(rawValue);
  if (!Number.isFinite(val)) return null;
  val = Math.min(max, Math.max(min, val));

  if (Number.isFinite(stepAttr) && stepAttr > 0 && Number.isFinite(minAttr)) {
    const stepCount = Math.round((val - minAttr) / stepAttr);
    val = minAttr + stepCount * stepAttr;
    const precision = Math.max(_decimalPlaces(stepAttr), _decimalPlaces(minAttr), _decimalPlaces(maxAttr));
    val = Number(val.toFixed(precision));
    val = Math.min(max, Math.max(min, val));
  }
  return val;
}

function _extractNumericInputValue(text, allowedUnits = []) {
  const normalized = String(text ?? '').replace(',', '.');
  // Guard against excessively long pasted strings in editable range labels.
  if (normalized.length > MAX_EDITABLE_RANGE_INPUT_LENGTH) return null;
  // Accept suffixes shown in UI labels so users can edit in-place without removing units.
  const m = normalized.match(/^\s*([+-]?\d+(?:\.\d+)?)\s*(%|×|px)?\s*$/i);
  if (!m) return null;
  const unit = (m[2] || '').toLowerCase();
  if (allowedUnits.length > 0 && unit && !allowedUnits.map(u => String(u).toLowerCase()).includes(unit)) {
    return null;
  }
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function _isDevHost() {
  if (typeof window === 'undefined' || !window.location) return false;
  const host = (window.location.hostname || '').toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host.endsWith('.local');
}

function setupSettingsListeners() {
  const bindRangeControl = (id, valId, fmt, onValueChange, expectedUnit = '', onCommit = null) => {
    const el    = document.getElementById(id);
    const valEl = document.getElementById(valId);
    if (!el) return;

    let pointerGesture = false;
    let keyboardGesture = false;
    let dragCounted = false;
    let changedDuringPointer = false;
    let gestureBefore = null;
    const beginGesture = () => {
      if (!gestureBefore) gestureBefore = _createSettingsSnapshot();
    };
    const commitGesture = () => {
      if (!gestureBefore) return;
      _recordSettingsHistory(gestureBefore);
      gestureBefore = null;
    };

    el.addEventListener('pointerdown', () => {
      pointerGesture = true;
      changedDuringPointer = false;
      if (!dragCounted) {
        dragCounted = true;
        _activeSliderDrags += 1;
      }
      beginGesture();
    });
    const finishPointerGesture = () => {
      if (!pointerGesture) return;
      pointerGesture = false;
      if (dragCounted) {
        dragCounted = false;
        _activeSliderDrags = Math.max(0, _activeSliderDrags - 1);
      }
      const hadChanges = changedDuringPointer;
      changedDuringPointer = false;
      commitGesture();
      if (hadChanges && onCommit) onCommit();
    };
    el.addEventListener('pointerup', finishPointerGesture);
    el.addEventListener('pointercancel', finishPointerGesture);
    el.addEventListener('lostpointercapture', finishPointerGesture);
    el.addEventListener('change', finishPointerGesture);
    const rangeKeys = new Set([
      'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
      'Home', 'End', 'PageUp', 'PageDown',
    ]);
    el.addEventListener('keydown', event => {
      if (!rangeKeys.has(event.key)) return;
      keyboardGesture = true;
      beginGesture();
    });
    el.addEventListener('keyup', event => {
      if (!keyboardGesture || !rangeKeys.has(event.key)) return;
      keyboardGesture = false;
      commitGesture();
    });
    el.addEventListener('blur', () => {
      finishPointerGesture();
      keyboardGesture = false;
      commitGesture();
    });

    el.addEventListener('input', () => {
      if (valEl) valEl.textContent = fmt(el.value);
      const grouped = pointerGesture || keyboardGesture;
      if (grouped) beginGesture();
      if (pointerGesture) changedDuringPointer = true;
      onValueChange(el.value, { recordHistory: !grouped, interactive: pointerGesture });
    });

    // Double click slider track/thumb to reset to its default value.
    el.addEventListener('dblclick', () => {
      const defaultRaw = el.defaultValue ?? el.getAttribute('value') ?? el.value;
      const clamped = _clampRangeInputValue(el, defaultRaw);
      if (clamped == null) return;
      el.value = String(clamped);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Make the numeric text on the right editable.
    if (!valEl) return;
    valEl.classList.add('range-val-editable');
    valEl.setAttribute('contenteditable', 'true');
    valEl.setAttribute('role', 'textbox');
    valEl.setAttribute('spellcheck', 'false');
    const updateEditableName = () => {
      const labelledBy = el.getAttribute('aria-labelledby')?.split(/\s+/).filter(Boolean) || [];
      const labelledText = labelledBy
        .map(labelId => document.getElementById(labelId)?.textContent?.trim())
        .filter(Boolean)
        .join(' ');
      const visibleLabel = el.closest('.setting-row')?.querySelector('.setting-label, .blur-sub-label');
      const controlName = labelledText || visibleLabel?.textContent?.trim() || el.getAttribute('aria-label') || id;
      const editableName = tf('editSettingValue', { name: controlName });
      valEl.setAttribute('aria-label', editableName);
      valEl.setAttribute('title', editableName);
    };
    updateEditableName();
    document.addEventListener('instaframe:languagechange', updateEditableName);

    const commit = () => {
      const parsed = _extractNumericInputValue(valEl.textContent, expectedUnit ? [expectedUnit] : []);
      if (parsed == null) {
        valEl.textContent = fmt(el.value);
        return;
      }
      const clamped = _clampRangeInputValue(el, parsed);
      if (clamped == null) {
        valEl.textContent = fmt(el.value);
        return;
      }
      el.value = String(clamped);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };

    valEl.addEventListener('focus', () => {
      valEl.textContent = el.value;
      const sel = document.getSelection();
      if (sel) {
        try { sel.selectAllChildren(valEl); } catch (err) {
          if (_isDevHost()) {
            console.debug('Text selection failed for editable range value (visual-only fallback):', err);
          }
        }
      }
    });
    valEl.addEventListener('blur', commit);
    valEl.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        valEl.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        valEl.textContent = fmt(el.value);
        valEl.blur();
      }
    });
  };

  const commitVisualRange = () => {
    saveSettings();
    updateUI();
    scheduleLivePreview({ immediate: true });
  };

  [
    ['thicknessRange',          'thicknessRangeVal',          v => parseFloat(v).toFixed(1) + '×', '×'],
    ['imageOffsetRange',        'imageOffsetRangeVal',        v => parseFloat(v).toFixed(0) + '%', '%'],
    ['shotOnFontRange',         'shotOnFontRangeVal',         v => parseFloat(v).toFixed(1) + '×', '×'],
    ['exifFontRange',           'exifFontRangeVal',           v => parseFloat(v).toFixed(1) + '×', '×'],
    ['lineGapRange',            'lineGapRangeVal',            v => parseFloat(v).toFixed(1) + '×', '×'],
    ['textOffsetRange',         'textOffsetRangeVal',         v => parseFloat(v).toFixed(1),       ''],
    ['outerPaddingRange',       'outerPaddingRangeVal',       v => v + '%',                         '%'],
    ['mapOverlayOpacityRange',  'mapOverlayOpacityVal',       v => v + '%',                         '%'],
    ['watermarkSize',            'watermarkSizeVal',           v => v + '%',                         '%'],
    ['watermarkOpacity',         'watermarkOpacityVal',        v => v + '%',                         '%'],
  ].forEach(([id, valId, fmt, unit]) => bindRangeControl(
    id, valId, fmt, (_value, options) => applySettings(options), unit, commitVisualRange
  ));

  // Frame color radios (standard swatches)
  document.querySelectorAll('input[name="frameColor"]').forEach(radio => {
    radio.addEventListener('change', () => {
      // Standard color selected — deactivate custom
      state.isCustomColor = false;
      const btn = document.getElementById('customColorBtn');
      if (btn) btn.classList.remove('active');
      applySettings();
    });
  });

  // Custom color — single rainbow button
  const picker    = document.getElementById('customColorPicker');
  const customBtn = document.getElementById('customColorBtn');

  if (customBtn && picker) {
    picker.addEventListener('input', () => {
      state.isCustomColor    = true;
      state.customColorValue = picker.value;
      updateCustomColorBtn(picker.value);
      // Deselect standard radio
      document.querySelectorAll('input[name="frameColor"]').forEach(r => r.checked = false);
      applySettings();
    });
    picker.addEventListener('change', () => {
      state.isCustomColor    = true;
      state.customColorValue = picker.value;
      updateCustomColorBtn(picker.value);
      document.querySelectorAll('input[name="frameColor"]').forEach(r => r.checked = false);
      applySettings();
    });
  }

  // Font family selector — track popularity + rebuild select
  const fontFamilyEl = document.getElementById('fontFamily');
  if (fontFamilyEl) {
    fontFamilyEl.addEventListener('change', () => {
      recordFontUsage(fontFamilyEl.value);
      buildFontSelect(); // Rebuild with updated popularity
      applySettings();
    });
  }

  // Font style and visibility controls
  [...TEXT_STYLE_SETTING_IDS, 'showShotOn', 'showExifInfo', 'showLocation'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', applySettings);
  });

  document.querySelectorAll('input[name="textColorMode"]').forEach(radio => {
    radio.addEventListener('change', applySettings);
  });
  const textColorPicker = document.getElementById('textColorPicker');
  textColorPicker?.addEventListener('input', () => {
    const custom = document.getElementById('text-color-custom');
    if (custom) custom.checked = true;
    applySettings();
  });

  const mapOverlayToggle = document.getElementById('showMapOverlay');
  mapOverlayToggle?.addEventListener('change', async () => {
    if (mapOverlayToggle.checked && !await requestLocationNetworkConsent()) {
      mapOverlayToggle.checked = false;
    }
    _mapboxUnavailableNotified = false;
    applySettings();
  });

  // Live EXIF panel inputs: apply immediately on each change
  ['live-exif-make', 'live-exif-model', 'live-exif-lens', 'live-exif-fl', 'live-exif-fn', 'live-exif-et', 'live-exif-iso', 'live-exif-location']
    .forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('input', scheduleLiveExifEditApply);
      el.addEventListener('change', scheduleLiveExifEditApply);
    });
  document.getElementById('resolveLocationNameBtn')?.addEventListener('click', resolveLiveExifLocation);

  // Frame background mode radios
  document.querySelectorAll('input[name="frameBackground"]').forEach(r => {
    r.addEventListener('change', applySettings);
  });

  // Blur background sliders
  [
    ['blurRadiusRange',     'blurRadiusVal',     v => v + 'px', 'px'],
    ['blurBrightnessRange', 'blurBrightnessVal', v => v + '%',  '%'],
  ].forEach(([id, valId, fmt, unit]) => bindRangeControl(
    id, valId, fmt, (_value, options) => applySettings(options), unit, commitVisualRange
  ));

  const blurStyleEl = document.getElementById('blurStyleSelect');
  if (blurStyleEl) blurStyleEl.addEventListener('change', applySettings);

  // Film preset selector, mobile chips, and strength slider
  const filmPresetEl = document.getElementById('filmPresetSelect');
  if (filmPresetEl) filmPresetEl.addEventListener('change', applySettings);
  const filmChips = [...document.querySelectorAll('#filmPresetChips .film-preset-chip')];
  const selectFilmChip = (chip, { focus = false } = {}) => {
    const preset = chip?.dataset.preset || 'off';
    if (filmPresetEl) filmPresetEl.value = preset;
    _syncFilmPresetChips(preset, { focus });
    applySettings();
  };
  filmChips.forEach((chip, index) => {
    chip.addEventListener('click', () => selectFilmChip(chip));
    chip.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      let nextIndex = index;
      if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = filmChips.length - 1;
      else {
        const direction = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
        nextIndex = (index + direction + filmChips.length) % filmChips.length;
      }
      selectFilmChip(filmChips[nextIndex], { focus: true });
    });
  });
  bindRangeControl(
    'filmStrengthRange', 'filmStrengthVal', v => v + '%',
    (_value, options) => applySettings(options), '%', commitVisualRange
  );

  // Location icon picker
  const iconButtons = [...document.querySelectorAll('.icon-pick-btn')];
  iconButtons.forEach((btn, index) => {
    btn.addEventListener('click', () => {
      _syncLocationIconPicker(btn.dataset.icon);
      applySettings();
    });
    btn.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      let nextIndex = index;
      if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = iconButtons.length - 1;
      else {
        const direction = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
        nextIndex = (index + direction + iconButtons.length) % iconButtons.length;
      }
      const next = iconButtons[nextIndex];
      _syncLocationIconPicker(next.dataset.icon, { focus: true });
      applySettings();
    });
  });

  // Location position radios
  document.querySelectorAll('input[name="locationPos"]').forEach(r => {
    r.addEventListener('change', applySettings);
  });
  document.querySelectorAll('input[name="mapOverlayPos"]').forEach(r => {
    r.addEventListener('change', applySettings);
  });

  const watermarkFile = document.getElementById('watermarkFile');
  const chooseWatermark = document.getElementById('chooseWatermark');
  chooseWatermark.addEventListener('click', () => watermarkFile.click());
  watermarkFile.addEventListener('change', () => {
    const file = watermarkFile.files[0];
    watermarkFile.value = '';
    if (file) void _loadWatermark(file);
  });
  document.getElementById('removeWatermark').addEventListener('click', () => {
    _watermarkLoad?.abort();
    chooseWatermark.focus();
    _setWatermarkAsset(null);
  });
  document.getElementById('watermarkTint').addEventListener('change', applySettings);
  document.getElementById('watermarkColor').addEventListener('input', applySettings);
  document.querySelectorAll('input[name="watermarkPosition"]').forEach(radio => {
    radio.addEventListener('change', applySettings);
  });

  // Aspect ratio radios
  document.querySelectorAll('input[name="aspectRatio"]').forEach(radio => {
    radio.addEventListener('change', () => {
      if (radio.checked && ['4:5', '3:4', '9:16'].includes(radio.value)) {
        const portrait = document.getElementById('aspect-orientation-portrait');
        if (portrait) portrait.checked = true;
      }
      applySettings();
    });
  });
  document.querySelectorAll('input[name="aspectOrientation"]').forEach(radio => {
    radio.addEventListener('change', applySettings);
  });

  // ── Export: photo format + quality ───────────────────────────────────────
  document.querySelectorAll('input[name="exportPhotoFormat"]').forEach(r => {
    r.addEventListener('change', () => {
      const before = _createSettingsSnapshot();
      _syncPhotoQualityAvailability(r.value);
      // Photo format doesn't need re-generation (applied at download time) — just save
      const pFmt = document.querySelector('input[name="exportPhotoFormat"]:checked');
      const nextFormat = pFmt ? pFmt.value : 'jpeg';
      if (state.settings.exportPhotoFormat !== nextFormat) _abortGlobalExportForMutation();
      state.settings.exportPhotoFormat = nextFormat;
      _recordSettingsHistory(before);
      saveSettings();
      updateOutputEstimates();
    });
  });

  bindRangeControl(
    'photoQualityRange',
    'photoQualityRangeVal',
    v => v + '%',
    (v, options) => {
      const before = _createSettingsSnapshot();
      const nextQuality = parseInt(v, 10);
      if (state.settings.exportPhotoQuality !== nextQuality) _abortGlobalExportForMutation();
      state.settings.exportPhotoQuality = nextQuality;
      if (options?.recordHistory !== false) _recordSettingsHistory(before);
      saveSettings();
      updateOutputEstimates();
    },
    '%'
  );

  // ── Export: video bitrate (format wired in initVideoFormatOptions) ────────
  document.querySelectorAll('input[name="exportVideoBitrate"], input[name="exportVideoFps"], input[name="videoMemoryMode"]').forEach(r => {
    r.addEventListener('change', onVideoExportSettingChange);
  });

  // ── Spatial photos: export mode, frame depth, 3D preview ─────────────────
  document.querySelectorAll('input[name="exportSpatialMode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      const before = _createSettingsSnapshot();
      const checked = document.querySelector('input[name="exportSpatialMode"]:checked');
      const next = checked ? checked.value : 'heic';
      if (state.settings.exportSpatialMode !== next) _abortGlobalExportForMutation();
      state.settings.exportSpatialMode = next;
      _recordSettingsHistory(before);
      saveSettings();
      _syncSpatialExportControls();
      updateOutputEstimates();
    });
  });
  bindRangeControl(
    'spatialDepthRange',
    'spatialDepthRangeVal',
    v => Number(v).toFixed(1) + '%',
    (v, options) => {
      const before = _createSettingsSnapshot();
      const next = Math.max(0, Math.min(3, parseFloat(v) || 0));
      if (state.settings.spatialDepth !== next) _abortGlobalExportForMutation();
      state.settings.spatialDepth = next;
      if (options?.recordHistory !== false) _recordSettingsHistory(before);
      saveSettings();
      void _refreshSpatialPreview();
    },
    '%'
  );
  document.getElementById('spatialPreviewBtn')?.addEventListener('click', () => toggleSpatialPreview());
}

function setupHistoryControls() {
  document.getElementById('undoEditBtn')?.addEventListener('click', undoSettings);
  document.getElementById('redoEditBtn')?.addEventListener('click', redoSettings);
  document.getElementById('mobileUndoBtn')?.addEventListener('click', undoSettings);
  document.getElementById('mobileRedoBtn')?.addEventListener('click', redoSettings);
  updateHistoryButtons();
}

function _isTypingTarget(target) {
  if (!target) return false;
  if (target.isContentEditable || target.closest?.('[contenteditable="true"], [contenteditable=""]')) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function _isInteractiveShortcutTarget(target) {
  return !!target?.closest?.(
    'button, a, summary, [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="combobox"], [role="listbox"], [role="option"], [role="slider"], [role="separator"]'
  );
}

function setupCompareControls() {
  const btn = document.getElementById('previewCompareBtn');
  if (btn) {
    let activePointerId = null;
    const endPointer = event => {
      if (activePointerId !== null && event?.pointerId != null && event.pointerId !== activePointerId) return;
      if (activePointerId !== null && btn.hasPointerCapture?.(activePointerId)) {
        try { btn.releasePointerCapture(activePointerId); } catch (_) {}
      }
      activePointerId = null;
      _setCompareActive(false, 'button');
    };
    btn.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (!_isFilmCompareAvailable()) return;
      event.preventDefault();
      event.stopPropagation();
      activePointerId = event.pointerId;
      try { btn.setPointerCapture?.(event.pointerId); } catch (_) {}
      _setCompareActive(true, 'button');
    });
    btn.addEventListener('pointerup', endPointer);
    btn.addEventListener('pointercancel', endPointer);
    btn.addEventListener('lostpointercapture', endPointer);
    btn.addEventListener('contextmenu', event => event.preventDefault());
    btn.addEventListener('keydown', event => {
      if (event.key !== ' ' && event.code !== 'Space' && event.key !== 'Enter') return;
      if (!_isFilmCompareAvailable()) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      _setCompareActive(true, 'button-key');
    });
    btn.addEventListener('keyup', event => {
      if (event.key !== ' ' && event.code !== 'Space' && event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      _setCompareActive(false, 'button-key');
    });
    btn.addEventListener('blur', () => {
      activePointerId = null;
      _setCompareActive(false, 'button');
      _setCompareActive(false, 'button-key');
    });
  }

  window.addEventListener('blur', _clearCompareHold);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) _clearCompareHold();
  });
}

function setupKeyboardShortcuts() {
  window.addEventListener('keydown', e => {
    if (_isTypingTarget(e.target)) return;
    if (document.querySelector('.map-modal.open')) return;

    const key = (e.key || '').toLowerCase();
    const withMod = e.metaKey || e.ctrlKey;

    if (withMod && !e.altKey && key === 'z' && !e.shiftKey) {
      e.preventDefault();
      undoSettings();
      return;
    }
    if (withMod && !e.altKey && (key === 'y' || (key === 'z' && e.shiftKey))) {
      e.preventDefault();
      redoSettings();
      return;
    }
    if (withMod && !e.altKey && key === '0') {
      e.preventDefault();
      resetPreviewView();
      return;
    }
    if (withMod && e.shiftKey && key === 'backspace') {
      e.preventDefault();
      clearAllItems();
      return;
    }
    if (_isInteractiveShortcutTarget(e.target)) return;
    if (key === 'delete' || key === 'backspace') {
      if (state.selectedItemId != null) {
        e.preventDefault();
        removeItem(state.selectedItemId);
      }
      return;
    }
    // Space: hold for before/after compare when film preset is active;
    // otherwise toggle video play/pause when a video is in preview.
    if ((key === ' ' || e.code === 'Space') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (_isFilmCompareAvailable()) {
        e.preventDefault();
        if (!e.repeat) _setCompareActive(true, 'space');
        return;
      }
      const item = getSelectedPreviewItem();
      if (item && item.isVideo && !e.repeat) {
        e.preventDefault();
        const video = document.getElementById('livePreviewVideo');
        if (video) {
          if (video.paused || video.ended) {
            if (video.ended) video.currentTime = 0;
            video.play().catch(() => {});
          } else {
            video.pause();
          }
        }
      }
    }
  });

  window.addEventListener('keyup', e => {
    if ((e.key === ' ' || e.code === 'Space') && _compareHoldSources.has('space')) {
      e.preventDefault();
      _setCompareActive(false, 'space');
    }
  });
}

// ─── Animation helpers ────────────────────────────────────────────────────────
/**
 * Fade an element in or out without layout jank.
 * - show=true:  set display, force reflow, then fade opacity to 1
 * - show=false: fade opacity to 0, then set display:none after transition
 */
function setVisible(el, show, displayVal = '') {
  if (!el) return;
  if (el._fadeTimer) { clearTimeout(el._fadeTimer); el._fadeTimer = null; }

  if (show) {
    el.classList.remove('is-hidden');
    if (el.style.display === 'none') {
      el.style.opacity = '0';
      el.style.display = displayVal || '';
      void el.offsetWidth; // force reflow so transition fires
    }
    el.style.opacity = '1';
  } else {
    el.style.opacity = '0';
    el._fadeTimer = setTimeout(() => {
      el.style.display = 'none';
      el.classList.add('is-hidden');
      el._fadeTimer = null;
    }, 190);
  }
}

// ─── Custom Color Button ──────────────────────────────────────────────────────
function updateCustomColorBtn(color) {
  const btn  = document.getElementById('customColorBtn');
  const icon = document.getElementById('customColorIcon');
  if (!btn || !icon) return;
  btn.classList.add('active');
  icon.style.background = color;
  icon.style.borderRadius = '50%';
}

// ─── Preview Quality Popup ────────────────────────────────────────────────────
const QUALITY_I18N_KEYS = {
  auto: 'previewQualityAutoShort',
  draft: 'previewQualityDraftShort',
  normal: 'previewQualityNormalShort',
  high: 'previewQualityHighShort',
  max: 'previewQualityMaxShort',
};

function setupPreviewQuality() {
  const btn   = document.getElementById('previewQualityBtn');
  const popup = document.getElementById('previewQualityPopup');
  const label = document.getElementById('previewQualityLabel');
  if (!btn || !popup) return;

  // Restore saved quality
  const saved = loadPrefs().previewQuality || 'auto';
  setPreviewQuality(saved, { schedule: false });

  const options = [...popup.querySelectorAll('.pq-option')];
  const closePopup = ({ restoreFocus = false, allowFocusToLeave = false } = {}) => {
    const focusedInside = popup.contains(document.activeElement);
    popup.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    if (restoreFocus || (focusedInside && !allowFocusToLeave)) btn.focus();
  };
  const openPopup = () => {
    popup.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    (options.find(option => option.getAttribute('aria-checked') === 'true') || options[0])?.focus();
  };
  const chooseOption = opt => {
    const q = opt.dataset.q;
    setPreviewQuality(q, { schedule: false });
    closePopup({ restoreFocus: true });
    scheduleLivePreview();
  };

  btn.addEventListener('click', e => {
    e.stopPropagation();
    if (popup.classList.contains('open')) closePopup();
    else openPopup();
  });

  options.forEach(opt => {
    opt.addEventListener('click', () => chooseOption(opt));
    opt.addEventListener('keydown', event => {
      const index = options.indexOf(opt);
      let nextIndex = null;
      if (event.key === 'ArrowDown' || event.key === 'ArrowRight') nextIndex = (index + 1) % options.length;
      if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') nextIndex = (index - 1 + options.length) % options.length;
      if (event.key === 'Home') nextIndex = 0;
      if (event.key === 'End') nextIndex = options.length - 1;
      if (nextIndex != null) {
        event.preventDefault();
        options[nextIndex].focus();
      } else if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        chooseOption(opt);
      } else if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') event.preventDefault();
        closePopup({
          restoreFocus: event.key === 'Escape',
          allowFocusToLeave: event.key === 'Tab',
        });
      }
    });
  });

  document.addEventListener('click', e => {
    if (!btn.contains(e.target) && !popup.contains(e.target)) {
      closePopup();
    }
  });
  document.querySelectorAll('input[name="mobilePreviewQuality"]').forEach(radio => {
    radio.addEventListener('change', () => {
      if (!radio.checked) return;
      setPreviewQuality(radio.value, { schedule: true });
    });
  });
  document.addEventListener('instaframe:languagechange', refreshPreviewQualityTranslation);
}

function _applyQualitySelection(q, popup, label) {
  popup.querySelectorAll('.pq-option').forEach(o => {
    const selected = o.dataset.q === q;
    o.classList.toggle('active', selected);
    o.setAttribute('aria-checked', String(selected));
  });
  document.querySelectorAll('input[name="mobilePreviewQuality"]').forEach(radio => {
    radio.checked = radio.value === q;
  });
  const translatedValue = t(QUALITY_I18N_KEYS[q] || QUALITY_I18N_KEYS.auto);
  if (label) label.textContent = translatedValue;
  document.getElementById('previewQualityBtn')?.setAttribute(
    'aria-label',
    tf('previewQualityControl', { value: translatedValue })
  );
  updatePreviewViewModifiedState();
}

function setPreviewQuality(q, options = {}) {
  const { schedule = false } = options;
  const quality = InstaFrameCore.normalizePreviewQuality(q);
  const prefs = loadPrefs();
  prefs.previewQuality = quality;
  savePrefs(prefs);
  const popup = document.getElementById('previewQualityPopup');
  const label = document.getElementById('previewQualityLabel');
  if (popup) _applyQualitySelection(quality, popup, label);
  else updatePreviewViewModifiedState();
  if (schedule) scheduleLivePreview();
}

function refreshPreviewQualityTranslation() {
  const quality = InstaFrameCore.normalizePreviewQuality(loadPrefs().previewQuality);
  const popup = document.getElementById('previewQualityPopup');
  const label = document.getElementById('previewQualityLabel');
  if (popup) _applyQualitySelection(quality, popup, label);
}

// ─── Sidebar Resize ───────────────────────────────────────────────────────────
function setupSidebarResize() {
  const handle  = document.getElementById('sidebarResizeHandle');
  const sidebar = document.querySelector('.sidebar');
  if (!handle || !sidebar) return;

  const minWidth = 220;
  const maxWidth = 480;
  const applyWidth = (value, persist = false) => {
    const width = Math.min(Math.max(Math.round(value), minWidth), maxWidth);
    document.documentElement.style.setProperty('--sidebar-w', width + 'px');
    handle.setAttribute('aria-valuenow', String(width));
    if (persist) {
      const nextPrefs = loadPrefs();
      nextPrefs.sidebarWidth = width;
      savePrefs(nextPrefs);
      scheduleLivePreview();
    }
    return width;
  };

  const prefs = loadPrefs();
  if (prefs.sidebarWidth) {
    applyWidth(prefs.sidebarWidth);
  } else applyWidth(sidebar.offsetWidth);

  let _resizing = false;
  let _startX   = 0;
  let _startW   = 0;
  const isRight = () => document.documentElement.getAttribute('data-layout') === 'right';

  handle.addEventListener('mousedown', e => {
    _resizing = true;
    _startX   = e.clientX;
    _startW   = sidebar.offsetWidth;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    e.preventDefault();
  });

  window.addEventListener('mousemove', e => {
    if (!_resizing) return;
    const delta = isRight() ? _startX - e.clientX : e.clientX - _startX;
    applyWidth(_startW + delta);
  });

  window.addEventListener('mouseup', () => {
    if (!_resizing) return;
    _resizing = false;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    applyWidth(sidebar.offsetWidth, true);
  });

  handle.addEventListener('keydown', event => {
    const current = sidebar.offsetWidth;
    let next = null;
    if (event.key === 'ArrowLeft') next = current + (isRight() ? 10 : -10);
    if (event.key === 'ArrowRight') next = current + (isRight() ? -10 : 10);
    if (event.key === 'Home') next = minWidth;
    if (event.key === 'End') next = maxWidth;
    if (next == null) return;
    event.preventDefault();
    applyWidth(next, true);
  });
}

// ─── Utilities ────────────────────────────────────────────────────────────────
function escHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// ─── Preferences (theme / layout) ────────────────────────────────────────────
const PREFS_KEY = 'instaframe_prefs';
function loadPrefs() { try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; } }
function savePrefs(p)  { try { localStorage.setItem(PREFS_KEY, JSON.stringify(p)); } catch {} }

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme || 'light');
}

// A page that embeds InstaFrame can set the theme with ?theme= and keep it in step
// afterwards with postMessage({ type: 'instaframe:theme', theme }). Neither is saved,
// so opening InstaFrame on its own still uses the visitor's choice.
const EMBED_THEME = InstaFrameCore.embedThemeFromSearch(location.search);
function _syncThemeChoice(theme) {
  document.querySelectorAll('input[name="themeChoice"]').forEach(r => { r.checked = r.value === theme; });
}
window.addEventListener('message', event => {
  if (window.parent === window || event.source !== window.parent) return;
  const theme = InstaFrameCore.embedThemeFromMessage(event.data);
  if (!theme) return;
  applyTheme(theme);
  _syncThemeChoice(theme);
});
function applyLayout(layout) {
  document.documentElement.setAttribute('data-layout', layout || 'left');
}
function applyEditorSize(size) {
  const normalized = ['compact', 'comfortable', 'large'].includes(size) ? size : 'comfortable';
  document.documentElement.setAttribute('data-editor-size', normalized);
}

function rerenderCards() {
  state.items.forEach(item => {
    const card = document.getElementById(`item-${item.id}`);
    const preview = card?.querySelector('.card-preview');
    preview?.setAttribute('aria-label', tf('selectPreview', { name: item.file.name }));
    const downloadBtn = card?.querySelector('[data-action="download"]');
    downloadBtn?.setAttribute('aria-label', tf('downloadSingleNamed', { name: item.file.name }));
    downloadBtn?.setAttribute('title', t('downloadSingle'));
    const removeBtn = card?.querySelector('[data-action="remove"]');
    removeBtn?.setAttribute('aria-label', tf('removeNamed', { name: item.file.name }));
    removeBtn?.setAttribute('title', t('remove'));
    updateItemStatus(item);
    if (item.status === 'done') updateItemPreview(item);
  });
  const livePreviewError = document.getElementById('livePreviewError');
  if (livePreviewError && !livePreviewError.hidden) {
    const selectedItem = getSelectedPreviewItem();
    if (selectedItem?.previewFailure) _setLivePreviewError(_videoPreviewFailureMessage(selectedItem));
    else if (selectedItem?.status === 'error') _setLivePreviewError(_getItemErrorMessage(selectedItem));
  }
  updateUI();
}

function setupCustomizePanel() {
  const btn    = document.getElementById('customizeBtn');
  const panel  = document.getElementById('customizePanel');
  const scroll = document.getElementById('sidebarScroll');
  if (!btn || !panel || !scroll) return;

  const setOpen = (open, { focus = true } = {}) => {
    if (_usesMobileLayout()) {
      if (open) _openMobileSheet('more', { focus });
      else if (_mobileOpenSheet === 'more') _closeMobileSheet({ restoreFocus: focus });
      return;
    }
    panel.classList.toggle('panel-open', open);
    scroll.classList.toggle('panel-open', open);
    btn.classList.toggle('active', open);
    btn.setAttribute('aria-expanded', String(open));
    panel.inert = !open;
    panel.setAttribute('aria-hidden', String(!open));
    scroll.inert = open;
    scroll.setAttribute('aria-hidden', String(open));
    if (open && focus) {
      [...panel.querySelectorAll('input, button, select, a')]
        .find(el => !el.disabled && el.getClientRects().length > 0)?.focus();
    }
  };
  _setDesktopCustomizeOpen = setOpen;

  // Toggle panel visibility — class-based so CSS transitions run
  btn.addEventListener('click', () => {
    const open = panel.classList.contains('panel-open');
    setOpen(!open);
  });
  panel.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (_usesMobileLayout()) {
      _closeMobileSheet({ restoreFocus: true });
    } else {
      setOpen(false);
      btn.focus();
    }
  });

  const prefs = loadPrefs();

  // ── Theme ──────────────────────────────────────────────────────────────────
  const savedTheme = EMBED_THEME || prefs.theme || 'dark';
  applyTheme(savedTheme);
  document.querySelectorAll('input[name="themeChoice"]').forEach(r => {
    if (r.value === savedTheme) r.checked = true;
    r.addEventListener('change', () => {
      applyTheme(r.value);
      const p = loadPrefs(); p.theme = r.value; savePrefs(p);
    });
  });

  // ── Layout ─────────────────────────────────────────────────────────────────
  const savedLayout = prefs.layout || 'left';
  applyLayout(savedLayout);
  document.querySelectorAll('input[name="layoutChoice"]').forEach(r => {
    if (r.value === savedLayout) r.checked = true;
    r.addEventListener('change', () => {
      applyLayout(r.value);
      const p = loadPrefs(); p.layout = r.value; savePrefs(p);
    });
  });

  // ── EXIF editor size ───────────────────────────────────────────────────────
  const savedEditorSize = prefs.editorSize || 'comfortable';
  applyEditorSize(savedEditorSize);
  document.querySelectorAll('input[name="editorSizeChoice"]').forEach(r => {
    if (r.value === savedEditorSize) r.checked = true;
    r.addEventListener('change', () => {
      applyEditorSize(r.value);
      const p = loadPrefs(); p.editorSize = r.value; savePrefs(p);
    });
  });

  // ── Accent color presets ───────────────────────────────────────────────────
  const accentSwatches = document.getElementById('accentSwatches');
  const accentPicker   = document.getElementById('accentColorPicker');
  const savedAccent    = prefs.accentColor;

  function _activateSwatch(color, { custom = false } = {}) {
    document.querySelectorAll('.accent-swatch').forEach(s => {
      const active = !custom && s.dataset.color === color;
      s.classList.toggle('active', active);
      s.setAttribute('aria-pressed', String(active));
    });
    const customBtn = document.getElementById('accentCustomBtn');
    const isPreset  = !!document.querySelector(`.accent-swatch[data-color="${color}"]`);
    const customActive = custom || !isPreset;
    if (customBtn) {
      customBtn.classList.toggle('active', customActive);
      customBtn.setAttribute('aria-pressed', String(customActive));
    }
    if (accentPicker) accentPicker.value = color;
  }

  if (accentSwatches) {
    accentSwatches.querySelectorAll('.accent-swatch').forEach(btn => {
      btn.addEventListener('click', () => {
        const color = btn.dataset.color;
        _applyAccentColor(color);
        _activateSwatch(color);
        const p = loadPrefs(); p.accentColor = color; savePrefs(p);
      });
    });
  }
  document.getElementById('accentCustomBtn')?.addEventListener('click', () => accentPicker?.click());
  if (accentPicker) {
    accentPicker.addEventListener('input', () => {
      _applyAccentColor(accentPicker.value);
      _activateSwatch(accentPicker.value, { custom: true });
      const p = loadPrefs(); p.accentColor = accentPicker.value; savePrefs(p);
    });
  }
  // Restore saved accent (default to cyan)
  const effectiveAccent = savedAccent || '#bdd7e3';
  _applyAccentColor(effectiveAccent);
  _activateSwatch(effectiveAccent);

}

// ─── Mobile Editor (pinned preview, tool dock, filmstrip, sheets) ─────────────
function _syncMobileVideoExportVisibility() {
  const group = document.getElementById('exportVideoGroup');
  const toggle = document.getElementById('mobileVideoExportToggle');
  if (!group || !toggle) return;
  const hasVideo = state.items.some(item => item.isVideo);
  const expanded = _mobileVideoExportManual === null ? hasVideo : _mobileVideoExportManual;
  group.classList.toggle('is-expanded', expanded);
  toggle.setAttribute('aria-expanded', String(expanded));
}

function _releaseMobileFilmstripResources() {
  const track = document.getElementById('mobileFilmstripTrack');
  if (!track) return;
  track.querySelectorAll('canvas').forEach(canvas => {
    canvas.width = 0;
    canvas.height = 0;
  });
  track.innerHTML = '';
}

function _refreshMobileFilmstripThumb(item) {
  if (!item) return;
  const btn = document.getElementById(`filmstrip-item-${item.id}`);
  if (!btn) return;
  btn.classList.toggle('has-error', item.status === 'error');
  const card = document.getElementById(`item-${item.id}`);
  const src = card?.querySelector('canvas.thumb-framed')
    || card?.querySelector('canvas.thumb-source')
    || card?.querySelector('img.thumb-orig');
  const thumbCanvas = btn.querySelector('canvas');
  if (!thumbCanvas || !src) return;
  const srcW = src.naturalWidth || src.width || 0;
  const srcH = src.naturalHeight || src.height || 0;
  if (!(srcW > 0 && srcH > 0)) return;
  const size = 88;
  if (thumbCanvas.width !== size || thumbCanvas.height !== size) {
    thumbCanvas.width = size;
    thumbCanvas.height = size;
  }
  const ctx = thumbCanvas.getContext('2d');
  if (!ctx) return;
  const scale = Math.max(size / srcW, size / srcH);
  const drawW = srcW * scale;
  const drawH = srcH * scale;
  const drawX = (size - drawW) / 2;
  const drawY = (size - drawH) / 2;
  try {
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(src, drawX, drawY, drawW, drawH);
  } catch (_) { /* source may not be ready yet */ }
}

function _syncMobileFilmstripSelection() {
  const track = document.getElementById('mobileFilmstripTrack');
  if (!track) return;
  const selectedId = state.selectedItemId ?? state.items[0]?.id ?? null;
  let activeBtn = null;
  track.querySelectorAll('.mobile-filmstrip-thumb').forEach(btn => {
    const active = Number(btn.dataset.itemId) === selectedId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
    if (active) activeBtn = btn;
  });
  if (activeBtn && _usesMobileLayout()) {
    activeBtn.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
  }
}

function _syncMobileFilmstrip() {
  const strip = document.getElementById('mobileFilmstrip');
  const track = document.getElementById('mobileFilmstripTrack');
  if (!strip || !track) return;
  const show = _usesMobileLayout() && state.items.length > 1;
  strip.hidden = !show;
  const itemIds = new Set(state.items.map(item => String(item.id)));
  [...track.children].forEach(child => {
    if (!itemIds.has(child.dataset.itemId)) {
      child.querySelectorAll('canvas').forEach(canvas => { canvas.width = 0; canvas.height = 0; });
      child.remove();
    }
  });
  if (!state.items.length) return;
  const selectedId = state.selectedItemId ?? state.items[0]?.id ?? null;
  state.items.forEach(item => {
    let btn = document.getElementById(`filmstrip-item-${item.id}`);
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mobile-filmstrip-thumb';
      btn.id = `filmstrip-item-${item.id}`;
      btn.dataset.itemId = String(item.id);
      const thumbCanvas = document.createElement('canvas');
      thumbCanvas.width = 88;
      thumbCanvas.height = 88;
      btn.appendChild(thumbCanvas);
      if (item.isVideo) {
        const badge = document.createElement('span');
        badge.className = 'mobile-filmstrip-badge';
        badge.setAttribute('aria-hidden', 'true');
        badge.textContent = '▶';
        btn.appendChild(badge);
      }
      btn.addEventListener('click', () => {
        if (item.status === 'error') {
          selectItem(item.id, { switchMobileTab: false });
          _openMobileSheet('photos');
        } else {
          selectItem(item.id, { switchMobileTab: false });
        }
      });
      track.appendChild(btn);
    }
    btn.setAttribute('aria-label', tf('selectPreview', { name: item.file.name }));
    btn.classList.toggle('active', item.id === selectedId);
    btn.classList.toggle('has-error', item.status === 'error');
    btn.setAttribute('aria-pressed', String(item.id === selectedId));
    _refreshMobileFilmstripThumb(item);
  });
}

function _syncExifDrawerLocation() {
  const drawer = document.getElementById('previewExifDrawer');
  const desktopWrap = document.getElementById('previewExifWrap');
  const mobileSlot = document.getElementById('mobileExifSection');
  if (!drawer || !desktopWrap || !mobileSlot) return;
  const mobile = _usesMobileLayout();
  if (mobile) {
    if (drawer.parentElement !== mobileSlot) {
      mobileSlot.appendChild(drawer);
    }
    const content = document.getElementById('previewExifContent');
    if (content) {
      content.inert = false;
      content.setAttribute('aria-hidden', 'false');
    }
    updateLiveExifPanel();
  } else {
    if (drawer.parentElement !== desktopWrap) {
      desktopWrap.appendChild(drawer);
      const desktopOpen = loadPrefs().exifEditorOpen !== false;
      setLiveExifPanelOpen(desktopOpen);
    }
  }
}

function _setMobileTool(tool, { focus = false } = {}) {
  const strip = document.getElementById('mobileToolStrip');
  if (!strip) return;
  let targetTool = tool || 'film';
  if (targetTool === 'text' && state.settings.frameBackground === 'none') {
    targetTool = 'frame';
  }
  const buttons = [...strip.querySelectorAll('.mobile-tool-btn')];
  const matched = buttons.find(btn => btn.dataset.tool === targetTool && !btn.disabled)
    || buttons.find(btn => !btn.disabled);
  if (!matched) return;
  _mobileActiveTool = matched.dataset.tool;
  document.body.setAttribute('data-mobile-tool', _mobileActiveTool);
  buttons.forEach(btn => {
    const selected = btn === matched;
    btn.classList.toggle('active', selected);
    btn.setAttribute('aria-selected', String(selected));
    btn.tabIndex = selected ? 0 : -1;
    if (selected && focus) btn.focus();
  });
  const scroll = document.getElementById('sidebarScroll');
  if (scroll) scroll.scrollTop = 0;
  if (_mobileActiveTool === 'exif') updateLiveExifPanel();
  _syncMobileWorkspaceA11y();
}

function _syncMobileWorkspaceA11y() {
  const mobile = _usesMobileLayout();
  const hasItems = state.items.length > 0 || _reservedImportItems > 0;
  const topBar = document.getElementById('mobileTopBar');
  const toolStrip = document.getElementById('mobileToolStrip');
  const scroll = document.getElementById('sidebarScroll');
  const photosPanel = document.getElementById('photosPanel');
  const customizePanel = document.getElementById('customizePanel');
  const sidebar = document.querySelector('.sidebar');
  const mainEl = document.querySelector('.main');
  const dropZone = document.getElementById('dropZone');
  const filmstrip = document.getElementById('mobileFilmstrip');
  const backdrop = document.getElementById('mobileSheetBackdrop');

  if (topBar) topBar.hidden = !mobile;
  if (toolStrip) toolStrip.hidden = !(mobile && hasItems);

  const sections = [...document.querySelectorAll('#sidebarScroll > .settings-section[data-mobile-tool]')];
  if (!mobile) {
    if (backdrop) backdrop.hidden = true;
    if (sidebar) sidebar.inert = false;
    if (mainEl) mainEl.inert = false;
    if (topBar) topBar.inert = false;
    if (dropZone) { dropZone.hidden = false; dropZone.inert = false; }
    if (filmstrip) filmstrip.inert = false;
    if (toolStrip) toolStrip.inert = false;
    if (photosPanel) {
      photosPanel.hidden = false;
      photosPanel.inert = false;
      photosPanel.removeAttribute('aria-hidden');
      photosPanel.removeAttribute('role');
      photosPanel.removeAttribute('aria-labelledby');
    }
    const desktopCustomizeOpen = !!customizePanel?.classList.contains('panel-open');
    if (scroll) {
      scroll.inert = desktopCustomizeOpen;
      scroll.setAttribute('aria-hidden', String(desktopCustomizeOpen));
    }
    sections.forEach(section => {
      const isMobileOnly = section.id === 'mobileExifSection';
      section.hidden = isMobileOnly;
      section.inert = isMobileOnly;
      section.removeAttribute('role');
      section.removeAttribute('aria-labelledby');
      section.removeAttribute('aria-hidden');
    });
    return;
  }

  const sheet = _mobileOpenSheet;
  const photosOpen = sheet === 'photos';
  const moreOpen = sheet === 'more';

  if (backdrop) backdrop.hidden = !sheet;
  if (mainEl) mainEl.inert = moreOpen;
  if (sidebar) sidebar.inert = photosOpen;
  if (topBar) topBar.inert = photosOpen || moreOpen;
  if (dropZone) {
    dropZone.hidden = false;
    dropZone.inert = photosOpen || moreOpen;
  }
  if (filmstrip) filmstrip.inert = photosOpen || moreOpen;
  if (toolStrip) toolStrip.inert = !hasItems || photosOpen || moreOpen;
  if (scroll) {
    const scrollInactive = !hasItems || photosOpen || moreOpen;
    scroll.inert = scrollInactive;
    scroll.setAttribute('aria-hidden', String(scrollInactive));
  }
  if (photosPanel) {
    photosPanel.hidden = !photosOpen;
    photosPanel.inert = !photosOpen;
    photosPanel.setAttribute('aria-hidden', String(!photosOpen));
  }
  if (customizePanel) {
    customizePanel.classList.toggle('panel-open', moreOpen);
    customizePanel.inert = !moreOpen;
    customizePanel.setAttribute('aria-hidden', String(!moreOpen));
  }
  document.getElementById('mobilePhotosBtn')?.setAttribute('aria-expanded', String(photosOpen));
  document.getElementById('mobileMoreBtn')?.setAttribute('aria-expanded', String(moreOpen));

  sections.forEach(section => {
    const tool = section.dataset.mobileTool;
    const active = hasItems && tool === _mobileActiveTool;
    const tabBtn = toolStrip?.querySelector(`.mobile-tool-btn[data-tool="${tool}"]`);
    section.hidden = !active;
    section.inert = !active;
    section.setAttribute('role', 'tabpanel');
    if (tabBtn?.id) section.setAttribute('aria-labelledby', tabBtn.id);
    section.setAttribute('aria-hidden', String(!active));
  });
}

function _openMobileSheet(sheet, { focus = true } = {}) {
  if (!_usesMobileLayout()) return;
  if (sheet !== 'photos' && sheet !== 'more') return;
  _clearCompareHold();
  closeFontPicker();
  _mobileOpenSheet = sheet;
  document.body.setAttribute('data-mobile-sheet', sheet);
  _syncMobileWorkspaceA11y();
  if (!focus) return;
  if (sheet === 'photos') {
    const target = document.querySelector('.image-card.selected-preview .card-preview, .image-card .card-preview')
      || document.getElementById('mobileAddBtn')
      || document.getElementById('mobilePhotosCloseBtn');
    target?.focus();
  } else if (sheet === 'more') {
    const target = document.getElementById('customizePanel')?.querySelector('button, input, select, a');
    target?.focus();
  }
}

function _closeMobileSheet({ restoreFocus = true } = {}) {
  const closedSheet = _mobileOpenSheet;
  if (!closedSheet) return;
  _mobileOpenSheet = null;
  document.body.removeAttribute('data-mobile-sheet');
  const customizePanel = document.getElementById('customizePanel');
  if (customizePanel) customizePanel.classList.remove('panel-open');
  document.getElementById('customizeBtn')?.classList.remove('active');
  document.getElementById('customizeBtn')?.setAttribute('aria-expanded', 'false');
  _syncMobileWorkspaceA11y();
  if (!restoreFocus || !_usesMobileLayout()) return;
  if (closedSheet === 'photos') {
    const btn = document.getElementById('mobilePhotosBtn');
    if (btn && btn.getClientRects().length) btn.focus();
    else _getEmptyImportFocusTarget()?.focus();
  } else if (closedSheet === 'more') {
    document.getElementById('mobileMoreBtn')?.focus();
  }
}

function setupMobileEditor() {
  const toolStrip = document.getElementById('mobileToolStrip');
  const backdrop = document.getElementById('mobileSheetBackdrop');
  const photosBtn = document.getElementById('mobilePhotosBtn');
  const photosCloseBtn = document.getElementById('mobilePhotosCloseBtn');
  const moreBtn = document.getElementById('mobileMoreBtn');
  const moreCloseBtn = document.getElementById('mobileMoreCloseBtn');
  const mobileAddBtn = document.getElementById('mobileAddBtn');
  const filmstripAddBtn = document.getElementById('mobileFilmstripAddBtn');
  const mobileFileInput = document.getElementById('mobileFileInput');
  const videoExportToggle = document.getElementById('mobileVideoExportToggle');

  function isMobile() { return _usesMobileLayout(); }
  let mobileLayoutActive = isMobile();
  let lastWindowWidth = window.innerWidth;
  let lastFocusedMobileTool = null;
  let lastFocusedMobileControlId = null;
  let lastFocusedDesktopElement = null;

  document.addEventListener('focusin', event => {
    const target = event.target;
    if (!isMobile()) {
      lastFocusedMobileControlId = null;
      if (target && target !== document.body && !target.closest?.('.map-modal')) {
        lastFocusedDesktopElement = target;
      }
      return;
    }
    if (target?.closest?.('#mobileTopBar, #mobileToolStrip, #mobileFilmstrip')) {
      lastFocusedMobileControlId = target.id || null;
    } else {
      lastFocusedMobileControlId = null;
    }
  });

  // Tool strip tabs + arrow key navigation
  if (toolStrip) {
    const buttons = [...toolStrip.querySelectorAll('.mobile-tool-btn')];
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        _setMobileTool(btn.dataset.tool);
        btn.scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
      });
      btn.addEventListener('focus', () => { lastFocusedMobileTool = btn.dataset.tool; });
      btn.addEventListener('keydown', event => {
        const enabled = buttons.filter(candidate => !candidate.disabled);
        const index = enabled.indexOf(btn);
        if (index === -1) return;
        let nextIndex = null;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % enabled.length;
        if (event.key === 'ArrowLeft') nextIndex = (index - 1 + enabled.length) % enabled.length;
        if (event.key === 'Home') nextIndex = 0;
        if (event.key === 'End') nextIndex = enabled.length - 1;
        if (nextIndex == null) return;
        event.preventDefault();
        _setMobileTool(enabled[nextIndex].dataset.tool, { focus: true });
        enabled[nextIndex].scrollIntoView?.({ inline: 'nearest', block: 'nearest' });
      });
    });
  }

  // Sheets (Photos & More)
  photosBtn?.addEventListener('click', () => {
    if (_mobileOpenSheet === 'photos') _closeMobileSheet({ restoreFocus: true });
    else _openMobileSheet('photos');
  });
  photosCloseBtn?.addEventListener('click', () => _closeMobileSheet({ restoreFocus: true }));
  moreBtn?.addEventListener('click', () => {
    if (_mobileOpenSheet === 'more') _closeMobileSheet({ restoreFocus: true });
    else _openMobileSheet('more');
  });
  moreCloseBtn?.addEventListener('click', () => _closeMobileSheet({ restoreFocus: true }));
  backdrop?.addEventListener('click', () => _closeMobileSheet({ restoreFocus: true }));

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.key !== 'Escape' || !_mobileOpenSheet) return;
    if (document.querySelector('.map-modal.open') || event.target?.closest?.('.map-modal')) return;
    event.preventDefault();
    _closeMobileSheet({ restoreFocus: true });
  });

  // File picker shortcuts inside Photos sheet & Filmstrip
  if (mobileAddBtn && mobileFileInput) {
    mobileAddBtn.addEventListener('click', () => mobileFileInput.click());
  }
  if (filmstripAddBtn && mobileFileInput) {
    filmstripAddBtn.addEventListener('click', () => mobileFileInput.click());
  }

  // Video export collapsible group on mobile
  videoExportToggle?.addEventListener('click', () => {
    const currentExpanded = videoExportToggle.getAttribute('aria-expanded') === 'true';
    _mobileVideoExportManual = !currentExpanded;
    _syncMobileVideoExportVisibility();
  });

  // Keep preview canvas smoothly fitted when the preview container changes size
  // (e.g. filmstrip appears/disappears, tool panel changes height, or keyboard opens)
  const dropZone = document.getElementById('dropZone');
  if (dropZone && typeof ResizeObserver !== 'undefined') {
    let refitRaf = 0;
    const observer = new ResizeObserver(() => {
      if (refitRaf) return;
      refitRaf = requestAnimationFrame(() => {
        refitRaf = 0;
        _refitLivePreviewCanvas();
      });
    });
    observer.observe(dropZone);
  }

  // Sync on language change (filmstrip aria-labels)
  document.addEventListener('instaframe:languagechange', () => {
    _syncMobileFilmstrip();
  });

  // Initial sync
  _syncExifDrawerLocation();
  if (isMobile()) {
    _setMobileTool(_mobileActiveTool);
  } else {
    document.body.removeAttribute('data-mobile-sheet');
    _syncMobileWorkspaceA11y();
  }

  _syncMobileEditorState = () => {
    _syncExifDrawerLocation();
    _syncMobileWorkspaceA11y();
    _syncPreviewControlAvailability();
  };

  // Responsive transitions between desktop and mobile (and orientation changes)
  window.addEventListener('resize', () => {
    const activeElement = document.activeElement;
    const openModalContainsFocus = [...document.querySelectorAll('.map-modal.open')]
      .some(modal => modal.contains(activeElement));
    const mobileNow = isMobile();
    const layoutChanged = mobileNow !== mobileLayoutActive;
    const widthChanged = Math.abs(window.innerWidth - lastWindowWidth) > 2;
    lastWindowWidth = window.innerWidth;

    // On phones, opening the virtual keyboard inside an EXIF/text input shrinks
    // height only — avoid jarring canvas re-renders or moving focus.
    const keyboardFocusInInput = mobileNow && !layoutChanged && !widthChanged
      && _isTypingTarget(activeElement);
    if (keyboardFocusInInput) {
      _refitLivePreviewCanvas();
      return;
    }

    if (layoutChanged) {
      if (!mobileNow) {
        const wasMoreOpen = _mobileOpenSheet === 'more';
        const wasPhotosOpen = _mobileOpenSheet === 'photos';
        const focusedMobileEl = activeElement?.closest?.('#mobileTopBar, #mobileToolStrip, #mobileFilmstrip');
        const focusedMobileId = focusedMobileEl ? activeElement.id : lastFocusedMobileControlId;
        lastFocusedMobileControlId = null;
        _mobileOpenSheet = null;
        document.body.removeAttribute('data-mobile-sheet');
        _syncExifDrawerLocation();
        if (wasMoreOpen && typeof _setDesktopCustomizeOpen === 'function') {
          _setDesktopCustomizeOpen(true, { focus: !openModalContainsFocus });
        } else {
          document.getElementById('customizePanel')?.classList.remove('panel-open');
        }
        _syncMobileWorkspaceA11y();
        if (!openModalContainsFocus && focusedMobileId) {
          if (focusedMobileId === 'mobileMoreBtn') document.getElementById('customizeBtn')?.focus();
          else if (focusedMobileId === 'mobilePhotosBtn' || wasPhotosOpen) {
            (document.querySelector('.image-card.selected-preview .card-preview, .image-card .card-preview')
              || document.getElementById('addMoreBtn'))?.focus();
          } else if (focusedMobileId === 'mobileDownloadBtn') document.getElementById('downloadAllBtn')?.focus();
          else if (focusedMobileId === 'mobileUndoBtn') document.getElementById('undoEditBtn')?.focus();
          else if (focusedMobileId === 'mobileRedoBtn') document.getElementById('redoEditBtn')?.focus();
          else if (lastFocusedMobileTool) {
            document.querySelector(`.settings-section[data-mobile-tool="${lastFocusedMobileTool}"] input, .settings-section[data-mobile-tool="${lastFocusedMobileTool}"] select, .settings-section[data-mobile-tool="${lastFocusedMobileTool}"] button`)?.focus();
          }
        }
      } else {
        const wasDesktopCustomizeOpen = !!document.getElementById('customizePanel')?.classList.contains('panel-open');
        const effectiveDesktopTarget = (activeElement && activeElement !== document.body && !openModalContainsFocus)
          ? activeElement
          : (!openModalContainsFocus && lastFocusedDesktopElement?.isConnected ? lastFocusedDesktopElement : null);
        const restoreRememberedDesktopFocus = effectiveDesktopTarget
          && effectiveDesktopTarget !== activeElement
          && (!activeElement || activeElement === document.body);
        const focusedSection = effectiveDesktopTarget?.closest?.('.settings-section[data-mobile-tool]');
        const focusedInExif = !!effectiveDesktopTarget?.closest?.('#previewExifDrawer');
        const focusedInPhotos = !!effectiveDesktopTarget?.closest?.('#photosPanel');
        const focusedDesktopChrome = effectiveDesktopTarget?.matches?.('#sidebarResizeHandle, #mainResizeHandle, #customizeBtn, #undoEditBtn, #redoEditBtn, #previewQualityBtn, #zoomRange, #zoomInBtn, #zoomOutBtn, #zoomLabel, #previewCompareBtn');

        _syncExifDrawerLocation();
        if (focusedInExif) _setMobileTool('exif');
        else if (focusedSection?.dataset.mobileTool) _setMobileTool(focusedSection.dataset.mobileTool);
        else _setMobileTool(_mobileActiveTool);

        if (wasDesktopCustomizeOpen) {
          _openMobileSheet('more', { focus: !openModalContainsFocus });
        } else if (focusedInPhotos && state.items.length) {
          _openMobileSheet('photos', { focus: false });
        } else {
          _syncMobileWorkspaceA11y();
        }

        if (!openModalContainsFocus && focusedDesktopChrome) {
          if (effectiveDesktopTarget.id === 'customizeBtn') document.getElementById('mobileMoreBtn')?.focus();
          else if (effectiveDesktopTarget.id === 'undoEditBtn') document.getElementById('mobileUndoBtn')?.focus();
          else if (effectiveDesktopTarget.id === 'redoEditBtn') document.getElementById('mobileRedoBtn')?.focus();
          else if (state.items.length) document.querySelector('#mobileToolStrip .mobile-tool-btn.active')?.focus();
          else _getEmptyImportFocusTarget()?.focus();
        } else if (restoreRememberedDesktopFocus && effectiveDesktopTarget?.getClientRects().length) {
          effectiveDesktopTarget.focus();
        }
        lastFocusedDesktopElement = null;
      }
    } else {
      _syncMobileWorkspaceA11y();
    }

    mobileLayoutActive = mobileNow;
    updateUI();
    _syncPreviewZoomControl();
    _refitLivePreviewCanvas();
    if (state.items.length) {
      _clearLivePreviewDetail();
      scheduleLivePreview();
    }
  });
}

// ─── Accent Color ─────────────────────────────────────────────────────────────
function _darkenHex(hex, pct) {
  // Convert hex to HSL, darken by pct%, return hex
  const r = parseInt(hex.slice(1,3), 16) / 255;
  const g = parseInt(hex.slice(3,5), 16) / 255;
  const b = parseInt(hex.slice(5,7), 16) / 255;
  const max = Math.max(r,g,b), min = Math.min(r,g,b);
  let h, s, l = (max + min) / 2;
  if (max === min) { h = s = 0; } else {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
      case g: h = ((b - r) / d + 2) / 6; break;
      default: h = ((r - g) / d + 4) / 6;
    }
  }
  l = Math.max(0, l - pct / 100);
  // HSL to RGB
  function hue2rgb(p, q, t) {
    if (t < 0) t += 1; if (t > 1) t -= 1;
    if (t < 1/6) return p + (q-p)*6*t;
    if (t < 1/2) return q;
    if (t < 2/3) return p + (q-p)*(2/3-t)*6;
    return p;
  }
  let rr, gg, bb;
  if (s === 0) { rr = gg = bb = l; } else {
    const q2 = l < 0.5 ? l*(1+s) : l+s-l*s;
    const p2  = 2*l - q2;
    rr = hue2rgb(p2,q2,h+1/3); gg = hue2rgb(p2,q2,h); bb = hue2rgb(p2,q2,h-1/3);
  }
  return '#' + [rr,gg,bb].map(v => Math.round(v*255).toString(16).padStart(2,'0')).join('');
}

function _getAccentForeground(hex) {
  const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16) / 255);
  const [r, g, b] = channels.map(channel => (
    channel <= 0.04045 ? channel / 12.92 : Math.pow((channel + 0.055) / 1.055, 2.4)
  ));
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const whiteContrast = 1.05 / (luminance + 0.05);
  const blackContrast = (luminance + 0.05) / 0.05;
  return blackContrast >= whiteContrast ? '#000000' : '#ffffff';
}

function _applyAccentColor(hex) {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return;
  const hover = _darkenHex(hex, 12);
  document.documentElement.style.setProperty('--accent',   hex);
  document.documentElement.style.setProperty('--accent-h', hover);
  document.documentElement.style.setProperty('--accent-fg', _getAccentForeground(hex));
  document.documentElement.style.setProperty('--accent-h-fg', _getAccentForeground(hover));
}

// ─── Main area vertical resize (preview ↕ image pool) ────────────────────────
function setupMainResize() {
  const handle  = document.getElementById('mainResizeHandle');
  const preview = document.querySelector('.preview-area');
  if (!handle || !preview) return;

  const getMinHeight = () => Math.max(120, parseFloat(getComputedStyle(preview).minHeight) || 0);
  const getMaxHeight = () => Math.max(getMinHeight(), window.innerHeight - 160);
  // Mirrors the CSS default (52vh). The empty stage fills the whole workspace,
  // so its measured height would overshoot once media is added.
  let preferredHeight = Math.round(window.innerHeight * 0.52);
  const applyHeight = (value, persist = false) => {
    const minHeight = getMinHeight();
    const maxHeight = getMaxHeight();
    const height = Math.min(Math.max(Math.round(value), minHeight), maxHeight);
    preview.style.height = height + 'px';
    handle.setAttribute('aria-valuemin', String(Math.round(minHeight)));
    handle.setAttribute('aria-valuemax', String(Math.round(maxHeight)));
    handle.setAttribute('aria-valuenow', String(height));
    if (persist) {
      preferredHeight = height;
      const nextPrefs = loadPrefs();
      nextPrefs.previewHeight = height + 'px';
      savePrefs(nextPrefs);
      scheduleLivePreview();
    }
    return height;
  };

  const prefs = loadPrefs();
  const savedHeight = parseFloat(prefs.previewHeight);
  if (Number.isFinite(savedHeight)) preferredHeight = savedHeight;
  applyHeight(preferredHeight);

  window.addEventListener('resize', () => applyHeight(preferredHeight));

  let _resizing = false, _startY = 0, _startH = 0;

  handle.addEventListener('mousedown', e => {
    _resizing = true;
    _startY   = e.clientY;
    _startH   = preview.offsetHeight;
    document.body.style.cursor     = 'row-resize';
    document.body.style.userSelect = 'none';
    handle.classList.add('resizing');
    e.preventDefault();
  });
  window.addEventListener('mousemove', e => {
    if (!_resizing) return;
    applyHeight(_startH + (e.clientY - _startY));
  });
  window.addEventListener('mouseup', () => {
    if (!_resizing) return;
    _resizing = false;
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    handle.classList.remove('resizing');
    applyHeight(preview.offsetHeight, true);
  });
  handle.addEventListener('keydown', event => {
    const current = preview.offsetHeight;
    let next = null;
    if (event.key === 'ArrowUp') next = current - 10;
    if (event.key === 'ArrowDown') next = current + 10;
    if (event.key === 'Home') next = getMinHeight();
    if (event.key === 'End') next = getMaxHeight();
    if (next == null) return;
    event.preventDefault();
    applyHeight(next, true);
  });
}

// ─── Card size slider ─────────────────────────────────────────────────────────
function setupCardSize() {
  const range = document.getElementById('cardSizeRange');
  if (!range) return;
  const prefs = loadPrefs();
  // Phones default to two columns; a saved size always wins.
  const initialSize = prefs.cardSize || (_usesMobileLayout() ? 140 : null);
  if (initialSize) {
    range.value = initialSize;
    document.documentElement.style.setProperty('--card-min-w', initialSize + 'px');
  }
  range.addEventListener('input', () => {
    document.documentElement.style.setProperty('--card-min-w', range.value + 'px');
    const p = loadPrefs(); p.cardSize = parseInt(range.value, 10); savePrefs(p);
  });
}

// ─── Bootstrap ───────────────────────────────────────────────────────────────
function _releasePageResources(event) {
  _pageResourcesReleased = true;
  _watermarkLoad?.abort();
  _clearLoadedMediaFocusRequest();
  // Commit the user's last debounced EXIF keystroke before freezing the page.
  // applyLiveExifEdit schedules a preview render, which is cancelled below so
  // released Canvas and Blob resources cannot be recreated while suspended.
  _flushLiveExifEdit();
  _cancelScheduledLivePreview();
  _activeSliderDrags = 0;
  _interactiveDragInFlight = false;
  _renderSeq += 1;
  const activeExportController = _activeExportController;
  _activeExportController = null;
  activeExportController?.abort();
  _previewRenderController?.abort();
  _previewRenderController = null;
  _disposeLiveVideoSource();
  const shouldRestoreFocus = event?.persisted === true;
  if (!shouldRestoreFocus) _pageRestoreFocusTarget = null;
  const consentModal = document.getElementById('locationPrivacyModal');
  if (consentModal?.classList.contains('open')) {
    if (shouldRestoreFocus && _locationPrivacyPreviousFocus?.isConnected) {
      _pageRestoreFocusTarget = _locationPrivacyPreviousFocus;
    }
    _cancelLocationConsent({ restoreFocus: false });
  }
  _cancelLocationNetworkRequests();
  const mapModal = document.getElementById('mapPickerModal');
  if (shouldRestoreFocus && mapModal?.classList.contains('open') && mapModal._previousFocus?.isConnected) {
    _pageRestoreFocusTarget = mapModal._previousFocus;
  }
  closeMapPicker({ restoreFocus: false });
  _releasePendingDownloadUrls();
  state.items.forEach(item => {
    const outputWasActive = item.status === 'done' || item.status === 'processing';
    const shouldRestoreThumbnail = item.status !== 'error';
    if (item.isVideo) item.thumbnailNeedsRestart = shouldRestoreThumbnail;
    else item.photoThumbnailNeedsRestart = shouldRestoreThumbnail;
    _cancelPhotoThumbnail(item);
    _releaseVideoReadRecovery(item);
    _releaseItemOutput(item);
    if (outputWasActive) {
      item.status = 'pending';
      item.progress = 0;
      _clearItemError(item);
      updateItemStatus(item);
    }
    updateItemPreview(item);
    _releaseCardPreviewResources(document.getElementById(`item-${item.id}`));
  });
  for (const entry of _imgLoadEntries.values()) entry.controller.abort();
  _imgLoadEntries.clear();
  for (const image of _transientPreviewImages.values()) _releaseDecodedImageSource(image);
  _transientPreviewImages.clear();
  for (const entry of _imgCache.values()) _releaseDecodedImageSource(entry.img, entry.objUrl);
  _imgCache.clear();
  _clearCompareHold();
  _clearCompareCache();
  _releaseMobileFilmstripResources();
  _stopSpatialWiggle({ release: true });
  for (const canvas of _frameCache.values()) { canvas.width = 0; canvas.height = 0; }
  _frameCache.clear();
  if (typeof FilmLook !== 'undefined') FilmLook.releaseResources();
  const liveCanvas = document.getElementById('livePreviewCanvas');
  if (liveCanvas) {
    liveCanvas.width = 0;
    liveCanvas.height = 0;
    liveCanvas.style.display = 'none';
  }
  _clearLivePreviewDetail();
  _cancelMapImageLoads();
  _clearMapImageCache();
}

function _restorePageResources() {
  _pageResourcesReleased = false;
  const restoreWaiters = [..._pageRestoreWaiters];
  _pageRestoreWaiters.clear();
  restoreWaiters.forEach(resolve => resolve());
  _activeExportController = null;
  setGlobalBusy(false);
  hideProgress();
  state.items.forEach(item => {
    updateItemStatus(item);
    updateItemPreview(item);
    _restartInterruptedPhotoThumbnail(item);
    _restartInterruptedVideoThumbnail(item);
  });
  updateUI();
  updateLiveExifPanel();
  scheduleLivePreview();
  const focusTarget = _pageRestoreFocusTarget;
  _pageRestoreFocusTarget = null;
  _restoreModalTriggerFocus(focusTarget);
}

// Apply theme & layout immediately (before paint) to avoid flash
;(function() {
  const p = loadPrefs();
  applyTheme(EMBED_THEME || p.theme || 'dark');
  applyLayout(p.layout || 'left');
  applyEditorSize(p.editorSize || 'comfortable');
  _applyAccentColor(p.accentColor || '#bdd7e3');
})();

document.addEventListener('DOMContentLoaded', () => {
  buildFontSelect();         // populate font select with popularity-ordered options
  setupFontPicker();
  _syncTextStyleNames();
  document.addEventListener('instaframe:languagechange', _syncTextStyleNames);
  applyTranslations();
  setupAccessibleFormNames();
  document.addEventListener('instaframe:languagechange', setupAccessibleFormNames);
  document.addEventListener('instaframe:languagechange', updateImageCounter);
  document.addEventListener('instaframe:languagechange', () => _showLayoutIssues(_lastLayoutIssueCodes));
  restoreSettings();         // restore saved settings to DOM
  initVideoFormatOptions();  // build video format pills (needs MediaRecorder)

  // Restore custom color button visual state
  if (state.isCustomColor) updateCustomColorBtn(state.customColorValue);

  _historyLocked = true;
  applySettings();           // sync state.settings from restored DOM values
  _historyLocked = false;

  setupDropZone();
  setupVideoPreviewBar();
  setupSettingsListeners();
  setupSidebarResize();
  setupMainResize();
  setupCardSize();
  setupCustomizePanel();
  setupLocationPrivacy();
  setupModalAccessibility();
  setupDestructiveConfirmation();
  setupMapModalActions();
  const exifHeader = document.querySelector('.preview-exif-drawer-header');
  exifHeader?.addEventListener('click', toggleLiveExifPanel);
  setupShareAppModal();
  setupPreviewQuality();
  setupHistoryControls();
  setupCompareControls();
  setupKeyboardShortcuts();
  setupMobileEditor();
  // On larger screens the EXIF drawer reopens the way the user last left it.
  if (!_usesMobileLayout() && loadPrefs().exifEditorOpen === false) setLiveExifPanelOpen(false);
  document.addEventListener('input', event => {
    if (event.target?.matches?.('.sidebar input[type="range"], #cardSizeRange')) _syncRangeFill(event.target);
  });
  const toggleLanguage = () => {
    setLang(currentLang === 'en' ? 'ja' : 'en');
    rerenderCards();
    _refreshShareLinks();
  };
  document.getElementById('langToggleBtn')?.addEventListener('click', toggleLanguage);
  document.getElementById('mobileLangBtn')?.addEventListener('click', toggleLanguage);
  document.getElementById('mobileMoreLangBtn')?.addEventListener('click', toggleLanguage);
  document.getElementById('mobileMoreShareBtn')?.addEventListener('click', openShareAppModal);
  document.getElementById('mobileMoreClearBtn')?.addEventListener('click', async () => {
    const cleared = await clearAllItems();
    if (cleared) _closeMobileSheet({ restoreFocus: false });
  });
  updateUI();
  updatePreviewViewModifiedState();
  _refreshShareLinks();

  document.getElementById('downloadAllBtn').addEventListener('click', downloadAll);
  document.getElementById('mobileDownloadBtn')?.addEventListener('click', downloadAll);
  const cancelExport = () => { _activeExportController?.abort(); };
  document.getElementById('cancelExportBtn')?.addEventListener('click', cancelExport);
  document.getElementById('mobileCancelExportBtn')?.addEventListener('click', cancelExport);
  document.getElementById('clearAllBtn')?.addEventListener('click', () => clearAllItems());

  // Hide image section by default
  document.getElementById('imageSection').style.display = 'none';
  window.addEventListener('pagehide', _releasePageResources);
  window.addEventListener('pageshow', event => {
    if (event.persisted) _restorePageResources();
  });
});

// boot.js hides the UI until the setup above has translated and laid it out.
// This separate listener still reveals the page if that setup throws.
document.addEventListener('DOMContentLoaded', () => {
  // Resolve the final styles while transitions are still off, so nothing
  // animates from its markup default once the page is revealed.
  void document.body.offsetWidth;
  document.documentElement.classList.remove('is-booting');
});
