// L'account del giocatore SeedXY. Accesso e salvataggio online stanno in uno script unico per tutti
// i giochi (https://seedxygames.github.io/seedxy-auth.js), caricato da index.html.
export interface Account {
  name: string;
  avatar?: string;
}

export interface SeedXYApi {
  /** Apre il pannello: accesso con Google o GitHub, oppure l'account. */
  togglePanel(open?: boolean): void;
  /** Porta nell'account i progressi appena salvati nel browser. */
  syncLocalProgress(): Promise<void>;
}

declare global {
  interface Window { SeedXY?: SeedXYApi }
}

/** Nome mostrato a chi gioca senza account. */
export const GUEST_NAME = 'Guardiano';

export function currentAccount(): Account | null {
  try {
    const u = JSON.parse(localStorage.getItem('seedxy.user') ?? 'null');
    return u?.name ? { name: u.name, avatar: u.avatar } : null;
  } catch { return null; }
}
