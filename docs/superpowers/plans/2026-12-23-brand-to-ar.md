# Brand to AR asset Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn a web address and a product image into a branded, platform-checked AR asset inside Jasmine Studio.

**Architecture:** Pure functions in `src/ar/` (brand reading, cut-out, relief, file writers, limits) with three thin node handlers in `src/nodes/ar.ts`. Files go through the existing `saveFile`/`loadFile` services and page reads through the egress-guarded `ctx.services.fetch`. Studio detects the asset in a run's result and draws the GLB with plain WebGL.

**Tech Stack:** TypeScript on Node 24, `@napi-rs/canvas` (already a dependency), vitest, browser ES modules.

**Spec:** `docs/superpowers/specs/2026-12-23-brand-to-ar-design.md`

## Global Constraints

- No new runtime or development dependency.
- `erasableSyntaxOnly`, `noUncheckedIndexedAccess`: no enums or parameter properties; index access is checked.
- Studio pages run under `script-src 'self'; connect-src 'self'`; asset links must be fetched same-origin.
- Images: at most 25 MB and 16 million pixels, checked before the pixels are read.
- Triangle budgets: light 4,000, standard 12,000, high 19,000. Textures: 512, 1024 or 2048, JPEG, under 1,000,000 bytes.
- User-facing copy is plain English and never claims measured depth or platform approval.

## Review Focus

- A photo with a busy background: a clear error naming the fix, not a bad model. (Task 2)
- A white product on a white background: a clear error, not an empty mesh. (Task 2)
- A page with modern colour syntax (`oklch`, custom properties) or no product data: colours still read, products empty with a note. (Task 1)
- A stylesheet that fails or is refused: the kit is returned with a note. (Task 1)
- Studio opened on `localhost` while links say `127.0.0.1`: the preview still loads. (Task 6)

---

### Task 1: Brand Kit reader

**Files:** Create `src/ar/colour.ts`, `src/ar/brand.ts`; Test `test/ar-brand.test.ts`

**Interfaces — Produces:**
- `parseColour(text: string): Rgb | undefined`, `toHex(c: Rgb): string`, `toLab(c: Rgb): [number, number, number]`, `type Rgb = [number, number, number]` (0–255)
- `readBrand(url: string, o: { fetch: typeof fetch; signal: AbortSignal }): Promise<BrandKit>`
- `BrandKit { url, name, description, primaryColour, colours: {hex, uses, neutral, source}[], fonts: {name, uses, source}[], logo: Found | null, productImage: Found | null, products: {name, image, url, price, source}[], notes: string[] }`, `Found { url: string; source: string }`

- [x] Tests: hex/rgb/hsl/oklch parse to the expected hex; variables resolve; a `--brand-primary` beats a more frequent neutral; `JSON-LD Product` inside `@graph` is read with absolute image URLs; a failing stylesheet adds a note; no products gives `[]` and a note; a 404 page throws `UPSTREAM_HTTP`.
- [x] Run `npx vitest run test/ar-brand.test.ts`, see it fail, implement, see it pass, commit.

### Task 2: Cut-out and relief

**Files:** Create `src/ar/image.ts`, `src/ar/relief.ts`; Test `test/ar-relief.test.ts`

**Interfaces — Produces:**
- `decodeImage(bytes: Uint8Array, maxSide: number): Promise<Raster>`; `Raster { width, height, data: Uint8ClampedArray }`
- `cutOut(image: Raster, mode: 'auto' | 'keep'): CutOut`; `CutOut { width, height, alpha: Uint8Array, box: {x, y, width, height}, method: 'transparency' | 'background colour' | 'none', uncertain: boolean }`
- `bakeTexture(image, cut, size): Promise<{ jpeg: Uint8Array; size: number; average: Rgb }>`
- `buildRelief(cut: CutOut, o: { budget: number; widthMetres: number; roundness: number; depthMap?: Raster; nearIsDark?: boolean }): Relief`; `Relief { front: Mesh; body: Mesh; size: [number, number, number]; triangles: number; depthSource: 'outline' | 'depth map'; heights: Raster }`; `Mesh { positions: Float32Array; normals: Float32Array; uvs: Float32Array; indices: Uint32Array }`

- [x] Tests: a disc on white is cut out with a white spot inside kept; transparency is preferred when present; busy and white-on-white pictures throw `BAD_PAYLOAD` with advice; an oversized picture is refused; the disc's centre is higher than its rim; every edge of the welded mesh is shared by exactly two triangles; each budget is respected; a depth map changes the shape and `nearIsDark` flips it; the same input gives identical output.
- [x] Run, fail, implement, pass, commit.

