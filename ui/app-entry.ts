import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { Live2DPetEngine } from '../engine/live2d-pet-engine.js';

const app = new App({ name: 'Gemini Cat Pet', version: '3.0.0' }, {});

const statusTextEl = document.getElementById('status-text') as HTMLSpanElement;
const stageOverlayEl = document.getElementById('stage-overlay') as HTMLDivElement | null;
const stageOverlayTextEl = document.getElementById('stage-overlay-text') as HTMLSpanElement | null;
const stageRetryBtn = document.getElementById('stage-retry') as HTMLButtonElement | null;
const bubbleEl = document.getElementById('bubble') as HTMLDivElement;
const glCanvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
const fxCanvas = document.getElementById('fx-canvas') as HTMLCanvasElement;
const overlayBtn = document.getElementById('btn-overlay') as HTMLButtonElement;
const robotBtn = document.getElementById('btn-robot') as HTMLButtonElement;
const globalBtn = document.getElementById('btn-global') as HTMLButtonElement | null;
const hideBtn = document.getElementById('btn-hide') as HTMLButtonElement | null;
const autoBtn = document.getElementById('btn-auto') as HTMLButtonElement;
const popDoneBtn = document.getElementById('btn-pop-done') as HTMLButtonElement | null;
const refreshBtn = document.getElementById('btn-refresh') as HTMLButtonElement | null;
const stageEl = document.getElementById('stage') as HTMLDivElement;

let engine: Live2DPetEngine | null = null;
let loadedRigVersion = 0;
let reloadingRig = false;
let syncingState = false;
let rigCheckCounter = 0;
let overlayRunning = false;
let showRobot = true;
let followAntigravity = false;
let autoDetectComposer = false;
let popOutOnDone = true;
let hidden = true;
let lastStateTs = 0;
let bubbleTimer: number | undefined;
let pollTimer: number | undefined;

function setStatus(msg: string, isError = false) {
  statusTextEl.textContent = msg;
  statusTextEl.title = msg;
  if (stageOverlayEl && stageOverlayTextEl) {
    if (engine) {
      stageOverlayEl.classList.add('hidden');
      stageOverlayEl.classList.remove('error');
    } else {
      stageOverlayEl.classList.remove('hidden');
      stageOverlayEl.classList.toggle('error', isError);
      stageOverlayTextEl.textContent = msg;
    }
  }
}

function showBubble(text: string, autoHideMs = 4200, variant = 'normal') {
  bubbleEl.classList.remove('variant-done', 'variant-thinking', 'variant-working', 'variant-error', 'variant-attention');
  if (bubbleTimer) {
    window.clearTimeout(bubbleTimer);
    bubbleTimer = undefined;
  }
  if (!text) {
    bubbleEl.classList.remove('visible');
    return;
  }
  if (variant && variant !== 'normal') bubbleEl.classList.add(`variant-${variant}`);
  bubbleEl.textContent = text;
  bubbleEl.classList.add('visible');
  if (autoHideMs > 0) {
    bubbleTimer = window.setTimeout(() => {
      bubbleEl.classList.remove('visible', 'variant-done', 'variant-thinking', 'variant-working', 'variant-error', 'variant-attention');
      bubbleTimer = undefined;
    }, autoHideMs);
  }
}

function setOverlayUI(running: boolean) {
  overlayRunning = running;
  overlayBtn.textContent = running ? '关闭全窗口桌宠' : '启动全窗口桌宠';
  overlayBtn.classList.toggle('primary', !running);
}

function setActivePoseBtn(pose: string) {
  document.querySelectorAll<HTMLButtonElement>('[data-pose],[data-action]').forEach((b) => {
    b.classList.toggle('active', (b.dataset.pose || b.dataset.action) === pose);
  });
}

function applyToolPayload(data: any) {
  if (!data || typeof data !== 'object') return;
  if (typeof data.action === 'string') {
    engine?.startPlayAction(data.action, data.bubble || '');
  } else if (typeof data.pose === 'string') {
    setActivePoseBtn(data.pose);
    engine?.triggerPose(data.pose, data.bubble || '');
  }
  if (data.mood || data.bubble) {
    engine?.setAgentState({ mood: data.mood || 'idle', bubble: data.bubble || '', ts: Date.now(), pulse: true });
  }
}

