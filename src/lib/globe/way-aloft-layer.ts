import type { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap } from "maplibre-gl";
import { EARTH_RADIUS_M } from "../geo";
import type { AloftPoint, WayAloft } from "../journey-aloft";
import { metres } from "../journey-procedure";
import { THEMES, type ThemeKey } from "../scene/theme";
import { PALETTES } from "./map-style";

/**
 * The followed flight's way left drawn in the air in the En-route view's 3D cameras (docs/adr/0002-en-route-custom-layer.md):
 * the dashed estimate at the aircraft's height and down to the approach, the published climb-out and approach solid at
 * their own heights (wayAloft), in the colours Map draws them in. On Map the map's own line layers draw the way left on
 * the ground; in a 3D camera this layer replaces them, so Side, which looks level at wing height, sees the line beside
 * the aircraft rather than a ground track kilometres under its view.
 *
 * A MapLibre custom layer in the map's own WebGL2 context, as the aircraft's is: placed in doubles on the CPU (the
 * points relative to the aircraft, in metres there, composed with MapLibre's matrix before it goes to the GPU), drawn
 * with depth test and write against the map's depth (terrain in front hides it; the haze, drawn after it by the
 * aircraft's layer, counts its shells against the line, not the sky behind it). A ribbon a few pixels wide on screen
 * whatever the distance, every part in one draw call; once a frame the CPU projects its few hundred points to count the
 * dashes in pixels along the screen, and refills one small buffer with them.
 */

export const WAY_ALOFT_LAYER = "journey-aloft";
/** The aircraft's layer (en-route-layer.ts's EN_ROUTE_LAYER), which must stay the map's topmost: this one goes under it. */
export const ABOVE_WAY_ALOFT = "en-route-aircraft";

/** The parts, in the order they are numbered in the buffer. */
export const PARTS = ["left", "climbOut", "approach"] as const;
export type Part = (typeof PARTS)[number];

/** Each part's line and the halo round it, CSS px across; the estimate thinner, as on Map. */
export const WIDTHS: Record<Part, { line: number; halo: number }> = {
  left: { line: 2.5, halo: 1 },
  climbOut: { line: 3.5, halo: 1.5 },
  approach: { line: 3.5, halo: 1.5 },
};
/** Each part's opacity, and its halo's (Map's casing's). The estimate is more opaque than on Map: in the air it has no map round it to read against. */
const ALPHA: Record<Part, number> = { left: 0.85, climbOut: 0.95, approach: 0.95 };
const HALO_ALPHA = 0.7;
/** The estimate's dashes: one dash and gap this long on screen, CSS px, near and far. */
export const DASH_PX = 16;

/** MapLibre's Earth (geo.ts's radius is its earthRadius), which its Mercator units are measured on. */
const CIRCUMFERENCE_M = 2 * Math.PI * EARTH_RADIUS_M;

/** MapLibre's Mercator coordinates of a point (MercatorCoordinate.fromLngLat): x east and y south across the world's 1, z its height in the same units there. */
export function mercator([lon, lat, alt]: readonly number[]): [number, number, number] {
  const x = (180 + lon) / 360;
  const y = (180 - (180 / Math.PI) * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))) / 360;
  return [x, y, alt / (CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180))];
}

/** Floats per vertex: position and the points before and after it (all three in metres from the anchor), side, part. */
const STRIDE = 11;

/** The longest piece the way is cut into, metres: short enough that the dashes, counted on screen at its points, run even. */
const PIECE_MAX_M = 2000;
/** The shortest, at the aircraft, where Cockpit's eye is: the pieces grow a quarter as long as the way already run. */
const PIECE_MIN_M = 50;

/** The ribbon's buffers, and where it is anchored: the first point, in Mercator, and a metre there in Mercator's units. */
export interface Ribbon {
  vertices: Float32Array;
  indices: Uint16Array;
  anchor: [number, number, number];
  metre: number;
  /** Each point in metres from the anchor (Mercator's axes: x east, y south, z up), with its part, in the order flown. */
  points: { at: [number, number, number]; part: Part }[];
}

/**
 * A part's line cut into pieces no longer than a quarter of the way run before them (from `along`, metres, at its
 * first point), between PIECE_MIN_M and PIECE_MAX_M: fine at the aircraft, where the eye is near, longer on.
 */
