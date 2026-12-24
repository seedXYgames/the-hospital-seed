// Trasforma scatole e cilindri in array di vertici con la luce precalcolata per zona.
// Due set di luce per vertice: con corrente (bakeOn) e senza (bakeOff, solo luci d'emergenza e finestre).
// Modulo puro: nessuna dipendenza da Babylon, testabile.
import { COL, F_NY, F_PY, type Aabb, type Box, type Cyl, type Lamp, type RGB } from '../world/geom';

export interface MeshArrays {
  pos: number[]; nrm: number[]; col: number[]; on: number[]; off: number[]; pidx: number[]; mat: number[]; idx: number[];
}
export const emptyArrays = (): MeshArrays => ({ pos: [], nrm: [], col: [], on: [], off: [], pidx: [], mat: [], idx: [] });

/** Materiali riconosciuti dallo shader: il dettaglio (fughe, venature, intonaco, trama) è calcolato lì. */
export const MAT = { plain: 0, lino: 1, wood: 2, wall: 3, ceiling: 4, metal: 5, fabric: 6, tile: 7 } as const;
const BY_COLOR = new Map<RGB, number>([
  [COL.wood, MAT.wood], [COL.woodDark, MAT.wood], [COL.doorWood, MAT.wood], [COL.metal, MAT.metal],
  [COL.blanket, MAT.fabric], [COL.sheet, MAT.fabric], [COL.gown, MAT.fabric], [COL.scrubs, MAT.fabric],
]);
/** Muri, pavimenti e soffitti: le uniche scatole suddivise a passo 1,2. */
export const isShell = (b: Box): boolean => b.tess === 1.2;
export const isFloor = (b: Box): boolean => isShell(b) && b.skip === F_NY;
function materialOf(b: Box): number {
  const known = BY_COLOR.get(b.c);
  if (known !== undefined) return known;
  if (!isShell(b)) return MAT.plain;
  if (b.skip === F_PY) return MAT.ceiling;
  const cold = b.c[2] > b.c[0] && b.c[0] > 0.7; // i colori dei bagni
  if (b.skip === F_NY) return cold ? MAT.tile : b.c[0] > b.c[2] * 1.3 ? MAT.wood : MAT.lino;
  return cold ? MAT.tile : MAT.wall;
}

/** Il segmento da (x,y,z) lungo (dx,dy,dz): frazione percorsa prima di entrare nella scatola, 1 se non la tocca. */
function hit(b: Aabb, x: number, y: number, z: number, dx: number, dy: number, dz: number): number {
  let t0 = 0, t1 = 1;
  const ix = 1 / (dx || 1e-9), iy = 1 / (dy || 1e-9), iz = 1 / (dz || 1e-9);
  let a = (b.x0 - x) * ix, c = (b.x1 - x) * ix;
  t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c));
  a = (b.y0 - y) * iy; c = (b.y1 - y) * iy;
  t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c));
  a = (b.z0 - z) * iz; c = (b.z1 - z) * iz;
  t0 = Math.max(t0, Math.min(a, c)); t1 = Math.min(t1, Math.max(a, c));
  return t0 < t1 ? t0 : 1;
}
const near = (a: Aabb, b: Aabb, pad: number): boolean =>
  a.x0 < b.x1 + pad && a.x1 > b.x0 - pad && a.y0 < b.y1 + pad && a.y1 > b.y0 - pad && a.z0 < b.z1 + pad && a.z1 > b.z0 - pad;
/** Le lampade sono pannelli, non punti: quattro campioni danno ombre dal bordo morbido. */
const PANEL: [number, number][] = [[-0.28, -0.12], [0.28, 0.12], [-0.12, 0.28], [0.12, -0.28]];
const AO_R = 0.55;

const OUT_AMB_ON: RGB = [0.17, 0.19, 0.27];

