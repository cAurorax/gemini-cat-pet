#!/usr/bin/env node
/**
 * Antigravity MCP Server & MCP App host for Gemini Cat Pet v3.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const PLUGIN_ROOT = path.resolve(import.meta.dirname, '..');
const RIG_DIR = path.join(PLUGIN_ROOT, 'assets', 'rig');
const APP_HTML_PATH = path.join(PLUGIN_ROOT, 'ui', 'dist', 'app.html');
const APP_URI = 'ui://gemini-cat-pet/app.html';

function parseDataDirArg() {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--data-dir' && args[i + 1]) return path.resolve(args[i + 1]);
    if (args[i].startsWith('--data-dir=')) return path.resolve(args[i].slice('--data-dir='.length));
  }
  return path.join(PLUGIN_ROOT, '.runtime');
}

const DATA_DIR = parseDataDirArg();
const RUNTIME_DIR = path.join(PLUGIN_ROOT, '.runtime');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(RUNTIME_DIR, { recursive: true });
try { fs.writeFileSync(path.join(RUNTIME_DIR, 'data-dir.txt'), DATA_DIR, 'utf8'); } catch {}

function readJsonSafe(filePath, fallback) {
  try { return fs.existsSync(filePath) ? JSON.parse(fs.readFileSync(filePath, 'utf8')) : fallback; }
  catch { return fallback; }
}

function writeJsonAtomic(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, filePath);
}

const getPrefsPath = () => path.join(DATA_DIR, 'prefs.json');
const getStatePath = () => path.join(DATA_DIR, 'state.json');
const getOverlayPath = () => path.join(DATA_DIR, 'overlay.json');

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

const readPrefs = () => ({ ...DEFAULT_PREFS, ...readJsonSafe(getPrefsPath(), {}) });

function overlayRequest(method, reqPath, bodyObj = null, timeoutMs = 600) {
  return new Promise((resolve) => {
    const info = readJsonSafe(getOverlayPath(), null);
    const port = Number(info?.port);
    const token = String(info?.token || '');
    if (!Number.isInteger(port) || port <= 0 || port > 65535 || !token) return resolve({ ok: false, error: 'not_running' });
    const body = bodyObj ? Buffer.from(JSON.stringify(bodyObj), 'utf8') : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        timeout: timeoutMs,
        headers: {
          'x-pet-token': token,
          ...(body ? { 'Content-Type': 'application/json', 'Content-Length': body.length } : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          try { resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: text ? JSON.parse(text) : {} }); }
          catch { resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: text }); }
        });
      }
    );
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: 'timeout' }); });
    req.on('error', () => resolve({ ok: false, error: 'unreachable' }));
    if (body) req.write(body);
    req.end();
  });
}

const isOverlayAlive = async () => Boolean((await overlayRequest('GET', '/health', null, 350)).ok);

const server = new McpServer(
  { name: 'gemini-cat-pet', version: '3.0.0' },
  { capabilities: { tools: {}, resources: {} } }
);

server.resource(
  'pet_app_html',
  APP_URI,
  { mimeType: 'text/html;profile=mcp-app', description: 'Gemini Cat Pet v3 interactive WebGL2 chibi stage' },
  async () => ({
    contents: [{
      uri: APP_URI,
      mimeType: 'text/html;profile=mcp-app',
      text: fs.existsSync(APP_HTML_PATH) ? fs.readFileSync(APP_HTML_PATH, 'utf8') : '<!doctype html><html><body>UI not built.</body></html>',
      _meta: { ui: { prefersBorder: false } },
    }],
  })
);

const POSE_ENUM = z.enum([
  'idle', 'walk', 'sit', 'perch', 'grabbed', 'cling', 'sleep', 'happy',
  'idle_smile', 'idle_wink', 'idle_shy', 'sit_smile', 'perch_happy',
  'akimbo', 'wave',
]);
const ACTION_ENUM = z.enum([
  'chase_star', 'play_yarn', 'play_robot', 'stretch', 'hop_dance',
  'wink_greet', 'sit_swing', 'perch_watch', 'wall_peek', 'nap',
  'akimbo', 'wave', 'talk_demo', 'task_complete', 'need_user_action',
]);
const MODE_ENUM = z.enum(['roam', 'composer', 'right-edge', 'left-edge']);

server.registerTool(
  'open_pet_stage',
  {
    title: 'Gemini Cat Pet',
    description: 'Open the interactive WebGL2 Q-version Gemini Catgirl stage in the Antigravity side pane or sidebar.',
    inputSchema: {
      mood: z.enum(['idle', 'thinking', 'working', 'happy', 'done', 'attention', 'shy', 'error', 'greeting']).optional(),
      pose: POSE_ENUM.optional(),
      action: ACTION_ENUM.optional(),
      bubble: z.string().max(120).optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Gemini Cat Pet', hideFloatingComposer: true },
          { type: 'global', title: 'Gemini Cat Pet' },
        ],
      },
    },
  },
  async (args) => {
    const state = { mood: args?.mood || 'happy', bubble: args?.bubble || '来陪你一起干活啦 ✦', activity: 'manual', ts: Date.now() };
    if (args?.mood || args?.bubble || args?.action) {
      writeJsonAtomic(getStatePath(), state);
      void overlayRequest('POST', '/event', { ...state, pose: args?.pose, action: args?.action });
    }
    const overlayRunning = await isOverlayAlive();
    return {
      content: [{ type: 'text', text: `Gemini Cat Pet v3 stage ready (overlayRunning=${overlayRunning}).` }],
      structuredContent: { mood: state.mood, pose: args?.pose || 'idle', action: args?.action, bubble: args?.bubble || '', overlayRunning },
    };
  }
);

server.registerTool(
  'pet_react',
  {
    title: 'Make Gemini Cat Pet react or play',
    description: 'Trigger an expression, chibi pose, autonomous play action (chase_star, play_yarn, play_robot, stretch, hop_dance, wink_greet), or short speech bubble.',
    inputSchema: {
      mood: z.enum(['idle', 'thinking', 'working', 'happy', 'done', 'attention', 'shy', 'error', 'greeting']).optional(),
      pose: POSE_ENUM.optional(),
      action: ACTION_ENUM.optional(),
      bubble: z.string().max(120).optional(),
    },
  },
  async (args) => {
    const state = { mood: args?.mood || 'happy', pose: args?.pose, action: args?.action, bubble: args?.bubble || '', activity: 'agent_react', pulse: true, ts: Date.now() };
    writeJsonAtomic(getStatePath(), state);
    if (path.resolve(DATA_DIR) !== path.resolve(RUNTIME_DIR)) {
      try { writeJsonAtomic(path.join(RUNTIME_DIR, 'state.json'), state); } catch {}
    }
    const pushed = await overlayRequest('POST', '/event', state);
    return {
      content: [{ type: 'text', text: `Pet updated: mood=${state.mood}, action=${state.action || ''}, overlayPushed=${pushed.ok}` }],
      structuredContent: { ok: true, state, overlayPushed: pushed.ok },
    };
  }
);

server.registerTool(
  'pet_launch_overlay',
  {
    title: 'Launch full-window Gemini Cat Pet',
    description: 'Start the full-Antigravity-window transparent interactive chibi Shimeji overlay with automatic composer box detection.',
    inputSchema: { anchor: MODE_ENUM.optional() },
  },
  async (args) => {
    if (args?.anchor) writeJsonAtomic(getPrefsPath(), { ...readPrefs(), behaviorMode: args.anchor });
    if (await isOverlayAlive()) {
      if (args?.anchor) await overlayRequest('POST', '/prefs', { behaviorMode: args.anchor });
      return { content: [{ type: 'text', text: 'Gemini Cat Pet v3 overlay is already running.' }], structuredContent: { ok: true, alreadyRunning: true } };
    }
    const electronExe = path.join(PLUGIN_ROOT, 'overlay', 'node_modules', 'electron', 'dist', 'electron.exe');
    const overlayDir = path.join(PLUGIN_ROOT, 'overlay');
    if (!fs.existsSync(electronExe)) {
      return { content: [{ type: 'text', text: `Electron missing: ${electronExe}` }], structuredContent: { ok: false }, isError: true };
    }
    const spawnArgs = [overlayDir, `--data-dir=${DATA_DIR}`];
    if (args?.anchor) spawnArgs.push(`--anchor=${args.anchor}`);
    const child = spawn(electronExe, spawnArgs, { cwd: overlayDir, detached: true, windowsHide: true, stdio: 'ignore' });
    child.unref();
    let ready = false;
    for (let i = 0; i < 24; i++) {
      await new Promise((r) => setTimeout(r, 250));
      if (await isOverlayAlive()) { ready = true; break; }
    }
    return { content: [{ type: 'text', text: ready ? 'Gemini Cat Pet v3 overlay launched!' : 'Overlay starting...' }], structuredContent: { ok: ready, pid: child.pid } };
  }
);

server.registerTool(
  'pet_stop_overlay',
  { title: 'Stop full-window Gemini Cat Pet', description: 'Cleanly close the floating Gemini Cat Pet overlay.', inputSchema: {} },
  async () => {
    const res = await overlayRequest('POST', '/shutdown', null, 800);
    if (!res.ok) {
      const info = readJsonSafe(getOverlayPath(), null);
      if (info?.pid) try { process.kill(Number(info.pid)); } catch {}
    }
    try { fs.unlinkSync(getOverlayPath()); } catch {}
    return { content: [{ type: 'text', text: 'Gemini Cat Pet overlay stopped.' }], structuredContent: { ok: true } };
  }
);

const APP_ONLY = { ui: { visibility: ['app'] } };

server.registerTool('app_get_state', { title: 'App get state', description: 'Return live pet state, prefs, and overlay status.', inputSchema: {}, _meta: APP_ONLY }, async () => {
  const state = readJsonSafe(getStatePath(), { mood: 'idle', bubble: '', ts: 0 });
  const prefs = readPrefs();
  const overlayRunning = await isOverlayAlive();
  return { content: [{ type: 'text', text: JSON.stringify({ overlayRunning }) }], structuredContent: { state, prefs, overlayRunning } };
});

server.registerTool('app_get_rig', { title: 'App get rig', description: 'Return rig.json manifest.', inputSchema: {}, _meta: APP_ONLY }, async () => {
  const rig = readJsonSafe(path.join(RIG_DIR, 'rig.json'), null);
  return { content: [{ type: 'text', text: rig ? `rig v${rig.version}` : 'missing' }], structuredContent: { rig } };
});

server.registerTool('app_get_asset', {
  title: 'App get asset', description: 'Return validated rig asset as data URL.',
  inputSchema: { file: z.string().regex(/^[a-z0-9_-]+\.(webp|png)$/) }, _meta: APP_ONLY,
}, async ({ file }) => {
  const full = path.join(RIG_DIR, file);
  if (!fs.existsSync(full)) return { content: [{ type: 'text', text: 'missing' }], structuredContent: { ok: false }, isError: true };
  const mime = path.extname(file).toLowerCase() === '.webp' ? 'image/webp' : 'image/png';
  const dataUrl = `data:${mime};base64,${fs.readFileSync(full).toString('base64')}`;
  return { content: [{ type: 'text', text: `${file} (${dataUrl.length})` }], structuredContent: { ok: true, file, dataUrl } };
});

server.registerTool('app_update_prefs', {
  title: 'App update prefs', description: 'Persist pet prefs and push to running overlay.',
  inputSchema: {
    behaviorMode: MODE_ENUM.optional(),
    petSize: z.number().min(72).max(200).optional(),
    showRobot: z.boolean().optional(),
    autoDetectComposer: z.boolean().optional(),
    popOutOnDone: z.boolean().optional(),
    hidden: z.boolean().optional(),
    followAntigravity: z.boolean().optional(),
    clickThroughLocked: z.boolean().optional(),
    composerTopFromBottom: z.number().min(40).max(480).optional(),
  },
  _meta: APP_ONLY,
}, async (patch) => {
  const next = { ...readPrefs(), ...patch };
  writeJsonAtomic(getPrefsPath(), next);
  void overlayRequest('POST', '/prefs', patch);
  return { content: [{ type: 'text', text: 'Preferences updated.' }], structuredContent: { ok: true, prefs: next } };
});

const transport = new StdioServerTransport();
await server.connect(transport);