export function pieces(line: readonly AloftPoint[], along: number): AloftPoint[] {
  const out: AloftPoint[] = line.length ? [line[0]] : [];
  let run = along;
  for (let k = 1; k < line.length; k++) {
    const [a, b] = [line[k - 1], line[k]];
    const length = metres(a, b);
    const piece = (done: number) => Math.min(PIECE_MAX_M, Math.max(PIECE_MIN_M, (run + done) / 4));
    for (let done = piece(0); done < length - 1; done += piece(done)) {
      const t = done / length;
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
    out.push(b);
    run += length;
  }
  return out;
}

/**
 * The way's ribbon: each part's points (cut into pieces) twice over, one each side of the line, the shader spreading
 * them a few pixels apart across it on screen, with the points before and after each, and two triangles a piece.
 * The parts are not joined. Null with nothing to draw.
 */
export function ribbon(way: WayAloft): Ribbon | null {
  // In the order they are flown, so the anchor is the aircraft.
  const flown = PARTS.map((part) => ({ part, line: way[part] }))
    .filter(({ line }) => line.length > 1)
    .sort((a, b) => order(a.part) - order(b.part));
  const first = flown[0]?.line[0];
  if (!first) return null;
  let along = 0;
  const parts = flown.map(({ part, line }) => {
    const cut = pieces(line, along);
    for (let k = 1; k < line.length; k++) along += metres(line[k - 1], line[k]);
    return { part, line: cut };
  });
  const anchor = mercator(first);
  const metre = 1 / (CIRCUMFERENCE_M * Math.cos((first[1] * Math.PI) / 180));
  const local = (p: AloftPoint): [number, number, number] => {
    const m = mercator(p);
    return [(m[0] - anchor[0]) / metre, (m[1] - anchor[1]) / metre, (m[2] - anchor[2]) / metre];
  };
  const count = parts.reduce((n, { line }) => n + line.length, 0);
  const vertices = new Float32Array(count * 2 * STRIDE);
  const indices = new Uint16Array(parts.reduce((n, { line }) => n + (line.length - 1) * 6, 0));
  const points: Ribbon["points"] = [];
  let v = 0;
  let i = 0;
  for (const { part, line } of parts) {
    const at = line.map(local);
    const id = PARTS.indexOf(part);
    for (let k = 0; k < line.length; k++) {
      const prev = at[Math.max(0, k - 1)];
      const next = at[Math.min(line.length - 1, k + 1)];
      for (const side of [-1, 1]) {
        vertices.set([...at[k], ...prev, ...next, side, id], (v + (side < 0 ? 0 : 1)) * STRIDE);
      }
      if (k > 0) {
        indices.set([v - 2, v - 1, v, v, v - 1, v + 1], i);
        i += 6;
      }
      points.push({ at: at[k], part });
      v += 2;
    }
  }
  return { vertices, indices, anchor, metre, points };
}

/** The most one piece adds to the pixels along: a point just in front of the eye stands far off the screen. */
const PIECE_MAX_PX = 4000;

/**
 * Where each point stands on screen this frame (`clip` takes the ribbon's metres to clip space; `width` and `height`
 * are the screen's, px), null behind the eye, and the pixels along the line on screen from the first point to it,
 * which the dashes are counted in. A point behind the eye adds nothing: it holds the count of its neighbour in front,
 * so the piece reaching it holds one value and draws no dash it cannot place. A new part carries the count on.
 */
export function screenAlong(clip: readonly number[], points: Ribbon["points"], width: number, height: number): { screen: ([number, number] | null)[]; along: Float32Array } {
  const screen = points.map(({ at }): [number, number] | null => {
    const [x, y, , w] = [0, 1, 2, 3].map((r) => clip[r] * at[0] + clip[4 + r] * at[1] + clip[8 + r] * at[2] + clip[12 + r]);
    return w > 1e-6 ? [((x / w + 1) / 2) * width, ((1 - y / w) / 2) * height] : null;
  });
  const along = new Float32Array(points.length);
  let run = 0;
  let last: [number, number] | null = null;
  let lastPart: Part | null = null;
  for (let k = 0; k < points.length; k++) {
    const s = screen[k];
    if (points[k].part !== lastPart) last = null;
    lastPart = points[k].part;
    if (s && last) run += Math.min(PIECE_MAX_PX, Math.hypot(s[0] - last[0], s[1] - last[1]));
    if (s) last = s;
    along[k] = run;
  }
  return { screen, along };
}

/** The order the parts are flown in: the climb-out, the estimate, the approach. */
const order = (part: Part) => (part === "climbOut" ? 0 : part === "left" ? 1 : 2);

const VERTEX = `#version 300 es
in vec3 a_pos;
in vec3 a_prev;
in vec3 a_next;
in float a_side;
in float a_part;
in float a_px;
uniform mat4 u_matrix;
uniform vec2 u_viewport;
// Each part's half width, device px, by its number (its place in PARTS).
uniform float u_half[3];
out float v_side;
out float v_part;
// The pixels along on screen, times w, and w: their ratio, per fragment, is interpolated straight across the screen.
out float v_px_w;
out float v_w;
// A neighbour behind the eye, brought along its segment toward the point until it is in front, so its direction on screen holds.
vec4 inFront(vec4 c, vec4 o) {
  float near = c.w * 0.01;
  if (o.w >= near) return o;
  return mix(c, o, (c.w - near) / (c.w - o.w));
}
void main() {
  v_side = a_side;
  v_part = a_part;
  vec4 c = u_matrix * vec4(a_pos, 1.0);
  v_px_w = a_px * c.w;
  v_w = c.w;
  // Behind the eye: the GPU clips the segment to the near plane, so the ribbon narrows to it there.
  if (c.w <= 0.0) {
    gl_Position = c;
    return;
  }
  vec4 p = inFront(c, u_matrix * vec4(a_prev, 1.0));
  vec4 n = inFront(c, u_matrix * vec4(a_next, 1.0));
  vec2 half_viewport = u_viewport * 0.5;
  vec2 d = n.xy / n.w * half_viewport - p.xy / p.w * half_viewport;
  d = length(d) > 1e-6 ? normalize(d) : vec2(1.0, 0.0);
  float half_width = u_half[int(a_part + 0.5)];
  vec2 offset = vec2(-d.y, d.x) * a_side * half_width;
  gl_Position = vec4(c.xy + offset / half_viewport * c.w, c.z, c.w);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in float v_side;
in float v_part;
in float v_px_w;
in float v_w;
uniform vec3 u_colour[3];
uniform vec3 u_alpha;
uniform vec3 u_inner;
uniform vec4 u_halo;
uniform float u_dash;
out vec4 fragColor;
void main() {
  int part = int(v_part + 0.5);
  // The estimate's dashes, counted in pixels along the line on screen (screenAlong): as long near as far, as on Map.
  if (part == ${PARTS.indexOf("left")} && fract(v_px_w / v_w / u_dash) > 0.55) discard;
  float across = abs(v_side);
  float aa = max(fwidth(v_side), 1e-4);
  float inner = u_inner[part];
  float line = 1.0 - smoothstep(inner - aa, inner, across);
  float alpha = mix(u_halo.a, u_alpha[part], line) * (1.0 - smoothstep(1.0 - aa, 1.0, across));
  if (alpha <= 0.0) discard;
  fragColor = vec4(mix(u_halo.rgb, u_colour[part], line), alpha);
}`;

/** A CSS colour (#rrggbb, or rgba()/rgb()) as RGB 0 to 1 and its alpha. */
export function rgba(css: string): [number, number, number, number] {
  const m = /^rgba?\(([^)]+)\)$/.exec(css.trim());
  if (m) {
    const [r, g, b, a = "1"] = m[1].split(",").map((s) => s.trim());
    return [Number(r) / 255, Number(g) / 255, Number(b) / 255, Number(a)];
  }
  const n = parseInt(css.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, 1];
}

