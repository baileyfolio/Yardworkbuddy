/**
 * Tiny in-page bridge between the calculator (main.ts) and the Pro quote builder (pro.ts).
 * Nothing here touches the network or storage.
 */
import type { MaterialQuantities } from "./quote";
import type { CalcId } from "./share";

export interface CalcSnapshot extends MaterialQuantities {
  calc: CalcId;
  materialLabel: string;
}

let current: CalcSnapshot | null = null;
const listeners = new Set<(s: CalcSnapshot) => void>();

export function publishSnapshot(s: CalcSnapshot): void {
  current = s;
  for (const l of listeners) l(s);
}

export function subscribeSnapshot(listener: (s: CalcSnapshot) => void): () => void {
  listeners.add(listener);
  if (current) listener(current);
  return () => listeners.delete(listener);
}
