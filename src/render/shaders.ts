// Shader dell'ospedale: luce precalcolata per zona (con e senza corrente), torcia, luci mobili, infrarosso, nebbia.
import { Effect } from '@babylonjs/core/Materials/effect';

export const MAX_DYN = 8;
/** Plafoniere che si riflettono sui pavimenti lucidi. */
export const MAX_REF = 8;

Effect.ShadersStore.thsVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec4 color;
attribute vec3 bakeOn;
attribute vec3 bakeOff;
attribute float pidx;
attribute float matId;
uniform mat4 world;
uniform mat4 viewProjection;
uniform float power[64];
varying vec3 vPos;
varying vec3 vN;
varying vec4 vCol;
varying vec3 vBake;
varying vec3 vLoc;
varying float vMat;
void main() {
  vLoc = position; vMat = matId;
  vec4 wp = world * vec4(position, 1.0);
  vPos = wp.xyz;
  vN = normalize(mat3(world) * normal);
  vCol = color;
  int i = int(pidx + 0.5);
  float pw = 1.0;
  for (int k = 0; k < 64; k++) { if (k == i) pw = power[k]; }
  // pw < 0: blackout, resta solo un filo della luce d'emergenza
  vBake = mix(bakeOff * (pw < -0.01 ? 0.14 : 1.0), bakeOn, max(pw, 0.0));
  gl_Position = viewProjection * wp;
}`;

Effect.ShadersStore.thsFragmentShader = `
precision highp float;
varying vec3 vPos;
varying vec3 vN;
varying vec4 vCol;
varying vec3 vBake;
varying vec3 vLoc;
varying float vMat;
uniform vec4 refPos[${MAX_REF}];
uniform vec4 refCol[${MAX_REF}];
uniform vec4 refBox[${MAX_REF}];
uniform vec3 camPos;
uniform vec4 spotPos;
uniform vec4 spotDir;
uniform vec4 dlPos[${MAX_DYN}];
uniform vec4 dlCol[${MAX_DYN}];
uniform vec3 fogColor;
uniform float fogDensity;
uniform float exposure;
uniform vec4 irLight;
uniform float time;
float h2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y);
}
// fuga tra le piastrelle, larga almeno un pixel e sfumata in lontananza
float seam(vec2 p, vec2 size, float w) {
  vec2 q = abs(fract(p / size) - 0.5) * size, px = fwidth(p) + 1e-5;
  vec2 k = smoothstep(size * 0.5 - w - px, size * 0.5 - w * 0.4, q) * clamp(w * 2.5 / px, 0.0, 1.0);
  return max(k.x, k.y);
}
// dettaglio della superficie: colore, e quanto la superficie è lucida
vec3 surface(vec3 c, vec3 n, out float gloss) {
  gloss = 0.0;
  int m = int(vMat + 0.5);
  if (m == 0) return c;
  vec3 a = abs(n), p = vLoc;
  vec2 uv = a.y > 0.6 ? p.xz : a.x > a.z ? p.zy : p.xy;
  float far = clamp(1.0 - max(fwidth(uv.x), fwidth(uv.y)) * 14.0, 0.0, 1.0);
  if (m == 1) { // linoleum a quadri, screziato
    vec2 id = floor(uv / 0.6);
    c *= 0.95 + 0.09 * h2(id) + (vn(uv * 70.0) - 0.5) * 0.16 * far + (vn(uv * 1.7) - 0.5) * 0.1;
    c *= 1.0 - 0.3 * seam(uv, vec2(0.6), 0.004);
    gloss = 0.8 - 0.25 * vn(uv * 3.0);
  } else if (m == 2) { // legno: doghe a terra, venature ovunque
    bool ground = a.y > 0.6 && fract((p.y + 0.02) / 3.6) < 0.02;
    vec2 g = a.y > 0.6 ? uv : uv.yx;
    float plank = floor(g.x / 0.14), sh = ground ? h2(vec2(plank, floor((g.y + plank * 0.37) / 1.1))) : 0.5;
    c *= 0.9 + 0.22 * sh + (vn(vec2(g.x * 55.0, g.y * 2.2 + sh * 30.0)) - 0.5) * 0.34 * far + (vn(vec2(g.x * 9.0, g.y * 0.8 + sh * 9.0)) - 0.5) * 0.2;
    if (ground) c *= 1.0 - 0.4 * seam(vec2(g.x, g.y + plank * 0.37), vec2(0.14, 1.1), 0.003);
    gloss = ground ? 0.55 : 0.25;
  } else if (m == 3) { // muro: intonaco, zoccolino e filetto
    float hh = mod(p.y + 0.001, 3.6);
    c *= 0.97 + (vn(uv * 45.0) - 0.5) * 0.07 * far + (vn(uv * 1.3) - 0.5) * 0.1;
    if (a.y < 0.5) {
      c = mix(c, vec3(0.2, 0.22, 0.22), 1.0 - smoothstep(0.095, 0.1, hh));
      if (c.b > c.r) c *= 1.0 - 0.45 * smoothstep(0.965, 0.972, hh) * step(hh, 1.002);
      c *= 0.9 + 0.1 * smoothstep(0.1, 0.55, hh);
    }
  } else if (m == 4) { // controsoffitto a pannelli
    c *= 0.97 + 0.05 * h2(floor(uv / 0.6)) - 0.1 * step(0.8, vn(uv * 60.0)) * far;
    c *= 1.0 - 0.34 * seam(uv, vec2(0.6), 0.009);
  } else if (m == 5) { // metallo spazzolato
    c *= 0.94 + (vn(vec2(uv.x * 4.0, uv.y * 160.0)) - 0.5) * 0.14 * far;
    gloss = 0.35;
  } else if (m == 6) { // stoffa
    c *= 0.95 + 0.07 * sin(uv.x * 700.0) * sin(uv.y * 700.0) * clamp(far * 3.0 - 2.0, 0.0, 1.0) + (vn(uv * 9.0) - 0.5) * 0.18;
  } else { // piastrelle del bagno
    float s = a.y > 0.6 ? 0.3 : 0.2;
    c *= 0.95 + 0.08 * h2(floor(uv / s));
    c *= 1.0 - 0.32 * seam(uv, vec2(s), 0.004);
    gloss = 0.9;
  }
  return c;
}
void main() {
  vec3 albedo = vCol.rgb;
  vec3 col;
  if (vCol.a < 0.99) {
    col = albedo * vBake * 1.3;
    // le luci della città laggiù tremolano, come viste attraverso l'aria fredda
    if (vPos.y < -40.0) {
      float hsh = fract(sin(dot(floor(vPos.xz * 0.7), vec2(12.9898, 78.233))) * 43758.5453);
      col *= 0.72 + 0.4 * (0.5 + 0.5 * sin(time * (1.2 + hsh * 2.5) + hsh * 40.0));
    }
  } else {
    vec3 n = normalize(vN);
    float gloss;
    albedo = surface(albedo, n, gloss);
    vec3 light = vBake;
    if (spotPos.w > 0.0) {
      vec3 L = spotPos.xyz - vPos;
      float d = length(L);
      vec3 l = L / max(d, 0.001);
      float ca = dot(-l, spotDir.xyz);
      // stesso fascio di The Dark Seed: punto caldo continuo e alone, senza anelli
      float rr = sqrt(max(0.0, 1.0 - ca * ca)) / max(ca, 0.001) / 0.46;
      float beam = ca <= 0.0 ? 0.0 : (0.76 * exp(-4.5 * rr * rr) + 0.24 * exp(-1.2 * rr * rr)) * (1.0 - smoothstep(0.58, 1.0, rr));
      float ndl = max(dot(n, l), 0.0);
      light += vec3(1.0, 0.94, 0.82) * spotPos.w * 1.75 * beam * ndl / (1.0 + d * d * 0.07);
    }
    for (int k = 0; k < ${MAX_DYN}; k++) {
      if (dlCol[k].w <= 0.0) continue;
      vec3 Ld = dlPos[k].xyz - vPos;
      float dd = length(Ld);
      float r = dlPos[k].w;
      float att = dlCol[k].w / (1.0 + (dd / r) * (dd / r)) * clamp(1.0 - dd / (r * 3.0), 0.0, 1.0);
      light += dlCol[k].rgb * att * max(dot(n, Ld / max(dd, 0.001)), 0.0);
    }
    if (irLight.w > 0.0) {
      vec3 Li = irLight.xyz - vPos;
      float di = length(Li);
      light += vec3(irLight.w) / (1.0 + di * di * 0.025) * (0.3 + 0.7 * max(dot(n, Li / max(di, 0.001)), 0.0));
    }
    col = albedo * light;
    // riflesso delle plafoniere sulle superfici lucide orizzontali: si trova dove il raggio riflesso buca il soffitto
    if (gloss > 0.0 && n.y > 0.7) {
      vec3 v = normalize(vPos - camPos);
      vec3 r = reflect(v, normalize(n + vec3(vn(vLoc.xz * 5.0) - 0.5, 0.0, vn(vLoc.zx * 5.0 + 9.0) - 0.5) * 0.02));
      float fres = 0.12 + 0.8 * pow(1.0 - max(-v.y, 0.0), 3.0);
      vec3 spec = vec3(0.0);
      for (int k = 0; k < ${MAX_REF}; k++) {
        if (refPos[k].w <= 0.0 || r.y < 0.02) continue;
        float up = refPos[k].y - vPos.y;
        if (up < 0.2 || up > 3.2) continue;
        if (vPos.x < refBox[k].x || vPos.x > refBox[k].y || vPos.z < refBox[k].z || vPos.z > refBox[k].w) continue;
        vec2 q = abs(vPos.xz + r.xz * (up / r.y) - refPos[k].xz);
        float soft = 0.12 + 0.05 * up / r.y;
        spec += refCol[k].rgb * refPos[k].w * (1.0 - smoothstep(0.3 - soft * 0.5, 0.3 + soft, q.x)) * (1.0 - smoothstep(0.3 - soft * 0.5, 0.3 + soft, q.y)) * min(1.0, 0.6 / soft);
      }
      // sotto i mobili il riflesso è coperto: lo dice la luce precalcolata
      col += spec * fres * gloss * smoothstep(0.08, 0.4, max(vBake.r, vBake.g));
    }
  }
  float fd = length(vPos - camPos);
  // foschia bassa sulla città: le strade spariscono, le luci la bucano appena
  float mist = clamp((-50.0 - vPos.y) / 20.0, 0.0, 1.0);
  mist = mist * mist * (3.0 - 2.0 * mist) * (vCol.a < 0.99 ? 0.5 : 0.93);
  vec3 mistCol = vec3(0.25, 0.2, 0.25) + vec3(0.06, 0.04, 0.02) * sin(vPos.x * 0.01 + vPos.z * 0.013);
  col = mix(col, mistCol, mist);
  col = mix(fogColor, col, exp(-fd * fogDensity));
  col *= exposure;
  col = col / (1.0 + col * 0.22);
  // resa: colori più pieni e un filo di contrasto
  float lum = dot(col, vec3(0.3, 0.59, 0.11));
  col = max(mix(vec3(lum), col, 1.16), vec3(0.0));
  vec3 cc = min(col, vec3(1.0));
  col = mix(col, cc * cc * (3.0 - 2.0 * cc), 0.25 * smoothstep(0.03, 0.5, lum));
  gl_FragColor = vec4(col, 1.0);
}`;

// precipitazioni: quadrati che cadono in un volume attorno alla telecamera, scartati dentro l'edificio
Effect.ShadersStore.thsPrecipVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 viewProjection;
uniform vec3 camPos;
uniform vec3 camRight;
uniform vec3 camUp;
uniform float time;
uniform vec4 params; // x velocità di caduta, y deriva, z dimensione, w allungamento
varying vec2 vUv;
varying vec3 vW;
varying float vFade;
void main() {
  vec3 box = vec3(36.0, 18.0, 36.0);
  vec3 p = position;
  p.y -= time * params.x * (0.8 + 0.4 * fract(position.x * 7.13));
  p.x += time * params.y + sin(time * 0.7 + position.z) * 0.4 * (1.0 - params.w * 0.2);
  vec3 rel = mod(p - camPos + box * 0.5, box) - box * 0.5;
  vec3 c = camPos + rel;
  vW = c;
  vFade = 1.0 - smoothstep(10.0, 18.0, length(rel.xz));
  vec2 o = (uv - 0.5) * params.z;
  vec3 wpos = c + camRight * o.x + vec3(0.0, 1.0, 0.0) * o.y * params.w + camUp * o.y * (1.0 - min(params.w, 1.0)) * 0.0;
  vUv = uv;
  gl_Position = viewProjection * vec4(wpos, 1.0);
}`;

