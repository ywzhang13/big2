// 整顆一體的圓角骰子（老闆 2026-12-24：沒有圓角、拼接感、翻滾時拉長）
// 原本是 CSS 六片圓角面＋方角芯拼成的立方體：角落露出方角芯、斜角時片和片接出尖刺。
// 改成每顆骰子一張小 WebGL 畫布，用「圓角立方體」的距離函數直接算出整顆骰子（沒有片、沒有縫、角和邊都是圓的），
// 角度照舊由 diceScript 的 WAAPI 動畫驅動：每一格讀 .dz-cube 當下的 transform（rotateX/Y/Z），換成旋轉矩陣畫出來。
// 不用任何套件；沒有 WebGL 時回傳 null，呼叫端保留原本的 CSS 立方體。
import type { DieFaces } from "./diceScript";

/** 骰子邊長的一半＝1；圓角半徑（對照共用 Die 的 rx 20/100，立體版稍小一點才不會像球） */
export const DIE_ROUND = 0.28;
/** 畫布邊長（CSS px）：44px 骰子轉到對角線時最寬約 2×(1−r)×√3＋2r ≈ 3.05 個半邊長 ≈ 67px，加上透視留到 80 */
export const DIE_GL_CSS = 80;
/** 和原本 .dz-cube3d 的 perspective: 240px 相同（骰子半邊長 22px） */
const PERSPECTIVE_PX = 240, HALF_PX = 22;

/** 六面點數照著色器的順序排：+x（右）、−x（左）、−y（上，CSS 的 y 朝下）、+y（下）、+z（朝自己）、−z（背面） */
export function faceOrder(f: DieFaces): number[] {
  return [f.right, f.left, f.top, f.bottom, f.front, f.back];
}

/** CSS 的 transform（none／matrix／matrix3d）→ 3×3 旋轉矩陣的轉置（畫面座標 → 骰子自己的座標），以 column-major 給 uniformMatrix3fv */
export function localFromScreen(transform: string): Float32Array {
  const m = /^matrix3d\(([^)]+)\)$/.exec(transform)?.[1].split(",").map(Number);
  const m2 = !m ? /^matrix\(([^)]+)\)$/.exec(transform)?.[1].split(",").map(Number) : null;
  // CSS 矩陣是 column-major：第 c 欄＝骰子自己的第 c 軸在畫面上的方向
  const c = m ? [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]]
    : m2 ? [[m2[0], m2[1], 0], [m2[2], m2[3], 0], [0, 0, 1]] : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  // 轉置：local_i = dot(c[i], screen) → 矩陣的第 i 列＝c[i]；column-major 寫法是第 j 欄＝(c[0][j], c[1][j], c[2][j])
  return new Float32Array([c[0][0], c[1][0], c[2][0], c[0][1], c[1][1], c[2][1], c[0][2], c[1][2], c[2][2]]);
}

