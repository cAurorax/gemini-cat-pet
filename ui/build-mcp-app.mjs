import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(path.join(ROOT, 'server', 'package.json'));
const esbuild = require('esbuild');

const result = await esbuild.build({
  entryPoints: [path.join(ROOT, 'ui', 'app-entry.ts')],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  minify: true,
  write: false,
  nodePaths: [path.join(ROOT, 'server', 'node_modules')],
});

const jsCode = result.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Gemini Cat Pet</title>
  <style>
    :root {
      color-scheme: dark light;
      --bg: var(--color-background-primary, #0f1117);
      --surface: var(--color-background-secondary, rgba(24, 28, 38, 0.85));
      --border: var(--color-border-primary, rgba(160, 195, 255, 0.22));
      --text: var(--color-text-primary, #eef2ff);
      --muted: var(--color-text-secondary, #9aa5c4);
      --accent: #7cc4ff;
      --accent2: #c084fc;
      --font: var(--font-sans, "Segoe UI", system-ui, sans-serif);
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%; overflow: hidden;
      background:
        radial-gradient(ellipse at 50% 22%, rgba(124, 196, 255, 0.14), transparent 58%),
        radial-gradient(ellipse at 65% 80%, rgba(192, 132, 252, 0.12), transparent 55%),
        var(--bg);
      color: var(--text); font-family: var(--font); user-select: none;
    }
    .wrap { display: flex; flex-direction: column; width: 100%; height: 100%; }
    .status-pill { display: inline-flex; align-items: center; gap: 6px; max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); font-size: 11px; }
    #btn-refresh { padding: 3px 8px; font-size: 11px; border-radius: 9px; }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: linear-gradient(135deg, var(--accent), var(--accent2)); flex-shrink: 0; }
    #stage { flex: 1; min-height: 220px; position: relative; overflow: hidden; cursor: pointer; }
    #gl-canvas, #fx-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
    #fx-canvas { pointer-events: none; }
    #stage-overlay {
      position: absolute; inset: 0; display: flex; flex-direction: column;
      align-items: center; justify-content: center; gap: 10px; padding: 20px;
      text-align: center; font-size: 13px; color: var(--text); z-index: 8;
      background: radial-gradient(ellipse at 50% 50%, rgba(16, 20, 34, 0.45), transparent 72%);
    }
    #stage-overlay.hidden { display: none; }
    #stage-overlay.error { color: #fed7aa; }
    #bubble {
      position: absolute; top: 48px; left: 50%; transform: translateX(-50%) translateY(6px);
      max-width: 86%; padding: 6px 13px; border-radius: 14px;
      border: 1px solid rgba(136, 206, 255, 0.45); background: rgba(14, 18, 30, 0.88);
      color: #f4f7ff; font-size: 12px; line-height: 1.38; backdrop-filter: blur(12px);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28); opacity: 0; pointer-events: none;
      transition: opacity 0.18s ease, transform 0.18s ease; z-index: 5; text-align: center;
    }
    #bubble.visible { opacity: 1; transform: translateX(-50%) translateY(0); }
    #bubble.variant-thinking { border-color: rgba(192, 132, 252, 0.72); box-shadow: 0 6px 20px rgba(168, 85, 247, 0.30); }
    #bubble.variant-working { border-color: rgba(94, 234, 212, 0.72); box-shadow: 0 6px 20px rgba(45, 212, 191, 0.28); }
    #bubble.variant-error { border-color: rgba(251, 146, 60, 0.82); box-shadow: 0 6px 22px rgba(249, 115, 22, 0.34); }
    #bubble.variant-done {
      font-weight: 600;
      border-color: rgba(253, 224, 71, 0.92);
      background: linear-gradient(135deg, rgba(16, 28, 48, 0.94), rgba(38, 20, 58, 0.94));
      box-shadow: 0 0 18px rgba(94, 234, 212, 0.55), 0 0 28px rgba(253, 224, 71, 0.40);
    }
    #bubble.variant-attention {
      font-weight: 600;
      border-color: rgba(251, 146, 60, 0.95);
      background: linear-gradient(135deg, rgba(48, 22, 18, 0.96), rgba(58, 18, 38, 0.96));
      box-shadow: 0 0 18px rgba(251, 146, 60, 0.62), 0 0 28px rgba(244, 114, 182, 0.45);
    }
    .controls { display: flex; flex-direction: column; gap: 6px; padding: 9px 11px 11px; border-top: 1px solid var(--border); background: var(--surface); backdrop-filter: blur(14px); }
    .row { display: flex; flex-wrap: wrap; gap: 5px; align-items: center; }
    button {
      border: 1px solid var(--border); background: rgba(128, 148, 192, 0.10); color: var(--text);
      border-radius: 10px; padding: 4px 8px; font-size: 11px; cursor: pointer;
      transition: background 0.15s ease, border-color 0.15s ease, transform 0.1s ease;
    }
    button:hover { background: rgba(124, 196, 255, 0.20); border-color: rgba(124, 196, 255, 0.45); }
    button:active { transform: scale(0.96); }
    button.active { background: linear-gradient(135deg, rgba(124, 196, 255, 0.28), rgba(192, 132, 252, 0.28)); border-color: rgba(145, 200, 255, 0.65); }
    button.primary { background: linear-gradient(135deg, rgba(56, 189, 248, 0.35), rgba(168, 85, 247, 0.35)); border-color: rgba(145, 200, 255, 0.72); font-weight: 600; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .grow { flex: 1; }
  </style>
</head>
<body>
  <div class="wrap">
    <div id="stage">
      <canvas id="gl-canvas"></canvas>
      <canvas id="fx-canvas"></canvas>
      <div id="stage-overlay">
        <span id="stage-overlay-text">加载 18 帧纯手绘立绘中…</span>
        <button id="stage-retry" class="primary">重新加载</button>
      </div>
      <div id="bubble"></div>
    </div>
    <div class="controls">
      <div class="row">
        <span class="status-pill"><span class="dot"></span><span id="status-text">连接中…</span></span>
        <button id="btn-refresh" title="重新加载最新立绘">刷新立绘</button>
        <button id="btn-robot" class="active">小机器人</button>
        <button id="btn-global" class="active" title="全局独立运行，不追踪或干扰当前屏幕上的应用">全局运行</button>
        <button id="btn-hide" title="显示或隐藏悬浮桌宠">显示桌宠</button>
        <button id="btn-auto" title="仅在跟随 Antigravity 时自动判断打字框位置">自动追踪打字框</button>
        <button id="btn-pop-done" class="active" title="开启后默认隐藏待命，Antigravity 完成任务会自动跳出提醒，结束后再藏回">默认隐藏·完成跳出 🎉</button>
        <span class="grow"></span>
        <button id="btn-overlay" class="primary">启动全窗口桌宠</button>
      </div>
      <div class="row">
        <button data-pose="idle" class="active" data-label="纯手绘 4 帧眨眼待机中~">待机(眨眼)</button>
        <button data-action="akimbo" data-label="哼哼，交给我吧 ✦">得意</button>
        <button data-action="wave" data-label="嗨~ 我一直在旁边陪着你呢 ✦">比耶挥手</button>
        <button data-pose="idle_wink" data-label="Wink 卖萌 ✦">Wink</button>
        <button data-pose="idle_smile" data-label="嘿嘿，笑眯眯~">笑眯眯</button>
        <button data-pose="idle_shy" data-label="唔…害羞了 >//<">害羞</button>
        <button data-pose="happy" data-label="好耶！星星眼！">星星眼</button>
        <button data-pose="walk" data-label="哒哒哒~ 散步中">走路</button>
        <button data-action="talk_demo" data-label="哼哼，你看我的嘴型和眼睛都在实时跟着动呢 ✦">说话</button>
      </div>
      <div class="row">
        <button data-pose="sit_smile" data-label="摇晃小脚脚~">坐笑</button>
        <button data-pose="perch" data-label="趴好陪你写代码~">趴边</button>
        <button data-pose="sleep" data-label="呼呼…打个盹">趴睡</button>
        <button data-pose="grabbed" data-label="呜哇！被拎起来啦 >_<">惊慌</button>
        <button data-pose="cling" data-label="贴边偷看你 ✦">贴边</button>
        <span class="grow"></span>
        <button data-action="task_complete" data-label="全都搞定啦！点我收起，回来看看成果吧 🎉">完成提醒 🎉</button>
        <button data-action="need_user_action" data-label="需要你点一下「允许」才能继续干活哦 🔔">等待确认 🔔</button>
        <button data-action="chase_star" data-label="诶！有小星星！">追星星</button>
        <button data-action="play_yarn" data-label="毛线球别跑~">拍毛线球</button>
        <button data-action="play_robot" data-label="小机陪我玩嘛~">逗小机</button>
        <button data-action="stretch" data-label="呼啊~ 伸个懒腰">伸懒腰</button>
        <button data-action="hop_dance" data-label="啦啦啦~ ♪">开心跳</button>
      </div>
    </div>
  </div>
  <script>${jsCode}</script>
</body>
</html>
`;

const outPath = path.join(ROOT, 'ui', 'dist', 'app.html');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, html, 'utf8');
console.log(`Built ${outPath} (${Buffer.byteLength(html, 'utf8')} bytes)`);