export class Baker {
  private readonly byZone = new Map<string, Lamp[]>();
  private readonly amb = new Map<string, { on: RGB; off: RGB }>();
  private readonly casters = new Map<string, Box[]>();
  private readonly shell = new Map<string, Box[]>();
  private shadowers: Box[][] = []; // stesso ordine delle lampade della zona
  private around: Box[] = [];
  constructor(lamps: Lamp[], boxes: Box[] = []) {
    const put = (m: Map<string, Box[]>, k: string, b: Box) => { const a = m.get(k); if (a) a.push(b); else m.set(k, [b]); };
    for (const b of boxes) {
      if (b.zone === 'out' || b.emit) continue;
      if (isShell(b)) { for (const k of new Set([b.zone, ...Object.values(b.zones ?? {})])) if (k !== 'out') put(this.shell, k, b); }
      else if (Math.max(b.x1 - b.x0, b.z1 - b.z0) > 0.14) put(this.casters, b.zone, b);
    }
    for (const l of lamps) {
      let a = this.byZone.get(l.zone);
      if (!a) { a = []; this.byZone.set(l.zone, a); }
      a.push(l);
    }
    for (const [z, list] of this.byZone) {
      let sOn = 0, sOff = 0;
      const cOn: RGB = [0, 0, 0], cOff: RGB = [0, 0, 0];
      for (const l of list) {
        if (l.mode !== 'emerg') { sOn += l.i; for (let k = 0; k < 3; k++) cOn[k] += l.col[k] * l.i; }
        if (l.mode !== 'main') { sOff += l.i; for (let k = 0; k < 3; k++) cOff[k] += l.col[k] * l.i; }
      }
      const norm = (c: RGB, s: number, k: number, base: number): RGB => s > 0 ? [base + (c[0] / s) * k, base + (c[1] / s) * k, base + (c[2] / s) * k] : [base, base, base];
      this.amb.set(z, { on: norm(cOn, sOn, 0.05 + 0.1 * Math.min(1, sOn / 2.5), 0.02), off: norm(cOff, sOff, 0.03 + 0.07 * Math.min(1, sOff / 1.5), 0.012) });
    }
  }

  /** Prepara una faccia: per ogni lampada, solo gli oggetti che possono davvero farle ombra. */
  prepare(zone: string, q: Aabb): void {
    this.shadowers = []; this.around = [];
    const all = this.casters.get(zone);
    const lamps = this.byZone.get(zone);
    if (all && lamps) for (const l of lamps) {
      if (!near(q, { x0: l.x, x1: l.x, y0: l.y, y1: l.y, z0: l.z, z1: l.z }, l.r * 4)) { this.shadowers.push([]); continue; }
      const hull: Aabb = {
        x0: Math.min(q.x0, l.x - 0.3), x1: Math.max(q.x1, l.x + 0.3), y0: Math.min(q.y0, l.y), y1: Math.max(q.y1, l.y),
        z0: Math.min(q.z0, l.z - 0.3), z1: Math.max(q.z1, l.z + 0.3),
      };
      // ciò che tocca la lampada è il suo sostegno: non la spegne
      this.shadowers.push(all.filter((b) => near(b, hull, 0) && !near(b, { x0: l.x, x1: l.x, y0: l.y, y1: l.y, z0: l.z, z1: l.z }, 0.2)));
    }
    for (const src of [all, this.shell.get(zone)]) if (src) for (const b of src) if (near(b, q, AO_R)) this.around.push(b);
  }

  private visible(li: number, l: Lamp, x: number, y: number, z: number): number {
    const list = this.shadowers[li];
    if (!list?.length) return 1;
    let v = 0;
    for (let k = 0; k < PANEL.length; k++) {
      // due campioni opposti d'accordo: piena luce o piena ombra, inutile cercare la penombra
      if (k === 2 && v !== 1) return v / 2;
      const [ox, oz] = PANEL[k];
      const dx = l.x + ox - x, dy = l.y - y, dz = l.z + oz - z;
      let clear = 1;
      for (const b of list) if (hit(b, x, y, z, dx, dy, dz) < 0.96) { clear = 0; break; }
      v += clear;
    }
    return v / PANEL.length;
  }

  /** Occlusione a corto raggio: gli angoli e i punti di appoggio si scuriscono. */
  private occlusion(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
    if (!this.around.length) return 1;
    let occ = 0;
    // la normale e quattro direzioni inclinate attorno ad essa
    for (let k = 0; k < 6; k++) {
      const a = k * 1.0472 + 0.4, u = Math.cos(a), v = Math.sin(a);
      const dx = (nx * 0.5 + (nx ? 0 : u) * 0.86) * AO_R, dy = (ny * 0.5 + (ny ? 0 : nx ? u : v) * 0.86) * AO_R, dz = (nz * 0.5 + (nz ? 0 : v) * 0.86) * AO_R;
      let t = 1;
      for (const b of this.around) t = Math.min(t, hit(b, x, y, z, dx, dy, dz));
      occ += 1 - t;
    }
    return 1 - 0.62 * (occ / 6);
  }

