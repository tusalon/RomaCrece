import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// Sin la configuración de Supabase la app se abre sin inicio de sesión y guarda solo en el
// teléfono. Un build así no debe publicarse: aquí falla en vez de salir «bien».
// Para un build de prueba sin Supabase: ALLOW_BUILD_WITHOUT_SUPABASE=1.
export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const configured = Boolean(env.VITE_SUPABASE_URL?.trim() && env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim());
  if (command === "build" && !configured && process.env.ALLOW_BUILD_WITHOUT_SUPABASE !== "1") {
    throw new Error("Faltan VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY (.env.local o variables de entorno): no se genera un build sin inicio de sesión.");
  }
  return {
  root: "pages",
  envDir: "..",
  base: "/RomaCrece/",
  publicDir: "../public",
  plugins: [react()],
  build: {
    outDir: "../docs",
    emptyOutDir: true,
  },
};
});
