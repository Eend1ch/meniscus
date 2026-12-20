# meniscus

Liquid-glass drops you can drag, merge and tear. Raw WebGL2 + SDF shaders, no libraries.

> **Hero GIF: placeholder.** It will be replaced by a real capture.

## Features

Work in progress. The full list arrives with M3.

- Glass drops with real refraction, spectral dispersion, frost, Fresnel reflections and caustic shadows.
- A live typographic clock as the first background.
- Light and dark themes.

## Run

```bash
npm install
npm run dev
npm run build
```

## Controls

Drag a drop to move it. Press `D` to open the debug panel. The full list arrives with M3.

## How it works

Written at M3.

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

## License

MIT, see [LICENSE](LICENSE).

Not affiliated with or endorsed by Apple.
