/**
 * Gemini Cat Pet v12 — Low-CPU Global Standalone & Completion-Pop-Out Overlay
 *
 * Defaults:
 *   - Global standalone mode (`followAntigravity: false`, `autoDetectComposer: false`)
 *     -> Zero BitBlt/EnumWindows overhead, never conflicts with active apps/games.
 *   - Default hidden standby (`hidden: true`, `popOutOnDone: true`)
 *     -> 0% CPU/GPU while hidden; automatically pops out on active monitor corner
 *        with celebration VFX when Antigravity completes a task.
 *   - Pure native click-through (`setIgnoreMouseEvents(eff)` WITHOUT `{ forward: true }`)
 *     with main-process synchronous hitbox + bulletproof dragging.
 *   - Non-blocking focusable HTML popup menu (`menu.html`) with dual-layer dismissal
 *     (`blur` + `Escape` + Win32 `GetAsyncKeyState` outside-bounds click detector).
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
} = require('electron');
const {
  getAntigravityWindowState,
  detectComposerBox,
  getInputButtonState,
  enforceFramelessPopupStyle,
} = require('./win32-tracker.cjs');

const PLUGIN_ROOT = path.resolve(__dirname, '..');
const RUNTIME_DIR = path.join(PLUGIN_ROOT, '.runtime');

function parseArg(name) {
  const prefix = `--${name}=`;
  for (let i = 1; i < process.argv.length; i++) {
    if (process.argv[i].startsWith(prefix)) return process.argv[i].slice(prefix.length);
    if (process.argv[i] === `--${name}` && process.argv[i + 1]) return process.argv[i + 1];
  }
  return '';
}

function resolveDataDir() {
  const fromArg = parseArg('data-dir');
  if (fromArg) return path.resolve(fromArg);
  try {
    const saved = fs.readFileSync(path.join(RUNTIME_DIR, 'data-dir.txt'), 'utf8').trim();
    if (saved) return saved;
  } catch {}
  return RUNTIME_DIR;
}

const DATA_DIR = resolveDataDir();
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(RUNTIME_DIR, { recursive: true });

const PREFS_PATH = path.join(DATA_DIR, 'prefs.json');
const STATE_PATH = path.join(DATA_DIR, 'state.json');
const OVERLAY_INFO_PATH = path.join(DATA_DIR, 'overlay.json');
const RUNTIME_OVERLAY_PATH = path.join(RUNTIME_DIR, 'overlay.json');

const DEFAULT_PREFS = {
  behaviorMode: 'roam',
  petSize: 124,
  showRobot: true,
  followAntigravity: false,
  autoDetectComposer: false,
  popOutOnDone: true,
  hidden: true,
  clickThroughLocked: false,
  composerTopFromBottom: 188,
  composerLeftRatio: 0.04,
  composerRightRatio: 0.50,
};

function readJsonSafe(p, fallback) {
  try {
    if (!fs.existsSync(p)) return fallback;
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(p, obj, mode = undefined) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), mode ? { encoding: 'utf8', mode } : 'utf8');
  fs.renameSync(tmp, p);
}

let prefs = { ...DEFAULT_PREFS, ...readJsonSafe(PREFS_PATH, {}) };
const argAnchor = parseArg('anchor');
if (['roam', 'composer', 'right-edge', 'left-edge'].includes(argAnchor)) prefs.behaviorMode = argAnchor;

let currentState = readJsonSafe(STATE_PATH, { mood: 'idle', bubble: '', ts: 0 });
let lastProcessedTs = currentState.ts || 0;
let lastHostRectPhys = null;
let lastHostRect = null;
let activeGlobalRect = null;
let lastAppliedBounds = { x: -9999, y: -9999, width: 0, height: 0 };
let petHitBox = { x: -9999, y: -9999, halfW: 50, halfH: 60 };
let lastPendingComposer = null;
let detectedComposer = null;

let mainWindow = null;
let menuWindow = null;
let tray = null;
let httpServer = null;
const overlayToken = crypto.randomBytes(24).toString('hex');

let manuallyHidden = Boolean(prefs.hidden);
let autoPoppedForDone = false;
let activeAlertKind = null; // 'task_complete' | 'need_user_action' | null
let pendingDoneTimer = null;
let autoHideTimer = null;
let calibrating = false;
let menuOpen = false;
let menuOpenedAt = 0;
let menuClosedAt = 0;
let isDragging = false;
let dragStartedAt = 0;
let lastCursorPt = { x: -9999, y: -9999 };
let lastGazeSentAt = 0;
let lastIgnoreState = null;

let trackerTimer = null;
let cursorTimer = null;
let cursorTimerMs = 0;
let composerTimer = null;
let stateCheckTimer = null;
let stateWatcher = null;
let quitting = false;

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

function applyFramelessWin32(win, clipTop = false) {
  if (!win || win.isDestroyed()) return;
  try {
    let topClipPx = 0;
    if (clipTop) {
      let scale = 1.5;
      try {
        scale = screen.getDisplayMatching(win.getBounds()).scaleFactor || 1.5;
      } catch {}
      topClipPx = Math.ceil(28 * scale);
    }
    enforceFramelessPopupStyle(win.getNativeWindowHandle(), topClipPx);
  } catch {}
}

function clampRectForDwm(rect) {
  if (!rect) return rect;
  const out = {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.max(320, Math.round(rect.width)),
    height: Math.max(240, Math.round(rect.height)),
  };
  try {
    const disp = screen.getDisplayMatching(out);
    if (disp) {
      if (out.width >= disp.bounds.width) out.width = Math.max(320, disp.bounds.width - 2);
      if (out.height >= disp.bounds.height) out.height = Math.max(240, disp.bounds.height - 2);
    }
  } catch {}
  return out;
}

function getActiveDisplayWorkArea() {
  try {
    const pt = screen.getCursorScreenPoint();
    const disp = screen.getDisplayNearestPoint(pt);
    return clampRectForDwm({ ...disp.workArea });
  } catch {
    return screen.getPrimaryDisplay().workArea;
  }
}

function setIgnoreMouseSafe(ignore) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const eff = calibrating
    ? false
    : menuOpen
    ? true
    : isDragging
    ? false
    : prefs.clickThroughLocked
    ? true
    : Boolean(ignore);
  if (eff !== lastIgnoreState) {
    lastIgnoreState = eff;
    // Pure native WS_EX_TRANSPARENT — NEVER pass { forward: true }
    mainWindow.setIgnoreMouseEvents(eff);
    applyFramelessWin32(mainWindow, true);
  }
}

function stopTimer(name) {
  if (name === 'tracker' && trackerTimer) {
    clearInterval(trackerTimer);
    trackerTimer = null;
  } else if (name === 'cursor' && cursorTimer) {
    clearInterval(cursorTimer);
    cursorTimer = null;
    cursorTimerMs = 0;
  } else if (name === 'composer' && composerTimer) {
    clearInterval(composerTimer);
    composerTimer = null;
  }
}

function ensureCursorTimer(intervalMs) {
  if (cursorTimer && cursorTimerMs === intervalMs) return;
  stopTimer('cursor');
  cursorTimerMs = intervalMs;
  cursorTimer = setInterval(pollCursor, intervalMs);
}

function ensureTrackerTimer() {
  if (trackerTimer) return;
  trackerTimer = setInterval(syncVisibilityAndTimers, 250);
}

function ensureComposerTimer() {
  if (composerTimer) return;
  composerTimer = setInterval(pollComposerBox, 1800);
}

function clearPendingDone() {
  if (pendingDoneTimer) {
    clearTimeout(pendingDoneTimer);
    pendingDoneTimer = null;
  }
}

function clearAutoPop() {
  autoPoppedForDone = false;
  activeAlertKind = null;
  if (autoHideTimer) {
    clearTimeout(autoHideTimer);
    autoHideTimer = null;
  }
}

function scheduleAutoHide(durationMs = 1600) {
  if (autoHideTimer) clearTimeout(autoHideTimer);
  autoHideTimer = setTimeout(() => {
    if (isDragging || menuOpen || activeAlertKind) {
      if (!activeAlertKind) scheduleAutoHide(2500);
      return;
    }
    autoPoppedForDone = false;
    autoHideTimer = null;
    syncVisibilityAndTimers();
    updateTrayMenu();
  }, durationMs);
}

function triggerAutoPopForAlert(kind = 'task_complete') {
  autoPoppedForDone = true;
  activeAlertKind = kind;
  if (autoHideTimer) {
    clearTimeout(autoHideTimer);
    autoHideTimer = null;
  }
  if (!prefs.followAntigravity) {
    activeGlobalRect = getActiveDisplayWorkArea();
  }
  syncVisibilityAndTimers();
  updateTrayMenu();
}

function setManuallyHidden(hide) {
  manuallyHidden = Boolean(hide);
  clearPendingDone();
  clearAutoPop();
  persistPrefs({ hidden: manuallyHidden });
}

function persistPrefs(patch) {
  prefs = { ...prefs, ...patch };
  writeJsonAtomic(PREFS_PATH, prefs);
  if (typeof patch.hidden === 'boolean') {
    manuallyHidden = patch.hidden;
    clearPendingDone();
    clearAutoPop();
  }
  if (patch.popOutOnDone === false && autoPoppedForDone && manuallyHidden) {
    clearAutoPop();
  }
  if (patch.followAntigravity === false) {
    activeGlobalRect = getActiveDisplayWorkArea();
    detectedComposer = null;
    lastPendingComposer = null;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pet:prefs', prefs);
  }
  syncVisibilityAndTimers();
  if (typeof patch.clickThroughLocked === 'boolean') {
    setIgnoreMouseSafe(true);
  }
  updateTrayMenu();
}

function applyBounds(rect) {
  if (!mainWindow || mainWindow.isDestroyed() || !rect) return;
  const clamped = clampRectForDwm(rect);
  const { x, y, width, height } = clamped;
  if (
    Math.abs(x - lastAppliedBounds.x) >= 1 ||
    Math.abs(y - lastAppliedBounds.y) >= 1 ||
    Math.abs(width - lastAppliedBounds.width) >= 1 ||
    Math.abs(height - lastAppliedBounds.height) >= 1
  ) {
    lastAppliedBounds = { x, y, width, height };
    mainWindow.setBounds({ x, y, width, height }, false);
    applyFramelessWin32(mainWindow, true);
  }
}

function syncVisibilityAndTimers() {
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const isGlobal = !prefs.followAntigravity;
  let targetRect = null;
  let shouldShow = false;

  if (calibrating) {
    shouldShow = true;
    if (!isGlobal) {
      const info = getAntigravityWindowState(process.pid);
      if (info.found && info.rect && !info.minimized) {
        lastHostRectPhys = info.rect;
        lastHostRect = screen.screenToDipRect(null, info.rect);
      }
      targetRect = lastHostRect || getActiveDisplayWorkArea();
    } else {
      activeGlobalRect = activeGlobalRect || getActiveDisplayWorkArea();
      targetRect = activeGlobalRect;
    }
  } else if (autoPoppedForDone) {
    shouldShow = true;
    if (isGlobal) {
      activeGlobalRect = activeGlobalRect || getActiveDisplayWorkArea();
      targetRect = activeGlobalRect;
    } else {
      const info = getAntigravityWindowState(process.pid);
      if (info.found && info.rect && !info.minimized) {
        lastHostRectPhys = info.rect;
        lastHostRect = screen.screenToDipRect(null, info.rect);
        targetRect = lastHostRect;
      } else {
        targetRect = lastHostRect || getActiveDisplayWorkArea();
      }
    }
  } else if (manuallyHidden) {
    shouldShow = false;
  } else if (isGlobal) {
    shouldShow = true;
    activeGlobalRect = activeGlobalRect || getActiveDisplayWorkArea();
    targetRect = activeGlobalRect;
  } else {
    const info = getAntigravityWindowState(process.pid);
    if (info.found && info.rect && !info.minimized) {
      lastHostRectPhys = info.rect;
      lastHostRect = screen.screenToDipRect(null, info.rect);
    }
    targetRect = lastHostRect || getActiveDisplayWorkArea();
    shouldShow = Boolean(info.found && !info.minimized && info.isForegroundOrSelf);
  }

  const wasVisible = mainWindow.isVisible();
  if (shouldShow) {
    applyBounds(targetRect);
    if (!wasVisible) {
      lastCursorPt = { x: -9999, y: -9999 };
      mainWindow.showInactive();
      mainWindow.setAlwaysOnTop(true, 'screen-saver');
      applyFramelessWin32(mainWindow, true);
      setIgnoreMouseSafe(true);
      mainWindow.webContents.send('pet:visibility', true);
    }
    ensureCursorTimer(isDragging ? 16 : 33);
  } else {
    if (wasVisible) {
      if (menuOpen) closeMenu();
      if (isDragging) {
        isDragging = false;
        mainWindow.webContents.send('pet:force-end-drag');
      }
      mainWindow.webContents.send('pet:visibility', false);
      mainWindow.hide();
      setIgnoreMouseSafe(true);
    }
    if (!menuOpen) stopTimer('cursor');
  }

  // Manage tracker timer: ONLY when followAntigravity is ON and NOT manually hidden (or calibrating)
  const needTracker = Boolean(prefs.followAntigravity && (!manuallyHidden || calibrating));
  if (needTracker) ensureTrackerTimer();
  else stopTimer('tracker');

  // Manage composer BitBlt timer: ONLY when following Antigravity, visible, autoDetectComposer ON, and roam/composer mode
  const needComposer = Boolean(
    prefs.followAntigravity &&
    prefs.autoDetectComposer &&
    !manuallyHidden &&
    !calibrating &&
    mainWindow.isVisible() &&
    (prefs.behaviorMode === 'roam' || prefs.behaviorMode === 'composer')
  );
  if (needComposer) ensureComposerTimer();
  else stopTimer('composer');
}

function pollComposerBox() {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
  if (!prefs.followAntigravity || !prefs.autoDetectComposer || calibrating || !lastHostRectPhys || !lastHostRect) return;
  if (prefs.behaviorMode !== 'roam' && prefs.behaviorMode !== 'composer') return;

  const scaleX = lastHostRectPhys.width / Math.max(1, lastHostRect.width);
  const petCenterPhys = (petHitBox.x > -1000 ? petHitBox.x : lastHostRect.width * 0.5) * scaleX;
  const halfEx = Math.max((prefs.petSize || 124) * 0.75, 130) * scaleX;
  const excludeBand = [petCenterPhys - halfEx, petCenterPhys + halfEx];

  const res = detectComposerBox(lastHostRectPhys, excludeBand);
  if (!res.detected || !res.rectPhys) return;

  const dipBox = screen.screenToDipRect(null, res.rectPhys);
  const cand = {
    composerTopFromBottom: Math.round(lastHostRect.y + lastHostRect.height - dipBox.y),
    composerLeftRatio: Number(Math.max(0.01, Math.min(0.85, (dipBox.x - lastHostRect.x) / Math.max(1, lastHostRect.width))).toFixed(4)),
    composerRightRatio: Number(Math.max(0.15, Math.min(0.99, (dipBox.x + dipBox.width - lastHostRect.x) / Math.max(1, lastHostRect.width))).toFixed(4)),
  };

  if (cand.composerTopFromBottom < 48 || cand.composerTopFromBottom > lastHostRect.height * 0.55) return;

  if (!detectedComposer && res.confidence >= 700) {
    lastPendingComposer = cand;
    detectedComposer = { ...cand, confidence: res.confidence, autoDetected: true };
    mainWindow.webContents.send('pet:surface', detectedComposer);
    return;
  }

  if (
    lastPendingComposer &&
    Math.abs(cand.composerTopFromBottom - lastPendingComposer.composerTopFromBottom) <= 8 &&
    Math.abs(cand.composerLeftRatio - lastPendingComposer.composerLeftRatio) <= 0.025 &&
    Math.abs(cand.composerRightRatio - lastPendingComposer.composerRightRatio) <= 0.025
  ) {
    const changed =
      !detectedComposer ||
      Math.abs(cand.composerTopFromBottom - detectedComposer.composerTopFromBottom) >= 2 ||
      Math.abs(cand.composerLeftRatio - detectedComposer.composerLeftRatio) >= 0.01 ||
      Math.abs(cand.composerRightRatio - detectedComposer.composerRightRatio) >= 0.01;
    if (changed) {
      detectedComposer = { ...cand, confidence: res.confidence, autoDetected: true };
      mainWindow.webContents.send('pet:surface', detectedComposer);
    }
  } else {
    lastPendingComposer = cand;
  }
}

function pollCursor() {
  let pt;
  try {
    pt = screen.getCursorScreenPoint();
  } catch {
    return;
  }

  // Dual-layer click-away & Escape dismissal for popup control panel
  if (menuOpen) {
    setIgnoreMouseSafe(true);
    if (Date.now() - menuOpenedAt > 180) {
      const btns = getInputButtonState();
      if (btns.escDown) {
        closeMenu();
        return;
      }
      if (btns.leftDown || btns.rightDown || btns.middleDown) {
        if (menuWindow && !menuWindow.isDestroyed()) {
          const mb = menuWindow.getBounds();
          const out = pt.x < mb.x || pt.x > mb.x + mb.width || pt.y < mb.y || pt.y > mb.y + mb.height;
          if (out) {
            closeMenu();
            return;
          }
        }
      }
    }
    return;
  }

  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) return;
  const b = mainWindow.getBounds();
  const winX = pt.x - b.x;
  const winY = pt.y - b.y;

  // Bulletproof drag forwarding & stuck-drag watchdog
  if (isDragging) {
    setIgnoreMouseSafe(false);
    if (Date.now() - dragStartedAt > 100) {
      const btns = getInputButtonState();
      if (!btns.leftDown && !btns.rightDown) {
        isDragging = false;
        ensureCursorTimer(33);
        mainWindow.webContents.send('pet:force-end-drag');
        if (!activeAlertKind && autoPoppedForDone && manuallyHidden) scheduleAutoHide(3500);
        const insideAfter =
          Math.abs(winX - petHitBox.x) <= petHitBox.halfW &&
          Math.abs(winY - petHitBox.y) <= petHitBox.halfH;
        setIgnoreMouseSafe(!insideAfter);
        return;
      }
    }
    if (pt.x !== lastCursorPt.x || pt.y !== lastCursorPt.y) {
      lastCursorPt = { x: pt.x, y: pt.y };
      mainWindow.webContents.send('pet:drag-move', { winX, winY });
    }
    return;
  }

  if (calibrating) {
    setIgnoreMouseSafe(false);
    return;
  }

  if (Date.now() - menuClosedAt < 220) {
    setIgnoreMouseSafe(true);
    return;
  }

  // Main-process synchronous hitbox — pure native click-through toggling
  const inside =
    Math.abs(winX - petHitBox.x) <= petHitBox.halfW &&
    Math.abs(winY - petHitBox.y) <= petHitBox.halfH;
  setIgnoreMouseSafe(!inside);

  if (pt.x === lastCursorPt.x && pt.y === lastCursorPt.y) return;
  const now = Date.now();
  if (!inside && now - lastGazeSentAt < 100) return;
  lastCursorPt = { x: pt.x, y: pt.y };
  lastGazeSentAt = now;
  mainWindow.webContents.send('pet:cursor', {
    winX,
    winY,
    clickThroughLocked: prefs.clickThroughLocked,
  });
}

function dispatchTaskComplete(st) {
  activeAlertKind = 'task_complete';
  if (manuallyHidden) {
    if (!prefs.popOutOnDone) return;
    triggerAutoPopForAlert('task_complete');
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pet:state', {
          ...st,
          action: 'task_complete',
          mood: 'done',
          fromAutoPop: true,
          loop: true,
        });
      }
    }, 90);
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    mainWindow.webContents.send('pet:state', {
      ...st,
      action: 'task_complete',
      mood: 'done',
      loop: true,
    });
  }
}

function pushState(st) {
  if (!st || typeof st !== 'object') return;
  const ts = Number(st.ts || 0);
  if (ts > 0 && ts === lastProcessedTs) return;
  lastProcessedTs = ts > 0 ? ts : Date.now();
  currentState = st;

  // PostToolUse resolved -> clear any active need_user_action alert loop
  if (st.mood === 'tool_done' || st.event === 'PostToolUse') {
    if (activeAlertKind === 'need_user_action') {
      activeAlertKind = null;
      if (autoPoppedForDone && manuallyHidden) {
        clearAutoPop();
        syncVisibilityAndTimers();
        updateTrayMenu();
      } else if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        mainWindow.webContents.send('pet:state', st);
      }
    }
    if (!st.hasError) return;
  }

  // Confirmed user-interaction prompt ONLY (ask_question / Artifact Feedback / manual)
  const isAttention = st.action === 'need_user_action' || st.mood === 'attention';
  if (isAttention) {
    clearPendingDone();
    activeAlertKind = 'need_user_action';
    if (manuallyHidden) {
      if (!prefs.popOutOnDone) return;
      triggerAutoPopForAlert('need_user_action');
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('pet:state', {
            ...st,
            action: 'need_user_action',
            mood: 'attention',
            fromAutoPop: true,
            loop: true,
          });
        }
      }, 90);
      return;
    }
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
      mainWindow.webContents.send('pet:state', {
        ...st,
        action: 'need_user_action',
        mood: 'attention',
        loop: true,
      });
    }
    return;
  }

  // Final task completion — debounce Stop events by 1800ms so intermediate hand-offs cancel cleanly
  const isDone = st.action === 'task_complete' || st.mood === 'done';
  if (isDone) {
    clearPendingDone();
    if (st.event === 'Stop') {
      pendingDoneTimer = setTimeout(() => {
        pendingDoneTimer = null;
        dispatchTaskComplete(st);
      }, 1800);
      return;
    }
    dispatchTaskComplete(st);
    return;
  }

  // Any forward progress cancels a pending Stop debounce
  if (['thinking', 'working', 'greeting', 'error', 'idle'].includes(st.mood)) {
    clearPendingDone();
  }

  if (st.mood === 'thinking') {
    if (autoPoppedForDone && !isDragging && !menuOpen) {
      clearAutoPop();
      syncVisibilityAndTimers();
      updateTrayMenu();
    }
  }

  // Do NOT wake paused renderer for non-alert events while hidden
  if (manuallyHidden && !autoPoppedForDone && !calibrating) return;

  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
    mainWindow.webContents.send('pet:state', st);
  }
}

function sendPlay(action, bubble = '') {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (action === 'task_complete' || action === 'need_user_action') {
    clearPendingDone();
    activeAlertKind = action;
    if (manuallyHidden && !autoPoppedForDone) {
      triggerAutoPopForAlert(action);
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('pet:play', { action, bubble, fromAutoPop: true, loop: true });
        }
      }, 90);
      return;
    }
    mainWindow.webContents.send('pet:play', { action, bubble, loop: true });
    return;
  }
  if (manuallyHidden && !autoPoppedForDone) {
    autoPoppedForDone = true;
    activeAlertKind = null;
    if (!prefs.followAntigravity) activeGlobalRect = getActiveDisplayWorkArea();
    scheduleAutoHide(5200);
    syncVisibilityAndTimers();
    updateTrayMenu();
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pet:play', { action, bubble, fromAutoPop: true });
      }
    }, 90);
    return;
  }
  mainWindow.webContents.send('pet:play', { action, bubble });
}

function setCalibrating(on) {
  calibrating = Boolean(on);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pet:calibrate', calibrating);
    if (calibrating) setIgnoreMouseSafe(false);
  }
  syncVisibilityAndTimers();
}

function openMenuAtCursor() {
  if (!menuWindow || menuWindow.isDestroyed()) createMenuWindow();
  if (isDragging) {
    isDragging = false;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pet:force-end-drag');
    }
  }
  menuOpen = true;
  menuOpenedAt = Date.now();
  if (autoHideTimer) {
    clearTimeout(autoHideTimer);
    autoHideTimer = null;
  }
  setIgnoreMouseSafe(true);
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pet:menu-state', true);
  }

  const pt = screen.getCursorScreenPoint();
  const wa = screen.getDisplayNearestPoint(pt).workArea;
  const mw = 266;
  const mh = prefs.followAntigravity ? 470 : 436;
  let mx = pt.x + 8;
  let my = pt.y + 8;
  if (mx + mw > wa.x + wa.width - 6) mx = pt.x - mw - 8;
  if (my + mh > wa.y + wa.height - 6) my = pt.y - mh - 8;
  mx = Math.max(wa.x + 6, Math.min(wa.x + wa.width - mw - 6, Math.round(mx)));
  my = Math.max(wa.y + 6, Math.min(wa.y + wa.height - mh - 6, Math.round(my)));

  menuWindow.setBounds({ x: mx, y: my, width: mw, height: mh }, false);
  menuWindow.webContents.send('menu:init', {
    prefs,
    manuallyHidden,
    autoPoppedForDone,
  });
  menuWindow.setAlwaysOnTop(true, 'screen-saver');
  menuWindow.show();
  menuWindow.moveTop();
  applyFramelessWin32(menuWindow);
  menuWindow.focus();
  ensureCursorTimer(33);
}

function closeMenu() {
  if (!menuOpen) return;
  menuOpen = false;
  menuClosedAt = Date.now();
  if (menuWindow && !menuWindow.isDestroyed() && menuWindow.isVisible()) {
    menuWindow.hide();
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('pet:menu-state', false);
  }
  if (!activeAlertKind && autoPoppedForDone && manuallyHidden) {
    scheduleAutoHide(4000);
  }
  syncVisibilityAndTimers();
}

function watchStateFile() {
  const check = () => {
    const st = readJsonSafe(STATE_PATH, null);
    if (st && st.ts && st.ts !== lastProcessedTs) pushState(st);
  };
  try {
    stateWatcher = fs.watch(DATA_DIR, (_evt, filename) => {
      if (!filename || filename === 'state.json') check();
    });
  } catch {}
  stateCheckTimer = setInterval(check, 1200);
}

function startControlServer() {
  httpServer = http.createServer((req, res) => {
    const addr = req.socket.remoteAddress || '';
    if (addr !== '127.0.0.1' && addr !== '::1' && addr !== '::ffff:127.0.0.1') {
      res.writeHead(403);
      return res.end('Forbidden');
    }
    const urlPath = (req.url || '/').split('?')[0];
    if (req.method === 'GET' && urlPath === '/health') {
      const visible = Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible());
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(
        JSON.stringify({
          ok: true,
          mode: 'world',
          version: 14,
          live2dRig: false,
          pureHandDrawn: true,
          pid: process.pid,
          behaviorMode: prefs.behaviorMode,
          petSize: prefs.petSize,
          globalMode: !prefs.followAntigravity,
          followAntigravity: Boolean(prefs.followAntigravity),
          autoDetectComposer: Boolean(prefs.autoDetectComposer),
          hidden: manuallyHidden,
          popOutOnDone: Boolean(prefs.popOutOnDone),
          autoPoppedForDone,
          activeAlertKind,
          pendingDone: Boolean(pendingDoneTimer),
          visible,
          rendererPaused: !visible,
          menuOpen,
          isDragging,
          detectedComposer,
        })
      );
    }
    if (String(req.headers['x-pet-token'] || '') !== overlayToken) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ ok: false, error: 'unauthorized' }));
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (req.method === 'POST' && urlPath === '/event') {
        try {
          const st = raw ? JSON.parse(raw) : {};
          pushState(st);
          if (!st.action && st.pose && mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
            mainWindow.webContents.send('pet:pose', { pose: st.pose, bubble: st.bubble || '' });
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: true }));
        } catch {
          res.writeHead(400);
          return res.end('Bad JSON');
        }
      }
      if (req.method === 'POST' && urlPath === '/prefs') {
        try {
          const patch = raw ? JSON.parse(raw) : {};
          persistPrefs(patch);
          if (patch.autoDetectComposer === true && prefs.followAntigravity) pollComposerBox();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: true, prefs }));
        } catch {
          res.writeHead(400);
          return res.end('Bad JSON');
        }
      }
      if (req.method === 'POST' && urlPath === '/menu') {
        try {
          const body = raw ? JSON.parse(raw) : {};
          if (body.open) openMenuAtCursor();
          else closeMenu();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: true, menuOpen }));
        } catch {
          res.writeHead(400);
          return res.end('Bad JSON');
        }
      }
      if (req.method === 'POST' && urlPath === '/calibrate') {
        try {
          const body = raw ? JSON.parse(raw) : {};
          setCalibrating(body.enabled !== undefined ? Boolean(body.enabled) : !calibrating);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: true, calibrating }));
        } catch {
          res.writeHead(400);
          return res.end('Bad JSON');
        }
      }
      if (req.method === 'POST' && urlPath === '/shutdown') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        setTimeout(() => cleanQuit(), 80);
        return;
      }
      res.writeHead(404);
      res.end('Not found');
    });
  });

  httpServer.listen(0, '127.0.0.1', () => {
    const port = httpServer.address().port;
    const payload = { port, token: overlayToken, pid: process.pid };
    writeJsonAtomic(OVERLAY_INFO_PATH, payload, 0o600);
    if (path.resolve(DATA_DIR) !== path.resolve(RUNTIME_DIR)) {
      try {
        writeJsonAtomic(RUNTIME_OVERLAY_PATH, payload, 0o600);
      } catch {}
    }
  });
}

function buildTrayContextMenu() {
  const isGlobal = !prefs.followAntigravity;
  return Menu.buildFromTemplate([
    { label: 'Gemini Cat Pet ✦', enabled: false },
    { type: 'separator' },
    {
      label: '默认隐藏·完成自动跳出 🎉',
      type: 'checkbox',
      checked: Boolean(prefs.popOutOnDone),
      click: () => {
        const next = !prefs.popOutOnDone;
        persistPrefs({ popOutOnDone: next, hidden: next });
      },
    },
    {
      label: autoPoppedForDone && manuallyHidden ? '保持常驻显示' : manuallyHidden ? '常驻显示宠物' : '暂时隐藏',
      click: () => {
        if (autoPoppedForDone && manuallyHidden) persistPrefs({ hidden: false });
        else setManuallyHidden(!manuallyHidden);
      },
    },
    {
      label: '全局独立运行（不冲突）',
      type: 'checkbox',
      checked: isGlobal,
      click: () => {
        const nextGlobal = !isGlobal;
        persistPrefs({
          followAntigravity: !nextGlobal,
          autoDetectComposer: !nextGlobal,
        });
      },
    },
    {
      label: '玩耍与提醒',
      submenu: [
        { label: '完成提醒演示 🎉', click: () => sendPlay('task_complete', '全都搞定啦！点我收起，回来看看成果吧 🎉') },
        { label: '等待确认演示 🔔', click: () => sendPlay('need_user_action', '需要你点一下「允许」才能继续干活哦 🔔') },
        { type: 'separator' },
        { label: '得意叉腰 ✨', click: () => sendPlay('akimbo') },
        { label: '比耶挥手 👋', click: () => sendPlay('wave') },
        { label: '追小星星 🌟', click: () => sendPlay('chase_star') },
        { label: '拍毛线球 🧶', click: () => sendPlay('play_yarn') },
        { label: '开心小跳 🎵', click: () => sendPlay('hop_dance') },
        { label: '坐下晃脚', click: () => sendPlay('sit_swing', '坐着晃小脚陪你呀~') },
        { label: '贴边探头', click: () => sendPlay('wall_peek', '挂边边陪你盯屏幕 ✦') },
      ],
    },
    { type: 'separator' },
    {
      label: '打开控制面板',
      click: () => openMenuAtCursor(),
    },
    {
      label: '锁定鼠标穿透 (Ctrl+Shift+P)',
      type: 'checkbox',
      checked: Boolean(prefs.clickThroughLocked),
      click: () => persistPrefs({ clickThroughLocked: !prefs.clickThroughLocked }),
    },
    { type: 'separator' },
    { label: '退出 Gemini Cat Pet', click: () => cleanQuit() },
  ]);
}

function updateTrayMenu() {
  if (tray) tray.setContextMenu(buildTrayContextMenu());
}

function createMenuWindow() {
  menuWindow = new BrowserWindow({
    width: 266,
    height: 436,
    type: 'toolbar',
    title: '',
    transparent: true,
    frame: false,
    thickFrame: false,
    fullscreenable: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    focusable: true,
    hasShadow: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'menu-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  menuWindow.setMenu(null);
  menuWindow.setMenuBarVisibility(false);
  menuWindow.setAlwaysOnTop(true, 'screen-saver');
  applyFramelessWin32(menuWindow);
  menuWindow.loadFile(path.join(__dirname, 'menu.html'));
  menuWindow.on('blur', () => {
    if (menuOpen && Date.now() - menuOpenedAt >= 150) {
      closeMenu();
    }
  });
  menuWindow.on('closed', () => {
    menuWindow = null;
    menuOpen = false;
  });
}

function createMainWindow() {
  activeGlobalRect = getActiveDisplayWorkArea();
  const initRect = prefs.followAntigravity
    ? (() => {
        const initInfo = getAntigravityWindowState(process.pid);
        if (initInfo.found && initInfo.rect && !initInfo.minimized) {
          lastHostRectPhys = initInfo.rect;
          lastHostRect = screen.screenToDipRect(null, initInfo.rect);
          return lastHostRect;
        }
        return activeGlobalRect;
      })()
    : activeGlobalRect;

  const initClamped = clampRectForDwm(initRect);
  mainWindow = new BrowserWindow({
    x: initClamped.x,
    y: initClamped.y,
    width: initClamped.width,
    height: initClamped.height,
    type: 'toolbar',
    title: '',
    transparent: true,
    frame: false,
    thickFrame: false,
    fullscreenable: false,
    roundedCorners: false,
    autoHideMenuBar: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    maximizable: false,
    minimizable: false,
    focusable: false,
    show: false,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: true,
    },
  });

  mainWindow.setMenu(null);
  mainWindow.setMenuBarVisibility(false);
  mainWindow.setAlwaysOnTop(true, 'screen-saver');
  mainWindow.setIgnoreMouseEvents(true);
  applyFramelessWin32(mainWindow, true);
  lastIgnoreState = true;
  mainWindow.loadFile(path.join(__dirname, 'renderer.html'));
  mainWindow.once('ready-to-show', () => {
    syncVisibilityAndTimers();
  });
}

function cleanQuit() {
  if (quitting) return;
  quitting = true;
  clearPendingDone();
  clearAutoPop();
  stopTimer('tracker');
  stopTimer('cursor');
  stopTimer('composer');
  if (stateCheckTimer) clearInterval(stateCheckTimer);
  try { stateWatcher?.close(); } catch {}
  try { globalShortcut.unregisterAll(); } catch {}
  try { httpServer?.close(); } catch {}
  for (const p of [OVERLAY_INFO_PATH, RUNTIME_OVERLAY_PATH]) {
    try {
      const info = readJsonSafe(p, null);
      if (info && info.pid === process.pid) fs.unlinkSync(p);
    } catch {}
  }
  try {
    if (menuWindow && !menuWindow.isDestroyed()) menuWindow.destroy();
  } catch {}
  try {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
  } catch {}
  app.quit();
}

ipcMain.handle('pet:bootstrap', () => ({
  rig: readJsonSafe(path.join(PLUGIN_ROOT, 'assets', 'rig', 'rig.json'), null),
  prefs,
  state: currentState,
  detectedComposer,
  visible: Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
}));

ipcMain.on('pet:hitbox', (_e, box) => {
  if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.y)) return;
  petHitBox = {
    x: Number(box.x),
    y: Number(box.y),
    halfW: Math.max(24, Number(box.halfW) || 50),
    halfH: Math.max(30, Number(box.halfH) || 60),
  };
});

ipcMain.on('pet:dragging', (_e, on) => {
  isDragging = Boolean(on);
  if (isDragging) {
    dragStartedAt = Date.now();
    if (autoHideTimer) {
      clearTimeout(autoHideTimer);
      autoHideTimer = null;
    }
    setIgnoreMouseSafe(false);
    ensureCursorTimer(16);
  } else {
    ensureCursorTimer(33);
    if (!activeAlertKind && autoPoppedForDone && manuallyHidden) {
      scheduleAutoHide(3500);
    }
  }
});

ipcMain.on('pet:update-prefs', (_e, patch) => {
  if (patch && typeof patch === 'object') persistPrefs(patch);
});

ipcMain.on('pet:calibration-done', (_e, surface) => {
  if (surface && typeof surface === 'object') {
    persistPrefs({
      autoDetectComposer: false,
      composerTopFromBottom: Math.max(40, Math.min(480, Math.round(Number(surface.composerTopFromBottom) || 188))),
      composerLeftRatio: Math.max(0.02, Math.min(0.6, Number(surface.composerLeftRatio) || 0.04)),
      composerRightRatio: Math.max(0.3, Math.min(0.98, Number(surface.composerRightRatio) || 0.50)),
    });
  }
  setCalibrating(false);
});

ipcMain.on('pet:done-ack', () => {
  clearPendingDone();
  activeAlertKind = null;
  if (!autoPoppedForDone || !manuallyHidden) return;
  scheduleAutoHide(1600);
});

ipcMain.on('pet:context-menu', () => {
  openMenuAtCursor();
});

ipcMain.on('menu:close', () => {
  closeMenu();
});

ipcMain.on('menu:action', (_e, msg) => {
  const action = String(msg?.action || '');
  const payload = msg?.payload || {};
  closeMenu();
  if (action === 'toggleStandbyMode') {
    const enable = Boolean(payload.enable);
    persistPrefs({ popOutOnDone: enable, hidden: enable });
  } else if (action === 'toggleHidden') {
    if (autoPoppedForDone && manuallyHidden) persistPrefs({ hidden: false });
    else setManuallyHidden(!manuallyHidden);
  } else if (action === 'toggleGlobalMode') {
    const enableGlobal = Boolean(payload.enable);
    persistPrefs({
      followAntigravity: !enableGlobal,
      autoDetectComposer: !enableGlobal,
    });
  } else if (action === 'play' && payload.action) {
    sendPlay(String(payload.action), String(payload.bubble || ''));
  } else if (action === 'prefs' && payload && typeof payload === 'object') {
    persistPrefs(payload);
  } else if (action === 'calibrate') {
    persistPrefs({ followAntigravity: true, autoDetectComposer: false });
    setCalibrating(true);
  } else if (action === 'quit') {
    cleanQuit();
  }
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  const iconPath = path.join(PLUGIN_ROOT, 'assets', 'rig', 'tray-icon.png');
  const icon = fs.existsSync(iconPath) ? nativeImage.createFromPath(iconPath) : nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip('Gemini Cat Pet');
  tray.on('click', () => {
    if (autoPoppedForDone && manuallyHidden) persistPrefs({ hidden: false });
    else setManuallyHidden(!manuallyHidden);
  });
  updateTrayMenu();

  createMainWindow();
  createMenuWindow();
  startControlServer();
  watchStateFile();

  screen.on('display-metrics-changed', () => {
    if (!prefs.followAntigravity) {
      activeGlobalRect = getActiveDisplayWorkArea();
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()) {
        applyBounds(activeGlobalRect);
      }
    }
  });

  try {
    globalShortcut.register('CommandOrControl+Shift+P', () => {
      persistPrefs({ clickThroughLocked: !prefs.clickThroughLocked });
    });
  } catch {}
});

app.on('window-all-closed', (e) => e.preventDefault());
app.on('before-quit', () => cleanQuit());
