import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./src/pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        background: "#070b14",
        surface: "#0f1626",
        surfaceHover: "#162036",
        borderSubtle: "#1e2d4a",
        accent: "#10b981",
        danger: "#ef4444",
      },
    },
  },
  plugins: [],
};

export default config;
