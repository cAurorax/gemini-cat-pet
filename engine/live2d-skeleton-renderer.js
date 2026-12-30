/**
 * True 60fps WebGL2 Layered Live2D Skeletal Renderer for Gemini Cat Pet (v7).
 *
 * Renders 27 surgically extracted hand-drawn RGBA layers from `rig.skeleton`
 * with hierarchical bone transforms (root -> back_hair/tail/legs/torso -> arms/head
 * -> ears/eyes/mouth/blush/bangs_fg/mini_cat), smooth mesh waves, real-time
 * eye-socket clipping with mouse-tracking heterochromia irises, real hand-drawn
 * upper-eyelash blinking, and speech-synced mouth animation!
 */

const PART_VERT_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_uv;

uniform vec2 u_viewport;
uniform vec2 u_rigOriginPx;
uniform float u_pxPerUnit;
uniform float u_rigW;
uniform float u_mirrorX;
uniform vec4 u_rect;       // x0, y0, x1, y1 in rig px
uniform vec4 u_lin;        // [a, b, c, d] -> x' = a*x + b*y + tx, y' = c*x + d*y + ty
uniform vec2 u_trans;      // [tx, ty]
uniform float u_waveX;
uniform float u_waveY;
uniform float u_waveFreq;
uniform float u_wavePhase;

out vec2 v_uv;