Effect.ShadersStore.thsPrecipFragmentShader = `
precision highp float;
varying vec2 vUv;
varying vec3 vW;
varying float vFade;
uniform vec4 tint;
void main() {
  if (vW.x > -9.4 && vW.x < 9.4 && vW.z > -10.4 && vW.z < 10.4 && vW.y < 11.4) discard;
  vec2 d = vUv - 0.5;
  float a = 1.0 - smoothstep(0.15, 0.5, length(d * vec2(1.0, tint.w)));
  a *= vFade * tint.a;
  if (a < 0.01) discard;
  gl_FragColor = vec4(tint.rgb, a);
}`;

// schermo del monitor della reception: l'immagine della telecamera, in bianco e nero, con righe e rumore
Effect.ShadersStore.thsMonitorVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 vUv;
void main() { vUv = uv; gl_Position = worldViewProjection * vec4(position, 1.0); }`;

Effect.ShadersStore.thsMonitorFragmentShader = `
precision highp float;
varying vec2 vUv;
uniform sampler2D feed;
uniform float time;
uniform float power;
uniform float noSignal;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec3 c = texture2D(feed, vUv).rgb;
  float g = dot(c, vec3(0.3, 0.59, 0.11));
  float n = h(vUv * 400.0 + time * 13.0);
  g = g * 1.25 + (n - 0.5) * 0.08;
  g *= 0.85 + 0.15 * sin(vUv.y * 600.0 + time * 4.0);
  g = mix(g, n * 0.8, noSignal);
  vec2 v = vUv - 0.5;
  g *= 1.0 - dot(v, v) * 1.2;
  gl_FragColor = vec4(vec3(g * 0.92, g, g * 0.95) * power, 1.0);
}`;

// post-elaborazione della videosorveglianza a tutto schermo
Effect.ShadersStore.thsCctvFragmentShader = `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform float time;
uniform float ir;
uniform float noSignal;
uniform float glitch;
float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec2 uv = vUV;
  vec2 cc = uv - 0.5;
  uv = 0.5 + cc * (1.0 + dot(cc, cc) * 0.08);
  float line = floor(uv.y * 240.0);
  uv.x += (h(vec2(line, floor(time * 20.0))) - 0.5) * 0.012 * glitch;
  vec3 c = texture2D(textureSampler, uv).rgb;
  float g = dot(c, vec3(0.3, 0.59, 0.11));
  vec3 col = mix(c, vec3(g), 0.72);
  if (ir > 0.5) { g = pow(g * 1.6, 0.85); col = vec3(g * 0.9, g, g * 0.92); }
  float n = h(uv * vec2(640.0, 360.0) + time * 17.0);
  col += (n - 0.5) * (0.07 + 0.08 * ir);
  col *= 0.88 + 0.12 * sin(uv.y * 900.0);
  col *= 1.0 - dot(cc, cc) * 1.1;
  col = mix(col, vec3(n * 0.85), noSignal);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) col = vec3(0.0);
  gl_FragColor = vec4(col, 1.0);
}`;

// quadri con testo (cartelli, display): la texture moltiplicata per una luminosità
Effect.ShadersStore.thsTexVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 worldViewProjection;
varying vec2 vUv;
void main() { vUv = uv; gl_Position = worldViewProjection * vec4(position, 1.0); }`;
Effect.ShadersStore.thsTexFragmentShader = `
precision highp float;
varying vec2 vUv;
uniform sampler2D tex;
uniform float level;
void main() { vec4 c = texture2D(tex, vUv); gl_FragColor = vec4(c.rgb * level, 1.0); }`;