/** Each part's colour in `key`'s theme, as Map draws the way left: the estimate in the followed flight's dot colour, the climb-out departing, the approach arriving; the halo is Map's casing. */
export function wayColours(key: ThemeKey): { parts: Record<Part, string>; halo: string } {
  const aircraft = THEMES[key].aircraft;
  return { parts: { left: PALETTES[key].dot, climbOut: aircraft.departing, approach: aircraft.arriving }, halo: PALETTES[key].halo };
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`way aloft: shader failed: ${gl.getShaderInfoLog(shader)}`);
  return shader;
}

function link(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram()!;
  const vs = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`way aloft: program failed: ${gl.getProgramInfoLog(program)}`);
  return program;
}

const UNIFORMS = ["matrix", "viewport", "half", "colour", "alpha", "inner", "halo", "dash"] as const;

export class WayAloftLayer implements CustomLayerInterface {
  readonly id = WAY_ALOFT_LAYER;
  readonly type = "custom" as const;
  readonly renderingMode = "3d" as const;
  /** The layer it is added under. */
  readonly under = ABOVE_WAY_ALOFT;
  private map: MapLibreMap | null = null;
  private program: WebGLProgram | null = null;
  private uniforms: Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null> | null = null;
  /** The ribbon's vertex array and its three buffers (the ribbon, its pixels along, its indices), made on the first frame that draws (inside render, where MapLibre resets what it leaves bound). */
  private gpu: { vao: WebGLVertexArrayObject; vertices: WebGLBuffer; pixelsAlong: WebGLBuffer; indices: WebGLBuffer } | null = null;
  private ribbon: Ribbon | null = null;
  /** Whether the ribbon has changed since it was last put on the GPU. */
  private stale = false;
  private colours = { parts: [rgba("#1d1f24"), rgba("#d6336c"), rgba("#2f7fd6")], halo: rgba("#f4f3ef") };
  /** The whole layer's opacity: the followed flight's, which gives way as the destination's Diorama comes in. */
  private opacity = 1;
  private failed = false;
  /** Where the way's points stood on screen last frame, CSS px, null behind the eye: for the test hook. */
  private lastScreen: ([number, number] | null)[] | null = null;
  /** Each vertex's pixels along the line on screen, put on the GPU when the camera has moved. */
  private pixelsAlong: Float32Array = new Float32Array(0);
  /** The matrix the pixels along were last counted for: unchanged, the buffer stands. */
  private countedFor: number[] | null = null;
  /** How many frames it has drawn the way in, and the way it was last given: read by the smoke check. */
  drawnFrames = 0;
  way: WayAloft | null = null;
  /** The theme's colours of each part, as CSS: read by the smoke check. */
  partColours: Record<Part, string> = wayColours("light").parts;