  /** Luce (con e senza corrente) in un punto con una normale, per una zona. */
  light(zone: string, x: number, y: number, z: number, nx: number, ny: number, nz: number, out: { on: RGB; off: RGB }, shaded = false): void {
    const a = zone === 'out' ? { on: OUT_AMB_ON, off: OUT_AMB_ON } : this.amb.get(zone) ?? { on: [0.025, 0.025, 0.03] as RGB, off: [0.012, 0.012, 0.015] as RGB };
    out.on[0] = a.on[0]; out.on[1] = a.on[1]; out.on[2] = a.on[2];
    out.off[0] = a.off[0]; out.off[1] = a.off[1]; out.off[2] = a.off[2];
    const list = this.byZone.get(zone);
    if (!list) return;
    for (let li = 0; li < list.length; li++) {
      const l = list[li];
      const dx = l.x - x, dy = l.y - y, dz = l.z - z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > l.r * l.r * 16) continue; // fuori portata: la gran parte dei lampioni della città
      const d = Math.sqrt(d2) + 1e-4;
      const lam = Math.max(0, (dx * nx + dy * ny + dz * nz) / d);
      const diff = lam * 0.85 + 0.15 * Math.max(0, (dx * nx + dy * ny + dz * nz) / d + 0.6) / 1.6;
      if (diff <= 0) continue;
      const att = (shaded ? 0.12 + 0.88 * this.visible(li, l, x, y, z) : 1) * l.i / (1 + (d / l.r) * (d / l.r)) * Math.max(0, 1 - d / (l.r * 4));
      const v = diff * att;
      if (l.mode !== 'emerg') { out.on[0] += l.col[0] * v; out.on[1] += l.col[1] * v; out.on[2] += l.col[2] * v; }
      if (l.mode !== 'main') { out.off[0] += l.col[0] * v; out.off[1] += l.col[1] * v; out.off[2] += l.col[2] * v; }
    }
    if (shaded) {
      const k = this.occlusion(x, y, z, nx, ny, nz);
      for (let i = 0; i < 3; i++) { out.on[i] *= k; out.off[i] *= k; }
    }
  }
}

const tmp = { on: [0, 0, 0] as RGB, off: [0, 0, 0] as RGB };

/** Codifica del tipo di superficie nel canale alfa del colore. */
const alphaOf = (emit?: 0 | 1 | 2): number => (emit === 1 ? 0 : emit === 2 ? 0.5 : 1);

/** Aggiunge un quadrilatero suddiviso (p0 origine, u e v lati) con la sua normale. */
function quad(
  m: MeshArrays, baker: Baker | null, zone: string, p: number, c: RGB, a: number,
  o: [number, number, number], u: [number, number, number], v: [number, number, number], n: [number, number, number],
  nu: number, nv: number, fixed?: { on: RGB; off: RGB }, mat = 0,
): void {
  const base = m.pos.length / 3;
  const shaded = !!baker && !fixed && a === 1 && zone !== 'out';
  if (shaded) baker.prepare(zone, {
    x0: Math.min(o[0], o[0] + u[0] + v[0]), x1: Math.max(o[0], o[0] + u[0] + v[0]), y0: Math.min(o[1], o[1] + u[1] + v[1]), y1: Math.max(o[1], o[1] + u[1] + v[1]),
    z0: Math.min(o[2], o[2] + u[2] + v[2]), z1: Math.max(o[2], o[2] + u[2] + v[2]),
  });
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const s = i / nu, t = j / nv;
    const x = o[0] + u[0] * s + v[0] * t, y = o[1] + u[1] * s + v[1] * t, z = o[2] + u[2] * s + v[2] * t;
    m.pos.push(x, y, z); m.nrm.push(n[0], n[1], n[2]); m.col.push(c[0], c[1], c[2], a); m.pidx.push(p); m.mat.push(mat);
    if (fixed) { m.on.push(...fixed.on); m.off.push(...fixed.off); }
    else if (a < 1 || !baker) { m.on.push(1, 1, 1); m.off.push(a === 0.5 ? 1 : 0.06, a === 0.5 ? 1 : 0.06, a === 0.5 ? 1 : 0.06); }
    else { baker.light(zone, x + n[0] * 0.02, y + n[1] * 0.02, z + n[2] * 0.02, n[0], n[1], n[2], tmp, shaded); m.on.push(...tmp.on); m.off.push(...tmp.off); }
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const k = base + j * (nu + 1) + i;
    m.idx.push(k, k + 1, k + nu + 2, k, k + nu + 2, k + nu + 1);
  }
}

