/**
 * Win32 active Antigravity window tracker + real-time composer box auto-detector
 * using koffi (public Win32 user32/dwmapi/gdi32 APIs only).
 * Zero memory reads, zero CDP, zero host binary modification.
 */

const path = require('node:path');
const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const dwmapi = koffi.load('dwmapi.dll');
const kernel32 = koffi.load('kernel32.dll');
const gdi32 = koffi.load('gdi32.dll');

const RECT = koffi.struct('RECT', {
  left: 'int32_t',
  top: 'int32_t',
  right: 'int32_t',
  bottom: 'int32_t',
});

const BITMAPINFOHEADER = koffi.struct('BITMAPINFOHEADER', {
  biSize: 'uint32_t',
  biWidth: 'int32_t',
  biHeight: 'int32_t',
  biPlanes: 'uint16_t',
  biBitCount: 'uint16_t',
  biCompression: 'uint32_t',
  biSizeImage: 'uint32_t',
  biXPelsPerMeter: 'int32_t',
  biYPelsPerMeter: 'int32_t',
  biClrUsed: 'uint32_t',
  biClrImportant: 'uint32_t',
});

const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(uintptr_t hwnd, intptr_t lParam)');

const EnumWindows = user32.func('bool __stdcall EnumWindows(EnumWindowsProc *lpEnumFunc, intptr_t lParam)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(uintptr_t hwnd)');
const IsIconic = user32.func('bool __stdcall IsIconic(uintptr_t hwnd)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(uintptr_t hwnd, _Out_ RECT *lpRect)');
const GetForegroundWindow = user32.func('uintptr_t __stdcall GetForegroundWindow()');
const GetAsyncKeyState = user32.func('int16_t __stdcall GetAsyncKeyState(int vKey)');
const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(uintptr_t hwnd, _Out_ uint32_t *lpdwProcessId)');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(uintptr_t hwnd, _Out_ uint16_t *lpString, int nMaxCount)');
const GetWindowLongPtrW = user32.func('intptr_t __stdcall GetWindowLongPtrW(uintptr_t hwnd, int nIndex)');
const SetWindowLongPtrW = user32.func('intptr_t __stdcall SetWindowLongPtrW(uintptr_t hwnd, int nIndex, intptr_t dwNewLong)');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(uintptr_t hwnd, uintptr_t hAfter, int X, int Y, int cx, int cy, uint32_t uFlags)');
const SetWindowRgn = user32.func('int __stdcall SetWindowRgn(uintptr_t hwnd, uintptr_t hRgn, bool bRedraw)');
const GetDC = user32.func('uintptr_t __stdcall GetDC(uintptr_t hWnd)');
const ReleaseDC = user32.func('int __stdcall ReleaseDC(uintptr_t hWnd, uintptr_t hDC)');

const DwmGetWindowAttribute = dwmapi.func('int32_t __stdcall DwmGetWindowAttribute(uintptr_t hwnd, uint32_t dwAttribute, _Out_ RECT *pvAttribute, uint32_t cbAttribute)');
const DwmSetWindowAttributeU32 = dwmapi.func('int32_t __stdcall DwmSetWindowAttribute(uintptr_t hwnd, uint32_t attr, const uint32_t *pv, uint32_t cb)');

const OpenProcess = kernel32.func('uintptr_t __stdcall OpenProcess(uint32_t dwDesiredAccess, bool bInheritHandle, uint32_t dwProcessId)');
const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(uintptr_t hProcess, uint32_t dwFlags, _Out_ uint16_t *lpExeName, _Inout_ uint32_t *lpdwSize)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(uintptr_t hObject)');

