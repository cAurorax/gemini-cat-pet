/**
 * Gemini Cat Pet v7 — Hybrid 60fps WebGL2 Layered Live2D Skeletal + Hand-Drawn Sprite Engine.
 *
 * - Regular/interactive states (idle, walk, akimbo, wave, wink_greet, idle_smile, idle_shy,
 *   happy, hop_dance, play_robot, chase_star, play_yarn, stretch, talk_demo) run on the
 *   true 60fps layered Live2D skeleton (`Live2DSkeletonRenderer`):
 *     * Mouse-tracking heterochromia irises + organic micro-saccades
 *     * Continuous cosine eyelid blinking with real hand-drawn upper eyelashes (behind sharp bangs!)
 *     * Automatic speech-bubble lip-sync (`mouth_smile` <-> `mouth_open`)
 *     * 2.5D head parallax, independent cat-ear twitch springs, head-top kitten lag
 *     * Real alternating walking stride & arm counter-swing + proud 叉腰 + waving hand!
 * - Extreme perspective poses (perch, sleep, cling, grabbed, fall, sit, sit_smile) seamlessly
 *   render the crisp 512x512 pure hand-drawn full-body sprites.
 */

import { Live2DSkeletonRenderer } from './live2d-skeleton-renderer.js';

class Spring1D {
  constructor(stiffness = 180, damping = 16, initial = 0) {
    this.k = stiffness;
    this.c = damping;
    this.x = initial;
    this.v = 0;
  }
  step(target, dt) {
    const f = (target - this.x) * this.k - this.v * this.c;
    this.v += f * dt;
    this.x += this.v * dt;
    return this.x;
  }
  impulse(dv) {
    this.v += dv;
  }
}

const VERT_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_uv;

uniform vec2 u_viewport;
uniform vec2 u_centerPx;
uniform float u_sizePx;
uniform float u_mirrorX;
uniform float u_rot;
uniform vec2 u_pivotUV;
uniform vec2 u_scaleXY;
uniform float u_breath;
uniform float u_swayX;
uniform float u_earL;
uniform float u_earR;
uniform float u_miniCatY;
uniform float u_miniCatTilt;
uniform float u_kickX;
uniform float u_isLegSwing;
uniform float u_gazeLeanX;
uniform float u_isRobot;
uniform float u_time;

out vec2 v_uv;

float gauss(vec2 p, vec2 c, vec2 r) {
  vec2 d = (p - c) / max(r, vec2(0.001));
  return exp(-dot(d, d) * 1.8);
}

void main() {
  v_uv = a_uv;
  vec2 uv = a_uv;
  vec2 lp = uv - vec2(0.5);
  float dir = u_mirrorX > 0.5 ? -1.0 : 1.0;
  if (u_mirrorX > 0.5) lp.x = -lp.x;

  if (u_isRobot > 0.5) {
    float ang = sin(u_time * 2.1) * 0.09;
    float ca = cos(ang);
    float sa = sin(ang);
    lp = vec2(lp.x * ca - lp.y * sa, lp.x * sa + lp.y * ca);
    lp.y += sin(u_time * 2.8) * 0.04;
  } else {
    float chest = smoothstep(0.56, 0.74, uv.y) * (1.0 - smoothstep(0.90, 1.0, uv.y));
    lp.x *= 1.0 + u_breath * 0.015 * chest;
    lp.y += u_breath * -0.008 * (1.0 - uv.y);
    lp.x += u_gazeLeanX * dir * 0.006;

    float hairMask = smoothstep(0.48, 0.78, uv.y) * smoothstep(0.18, 0.36, abs(uv.x - 0.5));
    float sideHair = (1.0 - smoothstep(0.76, 0.96, uv.y)) * hairMask;
    lp.x += u_swayX * dir * 0.024 * sideHair;

    float wEarL = gauss(uv, vec2(0.31, 0.20), vec2(0.08, 0.07));
    float wEarR = gauss(uv, vec2(0.69, 0.20), vec2(0.08, 0.07));
    lp.x += (-u_earL * wEarL + u_earR * wEarR) * 0.016 * dir;
    lp.y += (abs(u_earL) * wEarL + abs(u_earR) * wEarR) * 0.016;

    float wMini = gauss(uv, vec2(0.50, 0.15), vec2(0.17, 0.11));
    vec2 mcRel = lp - vec2(0.0, -0.35);
    float ma = u_miniCatTilt * dir * wMini;
    float mca = cos(ma), msa = sin(ma);
    lp = vec2(0.0, -0.35) + vec2(mcRel.x * mca - mcRel.y * msa, mcRel.x * msa + mcRel.y * mca);
    lp.y += u_miniCatY * wMini;

    if (u_isLegSwing > 0.5) {
      float legMask = smoothstep(0.68, 0.96, uv.y);
      lp.x += u_kickX * dir * 0.042 * legMask;
    }

    vec2 piv = u_pivotUV - vec2(0.5);
    if (u_mirrorX > 0.5) piv.x = -piv.x;
    vec2 rel = (lp - piv) * u_scaleXY;
    float ca = cos(u_rot), sa = sin(u_rot);
    lp = piv + vec2(rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca);
  }

  vec2 px = u_centerPx + lp * u_sizePx;
  vec2 ndc = vec2(
    (px.x / max(1.0, u_viewport.x)) * 2.0 - 1.0,
    1.0 - (px.y / max(1.0, u_viewport.y)) * 2.0
  );
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform float u_isRobot;
uniform float u_robotGlow;
uniform float u_blush;
uniform float u_time;

void main() {
  vec4 baseCol = texture(u_tex, v_uv);
  if (u_isRobot > 0.5 && baseCol.a > 0.04) {
    float pulse = 0.05 + u_robotGlow * 0.16 * (0.5 + 0.5 * sin(u_time * 5.6));
    baseCol.rgb += vec3(0.32, 0.86, 1.0) * pulse * baseCol.a;
  } else if (u_blush > 0.01 && baseCol.a > 0.05) {
    float d1 = length((v_uv - vec2(0.37, 0.52)) / vec2(0.045, 0.024));
    float d2 = length((v_uv - vec2(0.63, 0.52)) / vec2(0.045, 0.024));
    float b = clamp(exp(-d1 * d1) + exp(-d2 * d2), 0.0, 1.0) * u_blush * 0.15 * baseCol.a;
    baseCol.r = min(baseCol.a, baseCol.r + b);
    baseCol.g = max(0.0, baseCol.g - b * 0.12);
    baseCol.b = min(baseCol.a, baseCol.b + b * 0.06);
  }
  outColor = baseCol;
}
`;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Shader error: ${gl.getShaderInfoLog(s)}`);
  return s;
}

function buildGridMesh(gl, seg = 28) {
  const verts = [];
  const indices = [];
  for (let y = 0; y <= seg; y++) for (let x = 0; x <= seg; x++) verts.push(x / seg, y / seg);
  const stride = seg + 1;
  for (let y = 0; y < seg; y++) {
    for (let x = 0; x < seg; x++) {
      const i0 = y * stride + x;
      indices.push(i0, i0 + stride, i0 + 1, i0 + 1, i0 + stride, i0 + stride + 1);
    }
  }
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
  gl.bindVertexArray(null);
  return { vao, count: indices.length, vbo, ebo };
}

function loadImageElement(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

function buildAlphaMask(img, size = 96) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  const data = ctx.getImageData(0, 0, size, size).data;
  const mask = new Uint8Array(size * size);
  for (let i = 0; i < size * size; i++) mask[i] = data[i * 4 + 3] > 28 ? 1 : 0;
  return { size, data: mask };
}

const POSE_ALIASES = {
  idle: 'idle',
  blink: 'idle_blink',
  idle_blink: 'idle_blink',
  idle_halfblink: 'idle_halfblink',
  idle_shy: 'idle_shy',
  idle_talk: 'idle_talk',
  walk: 'walk',
  walk_2: 'walk_2',
  walk_blink: 'walk',
  happy: 'happy_1',
  happy_1: 'happy_1',
  idle_smile: 'idle_smile',
  idle_wink: 'wave_1',
  akimbo: 'akimbo',
  wave: 'wave_1',
  wave_1: 'wave_1',
  wave_2: 'wave_2',
  talk_demo: 'idle_talk',
  sit: 'sit',
  sit_blink: 'sit_smile',
  sit_smile: 'sit_smile',
  perch: 'perch',
  sleep: 'sleep',
  perch_happy: 'perch',
  grabbed: 'grabbed',
  cling: 'cling',
  cling_blink: 'cling',
};

const SPRITE_ONLY_POSES = new Set(['perch', 'sleep', 'cling', 'grabbed', 'sit', 'sit_smile']);
const LIVE2D_POSES = new Set(['idle', 'walk', 'akimbo', 'wave', 'talk_demo', 'idle_wink', 'idle_smile', 'idle_shy', 'happy', 'stretch']);

const GRAB_LINES = ['呀！突然被拎起来啦 >_<', '轻点放我下来嘛~', '呜哇！要晕车啦！', '头顶小猫差点滑下去啦！'];
const HEADPAT_LINES = ['嘿嘿，被顺毛啦 >//<', '心情一下子变好啦~', '再摸两下我就更有干劲啦~'];
const CLICK_LINES = ['在呢在呢 ✦', '写累了就歇一会儿呀~', '需要我帮你盯着进度嘛？', '嘿嘿，一直陪着你呢~'];
const WALL_LINES = ['挂边边陪你盯屏幕 ✦', '靠墙歇会儿，顺便陪你写代码~', '抓稳啦，不会掉下去的！'];
const DONE_LOOP_LINES = [
  '全都搞定啦！点我收起，回来看看成果吧 🎉',
  '大功告成✨ 这边全部弄好啦，等你验收~',
  '任务全部完成！点一下我，去验收吧 ✦',
];
const ATTN_CHOICE_LINES = [
  '有选项等你拿主意呢！快回 Antigravity 选一下 🔔',
  '卡在选择题啦~ 回去帮我选一个方案吧 👆',
];
const ATTN_APPROVAL_LINES = [
  '需要你点一下「允许」才能继续干活哦 🔔',
  'Antigravity 在等你确认放行呢，快去看看吧 👆',
];

export class Live2DPetEngine {
  constructor(glCanvas, fxCanvas, options) {
    this.glCanvas = glCanvas;
    this.fxCanvas = fxCanvas;
    this.rig = options.rig;
    this.resolveAsset = options.resolveAsset;
    this.format = options.format || 'png';
    this.mode = options.mode || 'world';
    this.petSize = Number(options.petSize) || 124;
    this.behaviorMode = options.behaviorMode || 'roam';
    this.showRobot = options.showRobot !== undefined ? Boolean(options.showRobot) : true;
    this.maxConcurrentLoads = Math.max(1, Number(options.maxConcurrentLoads) || 6);
    this.autoStart = options.autoStart !== undefined ? Boolean(options.autoStart) : true;
    this.singleCanvas = Boolean(options.singleCanvas);
    this.globalMode = Boolean(options.globalMode);
    this.idleFps = Number(options.idleFps) || 0;
    this.maxDpr = Number(options.maxDpr) || 2;
    this.onAfterStep = typeof options.onAfterStep === 'function' ? options.onAfterStep : null;
    this.onLoadProgress = typeof options.onLoadProgress === 'function' ? options.onLoadProgress : null;
    this.surface = {
      composerTopFromBottom: 138,
      composerLeftRatio: 0.22,
      composerRightRatio: 0.86,
      ...(options.surface || {}),
    };
    this._onBubbleRaw = typeof options.onBubble === 'function' ? options.onBubble : () => {};
    this._onDoneAck = typeof options.onDoneAck === 'function' ? options.onDoneAck : () => {};
    this.talkUntil = 0;

    this.use2D = Boolean(options.prefer2D) || this.mode === 'stage';
    this.gl = null;
    this.stageCtx = null;
    if (!this.use2D) {
      this.gl = glCanvas.getContext('webgl2', {
        alpha: true,
        premultipliedAlpha: true,
        antialias: true,
        depth: false,
        stencil: false,
      });
      if (!this.gl) this.use2D = true;
    }
    if (this.use2D) {
      this.stageCtx = glCanvas.getContext('2d');
      if (!this.stageCtx) throw new Error('Canvas 2D required');
    }
    this.fxCtx = this.use2D && this.singleCanvas ? this.stageCtx : fxCanvas.getContext('2d');

    this.images = new Map();
    this.textures = new Map();
    this.masks = new Map();
    this.skelRenderer = null;
    this.ready = false;
    this.destroyed = false;

    this.viewW = 800;
    this.viewH = 600;
    this.time = 0;
    this.lastFrameMs = performance.now();

    // Actor physics
    this.x = 400;
    this.y = 300;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.state = 'idle'; // idle | walk | akimbo | wave | sit | sit_smile | perch | cling | grabbed | fall | sleep | happy | play | ...
    this.stateTimer = 4.5;
    this.onSurface = 'composer';
    this.walkPhase = 0;
    this.stepDustTimer = 0;
    this.idleSleepAccum = 0;

    // Hybrid pose state
    this.currPoseName = 'idle';
    this.playAction = null;
    this.toy = null;

    // Robot follower
    this.robotX = 320;
    this.robotY = 260;
    this.robotPlayTimer = 0;

    // Mood & cursor
    this.mood = 'idle';
    this.stagePose = 'idle';
    this.stageSleeping = false;
    this.cursorX = 400;
    this.cursorY = 300;

    // Multi-zone springs
    this.sSquashX = new Spring1D(260, 14, 1);
    this.sSquashY = new Spring1D(260, 14, 1);
    this.sRot = new Spring1D(120, 10, 0);
    this.sBlush = new Spring1D(90, 14, 0);
    this.sEarL = new Spring1D(240, 13, 0);
    this.sEarR = new Spring1D(240, 13, 0);
    this.sMiniY = new Spring1D(190, 11, 0);
    this.sMiniTilt = new Spring1D(150, 10, 0);
    this.sHairX = new Spring1D(80, 9, 0);
    this.sGazeX = new Spring1D(110, 14, 0);
    this.sGazeY = new Spring1D(110, 14, 0);
    this.sHeadX = new Spring1D(85, 13, 0);
    this.sHeadY = new Spring1D(85, 13, 0);
    this.sEyeOpenL = new Spring1D(380, 26, 1);
    this.sEyeOpenR = new Spring1D(380, 26, 1);
    this.sMouthOpen = new Spring1D(260, 20, 0);
    this.prevX = 400;
    this.prevY = 300;

    // Continuous 60fps blink & saccade schedulers
    this.blinkTimer = 2.4 + Math.random() * 2.4;
    this.blinkPhase = 0;
    this.doubleBlink = false;
    this.saccadeTimer = 1.8 + Math.random() * 2.4;
    this.saccadeX = 0;
    this.saccadeY = 0;

    // Grab
    this.grabOffsetX = 0;
    this.grabOffsetY = 0;
    this.lastGrabX = 0;
    this.lastGrabY = 0;
    this.throwVx = 0;
    this.throwVy = 0;

    // Ear twitch scheduler
    this.earTimer = 2.8 + Math.random() * 3.0;

    // Headpat & shy state
    this.patEnergy = 0;
    this.lastPatX = null;
    this.lastPatTs = 0;
    this.blushUntil = 0;
    this.shyUntil = 0;

    // Particles & celebration halo rings
    this.particles = [];
    this.halos = [];
    this.sleepParticleTimer = 0;

    if (!this.use2D && this.gl) this._initGL();
  }

