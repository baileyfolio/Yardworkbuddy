/**
 * "For contractors" Pro card on the home and calculator pages.
 *
 * The card is static HTML and visible without JavaScript. It is hidden only when the
 * non-HttpOnly hint cookie says the visitor is a known Pro subscriber (ywb_pro_ads=pro).
 * No network request is made.
 */

import { readProHint } from "./ads";

export function shouldHideProCard(cookieString: string): boolean {
  return readProHint(cookieString) === "pro";
}

export function setupProCard(doc: Document = document): void {
  const card = doc.querySelector<HTMLElement>("#pro-card");
  if (!card) return;
  let cookie = "";
  try {
    cookie = doc.cookie;
  } catch {
    cookie = "";
  }
  card.hidden = shouldHideProCard(cookie);
}
