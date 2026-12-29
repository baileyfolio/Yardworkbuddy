import "./styles/fonts.css";
import "./styles/main.css";
import { DISCLAIMER } from "./config/siteConfig";

for (const id of ["disclaimer-footer", "disclaimer-near"]) {
  const node = document.getElementById(id);
  if (node) node.textContent = DISCLAIMER;
}

import { setupProStrip } from "./lib/proStrip";

setupProStrip();

// About page only: loads AdSense for visitors who are not active Pro subscribers.
// On /privacy, /terms and the 404 page the ads module exits without doing anything.
import { setupAds } from "./lib/ads";
import { setupProCard } from "./lib/proCard";
import { setupTour } from "./lib/tour";

setupProCard();
setupTour();

void setupAds();