  _speak(text, ms = 3200, variant = 'normal') {
    if (text && String(text).trim()) {
      const len = String(text).trim().length;
      this.talkUntil = performance.now() + Math.min(2800, Math.max(950, len * 145));
    }
    this._onBubbleRaw({ text, ms, variant });
  }

  spawnHalo(x, y, color = '#5eead4', maxR = 110, dur = 0.95) {
    this.halos.push({ x, y, color, r: 16, maxR, life: 0, maxLife: dur });
  }

  _initGL() {
    const gl = this.gl;
    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`Link error: ${gl.getProgramInfoLog(prog)}`);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    this.prog = prog;
    this.u = {};
    for (const n of [
      'u_viewport', 'u_centerPx', 'u_sizePx', 'u_mirrorX', 'u_rot', 'u_pivotUV',
      'u_scaleXY', 'u_breath', 'u_swayX', 'u_earL', 'u_earR', 'u_miniCatY', 'u_miniCatTilt',
      'u_kickX', 'u_isLegSwing', 'u_gazeLeanX',
      'u_isRobot', 'u_robotGlow', 'u_blush', 'u_time', 'u_tex',
    ]) {
      this.u[n] = gl.getUniformLocation(prog, n);
    }
    this.mesh = buildGridMesh(gl, 28);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
  }

  _uploadTexture(img) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return tex;
  }

  async load() {
    const files = this.rig.files[this.format];
    const hasSkel = Boolean(this.rig.skeleton?.parts);
    const allNames = new Set();
    if (hasSkel) {
      for (const p of SPRITE_ONLY_POSES) {
        if (files?.[p]) allNames.add(files[p]);
      }
      if (files?.idle) allNames.add(files.idle);
      for (const part of Object.values(this.rig.skeleton.parts)) allNames.add(part.file);
      if (this.rig.skeleton.hitmask) allNames.add(this.rig.skeleton.hitmask);
    } else {
      for (const fname of Object.values(files)) allNames.add(fname);
    }
    if (this.rig.extras?.robot?.[this.format]) allNames.add(this.rig.extras.robot[this.format]);

    const queue = [...allNames];
    const total = queue.length;
    const loaded = new Array(total);
    let nextIdx = 0;
    let doneCount = 0;
    const workerCount = Math.min(this.maxConcurrentLoads, total);
    this.onLoadProgress?.(0, total);

    const runWorker = async () => {
      while (!this.destroyed) {
        const idx = nextIdx++;
        if (idx >= total) return;
        const f = queue[idx];
        const url = await this.resolveAsset(f);
        const img = await loadImageElement(url);
        loaded[idx] = { f, img };
        doneCount += 1;
        this.onLoadProgress?.(doneCount, total);
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    if (this.destroyed) return;

    for (const item of loaded) {
      if (!item) continue;
      const { f, img } = item;
      this.images.set(f, img);
      if (!this.use2D && this.gl) {
        this.textures.set(f, this._uploadTexture(img));
      }
      if (this.mode === 'world' && (!f.startsWith('l2d_') || f === this.rig.skeleton?.hitmask)) {
        this.masks.set(f, buildAlphaMask(img, f === this.rig.skeleton?.hitmask ? 128 : 96));
      }
    }

    if (hasSkel && !this.use2D && this.gl) {
      this.skelRenderer = new Live2DSkeletonRenderer(this.gl, this.rig.skeleton, this.textures);
    }

    this.ready = true;
    this.resize();
    this._placeInitial();
    if (this.autoStart) this.start();
  }

  hasLive2D() {
    return Boolean(this.skelRenderer && this.rig.skeleton);
  }

  _useLive2DForPose(poseName) {
    return this.hasLive2D() && !SPRITE_ONLY_POSES.has(poseName);
  }

  _hasSprite(name) {
    return Boolean(this.rig.files?.[this.format]?.[name]);
  }

  _animatedSpritePose(basePose) {
    if (this.hasLive2D()) return basePose;
    const now = performance.now();

    // True 4-frame hand-drawn blink on idle (when not speaking)
    if (basePose === 'idle' && this.blinkPhase > 0 && now >= this.talkUntil) {
      if (this._hasSprite('idle_halfblink') && this._hasSprite('idle_blink')) {
        return this.blinkPhase < 0.22 || this.blinkPhase >= 0.72 ? 'idle_halfblink' : 'idle_blink';
      }
      if (this._hasSprite('idle_blink')) return 'idle_blink';
    }

    // True hand-drawn talking mouth animation
    if ((basePose === 'idle' || basePose === 'talk_demo' || basePose === 'idle_talk') && now < this.talkUntil && this._hasSprite('idle_talk')) {
      return Math.sin(this.time * 16.5) > 0.05 ? 'idle_talk' : 'idle';
    }

    // True 2-frame alternating walk cycle
    if (basePose === 'walk' && this._hasSprite('walk_2')) {
      return Math.floor(this.walkPhase / Math.PI) % 2 === 0 ? 'walk' : 'walk_2';
    }

    // True 2-frame hand-waving
    if ((basePose === 'wave' || basePose === 'wave_1' || basePose === 'idle_wink') && this._hasSprite('wave_1') && this._hasSprite('wave_2')) {
      return Math.floor(this.time * 4.5) % 2 === 0 ? 'wave_1' : 'wave_2';
    }

    // Cheering happy frame
    if ((basePose === 'happy' || basePose === 'happy_1') && this._hasSprite('happy_1')) {
      return 'happy_1';
    }

    if (this._hasSprite(basePose)) return basePose;
    return 'idle';
  }

  resolvePose(name) {
    const mapped = POSE_ALIASES[name] || name;
    if (this.hasLive2D() && LIVE2D_POSES.has(mapped)) return mapped;
    if (this._hasSprite(mapped)) return mapped;
    if (mapped === 'wave_1' || mapped === 'wave_2') return this._hasSprite('wave_1') ? 'wave_1' : 'idle';
    if (mapped === 'happy_1') return this._hasSprite('happy') ? 'happy' : 'idle';
    if (mapped === 'idle_talk' || mapped === 'akimbo' || mapped === 'idle_blink' || mapped === 'idle_halfblink') return 'idle';
    if (mapped === 'sit_smile') return this._hasSprite('sit') ? 'sit' : 'idle';
    if (mapped === 'sleep') return this._hasSprite('perch') ? 'perch' : 'idle';
    return 'idle';
  }

  _composerBounds() {
    if (this.globalMode) {
      return { y: this.viewH - 4, left: 16, right: Math.max(136, this.viewW - 16) };
    }
    const y = Math.max(80, Math.min(this.viewH - 28, this.viewH - (Number(this.surface.composerTopFromBottom) || 138)));
    const left = Math.max(16, this.viewW * (Number(this.surface.composerLeftRatio) || 0.22));
    const right = Math.min(this.viewW - 16, this.viewW * (Number(this.surface.composerRightRatio) || 0.86));
    return { y, left, right: Math.max(left + 120, right) };
  }

  _groundSurface() {
    return this.globalMode || this.onSurface === 'floor' ? 'floor' : 'composer';
  }

  _anchorY(poseName) {
    const p = this.resolvePose(poseName);
    if (this._useLive2DForPose(p)) {
      const sk = this.rig.skeleton;
      // Normalize footY relative to unscaled petSize so feet sit flush on composer top
      const footFrac = (sk.footY || 1301) / (sk.rigH || 1333);
      return 0.5 + (footFrac - 0.5) * (sk.displayScale || 1.07);
    }
    const a = this.rig.anchors[p] || this.rig.anchors.idle;
    if (p === 'sit' || p === 'sit_smile') return a.seatY ?? 0.74;
    if (p === 'perch' || p === 'sleep') return a.pawY ?? 0.74;
    return a.footY ?? 0.96;
  }

  _wallX() {
    return this.rig.anchors.cling?.wallX ?? 0.967;
  }

  _clampWorldPos(x, y) {
    const s = this.petSize;
    const topSafeY = 30;
    const minY = topSafeY + s * 0.46;
    const maxY = Math.max(minY, this.viewH - s * 0.32);
    const minX = s * 0.36;
    const maxX = Math.max(minX, this.viewW - s * 0.36);
    return {
      x: Math.max(minX, Math.min(maxX, x)),
      y: Math.max(minY, Math.min(maxY, y)),
    };
  }

  _placeOnSurface(surface, poseName, desiredX = null) {
    const cb = this._composerBounds();
    const s = this.petSize;
    if (surface === 'left-wall') {
      this.onSurface = 'left-wall';
      this.state = 'cling';
      this.facing = -1;
      this.x = (this._wallX() - 0.5) * s;
      this.y = Math.max(30 + s * 0.48, Math.min(this.viewH - s * 0.7, this.y || this.viewH * 0.56));
      this.vx = 0;
      this.vy = 0;
      return;
    }
    if (surface === 'right-wall') {
      this.onSurface = 'right-wall';
      this.state = 'cling';
      this.facing = 1;
      this.x = this.viewW - (this._wallX() - 0.5) * s;
      this.y = Math.max(30 + s * 0.48, Math.min(this.viewH - s * 0.7, this.y || this.viewH * 0.56));
      this.vx = 0;
      this.vy = 0;
      return;
    }
    const ay = this._anchorY(poseName);
    const surfY = surface === 'floor' ? this.viewH - 4 : cb.y + 2;
    const minX = surface === 'floor' ? s * 0.45 : cb.left + s * 0.25;
    const maxX = surface === 'floor' ? this.viewW - s * 0.45 : cb.right - s * 0.25;
    this.x = Math.max(minX, Math.min(maxX, desiredX !== null ? desiredX : this.x));
    this.y = surfY - (ay - 0.5) * s;
    this.onSurface = surface;
    this.vx = 0;
    this.vy = 0;
  }

  _placeInitial() {
    if (this.mode === 'stage') {
      this.x = this.viewW * 0.5;
      this.y = this.viewH * 0.5;
      this.robotX = this.x - this.petSize * 0.42;
      this.robotY = this.y - this.petSize * 0.14;
      this.prevX = this.x;
      this.prevY = this.y;
      return;
    }
    const cb = this._composerBounds();
    if (this.behaviorMode === 'right-edge') {
      this.y = this.viewH * 0.56;
      this._placeOnSurface('right-wall', 'cling');
    } else if (this.behaviorMode === 'left-edge') {
      this.y = this.viewH * 0.56;
      this._placeOnSurface('left-wall', 'cling');
    } else if (this.globalMode) {
      this.state = 'idle';
      this._placeOnSurface('floor', 'idle', Math.max(this.petSize * 0.7, this.viewW - this.petSize * 0.88));
    } else {
      this.state = this.hasLive2D() ? 'idle' : 'perch';
      this._placeOnSurface('composer', this.state, cb.left + (cb.right - cb.left) * 0.68);
    }
    this.currPoseName = this._currentPoseName();
    this.robotX = this.x - this.petSize * 0.58;
    this.robotY = this.y - this.petSize * 0.22;
    this.prevX = this.x;
    this.prevY = this.y;
    this.stateTimer = 3.2 + Math.random() * 2.5;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    const r = this.glCanvas.getBoundingClientRect();
    this.viewW = Math.max(1, r.width);
    this.viewH = Math.max(1, r.height);
    const pw = Math.max(1, Math.round(this.viewW * dpr));
    const ph = Math.max(1, Math.round(this.viewH * dpr));
    if (this.glCanvas.width !== pw || this.glCanvas.height !== ph) {
      this.glCanvas.width = pw;
      this.glCanvas.height = ph;
    }
    if (this.fxCanvas && !(this.use2D && this.singleCanvas)) {
      if (this.fxCanvas.width !== pw || this.fxCanvas.height !== ph) {
        this.fxCanvas.width = pw;
        this.fxCanvas.height = ph;
      }
    }
    if (!this.use2D && this.gl) this.gl.viewport(0, 0, pw, ph);
    if (this.ready && this.mode === 'world' && this.state !== 'grabbed' && this.state !== 'fall') {
      if (this.onSurface === 'left-wall') this._placeOnSurface('left-wall', 'cling');
      else if (this.onSurface === 'right-wall') this._placeOnSurface('right-wall', 'cling');
      else this._placeOnSurface(this.globalMode ? 'floor' : this.onSurface, this._currentPoseName(), this.x);
    }
  }

  clearCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    if (this.stageCtx) {
      this.stageCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.stageCtx.clearRect(0, 0, this.viewW, this.viewH);
    }
    if (this.fxCtx && this.fxCtx !== this.stageCtx) {
      this.fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.fxCtx.clearRect(0, 0, this.viewW, this.viewH);
    }
  }

  setGlobalMode(isGlobal) {
    this.globalMode = Boolean(isGlobal);
    if (!this.ready || this.mode !== 'world' || this.state === 'grabbed' || this.state === 'fall') return;
    if (this.globalMode && this.onSurface === 'composer') {
      this._placeOnSurface('floor', this._currentPoseName(), this.x);
    } else if (!this.globalMode && this.onSurface === 'floor' && (this.behaviorMode === 'roam' || this.behaviorMode === 'composer')) {
      this._placeOnSurface('composer', this._currentPoseName(), this.x);
    }
  }

  getHitBox() {
    const baseSize = this.mode === 'stage' ? Math.min(this.viewW, this.viewH) * 0.84 : this.petSize;
    return {
      x: this.x,
      y: this.y,
      halfW: baseSize * 0.36,
      halfH: baseSize * 0.48,
    };
  }

  setSurface(nextSurface) {
    const oldY = this._composerBounds().y;
    this.surface = { ...this.surface, ...nextSurface };
    if (!this.ready || this.mode !== 'world' || this.globalMode || this.onSurface !== 'composer') return;
    if (this.state === 'grabbed' || this.state === 'fall') return;

    const cb = this._composerBounds();
    const deltaY = cb.y - oldY;
    if (this.playAction?.kind === 'task_complete' || this.playAction?.kind === 'need_user_action') {
      this._placeOnSurface('composer', this._currentPoseName(), this.x);
      return;
    }
    if (deltaY > 18) {
      this.playAction = null;
      this.state = 'fall';
      this.onSurface = 'air';
      this.vx = 0;
      this.vy = -75;
      return;
    }
    if (deltaY < -4) {
      this.sSquashX.impulse(0.65);
      this.sSquashY.impulse(-0.7);
      this.sMiniY.impulse(-0.08);
    }
    this._placeOnSurface('composer', this._currentPoseName(), this.x);
  }

  setBehaviorMode(mode) {
    this.behaviorMode = mode;
    this.playAction = null;
    this.toy = null;
    this.idleSleepAccum = 0;
    if (this.mode !== 'world' || !this.ready) return;
    if (mode === 'right-edge') {
      this._placeOnSurface('right-wall', 'cling');
      this._speak('贴在右边缘陪着你~', 2400);
    } else if (mode === 'left-edge') {
      this._placeOnSurface('left-wall', 'cling');
      this._speak('贴在左边缘偷看~', 2400);
    } else {
      const surf = this.globalMode ? 'floor' : 'composer';
      this.state = this.hasLive2D() ? 'idle' : (this.globalMode ? 'idle' : 'perch');
      const cb = this._composerBounds();
      const targetX = this.globalMode
        ? Math.max(this.petSize * 0.7, Math.min(this.viewW - this.petSize * 0.7, this.x))
        : Math.max(cb.left + 80, Math.min(cb.right - 80, this.x));
      this._placeOnSurface(surf, this.state, targetX);
      this.sSquashX.impulse(1.4);
      this.sSquashY.impulse(-1.5);
    }
    this.stateTimer = 3.5 + Math.random() * 2.5;
  }

  setPetSize(px) {
    this.petSize = Math.max(72, Math.min(220, Number(px) || 124));
    if (this.ready && this.mode === 'world' && this.state !== 'grabbed' && this.state !== 'fall') {
      this._placeOnSurface(this.onSurface, this._currentPoseName(), this.x);
    }
  }

  setShowRobot(show) {
    this.showRobot = Boolean(show);
  }

  setStagePose(poseName) {
    this.stageSleeping = poseName === 'sleep';
    this.stagePose = this.resolvePose(poseName);
    this.sSquashX.impulse(0.9);
    this.sSquashY.impulse(-0.9);
    if (poseName === 'talk_demo') {
      this._speak('哼哼，你看我的嘴型和眼睛都在实时跟着动呢 ✦', 3600);
    }
  }

  setCursor(px, py) {
    this.cursorX = px;
    this.cursorY = py;
  }

  /**
   * 13 Playful Self-Play & Live2D Skeletal Actions!
   */
  startPlayAction(kind, customBubble = '', actionOpts = null) {
    if (!this.ready) return;
    this.idleSleepAccum = 0;
    this.toy = null;
    this.playAction = null;

    const cb = this._composerBounds();
    const s = this.petSize;
    const gSurf = this._groundSurface();
    const fromAutoPop = Boolean(actionOpts?.fromAutoPop);
    const loop = Boolean(actionOpts?.loop);
    const subKind = actionOpts?.subKind === 'choice' ? 'choice' : 'approval';

    if (this.mode === 'stage') {
      if (kind === 'task_complete') {
        const msg = customBubble || DONE_LOOP_LINES[0];
        this.mood = 'done';
        this.playAction = { kind: 'task_complete', t: 0, dur: 6.0, hopCount: 0, burst2: false, loop, cycle: 0, baseBubble: msg };
        this.setStagePose('happy');
        this.spawnHalo(this.x, this.y, '#5eead4', s * 0.62, 0.95);
        this.spawnHalo(this.x, this.y, '#fde047', s * 0.48, 0.72);
        this.spawnParticles('confetti', this.x, this.y - s * 0.16, 24);
        this.spawnParticles('star', this.x, this.y - s * 0.25, 10);
        this.spawnParticles('heart', this.x, this.y - s * 0.30, 6);
        this._speak(msg, loop ? 0 : 7500, 'done');
        return;
      }
      if (kind === 'need_user_action') {
        const msg = customBubble || (subKind === 'choice' ? ATTN_CHOICE_LINES[0] : ATTN_APPROVAL_LINES[0]);
        this.mood = 'attention';
        this.playAction = { kind: 'need_user_action', subKind, t: 0, dur: 4.8, hopCount: 0, ping2: false, loop, cycle: 0, baseBubble: msg };
        this.setStagePose('talk_demo');
        this.spawnHalo(this.x, this.y, '#fb923c', s * 0.62, 0.95);
        this.spawnHalo(this.x, this.y, '#f472b6', s * 0.46, 0.75);
        this.spawnParticles('star', this.x, this.y - s * 0.26, 6);
        this.spawnParticles('heart', this.x, this.y - s * 0.30, 4);
        this._speak(msg, loop ? 0 : 7500, 'attention');
        return;
      }
      const stageMap = {
        akimbo: 'akimbo',
        wave: 'wave',
        talk_demo: 'talk_demo',
        chase_star: 'happy',
        play_yarn: 'walk',
        play_robot: 'idle_smile',
        stretch: 'idle_smile',
        hop_dance: 'happy',
        wink_greet: 'idle_wink',
        sit_swing: 'sit_smile',
        perch_watch: 'perch',
        wall_peek: 'cling',
        nap: 'sleep',
      };
      this.setStagePose(stageMap[kind] || 'idle');
      const pKind = kind === 'wink_greet' || kind === 'wave' ? 'heart' : kind === 'hop_dance' ? 'note' : kind === 'nap' ? 'zzz' : 'star';
      this.spawnParticles(pKind, this.x, this.y - s * 0.25, kind === 'nap' ? 1 : 6);
      if (customBubble) this._speak(customBubble, 2800);
      else if (kind === 'akimbo') this._speak('哼哼，这点小事包在咱们身上 ✦', 2400);
      else if (kind === 'wave') this._speak('嗨~ 我一直在旁边陪着你呢 ✦', 2600);
      else if (kind === 'talk_demo') this._speak('我会一直帮你盯着进度，好了第一时间叫你哦 ✦', 3600);
      return;
    }

    if (this.onSurface === 'left-wall' || this.onSurface === 'right-wall' || (fromAutoPop && this.globalMode)) {
      if (kind !== 'wall_peek') {
        const destX = this.globalMode
          ? Math.max(s * 0.7, this.viewW - s * 0.88)
          : cb.left + (cb.right - cb.left) * 0.55;
        const initPose = kind === 'task_complete' ? 'happy_1' : kind === 'need_user_action' ? 'idle_talk' : 'idle';
        this._placeOnSurface(this.globalMode ? 'floor' : 'composer', initPose, destX);
      }
    }

    if (kind === 'task_complete') {
      const msg = customBubble || DONE_LOOP_LINES[0];
      this.mood = 'done';
      this.playAction = { kind: 'task_complete', t: 0, dur: 6.0, hopCount: 0, burst2: false, loop, cycle: 0, baseBubble: msg };
      this.state = 'play';
      const destSurf = fromAutoPop && this.globalMode ? 'floor' : gSurf;
      const destX = fromAutoPop && this.globalMode ? Math.max(s * 0.7, this.viewW - s * 0.88) : this.x;
      this._placeOnSurface(destSurf, 'happy_1', destX);
      this.sSquashX.impulse(1.6);
      this.sSquashY.impulse(-1.8);
      this.sMiniY.impulse(-0.32);
      this.spawnHalo(this.x, this.y, '#5eead4', s * 0.95, 1.0);
      this.spawnHalo(this.x, this.y, '#fde047', s * 0.72, 0.78);
      this.spawnParticles('confetti', this.x, this.y - s * 0.24, 24);
      this.spawnParticles('star', this.x, this.y - s * 0.34, 10);
      this.spawnParticles('heart', this.x, this.y - s * 0.36, 6);
      this._speak(msg, loop ? 0 : 7500, 'done');
    } else if (kind === 'need_user_action') {
      const msg = customBubble || (subKind === 'choice' ? ATTN_CHOICE_LINES[0] : ATTN_APPROVAL_LINES[0]);
      this.mood = 'attention';
      this.playAction = { kind: 'need_user_action', subKind, t: 0, dur: 4.8, hopCount: 0, ping2: false, loop, cycle: 0, baseBubble: msg };
      this.state = 'play';
      const destSurf = fromAutoPop && this.globalMode ? 'floor' : gSurf;
      const destX = fromAutoPop && this.globalMode ? Math.max(s * 0.7, this.viewW - s * 0.88) : this.x;
      this._placeOnSurface(destSurf, 'idle_talk', destX);
      this.sEarL.impulse(2.2);
      this.sEarR.impulse(2.2);
      this.sSquashX.impulse(1.25);
      this.sSquashY.impulse(-1.35);
      this.spawnHalo(this.x, this.y, '#fb923c', s * 0.95, 0.98);
      this.spawnHalo(this.x, this.y, '#f472b6', s * 0.68, 0.78);
      this.spawnParticles('star', this.x, this.y - s * 0.34, 6);
      this.spawnParticles('heart', this.x, this.y - s * 0.38, 4);
      this._speak(msg, loop ? 0 : 7500, 'attention');
    } else if (kind === 'akimbo') {
      this.playAction = { kind, t: 0, dur: 4.2 };
      this.state = 'play';
      this._placeOnSurface(gSurf, 'akimbo', this.x);
      this.sSquashX.impulse(1.0);
      this.sSquashY.impulse(-1.0);
      this._speak(customBubble || '哼哼，这点小事包在咱们身上 ✦', 2400);
    } else if (kind === 'wave') {
      this.playAction = { kind, t: 0, dur: 3.4 };
      this.state = 'play';
      this._placeOnSurface(gSurf, 'wave', this.x);
      this.sSquashX.impulse(0.9);
      this.sSquashY.impulse(-1.0);
      this.spawnParticles('heart', this.x, this.y - s * 0.36, 4);
      this._speak(customBubble || '嗨~ 我一直在旁边陪着你呢 ✦', 2600);
    } else if (kind === 'talk_demo') {
      this.playAction = { kind, t: 0, dur: 3.4 };
      this.state = 'play';
      this._placeOnSurface(gSurf, 'idle', this.x);
      this._speak(customBubble || '我会一直帮你盯着进度，好了第一时间叫你哦 ✦', 3400);
    } else if (kind === 'chase_star') {
      const side = this.x > (cb.left + cb.right) * 0.5 ? -1 : 1;
      const starX = Math.max(cb.left + 44, Math.min(cb.right - 44, this.x + side * Math.min(260, (cb.right - cb.left) * 0.42)));
      this.toy = { kind: 'star', x: starX, y: cb.y - 34, vx: 0, vy: -140, rot: 0, trail: [] };
      this.playAction = { kind, t: 0, stage: 'chase' };
      this.state = 'play';
      this.facing = starX >= this.x ? 1 : -1;
      this.sEarL.impulse(2.0);
      this.sEarR.impulse(2.0);
      this._speak(customBubble || '诶！有小星星！', 2000);
    } else if (kind === 'play_yarn') {
      const dir = this.x > (cb.left + cb.right) * 0.5 ? -1 : 1;
      this.toy = {
        kind: 'yarn',
        x: Math.max(cb.left + 32, Math.min(cb.right - 32, this.x + dir * 46)),
        y: cb.y - 12,
        vx: dir * 135,
        vy: 0,
        rot: 0,
        bounces: 0,
        trail: [],
      };
      this.playAction = { kind, t: 0, stage: 'bat', hits: 0 };
      this.state = 'play';
      this.facing = dir;
      this._speak(customBubble || '毛线球别跑~', 2200);
    } else if (kind === 'play_robot') {
      this.robotPlayTimer = 3.2;
      this.playAction = { kind, t: 0, dur: 3.2 };
      this.state = 'play';
      this._placeOnSurface(gSurf, 'idle_smile', this.x);
      this.spawnParticles('star', this.x, this.y - s * 0.32, 4);
      this._speak(customBubble || '小机陪我玩嘛~', 2400);
    } else if (kind === 'stretch') {
      this.playAction = { kind, t: 0, dur: 2.3 };
      this.state = 'play';
      this._placeOnSurface(gSurf, 'idle_smile', this.x);
      this.sEarL.impulse(1.8);
      this.sEarR.impulse(-1.8);
      this._speak(customBubble || '呼啊~ 伸个懒腰', 2200);
    } else if (kind === 'hop_dance') {
      this.playAction = { kind, t: 0, dur: 2.8, hopCount: 0 };
      this.state = 'play';
      this._placeOnSurface(gSurf, 'happy', this.x);
      this._speak(customBubble || '啦啦啦~ ♪', 2500);
    } else if (kind === 'wink_greet') {
      this.playAction = { kind, t: 0, dur: 2.2 };
      this.state = 'play';
      this._placeOnSurface(gSurf, 'wave', this.x);
      this.sSquashX.impulse(1.0);
      this.sSquashY.impulse(-1.1);
      this.sMiniY.impulse(-0.22);
      this.spawnParticles('heart', this.x, this.y - s * 0.34, 4);
      this.spawnParticles('star', this.x, this.y - s * 0.30, 3);
      this._speak(customBubble || '嘿嘿~ ✦', 2200);
    } else if (kind === 'sit_swing') {
      this.state = 'sit_smile';
      this._placeOnSurface(gSurf, 'sit_smile', this.x);
      this.stateTimer = 6.5 + Math.random() * 4;
      if (customBubble) this._speak(customBubble, 2400);
    } else if (kind === 'perch_watch') {
      this.state = 'perch';
      this._placeOnSurface(gSurf, 'perch', this.x);
      this.stateTimer = 6.5 + Math.random() * 4;
      if (customBubble) this._speak(customBubble, 2400);
    } else if (kind === 'wall_peek') {
      const goRight = this.behaviorMode === 'left-edge' ? false : this.behaviorMode === 'right-edge' ? true : Math.random() < 0.6;
      this._placeOnSurface(goRight ? 'right-wall' : 'left-wall', 'cling');
      this.stateTimer = 7.0 + Math.random() * 4;
      this._speak(customBubble || WALL_LINES[Math.floor(Math.random() * WALL_LINES.length)], 2200);
    } else if (kind === 'nap') {
      this.state = 'sleep';
      this._placeOnSurface(gSurf, 'sleep', this.x);
      this.stateTimer = 999;
      if (customBubble) this._speak(customBubble, 2200);
    }
  }

  triggerPose(poseName, bubbleText = '') {
    if (poseName === 'akimbo') return this.startPlayAction('akimbo', bubbleText);
    if (poseName === 'wave') return this.startPlayAction('wave', bubbleText);
    if (poseName === 'talk_demo') return this.startPlayAction('talk_demo', bubbleText);
    if (poseName === 'cling' || poseName === 'cling_blink') return this.startPlayAction('wall_peek', bubbleText);
    if (poseName === 'sit_smile' || poseName === 'sit_blink') return this.startPlayAction('sit_swing', bubbleText);
    if (poseName === 'perch' || poseName === 'perch_happy') return this.startPlayAction('perch_watch', bubbleText);
    if (poseName === 'sleep') return this.startPlayAction('nap', bubbleText);
    if (poseName === 'happy') {
      this.playAction = null;
      this.toy = null;
      this.state = 'happy';
      if (this.mode === 'stage') this.setStagePose('happy');
      else this._placeOnSurface(this.onSurface === 'floor' ? 'floor' : 'composer', 'happy', this.x);
      this.sSquashX.impulse(1.5);
      this.sSquashY.impulse(-1.7);
      this.spawnParticles('star', this.x, this.y - this.petSize * 0.3, 8);
      this.stateTimer = 3.2;
      if (bubbleText) this._speak(bubbleText, 2800);
      return;
    }
    this.playAction = null;
    this.toy = null;
    const resolved = this.resolvePose(poseName);
    if (this.mode === 'stage') this.setStagePose(resolved);
    else {
      this.state = resolved;
      this._placeOnSurface(this.onSurface === 'floor' ? 'floor' : 'composer', resolved, this.x);
    }
    this.stateTimer = 5.0;
    if (bubbleText) this._speak(bubbleText, 2600);
  }

  setAgentState(st) {
    if (!st) return;
    const incomingMood = st.mood || 'idle';
    this.idleSleepAccum = 0;

    // Tool completion silently clears any active need_user_action alert loop
    if (incomingMood === 'tool_done') {
      if (this.playAction?.kind === 'need_user_action') {
        this.playAction = null;
        this.mood = 'working';
        this.state = 'idle';
        this._onBubbleRaw({ text: '', ms: 0, variant: 'normal' });
      }
      return;
    }

    // Dual standout alerts take top priority!
    if (st.action === 'need_user_action' || incomingMood === 'attention') {
      this.startPlayAction('need_user_action', st.bubble || '', {
        fromAutoPop: Boolean(st.fromAutoPop),
        loop: Boolean(st.loop),
        subKind: st.subKind || 'approval',
      });
      return;
    }

    if (st.action === 'task_complete' || incomingMood === 'done') {
      this.startPlayAction('task_complete', st.bubble || '', {
        fromAutoPop: Boolean(st.fromAutoPop),
        loop: Boolean(st.loop),
      });
      return;
    }

    // Do not cut an active alert loop short for non-turn-start status noise
    if (
      (this.playAction?.kind === 'task_complete' || this.playAction?.kind === 'need_user_action') &&
      !['thinking', 'working', 'greeting', 'error'].includes(incomingMood)
    ) {
      return;
    }
    if (this.playAction?.kind === 'need_user_action' && incomingMood === 'working') {
      return;
    }

    const prev = this.mood;
    this.mood = incomingMood;

    if (st.action) {
      this.startPlayAction(st.action, st.bubble || '');
      return;
    }

    if (this.state === 'sleep' && this.mood !== 'idle') {
      this.state = this.hasLive2D() ? 'idle' : 'perch';
      this._placeOnSurface(this.onSurface === 'floor' ? 'floor' : 'composer', this.state, this.x);
    }

    const bubbleVariant =
      this.mood === 'thinking'
        ? 'thinking'
        : this.mood === 'working'
        ? 'working'
        : this.mood === 'error'
        ? 'error'
        : 'normal';

    if (this.mode === 'stage') {
      this.playAction = null;
      if (this.mood === 'happy' || this.mood === 'greeting') this.setStagePose('wave');
      else if (this.mood === 'shy') {
        this.setStagePose('idle_shy');
        this.blushUntil = performance.now() + 2600;
        this.shyUntil = performance.now() + 2600;
        this.spawnParticles('heart', this.x, this.y - this.petSize * 0.32, 4);
      } else if (this.mood === 'error') this.setStagePose('grabbed');
      else if (this.mood === 'working') this.setStagePose('akimbo');
      else if (this.mood === 'thinking') this.setStagePose('idle');
      if (st.bubble) this._speak(st.bubble, this.mood === 'thinking' || this.mood === 'working' ? 6500 : 4500, bubbleVariant);
      return;
    }

    if (this.state !== 'grabbed' && this.state !== 'fall') {
      if (this.mood === 'greeting' && (prev !== this.mood || st.pulse)) {
        this.playAction = null;
        this.toy = null;
        if (this.onSurface !== 'left-wall' && this.onSurface !== 'right-wall') {
          this.state = 'wave';
          this._placeOnSurface(this.onSurface, this.state, this.x);
          this.stateTimer = 3.2;
        }
        this.sSquashX.impulse(1.2);
        this.sSquashY.impulse(-1.4);
        this.spawnParticles('star', this.x, this.y - this.petSize * 0.34, 6);
      } else if (this.mood === 'happy' && (prev !== this.mood || st.pulse)) {
        this.playAction = null;
        this.toy = null;
        if (this.onSurface !== 'left-wall' && this.onSurface !== 'right-wall') {
          this.state = 'wave';
          this._placeOnSurface(this.onSurface, this.state, this.x);
          this.stateTimer = 3.2;
        }
        this.sSquashX.impulse(1.4);
        this.sSquashY.impulse(-1.6);
        this.spawnParticles('star', this.x, this.y - this.petSize * 0.34, 8);
      } else if (this.mood === 'error') {
        this.playAction = null;
        this.toy = null;
        this.sSquashX.impulse(1.8);
        this.sSquashY.impulse(-2.0);
        this.sEarL.impulse(-2.4);
        this.sEarR.impulse(-2.4);
        this.sRot.impulse(1.4);
      } else if (this.mood === 'shy') {
        this.blushUntil = performance.now() + 2600;
        this.shyUntil = performance.now() + 2600;
        this.sEarL.impulse(-1.4);
        this.sEarR.impulse(-1.4);
        this.spawnParticles('heart', this.x, this.y - this.petSize * 0.32, 4);
      } else if (this.mood === 'thinking' && (this.onSurface === 'composer' || this.onSurface === 'floor')) {
        if (this.playAction?.kind === 'task_complete') this.playAction = null;
        if (!this.playAction && this.state !== 'idle' && this.state !== 'perch') {
          this.state = 'idle';
          this._placeOnSurface(this.onSurface, 'idle', this.x);
        }
      } else if (this.mood === 'working' && (this.onSurface === 'composer' || this.onSurface === 'floor')) {
        if (this.playAction?.kind === 'task_complete') this.playAction = null;
        if (!this.playAction && this.state !== 'perch' && this.state !== 'akimbo' && this.state !== 'walk') {
          this.state = this._hasSprite('akimbo') ? 'akimbo' : 'perch';
          this._placeOnSurface(this.onSurface, this.state, this.x);
        }
      }
    }
    if (st.bubble) {
      const ms = this.mood === 'thinking' || this.mood === 'working' || this.mood === 'error' ? 6500 : 4500;
      this._speak(st.bubble, ms, bubbleVariant);
    }
  }

  _currentPoseName() {
    if (this.mode === 'stage') {
      if (this.playAction?.kind === 'task_complete') {
        if (this.playAction.t < 2.0) return 'happy';
        if (this.playAction.t < 4.2) return 'wave';
        return 'akimbo';
      }
      if (this.playAction?.kind === 'need_user_action') {
        if (this.playAction.t < 1.8) return Math.sin(this.time * 7.5) > -0.2 ? 'idle_talk' : 'wave_1';
        if (this.playAction.t < 3.4) return 'idle_shy';
        return 'wave';
      }
      return this.resolvePose(this.stagePose);
    }
    if (this.playAction) {
      if (this.playAction.kind === 'task_complete') {
        if (this.playAction.t < 2.0) return 'happy';
        if (this.playAction.t < 4.2) return 'wave';
        return 'akimbo';
      }
      if (this.playAction.kind === 'need_user_action') {
        if (this.playAction.t < 1.8) return Math.sin(this.time * 7.5) > -0.2 ? 'idle_talk' : 'wave_1';
        if (this.playAction.t < 3.4) return 'idle_shy';
        return 'wave';
      }
      if (this.playAction.kind === 'akimbo') return 'akimbo';
      if (this.playAction.kind === 'wave') return 'wave';
      if (this.playAction.kind === 'talk_demo') return 'talk_demo';
      if (this.playAction.kind === 'wink_greet') return 'idle_wink';
      if (this.playAction.kind === 'chase_star') {
        if (this.playAction.stage === 'celebrate') return 'idle_smile';
        if (this.playAction.stage === 'leap') return 'happy';
        return 'walk';
      }
      if (this.playAction.kind === 'play_yarn') {
        return this.playAction.stage === 'pounce' ? 'happy' : 'walk';
      }
      if (this.playAction.kind === 'play_robot') return 'idle_smile';
      if (this.playAction.kind === 'hop_dance') return 'happy';
      if (this.playAction.kind === 'stretch') {
        return this.hasLive2D() ? 'stretch' : (this.playAction.t < this.playAction.dur * 0.65 ? 'idle_smile' : 'perch');
      }
      return 'idle';
    }
    if (this.state === 'grabbed' || this.state === 'fall') return 'grabbed';
    if (this.state === 'sleep') return 'sleep';
    if (this.state === 'happy') return 'happy';
    if (this.state === 'walk') return 'walk';
    if (this.state === 'akimbo') return 'akimbo';
    if (this.state === 'wave') return 'wave';
    if (this.state === 'cling') return 'cling';
    if (this.state === 'sit_smile') return 'sit_smile';
    if (this.state === 'sit') return performance.now() < this.shyUntil ? 'sit_smile' : 'sit';
    if (this.state === 'perch') return 'perch';
    if (this.state === 'idle_wink') return 'idle_wink';
    if (this.state === 'idle_smile') return 'idle_smile';
    if (this.state === 'idle_shy') return 'idle_shy';
    if (performance.now() < this.shyUntil) return 'idle_shy';
    return 'idle';
  }

  _mirrorX() {
    const p = this._currentPoseName();
    if (p === 'walk' || p === 'cling') return this.facing < 0;
    return false;
  }

  hitTest(px, py) {
    if (!this.ready) return false;
    if (this.mode === 'world' && !this.hasLive2D()) {
      const hb = this.getHitBox();
      return Math.abs(px - hb.x) <= hb.halfW && Math.abs(py - hb.y) <= hb.halfH;
    }
    const pose = this._currentPoseName();
    const isL2D = this._useLive2DForPose(pose);
    const baseSize = this.mode === 'stage' ? Math.min(this.viewW, this.viewH) * 0.84 : this.petSize;
    const s = isL2D ? baseSize * (this.rig.skeleton.displayScale || 1.07) : baseSize;
    const half = s * 0.5;
    if (px < this.x - half || px > this.x + half || py < this.y - half || py > this.y + half) return false;
    let u = (px - (this.x - half)) / s;
    const v = (py - (this.y - half)) / s;
    if (this._mirrorX()) u = 1.0 - u;
    const fname = isL2D
      ? this.rig.skeleton.hitmask
      : this.rig.files[this.format][pose] || this.rig.files[this.format].idle;
    const m = this.masks.get(fname);
    if (!m) return true;
    const ix = Math.max(0, Math.min(m.size - 1, Math.floor(u * m.size)));
    const iy = Math.max(0, Math.min(m.size - 1, Math.floor(v * m.size)));
    return m.data[iy * m.size + ix] === 1;
  }

  handleHoverMove(px, py) {
    if (!this.ready || this.state === 'grabbed' || this.state === 'fall') return;
    const s = this.mode === 'stage' ? Math.min(this.viewW, this.viewH) * 0.84 : this.petSize;
    const inHead = Math.abs(px - this.x) < s * 0.34 && py >= this.y - s * 0.48 && py <= this.y - s * 0.06;
    if (inHead) {
      if (this.lastPatX !== null) {
        const dx = Math.abs(px - this.lastPatX);
        if (dx > 2.2 && dx < 36) {
          this.patEnergy += dx;
          this.blushUntil = performance.now() + 1000;
          if (this.patEnergy > 125 && performance.now() - this.lastPatTs > 1800) {
            this.lastPatTs = performance.now();
            this.patEnergy = 0;
            this.idleSleepAccum = 0;
            this.playAction = null;
            this.toy = null;
            if (this.state === 'sleep') {
              this.state = this.hasLive2D() ? 'idle' : 'perch';
              this._placeOnSurface(this.onSurface, this.state, this.x);
            }
            this.blushUntil = performance.now() + 2600;
            this.shyUntil = performance.now() + 2600;
            this.sEarL.impulse(-1.6);
            this.sEarR.impulse(-1.6);
            this.sMiniY.impulse(-0.24);
            this.sSquashX.impulse(1.2);
            this.sSquashY.impulse(-1.2);
            this.spawnParticles('heart', px, this.y - s * 0.42, 5);
            this._speak(HEADPAT_LINES[Math.floor(Math.random() * HEADPAT_LINES.length)], 2600);
          }
        }
      }
      this.lastPatX = px;
    } else {
      this.lastPatX = null;
    }
  }

  handleClick(px, py) {
    if (!this.ready) return;
    this.idleSleepAccum = 0;
    const s = this.mode === 'stage' ? Math.min(this.viewW, this.viewH) * 0.84 : this.petSize;
    if (this.playAction?.kind === 'task_complete' || this.playAction?.kind === 'need_user_action') {
      const kind = this.playAction.kind;
      this.playAction = null;
      this.mood = 'idle';
      if (this.mode === 'stage') this.setStagePose('idle_smile');
      else {
        this.state = 'idle_smile';
        this._placeOnSurface(this.onSurface, 'idle_smile', this.x);
        this.stateTimer = 2.6;
      }
      this.spawnParticles('heart', this.x, this.y - s * 0.34, 5);
      this._speak(
        kind === 'need_user_action' ? '好哒，快去 Antigravity 确认一下吧 ✦' : '收到啦，辛苦你咯 ✦',
        1800,
        'normal'
      );
      this._onDoneAck(kind);
      return;
    }
    if (this.state === 'sleep' || this.stageSleeping) {
      this.stageSleeping = false;
      if (this.mode === 'world') {
        this.state = this.hasLive2D() ? 'idle' : 'perch';
        this._placeOnSurface(this.onSurface, this.state, this.x);
      }
      this.sSquashX.impulse(1.4);
      this.sSquashY.impulse(-1.5);
      this.spawnParticles('star', this.x, this.y - s * 0.34, 5);
      this._speak('唔…醒啦，继续陪你干活 ✦', 2200);
      return;
    }
    const r = Math.random();
    if (r < 0.30) this.startPlayAction('wave');
    else if (r < 0.56) this.startPlayAction('akimbo');
    else if (r < 0.78 && this.mode === 'world') this.startPlayAction('hop_dance');
    else {
      if (this.mode === 'stage') this.setStagePose('idle_smile');
      else if (this.onSurface !== 'left-wall' && this.onSurface !== 'right-wall') {
        this.state = 'idle_smile';
        this._placeOnSurface(this.onSurface, 'idle_smile', this.x);
        this.stateTimer = 2.4;
      }
      this.sSquashX.impulse(1.5);
      this.sSquashY.impulse(-1.7);
      this.sMiniY.impulse(-0.26);
      this.spawnParticles('star', px, Math.max(20, py - 18), 5);
      this._speak(CLICK_LINES[Math.floor(Math.random() * CLICK_LINES.length)], 2200);
    }
  }

  beginGrab(px, py) {
    if (this.mode !== 'world') return;
    this.playAction = null;
    this.toy = null;
    this.state = 'grabbed';
    this.onSurface = 'air';
    this.idleSleepAccum = 0;
    const piv = this.rig.anchors.grabbed?.grabPivot || [0.5, 0.22];
    this.grabOffsetX = (piv[0] - 0.5) * this.petSize;
    this.grabOffsetY = (piv[1] - 0.5) * this.petSize;
    const clamped = this._clampWorldPos(px - this.grabOffsetX, py - this.grabOffsetY);
    this.x = clamped.x;
    this.y = clamped.y;
    this.lastGrabX = px;
    this.lastGrabY = py;
    this.throwVx = 0;
    this.throwVy = 0;
    this.sSquashX.impulse(-1.4);
    this.sSquashY.impulse(1.6);
    this.sEarL.impulse(-2.2);
    this.sEarR.impulse(-2.2);
    this._speak(GRAB_LINES[Math.floor(Math.random() * GRAB_LINES.length)], 2200);
  }

  moveGrab(px, py) {
    if (this.state !== 'grabbed') return;
    const dx = px - this.lastGrabX;
    const dy = py - this.lastGrabY;
    this.lastGrabX = px;
    this.lastGrabY = py;
    this.throwVx = this.throwVx * 0.55 + dx * 32;
    this.throwVy = this.throwVy * 0.55 + dy * 32;
    this.sRot.impulse(Math.max(-0.9, Math.min(0.9, -dx * 0.045)));
    const clamped = this._clampWorldPos(px - this.grabOffsetX, py - this.grabOffsetY);
    this.x = clamped.x;
    this.y = clamped.y;
  }

  endGrab() {
    if (this.state !== 'grabbed') return;
    this.state = 'fall';
    this.onSurface = 'air';
    this.vx = Math.max(-720, Math.min(720, this.throwVx));
    this.vy = Math.max(-420, Math.min(400, this.throwVy));
  }

  getBubbleAnchor() {
    const s = this.mode === 'stage' ? Math.min(this.viewW, this.viewH) * 0.84 : this.petSize;
    if (this.mode === 'world') {
      const aboveY = this.y - s * 0.54;
      const x = Math.max(126, Math.min(this.viewW - 126, this.x));
      if (aboveY < 66) {
        return { x, y: Math.min(this.viewH - 36, this.y + s * 0.52), below: true };
      }
      return { x, y: aboveY, below: false };
    }
    return {
      x: Math.max(92, Math.min(this.viewW - 92, this.x)),
      y: Math.max(40, this.y - s * 0.54),
      below: false,
    };
  }

  spawnParticles(kind, x, y, count = 4) {
    const palette =
      kind === 'confetti'
        ? ['#5eead4', '#7cc4ff', '#c084fc', '#f472b6', '#fde047']
        : kind === 'heart'
        ? ['#ff6fa3', '#ff99be', '#ff4d8d']
        : kind === 'note'
        ? ['#a5f3fc', '#d8b4fe', '#fda4af']
        : kind === 'dust'
        ? ['rgba(220,235,255,0.65)']
        : ['#7cf7ff', '#c99bff', '#ffffff', '#62d4ff'];
    for (let i = 0; i < count; i++) {
      this.particles.push({
        kind,
        x: x + (Math.random() - 0.5) * (kind === 'dust' ? 14 : kind === 'confetti' ? 38 : 26),
        y: y + (Math.random() - 0.5) * (kind === 'dust' ? 4 : 14),
        vx: (Math.random() - 0.5) * (kind === 'confetti' ? 220 : kind === 'dust' ? 32 : 48),
        vy:
          kind === 'confetti'
            ? -(110 + Math.random() * 110)
            : kind === 'dust'
            ? -(10 + Math.random() * 14)
            : -(36 + Math.random() * 42),
        size:
          kind === 'zzz'
            ? 12
            : kind === 'note'
            ? 13
            : kind === 'confetti'
            ? 6 + Math.random() * 4
            : kind === 'dust'
            ? 3.5 + Math.random() * 2.5
            : 7 + Math.random() * 6,
        life: 0,
        maxLife: kind === 'zzz' ? 1.8 : kind === 'confetti' ? 1.55 + Math.random() * 0.55 : kind === 'dust' ? 0.45 : 0.85 + Math.random() * 0.5,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * (kind === 'confetti' ? 9.0 : kind === 'note' ? 1.2 : 3.0),
        color: kind === 'zzz' ? '#cfe6ff' : palette[i % palette.length],
        glyph: kind === 'note' ? (Math.random() < 0.5 ? '♪' : '♫') : '',
      });
    }
  }

  _pickNextBehavior() {
    const cb = this._composerBounds();
    if (this.behaviorMode === 'right-edge') {
      this._placeOnSurface('right-wall', 'cling');
      this.stateTimer = 8 + Math.random() * 6;
      return;
    }
    if (this.behaviorMode === 'left-edge') {
      this._placeOnSurface('left-wall', 'cling');
      this.stateTimer = 8 + Math.random() * 6;
      return;
    }
    if (this.mood === 'working') {
      this.state = Math.random() < 0.5 ? 'akimbo' : Math.random() < 0.5 ? 'perch' : 'sit_smile';
      this._placeOnSurface(this._groundSurface(), this.state, this.x);
      this.stateTimer = 5 + Math.random() * 4;
      return;
    }
    if (this.onSurface === 'left-wall' || this.onSurface === 'right-wall') {
      this.state = 'fall';
      this.vx = this.onSurface === 'left-wall' ? 220 : -220;
      this.vy = -260;
      this.onSurface = 'air';
      return;
    }
    if (!this.globalMode && this.onSurface === 'floor' && this.idleSleepAccum < 55) {
      const targetX = cb.left + (cb.right - cb.left) * (0.25 + Math.random() * 0.5);
      this.state = 'fall';
      this.vx = (targetX - this.x) * 1.1;
      this.vy = -620;
      this.onSurface = 'air';
      return;
    }

    const r = Math.random();
    if (r < 0.14) this.startPlayAction('akimbo');
    else if (r < 0.27) this.startPlayAction('wave');
    else if (r < 0.38) this.startPlayAction('chase_star');
    else if (r < 0.48) this.startPlayAction('play_yarn');
    else if (r < 0.57 && this.showRobot) this.startPlayAction('play_robot');
    else if (r < 0.65) this.startPlayAction('stretch');
    else if (r < 0.72) this.startPlayAction('hop_dance');
    else if (r < 0.80) this.startPlayAction('sit_swing');
    else if (r < 0.87) this.startPlayAction('perch_watch');
    else if (this.behaviorMode === 'roam' && r < 0.93) this.startPlayAction('wall_peek');
    else {
      this.state = 'walk';
      this.facing = Math.random() < 0.5 ? 1 : -1;
      if (this.x < cb.left + 80) this.facing = 1;
      if (this.x > cb.right - 80) this.facing = -1;
      this._placeOnSurface(this.globalMode ? 'floor' : 'composer', 'walk', this.x);
      this.stateTimer = 3.2 + Math.random() * 3.5;
    }
  }

  _stepPlayAction(dt) {
    const p = this.playAction;
    if (!p) return;
    p.t += dt;
    const cb = this._composerBounds();
    const s = this.petSize;
    const surfY = this.onSurface === 'floor' ? this.viewH - 4 : cb.y;
    const minX = this.onSurface === 'floor' ? s * 0.45 : cb.left + s * 0.28;
    const maxX = this.onSurface === 'floor' ? this.viewW - s * 0.45 : cb.right - s * 0.28;

    if (p.kind === 'chase_star' && this.toy) {
      this.toy.rot += dt * 3.2;
      this.toy.vy += 420 * dt;
      this.toy.y += this.toy.vy * dt;
      if (this.toy.y >= surfY - 22) {
        this.toy.y = surfY - 22;
        this.toy.vy = -175;
      }
      if (p.stage === 'chase') {
        const dx = this.toy.x - this.x;
        this.facing = dx >= 0 ? 1 : -1;
        this.x = Math.max(minX, Math.min(maxX, this.x + this.facing * 128 * dt));
        this.y = surfY - (this._anchorY('walk') - 0.5) * s;
        this.walkPhase += dt * 12.0;
        this._emitStepDust(dt, surfY);
        if (Math.abs(dx) < 38 || p.t > 3.6) {
          p.stage = 'leap';
          p.t = 0;
          this.vy = -270;
          this.sSquashX.impulse(-1.4);
          this.sSquashY.impulse(1.6);
        }
      } else if (p.stage === 'leap') {
        this.vy += 950 * dt;
        this.y += this.vy * dt;
        const groundY = surfY - (this._anchorY('happy') - 0.5) * s;
        if (p.t > 0.22 && this.toy) {
          this.spawnParticles('star', this.toy.x, this.toy.y, 10);
          this.spawnParticles('heart', this.x, this.y - s * 0.32, 3);
          this.toy = null;
          p.stage = 'celebrate';
          p.t = 0;
          this.sSquashX.impulse(1.2);
          this.sSquashY.impulse(-1.3);
          this._speak('抓到小星星啦 ✦', 2200);
        }
        if (this.y > groundY) this.y = groundY;
      } else {
        const bounce = -Math.abs(Math.sin(p.t * 6.0)) * (s * 0.045);
        this.y = surfY - (this._anchorY('idle_smile') - 0.5) * s + bounce;
        if (p.t > 1.5) {
          this.playAction = null;
          this.state = 'idle';
          this._placeOnSurface(this.onSurface === 'floor' ? 'floor' : 'composer', 'idle', this.x);
          this.stateTimer = 3.5;
        }
      }
      return;
    }

    if (p.kind === 'play_yarn' && this.toy) {
      const ty = this.toy;
      ty.x += ty.vx * dt;
      ty.rot += ty.vx * dt * 0.08;
      ty.vx *= Math.pow(0.985, dt * 60);
      ty.trail.push({ x: ty.x, y: ty.y });
      if (ty.trail.length > 10) ty.trail.shift();
      if (ty.x < cb.left + 20) {
        ty.x = cb.left + 20;
        ty.vx = Math.abs(ty.vx) * 0.8 + 70;
      } else if (ty.x > cb.right - 20) {
        ty.x = cb.right - 20;
        ty.vx = -Math.abs(ty.vx) * 0.8 - 70;
      }
      const dx = ty.x - this.x;
      this.facing = dx >= 0 ? 1 : -1;
      this.x = Math.max(minX, Math.min(maxX, this.x + this.facing * 105 * dt));
      this.y = surfY - (this._anchorY('walk') - 0.5) * s;
      this.walkPhase += dt * 10.6;
      this._emitStepDust(dt, surfY);
      if (Math.abs(dx) < 34 && p.t > 0.35) {
        p.hits++;
        p.t = 0;
        p.stage = 'pounce';
        ty.vx = (Math.random() < 0.5 ? -1 : 1) * (150 + Math.random() * 60);
        this.sSquashX.impulse(1.3);
        this.sSquashY.impulse(-1.3);
        this.spawnParticles('star', ty.x, ty.y, 4);
        if (p.hits >= 3) {
          this.toy = null;
          this.playAction = null;
          this.state = 'sit_smile';
          this._placeOnSurface(this.onSurface === 'floor' ? 'floor' : 'composer', 'sit_smile', this.x);
          this.stateTimer = 4.5;
        }
      } else if (Math.abs(dx) > 48) {
        p.stage = 'bat';
      }
      return;
    }

    if (p.kind === 'stretch') {
      const k = Math.sin((p.t / p.dur) * Math.PI);
      this.y = surfY - (this._anchorY('idle') - 0.5) * s;
      this.sSquashX.x = 1.0 - k * 0.11;
      this.sSquashY.x = 1.0 + k * 0.13;
      if (p.t >= p.dur) {
        this.sEarL.impulse(2.0);
        this.sEarR.impulse(-2.0);
        this.playAction = null;
        this.state = 'idle';
        this._placeOnSurface(this.onSurface === 'floor' ? 'floor' : 'composer', 'idle', this.x);
        this.stateTimer = 4.0;
      }
      return;
    }

    if (p.kind === 'hop_dance') {
      const cycle = p.t * 4.4;
      const hop = Math.abs(Math.sin(cycle));
      const base = surfY - (this._anchorY('happy') - 0.5) * s;
      this.y = base - hop * 22;
      if (Math.floor(cycle / Math.PI) > p.hopCount) {
        p.hopCount = Math.floor(cycle / Math.PI);
        this.sSquashX.impulse(1.1);
        this.sSquashY.impulse(-1.2);
        this.spawnParticles('note', this.x, this.y - s * 0.42, 2);
      }
      if (p.t >= p.dur) {
        this.playAction = null;
        this.state = 'idle';
        this._placeOnSurface(this.onSurface === 'floor' ? 'floor' : 'composer', 'idle', this.x);
        this.stateTimer = 4.0;
      }
      return;
    }

    if (p.kind === 'task_complete') {
      const base = surfY - (this._anchorY(this._currentPoseName()) - 0.5) * s;
      if (p.t < 2.0) {
        const hopPhase = p.t * Math.PI * 1.5;
        const hopIdx = Math.floor(hopPhase / Math.PI);
        this.y = base - Math.abs(Math.sin(hopPhase)) * 38;
        if (hopIdx > p.hopCount) {
          p.hopCount = hopIdx;
          this.sSquashX.impulse(1.45);
          this.sSquashY.impulse(-1.6);
          this.spawnParticles('confetti', this.x, this.y - s * 0.28, 8);
          this.spawnParticles('star', this.x, this.y - s * 0.34, 4);
        }
        if (!p.burst2 && p.t >= 0.8) {
          p.burst2 = true;
          this.spawnHalo(this.x, this.y, '#c084fc', s * 0.92, 0.95);
        }
      } else if (p.t < 4.2) {
        this.y = base - Math.abs(Math.sin(p.t * 6.5)) * 10;
        if (Math.random() < dt * 4.5) this.spawnParticles('star', this.x, this.y - s * 0.38, 1);
      } else {
        this.y = base;
      }
      if (p.t >= p.dur) {
        if (p.loop) {
          p.t = 0;
          p.hopCount = 0;
          p.burst2 = false;
          p.cycle = (p.cycle || 0) + 1;
          this.spawnHalo(this.x, this.y, '#5eead4', s * 0.95, 1.0);
          this.spawnHalo(this.x, this.y, '#fde047', s * 0.72, 0.78);
          this.spawnParticles('confetti', this.x, this.y - s * 0.24, 16);
          this.spawnParticles('star', this.x, this.y - s * 0.34, 6);
          const msg = p.cycle % 2 === 0
            ? p.baseBubble
            : DONE_LOOP_LINES[p.cycle % DONE_LOOP_LINES.length];
          this._speak(msg, 0, 'done');
        } else {
          this.playAction = null;
          this.mood = 'idle';
          this.state = 'idle';
          this._placeOnSurface(this.onSurface === 'floor' ? 'floor' : 'composer', 'idle', this.x);
          this.stateTimer = 4.5;
        }
      }
      return;
    }

    if (p.kind === 'need_user_action') {
      const base = surfY - (this._anchorY(this._currentPoseName()) - 0.5) * s;
      if (p.t < 1.8) {
        const hopPhase = p.t * Math.PI * 2.2;
        const hopIdx = Math.floor(hopPhase / Math.PI);
        this.y = base - Math.abs(Math.sin(hopPhase)) * 18;
        if (hopIdx > p.hopCount) {
          p.hopCount = hopIdx;
          this.sSquashX.impulse(1.1);
          this.sSquashY.impulse(-1.2);
          this.spawnHalo(this.x, this.y, '#fb923c', s * 0.88, 0.85);
        }
      } else if (p.t < 3.4) {
        this.y = base - Math.abs(Math.sin(p.t * 3.8)) * 6;
        if (Math.random() < dt * 2.2) this.spawnParticles('heart', this.x, this.y - s * 0.36, 1);
      } else {
        this.y = base - Math.abs(Math.sin(p.t * 5.2)) * 10;
        if (!p.ping2 && p.t >= 3.5) {
          p.ping2 = true;
          this.spawnHalo(this.x, this.y, '#f472b6', s * 0.86, 0.85);
        }
      }
      if (p.t >= p.dur) {
        if (p.loop) {
          p.t = 0;
          p.hopCount = 0;
          p.ping2 = false;
          p.cycle = (p.cycle || 0) + 1;
          this.spawnHalo(this.x, this.y, '#fb923c', s * 0.92, 0.95);
          const pool = p.subKind === 'choice' ? ATTN_CHOICE_LINES : ATTN_APPROVAL_LINES;
          const msg = p.cycle % 2 === 0 ? p.baseBubble : pool[p.cycle % pool.length];
          this._speak(msg, 0, 'attention');
        } else {
          this.playAction = null;
          this.mood = 'idle';
          this.state = 'idle';
          this._placeOnSurface(this.onSurface === 'floor' ? 'floor' : 'composer', 'idle', this.x);
          this.stateTimer = 4.0;
        }
      }
      return;
    }

    if (p.kind === 'akimbo' || p.kind === 'wave' || p.kind === 'talk_demo' || p.kind === 'play_robot' || p.kind === 'wink_greet') {
      const basePose = p.kind === 'akimbo' ? 'akimbo' : p.kind === 'play_robot' ? 'idle_smile' : p.kind === 'talk_demo' ? 'talk_demo' : 'wave';
      const base = surfY - (this._anchorY(basePose) - 0.5) * s;
      if (p.kind === 'play_robot') {
        this.y = base - Math.abs(Math.sin(p.t * 5.2)) * 10;
      } else if (p.kind === 'wink_greet') {
        this.y = base - Math.abs(Math.sin(p.t * 4.6)) * 9;
      } else {
        this.y = base;
      }
      if (p.t >= p.dur) {
        this.playAction = null;
        this.state = 'idle';
        this._placeOnSurface(this.onSurface === 'floor' ? 'floor' : 'composer', 'idle', this.x);
        this.stateTimer = 4.0;
      }
      return;
    }

    this.playAction = null;
    this.state = 'idle';
    this.stateTimer = 3.5;
  }

  _emitStepDust(dt, surfY) {
    this.stepDustTimer -= dt;
    if (this.stepDustTimer <= 0) {
      this.stepDustTimer = 0.24;
      this.spawnParticles('dust', this.x - this.facing * 10, surfY - 2, 1);
    }
  }

  _stepWorldPhysics(dt) {
    const cb = this._composerBounds();
    const s = this.petSize;
    this.idleSleepAccum += dt;

    if (this.state === 'grabbed') return;

    if (this.state === 'play' && this.playAction) {
      this._stepPlayAction(dt);
      return;
    }

    if (this.state === 'fall') {
      const prevBottom = this.y + (this._anchorY('idle') - 0.5) * s;
      this.vy += 1680 * dt;
      this.vx *= Math.pow(0.86, dt * 60 * 0.12);
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      const minY = 30 + s * 0.46;
      if (this.y < minY) {
        this.y = minY;
        if (this.vy < 0) this.vy = 0;
      }

      if (this.x <= s * 0.36 && this.vx < 0) {
        this._placeOnSurface('left-wall', 'cling');
        this.sSquashX.impulse(-1.4);
        this.sSquashY.impulse(1.4);
        this.stateTimer = 6.0;
        this._speak(WALL_LINES[Math.floor(Math.random() * WALL_LINES.length)], 2000);
        return;
      }
      if (this.x >= this.viewW - s * 0.36 && this.vx > 0) {
        this._placeOnSurface('right-wall', 'cling');
        this.sSquashX.impulse(-1.4);
        this.sSquashY.impulse(1.4);
        this.stateTimer = 6.0;
        this._speak(WALL_LINES[Math.floor(Math.random() * WALL_LINES.length)], 2000);
        return;
      }

      const nextBottom = this.y + (this._anchorY('idle') - 0.5) * s;
      if (!this.globalMode && this.vy > 0 && prevBottom <= cb.y + 20 && nextBottom >= cb.y && this.x >= cb.left && this.x <= cb.right) {
        const landedPose = Math.random() < 0.5 ? 'idle' : 'sit_smile';
        this.state = landedPose;
        this._placeOnSurface('composer', landedPose, this.x);
        this.sSquashX.impulse(2.1);
        this.sSquashY.impulse(-2.2);
        this.sMiniY.impulse(0.28);
        this.spawnParticles('star', this.x, cb.y, 4);
        this.stateTimer = 4.5 + Math.random() * 2.5;
        return;
      }
      if (nextBottom >= this.viewH - 4) {
        this.state = 'idle';
        this._placeOnSurface('floor', 'idle', this.x);
        this.sSquashX.impulse(2.2);
        this.sSquashY.impulse(-2.3);
        this.sMiniY.impulse(0.28);
        this.spawnParticles('star', this.x, this.viewH - 10, 4);
        this.stateTimer = 3.2;
        return;
      }
      return;
    }

    if (this.idleSleepAccum > 65 && this.mood === 'idle' && this.state !== 'sleep' && (this.onSurface === 'composer' || (this.globalMode && this.onSurface === 'floor'))) {
      this.state = 'sleep';
      this._placeOnSurface(this.globalMode ? 'floor' : 'composer', 'sleep', this.x);
      this.stateTimer = 999;
    }

    if (this.state === 'sleep') {
      this.sleepParticleTimer -= dt;
      if (this.sleepParticleTimer <= 0) {
        this.sleepParticleTimer = 1.2;
        this.spawnParticles('zzz', this.x + s * 0.24, this.y - s * 0.34, 1);
      }
      return;
    }

    if (this.state === 'walk') {
      const surfY = this.onSurface === 'floor' ? this.viewH - 4 : cb.y;
      this.x += this.facing * 56 * dt;
      this.walkPhase += dt * 8.4;
      this._emitStepDust(dt, surfY);
      const minX = this.onSurface === 'floor' ? s * 0.45 : cb.left + s * 0.28;
      const maxX = this.onSurface === 'floor' ? this.viewW - s * 0.45 : cb.right - s * 0.28;
      if (this.x <= minX) {
        this.x = minX;
        this.facing = 1;
      } else if (this.x >= maxX) {
        this.x = maxX;
        this.facing = -1;
      }
    } else if (this.state === 'cling') {
      this.y += Math.sin(this.time * 0.55) * 10 * dt;
      this.y = Math.max(30 + s * 0.48, Math.min(this.viewH - s * 0.72, this.y));
    }

    this.stateTimer -= dt;
    if (this.stateTimer <= 0) this._pickNextBehavior();
  }

  stop() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }
  }

  start() {
    if (this._rafId || this.destroyed) return;
    this.lastFrameMs = performance.now();
    const tick = (now) => {
      if (this.destroyed) return;
      const needsHighFps =
        this.state === 'grabbed' ||
        this.state === 'fall' ||
        this.state === 'walk' ||
        Boolean(this.playAction) ||
        Boolean(this.toy) ||
        this.particles.length > 0 ||
        this.halos.length > 0 ||
        this.blinkPhase > 0 ||
        now < this.talkUntil;
      if (this.idleFps > 0 && !needsHighFps && (now - this.lastFrameMs) < (1000 / this.idleFps)) {
        this._rafId = requestAnimationFrame(tick);
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastFrameMs) / 1000));
      this.lastFrameMs = now;
      this.step(dt);
      this.onAfterStep?.();
      this._rafId = requestAnimationFrame(tick);
    };
    this._rafId = requestAnimationFrame(tick);
  }

  step(dt) {
    if (!this.ready) return;
    this.time += dt;
    const now = performance.now();

    const s = this.mode === 'stage' ? Math.min(this.viewW, this.viewH) * 0.84 : this.petSize;
    if (this.mode === 'world') this._stepWorldPhysics(dt);
    else {
      this.x = this.viewW * 0.5;
      this.y = this.viewH * 0.5;
      if (this.playAction?.kind === 'task_complete') {
        this.playAction.t += dt;
        const p = this.playAction;
        if (p.t < 2.0) {
          this.y -= Math.abs(Math.sin(p.t * Math.PI * 1.5)) * 28;
          if (!p.burst2 && p.t >= 0.8) {
            p.burst2 = true;
            this.spawnHalo(this.x, this.y, '#c084fc', s * 0.62, 0.9);
          }
        } else if (p.t < 4.2) {
          this.y -= Math.abs(Math.sin(p.t * 6.5)) * 8;
        }
        if (p.t >= p.dur) {
          if (p.loop) {
            p.t = 0;
            p.burst2 = false;
            p.cycle = (p.cycle || 0) + 1;
            this.spawnHalo(this.x, this.y, '#5eead4', s * 0.62, 0.95);
            this.spawnParticles('confetti', this.x, this.y - s * 0.16, 16);
          } else {
            this.playAction = null;
            this.mood = 'idle';
            this.setStagePose('idle');
          }
        }
      } else if (this.playAction?.kind === 'need_user_action') {
        this.playAction.t += dt;
        const p = this.playAction;
        if (p.t < 1.8) {
          this.y -= Math.abs(Math.sin(p.t * Math.PI * 2.2)) * 16;
        } else if (p.t < 3.4) {
          this.y -= Math.abs(Math.sin(p.t * 3.8)) * 5;
        } else {
          this.y -= Math.abs(Math.sin(p.t * 5.2)) * 9;
          if (!p.ping2 && p.t >= 3.5) {
            p.ping2 = true;
            this.spawnHalo(this.x, this.y, '#f472b6', s * 0.58, 0.85);
          }
        }
        if (p.t >= p.dur) {
          if (p.loop) {
            p.t = 0;
            p.ping2 = false;
            p.cycle = (p.cycle || 0) + 1;
            this.spawnHalo(this.x, this.y, '#fb923c', s * 0.62, 0.95);
          } else {
            this.playAction = null;
            this.mood = 'idle';
            this.setStagePose('idle');
          }
        }
      }
      if (this.stagePose === 'walk') this.walkPhase += dt * 8.4;
      if (this.stageSleeping) {
        this.sleepParticleTimer -= dt;
        if (this.sleepParticleTimer <= 0) {
          this.sleepParticleTimer = 1.2;
          this.spawnParticles('zzz', this.x + s * 0.24, this.y - s * 0.34, 1);
        }
      }
    }

    const vxInst = (this.x - this.prevX) / dt;
    const vyInst = (this.y - this.prevY) / dt;
    this.prevX = this.x;
    this.prevY = this.y;

    // Robot follower
    let rTargetX, rTargetY;
    if (this.robotPlayTimer > 0) {
      this.robotPlayTimer -= dt;
      const ph = this.time * 3.8;
      rTargetX = this.x + Math.sin(ph) * s * 0.72;
      rTargetY = this.y - s * 0.25 + Math.sin(ph * 2.0) * s * 0.22;
    } else {
      const offX = this.onSurface === 'right-wall' ? -s * 0.58 : this.onSurface === 'left-wall' ? s * 0.58 : -s * 0.56;
      rTargetX = Math.max(28, Math.min(this.viewW - 28, this.x + offX + Math.sin(this.time * 1.1) * 10));
      rTargetY = Math.max(28, Math.min(this.viewH - 28, this.y - s * 0.22 + Math.cos(this.time * 1.6) * 8));
    }
    this.robotX += (rTargetX - this.robotX) * Math.min(1, dt * (this.robotPlayTimer > 0 ? 7.0 : 3.8));
    this.robotY += (rTargetY - this.robotY) * Math.min(1, dt * (this.robotPlayTimer > 0 ? 7.0 : 3.8));

    const nextPose = this._currentPoseName();
    if (nextPose !== this.currPoseName) {
      this.currPoseName = nextPose;
      this.sSquashX.impulse(0.6);
      this.sSquashY.impulse(-0.6);
    }

    // Ear twitch scheduler
    this.earTimer -= dt;
    if (this.earTimer <= 0) {
      this.earTimer = 2.6 + Math.random() * 3.6;
      if (Math.random() < 0.55) this.sEarL.impulse(2.0 + Math.random() * 1.4);
      else this.sEarR.impulse(2.0 + Math.random() * 1.4);
    }

    // Organic idle micro-saccades
    this.saccadeTimer -= dt;
    if (this.saccadeTimer <= 0) {
      this.saccadeTimer = 1.6 + Math.random() * 2.8;
      this.saccadeX = (Math.random() - 0.5) * 0.24;
      this.saccadeY = (Math.random() - 0.5) * 0.16;
    }

    // Gaze toward active toy OR mouse cursor + micro-saccade
    const lookTargetX = this.toy ? this.toy.x : this.cursorX;
    const lookTargetY = this.toy ? this.toy.y : this.cursorY;
    const rawGx = Math.max(-1, Math.min(1, (lookTargetX - this.x) / Math.max(160, this.viewW * 0.34)));
    const rawGy = Math.max(-1, Math.min(1, (lookTargetY - (this.y - s * 0.18)) / Math.max(160, this.viewH * 0.38)));
    const isShy = nextPose === 'idle_shy' || now < this.shyUntil;
    const gazeX = this.sGazeX.step(isShy ? 0.52 : rawGx + this.saccadeX, dt);
    const gazeY = this.sGazeY.step(isShy ? 0.28 : rawGy + this.saccadeY, dt);
    const headX = this.sHeadX.step(gazeX, dt);
    const headY = this.sHeadY.step(gazeY, dt);

    // Continuous 60fps blink curve (0.22s duration reads smoothly for hand-drawn half-blink!)
    let blinkFactor = 1.0;
    if (this.blinkPhase > 0) {
      this.blinkPhase += dt / 0.22;
      if (this.blinkPhase >= 1) {
        this.blinkPhase = 0;
        this.blinkTimer = this.doubleBlink ? 0.11 : 2.4 + Math.random() * 2.6;
        this.doubleBlink = false;
      } else {
        blinkFactor = Math.max(0, 1.0 - Math.sin(this.blinkPhase * Math.PI) * 1.15);
      }
    } else {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkPhase = 0.001;
        this.doubleBlink = Math.random() < 0.22;
      }
    }

    // Target eye openness per state (smoothly interpolated by spring!)
    let targetOpenL = blinkFactor;
    let targetOpenR = blinkFactor;
    let eyeSmile = 0.0;
    if (nextPose === 'idle_smile') {
      targetOpenL = 0.0;
      targetOpenR = 0.0;
      eyeSmile = 1.0;
    } else if (nextPose === 'idle_wink' || nextPose === 'wave') {
      targetOpenL = 0.0;
      targetOpenR = blinkFactor;
      eyeSmile = 0.9;
    } else if (nextPose === 'akimbo') {
      targetOpenL = Math.min(blinkFactor, 0.78);
      targetOpenR = Math.min(blinkFactor, 0.78);
    } else if (nextPose === 'stretch') {
      targetOpenL = 0.0;
      targetOpenR = 0.0;
      eyeSmile = 0.5;
    }
    const eyeOpenL = this.sEyeOpenL.step(targetOpenL, dt);
    const eyeOpenR = this.sEyeOpenR.step(targetOpenR, dt);

    // Lip-sync mouth target (speaks automatically while any bubble is showing!)
    let mouthTarget = 0.0;
    if (now < this.talkUntil) {
      mouthTarget = 0.25 + 0.75 * Math.abs(Math.sin(this.time * 16.0) * (0.6 + 0.4 * Math.sin(this.time * 6.7)));
    } else if (nextPose === 'wave' || nextPose === 'happy' || nextPose === 'idle_wink') {
      mouthTarget = 0.85;
    } else if (nextPose === 'idle_smile') {
      mouthTarget = 0.55;
    }
    const mouthOpen = this.sMouthOpen.step(mouthTarget, dt);

    const isSleeping = this.state === 'sleep' || this.stageSleeping;
    const sx = this.sSquashX.step(1.0, dt);
    const sy = this.sSquashY.step(1.0, dt);
    const rotTarget =
      isSleeping
        ? Math.sin(this.time * 1.1) * 0.045
        : this.state === 'grabbed'
        ? Math.max(-0.46, Math.min(0.46, -this.throwVx * 0.00055))
        : nextPose === 'akimbo'
        ? Math.sin(this.time * 2.4) * 0.025 + 0.025
        : this.mood === 'thinking'
        ? 0.055
        : nextPose === 'idle_wink' || nextPose === 'wave'
        ? -0.055 + Math.sin(this.time * 3.2) * 0.02
        : gazeX * 0.045;
    const rot = this.sRot.step(rotTarget, dt);
    const blush = this.sBlush.step((now < this.blushUntil || nextPose === 'idle_shy' || nextPose === 'wave') ? 1.0 : 0.0, dt);
    const earL = this.sEarL.step(this.mood === 'error' || isShy ? -0.14 : this.mood === 'working' ? 0.08 : 0.0, dt);
    const earR = this.sEarR.step(this.mood === 'error' || isShy ? -0.14 : this.mood === 'working' ? 0.08 : 0.0, dt);
    const miniY = this.sMiniY.step(Math.max(-0.025, Math.min(0.025, vyInst * 0.00005)) + Math.sin(this.time * 2.5) * 0.006, dt);
    const miniTilt = this.sMiniTilt.step(Math.max(-0.14, Math.min(0.14, -vxInst * 0.0004)) + Math.sin(this.time * 1.8) * 0.025, dt);
    const swayX = this.sHairX.step(Math.max(-1.4, Math.min(1.4, -vxInst * 0.0035)) + Math.sin(this.time * 1.65) * 0.35, dt);

    const isWalking =
      nextPose === 'walk' ||
      this.playAction?.kind === 'play_yarn' ||
      (this.playAction?.kind === 'chase_star' && this.playAction.stage === 'chase');

    const walkHop = isWalking
      ? -Math.abs(Math.sin(this.walkPhase)) * (s * 0.06)
      : this.state === 'happy'
      ? -Math.abs(Math.sin(this.time * 5.8)) * (s * 0.08)
      : this.state === 'perch' && this.mood === 'working'
      ? -Math.abs(Math.sin(this.time * 7.2)) * (s * 0.026)
      : 0;

    const breath = Math.sin(this.time * (isSleeping ? 1.25 : 2.1));

    if (this.use2D && this.singleCanvas) {
      const renderPose = this._animatedSpritePose(nextPose);
      const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
      const ctx = this.stageCtx;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, this.viewW, this.viewH);
      this._renderFXBg(ctx, s, nextPose);
      this._render2D(s, nextPose, renderPose, walkHop, rot, sx, sy, breath, blush, true);
      this._renderFXFg(ctx, dt, s);
      return;
    }

    this._renderFX(dt, s, nextPose);

    if (this.use2D || !this.gl || this.gl.isContextLost()) {
      const renderPose = this._animatedSpritePose(nextPose);
      this._render2D(s, nextPose, renderPose, walkHop, rot, sx, sy, breath, blush, false);
      return;
    }

    const gl = this.gl;
    gl.clear(gl.COLOR_BUFFER_BIT);

    // 1. Cat-ear robot follower
    if (this.showRobot && this.rig.extras?.robot?.[this.format]) {
      const rTex = this.textures.get(this.rig.extras.robot[this.format]);
      if (rTex) {
        gl.useProgram(this.prog);
        gl.bindVertexArray(this.mesh.vao);
        gl.uniform2f(this.u.u_viewport, this.viewW, this.viewH);
        gl.uniform1f(this.u.u_time, this.time);
        gl.uniform1f(this.u.u_isRobot, 1.0);
        gl.uniform1f(this.u.u_robotGlow, this.robotPlayTimer > 0 || this.mood === 'working' || this.mood === 'thinking' ? 1.0 : 0.25);
        gl.uniform2f(this.u.u_centerPx, this.robotX, this.robotY);
        gl.uniform1f(this.u.u_sizePx, s * 0.34);
        gl.uniform1f(this.u.u_mirrorX, 0.0);
        gl.uniform1f(this.u.u_rot, 0.0);
        gl.uniform2f(this.u.u_pivotUV, 0.5, 0.5);
        gl.uniform2f(this.u.u_scaleXY, 1.0, 1.0);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, rTex);
        gl.uniform1i(this.u.u_tex, 0);
        gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_SHORT, 0);
        gl.bindVertexArray(null);
      }
    }

    // 2. Hybrid Render: 60fps Layered Live2D Skeleton vs Pure Full-Body Special Sprite!
    if (this._useLive2DForPose(nextPose)) {
      const armPose =
        nextPose === 'walk' ||
        nextPose === 'happy' ||
        nextPose === 'stretch' ||
        this.playAction?.kind === 'chase_star' ||
        this.playAction?.kind === 'play_yarn'
          ? 'apose'
          : nextPose === 'wave' || nextPose === 'idle_wink' || nextPose === 'talk_demo'
          ? 'wave'
          : 'chin';

      const legSwing = isWalking ? Math.sin(this.walkPhase) : nextPose === 'happy' ? Math.sin(this.time * 7.8) * 0.55 : 0;
      const akimboTap = nextPose === 'akimbo' ? Math.max(0, Math.sin(this.time * 5.2)) * -14 : 0;
      const stretchArm = nextPose === 'stretch' ? Math.sin(this.time * 2.5) * 0.14 + 0.38 : 0;

      this.skelRenderer.render({
        viewW: this.viewW,
        viewH: this.viewH,
        centerX: this.x,
        centerY: this.y + walkHop,
        sizePx: s,
        mirrorX: this._mirrorX(),
        time: this.time,
        breath,
        bodyBob: isWalking ? Math.abs(Math.sin(this.walkPhase)) * -14 : 0,
        bodyRot: isWalking ? Math.sin(this.walkPhase) * 0.045 : 0,
        torsoRot: rot * 0.45,
        headRot: rot,
        headX,
        headY,
        pupilX: gazeX,
        pupilY: gazeY,
        eyeOpenL,
        eyeOpenR,
        eyeSmile,
        starEyes: nextPose === 'happy' || this.playAction?.kind === 'hop_dance' || this.playAction?.kind === 'wave',
        mouthOpen,
        blush,
        hairLagX: swayX * 0.25,
        hairWaveAmp: isWalking ? 11.0 : 6.0,
        tailSpeed: nextPose === 'happy' || nextPose === 'wave' || isWalking ? 4.6 : 2.3,
        tailAmp: nextPose === 'happy' || nextPose === 'wave' ? 0.20 : 0.12,
        tailWaveAmp: nextPose === 'happy' || nextPose === 'wave' ? 18.0 : 11.0,
        armPose,
        armRotL: isWalking ? -legSwing * 0.20 : stretchArm || Math.sin(this.time * 1.9) * 0.04 + (nextPose === 'happy' ? 0.36 : 0),
        armRotR: isWalking ? legSwing * 0.20 : -stretchArm || -Math.sin(this.time * 1.9) * 0.04 - (nextPose === 'happy' ? 0.36 : 0),
        waveArmRot: Math.sin(this.time * 9.2) * 0.14 - 0.06,
        legRotL: isWalking ? legSwing * 0.22 : 0,
        legRotR: isWalking ? -legSwing * 0.22 : (nextPose === 'akimbo' ? Math.max(0, Math.sin(this.time * 5.2)) * -0.05 : 0),
        legLiftL: isWalking ? Math.max(0, Math.sin(this.walkPhase)) * -18 : 0,
        legLiftR: isWalking ? Math.max(0, -Math.sin(this.walkPhase)) * -18 : akimboTap,
        earRotL: earL,
        earRotR: -earR,
        miniCatY: miniY,
        miniCatTilt: miniTilt,
        happyCat: nextPose === 'happy' || nextPose === 'wave' || nextPose === 'idle_smile' || nextPose === 'idle_wink',
        squashX: sx,
        squashY: sy,
      });
      return;
    }

    // Pure hand-drawn full-body multi-frame sprite rendering (zero blurring, zero slicing!)
    const fMap = this.rig.files[this.format];
    const renderPose = this._animatedSpritePose(nextPose);
    const tex = this.textures.get(fMap[renderPose] || fMap[nextPose] || fMap.idle);
    const piv = nextPose === 'grabbed' ? this.rig.anchors.grabbed?.grabPivot || [0.5, 0.22] : [0.5, this._anchorY(nextPose)];
    const isLegSwing = nextPose === 'grabbed' || nextPose === 'sit' || nextPose === 'sit_smile' ? 1.0 : 0.0;
    const kickX = nextPose === 'grabbed' ? Math.sin(this.time * 14.5) : Math.sin(this.time * 2.6) * 0.45;

    gl.useProgram(this.prog);
    gl.bindVertexArray(this.mesh.vao);
    gl.uniform2f(this.u.u_viewport, this.viewW, this.viewH);
    gl.uniform1f(this.u.u_time, this.time);
    gl.uniform1f(this.u.u_isRobot, 0.0);
    gl.uniform1f(this.u.u_blush, blush);
    gl.uniform2f(this.u.u_centerPx, this.x, this.y + walkHop);
    gl.uniform1f(this.u.u_sizePx, s);
    gl.uniform1f(this.u.u_mirrorX, this._mirrorX() ? 1.0 : 0.0);
    gl.uniform1f(this.u.u_rot, rot);
    gl.uniform2f(this.u.u_pivotUV, piv[0], piv[1]);
    gl.uniform2f(this.u.u_scaleXY, sx, sy);
    gl.uniform1f(this.u.u_breath, breath);
    gl.uniform1f(this.u.u_swayX, swayX);
    gl.uniform1f(this.u.u_earL, earL * 3.0);
    gl.uniform1f(this.u.u_earR, earR * 3.0);
    gl.uniform1f(this.u.u_miniCatY, miniY);
    gl.uniform1f(this.u.u_miniCatTilt, miniTilt);
    gl.uniform1f(this.u.u_kickX, kickX);
    gl.uniform1f(this.u.u_isLegSwing, isLegSwing);
    gl.uniform1f(this.u.u_gazeLeanX, gazeX);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(this.u.u_tex, 0);
    gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
  }

  _render2D(s, nextPose, renderPose, walkHop, rot, sx, sy, breath, blush, skipClear = false) {
    const ctx = this.stageCtx;
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!skipClear) ctx.clearRect(0, 0, this.viewW, this.viewH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // 1. Cat-ear robot follower
    const robotFile = this.rig.extras?.robot?.[this.format];
    if (this.showRobot && robotFile) {
      const rImg = this.images.get(robotFile);
      if (rImg) {
        const rs = s * 0.34;
        const rAng = Math.sin(this.time * 2.1) * 0.09;
        const rBob = Math.sin(this.time * 2.8) * rs * 0.04;
        ctx.save();
        ctx.translate(this.robotX, this.robotY + rBob);
        ctx.rotate(rAng);
        if (this.robotPlayTimer > 0 || this.mood === 'working' || this.mood === 'thinking') {
          ctx.shadowColor = 'rgba(82, 219, 255, 0.55)';
          ctx.shadowBlur = 14;
        }
        ctx.drawImage(rImg, -rs * 0.5, -rs * 0.5, rs, rs);
        ctx.restore();
      }
    }

    // 2. Pure hand-drawn full-body multi-frame chibi sprite
    const fMap = this.rig.files[this.format];
    const img = this.images.get(fMap[renderPose] || fMap[nextPose] || fMap.idle);
    if (!img) return;
    const piv = nextPose === 'grabbed' ? this.rig.anchors.grabbed?.grabPivot || [0.5, 0.22] : [0.5, this._anchorY(nextPose)];
    const px = (piv[0] - 0.5) * s;
    const py = (piv[1] - 0.5) * s;
    const mirror = this._mirrorX() ? -1 : 1;
    const breathSX = 1 + breath * 0.011;
    const breathSY = 1 - breath * 0.009;

    ctx.save();
    ctx.translate(this.x + px, this.y + walkHop + py);
    ctx.rotate(rot);
    ctx.scale(mirror * sx * breathSX, sy * breathSY);
    ctx.drawImage(img, -s * 0.5 - px, -s * 0.5 - py, s, s);
    if (blush > 0.01) {
      const a = Math.min(0.26, blush * 0.22);
      ctx.fillStyle = `rgba(255, 118, 162, ${a})`;
      for (const cx of [-0.13, 0.13]) {
        ctx.beginPath();
        ctx.ellipse(cx * s - px, 0.02 * s - py, 0.048 * s, 0.025 * s, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  _renderFXBg(ctx, s, poseName) {
    if (this.mode === 'world' && (this.onSurface === 'composer' || this.onSurface === 'floor')) {
      const ay = this._anchorY(poseName);
      const sy = this.onSurface === 'floor' ? this.viewH - 4 : this._composerBounds().y + 2;
      const dist = Math.max(0, sy - (this.y + (ay - 0.5) * s));
      const scaleFade = Math.max(0.25, 1.0 - dist / 140);
      const rx = (poseName === 'perch' || poseName === 'sleep' ? s * 0.28 : s * 0.22) * scaleFade;
      const ry = Math.max(3, s * 0.036);
      const grad = ctx.createRadialGradient(this.x, sy, 1, this.x, sy, rx);
      grad.addColorStop(0, `rgba(6, 10, 22, ${0.34 * scaleFade})`);
      grad.addColorStop(1, 'rgba(6, 10, 22, 0)');
      ctx.save();
      ctx.translate(this.x, sy);
      ctx.scale(1, ry / Math.max(1, rx));
      ctx.translate(-this.x, -sy);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(this.x, sy, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Pulsing golden-cyan aura during task_complete OR amber-coral aura during need_user_action!
    if (this.playAction?.kind === 'task_complete') {
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 7.5);
      const rAura = s * (0.48 + pulse * 0.08);
      const ag = ctx.createRadialGradient(this.x, this.y, rAura * 0.35, this.x, this.y, rAura);
      ag.addColorStop(0, `rgba(253, 224, 71, ${0.18 + pulse * 0.14})`);
      ag.addColorStop(0.65, `rgba(94, 234, 212, ${0.16 + pulse * 0.12})`);
      ag.addColorStop(1, 'rgba(192, 132, 252, 0)');
      ctx.save();
      ctx.fillStyle = ag;
      ctx.beginPath();
      ctx.arc(this.x, this.y, rAura, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (this.playAction?.kind === 'need_user_action') {
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 8.5);
      const rAura = s * (0.48 + pulse * 0.09);
      const ag = ctx.createRadialGradient(this.x, this.y, rAura * 0.30, this.x, this.y, rAura);
      ag.addColorStop(0, `rgba(251, 146, 60, ${0.22 + pulse * 0.14})`);
      ag.addColorStop(0.65, `rgba(244, 114, 182, ${0.18 + pulse * 0.12})`);
      ag.addColorStop(1, 'rgba(244, 63, 94, 0)');
      ctx.save();
      ctx.fillStyle = ag;
      ctx.beginPath();
      ctx.arc(this.x, this.y, rAura, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _renderFXFg(ctx, dt, s) {
    if (this.playAction?.kind === 'need_user_action') {
      // Bouncing amber/coral circular alert badge ('?' for choice, '!' for approval)
      const isChoice = this.playAction.subKind === 'choice';
      const bounce = Math.abs(Math.sin(this.time * 7.2)) * 6;
      const bx = this.x + s * 0.31;
      const by = this.y - s * 0.40 - bounce;
      const rad = Math.max(11, s * 0.095);
      ctx.save();
      const bg = ctx.createLinearGradient(bx - rad, by - rad, bx + rad, by + rad);
      bg.addColorStop(0, isChoice ? '#f59e0b' : '#fb923c');
      bg.addColorStop(1, '#f43f5e');
      ctx.fillStyle = bg;
      ctx.shadowColor = 'rgba(251, 146, 60, 0.72)';
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(bx, by, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#fff7ed';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${Math.round(rad * 1.28)}px "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isChoice ? '?' : '!', bx, by + 1);
      ctx.restore();
    } else if (this.playAction?.kind !== 'task_complete' && this.mood === 'thinking') {
      // Cute floating 3-dot thought indicator above right ear
      const bx = this.x + s * 0.30;
      const by = this.y - s * 0.42;
      ctx.save();
      ctx.fillStyle = 'rgba(20, 24, 42, 0.80)';
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.72)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(bx - 16, by - 9, 32, 18, 9);
      ctx.fill();
      ctx.stroke();
      for (let i = 0; i < 3; i++) {
        const bounce = Math.max(0, Math.sin(this.time * 5.6 - i * 0.9)) * 3.0;
        ctx.fillStyle = '#e9d5ff';
        ctx.beginPath();
        ctx.arc(bx - 7 + i * 7, by - bounce, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    } else if (this.playAction?.kind !== 'task_complete' && this.mood === 'working') {
      // Two subtle orbiting cyan/violet sparkles during active tool calls
      ctx.save();
      for (let i = 0; i < 2; i++) {
        const ang = this.time * 3.0 + i * Math.PI;
        const ox = this.x + Math.cos(ang) * (s * 0.42);
        const oy = this.y - s * 0.08 + Math.sin(ang * 1.0) * (s * 0.14);
        ctx.fillStyle = i === 0 ? '#5eead4' : '#c084fc';
        ctx.globalAlpha = 0.82;
        ctx.beginPath();
        ctx.arc(ox, oy, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Expanding neon celebration halo rings
    for (let i = this.halos.length - 1; i >= 0; i--) {
      const h = this.halos[i];
      h.life += dt;
      if (h.life >= h.maxLife) {
        this.halos.splice(i, 1);
        continue;
      }
      const p = h.life / h.maxLife;
      const ease = 1 - Math.pow(1 - p, 2);
      const rad = 16 + (h.maxR - 16) * ease;
      ctx.save();
      ctx.globalAlpha = Math.max(0, (1 - p) * 0.88);
      ctx.strokeStyle = h.color;
      ctx.lineWidth = Math.max(1.2, 4.5 * (1 - p));
      ctx.beginPath();
      ctx.arc(h.x, h.y, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (this.robotPlayTimer > 0 && this.showRobot) {
      ctx.save();
      ctx.strokeStyle = 'rgba(124, 247, 255, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(this.robotX, this.robotY, 22 + Math.sin(this.time * 9) * 5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (this.toy) {
      const t = this.toy;
      ctx.save();
      if (t.kind === 'star') {
        const glow = ctx.createRadialGradient(t.x, t.y, 1, t.x, t.y, 24);
        glow.addColorStop(0, 'rgba(124, 247, 255, 0.72)');
        glow.addColorStop(1, 'rgba(192, 132, 252, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(t.x, t.y, 24, 0, Math.PI * 2);
        ctx.fill();
        ctx.translate(t.x, t.y);
        ctx.rotate(t.rot);
        ctx.fillStyle = '#e6fbff';
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const ang = (k * Math.PI) / 4;
          const rad = k % 2 === 0 ? 12 : 3.8;
          if (k === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
          else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
        }
        ctx.closePath();
        ctx.fill();
      } else if (t.kind === 'yarn') {
        if (t.trail?.length > 1) {
          ctx.strokeStyle = 'rgba(192, 132, 252, 0.52)';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(t.trail[0].x, t.trail[0].y);
          for (let i = 1; i < t.trail.length; i++) ctx.lineTo(t.trail[i].x, t.trail[i].y);
          ctx.stroke();
        }
        ctx.translate(t.x, t.y);
        ctx.rotate(t.rot);
        const yg = ctx.createRadialGradient(-3, -3, 1, 0, 0, 12);
        yg.addColorStop(0, '#c4f1ff');
        yg.addColorStop(0.55, '#a78bfa');
        yg.addColorStop(1, '#6366f1');
        ctx.fillStyle = yg;
        ctx.beginPath();
        ctx.arc(0, 0, 11, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.6)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(0, 0, 8, -0.4, 2.2);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(0, 0, 6, 1.4, 4.4);
        ctx.stroke();
      }
      ctx.restore();
    }

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'confetti') {
        p.vy += 260 * dt;
        p.vx *= Math.pow(0.96, dt * 60);
      } else if (p.kind !== 'zzz' && p.kind !== 'note' && p.kind !== 'dust') {
        p.vy += 28 * dt;
      }
      p.rot += p.vrot * dt;

      const t = p.life / p.maxLife;
      const alpha = t < 0.15 ? t / 0.15 : 1.0 - (t - 0.15) / 0.85;
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.translate(p.x, p.y);
      ctx.fillStyle = p.color;
      if (p.kind === 'confetti') {
        ctx.rotate(p.rot);
        const w = p.size;
        const h = p.size * (0.45 + 0.35 * Math.abs(Math.sin(p.rot * 1.8)));
        ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      } else if (p.kind === 'zzz') {
        ctx.font = `bold ${Math.round(p.size + t * 5)}px "Segoe UI", sans-serif`;
        ctx.fillText('z', 0, 0);
      } else if (p.kind === 'note') {
        ctx.font = `bold ${Math.round(p.size + 2)}px "Segoe UI", sans-serif`;
        ctx.fillText(p.glyph, 0, 0);
      } else if (p.kind === 'dust') {
        ctx.beginPath();
        ctx.arc(0, 0, p.size * (0.7 + t * 0.9), 0, Math.PI * 2);
        ctx.fill();
      } else if (p.kind === 'heart') {
        const sz = p.size * (0.75 + 0.3 * Math.sin(t * Math.PI));
        ctx.beginPath();
        ctx.moveTo(0, sz * 0.35);
        ctx.bezierCurveTo(sz * 0.9, -sz * 0.4, sz * 0.55, -sz * 1.05, 0, -sz * 0.4);
        ctx.bezierCurveTo(-sz * 0.55, -sz * 1.05, -sz * 0.9, -sz * 0.4, 0, sz * 0.35);
        ctx.fill();
      } else {
        ctx.rotate(p.rot);
        const sz = p.size * (0.7 + 0.4 * Math.sin(t * Math.PI));
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const ang = (k * Math.PI) / 4;
          const rad = k % 2 === 0 ? sz : sz * 0.28;
          if (k === 0) ctx.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
          else ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
        }
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _renderFX(dt, s, poseName) {
    const ctx = this.fxCtx;
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.viewW, this.viewH);
    this._renderFXBg(ctx, s, poseName);
    this._renderFXFg(ctx, dt, s);
  }

  destroy() {
    this.destroyed = true;
    if (this._rafId) cancelAnimationFrame(this._rafId);
    this.skelRenderer?.destroy();
    if (!this.use2D && this.gl) {
      const gl = this.gl;
      for (const t of this.textures.values()) gl.deleteTexture(t);
      if (this.mesh) {
        gl.deleteVertexArray(this.mesh.vao);
        gl.deleteBuffer(this.mesh.vbo);
        gl.deleteBuffer(this.mesh.ebo);
      }
      if (this.prog) gl.deleteProgram(this.prog);
    }
    this.images.clear();
  }
}
