// Chi emette luce lo dichiara qui. Nel canale alfa della scena resta scritto quanto brilla: il bagliore nasce solo da lì,
// così muri chiari e pavimenti lucidi non si accendono. Nessun passo in più da disegnare.
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer';

class GlowPlugin extends MaterialPluginBase {
  constructor(m: StandardMaterial, private readonly power: number) { super(m, 'ThsGlow', 220, { THSGLOW: false }); this._enable(true); }
  override getClassName(): string { return 'ThsGlow'; }
  override prepareDefines(d: object): void { (d as Record<string, boolean>).THSGLOW = true; }
  override getUniforms() { return { ubo: [{ name: 'thsGlow', size: 1, type: 'float' }], fragment: '#ifdef THSGLOW\nuniform float thsGlow;\n#endif\n' }; }
  override bindForSubMesh(u: UniformBuffer): void { u.updateFloat('thsGlow', this.power); }
  override getCustomCode(type: string): { [k: string]: string } | null { return type === 'fragment' ? { CUSTOM_FRAGMENT_MAIN_END: '#ifdef THSGLOW\ngl_FragColor.a=1.0+thsGlow;\n#endif\n' } : null; }
}
/** `power`: 1 = lampadina. Spenta non brilla: conta il colore che ha in quel momento. Solo per materiali opachi. */
export function glows(m: StandardMaterial, power: number): StandardMaterial { new GlowPlugin(m, power); return m; }

/** Chi è trasparente (vetri, pioggia, pulviscolo) non tocca il canale del bagliore. */
export function keepGlow(engine: AbstractEngine): void {
  const st = (engine as unknown as { alphaState: { setAlphaBlendFunctionParameters: (a: number, b: number, c: number, d: number, i?: number) => void } }).alphaState, set = st.setAlphaBlendFunctionParameters.bind(st);
  st.setAlphaBlendFunctionParameters = (a, b, c, d, i) => (a === 770 && (b === 771 || b === 1) ? set(a, b, 0, 1, i) : set(a, b, c, d, i));
}