app.ontoolinput = ({ arguments: args }) => applyToolPayload(args);
app.ontoolresult = (result: any) => applyToolPayload(result?.structuredContent);
app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function loadEngineWithRig(rig: any, bubbleText = '') {
  if (reloadingRig || !rig) return;
  reloadingRig = true;
  const prev = engine;
  prev?.stop();
  let nextEngine: Live2DPetEngine | null = null;
  try {
    nextEngine = new Live2DPetEngine(glCanvas, fxCanvas, {
      rig,
      format: 'webp',
      mode: 'stage',
      prefer2D: true,
      showRobot,
      maxConcurrentLoads: 4,
      autoStart: false,
      onLoadProgress: (done: number, total: number) => {
        setStatus(`加载 18 帧纯手绘立绘 (${done}/${total})…`);
      },
      resolveAsset: async (filename: string) => {
        let lastErr: any = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const assetRes: any = await app.callServerTool({
              name: 'app_get_asset',
              arguments: { file: filename },
            });
            if (assetRes?.isError) {
              throw new Error(`Asset RPC error: ${filename}`);
            }
            const url = assetRes?.structuredContent?.dataUrl;
            if (!url) throw new Error(`Missing asset: ${filename}`);
            return url;
          } catch (err) {
            lastErr = err;
            if (attempt === 0) await new Promise((r) => window.setTimeout(r, 120));
          }
        }
        throw lastErr || new Error(`Failed asset: ${filename}`);
      },
      onBubble: ({ text, ms, variant }: { text: string; ms: number; variant?: string }) => showBubble(text, ms, variant),
    });
    await nextEngine.load();
    prev?.destroy();
    engine = nextEngine;
    nextEngine.resize();
    nextEngine.start();
    loadedRigVersion = Number(rig.version || 0);
    setStatus(`就绪 v${loadedRigVersion} ✦ 纯手绘 2D 舞台`);
    if (bubbleText) showBubble(bubbleText, 3200);
  } catch (err) {
    nextEngine?.destroy();
    if (prev && prev === engine) prev.start();
    throw err;
  } finally {
    reloadingRig = false;
  }
}

async function forceReloadRig(bubbleText = '高清原画立绘已刷新 ✦') {
  if (reloadingRig) return;
  if (refreshBtn) refreshBtn.disabled = true;
  setStatus('刷新高清立绘中…');
  try {
    const rigRes: any = await app.callServerTool({ name: 'app_get_rig', arguments: {} });
    const rig = rigRes?.structuredContent?.rig;
    if (!rig) {
      setStatus('加载 rig.json 失败', true);
      return;
    }
    await loadEngineWithRig(rig, bubbleText);
  } catch (err: any) {
    setStatus(`刷新失败: ${err?.message || err}`, true);
  } finally {
    if (refreshBtn) refreshBtn.disabled = false;
  }
}