const CreateCompatibleDC = gdi32.func('uintptr_t __stdcall CreateCompatibleDC(uintptr_t hdc)');
const CreateCompatibleBitmap = gdi32.func('uintptr_t __stdcall CreateCompatibleBitmap(uintptr_t hdc, int cx, int cy)');
const CreateRectRgn = gdi32.func('uintptr_t __stdcall CreateRectRgn(int x1, int y1, int x2, int y2)');
const SelectObject = gdi32.func('uintptr_t __stdcall SelectObject(uintptr_t hdc, uintptr_t h)');
const BitBlt = gdi32.func('bool __stdcall BitBlt(uintptr_t hdc, int x, int y, int cx, int cy, uintptr_t hdcSrc, int x1, int y1, uint32_t rop)');
const GetDIBits = gdi32.func('int __stdcall GetDIBits(uintptr_t hdc, uintptr_t hbm, uint32_t start, uint32_t cLines, uint8_t *lpvBits, BITMAPINFOHEADER *lpbmi, uint32_t usage)');
const DeleteObject = gdi32.func('bool __stdcall DeleteObject(uintptr_t ho)');
const DeleteDC = gdi32.func('bool __stdcall DeleteDC(uintptr_t hdc)');

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const SRCCOPY = 0x00CC0020;
const TARGET_EXE_NAMES = new Set(['antigravity.exe', 'antigravity ide.exe']);

const pidNameCache = new Map();

function readUtf16(buf, maxChars) {
  let end = 0;
  while (end < maxChars && buf[end] !== 0) end++;
  return String.fromCharCode(...buf.slice(0, end));
}

function getProcessBasename(pid) {
  if (!pid) return '';
  if (pidNameCache.has(pid)) {
    const cached = pidNameCache.get(pid);
    if (Date.now() - cached.ts < 3000) return cached.name;
  }
  let name = '';
  let handle = 0;
  try {
    handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (handle) {
      const sizeArr = [512];
      const buf = new Uint16Array(512);
      if (QueryFullProcessImageNameW(handle, 0, buf, sizeArr)) {
        name = path.basename(readUtf16(buf, Math.min(sizeArr[0], 512))).toLowerCase();
      }
    }
  } catch {
    // ignore
  } finally {
    if (handle) try { CloseHandle(handle); } catch {}
  }
  if (pidNameCache.size > 256) pidNameCache.clear();
  pidNameCache.set(pid, { name, ts: Date.now() });
  return name;
}

function getWindowTitle(hwnd) {
  const buf = new Uint16Array(256);
  const len = GetWindowTextW(hwnd, buf, 256);
  return len > 0 ? readUtf16(buf, Math.min(len, 256)) : '';
}

function getWindowBounds(hwnd) {
  const rect = { left: 0, top: 0, right: 0, bottom: 0 };
  if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, rect, 16) !== 0) {
    if (!GetWindowRect(hwnd, rect)) return null;
  }
  const width = rect.right - rect.left;
  const height = rect.bottom - rect.top;
  if (width < 400 || height < 300) return null;
  return { x: rect.left, y: rect.top, width, height };
}

let enumCtx = null;
const enumWindowsCb = koffi.register((hwnd) => {
  const ctx = enumCtx;
  if (!ctx) return false;
  try {
    if (!IsWindowVisible(hwnd)) return true;
    const pidArr = [0];
    GetWindowThreadProcessId(hwnd, pidArr);
    const pid = pidArr[0];
    if (!pid || pid === ctx.selfPid) return true;
    const procName = getProcessBasename(pid);
    if (!TARGET_EXE_NAMES.has(procName)) return true;
    const minimized = Boolean(IsIconic(hwnd));
    const rect = minimized ? null : getWindowBounds(hwnd);
    if (!minimized && !rect) return true;
    ctx.candidates.push({
      hwnd: String(hwnd),
      pid,
      procName,
      title: getWindowTitle(hwnd),
      minimized,
      rect,
      isForeground: hwnd === ctx.fgHwnd,
    });
  } catch {}
  return true;
}, koffi.pointer(EnumWindowsProc));

function getInputButtonState() {
  return {
    leftDown: (GetAsyncKeyState(0x01) & 0x8000) !== 0,
    rightDown: (GetAsyncKeyState(0x02) & 0x8000) !== 0,
    middleDown: (GetAsyncKeyState(0x04) & 0x8000) !== 0,
    escDown: (GetAsyncKeyState(0x1B) & 0x8000) !== 0,
  };
}

