import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      // Edge Functions: corren en Deno (Supabase), fuera de Next.js
      "supabase/functions/*/index.ts",
    ],
  },
  // Sistema de diseño (docs/14, ADR-081): escala de texto cerrada y colores solo por token.
  // Los impresos (carta) sí usan tamaños en px.
  {
    files: ["src/**/*.tsx"],
    ignores: ["src/app/(print)/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "Literal[value=/text-\\[\\d/]", message: "Usa la escala de texto (text-xs, text-table, text-sm, text-base, text-xl, text-2xl), no text-[Npx]." },
        { selector: "TemplateElement[value.raw=/text-\\[\\d/]", message: "Usa la escala de texto (text-xs, text-table, text-sm, text-base, text-xl, text-2xl), no text-[Npx]." },
        { selector: "Literal[value=/-\\[#[0-9a-fA-F]{3,8}\\]/]", message: "Colores solo con tokens de MAYA, no hex." },
      ],
    },
  },
];

export default eslintConfig;