async function init() {
  await app.connect();
  const ctx = app.getHostContext();
  if (ctx?.theme) applyDocumentTheme(ctx.theme);
  if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);

  // Register ALL UI listeners & polling BEFORE loading assets so 刷新立绘 works even if initial load fails!
  new ResizeObserver(() => engine?.resize()).observe(stageEl);

  window.addEventListener('pointermove', (ev) => {
    const r = stageEl.getBoundingClientRect();
    const px = ev.clientX - r.left;
    const py = ev.clientY - r.top;
    engine?.setCursor(px, py);
    engine?.handleHoverMove(px, py);
  });

  stageEl.addEventListener('click', (ev) => {
    const r = stageEl.getBoundingClientRect();
    engine?.handleClick(ev.clientX - r.left, ev.clientY - r.top);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-pose]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pose = btn.dataset.pose || 'idle';
      const label = btn.dataset.label || '';
      setActivePoseBtn(pose);
      engine?.triggerPose(pose, label);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const action = btn.dataset.action || 'wink_greet';
      const label = btn.dataset.label || '';
      setActivePoseBtn(action);
      engine?.startPlayAction(action, label);
      if (overlayRunning && !['akimbo', 'wave', 'talk_demo', 'task_complete'].includes(action)) {
        void app.callServerTool({ name: 'pet_react', arguments: { action, bubble: label } });
      }
    });
  });

  robotBtn.addEventListener('click', () => {
    showRobot = !showRobot;
    robotBtn.classList.toggle('active', showRobot);
    engine?.setShowRobot(showRobot);
    void app.callServerTool({ name: 'app_update_prefs', arguments: { showRobot } });
  });

  autoBtn.addEventListener('click', () => {
    autoDetectComposer = !autoDetectComposer;
    autoBtn.classList.toggle('active', autoDetectComposer);
    void app.callServerTool({ name: 'app_update_prefs', arguments: { autoDetectComposer } });
    showBubble(autoDetectComposer ? '已开启打字框自动追踪 ✦' : '已暂停自动追踪', 2200);
  });

  const syncModeBtns = () => {
    globalBtn?.classList.toggle('active', !followAntigravity);
    autoBtn.classList.toggle('active', followAntigravity && autoDetectComposer);
    autoBtn.style.display = followAntigravity ? '' : 'none';
    if (hideBtn) {
      hideBtn.textContent = hidden ? '显示桌宠' : '隐藏待命';
      hideBtn.classList.toggle('active', !hidden);
    }
    popDoneBtn?.classList.toggle('active', popOutOnDone);
  };

  globalBtn?.addEventListener('click', () => {
    followAntigravity = !followAntigravity;
    autoDetectComposer = followAntigravity;
    syncModeBtns();
    void app.callServerTool({ name: 'app_update_prefs', arguments: { followAntigravity, autoDetectComposer } });
    showBubble(followAntigravity ? '已切到跟随 Antigravity 模式' : '已切到全局独立运行（不冲突）✦', 2400);
  });

  hideBtn?.addEventListener('click', () => {
    hidden = !hidden;
    syncModeBtns();
    void app.callServerTool({ name: 'app_update_prefs', arguments: { hidden } });
    showBubble(hidden ? '桌宠已隐藏待命~' : '桌宠已显示出来啦 ✦', 2200);
  });

  popDoneBtn?.addEventListener('click', () => {
    popOutOnDone = !popOutOnDone;
    hidden = popOutOnDone;
    syncModeBtns();
    void app.callServerTool({ name: 'app_update_prefs', arguments: { popOutOnDone, hidden } });
    showBubble(
      popOutOnDone ? '已设为默认隐藏，完成任务会自动跳出提醒哦 🎉' : '已取消默认隐藏并显示桌宠',
      2600
    );
  });
  syncModeBtns();

  refreshBtn?.addEventListener('click', () => {
    void forceReloadRig();
  });

  stageRetryBtn?.addEventListener('click', () => {
    void forceReloadRig();
  });

  window.addEventListener('error', (ev) => {
    if (!engine) setStatus(`运行错误: ${ev.message || 'unknown'}`, true);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    if (!engine) setStatus(`异步错误: ${String((ev as any).reason?.message || (ev as any).reason || 'unknown')}`, true);
  });

  overlayBtn.addEventListener('click', async () => {
    overlayBtn.disabled = true;
    try {
      if (overlayRunning) {
        await app.callServerTool({ name: 'pet_stop_overlay', arguments: {} });
        setOverlayUI(false);
        showBubble('浮窗先躲起来啦~', 2200);
      } else {
        const res: any = await app.callServerTool({ name: 'pet_launch_overlay', arguments: {} });
        const ok = Boolean(res?.structuredContent?.ok);
        setOverlayUI(ok);
        showBubble(ok ? '已住进整个 Antigravity 啦 ✦' : '启动失败…', 3000);
      }
    } finally {
      overlayBtn.disabled = false;
    }
  });

  const syncState = async () => {
    if (reloadingRig || syncingState) return;
    syncingState = true;
    try {
      const res: any = await app.callServerTool({ name: 'app_get_state', arguments: {} });
      const data = res?.structuredContent;
      if (!data) return;
      if (typeof data.overlayRunning === 'boolean') setOverlayUI(data.overlayRunning);
      if (data.prefs) {
        if (typeof data.prefs.showRobot === 'boolean' && data.prefs.showRobot !== showRobot) {
          showRobot = data.prefs.showRobot;
          robotBtn.classList.toggle('active', showRobot);
          engine?.setShowRobot(showRobot);
        }
        if (typeof data.prefs.followAntigravity === 'boolean') {
          followAntigravity = data.prefs.followAntigravity;
        }
        if (typeof data.prefs.autoDetectComposer === 'boolean') {
          autoDetectComposer = data.prefs.autoDetectComposer;
        }
        if (typeof data.prefs.popOutOnDone === 'boolean') {
          popOutOnDone = data.prefs.popOutOnDone;
        }
        if (typeof data.prefs.hidden === 'boolean') {
          hidden = data.prefs.hidden;
        }
        syncModeBtns();
      }
      const st = data.state;
      if (st && st.ts && st.ts !== lastStateTs) {
        lastStateTs = st.ts;
        engine?.setAgentState(st);
        setStatus(st.bubble || st.mood || '待机中');
      }
      rigCheckCounter += 1;
      if (rigCheckCounter >= 7 && !reloadingRig) {
        rigCheckCounter = 0;
        const rigRes: any = await app.callServerTool({ name: 'app_get_rig', arguments: {} });
        const nextRig = rigRes?.structuredContent?.rig;
        if (nextRig && Number(nextRig.version || 0) !== loadedRigVersion) {
          await loadEngineWithRig(nextRig, '新立绘已自动刷新 ✦');
        }
      }
    } catch {
      // Transient polling errors are ignored
    } finally {
      syncingState = false;
    }
  };

  pollTimer = window.setInterval(() => void syncState(), 600);
  window.addEventListener('beforeunload', () => {
    if (pollTimer) window.clearInterval(pollTimer);
    engine?.destroy();
  });

  await forceReloadRig('我来陪你写代码啦 ✦');
  void syncState();
}

void init().catch((err) => {
  setStatus(`初始化失败: ${err?.message || err}`, true);
});
