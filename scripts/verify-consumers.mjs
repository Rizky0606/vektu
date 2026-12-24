import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { access, cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixture = path.join(repo, "scripts/consumer-fixture");
const modules = path.join(fixture, "node_modules");
const temp = await mkdtemp(path.join(os.tmpdir(), "glyffa-consumers-"));
const generated = path.join(temp, "generated");
const tarballs = path.join(temp, "tarballs");
const targetDir = (target) => path.join(generated, target);
const imageDir = path.join(generated, "images-package");
const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
const tools = { tsc: "typescript/bin/tsc", tsx: "tsx/dist/cli.mjs", vite: "vite/bin/vite.js", playwright: "playwright/cli.js" };
const tool = (name) => path.join(modules, tools[name]);
function run(command, args, cwd, label) {
  try {
    execFileSync(command, args, { cwd, stdio: "inherit", shell: process.platform === "win32" && command === npmCommand, env: { ...process.env, npm_config_audit: "false", npm_config_fund: "false" } });
  } catch (error) { throw new Error(`${label} failed (exit ${error.status ?? "unknown"})`); }
}
async function write(root, rel, content) {
  const file = path.join(root, rel);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}
const writeJson = (root, rel, value) => write(root, rel, `${JSON.stringify(value, null, 2)}\n`);
const assert = (condition, message) => { if (!condition) throw new Error(message); };

async function generatePackages() {
  const generator = path.join(temp, "generate.mjs");
  const iconCore = pathToFileURL(path.join(repo, "src/core/icon-core.ts")).href;
  const imageCore = pathToFileURL(path.join(repo, "src/core/image-core.ts")).href;
  await writeFile(generator, `
    import { codegenPackage, emptyMeta } from ${JSON.stringify(iconCore)};
    import { codegenImagesPackageText } from ${JSON.stringify(imageCore)};
    import { mkdir, writeFile } from "node:fs/promises"; import path from "node:path";
    const out = ${JSON.stringify(generated)};
    const cfg = { name: "glyffa-consumer", scope: "", targets: ["react", "vue", "angular", "svelte", "web-components", "static", "iconify"], prefix: "Glyffa", suffix: "Icon", defaults: { size: 24, strokeWidth: 2, color: "currentColor" }, license: "MIT", repository: "", keywords: ["fixture"] };
    const icons = [
      { id: "picked", name: "consumer-picked", style: "stroke", viewBox: "0 0 24 24", node: [["path", { d: "M2 2 L22 22", fill: "none", stroke: "currentColor", "stroke-width": 2 }]], metadata: emptyMeta() },
      { id: "unused", name: "consumer-unused", style: "fill", viewBox: "0 0 24 24", node: [["path", { d: "M3 3 L21 3 L12 21 Z", fill: "currentColor" }]], metadata: emptyMeta() }
    ];
    const result = codegenPackage(cfg, icons, "0.1.0", "# Changelog\\n"); if (result.errors.length) throw new Error(result.errors.join("; "));
    for (const file of result.files) { const dest = path.join(out, file.path); await mkdir(path.dirname(dest), { recursive: true }); await writeFile(dest, file.content); }
    const imageCfg = { ...cfg, name: "glyffa-consumer-images", targets: [], baseUrl: "./", budgetBytes: 500000 };
    const entries = { "fixture-raster": { alt: "Fixture image", width: 1, height: 1, formats: ["png"], sizes: [1], license: "MIT", source: "fixture" }, "fixture-svg": { alt: "Fixture SVG", width: 24, height: 24, formats: ["svg"], sizes: [], license: "MIT", source: "fixture" } };
    const texts = codegenImagesPackageText(imageCfg, entries, "0.1.0", "# Changelog\\n", "MIT License\\n");
    for (const file of texts) { const dest = path.join(out, "images-package", file.path); await mkdir(path.dirname(dest), { recursive: true }); await writeFile(dest, file.content); }
    const raster = path.join(out, "images-package/images/fixture-raster/1.png"); await mkdir(path.dirname(raster), { recursive: true }); await writeFile(raster, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p2sAAAAASUVORK5CYII=", "base64"));
    const svg = path.join(out, "images-package/svg/fixture-svg.svg"); await mkdir(path.dirname(svg), { recursive: true }); await writeFile(svg, "<svg xmlns=\\\"http://www.w3.org/2000/svg\\\" viewBox=\\\"0 0 24 24\\\"><path d=\\\"M2 2 L22 22\\\"/></svg>\\n");
  `);
  run(process.execPath, [tool("tsx"), generator], repo, "source-generator fixture generation");
}

async function pack(dir) {
  const raw = execFileSync(npmCommand, ["pack", "--json", "--pack-destination", tarballs], { cwd: dir, encoding: "utf8", shell: process.platform === "win32", stdio: ["ignore", "pipe", "inherit"] });
  const packed = JSON.parse(raw)[0];
  assert(packed?.filename && packed?.name, `npm pack returned incomplete metadata for ${dir}`);
  return { name: packed.name, path: path.join(tarballs, packed.filename) };
}
async function consumer(name, tarballsToInstall, dependencies, files = {}) {
  const dir = path.join(temp, "consumers", name);
  await mkdir(dir, { recursive: true });
  const local = Object.fromEntries(tarballsToInstall.map(({ name, path: tarballPath }) => [name, `file:${path.relative(dir, tarballPath).split(path.sep).join("/")}`]));
  await writeJson(dir, "package.json", { name: `fixture-${name}`, private: true, type: "module", dependencies: { ...dependencies, ...local } });
  for (const [file, content] of Object.entries(files)) await write(dir, file, content);
  run(npmCommand, ["install", "--no-audit", "--no-fund", "--ignore-scripts"], dir, `${name} installs generated tarballs`);
  return dir;
}
async function typecheck(dir, source) {
  await write(dir, "types.tsx", source);
  run(process.execPath, [tool("tsc"), "--noEmit", "--strict", "--skipLibCheck", "--module", "NodeNext", "--moduleResolution", "NodeNext", "--target", "ES2022", "--jsx", "react-jsx", "--esModuleInterop", "--types", "node", "types.tsx"], dir, "consumer typecheck");
}

async function checkFrameworks(tars) {
  const react = await consumer("react", [tars.react], { react: "19.3.1", "react-dom": "19.3.1", typescript: "5.9.3", "@types/react": "19.0.8", "@types/react-dom": "19.0.3", "@types/node": "22.13.10", tsx: "4.19.2" }, {
    "run.mjs": `import assert from "node:assert/strict"; import { createElement } from "react"; import { renderToStaticMarkup } from "react-dom/server"; import { GlyffaConsumerPickedIcon } from "glyffa-consumer-react"; import Picked from "glyffa-consumer-react/icons/consumer-picked"; const html = renderToStaticMarkup(createElement(GlyffaConsumerPickedIcon, { title: "React root consumer" })); const subpath = renderToStaticMarkup(createElement(Picked, { title: "React per-icon consumer" })); assert.ok(html.includes("React root consumer") && html.includes("M2 2 L22 22")); assert.ok(subpath.includes("React per-icon consumer") && subpath.includes("M2 2 L22 22")); console.log("PASS React root/per-icon SSR");\n`
  });
  await typecheck(react, `import { GlyffaConsumerPickedIcon } from "glyffa-consumer-react"; import Picked from "glyffa-consumer-react/icons/consumer-picked"; import { GlyffaConsumerUnusedIcon } from "glyffa-consumer-react/icons/consumer-unused"; const a=<GlyffaConsumerPickedIcon/>; const b=<Picked/>; const c=<GlyffaConsumerUnusedIcon/>; void [a,b,c];\n`);
  run(process.execPath, [tool("tsx"), "run.mjs"], react, "React runtime import check");

  const vue = await consumer("vue", [tars.vue], { vue: "3.5.13", typescript: "5.9.3", "@types/node": "22.13.10", tsx: "4.19.2" }, {
    "run.mjs": `import assert from "node:assert/strict"; import { createSSRApp, h } from "vue"; import { renderToString } from "@vue/server-renderer"; import { GlyffaConsumerPickedIcon } from "glyffa-consumer-vue"; import Picked from "glyffa-consumer-vue/icons/consumer-picked"; const html=await renderToString(createSSRApp({render:()=>h(GlyffaConsumerPickedIcon,{title:"Vue root consumer"})})); const subpath=await renderToString(createSSRApp({render:()=>h(Picked,{title:"Vue per-icon consumer"})})); assert.ok(html.includes("Vue root consumer")&&html.includes("M2 2 L22 22")); assert.ok(subpath.includes("Vue per-icon consumer")&&subpath.includes("M2 2 L22 22")); console.log("PASS Vue root/per-icon SSR");\n`
  });
  await typecheck(vue, `import { h } from "vue"; import { GlyffaConsumerPickedIcon } from "glyffa-consumer-vue"; import Picked from "glyffa-consumer-vue/icons/consumer-picked"; import { GlyffaConsumerUnusedIcon } from "glyffa-consumer-vue/icons/consumer-unused"; const a=h(GlyffaConsumerPickedIcon,{size:32}); const b=h(Picked,{title:"per icon"}); const c=h(GlyffaConsumerUnusedIcon); void [a,b,c];\n`);
  run(process.execPath, [tool("tsx"), "run.mjs"], vue, "Vue runtime import check");
}

async function checkImages(imageTar) {
  const dir = await consumer("images", [imageTar], { react: "19.3.1", "react-dom": "19.3.1", vue: "3.5.13", typescript: "5.9.3", "@types/react": "19.0.8", "@types/node": "22.13.10", tsx: "4.19.2" }, {
    "react.mjs": `import assert from "node:assert/strict"; import {createElement} from "react"; import {renderToStaticMarkup} from "react-dom/server"; import {StudioImage} from "glyffa-consumer-images"; const raster=renderToStaticMarkup(createElement(StudioImage,{name:"fixture-raster"})); const vector=renderToStaticMarkup(createElement(StudioImage,{name:"fixture-svg"})); assert.ok(raster.includes("<picture")&&/srcset=/i.test(raster)&&raster.includes("images/fixture-raster/1.png")&&raster.includes('alt="Fixture image"'), raster); assert.ok(vector.includes("<img")&&vector.includes("svg/fixture-svg.svg")&&!vector.includes("<picture"), vector); console.log("PASS React images raster/vector SSR");\n`,
    "vue.mjs": `import assert from "node:assert/strict"; import {createSSRApp,h} from "vue"; import {renderToString} from "@vue/server-renderer"; import {StudioImage} from "glyffa-consumer-images/vue"; const raster=await renderToString(createSSRApp({render:()=>h(StudioImage,{name:"fixture-raster"})})); const vector=await renderToString(createSSRApp({render:()=>h(StudioImage,{name:"fixture-svg"})})); assert.ok(raster.includes("<picture")&&/srcset=/i.test(raster)&&raster.includes("images/fixture-raster/1.png")&&raster.includes('alt="Fixture image"'), raster); assert.ok(vector.includes("<img")&&vector.includes("svg/fixture-svg.svg")&&!vector.includes("<picture"), vector); console.log("PASS Vue images raster/vector SSR");\n`
  });
  await typecheck(dir, `import {h} from "vue"; import {StudioImage as ReactImage} from "glyffa-consumer-images"; import {StudioImage as VueImage} from "glyffa-consumer-images/vue"; const a=ReactImage; const b=h(VueImage,{name:"fixture-raster",alt:"Fixture"}); void [a,b];\n`);
  run(process.execPath, [tool("tsx"), "react.mjs"], dir, "React image SSR");
  run(process.execPath, [tool("tsx"), "vue.mjs"], dir, "Vue image SSR");
  const installedImage = path.join(dir, "node_modules/glyffa-consumer-images");
  const rasterBytes = await readFile(path.join(installedImage, "images/fixture-raster/1.png"));
  assert(rasterBytes.equals(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p2sAAAAASUVORK5CYII=", "base64")), "installed packed raster asset bytes differ from fixture");
  const svgText = await readFile(path.join(installedImage, "svg/fixture-svg.svg"), "utf8");
  assert(svgText.includes("M2 2 L22 22"), "installed packed SVG asset content missing");
  const manifest = JSON.parse(await readFile(path.join(installedImage, "manifest.json"), "utf8"));
  const rasterEntry = manifest.images["fixture-raster"];
  assert(rasterEntry.alt === "Fixture image" && rasterEntry.width === 1 && rasterEntry.height === 1 && rasterEntry.formats.includes("png") && rasterEntry.sizes.includes(1) && rasterEntry.license === "MIT" && rasterEntry.source === "fixture", "installed image manifest entry is incomplete or incorrect");
  return dir;
}

async function productionTreeShake(target, tarball) {
  const packageName = `glyffa-consumer-${target}`;
  const isReact = target === "react";
  const deps = isReact ? { react: "19.3.1", "react-dom": "19.3.1", "@vitejs/plugin-react": "4.7.0" } : { vue: "3.5.13", "@vitejs/plugin-vue": "5.2.1" };
  const dir = await consumer(`tree-${target}`, [tarball], { ...deps, vite: "6.4.6" }, {
    "index.html": `<div id="app"></div><script type="module" src="/src.js"></script>`,
    "src.js": isReact ? `import {createElement} from "react"; import {createRoot} from "react-dom/client"; import {GlyffaConsumerPickedIcon} from ${JSON.stringify(packageName)}; createRoot(document.getElementById("app")).render(createElement(GlyffaConsumerPickedIcon));\n` : `import {createApp,h} from "vue"; import {GlyffaConsumerPickedIcon} from ${JSON.stringify(packageName)}; createApp({render:()=>h(GlyffaConsumerPickedIcon)}).mount("#app");\n`,
    "vite.config.js": isReact ? `import {defineConfig} from "vite"; import react from "@vitejs/plugin-react"; export default defineConfig({plugins:[react()],build:{minify:false}});\n` : `import {defineConfig} from "vite"; import vue from "@vitejs/plugin-vue"; export default defineConfig({plugins:[vue()],build:{minify:false}});\n`
  });
  run(process.execPath, [tool("vite"), "build"], dir, `${target} production bundle`);
  const outputs = await readdir(path.join(dir, "dist/assets"));
  const bundle = (await Promise.all(outputs.filter((f) => f.endsWith(".js")).map((f) => readFile(path.join(dir, "dist/assets", f), "utf8")))).join("\n");
  assert(bundle.includes("M2 2 L22 22"), `${target} production bundle lacks selected icon sentinel`);
  assert(!bundle.includes("M3 3 L21 3 L12 21 Z"), `${target} production bundle retains unused icon sentinel`);
  console.log(`PASS ${target} production tree-shaking sentinel`);
}

async function checkBrowserOutputs(wcTar, staticTar) {
  const wc = await consumer("web-components", [wcTar], { vite: "6.4.6" }, {
    "index.html": `<!doctype html><glyffa-consumer-picked></glyffa-consumer-picked><script type="module" src="/main.js"></script>`,
    "main.js": `import "glyffa-consumer-web-components/icons/consumer-picked";\n`,
    "vite.config.js": `import {defineConfig} from "vite"; export default defineConfig({base:"/wc/"});\n`
  });
  run(process.execPath, [tool("vite"), "build"], wc, "Web Components installed bundle");
  const staticConsumer = await consumer("static", [staticTar], {}, {});
  const staticPackage = path.join(staticConsumer, "node_modules/glyffa-consumer-static");
  const staticPage = path.join(temp, "consumers/static-page");
  await mkdir(staticPage, { recursive: true });
  await write(staticPage, "index.html", `<!doctype html><img id="icon" src="/svg/consumer-picked.svg"><svg id="sprite-use" width="24" height="24" viewBox="0 0 24 24"><use id="symbol" href="/sprite.svg#consumer-picked"></use></svg>`);
  await cp(path.join(staticPackage, "svg"), path.join(staticPage, "svg"), { recursive: true });
  await cp(path.join(staticPackage, "sprite.svg"), path.join(staticPage, "sprite.svg"));
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    const root = url.pathname.startsWith("/wc/") ? path.join(wc, "dist") : staticPage;
    const relative = url.pathname.replace(/^\/(?:wc\/)?/, "") || "index.html";
    try { const file = path.join(root, relative); res.setHeader("content-type", file.endsWith(".svg") ? "image/svg+xml" : file.endsWith(".js") ? "text/javascript" : "text/html"); res.end(await readFile(file)); }
    catch { res.statusCode = 404; res.end("not found"); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { chromium } = await import(pathToFileURL(path.join(modules, "playwright/index.mjs")).href);
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(`http://127.0.0.1:${server.address().port}/wc/index.html`);
      await page.waitForFunction(() => document.querySelector("glyffa-consumer-picked")?.shadowRoot?.querySelector("svg path"));
      assert(await page.locator("glyffa-consumer-picked").evaluate((el) => el.shadowRoot.querySelector("path")?.getAttribute("d") === "M2 2 L22 22"), "Web Component failed browser registration/render");
      await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
      await page.waitForFunction(() => document.querySelector("#icon")?.naturalWidth > 0);
      const sprite = await page.request.get(`http://127.0.0.1:${server.address().port}/sprite.svg`);
      assert(sprite.ok() && (await sprite.text()).includes('id="consumer-picked"'), "served static sprite is missing its symbol");
      await page.waitForFunction(() => {
        const svg = document.querySelector("#sprite-use");
        const use = document.querySelector("#symbol");
        if (!svg || !use || !use.href.baseVal.endsWith("sprite.svg#consumer-picked")) return false;
        try { const box = use.getBBox(); return box.width > 0 && box.height > 0; } catch { return false; }
      });
      const spriteUse = await page.locator("#symbol").evaluate((el) => { const box = el.getBBox(); return { href: el.href.baseVal, width: box.width, height: box.height }; });
      assert(spriteUse.href.endsWith("sprite.svg#consumer-picked") && spriteUse.width > 0 && spriteUse.height > 0, "external sprite use did not resolve to rendered geometry");
      console.log("PASS browser Web Component DOM + served static SVG and rendered external sprite use");
    } finally { await browser.close(); }
  } finally { await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve())); }
}