### Task 3: File writers

**Files:** Create `src/ar/zip.ts`, `src/ar/gltf.ts`, `src/ar/usdz.ts`, `src/ar/materialx.ts`; Test `test/ar-files.test.ts`

**Interfaces — Consumes:** `Relief`, `Mesh`. **Produces:**
- `Finish = 'matte' | 'satin' | 'glossy' | 'metal'`; `FINISHES: Record<Finish, { roughness: number; metallic: number }>`
- `AssetParts { name: string; relief: Relief; texture: Uint8Array; edge: Rgb; finish: Finish }`
- `writeGlb(p: AssetParts): Uint8Array`, `writeGltf(p): { json: string; bin: Uint8Array }`, `writeUsdz(p): Uint8Array`, `writeMaterialX(p): string`, `storeZip(files: { name: string; bytes: Uint8Array }[], align?: number): Uint8Array`
- `inspectGlb(bytes: Uint8Array): GlbFacts`; `GlbFacts { bytes, triangles, vertices, joints, textures: { width, height, bytes, mime }[] }`

- [x] Tests: GLB round-trips through `inspectGlb`; every USDZ entry is stored, starts on a 64-byte boundary and has a correct CRC; names are safe in all formats; `inspectGlb` rejects truncated or non-GLB bytes with `BAD_PAYLOAD`.
- [x] Check real output with the Khronos glTF validator, Pixar's `usdchecker` and MaterialX, outside the repo.
- [x] Commit.

### Task 4: Platform limits

**Files:** Create `src/ar/platforms.ts`; Test `test/ar-platforms.test.ts`

**Interfaces — Consumes:** `GlbFacts`. **Produces:** `checkPlatforms(facts: GlbFacts, ids: PlatformId[]): PlatformReport`; `PlatformId = 'tiktok' | 'snapchat'`; each check is `{ label, limit, measured, status: 'pass' | 'fail' | 'warn', source }`; `fail` breaks a published limit, `warn` a published recommendation.

Limits: TikTok 8 MB package, 1024 px and 1 MB textures, square power-of-two textures, 200,000 triangles (recommended under 20,000 per model), 50 joints. Snapchat 8 MB, 2048 px, 100,000 triangles (60,000 with joints).

- [x] Tests: one passing asset; one failure per limit; a 2048 px texture fails TikTok and passes Snapchat; `notChecked` lists memory, frame rate and content review.
- [x] Commit.

### Task 5: Steps and templates

**Files:** Create `src/nodes/ar.ts`, `examples/templates/16-brand-to-ar.json`, `examples/templates/17-ar-effect-concepts.json`; Modify `src/nodes/builtin.ts`, `src/nodes/guide.ts`, `public/js/ui.js` (icons), `public/js/builder/graph.js` (`mainOutputRef`), `public/js/pages/templates.js`; Test `test/ar-nodes.test.ts`

**Interfaces — Produces:** node types `brandKitNode`, `arAssetNode`, `arCheckNode`. `arAssetNode` output: `{ kind: 'ar-asset', name, files: { glb, usdz, kit }, size, triangles, depthSource, cutOut, note }`, each file `{ url, file, name, bytes }` where `file` is a `file:<id>` reference.

- [x] Tests: the template runs end to end against a fake site with no model; an explicit image wins over the page's; a refused address fails; files download with the right type; both templates compile.
- [x] Commit.

### Task 6: Studio preview

**Files:** Create `public/js/ar-view.js`; Modify `public/js/runview.js`, `public/app.css`; Test `test/ar-view.test.mjs`

**Interfaces — Produces:** `findArResult(output)`, `sameOrigin(url)`, `parseGlb(buffer)`, `arResultView(found)`.

- [x] Tests: finds an asset at any depth and ignores other results; rewrites links to the current origin; reads the GLB the server writes; shows downloads and checks when WebGL is missing.
- [x] Drive it in Chromium at desktop and phone widths, light and dark, and look at the screenshots.
- [x] Commit.

### Task 7: Documentation and delivery

**Files:** Create `docs/AR.md`; Modify `README.md` (one link under "The rest of Jasmine"), `docs/CAPABILITIES.md`

- [x] Run `npm run verify`, push, open a draft pull request.