export function addBox(m: MeshArrays, b: Box, baker: Baker | null, fixed?: { on: RGB; off: RGB }): void {
  const a = alphaOf(b.emit);
  // muri e pavimenti fitti quanto basta per ombre leggibili; gli arredi un po' meno
  const inside = !!baker && b.zone !== 'out' && a === 1;
  const step = inside ? (isFloor(b) ? 0.22 : isShell(b) ? 0.4 : Math.min(b.tess ?? 1.6, 0.5)) : b.tess ?? (a < 1 ? 99 : 1.6);
  const div = (len: number) => Math.max(1, Math.min(90, Math.ceil(len / step)));
  const mat = a < 1 ? MAT.plain : materialOf(b);
  const W = b.x1 - b.x0, Hh = b.y1 - b.y0, D = b.z1 - b.z0;
  const skip = b.skip ?? 0;
  const z = (k: keyof NonNullable<Box['zones']>) => b.zones?.[k] ?? b.zone;
  // -x
  if (!(skip & 1)) quad(m, baker, z('nx'), b.p, b.c, a, [b.x0, b.y0, b.z0], [0, 0, D], [0, Hh, 0], [-1, 0, 0], div(D), div(Hh), fixed, z('nx') === 'out' ? 0 : mat);
  if (!(skip & 2)) quad(m, baker, z('px'), b.p, b.c, a, [b.x1, b.y0, b.z1], [0, 0, -D], [0, Hh, 0], [1, 0, 0], div(D), div(Hh), fixed, z('px') === 'out' ? 0 : mat);
  if (!(skip & 4)) quad(m, baker, z('ny'), b.p, b.c, a, [b.x0, b.y0, b.z1], [W, 0, 0], [0, 0, -D], [0, -1, 0], div(W), div(D), fixed, z('ny') === 'out' ? 0 : mat);
  if (!(skip & 8)) quad(m, baker, z('py'), b.p, b.c, a, [b.x0, b.y1, b.z0], [W, 0, 0], [0, 0, D], [0, 1, 0], div(W), div(D), fixed, z('py') === 'out' ? 0 : mat);
  if (!(skip & 16)) quad(m, baker, z('nz'), b.p, b.c, a, [b.x1, b.y0, b.z0], [-W, 0, 0], [0, Hh, 0], [0, 0, -1], div(W), div(Hh), fixed, z('nz') === 'out' ? 0 : mat);
  if (!(skip & 32)) quad(m, baker, z('pz'), b.p, b.c, a, [b.x0, b.y0, b.z1], [W, 0, 0], [0, Hh, 0], [0, 0, 1], div(W), div(Hh), fixed, z('pz') === 'out' ? 0 : mat);
}

export function addCyl(m: MeshArrays, c: Cyl, baker: Baker | null, fixed?: { on: RGB; off: RGB }): void {
  const a = alphaOf(c.emit);
  const n = c.seg < 16 && Math.max(c.r0, c.r1) > 0.05 && c.zone !== 'out' && c.c !== COL.pine ? 16 : c.seg;
  const mat = BY_COLOR.get(c.c) ?? MAT.plain;
  const slope = (c.r0 - c.r1) / Math.max(1e-3, c.y1 - c.y0);
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2, am = (a0 + a1) / 2;
    const p0: [number, number, number] = [c.x + Math.cos(a0) * c.r0, c.y0, c.z + Math.sin(a0) * c.r0];
    const p1: [number, number, number] = [c.x + Math.cos(a1) * c.r0, c.y0, c.z + Math.sin(a1) * c.r0];
    const q0: [number, number, number] = [c.x + Math.cos(a0) * c.r1, c.y1, c.z + Math.sin(a0) * c.r1];
    const q1: [number, number, number] = [c.x + Math.cos(a1) * c.r1, c.y1, c.z + Math.sin(a1) * c.r1];
    const len = Math.hypot(1, slope);
    // lato come due triangoli (quadrilatero non planare per i coni: va bene in low-poly)
    const base = m.pos.length / 3;
    for (const p of [p0, p1, q1, q0]) {
      const at = n >= 12 ? (p === p0 || p === q0 ? a0 : a1) : am; // fianchi lisci, non sfaccettati
      const nrm: [number, number, number] = [Math.cos(at) / len, slope / len, Math.sin(at) / len];
      m.pos.push(...p); m.nrm.push(...nrm); m.col.push(c.c[0], c.c[1], c.c[2], a); m.pidx.push(c.p); m.mat.push(mat);
      if (fixed) { m.on.push(...fixed.on); m.off.push(...fixed.off); }
      else if (a < 1 || !baker) { m.on.push(1, 1, 1); m.off.push(a === 0.5 ? 1 : 0.06, a === 0.5 ? 1 : 0.06, a === 0.5 ? 1 : 0.06); }
      else { baker.light(c.zone, p[0] + nrm[0] * 0.02, p[1], p[2] + nrm[2] * 0.02, nrm[0], nrm[1], nrm[2], tmp); m.on.push(...tmp.on); m.off.push(...tmp.off); }
    }
    m.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  // tappo superiore
  if (c.r1 > 0.01) {
    const base = m.pos.length / 3;
    const pts: [number, number, number][] = [[c.x, c.y1, c.z]];
    for (let i = 0; i <= n; i++) { const t = (i / n) * Math.PI * 2; pts.push([c.x + Math.cos(t) * c.r1, c.y1, c.z + Math.sin(t) * c.r1]); }
    for (const p of pts) {
      m.pos.push(...p); m.nrm.push(0, 1, 0); m.col.push(c.c[0], c.c[1], c.c[2], a); m.pidx.push(c.p); m.mat.push(mat);
      if (fixed) { m.on.push(...fixed.on); m.off.push(...fixed.off); }
      else if (a < 1 || !baker) { m.on.push(1, 1, 1); m.off.push(0.06, 0.06, 0.06); }
      else { baker.light(c.zone, p[0], p[1] + 0.02, p[2], 0, 1, 0, tmp); m.on.push(...tmp.on); m.off.push(...tmp.off); }
    }
    for (let i = 1; i <= n; i++) m.idx.push(base, base + i, base + i + 1);
  }
}

