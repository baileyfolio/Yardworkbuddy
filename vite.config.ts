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
        guides: resolve(__dirname, "guides/index.html"),
        guideMulch: resolve(__dirname, "guides/how-much-mulch-do-i-need/index.html"),
        guideGravel: resolve(__dirname, "guides/how-much-gravel-do-i-need/index.html"),
        guideMulchBags: resolve(__dirname, "guides/how-many-bags-of-mulch-in-a-yard/index.html"),
        guideGravelYards: resolve(__dirname, "guides/cubic-yards-of-gravel-calculator/index.html"),
        guideTopsoil: resolve(__dirname, "guides/how-much-topsoil-do-i-need/index.html"),
        pea_gravel_calculator: resolve(__dirname, "pea-gravel-calculator/index.html"),
        river_rock_calculator: resolve(__dirname, "river-rock-calculator/index.html"),
        decomposed_granite_calculator: resolve(__dirname, "decomposed-granite-calculator/index.html"),
        driveway_gravel_calculator: resolve(__dirname, "driveway-gravel-calculator/index.html"),
        pine_straw_calculator: resolve(__dirname, "pine-straw-calculator/index.html"),
        compost_calculator: resolve(__dirname, "compost-calculator/index.html"),
        fill_dirt_calculator: resolve(__dirname, "fill-dirt-calculator/index.html"),
        notFound: resolve(__dirname, "404.html"),
      },
    },
  },
});
