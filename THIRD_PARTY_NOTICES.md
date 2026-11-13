# Third-party notices

`ave` (agent-video-editor) is MIT licensed. This file lists third-party material that is part of the
repository or is installed with it, where it comes from and under which license. Keep it up to date
whenever code, shaders, fonts or other assets from elsewhere are added (one entry per file or package,
checked against the source's LICENSE file **and** the file's own header).

## Shaders (GPU transitions and effects)

**No third-party shader code is included.** Every GLSL source under `src/plugins/transitions/gl/`,
`src/plugins/effects/gl/` and `src/render/gpu/prelude.ts` was written for this project (round 7,
2026-11). In particular nothing was taken from gl-transitions, lygia, Shadertoy, three.js examples,
pmndrs/postprocessing or pixijs/filters.

Rules for adding shaders from elsewhere (from the license review in `out/r7/license-and-platform-research.md`):

| source | may be used | conditions |
|---|---|---|
| gl-transitions | yes, per file | MIT (212 files) or BSD (2 files): `InvertedPageCurl` needs its BSD-3 text here, `StereoViewer` its author's name. List each file used below. |
| three.js `examples/jsm/shaders`, `postprocessing` | yes | MIT; keep the file header with its origin |
| pixijs/filters | yes | MIT; keep the file header |
| pmndrs/postprocessing | yes | Zlib: do not claim it as original work; mark modified versions as modified |
| **lygia** | **no** | its license is not free for commercial use — do not vendor it or any shader that embeds it |
| Shadertoy | only if the author states a permissive license in that shader | the site's default license does not allow redistribution |

Users' own shader files (`"type": "shader"`) are their own material and not part of this repository.

| file | origin | author / attribution | license |
|---|---|---|---|
| – | – | – | – |

## npm packages (installed with `npm install`; not copied into the repository)

| package | used for | license |
|---|---|---|
| `zod` 4 | project file validation | MIT |
| `playwright-core` 1.x | driving the installed Chrome/Edge (render, frame, acceptance) | Apache-2.0 |
| `esbuild` | bundling the page code and module clips | MIT |
| `typescript`, `@types/node` (dev) | type checking | Apache-2.0, MIT |

## Fonts and media in `examples/`

| file | origin | license |
|---|---|---|
| `examples/assets/fonts/CascadiaCode.ttf` | Cascadia Code by Microsoft, copied from the local Windows font folder by `scripts/make-test-assets.mjs` (`examples/assets/` is not committed) | SIL Open Font License 1.1 |
| other files in `examples/assets/` | generated locally by `scripts/make-test-assets.mjs` / `make-edge-assets.mjs` with ffmpeg (not committed) | – |

Not used (license review, round 7): GSAP (its license restricts visual animation tools; not a
dependency in any form, also not for preview or thumbnail animation).