function getAntigravityWindowState(selfPid = process.pid) {
  const fgHwnd = GetForegroundWindow();
  const fgPidArr = [0];
  if (fgHwnd) GetWindowThreadProcessId(fgHwnd, fgPidArr);
  const fgIsSelf = (fgPidArr[0] || 0) === selfPid;

  const candidates = [];
  enumCtx = { selfPid, fgHwnd, candidates };
  try {
    EnumWindows(enumWindowsCb, 0);
  } finally {
    enumCtx = null;
  }

  if (candidates.length === 0) {
    return { found: false, isForegroundOrSelf: fgIsSelf, minimized: false, rect: null, processName: '', title: '' };
  }
  let chosen = candidates.find((c) => c.isForeground && !c.minimized);
  if (!chosen) chosen = candidates.find((c) => !c.minimized && c.procName === 'antigravity.exe');
  if (!chosen) chosen = candidates.find((c) => !c.minimized);
  if (!chosen) chosen = candidates[0];

  return {
    found: true,
    hwnd: chosen.hwnd,
    pid: chosen.pid,
    isForegroundOrSelf: chosen.isForeground || fgIsSelf || candidates.some((c) => c.isForeground),
    minimized: chosen.minimized,
    rect: chosen.rect,
    processName: chosen.procName,
    title: chosen.title,
  };
}

/**
 * Fast (~3-6ms) Win32 BitBlt auto-detector for Antigravity's dynamic composer box.
 * Pairs matching horizontal top & bottom borders (bridging pet/snow columns),
 * confirms vertical left/right borders and calm interior luminance variance.
 */
