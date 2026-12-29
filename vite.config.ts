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
        about: resolve(__dirname, "about/index.html"),
        mulch: resolve(__dirname, "mulch-calculator/index.html"),
        gravel: resolve(__dirname, "gravel-calculator/index.html"),
        topsoil: resolve(__dirname, "topsoil-calculator/index.html"),
        sod: resolve(__dirname, "sod-calculator/index.html"),
        raisedBed: resolve(__dirname, "raised-bed-soil-calculator/index.html"),
        pro: resolve(__dirname, "pro/index.html"),
        terms: resolve(__dirname, "terms/index.html"),
        notFound: resolve(__dirname, "404.html"),
      },
    },
  },
});
