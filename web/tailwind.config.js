import { fileURLToPath } from "node:url";
const here = (p) => fileURLToPath(new URL(p, import.meta.url));
/** @type {import('tailwindcss').Config} */
export default {
  content: [here("./index.html"), here("./src/**/*.{ts,tsx}")],
  theme: {
    extend: {
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"],
        mono: ["JetBrains Mono", "SF Mono", "ui-monospace", "Menlo", "Consolas", "monospace"],
      },
      colors: { ink: { 950: "#07080a", 900: "#0c0d10", 850: "#101115", 800: "#15171c", 700: "#1d2027", 600: "#2a2e37" } },
      keyframes: {
        pulseDot: { "0%,100%": { opacity: "1" }, "50%": { opacity: ".35" } },
        slideIn: { from: { opacity: "0", transform: "translateY(-4px)" }, to: { opacity: "1", transform: "none" } },
        scan: { from: { transform: "translateX(-100%)" }, to: { transform: "translateX(100%)" } },
      },
      animation: { pulseDot: "pulseDot 1.6s ease-in-out infinite", slideIn: "slideIn .25s ease-out", scan: "scan 2.4s linear infinite" },
    },
  },
  plugins: [],
};
