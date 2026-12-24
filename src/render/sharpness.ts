// Nitidezza: si disegna alla densità vera dello schermo (fino a 1,5×). Se il computer non sta dietro, si scende da soli.
const LEVELS = [1.5, 1.25, 1, 0.85];
const SLOW = 1 / 40, WINDOW = 90;

export class Sharpness {
  private level = 0; private sum = 0; private n = 0; private bad = 0;
  /** Pixel disegnati per pixel CSS. */
  get ratio(): number { return Math.min(LEVELS[this.level], Math.max(1, globalThis.devicePixelRatio || 1)); }
  /** Un fotogramma in più: restituisce true quando conviene ridisegnare con meno pixel. */
  frame(dt: number): boolean {
    if (dt >= 0.1) return false; // scheda in secondo piano o caricamento: non conta
    this.sum += dt;
    if (++this.n < WINDOW) return false;
    this.bad = this.sum / this.n > SLOW ? this.bad + 1 : 0;
    this.sum = this.n = 0;
    if (this.bad < 2) return false;
    this.bad = 0;
    const was = this.ratio;
    while (this.level < LEVELS.length - 1 && this.ratio >= was) this.level++;
    return this.ratio < was;
  }
}
