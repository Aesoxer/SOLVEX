/**
 * A small WebGL2 renderer for the 3D body of «Анатомия»: lit organs and bones, a see-through skin, turning by
 * finger, tapping to pick. The model file is made by scripts/build-anatomy.py.
 */

export type Vec = [number, number, number];
export type Kind = 'organ' | 'bone' | 'skin';
export type Mark = 'on' | 'right' | 'wrong';

export interface MeshGroup {
  part: string;
  kind: Kind;
  color: Vec;
  /** vertices and indices, and where they start in the data after the header */
  v: number;
  i: number;
  vo: number;
  io: number;
  wide: boolean;
}

export interface BodyModel {
  min: Vec;
  size: number;
  groups: MeshGroup[];
  credit: string;
  data: ArrayBuffer;
  offset: number;
}

const MAGIC = 0x4d585653; // «SVXM»

export function parseBody(data: ArrayBuffer): BodyModel {
  const view = new DataView(data);
  if (data.byteLength < 8 || view.getUint32(0, true) !== MAGIC) throw new Error('это не модель тела');
  const length = view.getUint32(4, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 8, length))) as Omit<BodyModel, 'data' | 'offset'>;
  return { ...head, data, offset: 8 + length };
}

/** positions as stored: unsigned 16 bit, 0..65535 over `size` from `min` */
export const rawPositions = (m: BodyModel, g: MeshGroup): Uint16Array => new Uint16Array(m.data, m.offset + g.vo, g.v * 3);
export const indicesOf = (m: BodyModel, g: MeshGroup): Uint16Array | Uint32Array =>
  g.wide ? new Uint32Array(m.data, m.offset + g.io, g.i) : new Uint16Array(m.data, m.offset + g.io, g.i);

/** centre and half-size of everything a part is made of, in metres */
export function boundsOf(m: BodyModel, part: string): { center: Vec; half: Vec } | null {
  const lo: Vec = [65535, 65535, 65535];
  const hi: Vec = [0, 0, 0];
  let found = false;
  for (const g of m.groups) {
    if (g.part !== part) continue;
    const p = rawPositions(m, g);
    for (let i = 0; i < p.length; i++) {
      const k = i % 3;
      const v = p[i] as number;
      if (v < (lo[k] as number)) lo[k] = v;
      if (v > (hi[k] as number)) hi[k] = v;
    }
    found = true;
  }
  if (!found) return null;
  const at = (v: number, k: number): number => (m.min[k] as number) + (v / 65535) * m.size;
  return {
    center: [0, 1, 2].map((k) => at(((lo[k] as number) + (hi[k] as number)) / 2, k)) as Vec,
    half: [0, 1, 2].map((k) => ((((hi[k] as number) - (lo[k] as number)) / 2) / 65535) * m.size) as Vec,
  };
}

/** smooth normals: the sum of the normals of the triangles round each vertex */
export function normalsOf(pos: Uint16Array, idx: Uint16Array | Uint32Array): Int8Array {
  const sum = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const a = (idx[t] as number) * 3;
    const b = (idx[t + 1] as number) * 3;
    const c = (idx[t + 2] as number) * 3;
    const ux = (pos[b] as number) - (pos[a] as number);
    const uy = (pos[b + 1] as number) - (pos[a + 1] as number);
    const uz = (pos[b + 2] as number) - (pos[a + 2] as number);
    const vx = (pos[c] as number) - (pos[a] as number);
    const vy = (pos[c + 1] as number) - (pos[a + 1] as number);
    const vz = (pos[c + 2] as number) - (pos[a + 2] as number);
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) {
      sum[v] = (sum[v] as number) + nx;
      sum[v + 1] = (sum[v + 1] as number) + ny;
      sum[v + 2] = (sum[v + 2] as number) + nz;
    }
  }
  const out = new Int8Array((pos.length / 3) * 4);
  for (let i = 0, j = 0; i < sum.length; i += 3, j += 4) {
    const len = Math.hypot(sum[i] as number, sum[i + 1] as number, sum[i + 2] as number) || 1;
    out[j] = Math.round(((sum[i] as number) / len) * 127);
    out[j + 1] = Math.round(((sum[i + 1] as number) / len) * 127);
    out[j + 2] = Math.round(((sum[i + 2] as number) / len) * 127);
  }
  return out;
}

