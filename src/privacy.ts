import "./styles/fonts.css";
import "./styles/main.css";
import { DISCLAIMER } from "./config/siteConfig";

const footer = document.getElementById("disclaimer-footer");
if (footer) footer.textContent = DISCLAIMER;
