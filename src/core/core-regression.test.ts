import { describe, expect, it } from "vitest";
import {
  codegenPackage,
  emptyMeta,
  ingestSvg,
  manifestHash,
  serializeSvg,
  type CodegenIcon,
  type PackageCfg,
} from "./icon-core";

const ingestOpts = { precision: 3, defaultStyle: "stroke" as const };

describe("SVG ingest sanitizer and normalization", () => {
  it("removes active/unsupported SVG content while keeping normalized safe geometry", () => {
    const result = ingestSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0,0,24.0004,24" width="24" height="24" onload="alert(1)">' +
        '<script>alert(1)</script><g><path d="M0.0004 1 L10.123456 20" fill="currentColor" onmouseover="alert(2)" style="fill:url(javascript:alert(3))" data-x="bad" href="javascript:alert(5)"/>' +
        '<image href="javascript:alert(4)" x="0" y="0" width="24" height="24"/>' +
        '<circle cx="12" cy="12" r="4" fill="#ff0000"/></g></svg>',
      ingestOpts,
    );

    expect(result.ok).toBe(true);
    expect(result.viewBox).toBe("0 0 24 24");
    expect(result.node).toEqual([
      ["g", {}, [
        ["path", { d: "M0 1 L10.123 20", fill: "currentColor" }],
        ["circle", { cx: 12, cy: 12, r: 4, fill: "#ff0000" }],
      ]],
    ]);
    expect(result.removed).toEqual(expect.arrayContaining([
      "<script>",
      "<image>",
      "atribut onload pada <svg>",
      "atribut onmouseover pada <path>",
      "atribut style pada <path>",
      "atribut data-x pada <path>",
      "atribut href pada <path>",
    ]));

    const normalizedSvg = serializeSvg({
      name: "safe-icon",
      style: "multicolor",
      viewBox: result.viewBox,
      node: result.node,
      metadata: emptyMeta(),
    });
    expect(normalizedSvg).toContain('viewBox="0 0 24 24"');
    expect(normalizedSvg).toContain('d="M0 1 L10.123 20"');
    expect(normalizedSvg).toContain('fill="#ff0000"');
    expect(normalizedSvg).not.toMatch(/<script|<image|javascript:|onload|onmouseover|data-x|style=/i);
  });
});

const packageCfg: PackageCfg = {
  name: "test-icons",
  scope: "",
  targets: ["react", "static"],
  prefix: "Test",
  suffix: "Icon",
  defaults: { size: 24, strokeWidth: 2, color: "currentColor" },
  license: "MIT",
  repository: "https://example.test/icons",
  keywords: ["icons", "test"],
};

const icons: CodegenIcon[] = [
  {
    id: "icon-zeta",
    name: "zeta-mark",
    style: "fill",
    viewBox: "0 0 24 24",
    node: [["path", { d: "M3 3 L21 3 L12 21 Z", fill: "#1d4ed8" }]],
    metadata: emptyMeta({ aliases: ["zeta"] }),
  },
  {
    id: "icon-alpha",
    name: "alpha-mark",
    style: "stroke",
    viewBox: "0 0 24 24",
    node: [["path", { d: "M2 12 L22 12", fill: "none", stroke: "currentColor", "stroke-width": 2 }]],
    metadata: emptyMeta(),
  },
];

describe("deterministic package codegen", () => {
  it("produces identical sorted file paths, contents, and manifest hash for equivalent input order", () => {
    const generated = codegenPackage(packageCfg, icons, "1.2.3", "## 1.2.3\n\n- Initial release.\n");
    const generatedReversed = codegenPackage(packageCfg, [...icons].reverse(), "1.2.3", "## 1.2.3\n\n- Initial release.\n");

    expect(generated.errors).toEqual([]);
    expect(generatedReversed.errors).toEqual([]);
    expect(generated.files.map(({ path, content }) => [path, content])).toEqual(
      generatedReversed.files.map(({ path, content }) => [path, content]),
    );
    expect(generated.files.map(({ path }) => path)).toEqual(
      [...generated.files.map(({ path }) => path)].sort((a, b) => a.localeCompare(b)),
    );
    expect(generated.files.some(({ path }) => path === "react/dist/esm/icons/alpha-mark.js")).toBe(true);
    expect(manifestHash(generated.files)).toBe(manifestHash(generatedReversed.files));
  });
});
