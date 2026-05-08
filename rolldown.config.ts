import { defineConfig } from "rolldown";

export default defineConfig([
  {
    input: {
      index: "src/index.ts",
      "esp-nvs-decode": "src/cli/esp-nvs-decode.ts",
    },
    external: [/^node:/],
    output: {
      dir: "dist/esm",
      format: "esm",
      entryFileNames: "[name].js",
      chunkFileNames: "[name].js",
    },
    resolve: {
      extensions: [".ts", ".js"],
    },
  },
  {
    input: {
      index: "src/index.ts",
      "esp-nvs-decode": "src/cli/esp-nvs-decode.ts",
    },
    external: [/^node:/],
    output: {
      dir: "dist/cjs",
      format: "cjs",
      entryFileNames: "[name].cjs",
      chunkFileNames: "[name].cjs",
    },
    resolve: {
      extensions: [".ts", ".js"],
    },
  },
]);