void main() {
  v_uv = a_uv;
  vec2 local = mix(u_rect.xy, u_rect.zw, a_uv);

  // Smooth mesh wave for fluffy tail & flowing back hair curls
  if (abs(u_waveX) > 0.001) {
    float w = a_uv.y * a_uv.y;
    local.x += sin(a_uv.y * u_waveFreq - u_wavePhase) * u_waveX * w;
  }
  if (abs(u_waveY) > 0.001) {
    float w = smoothstep(0.0, 1.0, a_uv.x);
    local.y += sin(a_uv.x * u_waveFreq - u_wavePhase) * u_waveY * w;
  }

  vec2 rigPt = vec2(
    u_lin.x * local.x + u_lin.y * local.y + u_trans.x,
    u_lin.z * local.x + u_lin.w * local.y + u_trans.y
  );

  if (u_mirrorX > 0.5) {
    rigPt.x = u_rigW - rigPt.x;
  }

  vec2 px = u_rigOriginPx + rigPt * u_pxPerUnit;
  vec2 ndc = vec2(
    (px.x / max(1.0, u_viewport.x)) * 2.0 - 1.0,
    1.0 - (px.y / max(1.0, u_viewport.y)) * 2.0
  );
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`;

const PART_FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform float u_alpha;
uniform float u_tintGlow;

void main() {
  vec4 c = texture(u_tex, v_uv);
  if (u_tintGlow > 0.001 && c.a > 0.02) {
    c.rgb += vec3(0.18, 0.28, 0.36) * u_tintGlow * c.a;
  }
  outColor = c * u_alpha;
}
`;

const EYE_FRAG_SRC = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_maskTex;
uniform sampler2D u_irisTex;
uniform float u_eyeOpen;      // 0.0 (closed) .. 1.0 (open)
uniform float u_eyeSmile;     // 0.0 (normal) .. 1.0 (curved smile ^)
uniform vec2 u_pupilOff;      // UV offset shifting iris inside socket
uniform vec4 u_irisUvMap;     // scaleX, scaleY, biasX, biasY mapping eye_mask UV -> iris UV
uniform float u_lidTopV;
uniform float u_lidBotV;
uniform vec3 u_skinColor;
uniform float u_sparkle;
uniform float u_time;

void main() {
  vec4 scl = texture(u_maskTex, v_uv);
  if (scl.a <= 0.004 || u_eyeOpen <= 0.04) {
    discard;
  }

  // Sample moving heterochromia iris strictly clipped inside sclera opening!
  vec2 shiftedMaskUv = v_uv - u_pupilOff;
  vec2 irisUv = shiftedMaskUv * u_irisUvMap.xy + u_irisUvMap.zw;
  vec4 iri = vec4(0.0);
  if (irisUv.x >= 0.0 && irisUv.x <= 1.0 && irisUv.y >= 0.0 && irisUv.y <= 1.0) {
    iri = texture(u_irisTex, irisUv);
  }

  // Premultiplied source-over: iris on sclera
  vec3 col = iri.rgb + scl.rgb * (1.0 - iri.a);
  if (u_sparkle > 0.01 && iri.a > 0.2) {
    float pulse = 0.08 + 0.14 * (0.5 + 0.5 * sin(u_time * 7.0));
    col += vec3(0.28, 0.24, 0.35) * u_sparkle * pulse * iri.a;
  }

  // Smooth descending dynamic upper eyelid edge (never smudges bangs!)
  float xn = (v_uv.x - 0.5) * 2.0;
  float arch = (1.0 - u_eyeOpen) * 0.09 * (1.0 - xn * xn) * (u_eyeSmile * 1.4 - 0.2);
  float lidV = mix(u_lidBotV - 0.05, u_lidTopV, u_eyeOpen) - arch;
  float closedCov = 1.0 - smoothstep(lidV - 0.035, lidV + 0.025, v_uv.y);

  // Subtle top lid crease shadow directly beneath eyelid edge
  float creaseShadow = exp(-pow(max(0.0, v_uv.y - lidV) / 0.09, 2.0)) * 0.18 * (1.0 - closedCov);
  col *= (1.0 - creaseShadow);

  // Replace covered upper portion with exact creamy eyelid skin
  vec3 eyelidPremul = u_skinColor;
  col = mix(col, eyelidPremul, closedCov);

  // Fade out cavity smoothly near full closure so zero white sliver peeks below lash
  float openAlpha = smoothstep(0.04, 0.16, u_eyeOpen);
  outColor = vec4(col * scl.a * openAlpha, scl.a * openAlpha);
}
`;

function compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(`L2D Shader error: ${gl.getShaderInfoLog(s)}`);
  }
  return s;
}

function linkProgram(gl, vsSrc, fsSrc, uniformNames) {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`L2D Link error: ${gl.getProgramInfoLog(prog)}`);
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  const u = {};
  for (const n of uniformNames) u[n] = gl.getUniformLocation(prog, n);
  return { prog, u };
}

function buildQuadGrid(gl, segX = 12, segY = 12) {
  const verts = [];
  const indices = [];
  for (let y = 0; y <= segY; y++) {
    for (let x = 0; x <= segX; x++) verts.push(x / segX, y / segY);
  }
  const stride = segX + 1;
  for (let y = 0; y < segY; y++) {
    for (let x = 0; x < segX; x++) {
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

// 2D affine matrix: { a, b, c, d, tx, ty } mapping (x,y) -> (a*x+b*y+tx, c*x+d*y+ty)
const IDENT = { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };

function mul(p, m) {
  return {
    a: p.a * m.a + p.b * m.c,
    b: p.a * m.b + p.b * m.d,
    c: p.c * m.a + p.d * m.c,
    d: p.c * m.b + p.d * m.d,
    tx: p.a * m.tx + p.b * m.ty + p.tx,
    ty: p.c * m.tx + p.d * m.ty + p.ty,
  };
}

function makeBone(parent, pivot, tx = 0, ty = 0, rot = 0, sx = 1, sy = 1) {
  const ca = Math.cos(rot);
  const sa = Math.sin(rot);
  const a = ca * sx;
  const b = -sa * sy;
  const c = sa * sx;
  const d = ca * sy;
  const px = pivot[0];
  const py = pivot[1];
  const local = {
    a,
    b,
    c,
    d,
    tx: px + tx - (a * px + b * py),
    ty: py + ty - (c * px + d * py),
  };
  return parent ? mul(parent, local) : local;
}

export class Live2DSkeletonRenderer {
  constructor(gl, skeleton, texturesMap) {
    this.gl = gl;
    this.skel = skeleton;
    this.textures = texturesMap;

    const commonUniforms = [
      'u_viewport', 'u_rigOriginPx', 'u_pxPerUnit', 'u_rigW', 'u_mirrorX',
      'u_rect', 'u_lin', 'u_trans', 'u_waveX', 'u_waveY', 'u_waveFreq', 'u_wavePhase',
    ];
    this.partProg = linkProgram(gl, PART_VERT_SRC, PART_FRAG_SRC, [
      ...commonUniforms, 'u_tex', 'u_alpha', 'u_tintGlow',
    ]);
    this.eyeProg = linkProgram(gl, PART_VERT_SRC, EYE_FRAG_SRC, [
      ...commonUniforms, 'u_maskTex', 'u_irisTex', 'u_eyeOpen', 'u_eyeSmile',
      'u_pupilOff', 'u_irisUvMap', 'u_lidTopV', 'u_lidBotV', 'u_skinColor', 'u_sparkle', 'u_time',
    ]);
    this.mesh = buildQuadGrid(gl, 12, 12);
  }

  _drawPart(key, mat, opts = {}) {
    const part = this.skel.parts[key];
    if (!part) return;
    const tex = this.textures.get(part.file);
    if (!tex) return;
    const gl = this.gl;
    const u = this.partProg.u;
    const r = part.rect;
    gl.useProgram(this.partProg.prog);
    gl.uniform2f(u.u_viewport, opts.viewW, opts.viewH);
    gl.uniform2f(u.u_rigOriginPx, opts.originX, opts.originY);
    gl.uniform1f(u.u_pxPerUnit, opts.pxPerUnit);
    gl.uniform1f(u.u_rigW, this.skel.rigW);
    gl.uniform1f(u.u_mirrorX, opts.mirrorX ? 1.0 : 0.0);
    gl.uniform4f(u.u_rect, r[0], r[1], r[2], r[3]);
    gl.uniform4f(u.u_lin, mat.a, mat.b, mat.c, mat.d);
    gl.uniform2f(u.u_trans, mat.tx, mat.ty);
    gl.uniform1f(u.u_waveX, opts.waveX || 0);
    gl.uniform1f(u.u_waveY, opts.waveY || 0);
    gl.uniform1f(u.u_waveFreq, opts.waveFreq || 3.2);
    gl.uniform1f(u.u_wavePhase, opts.wavePhase || 0);
    gl.uniform1f(u.u_alpha, opts.alpha !== undefined ? opts.alpha : 1.0);
    gl.uniform1f(u.u_tintGlow, opts.tintGlow || 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(u.u_tex, 0);
    gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_SHORT, 0);
  }

  _drawEye(side, headMat, p, baseOpts) {
    const info = this.skel.eyes[side];
    const maskKey = `eye_mask_${side}`;
    const irisKey = p.starEyes ? `iris_star_${side}` : `iris_${side}`;
    const lashKey = `lash_${side}`;
    const maskPart = this.skel.parts[maskKey];
    const irisPart = this.skel.parts[irisKey];
    if (!info || !maskPart || !irisPart) return;

    const maskTex = this.textures.get(maskPart.file);
    const irisTex = this.textures.get(irisPart.file);
    if (!maskTex || !irisTex) return;

    const openVal = Math.max(0, Math.min(1, side === 'l' ? p.eyeOpenL : p.eyeOpenR));
    const mr = maskPart.rect;
    const ir = irisPart.rect;
    const mw = Math.max(1, mr[2] - mr[0]);
    const mh = Math.max(1, mr[3] - mr[1]);
    const iw = Math.max(1, ir[2] - ir[0]);
    const ih = Math.max(1, ir[3] - ir[1]);

    // Map mask UV -> iris UV accurately
    const scaleX = mw / iw;
    const scaleY = mh / ih;
    const biasX = (mr[0] - ir[0]) / iw;
    const biasY = (mr[1] - ir[1]) / ih;

    const lidTopV = Math.max(0, Math.min(1, (info.cavityTopY - mr[1]) / mh));
    const lidBotV = Math.max(0, Math.min(1, (info.cavityBotY - mr[1]) / mh));

    // Parallax child matrix for eye layer inside head
    const eyeMat = makeBone(headMat, info.center, p.headX * 0.34, p.headY * 0.34, 0, 1, 1);

    const gl = this.gl;
    const u = this.eyeProg.u;
    gl.useProgram(this.eyeProg.prog);
    gl.uniform2f(u.u_viewport, baseOpts.viewW, baseOpts.viewH);
    gl.uniform2f(u.u_rigOriginPx, baseOpts.originX, baseOpts.originY);
    gl.uniform1f(u.u_pxPerUnit, baseOpts.pxPerUnit);
    gl.uniform1f(u.u_rigW, this.skel.rigW);
    gl.uniform1f(u.u_mirrorX, baseOpts.mirrorX ? 1.0 : 0.0);
    gl.uniform4f(u.u_rect, mr[0], mr[1], mr[2], mr[3]);
    gl.uniform4f(u.u_lin, eyeMat.a, eyeMat.b, eyeMat.c, eyeMat.d);
    gl.uniform2f(u.u_trans, eyeMat.tx, eyeMat.ty);
    gl.uniform1f(u.u_waveX, 0);
    gl.uniform1f(u.u_waveY, 0);
    gl.uniform1f(u.u_waveFreq, 1);
    gl.uniform1f(u.u_wavePhase, 0);
    gl.uniform1f(u.u_eyeOpen, openVal);
    gl.uniform1f(u.u_eyeSmile, p.eyeSmile || 0);
    // Shift iris inside socket cleanly (max ~7px on 1333px rig, auto-scaled for 512px chibi!)
    const uScale = this.skel.rigH / 1333.0;
    const pox = (p.pupilX || 0) * (baseOpts.mirrorX ? -1 : 1) * (7.2 * uScale) / mw;
    const poy = (p.pupilY || 0) * (4.2 * uScale) / mh;
    gl.uniform2f(u.u_pupilOff, pox, poy);
    gl.uniform4f(u.u_irisUvMap, scaleX, scaleY, biasX, biasY);
    gl.uniform1f(u.u_lidTopV, lidTopV);
    gl.uniform1f(u.u_lidBotV, lidBotV);
    gl.uniform3f(u.u_skinColor, info.skinColor[0], info.skinColor[1], info.skinColor[2]);
    gl.uniform1f(u.u_sparkle, p.starEyes ? 1.0 : 0.0);
    gl.uniform1f(u.u_time, p.time || 0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, maskTex);
    gl.uniform1i(u.u_maskTex, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, irisTex);
    gl.uniform1i(u.u_irisTex, 1);
    gl.drawElements(gl.TRIANGLES, this.mesh.count, gl.UNSIGNED_SHORT, 0);

    // Draw REAL untouched hand-drawn upper eyelash riding smoothly down along eyelid seam!
    const lashPart = this.skel.parts[lashKey];
    if (lashPart) {
      const lashPad = Math.max(2, Math.round(8 * (this.skel.rigH / 1333.0)));
      const lashDrop = (1.0 - openVal) * Math.max(3, info.cavityBotY - info.lashBotY - lashPad);
      const syFlat = 1.0 - (1.0 - openVal) * 0.45;
      const lashAnchor = [info.center[0], lashPart.rect[3]];
      const lashMat = makeBone(eyeMat, lashAnchor, 0, lashDrop, 0, 1.0, syFlat);
      this._drawPart(lashKey, lashMat, baseOpts);
    }
  }

  /**
   * Draw full hierarchical Live2D skeleton for one frame.
   */
  render(params) {
    const gl = this.gl;
    const sk = this.skel;
    const pv = sk.pivots;
    const s = params.sizePx * (sk.displayScale || 1.0);
    const uScale = sk.rigH / 1333.0;
    const pxPerUnit = s / sk.rigH;
    const originX = params.centerX - (sk.rigW * 0.5) * pxPerUnit;
    const originY = params.centerY - (sk.rigH * 0.5) * pxPerUnit;
    const headPivot = pv.headCenter || [sk.rigW * 0.5, sk.rigH * 0.35];

    const baseOpts = {
      viewW: params.viewW,
      viewH: params.viewH,
      originX,
      originY,
      pxPerUnit,
      mirrorX: Boolean(params.mirrorX),
    };

    const t = params.time || 0;
    const breath = params.breath || 0;
    const hx = (params.headX || 0) * (params.mirrorX ? -1 : 1);
    const hy = params.headY || 0;

    // 1. Root bone (pelvis/hip bounce, squash-stretch, overall body lean)
    const root = makeBone(
      IDENT,
      pv.root,
      0,
      (params.bodyBob || 0) * uScale,
      params.bodyRot || 0,
      params.squashX || 1,
      params.squashY || 1
    );

    // 2. Torso bone (breathing chest expansion + subtle torso tilt)
    const torso = makeBone(
      root,
      pv.root,
      hx * 2.5 * uScale,
      breath * -3.5 * uScale,
      params.torsoRot || hx * 0.025,
      1 + breath * 0.014,
      1 + breath * 0.010
    );

    // 3. Head bone (child of torso at neck pivot)
    const head = makeBone(
      torso,
      pv.neck,
      hx * 4.5 * uScale,
      (hy * 3.0 + breath * -2.0) * uScale,
      params.headRot || 0,
      1,
      1
    );

    // 4. Back hair (inverse 2.5D X parallax + pendulum lag + smooth lower-curl wave)
    const backHair = makeBone(
      head,
      headPivot,
      (-hx * 6.5 + (params.hairLagX || 0) * 14) * uScale,
      -hy * 2.0 * uScale,
      (params.hairLagX || 0) * -0.05,
      1,
      1
    );

    // 5. Tail (smooth continuous wave wag!)
    const tail = makeBone(
      root,
      pv.tail,
      0,
      0,
      Math.sin(t * (params.tailSpeed || 2.2)) * (params.tailAmp || 0.14),
      1,
      1
    );

    // 6. Legs (real alternating walking stride / foot tap tucked cleanly behind skirt!)
    const legL = makeBone(root, pv.hipL, 0, (params.legLiftL || 0) * uScale, params.legRotL || 0, 1, 1);
    const legR = makeBone(root, pv.hipR, 0, (params.legLiftR || 0) * uScale, params.legRotR || 0, 1, 1);

    // 7. Ears (independent twitch springs!)
    const earL = makeBone(head, pv.earL, -hx * 3.0 * uScale, 0, params.earRotL || 0, 1, 1);
    const earR = makeBone(head, pv.earR, -hx * 3.0 * uScale, 0, params.earRotR || 0, 1, 1);

    // 8. Head-top white kitten (independent bounce & tilt inertia!)
    const miniCat = makeBone(
      head,
      pv.miniCat,
      hx * 2.5 * uScale,
      (params.miniCatY || 0) * 160 * uScale,
      params.miniCatTilt || 0,
      1,
      1
    );

    gl.bindVertexArray(this.mesh.vao);

    // Layer order (back -> front):
    this._drawPart('back_hair', backHair, {
      ...baseOpts,
      waveX: (params.hairWaveAmp || 6.5) * uScale,
      waveFreq: 3.6,
      wavePhase: t * 2.1,
    });
    this._drawPart('tail', tail, {
      ...baseOpts,
      waveY: (params.tailWaveAmp || 12.0) * uScale,
      waveFreq: 3.0,
      wavePhase: t * (params.tailSpeed || 2.2) * 1.4,
    });
    this._drawPart('leg_l', legL, baseOpts);
    this._drawPart('leg_r', legR, baseOpts);

    if (params.armPose === 'apose') {
      const armL = makeBone(torso, pv.shoulderL, 0, 0, params.armRotL || 0, 1, 1);
      const armR = makeBone(torso, pv.shoulderR, 0, 0, params.armRotR || 0, 1, 1);
      this._drawPart('arm_l', armL, baseOpts);
      this._drawPart('arm_r', armR, baseOpts);
      this._drawPart('torso_apose', torso, baseOpts);
    } else if (params.armPose === 'wave') {
      this._drawPart('torso_wave', torso, baseOpts);
      const waveArm = makeBone(torso, pv.waveShoulderL, 0, 0, params.waveArmRot || 0, 1, 1);
      this._drawPart('arm_wave_l', waveArm, baseOpts);
    } else {
      this._drawPart('torso_chin', torso, baseOpts);
    }

    this._drawPart('ear_l', earL, baseOpts);
    this._drawPart('ear_r', earR, baseOpts);
    this._drawPart('head_base', head, baseOpts);

    const eyeParams = {
      ...params,
      headX: hx * uScale,
      headY: hy * uScale,
    };
    this._drawEye('l', head, eyeParams, baseOpts);
    this._drawEye('r', head, eyeParams, baseOpts);

    // Lip-sync mouth (crossfades cleanly between smile & open :D)
    const mouthOpen = Math.max(0, Math.min(1, params.mouthOpen || 0));
    const mouthMat = makeBone(head, pv.mouth, hx * 4.0 * uScale, hy * 2.5 * uScale, 0, 1, 0.72 + mouthOpen * 0.36);
    if (mouthOpen > 0.16) {
      const openMat = makeBone(head, pv.mouth, hx * 4.0 * uScale, hy * 2.5 * uScale, 0, 0.88 + mouthOpen * 0.14, 0.45 + mouthOpen * 0.58);
      this._drawPart('mouth_open', openMat, { ...baseOpts, alpha: Math.min(1, mouthOpen * 1.6) });
      if (mouthOpen < 0.45) {
        this._drawPart('mouth_smile', mouthMat, { ...baseOpts, alpha: (0.45 - mouthOpen) / 0.45 });
      }
    } else {
      this._drawPart('mouth_smile', makeBone(head, pv.mouth, hx * 4.0 * uScale, hy * 2.5 * uScale, 0, 1, 1), baseOpts);
    }

    // Soft rosy cheek blush fade
    if ((params.blush || 0) > 0.01) {
      const blushMat = makeBone(head, pv.mouth, hx * 3.8 * uScale, hy * 2.5 * uScale, 0, 1, 1);
      this._drawPart('blush', blushMat, { ...baseOpts, alpha: Math.min(1, params.blush) });
    }

    // Crisp foreground bangs ALWAYS drawn on top of eyes!
    const bangsMat = makeBone(head, headPivot, hx * 4.8 * uScale, hy * 2.2 * uScale, 0, 1, 1);
    this._drawPart('bangs_fg', bangsMat, baseOpts);

    // Independent head-top white kitten!
    const catKey = params.happyCat ? 'mini_cat_happy' : 'mini_cat_idle';
    this._drawPart(catKey, miniCat, baseOpts);

    gl.bindVertexArray(null);
  }

  destroy() {
    const gl = this.gl;
    if (!gl) return;
    gl.deleteVertexArray(this.mesh.vao);
    gl.deleteBuffer(this.mesh.vbo);
    gl.deleteBuffer(this.mesh.ebo);
    gl.deleteProgram(this.partProg.prog);
    gl.deleteProgram(this.eyeProg.prog);
  }
}
