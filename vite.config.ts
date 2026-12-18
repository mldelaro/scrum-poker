import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite-plus";
import { voidPlugin } from "void";
import { voidReact } from "@void/react/plugin";

// Emits /sw.js into the client build. Precache list = every built JS/CSS file; version = hash of those (content-hashed) names, so any change makes a new worker and cache.
const sw = () => ({
  name: "sw",
  apply: "build" as const,
  generateBundle(this: { environment?: { name: string }; emitFile(f: object): void }, _: unknown, bundle: Record<string, unknown>) {
    if (this.environment?.name !== "client") return;
    const files = Object.keys(bundle).filter((f) => /\.(js|css)$/.test(f)).map((f) => "/" + f).sort();
    const version = createHash("sha256").update(files.join("\n")).digest("hex").slice(0, 12);
    const source = readFileSync(new URL("./src/sw.js", import.meta.url), "utf8").replace("__VERSION__", version).replace("__ASSETS__", JSON.stringify(files));
    this.emitFile({ type: "asset", fileName: "sw.js", source });
  },
});

export default defineConfig({
  plugins: [
    voidPlugin(),
    voidReact({ react: { compiler: true }, viewTransitions: true }),
    sw(),
  ],
});
