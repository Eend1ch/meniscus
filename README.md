# meniscus

Liquid-glass drops you can drag, merge and tear. Raw WebGL2 + SDF shaders, no libraries.

**Live:** [eend1ch.github.io/meniscus](https://eend1ch.github.io/meniscus/)

![A glass drop over the Type clock is pulled into a thread that tears, then carried back and pressed in until it merges](docs/hero.gif)

<sub>Real capture of the app, stepped at 20 fps in headless Chromium with a software GPU (`npm run capture:hero`).</sub>

## Features

- Glass drops with refraction, spectral dispersion, frost, Fresnel reflections, caustics and soft shadows.
- Real liquid outlines: drops lean on each other as two, join when pressed together, neck down and tear when stretched, leave satellites, wobble, squash and bounce. They split on a double tap and glide when flicked. Area is conserved.
- Six materials that morph into each other: Clear, Frost, Water, Honey, Mercury and Bubble (thin-film interference).
- Six backgrounds, each with its own light and dark design: a live typographic clock, a Swiss grid, moiré rings, a halftone aurora, bokeh, and your own photo or camera.
- A glass toolbar whose menus bud out of their buttons, and which drops bounce off.
- A hidden debug panel with every parameter and "Copy parameters as JSON".
- Light and dark themes that start from the system setting. Respects reduced motion.
- Automatic quality profiles for desktops, tablets and phones, tuned from measured frame times.
- Without WebGL2, a CSS version with draggable backdrop-filter drops and a note that says what is missing.

![Stills: bubble on Grid, mercury on Aurora, honey with the debug panel, frost on Bokeh, water on Rings, the material menu](docs/gallery.jpg)

<sub>Stills from the verification run of the production build (headless Chromium, software GPU).</sub>

## Run

```bash
npm install
npm run dev
```

```bash
npm run build
```

`npm test` runs the unit tests (physics and quality profiles). `npm run verify` runs the browser matrix and `npm run capture:hero` records the GIF frames; both need [Playwright](https://playwright.dev/) and a running dev or preview server.

Every push to `main` runs the tests, builds the site and deploys it to GitHub Pages (`.github/workflows/pages.yml`).

## Controls

| Gesture | Effect |
| --- | --- |
| Drag the middle of a drop | Move it; let go to throw it |
| Drag the edge of a drop | Pull a thread out of it; pull far enough and it tears |
| Double-click or double-tap a drop | Split it in two |
| Nudge a drop against another | They touch and stay two; the pushed one slides along |
| Press two drops together for about half a second | The film between them thins away and they merge |
| Pull back right after a merge | Takes the drop out again |
| Tap a drop | It quivers |
| Throw a drop across a thread | It cuts it |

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
2. **Field.** Each drop is drawn from its outline: a pixel sums the outline's segments into the mean of 1/distance over all directions, which gives a depth that is zero on the edge and smooth everywhere inside, whatever the shape. Height and normal follow from that one number, so necks, threads and fresh joints have no seams. The toolbar is a small signed distance field in the same targets.
3. **Shadow.** A half-resolution pass draws the shapes shifted by their height, for the soft shadow, the contact line and the focused caustic under each drop.
4. **Glass.** A height profile turns distance into a curved surface: small drops are domes that magnify what lies under them, large ones flatten into a slab with a rim. Lighting and refraction share that one normal. Refraction samples the background along a few spectral taps (Cauchy dispersion), then adds absorption, scatter, Fresnel reflection of a small studio, a GGX highlight, a rim light, thin-film color and liquid metal. A soft tonemap and dithering finish the frame.

The physics runs at a fixed 120 Hz. Every drop is one closed outline of incompressible liquid. A boundary-element solve on that outline gives the flow inside, driven by surface tension, viscosity, the pinching pressure of thin necks, fingers, walls and other drops. Drops that touch press on each other through a film of air, which thins only while they are held firmly together. When it is gone, or when a neck gets a few pixels thin, edges are swapped: that is all a merge or a tear is.

The toolbar is ordinary HTML for layout, focus and screen readers. WebGL draws the glass under it and follows each element on a damped spring.

## Browser support and known limits

The full version needs WebGL2 with floating-point render targets (`EXT_color_buffer_float` or `EXT_color_buffer_half_float`), which nearly every WebGL2 device has. It is built for current Chrome, Edge, Firefox and Safari, iOS Safari 15 and later, and Android Chrome; the bundle targets Safari 15 and Chrome, Edge and Firefox 100. Without WebGL2, without float targets, or when the renderer cannot start or the graphics context does not come back, the page shows the CSS version.

**Verified.** 15 scenes in each engine, light and dark, desktop and phone emulation, against the production build, with no console errors:

| Engine | Version | WebGL2 here |
| --- | --- | --- |
| Chromium | 158 | SwiftShader, a software renderer |
| WebKit | 26.6, Playwright's Linux build | software, reported as "Apple GPU" |
| Firefox | 155 | llvmpipe, a software renderer, with a virtual display (headless Firefox had no WebGL and showed the CSS version) |

None of these is a real GPU or a real phone, and Playwright's WebKit is not Safari. Their frame rates say nothing about real hardware, and iOS behaviour (Metal, the URL bar, safe areas, Low Power Mode) was not tested.

**Where the look or speed degrades**

- Quality is picked per device and adjusted from measured frame times. Desktops start at the full look and may climb one rung higher (3× pixel ratio, more spectral taps). Tablets start lower, and phones start at "phone-lite": 0.85 render scale, 5 taps, a half-resolution field, a smaller shadow buffer and animated backgrounds at two-thirds rate. Phones climb while frames stay smooth, at most to "high". Slow frames step down as far as "minimum": 1.25 pixel ratio, 3 taps and a 0.4 field.
- On lower rungs dispersion shows in coarser steps, thin threads have softer edges, shadows are blurrier and animated backgrounds are choppier.
- There is no GPU timer, only frame intervals measured against 60 fps. On a 120 Hz screen anything at or above 60 fps counts as smooth, so a heavy scene may alternate between 120 and 60 fps rather than lower its quality.
- Display P3 is used only where the canvas supports it and the screen reports a P3 gamut; elsewhere colors are sRGB.
- The camera background needs HTTPS and permission. Photos are scaled to at most 4096 px on the long side.
- In the CSS version the drops can be thrown, but they do not bend light, merge or tear.

**Check by hand on a real phone** (iOS Safari 15+ and Android Chrome), on the live site, which is served over HTTPS so the camera works:

1. The opening frame rate and the rung reached: open the debug panel (long-press the theme button) and read its stats line. It should settle without stepping down every few seconds.
2. Five minutes of dragging, then the same reading: heat may lower the rung, and it should not drop to "minimum" on a recent phone.
3. Scrolling the URL bar away and back, and rotating the phone: the canvas must refit with no gap, stretch or blur, and the toolbar must stay clear of the notch and the home indicator. In landscape, and from a Home Screen bookmark, the poster text (date, scale, column numbers) must stay out of the notch, the rounded corners and the status bar. The first-visit hint must hide the poster's date completely, with no word showing at its end.
4. Pinch, double-tap zoom and pull-to-refresh must not move the page. Double-tap on a drop splits it; double-tap on empty space pours a new one.
5. Every tool and menu item is easy to hit with a thumb (44 px). Menus open and close cleanly, and drops bounce off the open menu. A long press on a menu selects no text and raises no Copy / Find / Translate bar.
6. Camera: the permission prompt, a muted inline picture (no fullscreen player), the rear camera, not mirrored.
7. Photo: the picker opens; a HEIC photo and a portrait photo appear upright.
8. Switch to another app for a minute and come back: the glass returns. If it shows "Restoring graphics…", it should clear within a few seconds.
9. Low Power Mode on iPhone (30 fps cap): the quality should step down rather than stutter.
10. A 120 Hz phone (ProMotion, or a high-refresh Android phone): motion is smooth and the rung is sensible.
11. The debug panel's frosted backing and the drops of the CSS version are blurred (backdrop-filter, with the `-webkit-` prefix on Safari). The toolbar and menu glass is WebGL and does not depend on it.
12. On iPhone the fullscreen button is hidden; on Android Chrome it works.
13. The system settings Reduce Motion, Reduce Transparency and Increase Contrast: reduced motion stops idle animation, and the others make the toolbar glass denser.
14. The CSS version: open the page with `?fallback=1`, and on iPhone also with WebGL 2.0 turned off (Settings › Safari › Advanced › Feature Flags; Experimental Features before iOS 17). The note appears and the drops can be dragged and thrown.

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
- [Sigg, Hadwiger 2005: Fast third-order texture filtering (GPU Gems 2, ch. 20)](https://developer.nvidia.com/gpugems/gpugems2/part-iii-high-quality-rendering/chapter-20-fast-third-order-texture-filtering)
- [Walter et al. 2007: Microfacet models for refraction through rough surfaces (GGX)](https://www.cs.cornell.edu/~srm/publications/EGSR07-btdf.html)
- [Schlick 1994: An inexpensive BRDF model for physically-based rendering](https://doi.org/10.1111/1467-8659.1330233)
- [Inter](https://rsms.me/inter/) by Rasmus Andersson, SIL OFL 1.1 (bundled, see `src/assets/fonts/LICENSE-Inter.txt`)
- [Lucide](https://lucide.dev/) icons, ISC license (inlined as SVG paths, see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md))

## License

MIT, see [LICENSE](LICENSE).

Not affiliated with or endorsed by Apple.
