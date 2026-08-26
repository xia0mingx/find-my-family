// eslint-config-next 16 ships native flat configs, so no FlatCompat shim.
import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescriptRules from "eslint-config-next/typescript";

const config = [
  ...coreWebVitals,
  ...typescriptRules,
  { ignores: [".next/**", "node_modules/**", "next-env.d.ts"] },
];

export default config;
