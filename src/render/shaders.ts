// Shader dell'ospedale: luce precalcolata per zona (con e senza corrente), torcia, luci mobili, infrarosso, nebbia.
import { Effect } from '@babylonjs/core/Materials/effect';
import '@babylonjs/core/Shaders/ShadersInclude/instancesDeclaration';
import '@babylonjs/core/Shaders/ShadersInclude/instancesVertex';

export const MAX_DYN = 8;
/** Plafoniere che si riflettono sui pavimenti lucidi. */
export const MAX_REF = 8;

/** Corrente della stanza -> miscela fra luce accesa e luce d'emergenza. */
const POWER = `
uniform float power[64];
float roomPower(float pidx) { return power[int(clamp(pidx + 0.5, 0.0, 63.0))]; }
vec3 roomLight(vec3 on, vec3 off, float pw) { return mix(off * (pw < -0.01 ? 0.14 : 1.0), on, max(pw, 0.0)); }`;

/** Luce condivisa da muri e arredi: torcia con ombre, luci mobili, infrarosso, riflessi, foschia, resa. */
const LIGHTING = `
uniform vec4 refPos[${MAX_REF}];
uniform vec4 refCol[${MAX_REF}];
uniform vec4 refBox[${MAX_REF}];
uniform vec3 camPos;
uniform vec4 spotPos;
uniform vec4 spotDir;
uniform mat4 torchMat;
uniform sampler2D torchDepth;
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
// quanto della torcia arriva qui: nove letture ruotate a caso danno un bordo morbido che si allarga con la distanza
float torchShadow(vec3 wp, vec3 n, float d) {
  if (spotDir.w > 0.5) return 1.0;
  vec4 q = torchMat * vec4(wp + n * (0.012 + d * 0.004), 1.0);
  if (q.w <= 0.0) return 1.0;
  vec2 uv = q.xy / q.w * 0.5 + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 1.0;
  float a = h2(gl_FragCoord.xy) * 6.283, s = 0.0, ref = d - 0.03 - d * 0.006;
  mat2 R = mat2(cos(a), sin(a), -sin(a), cos(a));
  for (int k = 0; k < 9; k++) {
    float f = float(k), r = sqrt((f + 0.5) / 9.0) * 0.0042;
    s += step(ref, texture2D(torchDepth, uv + R * vec2(cos(f * 2.4), sin(f * 2.4)) * r).r);
  }
  return s / 9.0;
}
float ggx(vec3 n, vec3 v, vec3 l, float rough) {
  vec3 h = normalize(v + l);
  float a = max(rough * rough, 0.02), nh = max(dot(n, h), 0.0), k = nh * nh * (a * a - 1.0) + 1.0;
  float f = 0.04 + 0.96 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return min(a * a / (3.14 * k * k) * f * 0.25 / max(0.1, max(dot(n, v), 0.0)), 3.0);
}
float torchBeam(float ca) {
  float rr = sqrt(max(0.0, 1.0 - ca * ca)) / max(ca, 0.001) / 0.46;
  return ca <= 0.0 ? 0.0 : (0.76 * exp(-4.5 * rr * rr) + 0.24 * exp(-1.2 * rr * rr)) * (1.0 - smoothstep(0.58, 1.0, rr));
}
// diffusa in rgb, speculare a parte
void lights(vec3 n, vec3 ng, float rough, inout vec3 light, inout vec3 spec) {
  vec3 v = normalize(camPos - vPos);
  if (spotPos.w > 0.0) {
    vec3 L = spotPos.xyz - vPos;
    float d = length(L);
    vec3 l = L / max(d, 0.001);
    float ndl = max(dot(n, l), 0.0), beam = torchBeam(dot(-l, spotDir.xyz));
    if (beam * ndl > 0.0) {
      vec3 e = vec3(1.0, 0.94, 0.82) * spotPos.w * 2.0 * beam * ndl / (1.0 + d * d * 0.05) * torchShadow(vPos, ng, d);
      light += e; spec += e * ggx(n, v, l, rough);
    }
    // la luce che rimbalza dalla macchia della torcia e schiarisce appena la stanza
    light += vec3(1.0, 0.93, 0.8) * spotPos.w * 0.045 / (1.0 + d * d * 0.06);
  }
  for (int k = 0; k < ${MAX_DYN}; k++) {
    if (dlCol[k].w <= 0.0) continue;
    vec3 Ld = dlPos[k].xyz - vPos;
    float dd = length(Ld), r = dlPos[k].w;
    vec3 l = Ld / max(dd, 0.001);
    vec3 e = dlCol[k].rgb * dlCol[k].w / (1.0 + (dd / r) * (dd / r)) * clamp(1.0 - dd / (r * 3.0), 0.0, 1.0) * max(dot(n, l), 0.0);
    light += e; spec += e * ggx(n, v, l, rough);
  }
  if (irLight.w > 0.0) {
    vec3 Li = irLight.xyz - vPos;
    float di = length(Li);
    light += vec3(irLight.w) / (1.0 + di * di * 0.025) * (0.3 + 0.7 * max(dot(n, Li / max(di, 0.001)), 0.0));
  }
}
// riflesso delle plafoniere: si trova dove il raggio riflesso buca il soffitto. Vale per pavimenti, piani e fianchi lucidi
vec3 lampMirror(vec3 n, float rough, vec3 amb) {
  vec3 v = normalize(vPos - camPos), r = reflect(v, n), spec = vec3(0.0);
  if (r.y < 0.03) return spec;
  for (int k = 0; k < ${MAX_REF}; k++) {
    if (refPos[k].w <= 0.0) continue;
    float up = refPos[k].y - vPos.y;
    if (up < 0.2 || up > 3.2) continue;
    if (vPos.x < refBox[k].x || vPos.x > refBox[k].y || vPos.z < refBox[k].z || vPos.z > refBox[k].w) continue;
    vec2 q = abs(vPos.xz + r.xz * (up / r.y) - refPos[k].xz);
    float soft = 0.05 + (0.03 + rough * 0.2) * up / r.y;
    spec += refCol[k].rgb * refPos[k].w * (1.0 - smoothstep(0.3 - soft * 0.5, 0.3 + soft, q.x)) * (1.0 - smoothstep(0.3 - soft * 0.5, 0.3 + soft, q.y)) * min(1.0, 0.6 / (soft + 0.1));
  }
  float fres = 0.16 + 0.8 * pow(1.0 - max(dot(-v, n), 0.0), 3.5);
  // sotto i mobili il riflesso è coperto: lo dice la luce precalcolata
  return spec * 1.7 * fres * (1.0 - rough * 0.75) * smoothstep(0.08, 0.4, max(amb.r, amb.g));
}
vec3 finish(vec3 col, float glow) {
  vec3 ray = vPos - camPos;
  float fd = length(ray);
  float mist = clamp((-50.0 - vPos.y) / 20.0, 0.0, 1.0);
  mist = mist * mist * (3.0 - 2.0 * mist) * (glow > 0.5 ? 0.5 : 0.93);
  vec3 mistCol = vec3(0.25, 0.2, 0.25) + vec3(0.06, 0.04, 0.02) * sin(vPos.x * 0.01 + vPos.z * 0.013);
  col = mix(col, mistCol, mist);
  col = mix(fogColor, col, exp(-fd * fogDensity));
  // il pulviscolo nel fascio della torcia
  if (spotPos.w > 0.0) col += vec3(1.0, 0.94, 0.82) * spotPos.w * 0.022 * torchBeam(dot(ray / max(fd, 0.001), spotDir.xyz)) * (1.0 - exp(-fd * 0.3));
  col *= exposure;
  col = col / (1.0 + col * 0.18);
  float lum = dot(col, vec3(0.3, 0.59, 0.11));
  return max(mix(vec3(lum), col, 1.1), vec3(0.0));
}`;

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
${POWER}
varying vec3 vPos;
varying vec3 vN;
varying vec3 vNl;
varying vec4 vCol;
varying vec3 vBake;
varying vec3 vLoc;
varying float vMat;
void main() {
  vLoc = position; vMat = matId; vNl = normal;
  vec4 wp = world * vec4(position, 1.0);
  vPos = wp.xyz;
  vN = normalize(mat3(world) * normal);
  vCol = color;
  vBake = roomLight(bakeOn, bakeOff, roomPower(pidx));
  gl_Position = viewProjection * wp;
}`;

Effect.ShadersStore.thsFragmentShader = `
precision highp float;
precision highp sampler2DArray;
varying vec3 vPos;
varying vec3 vN;
varying vec3 vNl;
varying vec4 vCol;
varying vec3 vBake;
varying vec3 vLoc;
varying float vMat;
uniform mat4 world;
uniform sampler2DArray surf;
uniform sampler2DArray surfN;
${LIGHTING}
// fuga tra i pannelli, larga almeno un pixel e sfumata in lontananza
float seam(vec2 p, vec2 size, float w) {
  vec2 q = abs(fract(p / size) - 0.5) * size, px = fwidth(p) + 1e-5;
  vec2 k = smoothstep(size * 0.5 - w - px, size * 0.5 - w * 0.4, q) * clamp(w * 2.5 / px, 0.0, 1.0);
  return max(k.x, k.y);
}
struct Px { vec3 c; vec3 n; };
float lS = 0.6; // quanto quel punto è liscio e pulito: fughe, crepe e graffi non rimandano la luce
// una superficie fotografica: due letture sfalsate, mescolate a chiazze, così la ripetizione non si riconosce
Px layer(float l, vec2 uv, vec2 gx, vec2 gy, bool turn) {
  vec2 u2 = turn ? vec2(-uv.y, uv.x) * 0.83 + 0.37 : uv + vec2(0.41, 0.23);
  vec2 g2x = turn ? vec2(-gx.y, gx.x) * 0.83 : gx, g2y = turn ? vec2(-gy.y, gy.x) * 0.83 : gy;
  float k = smoothstep(0.38, 0.62, vn(uv * 0.9 + l * 7.0));
  Px a, b;
  a.c = textureGrad(surf, vec3(uv, l), gx, gy).rgb; a.n = textureGrad(surfN, vec3(uv, l), gx, gy).rgb;
  b.c = textureGrad(surf, vec3(u2, l), g2x, g2y).rgb; b.n = textureGrad(surfN, vec3(u2, l), g2x, g2y).rgb;
  a.n.xy = a.n.xy * 2.0 - 1.0; b.n.xy = b.n.xy * 2.0 - 1.0;
  if (turn) b.n.xy = vec2(b.n.y, -b.n.x);
  a.c = mix(a.c, b.c, k); a.n = mix(a.n, b.n, k);
  return a;
}
vec3 mean(float l) { return textureLod(surf, vec3(0.5, 0.5, l), 12.0).rgb; }
// colore, normale e ruvidità della superficie. Il colore scelto per l'oggetto resta: la foto gli dà grana, macchie e rilievo
vec3 surface(vec3 c, inout vec3 n, out float rough, out float mirror) {
  rough = 0.7; mirror = 0.0;
  int m = int(vMat + 0.5);
  if (m == 0) return c;
  vec3 a = abs(vNl), p = vLoc, dx = dFdx(vLoc), dy = dFdy(vLoc), T, B;
  vec2 uv, gx, gy;
  if (a.y > 0.6) { uv = p.xz; gx = dx.xz; gy = dy.xz; T = vec3(1.0, 0.0, 0.0); B = vec3(0.0, 0.0, 1.0); }
  else if (a.x > a.z) { uv = p.zy; gx = dx.zy; gy = dy.zy; T = vec3(0.0, 0.0, 1.0); B = vec3(0.0, 1.0, 0.0); }
  else { uv = p.xy; gx = dx.xy; gy = dy.xy; T = vec3(1.0, 0.0, 0.0); B = vec3(0.0, 1.0, 0.0); }
  bool ground = a.y > 0.6 && fract((p.y + 0.02) / 3.6) < 0.02;
  float l = 0.0, sc = 1.0, amt = 1.0, bump = 1.0; bool turn = true;
  if (m == 1) { l = 0.0; sc = 1.6; bump = 0.5; amt = 0.8; }
  else if (m == 2) { l = ground ? 1.0 : (dot(c, vec3(0.33)) < 0.33 ? 11.0 : 7.0); sc = ground ? 1.8 : 1.1; turn = false; amt = 0.85; }
  else if (m == 3) { l = 2.0; sc = 2.2; bump = 0.9; }
  else if (m == 4) { l = 3.0; sc = 1.2; bump = 0.7; }
  else if (m == 5) { l = 2.0; sc = 0.8; bump = 0.06; amt = 0.25; }
  else if (m == 6) { l = 5.0; sc = 0.45; bump = 1.2; }
  else if (m == 7) { l = 6.0; sc = 1.3; turn = false; amt = 0.9; }
  else if (m == 8) { l = 10.0; sc = 2.4; }
  else if (m == 9) { l = 2.0; sc = 3.0; bump = 0.08; amt = 0.15; }
  else if (m == 11) { l = 8.0; sc = 0.6; }
  else if (m == 12) { l = 4.0; sc = 0.9; bump = 0.7; amt = 0.8; }
  else { l = 2.0; sc = 1.3; bump = 0.1; amt = 0.3; }
  Px t = layer(l, uv / sc, gx / sc, gy / sc, turn);
  c *= mix(vec3(1.0), clamp(t.c / max(mean(l), vec3(0.04)), 0.0, 2.2), amt);
  rough = clamp(t.n.z, 0.05, 1.0);
  if (m == 1) { rough = clamp(0.06 + rough * 0.24 + (vn(uv * 1.3) - 0.5) * 0.16, 0.05, 0.7); mirror = 1.0; }
  else if (m == 2) { rough = ground ? rough * 0.7 : rough; mirror = ground ? 0.8 : 0.5; }
  else if (m == 7) { rough = rough * 0.6; mirror = 1.0; }
  else if (m == 9) { rough = 0.16; mirror = 1.0; }
  else if (m == 5) { c *= 0.95 + (vn(vec2(uv.x * 5.0, uv.y * 170.0)) - 0.5) * 0.12 * clamp(1.0 - fwidth(uv.y) * 60.0, 0.0, 1.0); rough = 0.3; mirror = 0.9; }
  else if (m == 10) { rough = 0.42 + 0.2 * t.c.r; mirror = 0.45; }
  else if (m == 11) { mirror = 0.5; rough = rough * 0.8; }
  if (m == 3) { // muro: intonaco scrostato a chiazze, zoccolino, filetto, strisciate all'altezza delle barelle
    float hh = mod(p.y + 0.001, 3.6);
    if (a.y < 0.5) {
      float w = smoothstep(0.66, 0.78, vn(uv * 0.55 + 3.0) * 0.72 + vn(uv * 3.1) * 0.22 + 0.16 * smoothstep(1.2, 0.1, hh));
      if (w > 0.0) {
        Px q = layer(9.0, uv / 2.4, gx / 2.4, gy / 2.4, true);
        c = mix(c, c * 0.35 + q.c * 0.5, w * 0.7); t.n.xy = mix(t.n.xy, q.n.xy, w); rough = mix(rough, q.n.z, w);
      }
      float scuff = smoothstep(0.62, 0.8, vn(vec2(uv.x * 3.1, uv.y * 70.0))) * smoothstep(0.55, 0.7, hh) * smoothstep(1.0, 0.85, hh);
      c *= 1.0 - 0.13 * scuff;
      c *= 1.0 - 0.18 * smoothstep(0.5, 0.9, vn(vec2(uv.x * 5.0, uv.y * 0.35 + 5.0))) * smoothstep(1.4, 3.0, hh); // colature dall'alto
      if (hh < 0.1) { c = vec3(0.2, 0.22, 0.22) * (0.8 + 0.4 * t.c.r); rough = 0.35; mirror = 0.6; }
      if (c.b > c.r) c *= 1.0 - 0.45 * smoothstep(0.965, 0.972, hh) * step(hh, 1.002);
      c *= 0.84 + 0.16 * smoothstep(0.1, 0.6, hh + 0.2 * vn(uv * 4.0));
    }
  } else if (m == 4) { // controsoffitto a pannelli, qualcuno macchiato d'umido
    vec2 id = floor(uv / 0.6);
    c *= 0.95 + 0.06 * h2(id);
    float st = step(0.95, h2(id + 17.0)), dd = length(fract(uv / 0.6) - 0.5 + (vn(uv * 6.0) - 0.5) * 0.3);
    c *= mix(vec3(1.0), vec3(0.8, 0.68, 0.5), st * (smoothstep(0.42, 0.36, dd) * 0.45 + smoothstep(0.05, 0.0, abs(dd - 0.38)) * 0.5));
    c *= 1.0 - 0.45 * seam(uv, vec2(0.6), 0.009);
  } else if (m == 1) { // linoleum a teli, con le saldature e lo sporco che resta
    c *= 1.0 - 0.28 * seam(uv, vec2(1.8, 60.0), 0.004);
    float dirt = smoothstep(0.42, 0.85, vn(uv * 0.8) * 0.4 + vn(uv * 5.0) * 0.3 + vn(uv * 21.0) * 0.3);
    c *= 1.0 - 0.16 * dirt; rough = min(1.0, rough + dirt * 0.25);
  } else if (m == 10) { // vernice d'arredo: spigoli e zone toccate un po' consumati
    c *= 0.94 + 0.1 * vn(uv * 2.3);
  }
  vec3 dn = (T * t.n.x + B * t.n.y) * bump;
  n = normalize(n + mat3(world) * dn * (m == 1 ? 0.25 : 0.8));
  // dove la mappa si piega c'è una fessura: lì entra meno luce e il lucido si spegne. Da lontano la mappa si appiana e l'effetto sfuma da solo
  float nz = sqrt(max(0.0, 1.0 - dot(t.n.xy, t.n.xy)));
  c *= mix(1.0, mix(0.72, 1.0, smoothstep(0.7, 0.96, nz)), min(bump, 1.0));
  lS = mix(0.6, smoothstep(0.86, 0.995, nz), min(bump * 2.0, 1.0));
  rough = clamp(rough * mix(1.25, 0.8, lS), 0.05, 1.0);
  return c;
}
void main() {
  vec3 albedo = vCol.rgb, col;
  float glow = 0.0;
  if (vCol.a < 0.99) {
    glow = 1.0;
    col = albedo * vBake * (vCol.a > 0.9 ? 1.3 : vPos.y < -2.0 ? 1.3 : 1.75);
    // le luci della città laggiù tremolano, come viste attraverso l'aria fredda
    if (vPos.y < -40.0) {
      float hsh = fract(sin(dot(floor(vPos.xz * 0.7), vec2(12.9898, 78.233))) * 43758.5453);
      col *= 0.72 + 0.4 * (0.5 + 0.5 * sin(time * (1.2 + hsh * 2.5) + hsh * 40.0));
    }
  } else {
    vec3 ng = normalize(vN), n = ng;
    float rough, mirror;
    albedo = surface(albedo, n, rough, mirror);
    // le plafoniere stanno in alto: il rilievo piega anche la luce precalcolata
    float up = abs(ng.y) > 0.6 ? 1.0 + (abs(n.y) - 1.0) * 1.4 + (n.x - ng.x + n.z - ng.z) * 0.35 : 1.0 + (n.y - ng.y) * 0.9;
    vec3 light = vBake * clamp(up, 0.35, 1.5), spec = vec3(0.0);
    lights(n, ng, rough, light, spec);
    col = albedo * light + spec * mix(0.6, 2.3, lS * lS);
    if (mirror > 0.0) {
      col += lampMirror(n, rough, vBake) * mirror * mix(0.55, 1.1, lS);
      // l'ambiente riflesso di taglio: i pavimenti lucidi prendono la luce del fondo
      float f = pow(1.0 - max(dot(normalize(camPos - vPos), n), 0.0), 4.0);
      col = mix(col, vBake * 0.62, f * 0.45 * mirror * (1.0 - rough));
    }
  }
  // alfa oltre 1 = quanto brilla quel punto: il bagliore nasce solo da qui
  gl_FragColor = vec4(finish(col, glow), 1.0 + glow * 0.24);
}`;

// ---- arredi fotografici: istanze con la loro luce (media e direzione prevalente, con e senza corrente)
Effect.ShadersStore.thsPropVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
attribute vec2 uv;
attribute vec4 litOn;
attribute vec4 litOff;
attribute vec4 dirOn;
attribute vec4 dirOff;
#include<instancesDeclaration>
uniform mat4 viewProjection;
${POWER}
varying vec3 vPos;
varying vec3 vN;
varying vec2 vUv;
varying vec3 vBake;
varying vec3 vDir;
varying float vLow;
varying float vTint;
void main() {
  #include<instancesVertex>
  vec4 wp = finalWorld * vec4(position, 1.0);
  vPos = wp.xyz; vUv = uv;
  mat3 m = mat3(finalWorld);
  vN = normalize(m * (normal / vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]))));
  float pw = roomPower(litOn.w);
  vBake = roomLight(litOn.rgb, litOff.rgb, pw);
  vDir = mix(dirOff.xyz, dirOn.xyz, clamp(pw, 0.0, 1.0));
  vLow = wp.y - dirOn.w; vTint = litOff.w;
  gl_Position = viewProjection * wp;
}`;
Effect.ShadersStore.thsPropFragmentShader = `
precision highp float;
varying vec3 vPos;
varying vec3 vN;
varying vec2 vUv;
varying vec3 vBake;
varying vec3 vDir;
varying float vLow;
varying float vTint;
uniform sampler2D albedoTex;
uniform sampler2D normalTex;
uniform vec4 matInfo; // xyz tinta, w ritaglio
uniform float lift;
${LIGHTING}
void main() {
  vec4 t = texture2D(albedoTex, vUv);
  if (matInfo.w > 0.5 && t.a < 0.45) discard;
  vec3 ng = normalize(vN), v = normalize(camPos - vPos);
  if (matInfo.w > 0.5 && dot(ng, v) < 0.0) ng = -ng;
  vec3 q = texture2D(normalTex, vUv).rgb;
  // base tangente dalle derivate: i modelli non portano le tangenti. La scena è mancina: il segno rimette il rilievo dritto
  vec3 dp1 = dFdx(vPos), dp2 = dFdy(vPos);
  vec2 d1 = dFdx(vUv), d2 = dFdy(vUv);
  vec3 p2 = cross(dp2, ng), p1 = cross(ng, dp1);
  vec3 T = p2 * d1.x + p1 * d2.x, B = p2 * d1.y + p1 * d2.y;
  float inv = (dot(cross(dp1, dp2), ng) < 0.0 ? -1.0 : 1.0) / sqrt(max(max(dot(T, T), dot(B, B)), 1e-12));
  vec2 xy = q.rg * 2.0 - 1.0;
  float nz = sqrt(max(0.0, 1.0 - dot(xy, xy)));
  vec3 n = normalize(ng * max(nz, 0.22) + (T * xy.x + B * xy.y) * inv);
  // parti lisce lucide, fughe e crepe opache e più scure
  float lS = smoothstep(0.86, 0.995, nz), rough = clamp(q.b * mix(1.25, 0.8, lS), 0.08, 1.0);
  vec3 albedo = t.rgb * matInfo.rgb * lift * vTint * mix(0.72, 1.0, smoothstep(0.7, 0.96, nz));
  float shade = max(0.0, 1.0 + dot(n, vDir)) * (0.62 + 0.38 * smoothstep(-0.02, 0.4, vLow + max(n.y, 0.0) * 0.3));
  vec3 light = vBake * shade, spec = vec3(0.0);
  lights(n, ng, rough, light, spec);
  vec3 col = albedo * light + spec * mix(0.6, 2.3, lS * lS);
  col += lampMirror(n, rough, vBake) * mix(0.45, 0.9, lS);
  gl_FragColor = vec4(finish(col, 0.0), 1.0);
}`;