function detectComposerBox(winRect, excludeBandPhys = null) {
  if (!winRect || winRect.width < 400 || winRect.height < 300) {
    return { detected: false };
  }
  const W = Math.round(winRect.width);
  const H = Math.round(winRect.height);
  // Capture bottom 48% strip of winRect (composer box bottom is always anchored near the bottom edge)
  const sy = Math.floor(H * 0.52);
  const sh = H - sy;
  if (sh < 100) return { detected: false };

  let hdcScr = 0;
  let hdcMem = 0;
  let hbmp = 0;
  let oldObj = 0;
  let buf = null;

  try {
    hdcScr = GetDC(0);
    if (!hdcScr) return { detected: false };
    hdcMem = CreateCompatibleDC(hdcScr);
    if (!hdcMem) return { detected: false };
    hbmp = CreateCompatibleBitmap(hdcScr, W, sh);
    if (!hbmp) return { detected: false };
    oldObj = SelectObject(hdcMem, hbmp);
    if (!BitBlt(hdcMem, 0, 0, W, sh, hdcScr, Math.round(winRect.x), Math.round(winRect.y + sy), SRCCOPY)) {
      return { detected: false };
    }
    buf = new Uint8Array(W * sh * 4);
    const bih = {
      biSize: 40,
      biWidth: W,
      biHeight: -sh, // top-down
      biPlanes: 1,
      biBitCount: 32,
      biCompression: 0,
      biSizeImage: W * sh * 4,
      biXPelsPerMeter: 0,
      biYPelsPerMeter: 0,
      biClrUsed: 0,
      biClrImportant: 0,
    };
    const rows = GetDIBits(hdcMem, hbmp, 0, sh, buf, bih, 0);
    if (!rows) return { detected: false };
  } catch {
    return { detected: false };
  } finally {
    if (oldObj && hdcMem) try { SelectObject(hdcMem, oldObj); } catch {}
    if (hbmp) try { DeleteObject(hbmp); } catch {}
    if (hdcMem) try { DeleteDC(hdcMem); } catch {}
    if (hdcScr) try { ReleaseDC(0, hdcScr); } catch {}
  }

  // Downsample horizontally by step=2 for super-fast detection
  const step = 2;
  const dw = Math.floor(W / step);
  const ex0 = excludeBandPhys ? Math.max(0, Math.floor(excludeBandPhys[0] / step)) : -1;
  const ex1 = excludeBandPhys ? Math.min(dw - 1, Math.ceil(excludeBandPhys[1] / step)) : -1;
  // Tight non-pet horizontal gap bridging (~30px physical max) so chat column never merges with side pane!
  const bridge = Math.max(6, Math.round(dw * 0.012));

  const lum = (y, dx) => {
    const idx = (y * W + dx * step) * 4;
    return 0.114 * buf[idx] + 0.587 * buf[idx + 1] + 0.299 * buf[idx + 2];
  };

  // Supports both side-pane-open and full-width chat layouts
  const minSpan = Math.round(dw * 0.18);
  const maxSpan = Math.round(dw * 0.94);
  const segments = []; // { y, xL, xR, span, density }
  const rowFlag = new Uint8Array(dw);

  for (let y = 3; y < sh - 4; y++) {
    const fromBot = sh - y;
    if (fromBot < 12 || fromBot > sh - 6) continue;
    let count = 0;
    const baseRow = y * W * 4;
    const prevRow = (y - 1) * W * 4;
    const nextRow = (y + 1) * W * 4;
    const up3Row = (y - 3) * W * 4;
    const dn3Row = (y + 3) * W * 4;
    for (let dx = 0; dx < dw; dx++) {
      if (dx >= ex0 && dx <= ex1) {
        rowFlag[dx] = 0;
        continue;
      }
      const off = dx * step * 4;
      const bi = baseRow + off;
      const pi = prevRow + off;
      const ni = nextRow + off;
      const lC = 0.114 * buf[bi] + 0.587 * buf[bi + 1] + 0.299 * buf[bi + 2];
      const lP = 0.114 * buf[pi] + 0.587 * buf[pi + 1] + 0.299 * buf[pi + 2];
      const lN = 0.114 * buf[ni] + 0.587 * buf[ni + 1] + 0.299 * buf[ni + 2];
      const dy = Math.abs(lN - lP);
      const u3 = up3Row + off;
      const d3 = dn3Row + off;
      const lU3 = 0.114 * buf[u3] + 0.587 * buf[u3 + 1] + 0.299 * buf[u3 + 2];
      const lD3 = 0.114 * buf[d3] + 0.587 * buf[d3 + 1] + 0.299 * buf[d3 + 2];
      const ridge = lC - 0.5 * (lU3 + lD3);
      const rgbJump =
        Math.abs(buf[ni] - buf[pi]) +
        Math.abs(buf[ni + 1] - buf[pi + 1]) +
        Math.abs(buf[ni + 2] - buf[pi + 2]);
      const isEdge = dy > 12 || ridge > 8 || rgbJump > 30 ? 1 : 0;
      rowFlag[dx] = isEdge;
      count += isEdge;
    }
    if (count < minSpan * 0.45) continue;

    // Extract bridged horizontal runs allowing small gaps + seamlessly bridging the pet's excluded column
    let runStart = -1;
    let lastEdge = -1;
    let hitCount = 0;
    let skippedInRun = 0;
    for (let dx = 0; dx < dw; dx++) {
      const inEx = dx >= ex0 && dx <= ex1;
      if (inEx) {
        if (runStart !== -1) {
          lastEdge = dx;
          skippedInRun++;
        }
        continue;
      }
      if (rowFlag[dx]) {
        if (runStart === -1) {
          runStart = dx;
          hitCount = 1;
          skippedInRun = 0;
        } else {
          hitCount++;
        }
        lastEdge = dx;
      } else if (runStart !== -1 && dx - lastEdge > bridge) {
        const span = lastEdge - runStart;
        if (span >= minSpan && span <= maxSpan) {
          const effectiveSpan = Math.max(1, span - skippedInRun);
          const density = hitCount / effectiveSpan;
          if (density >= 0.45) {
            segments.push({ y, xL: runStart, xR: lastEdge, span, density });
          }
        }
        runStart = -1;
        hitCount = 0;
        skippedInRun = 0;
      }
    }
    if (runStart !== -1) {
      const span = lastEdge - runStart;
      if (span >= minSpan && span <= maxSpan) {
        const effectiveSpan = Math.max(1, span - skippedInRun);
        const density = hitCount / effectiveSpan;
        if (density >= 0.45) {
          segments.push({ y, xL: runStart, xR: lastEdge, span, density });
        }
      }
    }
  }

  if (segments.length < 2) return { detected: false };

  const botCands = [];
  const topCands = [];
  for (const seg of segments) {
    const fromBot = sh - seg.y;
    // The Antigravity chat composer bottom border ALWAYS sits in the bottom 12% of the window
    if (fromBot >= 12 && fromBot <= Math.round(H * 0.12)) botCands.push(seg);
    if (fromBot >= Math.round(H * 0.06) && fromBot <= sh - 6) topCands.push(seg);
  }

  // Sort bottom candidates favoring lowest + widest spans near window bottom
  botCands.sort((a, b) => (b.y * 2.0 + b.span + b.density * 80) - (a.y * 2.0 + a.span + a.density * 80));
  const bestBots = botCands.slice(0, 18);

  const minH = Math.round(H * 0.05);
  const maxH = Math.round(H * 0.42);
  let best = null;

  // Search outward around rounded corners to locate the true vertical side border
  const findBestSideEdge = (dxStart, dxEnd, y0, y1) => {
    const a = Math.max(1, Math.min(dxStart, dxEnd));
    const b = Math.min(dw - 2, Math.max(dxStart, dxEnd));
    let bestScore = 0;
    let bestX = dxStart;
    for (let x = a; x <= b; x++) {
      let hits = 0;
      let total = 0;
      for (let y = y0 + 22; y <= y1 - 22; y += 6) {
        total++;
        const d = Math.abs(lum(y, x + 1) - lum(y, x - 1));
        if (d > 9) hits++;
      }
      const sc = total > 0 ? hits / total : 0;
      if (sc > bestScore) {
        bestScore = sc;
        bestX = x;
      }
    }
    return { score: bestScore, x: bestX };
  };

  const sampleInteriorStd = (xL, xR, y0, y1) => {
    const sx0 = xL + Math.round((xR - xL) * 0.10);
    const sx1 = xR - Math.round((xR - xL) * 0.10);
    const sy0 = y0 + 20;
    const sy1 = y1 - 20;
    if (sx1 <= sx0 + 10 || sy1 <= sy0 + 10) return 99;
    let sum = 0;
    let sum2 = 0;
    let n = 0;
    const stepX = Math.max(4, Math.floor((sx1 - sx0) / 18));
    const stepY = Math.max(4, Math.floor((sy1 - sy0) / 8));
    for (let y = sy0; y <= sy1; y += stepY) {
      for (let x = sx0; x <= sx1; x += stepX) {
        const v = lum(y, x);
        sum += v;
        sum2 += v * v;
        n++;
      }
    }
    if (n < 8) return 99;
    const mean = sum / n;
    return Math.sqrt(Math.max(0, sum2 / n - mean * mean));
  };

  const sampleRowMeanLum = (y, xL, xR) => {
    const sx0 = Math.max(0, xL + 10);
    const sx1 = Math.min(dw - 1, xR - 10);
    if (sx1 <= sx0) return 0;
    let sum = 0;
    let n = 0;
    const st = Math.max(2, Math.floor((sx1 - sx0) / 28));
    for (let x = sx0; x <= sx1; x += st) {
      if (x >= ex0 && x <= ex1) continue;
      sum += lum(y, x);
      n++;
    }
    return n > 0 ? sum / n : 0;
  };

  for (const bot of bestBots) {
    for (const top of topCands) {
      const boxH = bot.y - top.y;
      if (boxH < minH || boxH > maxH) continue;
      if (Math.abs(top.xL - bot.xL) > 36 || Math.abs(top.xR - bot.xR) > 36) continue;
      const xL = Math.min(top.xL, bot.xL);
      const xR = Math.max(top.xR, bot.xR);
      const span = Math.min(top.span, bot.span);
      const leftSide = findBestSideEdge(xL - 22, xL + 4, top.y, bot.y);
      const rightSide = findBestSideEdge(xR - 4, xR + 22, top.y, bot.y);
      const sideScore = 0.5 * (leftSide.score + rightSide.score);
      if (sideScore < 0.55) continue;
      const intStd = sampleInteriorStd(xL, xR, top.y, bot.y);
      if (intStd > 58) continue;
      // Reject bright white snow crest rows where bright snow lies immediately BELOW top.y
      const belowMeanLum = sampleRowMeanLum(Math.min(sh - 2, top.y + 4), xL, xR);
      const snowPenalty = belowMeanLum > 165 ? 240 : 0;
      const alignPenalty = (Math.abs(top.xL - bot.xL) + Math.abs(top.xR - bot.xR)) * 4.5;
      const lowBotBonus = (1.0 - (sh - bot.y) / sh) * 260;
      const score = span * 0.7 + top.density * 180 + bot.density * 140 + sideScore * 340 + lowBotBonus - intStd * 8.0 - alignPenalty - snowPenalty;
      if (!best || score > best.score) {
        best = {
          score,
          topY: top.y,
          botY: bot.y,
          vxL: leftSide.x,
          vxR: rightSide.x,
          sideScore,
          intStd,
          topDensity: top.density,
          belowMeanLum,
        };
      }
    }
  }

  if (!best || best.score < 620) {
    return { detected: false, bestScore: best ? Math.round(best.score) : 0 };
  }

  const physXL = best.vxL * step;
  const physXR = best.vxR * step;
  const physYTop = sy + best.topY;
  const physYBot = sy + best.botY;
  return {
    detected: true,
    confidence: Math.round(best.score),
    rectPhys: {
      x: Math.round(winRect.x + physXL),
      y: Math.round(winRect.y + physYTop),
      width: Math.round(physXR - physXL),
      height: Math.round(physYBot - physYTop),
    },
    yTopPhys: Math.round(winRect.y + physYTop),
    yBotPhys: Math.round(winRect.y + physYBot),
    sideScore: Number(best.sideScore.toFixed(2)),
    intStd: Number(best.intStd.toFixed(1)),
    belowMeanLum: Number(best.belowMeanLum.toFixed(1)),
  };
}

