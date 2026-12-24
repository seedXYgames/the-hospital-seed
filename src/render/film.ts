// Resa finale dell'immagine dal vivo: bagliore delle luci, curva ACES, toni, vignettatura e grana.
import type { Camera } from '@babylonjs/core/Cameras/camera';
import { Constants } from '@babylonjs/core/Engines/constants';
import { PostProcess } from '@babylonjs/core/PostProcesses/postProcess';

export class FilmLook {
  bloom = 1;
  private readonly chain: PostProcess[];
  private time = 0; private gain = 1; private dread = 0;
  constructor(private readonly camera: Camera) {
    const engine = camera.getScene().getEngine();
    const type = engine.getCaps().textureHalfFloatRender ? Constants.TEXTURETYPE_HALF_FLOAT : Constants.TEXTURETYPE_UNSIGNED_BYTE;
    const mk = (n: string, frag: string, uniforms: string[], samplers: string[] | null, ratio: number) =>
      new PostProcess(n, frag, uniforms, samplers, ratio, camera, Constants.TEXTURE_BILINEAR_SAMPLINGMODE, engine, false, null, type);
    const bright = mk('ths.bright', 'thsBright', ['uTexel'], null, 1), h = mk('ths.blurH', 'thsBlur', ['uStep'], null, 0.25), v = mk('ths.blurV', 'thsBlur', ['uStep'], null, 0.25);
    const final = mk('ths.final', 'thsFinal', ['uCal', 'uTime'], ['uScene'], 0.25);
    bright.samples = 4;
    bright.onApply = (e) => { e.setFloat2('uTexel', 1 / bright.width, 1 / bright.height); };
    h.onApply = (e) => { e.setFloat2('uStep', 1 / h.width, 0); };
    v.onApply = (e) => { e.setFloat2('uStep', 0, 1 / v.height); };
    final.onApply = (e) => {
      e.setTextureFromPostProcess('uScene', bright);
      e.setFloat4('uCal', this.gain, 1, 0.42 + 0.35 * this.dread, 0.022);
      e.setFloat2('uTime', this.time % 1000, 0.6 * this.bloom);
    };
    this.chain = [bright, h, v, final];
  }
  setSamples(n: number): void { this.chain[0].samples = n; }
  update(time: number, gain: number, dread: number): void { this.time = time; this.gain = gain; this.dread = Math.max(0, Math.min(1, dread)); }
  dispose(): void { for (const p of this.chain) p.dispose(this.camera); }
}