// ── matrices (column major, as WebGL takes them) ────────────────────────────
type Mat = Float32Array;

export function perspective(fovY: number, aspect: number, near: number, far: number): Mat {
  const f = 1 / Math.tan(fovY / 2);
  return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
}

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const dot = (a: Vec, b: Vec): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export function lookAt(eye: Vec, target: Vec): { view: Mat; right: Vec; up: Vec; back: Vec } {
  const back = unit(sub(eye, target));
  const right = unit(cross([0, 1, 0], back));
  const up = cross(back, right);
  const view = new Float32Array([right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, -dot(right, eye), -dot(up, eye), -dot(back, eye), 1]);
  return { view, right, up, back };
}

export function multiply(a: Mat, b: Mat): Mat {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] = (out[c * 4 + r] as number) + (a[k * 4 + r] as number) * (b[c * 4 + k] as number);
  return out;
}

// ── the camera ──────────────────────────────────────────────────────────────
export interface Camera {
  yaw: number;
  pitch: number;
  /** height of the slice of the world that fills the canvas, metres */
  span: number;
  target: Vec;
}

export const FOV = (22 * Math.PI) / 180;
export const eyeOf = (c: Camera): Vec => {
  const d = c.span / (2 * Math.tan(FOV / 2));
  return [c.target[0] + d * Math.sin(c.yaw) * Math.cos(c.pitch), c.target[1] + d * Math.sin(c.pitch), c.target[2] + d * Math.cos(c.yaw) * Math.cos(c.pitch)];
};

/** the whole figure for bones, head and trunk for organs */
export const HOME: Record<'organ' | 'bone', Camera> = {
  organ: { yaw: 0, pitch: 0, span: 1.02, target: [0, 1.28, 0] },
  bone: { yaw: 0, pitch: 0, span: 1.86, target: [0, 0.88, 0] },
};

/** where the camera looks from for a part that is better seen from the side or from behind */
const YAW: Record<string, number> = { spine: Math.PI / 2, scapula: Math.PI, kidneys: Math.PI };

export function focusOn(model: BodyModel, part: string, kind: 'organ' | 'bone'): Camera {
  const b = boundsOf(model, part);
  if (!b) return HOME[kind];
  const home = HOME[kind];
  // near enough to see it, never so near that one loses where in the body it is
  const span = Math.min(home.span, Math.max(kind === 'organ' ? 0.42 : 0.55, Math.max(b.half[1] * 2.5, Math.max(b.half[0], b.half[2]) * 3)));
  return { yaw: YAW[part] ?? 0, pitch: 0, span, target: [b.center[0] * 0.5, b.center[1], b.center[2]] };
}

const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
export function between(a: Camera, b: Camera, t: number): Camera {
  const turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
  const mix = (x: number, y: number): number => x + (y - x) * t;
  return { yaw: a.yaw + turn * t, pitch: mix(a.pitch, b.pitch), span: mix(a.span, b.span), target: [mix(a.target[0], b.target[0]), mix(a.target[1], b.target[1]), mix(a.target[2], b.target[2])] };
}

