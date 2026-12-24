import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { registerHooks } from "node:module";

const SRC_ROOT = path.resolve(process.cwd(), "src");

function tryResolveTs(candidate) {
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  if (fs.existsSync(`${candidate}.ts`)) return `${candidate}.ts`;
  if (fs.existsSync(`${candidate}.tsx`)) return `${candidate}.tsx`;
  if (fs.existsSync(path.join(candidate, "index.ts"))) return path.join(candidate, "index.ts");
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") {
      const target = path.resolve(process.cwd(), "node_modules/next/server.js");
      if (fs.existsSync(target)) return { url: pathToFileURL(target).href, shortCircuit: true };
    }
    if (specifier.startsWith("@/")) {
      const target = tryResolveTs(path.join(SRC_ROOT, specifier.slice(2)));
      if (target) return { url: pathToFileURL(target).href, shortCircuit: true };
    }
    if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL?.startsWith("file:")) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = tryResolveTs(path.resolve(parentDir, specifier));
      if (target) return { url: pathToFileURL(target).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
