#!/usr/bin/env node
/**
 * Antigravity lifecycle hook bridge for Gemini Cat Pet.
 * Reads hook payload from stdin, updates shared state.json atomically,
 * pushes best-effort to local floating overlay HTTP endpoint, and emits
 * strict protojson-compatible stdout so host execution is never disrupted.
 */

import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const PLUGIN_ROOT = path.resolve(import.meta.dirname, '..');

function resolveDataDir() {
  if (process.env.PLUGIN_DATA && process.env.PLUGIN_DATA.trim()) {
    return process.env.PLUGIN_DATA.trim();
  }
  const saved = path.join(PLUGIN_ROOT, '.runtime', 'data-dir.txt');
  try {
    const val = fs.readFileSync(saved, 'utf8').trim();
    if (val) return val;
  } catch {
    // ignore
  }
  return path.join(PLUGIN_ROOT, '.runtime');
}

function readStdin(maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve) => {
    const chunks = [];
    let total = 0;
    const timer = setTimeout(() => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    }, 600);
    process.stdin.on('data', (chunk) => {
      if (total < maxBytes) {
        chunks.push(chunk);
        total += chunk.length;
      }
    });
    process.stdin.on('end', () => {
      clearTimeout(timer);
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    process.stdin.on('error', () => {
      clearTimeout(timer);
      resolve('');
    });
  });
}

const DONE_LINES = [
  '全都搞定啦！点我收起，回来看看成果吧 🎉',
  '大功告成✨ 这边全部弄好啦，等你验收~',
  '任务全部完成！快回来看看效果吧 🎉',
  '收工啦！点一下我，去验收成果吧 ✦',
];

const CHOICE_LINES = [
  '有选项等你拿主意呢！快回 Antigravity 选一下 🔔',
  '卡在选择题啦~ 回去帮我选一个方案吧 👆',
  '这边等你挑一下选项哦，点我先收起 ✦',
];

const APPROVAL_LINES = [
  '需要你点一下「允许」才能继续干活哦 🔔',
  'Antigravity 在等你确认放行呢，快去看看吧 👆',
  '这一步要你确认同意后才能继续哦 🔔',
];

function shortFile(args) {
  const raw = args?.Path || args?.path || args?.TargetFile || args?.file || '';
  if (!raw || typeof raw !== 'string') return '';
  const base = path.basename(raw);
  if (!base) return '';
  return base.length > 18 ? `${base.slice(0, 15)}…` : base;
}

function isInternalPetTool(toolName) {
  const n = String(toolName || '').toLowerCase();
  return (
    n.includes('open_pet_stage') ||
    n.includes('pet_launch_overlay') ||
    n.includes('pet_stop_overlay') ||
    n.includes('pet_react') ||
    n.includes('app_get_') ||
    n.includes('app_update_')
  );
}

function mapToolBubble(toolName, args = {}) {
  const n = String(toolName || '').toLowerCase();
  if (n.includes('run_command')) {
    const cmd = String(args?.CommandLine || args?.command || '').toLowerCase();
    if (/(pytest|vitest|\bjest\b|\btest\b|go test|cargo test)/.test(cmd)) return '正在跑测试，等结果中…';
    if (/(npm |pnpm |yarn |build|tsc|vite|webpack|esbuild)/.test(cmd)) return '构建打包处理中…';
    if (/\bgit\b/.test(cmd)) return '处理 Git 操作中…';
    return '跑终端命令中…';
  }
  if (n.includes('edit_file') || n.includes('write_file') || n.includes('replace')) {
    const fn = shortFile(args);
    return fn ? `正在改 ${fn}~` : '正在写代码~';
  }
  if (n.includes('read_file')) {
    const fn = shortFile(args);
    return fn ? `看看 ${fn} 里写了啥~` : '翻看代码中…';
  }
  if (n.includes('grep') || n.includes('find_by_name') || n.includes('list_dir')) return '翻找相关文件里…';
  if (n.includes('search_web')) return '上网查点资料回来~';
  if (n.includes('invoke_subagent') || n.includes('send_message')) return '喊小伙伴并行干活啦~';
  if (n.includes('ask_question')) return '这边等你选一下哦 ✦';
  if (n.includes('exit_plan_mode')) return '方案理清啦，准备动手~';
  return '调用工具处理中…';
}