  /** `onFail` is told, once, if drawing fails; the layer then draws nothing. */
  constructor(private readonly onFail: () => void = () => {}) {}

  /** The way to draw this frame; null draws nothing. */
  setWay(way: WayAloft | null): void {
    this.way = way;
    this.ribbon = way && ribbon(way);
    this.stale = true;
  }

  /** Its colours for the theme. */
  setTheme(key: ThemeKey): void {
    const { parts, halo } = wayColours(key);
    this.partColours = parts;
    this.colours = { parts: PARTS.map((p) => rgba(parts[p])), halo: rgba(halo) };
    this.map?.triggerRepaint();
  }

  /** Its opacity, 0 to 1. */
  setOpacity(k: number): void {
    this.opacity = k;
  }

  /**
   * Test hook: where the way's points stood on the map's canvas last frame, CSS px from its top left, with each one's
   * part, and between them every `step` px along each piece on screen (a straight piece is straight on screen);
   * only those in front of the eye and inside the canvas.
   */
  screenPoints(step = 24): { x: number; y: number; part: Part }[] {
    const screen = this.lastScreen;
    const current = this.ribbon;
    const canvas = this.map?.getCanvas();
    if (!screen || !current || !canvas || screen.length !== current.points.length) return [];
    const [w, h] = [canvas.clientWidth, canvas.clientHeight];
    const out: { x: number; y: number; part: Part }[] = [];
    const add = (x: number, y: number, part: Part) => x >= 0 && y >= 0 && x <= w && y <= h && out.push({ x, y, part });
    screen.forEach((s, k) => {
      if (!s) return;
      const { part } = current.points[k];
      const before = k > 0 && current.points[k - 1].part === part ? screen[k - 1] : null;
      if (before) {
        const n = Math.min(400, Math.floor(Math.hypot(s[0] - before[0], s[1] - before[1]) / step));
        for (let i = 1; i <= n; i++) add(before[0] + ((s[0] - before[0]) * i) / (n + 1), before[1] + ((s[1] - before[1]) * i) / (n + 1), part);
      }
      add(s[0], s[1], part);
    });
    return out;
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext): void {
    this.map = map;
    const program = link(gl);
    this.program = program;
    this.uniforms = Object.fromEntries(UNIFORMS.map((name) => [name, gl.getUniformLocation(program, `u_${name}`)])) as WayAloftLayer["uniforms"];
  }

  onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext): void {
    if (this.program) gl.deleteProgram(this.program);
    if (this.gpu) {
      gl.deleteVertexArray(this.gpu.vao);
      gl.deleteBuffer(this.gpu.vertices);
      gl.deleteBuffer(this.gpu.pixelsAlong);
      gl.deleteBuffer(this.gpu.indices);
    }
    this.program = null;
    this.uniforms = null;
    this.gpu = null;
    this.stale = true;
    this.map = null;
    this.lastScreen = null;
  }

  /** The vertex array, made once: the ribbon's attributes read from one interleaved buffer, its pixels along from another, refilled each frame. */
  private vertexArray(gl: WebGL2RenderingContext, program: WebGLProgram): NonNullable<WayAloftLayer["gpu"]> {
    if (this.gpu) return this.gpu;
    const vao = gl.createVertexArray()!;
    const vertices = gl.createBuffer()!;
    const pixelsAlong = gl.createBuffer()!;
    const indices = gl.createBuffer()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    let offset = 0;
    for (const [name, size] of [
      ["a_pos", 3],
      ["a_prev", 3],
      ["a_next", 3],
      ["a_side", 1],
      ["a_part", 1],
    ] as const) {
      const at = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
      offset += size;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, pixelsAlong);
    const at = gl.getAttribLocation(program, "a_px");
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 1, gl.FLOAT, false, 4, 0);
    gl.bindVertexArray(null);
    this.gpu = { vao, vertices, pixelsAlong, indices };
    return this.gpu;
  }

  render(gl: WebGL2RenderingContext | WebGLRenderingContext, args: CustomRenderMethodInput): void {
    const { ribbon: current, program, uniforms: u, map } = this;
    if (this.failed || !current || !program || !u || !map || this.opacity <= 0 || !("createVertexArray" in gl)) {
      this.lastScreen = null;
      return;
    }
    try {
      this.draw(gl, args, current, program, u, map);
    } catch (error) {
      // Inside MapLibre's frame: a throw would stop the whole map drawing. The line is not worth that: it goes.
      this.failed = true;
      console.warn("atc: the way left in the air failed to draw", error);
      this.onFail();
    }
  }

  private draw(gl: WebGL2RenderingContext, args: CustomRenderMethodInput, current: Ribbon, program: WebGLProgram, u: NonNullable<WayAloftLayer["uniforms"]>, map: MapLibreMap): void {
    const gpu = this.vertexArray(gl, program);
    gl.bindVertexArray(gpu.vao);
    if (this.stale) {
      gl.bindBuffer(gl.ARRAY_BUFFER, gpu.vertices);
      gl.bufferData(gl.ARRAY_BUFFER, current.vertices, gl.DYNAMIC_DRAW);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, current.indices, gl.DYNAMIC_DRAW);
      this.pixelsAlong = new Float32Array(current.points.length * 2);
      gl.bindBuffer(gl.ARRAY_BUFFER, gpu.pixelsAlong);
      gl.bufferData(gl.ARRAY_BUFFER, this.pixelsAlong.byteLength, gl.DYNAMIC_DRAW);
      this.countedFor = null;
      this.stale = false;
    }
    // Metres from the anchor to the map's clip space, composed in doubles, then handed to the GPU.
    const { anchor, metre } = current;
    const clip = multiply(args.defaultProjectionData.mainMatrix as ArrayLike<number>, [metre, 0, 0, 0, 0, metre, 0, 0, 0, 0, metre, 0, anchor[0], anchor[1], anchor[2], 1]);
    // The pixels along the line on screen at each point, for the dashes: a few hundred points, counted again only
    // when the camera has moved (in a 3D camera it follows the aircraft, so most frames; on a held frame, none).
    const canvas = map.getCanvas();
    const counted = this.countedFor;
    if (!counted || !this.lastScreen || clip.some((v, i) => v !== counted[i])) {
      const { screen, along } = screenAlong(clip, current.points, canvas.clientWidth, canvas.clientHeight);
      this.lastScreen = screen;
      this.countedFor = clip;
      for (let k = 0; k < along.length; k++) this.pixelsAlong[2 * k] = this.pixelsAlong[2 * k + 1] = along[k];
      gl.bindBuffer(gl.ARRAY_BUFFER, gpu.pixelsAlong);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.pixelsAlong);
    }
    const ratio = map.getPixelRatio();
    const half = PARTS.map((p) => (WIDTHS[p].line / 2 + WIDTHS[p].halo) * ratio);
    gl.useProgram(program);
    gl.uniformMatrix4fv(u.matrix, false, new Float32Array(clip));
    gl.uniform2f(u.viewport, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.uniform1fv(u.half, half);
    gl.uniform3fv(u.inner, PARTS.map((p) => WIDTHS[p].line / 2 / (WIDTHS[p].line / 2 + WIDTHS[p].halo)));
    gl.uniform3fv(u.colour, this.colours.parts.flatMap(([r, g, b]) => [r, g, b]));
    gl.uniform3fv(u.alpha, PARTS.map((p) => ALPHA[p] * this.opacity));
    const [hr, hg, hb, ha] = this.colours.halo;
    gl.uniform4f(u.halo, hr, hg, hb, ha * HALO_ALPHA * this.opacity);
    gl.uniform1f(u.dash, DASH_PX);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.STENCIL_TEST);
    gl.drawElements(gl.TRIANGLES, current.indices.length, gl.UNSIGNED_SHORT, 0);
    gl.bindVertexArray(null);
    gl.disable(gl.BLEND);
    this.drawnFrames++;
  }
}

/** a * b, 4x4 column-major, in doubles. */
function multiply(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const out = new Array<number>(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}
