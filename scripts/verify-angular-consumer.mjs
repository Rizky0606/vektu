#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";

const ANGULAR_VERSION = "17.3.12";
const ANGULAR_CLI_VERSION = "17.3.12";
const ANGULAR_BUILD_VERSION = "17.3.12";
const NGPACKAGR_VERSION = "17.3.0";
const TYPESCRIPT_VERSION = "5.4.5";
const RXJS_VERSION = "7.8.1";
const TS_LIB_VERSION = "2.6.2";
const MAX_DIAGNOSTICS = 8000;
const NPM_COMMAND = process.platform === "win32" ? "npm.cmd" : "npm";

function fail(message) {
  throw new Error(message);
}

function summarize(output) {
  const text = [output.stdout, output.stderr].filter(Boolean).join("\n").trim();
  return text.length > MAX_DIAGNOSTICS ? `…\n${text.slice(-MAX_DIAGNOSTICS)}` : text;
}

function run(command, args, cwd, label) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    shell: process.platform === "win32",
  });
  if (result.error) fail(`${label}: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = summarize(result);
    fail(`${label} exited ${result.status ?? "without a status"}${detail ? `:\n${detail}` : "."}`);
  }
  return result.stdout;
}

async function findAngularFixture(packageDir) {
  const sourcePackage = JSON.parse(await readFile(path.join(packageDir, "package.json"), "utf8"));
  if (typeof sourcePackage.name !== "string" || !sourcePackage.name) {
    fail("Generated package.json must have a non-empty name.");
  }
  for (const relative of ["src/index.ts", "src/icon.component.ts", "src/registry.ts", "src/icon-data.ts"]) {
    try {
      await readFile(path.join(packageDir, relative), "utf8");
    } catch {
      fail(`Generated Angular package is missing ${relative}.`);
    }
  }

  const component = await readFile(path.join(packageDir, "src/icon.component.ts"), "utf8");
  const selector = /selector:\s*(["'])([a-z][a-z0-9-]*-[a-z0-9-]*)\1/.exec(component)?.[2];
  if (!selector) fail("Could not discover the generated Angular icon selector.");

  const iconDir = path.join(packageDir, "src/icons");
  let iconFiles;
  try {
    iconFiles = (await readdir(iconDir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
      .map((entry) => entry.name)
      .sort();
  } catch {
    fail("Generated Angular package is missing src/icons/*.ts.");
  }
  if (!iconFiles.length) fail("Generated Angular package has no per-icon TypeScript module.");

  let iconExport;
  let iconName;
  let iconFile;
  for (const file of iconFiles) {
    const source = await readFile(path.join(iconDir, file), "utf8");
    const match = /export const ([A-Za-z_$][\w$]*):\s*IconData\s*=\s*\{[\s\S]*?(?:"name"|name):\s*("(?:[^"\\]|\\.)*")/.exec(source);
    if (match) {
      iconExport = match[1];
      iconName = JSON.parse(match[2]);
      iconFile = path.join(iconDir, file);
      break;
    }
  }
  if (!iconExport || !iconName) fail("Could not discover an exported icon data value and name.");
  return { sourcePackage, selector, iconExport, iconName, iconFile };
}

async function main() {
  if (process.argv.length !== 3) {
    fail("Usage: node scripts/verify-angular-consumer.mjs <generated-angular-package-dir>");
  }
  const packageDir = path.resolve(process.argv[2]);
  const { sourcePackage, selector, iconExport, iconName, iconFile } = await findAngularFixture(packageDir);
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "glyffa-angular-consumer-"));

  try {
    const stagedPackage = path.join(tempRoot, "angular-source");
    const buildOutput = "dist";
    const consumerDir = path.join(tempRoot, "consumer");
    await cp(packageDir, stagedPackage, { recursive: true });
    await mkdir(consumerDir, { recursive: true });

    // The generated directory is workspace-ready TS. Stage APF config and let
    // ng-packagr own the published entry points; keep the source untouched.
    const stagedManifestPath = path.join(stagedPackage, "package.json");
    const stagedManifest = JSON.parse(await readFile(stagedManifestPath, "utf8"));
    for (const field of ["main", "module", "types", "typings", "exports", "files"]) delete stagedManifest[field];
    await writeFile(stagedManifestPath, `${JSON.stringify(stagedManifest, null, 2)}\n`);
    await writeFile(path.join(stagedPackage, "ng-package.json"), `${JSON.stringify({
      dest: buildOutput,
      lib: { entryFile: "src/index.ts" },
    }, null, 2)}\n`);
    const secondaryDir = path.join(stagedPackage, "icons", iconName);
    const secondaryIconsDir = path.join(secondaryDir, "icons");
    await mkdir(secondaryIconsDir, { recursive: true });
    await cp(path.join(stagedPackage, "src/icon-data.ts"), path.join(secondaryDir, "icon-data.ts"));
    await cp(iconFile, path.join(secondaryIconsDir, `${iconName}.ts`));
    await writeFile(path.join(secondaryDir, "ng-package.json"), `${JSON.stringify({
      lib: { entryFile: "public_api.ts" },
    }, null, 2)}\n`);
    await writeFile(path.join(secondaryDir, "public_api.ts"), `export { ${iconExport} } from "./icons/${iconName}";\n`);

    const checkerPackages = {
      "@angular/common": ANGULAR_VERSION,
      "@angular/compiler": ANGULAR_VERSION,
      "@angular/compiler-cli": ANGULAR_VERSION,
      "@angular/core": ANGULAR_VERSION,
      "ng-packagr": NGPACKAGR_VERSION,
      rxjs: RXJS_VERSION,
      tslib: TS_LIB_VERSION,
      typescript: TYPESCRIPT_VERSION,
    };
    await writeFile(path.join(tempRoot, "package.json"), `${JSON.stringify({
      name: "glyffa-angular-consumer-check",
      private: true,
      devDependencies: checkerPackages,
    }, null, 2)}\n`);
    run(NPM_COMMAND, ["install", "--no-audit", "--no-fund", "--no-progress"], tempRoot, "Installing pinned Angular library build dependencies");
    run(NPM_COMMAND, ["exec", "--", "ng-packagr", "-p", path.join(stagedPackage, "ng-package.json")], tempRoot, "Building generated package with ng-packagr");

    const packedJson = run(NPM_COMMAND, ["pack", "--json", "--pack-destination", tempRoot], path.join(stagedPackage, buildOutput), "Packing the ng-packagr output");
    let packedManifest;
    try {
      packedManifest = JSON.parse(packedJson);
    } catch {
      fail(`npm pack returned invalid JSON: ${summarize({ stdout: packedJson })}`);
    }
    const tarballName = packedManifest[0]?.filename;
    if (typeof tarballName !== "string" || !tarballName.endsWith(".tgz")) {
      fail("npm pack did not report a tarball filename.");
    }
    const consumerPackage = {
      name: "glyffa-installed-angular-consumer",
      private: true,
      dependencies: {
        "@angular/common": ANGULAR_VERSION,
        "@angular/compiler": ANGULAR_VERSION,
        "@angular/core": ANGULAR_VERSION,
        "@angular/platform-browser": ANGULAR_VERSION,
        [sourcePackage.name]: `file:../${tarballName}`,
        rxjs: RXJS_VERSION,
        tslib: TS_LIB_VERSION,
        "zone.js": "0.14.10",
      },
      devDependencies: {
        "@angular-devkit/build-angular": ANGULAR_BUILD_VERSION,
        "@angular/cli": ANGULAR_CLI_VERSION,
        "@angular/compiler-cli": ANGULAR_VERSION,
        typescript: TYPESCRIPT_VERSION,
      },
    };
    await writeFile(path.join(consumerDir, "package.json"), `${JSON.stringify(consumerPackage, null, 2)}\n`);
    await mkdir(path.join(consumerDir, "src"), { recursive: true });
    await writeFile(path.join(consumerDir, "src/consumer.component.ts"), `import { Component } from "@angular/core";\nimport { IconComponent, provideIcons } from ${JSON.stringify(sourcePackage.name)};\nimport { ${iconExport} } from ${JSON.stringify(`${sourcePackage.name}/icons/${iconName}`)};\n\n@Component({\n  selector: "app-root",\n  standalone: true,\n  imports: [IconComponent],\n  providers: [provideIcons(${iconExport})],\n  template: \`<${selector} name="${iconName}" [size]="32" [strokeWidth]="2" title="Consumer check"></${selector}>\`,\n})\nexport class ConsumerComponent {}\n`);
    await writeFile(path.join(consumerDir, "src/main.ts"), `import { bootstrapApplication } from "@angular/platform-browser";\nimport { ConsumerComponent } from "./consumer.component";\n\nbootstrapApplication(ConsumerComponent).catch((error) => console.error(error));\n`);
    await writeFile(path.join(consumerDir, "src/index.html"), `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>Angular consumer</title><base href="/"><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><app-root></app-root></body></html>\n`);
    await writeFile(path.join(consumerDir, "angular.json"), `${JSON.stringify({
      $schema: "./node_modules/@angular/cli/lib/config/schema.json",
      version: 1,
      newProjectRoot: "projects",
      projects: {
        consumer: {
          projectType: "application",
          root: "",
          sourceRoot: "src",
          architect: {
            build: {
              builder: "@angular-devkit/build-angular:application",
              options: {
                outputPath: "dist/consumer",
                index: "src/index.html",
                browser: "src/main.ts",
                polyfills: ["zone.js"],
                tsConfig: "tsconfig.app.json",
                assets: [],
                styles: [],
              },
              configurations: {
                production: {
                  optimization: true,
                  outputHashing: "all",
                },
              },
              defaultConfiguration: "production",
            },
          },
        },
      },
    }, null, 2)}\n`);
    await writeFile(path.join(consumerDir, "tsconfig.json"), `${JSON.stringify({
      compilerOptions: {
        target: "ES2022",
        module: "preserve",
        moduleResolution: "bundler",
        strict: true,
        skipLibCheck: true,
        experimentalDecorators: true,
        forceConsistentCasingInFileNames: true,
      },
      angularCompilerOptions: {
        strictTemplates: true,
        strictInjectionParameters: true,
      },
    }, null, 2)}\n`);
    await writeFile(path.join(consumerDir, "tsconfig.app.json"), `${JSON.stringify({
      extends: "./tsconfig.json",
      compilerOptions: { outDir: "./out-tsc/app", types: [] },
      files: ["src/main.ts"],
      include: ["src/**/*.d.ts"],
    }, null, 2)}\n`);
    run(NPM_COMMAND, ["install", "--no-audit", "--no-fund", "--no-progress"], consumerDir, "Installing packed Angular library and pinned CLI build dependencies");
    run(NPM_COMMAND, ["exec", "--", "ng", "build", "--configuration", "production"], consumerDir, "Building installed Angular consumer for production");

    console.log(`PASS ${sourcePackage.name}: Angular ${ANGULAR_VERSION}, Angular CLI ${ANGULAR_CLI_VERSION}, build-angular ${ANGULAR_BUILD_VERSION}, ng-packagr ${NGPACKAGR_VERSION}, TypeScript ${TYPESCRIPT_VERSION}; ng-packagr build + npm pack/install tarball + Angular CLI production build.`);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`FAIL Angular consumer check: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
