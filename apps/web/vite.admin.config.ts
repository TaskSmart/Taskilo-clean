import path from "node:path";
import { lingui } from "@lingui/vite-plugin";
import babel from "@rolldown/plugin-babel";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { dedupeTldtsTrie } from "./server/tldts-trie.js";

export default defineConfig({
  root: path.join(import.meta.dirname, "admin"),
  envDir: path.join(import.meta.dirname, "../.."),
  publicDir: false,
  build: {
    outDir: path.join(import.meta.dirname, "dist-admin"),
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "zod", test: /[\\/]node_modules[\\/]zod[\\/]|[\\/]src[\\/]zod-config\.ts$/ },
          ],
        },
      },
    },
  },
  plugins: [
    dedupeTldtsTrie(),
    react(),
    babel({ plugins: ["@lingui/babel-plugin-lingui-macro"] }),
    lingui(),
    tailwindcss(),
  ],
});