// ── shaders ─────────────────────────────────────────────────────────────────
const VERTEX = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec4 aNormal;
uniform mat4 uVP;
uniform vec3 uMin;
uniform float uSize;
out vec3 vP;
out vec3 vN;
void main() {
  vP = uMin + aPos * uSize;
  vN = aNormal.xyz;
  gl_Position = uVP * vec4(vP, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 vP;
in vec3 vN;
uniform vec3 uEye;
uniform vec3 uKey;
uniform vec3 uFill;
uniform vec3 uColor;
uniform vec4 uTint;
uniform float uAlpha;
uniform float uGlow;
uniform float uGrain;
uniform float uSkin;
uniform vec3 uId;
uniform float uPick;
out vec4 o;
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float noise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
void main() {
  if (uPick > 0.5) {
    o = vec4(uId, 1.0);
    return;
  }
  vec3 V = normalize(uEye - vP);
  vec3 N = normalize(vN);
  if (dot(N, V) < 0.0) N = -N;
  float ndv = max(dot(N, V), 0.0);
  if (uSkin > 0.5) {
    float a = uAlpha * (0.25 + 3.2 * pow(1.0 - ndv, 2.4));
    vec3 c = uColor * (0.6 + 0.4 * max(dot(N, uKey), 0.0));
    o = vec4(c * a, a);
    return;
  }
  vec3 base = uColor * (1.0 - uGrain + 2.0 * uGrain * noise(vP * 210.0));
  float d = clamp((dot(N, uKey) + 0.3) / 1.3, 0.0, 1.0);
  float fill = max(dot(N, uFill), 0.0);
  float spec = pow(max(dot(N, normalize(uKey + V)), 0.0), 36.0) * 0.2;
  float rim = pow(1.0 - ndv, 3.0);
  vec3 c = base * (0.2 + 0.78 * d + 0.16 * fill) + spec + rim * 0.2 * vec3(0.95, 0.9, 0.95) * (0.35 + 0.65 * d);
  c += base * uGlow;
  c = mix(c, uTint.rgb * (0.4 + 0.7 * d) + spec, uTint.a);
  o = vec4(c * uAlpha, uAlpha);
}`;

const TINT: Record<Mark, [number, number, number, number]> = {
  on: [1, 1, 1, 0],
  right: [0.2, 0.82, 0.36, 0.7],
  wrong: [0.96, 0.27, 0.23, 0.7],
};

interface Drawn {
  group: MeshGroup;
  vao: WebGLVertexArrayObject;
  buffers: WebGLBuffer[];
  center: Vec;
}

export interface View {
  kind: 'organ' | 'bone';
  marks: Readonly<Record<string, Mark>>;
}

export interface Body3D {
  show(view: View): void;
  /** turns towards a part (null = the whole view) */
  focus(part: string | null): void;
  /** the part under a point of the screen (client coordinates); a marked part wins over what hides it */
  pick(x: number, y: number): string | null;
  /** whether the part lies under the point, however deep */
  hits(part: string, x: number, y: number): boolean;
  /** where on the screen the middle of a part is (for tests) */
  screenPoint(part: string): { x: number; y: number } | null;
  destroy(): void;
}

export interface Body3DOptions {
  onTap: (x: number, y: number) => void;
  /** yaw of the camera whenever it changes, so that the page can say which side is which */
  onTurn?: (yaw: number, moved: boolean) => void;
  animate: () => boolean;
}

export function createBody3D(canvas: HTMLCanvasElement, model: BodyModel, options: Body3DOptions): Body3D {
  const gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: true, alpha: true });
  if (!gl) throw new Error('WebGL2 недоступен');

  let program: WebGLProgram;
  let uniforms: Record<string, WebGLUniformLocation | null> = {};
  let drawn: Drawn[] = [];
  const parts: string[] = [...new Set(model.groups.map((g) => g.part))];
  let pickTarget: { fbo: WebGLFramebuffer; color: WebGLRenderbuffer; depth: WebGLRenderbuffer; w: number; h: number } | null = null;

  const compile = (type: number, source: string): WebGLShader => {
    const s = gl.createShader(type) as WebGLShader;
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(s) ?? 'шейдер не собрался');
    return s;
  };

  const init = (): void => {
    program = gl.createProgram() as WebGLProgram;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(program) ?? 'программа не собралась');
    uniforms = Object.fromEntries(['uVP', 'uMin', 'uSize', 'uEye', 'uKey', 'uFill', 'uColor', 'uTint', 'uAlpha', 'uGlow', 'uGrain', 'uSkin', 'uId', 'uPick'].map((n) => [n, gl.getUniformLocation(program, n)]));
    drawn = model.groups.map((group) => {
      const pos = rawPositions(model, group);
      const idx = indicesOf(model, group);
      const vao = gl.createVertexArray() as WebGLVertexArrayObject;
      gl.bindVertexArray(vao);
      const buffers = [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()] as WebGLBuffer[];
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers[0] as WebGLBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.UNSIGNED_SHORT, true, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers[1] as WebGLBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, normalsOf(pos, idx), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 4, gl.BYTE, true, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers[2] as WebGLBuffer);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      gl.bindVertexArray(null);
      const sum: Vec = [0, 0, 0];
      for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) sum[k] = (sum[k] as number) + (pos[i + k] as number);
      const center = sum.map((v, k) => (model.min[k] as number) + (v / group.v / 65535) * model.size) as Vec;
      return { group, vao, buffers, center };
    });
    pickTarget = null;
  };
  init();

  let view: View = { kind: 'organ', marks: {} };
  let camera: Camera = { ...HOME.organ };
  let tween: { from: Camera; to: Camera; at: number } | null = null;
  let markedAt = 0;
  let frame = 0;
  let dead = false;

  const size = (): { w: number; h: number } => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
    return { w: Math.max(1, Math.round(canvas.clientWidth * ratio)), h: Math.max(1, Math.round(canvas.clientHeight * ratio)) };
  };

  const setCommon = (w: number, h: number): void => {
    const eye = eyeOf(camera);
    const { view: v, right, up, back } = lookAt(eye, camera.target);
    const dist = Math.hypot(...sub(eye, camera.target));
    const vp = multiply(perspective(FOV, w / h, Math.max(0.05, dist - 2), dist + 2), v);
    // the lights turn with the camera: the side one looks at is always lit
    const key = unit([right[0] * -0.45 + up[0] * 0.55 + back[0] * 0.7, right[1] * -0.45 + up[1] * 0.55 + back[1] * 0.7, right[2] * -0.45 + up[2] * 0.55 + back[2] * 0.7]);
    const fill = unit([right[0] * 0.8 + back[0] * 0.3, right[1] * 0.8 + back[1] * 0.3, right[2] * 0.8 + back[2] * 0.3]);
    gl.useProgram(program);
    gl.uniformMatrix4fv(uniforms['uVP'] as WebGLUniformLocation, false, vp);
    gl.uniform3fv(uniforms['uMin'] as WebGLUniformLocation, model.min);
    gl.uniform1f(uniforms['uSize'] as WebGLUniformLocation, model.size);
    gl.uniform3fv(uniforms['uEye'] as WebGLUniformLocation, eye);
    gl.uniform3fv(uniforms['uKey'] as WebGLUniformLocation, key);
    gl.uniform3fv(uniforms['uFill'] as WebGLUniformLocation, fill);
  };

  const draw = (d: Drawn): void => {
    gl.bindVertexArray(d.vao);
    gl.drawElements(gl.TRIANGLES, d.group.i, d.group.wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
  };

  const render = (time: number): void => {
    frame = 0;
    if (dead || gl.isContextLost()) return;
    if (tween) {
      const t = Math.min(1, (time - tween.at) / 700);
      camera = between(tween.from, tween.to, ease(Math.max(0, t)));
      if (t >= 1) tween = null;
      turned();
    }
    const { w, h } = size();
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    setCommon(w, h);
    gl.uniform1f(uniforms['uPick'] as WebGLUniformLocation, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);

    const marked = Object.keys(view.marks).length > 0;
    const age = (time - markedAt) / 1000;
    const pulse = age < 1.6 && options.animate() ? 0.2 + 0.22 * Math.sin(age * 9) * (1 - age / 1.6) : 0.2;
    const shown = drawn.filter((d) => d.group.kind === view.kind);
    const solid = shown.filter((d) => !marked || view.marks[d.group.part]);
    const faded = shown.filter((d) => marked && !view.marks[d.group.part]);
    const paint = (d: Drawn, alpha: number): void => {
      const mark = view.marks[d.group.part];
      gl.uniform3fv(uniforms['uColor'] as WebGLUniformLocation, d.group.color);
      gl.uniform4fv(uniforms['uTint'] as WebGLUniformLocation, mark ? TINT[mark] : TINT.on);
      gl.uniform1f(uniforms['uAlpha'] as WebGLUniformLocation, alpha);
      gl.uniform1f(uniforms['uGlow'] as WebGLUniformLocation, mark ? pulse : 0);
      gl.uniform1f(uniforms['uGrain'] as WebGLUniformLocation, view.kind === 'bone' ? 0.05 : 0.09);
      gl.uniform1f(uniforms['uSkin'] as WebGLUniformLocation, 0);
      draw(d);
    };
    for (const d of solid) paint(d, 1);

    gl.depthMask(false);
    const eye = eyeOf(camera);
    const far = (d: Drawn): number => Math.hypot(...sub(d.center, eye));
    for (const d of [...faded].sort((a, b) => far(b) - far(a))) paint(d, view.kind === 'bone' ? 0.2 : 0.13);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    for (const d of drawn) {
      if (d.group.kind !== 'skin') continue;
      gl.uniform3fv(uniforms['uColor'] as WebGLUniformLocation, d.group.color);
      gl.uniform1f(uniforms['uAlpha'] as WebGLUniformLocation, view.kind === 'bone' ? 0.09 : 0.16);
      gl.uniform1f(uniforms['uSkin'] as WebGLUniformLocation, 1);
      draw(d);
    }
    gl.depthMask(true);
    gl.bindVertexArray(null);
    canvas.dataset['frames'] = String(Number(canvas.dataset['frames'] ?? 0) + 1);
    if (tween || (marked && age < 1.6 && options.animate())) request();
  };

  const request = (): void => {
    if (!frame && !dead) frame = requestAnimationFrame(render);
  };

  const turned = (): void => {
    const home = HOME[view.kind];
    options.onTurn?.(camera.yaw, Math.abs(camera.yaw) > 0.02 || Math.abs(camera.pitch) > 0.02 || Math.abs(camera.span - home.span) > 0.02);
  };

  const go = (to: Camera): void => {
    if (options.animate()) tween = { from: camera, to, at: performance.now() };
    else {
      tween = null;
      camera = to;
      turned();
    }
    request();
  };

  // ── picking: draw each part in its own colour into a hidden buffer ──
  const readAt = (x: number, y: number, list: Drawn[]): number[] => {
    const { w, h } = size();
    if (!pickTarget || pickTarget.w !== w || pickTarget.h !== h) {
      if (pickTarget) {
        gl.deleteFramebuffer(pickTarget.fbo);
        gl.deleteRenderbuffer(pickTarget.color);
        gl.deleteRenderbuffer(pickTarget.depth);
      }
      const fbo = gl.createFramebuffer() as WebGLFramebuffer;
      const color = gl.createRenderbuffer() as WebGLRenderbuffer;
      const depth = gl.createRenderbuffer() as WebGLRenderbuffer;
      gl.bindRenderbuffer(gl.RENDERBUFFER, color);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, w, h);
      gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
      pickTarget = { fbo, color, depth, w, h };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, pickTarget.fbo);
    gl.viewport(0, 0, w, h);
    const box = canvas.getBoundingClientRect();
    const px = Math.round(((x - box.left) / box.width) * w);
    const py = Math.round(h - ((y - box.top) / box.height) * h);
    // a finger is not a pixel: look a little around the point too
    const r = Math.max(2, Math.round((5 * w) / box.width));
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(px - r, py - r, 2 * r + 1, 2 * r + 1);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    setCommon(w, h);
    gl.uniform1f(uniforms['uPick'] as WebGLUniformLocation, 1);
    for (const d of list) {
      gl.uniform3f(uniforms['uId'] as WebGLUniformLocation, (parts.indexOf(d.group.part) + 1) / 255, 0, 0);
      draw(d);
    }
    const n = 2 * r + 1;
    const pixels = new Uint8Array(n * n * 4);
    gl.readPixels(px - r, py - r, n, n, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindVertexArray(null);
    // the ids found, the nearest to the point first
    const found: Array<[number, number]> = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const id = pixels[(j * n + i) * 4] as number;
      if (id > 0) found.push([Math.hypot(i - r, j - r), id]);
    }
    found.sort((a, b) => a[0] - b[0]);
    return found.map((f) => f[1]);
  };

  const pickable = (): Drawn[] => drawn.filter((d) => d.group.kind === view.kind);

  // ── fingers ──
  const down = new Map<number, { x: number; y: number }>();
  let start: { x: number; y: number; at: number } | null = null;
  let moved = 0;
  let lastTap = 0;
  const spread = (): number => {
    const [a, b] = [...down.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const zoom = (factor: number): void => {
    tween = null;
    camera = { ...camera, span: Math.min(HOME[view.kind].span * 1.15, Math.max(0.2, camera.span * factor)) };
    turned();
    request();
  };
  const turn = (dYaw: number, dPitch: number): void => {
    tween = null;
    camera = { ...camera, yaw: camera.yaw + dYaw, pitch: Math.min(0.9, Math.max(-0.9, camera.pitch + dPitch)) };
    turned();
    request();
  };
  const onDown = (e: PointerEvent): void => {
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    canvas.setPointerCapture?.(e.pointerId);
    if (down.size === 1) {
      start = { x: e.clientX, y: e.clientY, at: e.timeStamp };
      moved = 0;
    } else start = null;
  };
  const onMove = (e: PointerEvent): void => {
    const was = down.get(e.pointerId);
    if (!was) return;
    const dx = e.clientX - was.x;
    const dy = e.clientY - was.y;
    if (down.size === 2) {
      const before = spread();
      down.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const after = spread();
      if (before > 0 && after > 0) zoom(before / after);
      return;
    }
    down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved += Math.abs(dx) + Math.abs(dy);
    if (moved > 6) turn(-dx * 0.012, dy * 0.006);
  };
  const onUp = (e: PointerEvent): void => {
    down.delete(e.pointerId);
    if (!start || moved > 10 || e.timeStamp - start.at > 600 || down.size > 0) return;
    start = null;
    if (e.timeStamp - lastTap < 280) go(HOME[view.kind]);
    lastTap = e.timeStamp;
    options.onTap(e.clientX, e.clientY);
  };
  const onCancel = (e: PointerEvent): void => {
    down.delete(e.pointerId);
    start = null;
  };
  const onWheel = (e: WheelEvent): void => {
    if (!e.ctrlKey) return; // the page scrolls as usual
    e.preventDefault();
    zoom(Math.exp(e.deltaY * 0.01));
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'ArrowLeft') turn(0.25, 0);
    else if (e.key === 'ArrowRight') turn(-0.25, 0);
    else if (e.key === 'ArrowUp') turn(0, 0.12);
    else if (e.key === 'ArrowDown') turn(0, -0.12);
    else if (e.key === '+' || e.key === '=') zoom(0.85);
    else if (e.key === '-') zoom(1.18);
    else return;
    e.preventDefault();
  };
  const onLost = (e: Event): void => e.preventDefault();
  const onRestored = (): void => {
    init();
    request();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('keydown', onKey);
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);
  const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => request());
  resized?.observe(canvas);

  return {
    show(next) {
      const kindChanged = next.kind !== view.kind;
      const marksChanged = JSON.stringify(next.marks) !== JSON.stringify(view.marks);
      view = next;
      if (marksChanged) markedAt = performance.now();
      if (kindChanged) go(HOME[next.kind]);
      request();
    },
    focus(part) {
      go(part ? focusOn(model, part, view.kind) : HOME[view.kind]);
    },
    pick(x, y) {
      const marked = pickable().filter((d) => view.marks[d.group.part]);
      if (marked.length > 0) {
        const first = readAt(x, y, marked)[0];
        if (first) return parts[first - 1] ?? null;
      }
      const first = readAt(x, y, pickable())[0];
      return first ? (parts[first - 1] ?? null) : null;
    },
    hits(part, x, y) {
      return readAt(x, y, pickable().filter((d) => d.group.part === part)).length > 0;
    },
    screenPoint(part) {
      const b = boundsOf(model, part);
      if (!b) return null;
      const box = canvas.getBoundingClientRect();
      const m = multiply(perspective(FOV, box.width / box.height, 0.05, 50), lookAt(eyeOf(tween?.to ?? camera), (tween?.to ?? camera).target).view);
      const p = [0, 1, 3].map((r) => (m[r] as number) * b.center[0] + (m[4 + r] as number) * b.center[1] + (m[8 + r] as number) * b.center[2] + (m[12 + r] as number));
      return { x: box.left + (((p[0] as number) / (p[2] as number) + 1) / 2) * box.width, y: box.top + ((1 - (p[1] as number) / (p[2] as number)) / 2) * box.height };
    },
    destroy() {
      dead = true;
      if (frame) cancelAnimationFrame(frame);
      resized?.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('keydown', onKey);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      // iOS keeps only a few contexts alive: give this one back, unless the canvas is to be used again
      setTimeout(() => {
        if (!canvas.isConnected) gl.getExtension('WEBGL_lose_context')?.loseContext();
      }, 0);
    },
  };
}
