import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwind from "tailwindcss";
import autoprefixer from "autoprefixer";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root,
  base: "./",
  plugins: [react()],
  resolve: { alias: { "@core": fileURLToPath(new URL("../src/core", import.meta.url)) } },
  css: { postcss: { plugins: [tailwind({ config: fileURLToPath(new URL("./tailwind.config.js", import.meta.url)) }), autoprefixer()] } },
  server: { port: 5173, proxy: { "/api": "http://127.0.0.1:4173", "/ws": { target: "ws://127.0.0.1:4173", ws: true } }, fs: { allow: [fileURLToPath(new URL("..", import.meta.url))] } },
  build: { outDir: fileURLToPath(new URL("./dist", import.meta.url)), emptyOutDir: true, chunkSizeWarningLimit: 900, sourcemap: false },
});