async function checkIconify(tarball) {
  const dir = await consumer("iconify", [tarball], { "@iconify/utils": "2.3.0" }, {
    "render.mjs": `import {readFile} from "node:fs/promises"; import {getIconData,iconToHTML,validateIconSet} from "@iconify/utils"; const raw=JSON.parse(await readFile(new URL("./node_modules/glyffa-consumer-iconify/iconify.json",import.meta.url),"utf8")); const set=validateIconSet(raw); if(!set.icons?.["consumer-picked"]) throw new Error("Iconify validator removed generated icon"); const icon=getIconData(set,"consumer-picked"); if(!icon) throw new Error("renderer could not resolve icon"); const html=iconToHTML(icon.body,{viewBox:"0 0 "+icon.width+" "+icon.height}); if(!html.includes("<svg")||!html.includes("M2 2 L22 22")) throw new Error("Iconify renderer failed: "+html); console.log("PASS Iconify utility renderer");\n`
  });
  run(process.execPath, ["render.mjs"], dir, "Iconify real renderer");
}
async function checkSvelte(tarball) {
  const dir = await consumer("svelte", [tarball], { svelte: "5.19.0", vite: "6.4.6", "@sveltejs/vite-plugin-svelte": "5.0.3" }, {
    "index.html": `<div id="app"></div><script type="module" src="/main.js"></script>`,
    "main.js": `import {mount} from "svelte"; import {GlyffaConsumerPickedIcon} from "glyffa-consumer-svelte"; mount(GlyffaConsumerPickedIcon,{target:document.getElementById("app")});\n`,
    "vite.config.js": `import {defineConfig} from "vite"; import {svelte} from "@sveltejs/vite-plugin-svelte"; export default defineConfig({plugins:[svelte()]});\n`
  });
  run(process.execPath, [tool("vite"), "build"], dir, "Svelte installed consumer build");
  await write(dir, "ssr-consumer.mjs", `import { GlyffaConsumerPickedIcon as Icon } from "glyffa-consumer-svelte"; import { render } from "svelte/server"; export const output = render(Icon, { props: { title: "Svelte installed consumer", size: 32 } });\n`);
  run(process.execPath, [tool("vite"), "build", "--ssr", "ssr-consumer.mjs", "--outDir", "dist-ssr"], dir, "Svelte SSR package compile");
  await write(dir, "assert-ssr.mjs", `import assert from "node:assert/strict"; import { output } from "./dist-ssr/ssr-consumer.js"; assert.ok(output.body.includes("Svelte installed consumer") && output.body.includes("M2 2 L22 22"), "Svelte SSR consumer output missing generated icon markup"); console.log("PASS Svelte installed package SSR consumer render");\n`);
  run(process.execPath, ["assert-ssr.mjs"], dir, "Svelte SSR consumer assertion");
  console.log("PASS Svelte installed package Vite build + SSR consumer render");
}

