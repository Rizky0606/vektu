<div align="center">

# Vektu

### Local-first icon and asset studio

**Import, lint, theme, package, and generate production-ready icons — entirely in your browser.**

![React](https://img.shields.io/badge/React-19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![IndexedDB](https://img.shields.io/badge/IndexedDB-Local--first-FFCA28?style=for-the-badge)

</div>

Vektu is a **browser-based icon and asset studio** for designers and frontend teams who need more than a folder of SVG files. It combines a curated icon library, an SVG safety and quality pipeline, light/dark theming, deterministic multi-framework package generation, image processing, and optional bring-your-own-key AI generation.

There is no Vektu account and no Vektu server. Collections, icons, images, packages, releases, presets, and BYOK settings are stored locally in the browser through IndexedDB.

## Highlights

- **Curated icon library** — 144 original starter icons across 7 style collections, with inspection, editing, version history, and light/dark previews.
- **Safe SVG ingest** — allowlist sanitization, normalization, and a structured internal icon model. Raw SVG is never stored or rendered as active content.
- **Icon linter** — rules L001–L015 cover structure, consistency, and light/dark contrast risks, with automatic fixes where safe.
- **Theme-aware icons** — stroke and fill icons use `currentColor`; multicolor icons use CSS variables with separate light and dark values.
- **Multi-framework packages** — generate deterministic packages for React, Vue, Angular, Svelte, Web Components, static SVG/sprites, and Iconify.
- **Release workflow** — license and lint gates, diffs, semantic-version suggestions, changelogs, and ZIP downloads.
- **Image pipeline** — analyze and slice image sheets, detect assets, remove backgrounds, vectorize artwork, and create original/web/thumbnail variants.
- **AI Studio (BYOK)** — generate or analyze icons with an OpenAI-compatible provider using your own API key. AI output always enters as a draft for manual review.
- **Backup and restore** — export or import the full local library as JSON. API keys are never included in backups.

## Workflow

```text
Import SVG or image assets
          ↓
Sanitize → normalize → lint
          ↓
Organize into themed collections
          ↓
Preview in light and dark modes
          ↓
Generate framework packages
          ↓
Review diff, license, and lint gates
          ↓
Release and download
```

## Package targets

| Target | Output |
| --- | --- |
| React | Typed components with theme-token support |
| Vue | Components with SSR verification |
| Angular | Registry-pattern TypeScript source |
| Svelte | Components with build and SSR verification |
| Web Components | Browser-native custom elements |
| Static assets | SVG files and sprites |
| Iconify | Iconify JSON |

The consumer verification suite packs generated fixtures, installs them into isolated projects, and checks type safety, builds, SSR where applicable, browser rendering, and tree-shaking behaviour.

## Tech stack

| Area | Technology |
| --- | --- |
| UI | React 19, TypeScript, Tailwind CSS |
| Build tool | Vite 6 |
| Storage | IndexedDB |
| Validation | Zod |
| Data layer | TanStack Query |
| Image processing | Canvas APIs |
| Testing | Vitest, consumer-fixture verification |

## Getting started

### Requirements

- Node.js 20 or newer
- npm

### Run locally

```bash
git clone https://github.com/Rizky0606/vektu.git
cd vektu
npm install
npm run dev
```

### Quality checks and production build

```bash
npm run typecheck
npm test
npm run build
npm run preview
npm run verify:consumers
```

The production build is a static site in `dist/` and can be hosted on GitHub Pages, Netlify, or any static web server.

## Privacy and security model

- **Local-first data** — the library lives in the browser profile where Vektu is opened.
- **No automatic sync** — use JSON backup/export regularly; clearing site data removes the local library.
- **BYOK keys stay local** — keys are stored in IndexedDB, are not shown in full, and never enter logs, audit records, or backups.
- **Direct provider calls** — AI requests go from the browser to the provider you configure, so the provider must allow CORS from Vektu's origin or be reached through your own proxy.
- **Manual AI review** — generated assets remain drafts with an `unknown` license until a person reviews and accepts them.

Treat the browser profile as the vault for both the library and any BYOK key stored in it.

## Design

Vektu follows a Swiss-minimalist interface: cobalt blue on light surfaces, deep slate with teal accents in dark mode, manual theme switching, and locally bundled Plus Jakarta Sans, Inter, and JetBrains Mono fonts.

## Status

Vektu is functional as a standalone local-first studio and continues to evolve. Because it runs entirely in the browser, it intentionally does not provide accounts, cross-device synchronization, server-side scheduling, or automatic cloud backup.

## License

The bundled starter icons are MIT-licensed as recorded in their metadata. No license has been selected yet for the application code; please contact the repository owner before reusing or redistributing it.
