# meniscus

Liquid-glass drops you can drag, merge and tear. Raw WebGL2 + SDF shaders, no libraries.

> **Hero GIF: placeholder.** It will be replaced by a real capture.

## Features

- Glass drops with refraction, spectral dispersion, frost, Fresnel reflections, caustics and soft shadows.
- Drops merge through a viscous neck, stretch into threads when pulled by the rim, tear into satellites and split on a double tap. Area is conserved.
- Six materials that morph into each other: Clear, Frost, Water, Honey, Mercury and Bubble (thin-film interference).
- Six backgrounds, each with its own light and dark design: a live typographic clock, a Swiss grid, moiré rings, a halftone aurora, bokeh, and your own photo or camera.
- A glass toolbar whose menus bud out of their buttons, and which drops bounce off.
- A hidden debug panel with every parameter and "Copy parameters as JSON".
- Light and dark themes that start from the system setting. Respects reduced motion.

## Run

```bash
npm install
npm run dev
npm run build
```

## Controls

| Gesture | Effect |
| --- | --- |
| Drag the middle of a drop | Move it; let go to throw it |
| Drag the edge of a drop | Pull a thread out of it; pull far enough and it tears |
| Double-click or double-tap a drop | Split it in two |
| Push drops together | They merge |

| Key | Action |
| --- | --- |
| `B` / `Shift+B` | Next / previous background |
| `M` / `Shift+M` | Next / previous material |
| `N` | New drop |
| `S` | Shake |
| `R` | Reset |
| `T` | Toggle light and dark (the page starts from the system theme) |
| `F` | Fullscreen |
| `D` | Debug panel (on touch screens: long-press the theme button) |
| `Esc` | Close a menu or the panel |

You can also drop an image file anywhere on the page to use it as the background.

Every parameter can be set from the URL, for example `?bg=aurora&theme=dark&material=honey&ior=1.6`.

## How it works

Each frame has four passes, all in raw WebGL2 with hand-written GLSL:

1. **Background.** The current scene renders into a half-float texture, then into a mip pyramid that the glass samples for blur and frost. Text comes from a Canvas2D mask drawn once per layout. Animated scenes update at their own rate.
2. **Field.** One pass evaluates a signed distance field for every drop, neck and toolbar box, blended with a smooth minimum. Drops carry low-order shape modes, so they wobble, squash and grow tips. It stores distance, gradient, local radius, material and panel factors.
3. **Shadow.** A half-resolution pass draws the shapes shifted by their height, for the soft shadow, the contact line and the focused caustic under each drop.
4. **Glass.** A height profile turns distance into a curved surface. Refraction samples the background along a few spectral taps (Cauchy dispersion), then adds absorption, scatter, Fresnel reflection of a small studio, a GGX highlight, a rim light, thin-film color and liquid metal. A soft tonemap and dithering finish the frame.

The physics runs at a fixed 240 Hz: springs between drops for merging, an area-preserving neck that thins as it is pulled and tears, and walls and toolbar obstacles that the drops bounce off.

The toolbar is ordinary HTML for layout, focus and screen readers. WebGL draws the glass under it and follows each element on a damped spring.

## Browser support and known limits

Written after verification.

## Credits and inspiration

Links only; no code was copied.

- [Apple HIG: Materials](https://developer.apple.com/design/human-interface-guidelines/materials)
- [WWDC25: Meet Liquid Glass](https://developer.apple.com/videos/play/wwdc2025/219/)
- [Where WebGL meets liquid glass](https://dev.to/_carson_ye_/where-webgl-meets-liquid-glass-401l)
- [liquid-glass-studio](https://github.com/iyinchao/liquid-glass-studio)
- [@ybouane/liquidglass shaders](https://cdn.jsdelivr.net/npm/@ybouane/liquidglass@1.0.3/src/shaders.ts) (read only)
- [Smooth SDF blending (gamedev.net)](https://gamedev.net/shaderlab/28-smooth-sdf-blending/)
- [Droplet-like metaballs (Codrops)](https://tympanus.net/codrops/2025/06/09/how-to-create-interactive-droplet-like-metaballs-with-three-js-and-glsl/)
- [Building real liquid glass with WebGL2 shaders](https://javascript.plainenglish.io/building-real-liquid-glass-for-the-web-with-webgl2-shaders-part-1-fd6c8dc9f6da)
- [CodePen: aaroniker](https://codepen.io/aaroniker/pen/jErzVZj), [CodePen: devyatov](https://codepen.io/devyatov/pen/vEgbxzW)
- [Inigo Quilez: smooth minimum](https://iquilezles.org/articles/smin/)
- [Jimenez 2014: Next-generation post-processing in Call of Duty: Advanced Warfare](https://www.iryoku.com/next-generation-post-processing-in-call-of-duty-advanced-warfare/)
- [Wyman, Sloan, Shirley 2013: Simple analytic approximations to the CIE XYZ color matching functions](https://jcgt.org/published/0002/02/01/)
- [Inter](https://rsms.me/inter/) by Rasmus Andersson, SIL OFL 1.1 (bundled, see `src/assets/fonts/LICENSE-Inter.txt`)
- [Lucide](https://lucide.dev/) icons, ISC license (inlined as SVG paths, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md))

## License

MIT, see [LICENSE](LICENSE).

Not affiliated with or endorsed by Apple.
