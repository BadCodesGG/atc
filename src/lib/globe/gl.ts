/**
 * What the map's custom WebGL2 layers share (en-route-layer.ts, way-aloft-layer.ts): their shaders compiled and
 * linked, MapLibre's matrix composed with theirs in doubles, and the theme's CSS colours read as the GPU takes them.
 */

function compile(gl: WebGL2RenderingContext, type: number, source: string, label: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(`${label}: shader failed: ${gl.getShaderInfoLog(shader)}`);
  return shader;
}

/** A program of the two shaders; a shader or the program that fails throws, its error led by `label` (the layer's name). */
export function linkProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string, label: string): WebGLProgram {
  const program = gl.createProgram()!;
  const vs = compile(gl, gl.VERTEX_SHADER, vertex, label);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment, label);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`${label}: program failed: ${gl.getProgramInfoLog(program)}`);
  return program;
}

/** a * b, 4x4 column-major, in doubles. */
export function multiply(a: ArrayLike<number>, b: ArrayLike<number>): number[] {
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

/** A CSS colour as RGB 0 to 1, its alpha left out. */
export const rgb = (css: string): [number, number, number] => {
  const [r, g, b] = rgba(css);
  return [r, g, b];
};
