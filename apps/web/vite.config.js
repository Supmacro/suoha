import vue from "@vitejs/plugin-vue";
export default {
  plugins: [
    vue({
      template: {
        compilerOptions: { isCustomElement: (tag) => tag === "mainline-radar" },
      },
    }),
  ],
  base: "./",
  build: { outDir: "../../public/research", emptyOutDir: true },
};
