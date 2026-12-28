import { defineConfig } from "vite";
import { resolve } from "node:path";

// Multi-page static build: "/" and "/privacy/" (served at /privacy on Cloudflare Pages).
export default defineConfig({
  appType: "mpa",
  build: {
    target: "es2020",
    sourcemap: false,
    rollupOptions: {
      input: {
        main: resolve(__dirname, "index.html"),
        privacy: resolve(__dirname, "privacy/index.html"),
      },
    },
  },
});