// ---- distanza dalla torcia, per le ombre
Effect.ShadersStore.thsDepthVertexShader = `
precision highp float;
attribute vec3 position;
#include<instancesDeclaration>
uniform mat4 viewProjection;
varying vec3 vPos;
void main() {
  #include<instancesVertex>
  vec4 wp = finalWorld * vec4(position, 1.0);
  vPos = wp.xyz; gl_Position = viewProjection * wp;
}`;
Effect.ShadersStore.thsDepthFragmentShader = `
precision highp float;
varying vec3 vPos;
uniform vec3 eye;
void main() { gl_FragColor = vec4(length(vPos - eye), 0.0, 0.0, 1.0); }`;

// ---- pulviscolo sospeso: si vede solo dentro il fascio della torcia e sotto le lampade
Effect.ShadersStore.thsDustVertexShader = `
precision highp float;
attribute vec3 position;
attribute vec2 uv;
uniform mat4 viewProjection;
uniform vec3 camPos;
uniform vec3 camRight;
uniform vec3 camUp;
uniform vec4 spotPos;
uniform vec4 spotDir;
uniform float time;
uniform float room;
varying vec2 vUv;
varying float vA;
void main() {
  vec3 box = vec3(7.0, 3.4, 7.0);
  vec3 p = position + vec3(sin(time * 0.21 + position.z * 3.0), sin(time * 0.17 + position.x * 5.0) - time * 0.06, cos(time * 0.19 + position.y * 4.0)) * 0.3;
  vec3 rel = mod(p - camPos + box * 0.5, box) - box * 0.5, c = camPos + rel;
  vec3 L = c - spotPos.xyz;
  float d = length(L), ca = dot(L / max(d, 0.01), spotDir.xyz);
  float beam = spotPos.w > 0.0 ? smoothstep(0.9, 0.99, ca) * spotPos.w / (1.0 + d * d * 0.25) : 0.0;
  float dist = length(rel);
  vA = (beam * 0.5 + room * 0.05) * smoothstep(0.25, 0.7, dist) * (1.0 - smoothstep(2.4, 3.4, dist)) * (0.4 + 0.6 * fract(position.x * 17.3));
  float s = 0.0022 + 0.0035 * fract(position.z * 9.7);
  vUv = uv - 0.5;
  gl_Position = viewProjection * vec4(c + (camRight * vUv.x + camUp * vUv.y) * s * 2.0, 1.0);
}`;
Effect.ShadersStore.thsDustFragmentShader = `
precision highp float;
varying vec2 vUv;
varying float vA;
void main() {
  float a = vA * (1.0 - smoothstep(0.1, 0.5, length(vUv)));
  if (a < 0.004) discard;
  gl_FragColor = vec4(vec3(1.0, 0.95, 0.85), a);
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
  gl_FragColor = vec4(vec3(g * 0.92, g, g * 0.95) * power, 1.0 + 0.3 * power);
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
void main() { vec4 c = texture2D(tex, vUv); gl_FragColor = vec4(c.rgb * level, 1.0 + 0.3 * level); }`;