try {
  try {
    await Promise.all(["vite/package.json", "playwright/package.json", "tsx/package.json", "typescript/package.json"].map((relative) => access(path.join(modules, relative))));
  } catch {
    run(npmCommand, ["ci", "--prefix", fixture, "--no-audit", "--no-fund"], repo, "Installing pinned isolated consumer toolchain");
  }
  await mkdir(tarballs, { recursive: true });
  await generatePackages();
  const tars = {};
  for (const target of ["react", "vue", "angular", "svelte", "web-components", "static", "iconify"]) tars[target] = await pack(targetDir(target));
  tars.images = await pack(imageDir);
  await checkFrameworks(tars);
  await checkImages(tars.images);
  await checkSvelte(tars.svelte);
  await checkIconify(tars.iconify);
  await productionTreeShake("react", tars.react);
  await productionTreeShake("vue", tars.vue);
  run(process.execPath, [path.join(repo, "scripts/verify-angular-consumer.mjs"), targetDir("angular")], repo, "Angular ng-packagr plus installed consumer");
  await checkBrowserOutputs(tars["web-components"], tars.static);
  console.log("PASS Glyffa consumer verification: framework packages, images, browser outputs, Iconify renderer, real production tree-shaking");
} catch (error) {
  console.error(`FAIL Glyffa consumer verification: ${error.stack ?? error}`);
  process.exitCode = 1;
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
