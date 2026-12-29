// 把 preview-release.html（真实 ui 组件拼的界面设计稿）打成单个 HTML，放进仓库根的 design/：
// 不起 dev server、不联网就能双击打开。样式必须走 vite + tailwind 插件，esbuild 直接打不出 token 与工具类。
import { build } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

// 参数：入口 html、产物文件名；不传就是发版页那份设计稿。
const [input = "preview-release.html", name = "补丁发版台-界面设计稿-2026-12-27.html"] = process.argv.slice(2);
const desktop = fileURLToPath(new URL("../", import.meta.url));
const out = path.join(desktop, "node_modules/.cache/release-preview");
await rm(out, { recursive: true, force: true });
await build({
  root: desktop,
  configFile: false,
  logLevel: "warn",
  plugins: [react(), tailwindcss()],
  build: {
    outDir: out,
    target: "esnext",
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
    cssCodeSplit: false,
    rollupOptions: { input: path.join(desktop, input), output: { inlineDynamicImports: true } },
  },
});
let html = await readFile(path.join(out, input), "utf8");
const asset = async (ref) => readFile(path.join(out, ref.replace(/^\//, "")), "utf8");
for (const [tag, ref] of [...html.matchAll(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g)].map((m) => [m[0], m[1]])) {
  const css = await asset(ref);
  html = html.replace(tag, () => "").replace("</head>", () => `<style>${css}</style></head>`);
}
for (const [tag, ref] of [...html.matchAll(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g)].map((m) => [m[0], m[1]])) {
  const js = (await asset(ref)).replaceAll("</script", "<\\/script");
  html = html.replace(tag, () => "");
  html = html.replace("</body>", () => `<script type="module">${js}</script></body>`);
}
const target = path.resolve(desktop, "../design", name);
await mkdir(path.dirname(target), { recursive: true });
await writeFile(target, html, "utf8");
console.log(target);