// ---- resa finale, la stessa di Detector Mania: bagliore delle sole luci, curva ACES, ombre fredde e luci calde, vignettatura, grana
Effect.ShadersStore['thsBrightFragmentShader'] = `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform vec2 uTexel;
// alfa oltre 1 = quanto brilla quel punto: chi è soltanto illuminato non conta
vec3 b(vec2 o){vec4 c=texture2D(textureSampler,vUV+o*uTexel);return min(max(c.rgb,vec3(0.0)),vec3(2.0))*clamp(c.a-1.0,0.0,2.0);}
void main(void){gl_FragColor=vec4((b(vec2(-1.0,-1.0))+b(vec2(1.0,-1.0))+b(vec2(-1.0,1.0))+b(vec2(1.0,1.0)))*0.25,1.0);}`;
Effect.ShadersStore['thsBlurFragmentShader'] = `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler;
uniform vec2 uStep;
void main(void){
  vec3 c=texture2D(textureSampler,vUV).rgb*0.16;
  for(int i=1;i<=6;i++){float f=float(i),w=0.14*exp(-f*f*0.085);c+=(texture2D(textureSampler,vUV+uStep*(f*1.5-0.5)).rgb+texture2D(textureSampler,vUV-uStep*(f*1.5-0.5)).rgb)*w;}
  gl_FragColor=vec4(c,1.0);
}`;
Effect.ShadersStore['thsFinalFragmentShader'] = `
precision highp float;
varying vec2 vUV;
uniform sampler2D textureSampler; // bagliore
uniform sampler2D uScene;
uniform vec4 uCal; // luminosità scelta, bagliore, vignettatura, grana
uniform vec3 uGrade; // esposizione, quanto si aprono le ombre, tempo
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec3 aces(vec3 x){return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.0,1.0);}
void main(void){
  vec3 c=max(texture2D(uScene,vUV).rgb,vec3(0.0))+texture2D(textureSampler,vUV).rgb*uCal.y;
  c*=uCal.x;
  float lift=1.0-smoothstep(0.0,0.46,dot(c,vec3(0.3,0.59,0.11)));
  c=pow(aces(pow(c,vec3(2.2))*uGrade.x+c*lift*uGrade.y),vec3(1.0/2.2));
  float l=dot(c,vec3(0.3,0.59,0.11));
  c=max(mix(vec3(l),c,mix(0.86,0.93,smoothstep(0.03,0.4,l))),vec3(0.0))*mix(vec3(0.96,1.0,1.05),vec3(1.025,1.0,0.97),smoothstep(0.05,0.55,l));
  vec2 q=vUV-0.5;
  c*=1.0-uCal.z*dot(q,q)*1.5;
  c+=(h21(vUV*917.0+fract(uGrade.z)*31.0)-0.5)*uCal.w*(0.35+c);
  gl_FragColor=vec4(c,1.0);
}`;