function mapEvent(payload) {
  const event = String(payload?.hookEventName || '');
  const now = Date.now();
  const conversationId = typeof payload?.conversationId === 'string' ? payload.conversationId : '';

  if (event === 'SessionStart') {
    return {
      mood: 'greeting',
      activity: 'session_start',
      bubble: '新对话开启，一起加油呀 ✦',
      toolName: '',
      ts: now,
      conversationId,
      event,
    };
  }
  if (event === 'PreInvocation') {
    const invNum = Number(payload?.invocationNum || 0);
    return {
      mood: 'thinking',
      activity: 'thinking',
      bubble: invNum === 0 ? '收到啦，正在琢磨思路…' : '结合结果再梳理一下…',
      toolName: '',
      ts: now,
      conversationId,
      event,
    };
  }
  if (event === 'PreToolUse') {
    const toolName = String(payload?.toolCall?.name || '');
    const toolCallId = String(payload?.toolCall?.id || '');
    const args = payload?.toolCall?.args || {};
    if (isInternalPetTool(toolName)) return null;
    const lower = toolName.toLowerCase();

    // Immediate user-choice alert
    if (lower.includes('ask_question')) {
      const idx = Math.floor(now / 1000) % CHOICE_LINES.length;
      return {
        mood: 'attention',
        action: 'need_user_action',
        subKind: 'choice',
        activity: 'need_choice',
        bubble: CHOICE_LINES[idx],
        toolName,
        toolCallId,
        pulse: true,
        ts: now,
        conversationId,
        event,
      };
    }

    // Immediate user-approval alert for feedback-gated artifacts
    if ((lower.includes('write_file') || lower.includes('edit_file')) && Boolean(args?.ArtifactMetadata?.RequestFeedback)) {
      const idx = Math.floor(now / 1000) % APPROVAL_LINES.length;
      return {
        mood: 'attention',
        action: 'need_user_action',
        subKind: 'approval',
        activity: 'need_approval',
        bubble: APPROVAL_LINES[idx],
        toolName,
        toolCallId,
        pulse: true,
        ts: now,
        conversationId,
        event,
      };
    }

    return {
      mood: 'working',
      activity: toolName || 'tool',
      bubble: mapToolBubble(toolName, args),
      toolName,
      toolCallId,
      ts: now,
      conversationId,
      event,
    };
  }
  if (event === 'PostToolUse') {
    const toolName = String(payload?.toolCall?.name || '');
    const toolCallId = String(payload?.toolCall?.id || '');
    if (isInternalPetTool(toolName)) return null;
    const hasErr = Boolean(payload?.error && String(payload.error).trim());
    if (hasErr) {
      return {
        mood: 'error',
        activity: 'tool_error',
        bubble: '哎呀，刚才工具报错了，排查中…',
        toolName,
        toolCallId,
        hasError: true,
        ts: now,
        conversationId,
        event,
      };
    }
    return {
      mood: 'tool_done',
      activity: 'tool_done',
      bubble: '',
      toolName,
      toolCallId,
      hasError: false,
      ts: now,
      conversationId,
      event,
    };
  }
  if (event === 'Stop') {
    if (payload?.fullyIdle === false || payload?.continuationActive === true) {
      return null;
    }
    const reason = String(payload?.terminationReason || '');
    if (reason === 'ERROR') {
      return {
        mood: 'error',
        activity: 'error',
        bubble: '哎呀，中途卡住了，回来看看吧',
        toolName: '',
        ts: now,
        conversationId,
        event,
      };
    }
    if (reason === 'USER_CANCELED') {
      return {
        mood: 'idle',
        activity: 'canceled',
        bubble: '好哒，先停下来歇会儿~',
        toolName: '',
        ts: now,
        conversationId,
        event,
      };
    }
    if (reason !== '' && reason !== 'NO_TOOL_CALL' && reason !== 'MODEL_FINISHED') {
      return null;
    }
    const idx = Math.floor(now / 1000) % DONE_LINES.length;
    return {
      mood: 'done',
      action: 'task_complete',
      activity: 'done',
      bubble: DONE_LINES[idx],
      toolName: '',
      pulse: true,
      ts: now,
      conversationId,
      event,
    };
  }
  return null;
}

function writeStateAtomic(dataDir, state) {
  fs.mkdirSync(dataDir, { recursive: true });
  const target = path.join(dataDir, 'state.json');
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, target);
}

function pushToOverlay(dataDir, state) {
  return new Promise((resolve) => {
    let info;
    try {
      const overlayFile = path.join(dataDir, 'overlay.json');
      if (!fs.existsSync(overlayFile)) return resolve(false);
      info = JSON.parse(fs.readFileSync(overlayFile, 'utf8'));
    } catch {
      return resolve(false);
    }
    const port = Number(info?.port);
    const token = String(info?.token || '');
    if (!Number.isInteger(port) || port <= 0 || port > 65535 || !token) {
      return resolve(false);
    }
    const body = Buffer.from(JSON.stringify(state), 'utf8');
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/event',
        method: 'POST',
        timeout: 150,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': body.length,
          'x-pet-token': token,
        },
      },
      (res) => {
        res.resume();
        resolve(res.statusCode >= 200 && res.statusCode < 300);
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
    req.on('error', () => resolve(false));
    req.write(body);
    req.end();
  });
}

async function main() {
  let eventName = '';
  try {
    const raw = await readStdin();
    const payload = raw.trim() ? JSON.parse(raw) : {};
    eventName = String(payload?.hookEventName || '');
    const state = mapEvent(payload);
    if (state) {
      const dataDir = resolveDataDir();
      writeStateAtomic(dataDir, state);
      // Mirror to fallback plugin runtime dir if PLUGIN_DATA differs, so standalone launcher always finds it
      const fallbackDir = path.join(PLUGIN_ROOT, '.runtime');
      if (path.resolve(dataDir) !== path.resolve(fallbackDir)) {
        try {
          writeStateAtomic(fallbackDir, state);
        } catch {
          // ignore
        }
      }
      const pushed = await pushToOverlay(dataDir, state);
      if (!pushed && path.resolve(dataDir) !== path.resolve(fallbackDir)) {
        await pushToOverlay(fallbackDir, state);
      }
    }
  } catch {
    // Always fail open cleanly
  }

  if (eventName === 'PreToolUse') {
    process.stdout.write('{"decision":"allow"}\n');
  } else {
    process.stdout.write('{}\n');
  }
}

void main();