const VS = `attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }`;
const FS = `precision highp float;
uniform vec2 uRes;      // 畫布像素
uniform float uPx;      // 一個畫布像素＝幾個半邊長（在 z=0 平面）
uniform mat3 uL;        // 畫面座標 → 骰子座標
uniform float uV[6];    // 六面點數（順序見 faceOrder）
const float R = ${DIE_ROUND.toFixed(3)};
const float D = ${(PERSPECTIVE_PX / HALF_PX).toFixed(4)};
float sdBox(vec3 p) { vec3 q = abs(p) - vec3(1.0 - R); return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - R; }
vec3 nBox(vec3 p) { vec3 q = max(abs(p) - vec3(1.0 - R), 0.0) * sign(p); float l = length(q); return l > 1e-5 ? q / l : vec3(0.0, 0.0, 1.0); }
float pipD(float n, vec2 uv) {
  float a = 0.44, d = 9.0;
  if (mod(n, 2.0) > 0.5) d = min(d, length(uv));
  if (n > 1.5) { d = min(d, length(uv - vec2(-a, -a))); d = min(d, length(uv - vec2(a, a))); }
  if (n > 3.5) { d = min(d, length(uv - vec2(a, -a))); d = min(d, length(uv - vec2(-a, a))); }
  if (n > 5.5) { d = min(d, length(uv - vec2(-a, 0.0))); d = min(d, length(uv - vec2(a, 0.0))); }
  return d;
}
vec4 shade(vec3 p, float pxw) {
  vec3 n = nBox(p), ap = abs(p);
  // 哪一面：離哪個軸最遠就是那一面（圓角上也一樣，點數只在平面範圍內）
  float v; vec2 uv;
  if (ap.x >= ap.y && ap.x >= ap.z) { v = p.x > 0.0 ? uV[0] : uV[1]; uv = vec2(p.x > 0.0 ? -p.z : p.z, p.y); }
  else if (ap.y >= ap.z) { v = p.y < 0.0 ? uV[2] : uV[3]; uv = vec2(p.x, p.y < 0.0 ? p.z : -p.z); }
  else { v = p.z > 0.0 ? uV[4] : uV[5]; uv = vec2(p.z > 0.0 ? p.x : -p.x, p.y); }
  // 象牙白：亮面偏白、背光偏米色（對照 Die 的 #ffffff → #e7e2d6）
  vec3 Ls = normalize(vec3(-0.45, -0.75, 0.95)), V = normalize(vec3(0.0, 0.0, 1.0));
  vec3 Ll = uL * Ls, Vl = uL * V;
  float dif = max(dot(n, Ll), 0.0), fr = max(dot(n, Vl), 0.0);
  vec3 base = mix(vec3(0.84, 0.80, 0.72), vec3(1.0, 0.995, 0.975), 0.35 + 0.65 * dif);
  float sp = pow(max(dot(reflect(-Ll, n), Vl), 0.0), 24.0);
  vec3 col = base * (0.62 + 0.38 * fr) + vec3(0.22) * sp;
  float pd = pipD(v, uv) - 0.19;
  vec3 ink = (v == 1.0 || v == 4.0) ? vec3(0.784, 0.118, 0.118) : vec3(0.110, 0.098, 0.090);
  // 點是微凹的：邊上暗一點
  vec3 pip = ink * (1.0 - 0.28 * smoothstep(-0.19, 0.0, pd)) * (0.7 + 0.3 * fr);
  float k = 1.0 - smoothstep(-pxw, pxw, pd);
  return vec4(mix(col, pip, k), 1.0);
}
void main() {
  vec2 s = (vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) - 0.5 * uRes) * uPx; // 畫面座標（y 朝下，單位＝半邊長）
  vec3 ro = uL * vec3(0.0, 0.0, D), rd = uL * normalize(vec3(s, -D));
  // 先和外接球求交，省步數
  float b = dot(ro, rd), c = dot(ro, ro) - 3.1, h = b * b - c;
  if (h < 0.0) { gl_FragColor = vec4(0.0); return; }
  float t = max(-b - sqrt(h), 0.0), tEnd = -b + sqrt(h), md = 1e9, mt = t;
  bool hit = false;
  for (int i = 0; i < 64; i++) {
    float d = sdBox(ro + rd * t);
    if (d < md) { md = d; mt = t; }
    if (d < 0.0005) { hit = true; break; }
    t += d;
    if (t > tEnd) break;
  }
  float pxw = uPx * 1.2;
  if (hit) { gl_FragColor = shade(ro + rd * t, pxw); return; }
  // 沒打中但很靠近邊：照距離給半透明（邊緣反鋸齒，不會有鋸齒和方角）
  float a = 1.0 - smoothstep(0.0, uPx * 1.5, md);
  if (a <= 0.0) { gl_FragColor = vec4(0.0); return; }
  vec4 cc = shade(ro + rd * mt, pxw);
  gl_FragColor = vec4(cc.rgb * a, a);
}`;

export type DieGl = { draw: (transform: string) => void; dispose: () => void };

/** 在畫布上建一顆圓角骰子；不支援 WebGL（或著色器編不過）就回傳 null */
export function createDieGl(canvas: HTMLCanvasElement, faces: DieFaces): DieGl | null {
  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  const px = Math.round(DIE_GL_CSS * dpr);
  canvas.width = px; canvas.height = px;
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
  if (!gl) return null;
  const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; };
  const vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
  if (!vs || !fs) return null;
  const pg = gl.createProgram()!;
  gl.attachShader(pg, vs); gl.attachShader(pg, fs); gl.linkProgram(pg);
  if (!gl.getProgramParameter(pg, gl.LINK_STATUS)) return null;
  gl.useProgram(pg);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pg, "p");
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.viewport(0, 0, px, px);
  gl.uniform2f(gl.getUniformLocation(pg, "uRes"), px, px);
  gl.uniform1f(gl.getUniformLocation(pg, "uPx"), DIE_GL_CSS / px / HALF_PX);
  gl.uniform1fv(gl.getUniformLocation(pg, "uV"), new Float32Array(faceOrder(faces)));
  const uL = gl.getUniformLocation(pg, "uL");
  let last = "";
  return {
    draw(transform) {
      if (transform === last) return;
      last = transform;
      gl.uniformMatrix3fv(uL, false, localFromScreen(transform));
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    // 每次重播都會重掛；不釋放的話瀏覽器開到十幾個 context 會把最舊的丟掉
    dispose() { gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}