/**
 * Forma arrotondata (superellissoide) che riempie la scatola: arti, teste e busti delle figure.
 * La luce è quella fissa del punto in cui sta la figura, modulata dalla normale perché il volume si legga.
 */
export function addRound(m: MeshArrays, b: Box, lit: { on: RGB; off: RGB }): void {
  const hx = (b.x1 - b.x0) / 2, hy = (b.y1 - b.y0) / 2, hz = (b.z1 - b.z0) / 2;
  const cx = b.x0 + hx, cy = b.y0 + hy, cz = b.z0 + hz;
  const lo = Math.min(hx, hy, hz), hi = Math.max(hx, hy, hz);
  const e = hi / lo < 1.6 ? 0.85 : 0.5; // quasi cubica: una testa; allungata: un arto dagli spigoli morbidi
  const U = 16, V = 10, base = m.pos.length / 3, mat = BY_COLOR.get(b.c) ?? MAT.plain;
  const pw = (v: number, k: number) => Math.sign(v) * Math.pow(Math.abs(v), k);
  for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) {
    const th = (j / V - 0.5) * Math.PI, ph = (i / U) * Math.PI * 2;
    const ct = Math.cos(th), st = Math.sin(th), cp = Math.cos(ph), sp = Math.sin(ph);
    m.pos.push(cx + hx * pw(ct, e) * pw(cp, e), cy + hy * pw(st, e), cz + hz * pw(ct, e) * pw(sp, e));
    let nx = pw(ct, 2 - e) * pw(cp, 2 - e) / hx, ny = pw(st, 2 - e) / hy, nz = pw(ct, 2 - e) * pw(sp, 2 - e) / hz;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    m.nrm.push(nx, ny, nz); m.col.push(b.c[0], b.c[1], b.c[2], 1); m.pidx.push(b.p); m.mat.push(mat);
    const k = 0.86 + 0.36 * ny + 0.08 * nx;
    m.on.push(lit.on[0] * k, lit.on[1] * k, lit.on[2] * k); m.off.push(lit.off[0] * k, lit.off[1] * k, lit.off[2] * k);
  }
  for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) {
    const k = base + j * (U + 1) + i;
    m.idx.push(k, k + 1, k + U + 2, k, k + U + 2, k + U + 1);
  }
}

/** Luce costante per un oggetto mobile: campionata al suo centro, verso l'alto e di lato. */
export function bakeAt(baker: Baker, zone: string, x: number, y: number, z: number): { on: RGB; off: RGB } {
  const acc = { on: [0, 0, 0] as RGB, off: [0, 0, 0] as RGB };
  const dirs: [number, number, number][] = [[0, 1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];
  for (const d of dirs) {
    baker.light(zone, x, y, z, d[0], d[1], d[2], tmp);
    for (let k = 0; k < 3; k++) { acc.on[k] += tmp.on[k] / dirs.length; acc.off[k] += tmp.off[k] / dirs.length; }
  }
  return acc;
}
