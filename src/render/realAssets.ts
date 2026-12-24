// Materiali e modelli fotografici (Poly Haven, CC0: vedi CREDITS.md). Si caricano una volta sola, prima del menu,
// e restano in memoria fra una partita e l'altra in una scena d'appoggio che non viene mai disegnata.
import { Scene } from '@babylonjs/core/scene';
import type { Engine } from '@babylonjs/core/Engines/engine';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { RawTexture2DArray } from '@babylonjs/core/Materials/Textures/rawTexture2DArray';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { Tools } from '@babylonjs/core/Misc/tools';
import index from './assets/real/models.json';

const URLS = import.meta.glob('./assets/real/*.{webp,bin}', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const url = (f: string): string => URLS[`./assets/real/${f}`];

interface Prim { m: string; v: number; i: number; p: number; n: number; u: number; x: number; u0: number; us: number }
export interface ModelVariant { size: number; dim: number[]; prims: { mat: string; vd: VertexData; tris: number }[] }
export interface MatInfo { c: number[]; a: string; r: number; d: boolean; n: boolean; l?: number }
const INDEX = index as unknown as { models: Record<string, { s: number; d: number[]; prims: Prim[] }[]>; mats: Record<string, MatInfo> };

/** Strati ripetibili delle superfici, nell'ordine usato dallo shader. */
export const LAYERS = 12;

export class RealAssets {
  readonly vault: Scene;
  readonly tex = new Map<string, Texture>();
  readonly models = new Map<string, ModelVariant[]>();
  readonly mats = INDEX.mats;
  surf!: RawTexture2DArray; surfN!: RawTexture2DArray;
  private constructor(readonly engine: Engine) { this.vault = new Scene(engine, { virtual: true }); }

  static async load(engine: Engine, progress: (f: number) => void): Promise<RealAssets> {
    const a = new RealAssets(engine);
    const singles = Object.keys(URLS).map((k) => k.slice('./assets/real/'.length, -5)).filter((k) => !/^m\d+(_n)?$/.test(k) && URLS[`./assets/real/${k}.webp`]);
    let done = 0;
    const jobs: Promise<unknown>[] = [
      ...singles.map((k) => a.single(k)),
      a.layers('m', LAYERS, 1024, '').then((t) => { a.surf = t; }), a.layers('m', LAYERS, 1024, '_n').then((t) => { a.surfN = t; }),
      Tools.LoadFileAsync(url('models.bin'), true).then((b) => a.unpack(b)),
    ];
    for (const j of jobs) void j.then(() => progress(++done / jobs.length));
    await Promise.all(jobs);
    return a;
  }

  /** Una texture che non arriva non ferma il gioco: al suo posto un grigio neutro. */
  private single(name: string): Promise<void> {
    return new Promise((ok) => {
      const t = new Texture(url(name + '.webp'), this.vault, false, true, Texture.TRILINEAR_SAMPLINGMODE, () => ok(), () => {
        this.tex.set(name, RawTexture.CreateRGBATexture(new Uint8Array(name.endsWith('_n') ? [128, 128, 255, 255] : [150, 146, 138, 255]), 1, 1, this.vault, false, false) as Texture); ok();
      });
      t.anisotropicFilteringLevel = 8;
      this.tex.set(name, t);
    });
  }

  private async layers(prefix: string, n: number, size: number, suffix: string): Promise<RawTexture2DArray> {
    const data = new Uint8Array(size * size * 4 * n);
    await Promise.all(Array.from({ length: n }, async (_, k) => {
      const im = new Image();
      im.src = url(`${prefix}${k}${suffix}.webp`);
      try { await im.decode(); } catch { data.fill(128, k * size * size * 4, (k + 1) * size * size * 4); return; }
      const c = document.createElement('canvas'); c.width = c.height = size;
      const g = c.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' })!;
      g.translate(0, size); g.scale(1, -1); g.drawImage(im, 0, 0, size, size);
      data.set(g.getImageData(0, 0, size, size).data, k * size * size * 4);
    }));
    const t = RawTexture2DArray.CreateRGBATexture(data, size, size, n, this.vault, true, false, Texture.TRILINEAR_SAMPLINGMODE);
    t.wrapU = t.wrapV = Texture.WRAP_ADDRESSMODE; t.anisotropicFilteringLevel = 8;
    return t;
  }

  private unpack(b: ArrayBuffer): void {
    for (const [name, vs] of Object.entries(INDEX.models)) if (!name.startsWith('book_')) this.models.set(name, vs.map((v) => ({
      size: v.s, dim: v.d, prims: v.prims.map((p) => {
        const q = new Int16Array(b, p.p, p.v * 3), n = new Int8Array(b, p.n, p.v * 4), u = new Uint16Array(b, p.u, p.v * 2);
        const vd = new VertexData(), pos = new Float32Array(p.v * 3), nor = new Float32Array(p.v * 3), uv = new Float32Array(p.v * 2);
        for (let i = 0; i < p.v; i++) for (let k = 0; k < 3; k++) { pos[i * 3 + k] = (q[i * 3 + k] / 32767) * v.s; nor[i * 3 + k] = n[i * 4 + k] / 127; }
        for (let i = 0; i < p.v * 2; i++) uv[i] = p.u0 + (u[i] / 65535) * p.us;
        vd.positions = pos; vd.normals = nor; vd.uvs = uv; vd.indices = new Uint32Array(new Uint16Array(b, p.x, p.i));
        return { mat: p.m, vd, tris: p.i / 3 };
      }),
    })));
  }
}

let shared: RealAssets | null = null;
export const setRealAssets = (a: RealAssets): void => { shared = a; };
export function realAssets(): RealAssets { if (!shared) throw new Error('materiali non ancora caricati'); return shared; }