function enforceFramelessPopupStyle(nativeHandleBuffer, topClipPx = 0) {
  if (!Buffer.isBuffer(nativeHandleBuffer) || nativeHandleBuffer.length < 4) return null;
  try {
    const hwnd = nativeHandleBuffer.length >= 8
      ? nativeHandleBuffer.readBigUInt64LE(0)
      : BigInt(nativeHandleBuffer.readUInt32LE(0));
    const s0 = Number(BigInt(GetWindowLongPtrW(hwnd, -16)) & 0xffffffffn);
    const ex0 = Number(BigInt(GetWindowLongPtrW(hwnd, -20)) & 0xffffffffn);
    const s1 = ((s0 & ~0x00CF0000) | 0x80000000) >>> 0;
    const ex1 = ((ex0 | 0x00000080) & ~0x00040000) >>> 0;
    let changed = false;
    if (s1 !== s0) {
      SetWindowLongPtrW(hwnd, -16, BigInt(s1));
      changed = true;
    }
    if (ex1 !== ex0) {
      SetWindowLongPtrW(hwnd, -20, BigInt(ex1));
      changed = true;
    }
    try { DwmSetWindowAttributeU32(hwnd, 33, [1], 4); } catch {}
    try { DwmSetWindowAttributeU32(hwnd, 34, [0xFFFFFFFE], 4); } catch {}
    try { DwmSetWindowAttributeU32(hwnd, 35, [0xFFFFFFFE], 4); } catch {}
    if (changed) {
      SetWindowPos(hwnd, 0n, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0010 | 0x0020);
    }
    const clipY = Math.max(0, Math.round(topClipPx || 0));
    if (clipY > 0) {
      const hRgn = CreateRectRgn(0, clipY, 8192, 8192);
      if (hRgn) {
        const ok = SetWindowRgn(hwnd, hRgn, true);
        if (!ok) {
          try { DeleteObject(hRgn); } catch {}
        }
      }
    }
    return {
      styleHex: '0x' + s1.toString(16),
      exStyleHex: '0x' + ex1.toString(16),
      clipY,
    };
  } catch {
    return null;
  }
}

module.exports = { getAntigravityWindowState, detectComposerBox, getInputButtonState, enforceFramelessPopupStyle };

if (require.main === module) {
  if (process.argv.includes('--test-composer')) {
    const win = getAntigravityWindowState(process.pid);
    const t0 = Date.now();
    const comp = win.found && win.rect ? detectComposerBox(win.rect) : { detected: false };
    console.log(JSON.stringify({ elapsedMs: Date.now() - t0, window: win, composer: comp }, null, 2));
  } else if (process.argv.includes('--test')) {
    console.log(JSON.stringify(getAntigravityWindowState(process.pid), null, 2));
  }
}
