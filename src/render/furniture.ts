// Arredi fotografici dell'ospedale: un modello per tipo e per piano, disegnato a istanze con la luce del punto in cui sta.
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Matrix, Quaternion, Vector3, Vector4 } from '@babylonjs/core/Maths/math.vector';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import type { Scene } from '@babylonjs/core/scene';
import type { Prop } from '../world/geom';
import { FLOORS, H } from '../world/hospital';
import { propLight, type Baker } from './bake';
import type { RealAssets } from './realAssets';

/** Quanto schiarire la foto di un materiale scuro: le lampade dell'ospedale sono deboli, i legni bruni sparirebbero. */
const LIFT: Record<string, number> = {
  sofa_02: 1.7, modern_arm_chair_01_1: 1.7, dining_chair_02: 1.5, round_wooden_table_02: 1.6, Television_01: 1.2, metal_office_desk: 1.25, wheelchair_01: 1.2, wall_clock_0: 1.3,
};

export class Furniture {
  readonly mats: ShaderMaterial[] = [];
  readonly meshes: Mesh[] = [];
  private readonly byFloor = new Map<number, Mesh[]>();

  constructor(scene: Scene, a: RealAssets, props: Prop[], baker: Baker, uniforms: string[]) {
    const white = RawTexture.CreateRGBATexture(new Uint8Array([210, 206, 198, 255]), 1, 1, scene, false, false);
    const flat = RawTexture.CreateRGBATexture(new Uint8Array([128, 128, 150, 255]), 1, 1, scene, false, false);
    const mats = new Map<string, ShaderMaterial | null>();
    const matOf = (name: string): ShaderMaterial | null => {
      let m = mats.get(name);
      if (m !== undefined) return m;
      const info = a.mats[name];
      if (info.a === 'B' && !/crate|broom/.test(name)) { mats.set(name, null); return null; } // vetri e decalcomanie: non servono
      m = new ShaderMaterial(`prop-${name}`, scene, { vertex: 'thsProp', fragment: 'thsProp' }, {
        attributes: ['position', 'normal', 'uv', 'litOn', 'litOff', 'dirOn', 'dirOff'], uniforms: [...uniforms, 'matInfo', 'lift'], samplers: ['albedoTex', 'normalTex', 'torchDepth'],
      });
      m.backFaceCulling = false;
      m.setTexture('albedoTex', a.tex.get(name) ?? white); m.setTexture('normalTex', a.tex.get(`${name}_n`) ?? flat);
      m.setVector4('matInfo', new Vector4(info.c[0], info.c[1], info.c[2], info.a === 'M' ? 1 : 0));
      m.setFloat('lift', LIFT[name] ?? 1);
      mats.set(name, m); this.mats.push(m);
      return m;
    };
    const groups = new Map<string, Prop[]>();
    for (const p of props) { const k = `${p.m}|${FLOORS[Math.max(0, Math.min(2, Math.floor((p.y + 0.3) / H)))]}`, g = groups.get(k); if (g) g.push(p); else groups.set(k, [p]); }
    for (const [key, list] of groups) {
      const [name, fl] = key.split('|'), v = a.models.get(name)?.[0], f = Number(fl);
      if (!v) continue;
      // origine al centro della base, qualunque fosse quella del modello
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (const q of v.prims) { const P = q.vd.positions as Float32Array; for (let i = 0; i < P.length; i++) { lo[i % 3] = Math.min(lo[i % 3], P[i]); hi[i % 3] = Math.max(hi[i % 3], P[i]); } }
      const dim = [hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]], off = [-(lo[0] + hi[0]) / 2, -lo[1], -(lo[2] + hi[2]) / 2];
      const n = list.length, world = new Float32Array(n * 16), on = new Float32Array(n * 4), of = new Float32Array(n * 4), dn = new Float32Array(n * 4), df = new Float32Array(n * 4);
      list.forEach((p, i) => {
        const want = [p.w, p.h, p.d].map((x, k) => (x > 0 ? x / dim[k] : 0)), given = want.filter((x) => x > 0);
        const all = given.length ? given.reduce((s, x) => s + x, 0) / given.length : 1, sc = want.map((x) => x || all);
        // il davanti dei modelli è verso -z
        Matrix.Compose(new Vector3(sc[0], sc[1], sc[2]), Quaternion.RotationAxis(Vector3.Up(), Math.atan2(-p.nx, -p.nz)), new Vector3(p.x, p.y, p.z)).copyToArray(world, i * 16);
        const l = propLight(baker, p.zone, p.x + p.nx * 0.1, p.y + dim[1] * sc[1] * 0.65, p.z + p.nz * 0.1), e = i * 4, base = Math.floor((p.y + 0.3) / H) * H;
        on.set([...l.on, p.p], e); of.set([...l.off, p.tint ?? 1], e); dn.set([...l.dOn, base], e); df.set([...l.dOff, 0], e);
      });
      for (const q of v.prims) {
        const mat = matOf(q.mat);
        if (!mat) continue;
        const mesh = new Mesh(`prop-${key}`, scene), vd = new VertexData(), src = q.vd.positions as Float32Array, pos = new Float32Array(src.length);
        for (let i = 0; i < src.length; i++) pos[i] = src[i] + off[i % 3];
        vd.positions = pos; vd.normals = q.vd.normals; vd.uvs = q.vd.uvs; vd.indices = q.vd.indices; vd.applyToMesh(mesh, false);
        mesh.material = mat; mesh.isPickable = false;
        mesh.thinInstanceSetBuffer('matrix', world, 16, true);
        for (const [k, b] of [['litOn', on], ['litOff', of], ['dirOn', dn], ['dirOff', df]] as const) mesh.thinInstanceSetBuffer(k, b, 4, true);
        mesh.thinInstanceRefreshBoundingInfo(true);
        this.meshes.push(mesh);
        const l = this.byFloor.get(f); if (l) l.push(mesh); else this.byFloor.set(f, [mesh]);
      }
    }
  }

  /** Si disegnano solo i piani da cui si guarda. */
  show(ys: number[]): void {
    for (const [f, list] of this.byFloor) {
      const y = (f - FLOORS[0]) * H + 1.6, on = ys.some((v) => Math.abs(v - y) < 2.7);
      for (const m of list) if (m.isEnabled() !== on) m.setEnabled(on);
    }
  }
}
