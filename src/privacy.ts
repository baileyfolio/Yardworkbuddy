import "./styles/fonts.css";
import "./styles/main.css";
import { DISCLAIMER } from "./config/siteConfig";

for (const id of ["disclaimer-footer", "disclaimer-near"]) {
  const node = document.getElementById(id);
  if (node) node.textContent = DISCLAIMER;
}

import { setupProStrip } from "./lib/proStrip";

setupProStrip();
