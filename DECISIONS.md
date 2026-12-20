# Decisions

Each entry: what was decided, then why.

## Process
- **Built in this checkout, published later as `Eend1ch/meniscus`.**
  Why: the session can only write here; STEP 6 creates the public repo after verification.
- **No work-in-progress push.**
  Why: hard rule 5. Local per-stage commits only.
- **The frontend-design skill is installed locally and gitignored.**
  Why: it guides the toolbar and typography only and is not part of the product.
- **References are read-only; nothing copied.**
  Why: hard rule 1. `@ybouane/liquidglass` ships no LICENSE file, so it was only read.
- **Inter is bundled (latin variable WOFF2, SIL OFL 1.1) with its license.**
  Why: Linux and some Windows setups have no good UI font, so the system stack falls back to Inter.

## Rendering
- **Raw WebGL2, one std140 UBO for the whole liquid scene (drops, necks, boxes).**
  Why: one upload per frame feeds both the field and glass passes, with no texture packing.
- **Two passes: an analytic SDF field into RGBA16F MRT, then full-res glass shading.**
  Why: the field is paid once per pixel, and the glass pass can read it at offsets for shadow and refraction.
- **The background renders into an RGBA16F texture with a mip blur pyramid (13-tap downsample).**
  Why: frost and soft reflections become one continuous `textureLod`; bicubic sampling hides the mip steps.
- **Height model `H = thick·cap·tanh(R/cap)` with a superellipse bevel.**
  Why: small drops are domes and big drops flatten into puddles, as with a real capillary length.
- **Spectral dispersion: 3–12 wavelength taps with CIE weights and Cauchy IOR.**
  Why: real colour fringes that sum to white on neutral content, unlike RGB channel offsets.
- **Procedural studio environment: strip softbox, bright horizon, dim zenith.**
  Why: no HDR asset to license, and a dim zenith (the viewer above the desk) keeps the centre calm.
- **The shadow under a drop is a narrow ring plus a caustic core.**
  Why: a clear drop passes light through its body; a wide grey ring read as milky plastic.
- **Clear-glass defaults: dome 0.22, thickness 0.46, dispersion 0.45, tint 0.012, roughness 0.06.**
  Why: tuned on 2x captures for a clear centre, crisp rim and subtle but visible fringes.
- **Output is tone-mapped (shoulder at 0.8), dithered, and drawn in display-P3 where supported.**
  Why: highlights roll off softly, gradients do not band, and wide-gamut screens get richer ink.
- **Necks are span capsules with the seam-free profile f(a) = (n+1)aⁿ − n·aⁿ⁺¹, slope-limited radii and a far-field bound.**
  Why: zero slope at the waist and at the span ends leaves no crease where a neck meets a drop, and the bound keeps the SDF valid for steep stubs.
- **The glass normal, for lighting and refraction alike, is the finite-difference gradient of the final height h(p), computed in the field pass (two extra field evaluations per texel, forward differences over half a texel).**
  Why: one normal from one function, so refraction cannot disagree with shading; any smoothness of h carries over to it. About +20% frame time in a heavy scene under software rendering.
- **Everything that shapes liquid glass is C2: cubic smooth minimum (over 1.5 k, same bulge as the old quadratic over k) for drops, necks and stubs; quintic steps for attribute weights, neck profiles and drop centres; smooth floors and caps for every distance scale and for the bevel; overshoot-free weighted blends for the clamps on R. Drop culling is conservative.**
  Why: a hard min, max or clamp anywhere in the field or the height shows as a fold or a kink in a highlight. A smooth minimum used as a clamp dips below both inputs and dented R where a thread met its drop; a culling bound that was not a true bound cut the attribute blend off in a line.
- **Only thin necks lower the glass toward a round tube (weight fading in below 0.42 of the smaller radius); thread and stub ends flare at most 0.5 px per px.**
  Why: a wide neck lowered between full-height drops drew a band with steep edges across the waist; steep flares bent the surface sharply at junctions.
- **A neck's distance to its axis is rounded within 0.8 of its waist (a C2 smooth |x|), and its far-field bound is a smooth max.**
  Why: a plain capsule folds along its axis; with the height taken from the distance, every neck had a seam down its middle and threads looked like gables.
- **The glass normal uses the field's own gradient, not a normalised one, plus the gradient of the local radius R (a third field target).**
  Why: normalising restores the fold on the axis, and a neck is lower than its drops: without dh/dR the dip had no shading, so junctions looked flat and boxy.
- **R in a neck follows the thickness it stands for: 2.2 × its radius, growing past the span's ends, never below the union depth, with smooth clamps.**
  Why: a thin thread stands about as tall as it is wide, but a thread must not dent the drop it enters, nor a neck pull down a gap that a third drop already fills.
- **Attributes blend over their own reach (2× the drop reach, 2.5× a neck's) with a C1 weight; necks scale distance by each half's mean slope.**
  Why: R changed within a few px where a neck met a drop and drew stripes; a local scale bent the far field where an outline turns steeply, which pulled lines into the union.
- **A half-res shadow pass shifts every shape toward the light by its own height.**
  Why: each drop and satellite casts its own tight shadow; one global offset doubled small beads.
- **Small drops get a bevel capped at 0.72R and float lower.**
  Why: they keep a clear window instead of turning into all-rim marbles.
- **A crown share of the height rises as a paraboloid over the whole drop: 0.7 for drops well under the capillary length, easing to `crown` (0.24) by 0.9 of it.**
  Why: a flat top is a flat glass plate, so ruler labels under a drop looked printed on top of it. Small drops are domes, as real ones are; big drops keep the slab with a rim.
- **A drop's field is rounded within half its radius of the centre: a smooth |x| radially, and the shape fades to the mean radius.**
  Why: the fold at the centre was hidden by the flat top, but where two drops of different size blend, the height follows R and the fold showed as a dark mark.

- **Background switches cross-fade through a snapshot of the old scene (450 ms).**
  Why: the glass refracts the new picture at once without a hard cut; reduced motion shortens it to 200 ms.
- **Animated backgrounds render at their own rate (Rings 60 Hz, Aurora and Bokeh 30 Hz).**
  Why: the glass pass stays the only full-rate cost, and slow scenes do not pay for 120 Hz.
- **`tanh` is replaced by a clamped `tanhSafe` in every shader.**
  Why: some drivers build tanh from exp, which overflows past 88 in fp32; a 132 px menu turned NaN.
- **Turbid liquids get a scatter term, brightest in the thick middle and on the rim away from the light.**
  Why: absorption alone cannot tint black, so honey over a dark background read as plain glass.
- **Only drops focus caustics and cast ring shadows; UI glass casts an even veil.**
  Why: a rectangle's distance field has a ridge along its medial axis, which showed as a cross.

## Scene and physics
- **The first background, "Type", is a giant live clock with graduations and meniscus copy.**
  Why: big high-contrast shapes show lensing best, and the clock keeps the page alive.
- **Physics runs at a fixed 240 Hz with implicit damped oscillators.**
  Why: stable at any stiffness or frame rate, and deterministic for tests and captures.
- **Shape modes n = 2, 3 with frequency ∝ R^-1.5 (Rayleigh).**
  Why: small drops quiver fast and big ones wobble slowly, which reads as surface tension.
- **n = 2 is drawn as an exact ellipse of the same area; n = 3 stays below 0.075·e^(−4ε), the amplitude that would flatten the ellipse's flattest side.**
  Why: the linear mode R(1 + ε cos 2φ) has straight sides at ε = 0.2 and caves in beyond: merged and bouncing drops looked like rounded rectangles.
- **Shape damping is 0.14 + 0.9 × viscosity; merging is a critically damped pull to one centre, and completion passes on only 0.35 of the approach speed as a wobble.**
  Why: a merged drop must round out within a fraction of a second with a slight wobble. Clear took 0.33 s and then quivered for over a second; Water swung to 0.23.
- **Drops connect through bonds: a coalescence neck that opens over `mergeTime`, then a thread with conserved area.**
  Why: one model covers merging, stretching and tearing, and total area (drops, threads, stubs) is conserved to 1e-7.
- **Coalescence inflates both drops so the union keeps its area (circle-lens fixed point).**
  Why: without it the peanut loses volume mid-merge and visibly shrinks.
- **A thread tears when its waist falls below rS/`neckStretch` (12 for Clear, 8 Water, 50 Honey), leaving a satellite and two retracting stubs.**
  Why: thin liquids pinch off soon, as in Rayleigh–Plateau breakup, so a pulled tendril detaches into a clean round drop; only honey draws long threads. The satellite gives the tear a beat.
- **A drop that crosses a thread cuts it: the crossed liquid joins the drop, the ends snap back as stubs, no bond forms. Only droplets of 6 px or less, thinner than the thread, are absorbed into it.**
  Why: a thread used to pass through other drops. Stringing the drop as a bead was tried and dropped: the bead's two threads chained drops together and dragged them into odd hourglasses.
- **Slow contact coalesces; an impact faster than `bounceSpeed` (560 px/s for Clear) bounces with squash. Friction 0.85/s and bounciness 0.62 by default.**
  Why: drops feel elastic when thrown and viscous when nudged; with the old friction and bounce they stopped short and stuck like objects.
- **Merge times: Clear 0.2 s, Water 0.13, Mercury 0.1, Bubble 0.12, Honey 0.55.**
  Why: two drops that touch should become one quickly; honey is slower, not stuck.
- **Threads pinch by Rayleigh–Plateau: longer than π(1 + 10·viscosity²) × their width they are unstable, and the waist necks down over τ = 0.09 (w/6)^1.5 (1 + 12·viscosity²) s before it tears. A pulled tendril keeps a smaller reserve (0.35 r² instead of 0.6 r²).**
  Why: the old rule tore only at a waist of r/24, so a water tendril stretched into a 47-unit rubber band; the old reserve kept it alive past pinch-off. Honey still draws long threads.
- **A merging neck only fills the notch between the lobes: each half flares over about 1.5 waists and ends inside its circle at the circle's own half-width. A held tendril keeps its neck under 0.55 of its tip; thread-end and stub fillets scale with their flare; stubs taper to their tip.**
  Why: spanning centre to centre at 0.9 of the smaller radius, the neck drew straight parallel walls (a tendril looked like a bulb on a tube), a collar where it met the larger drop, and stumps with tips wider than their middle.
- **A finger landing on a drop dents it: an n = 2 squash and an n = 3 dimple along the touch direction.**
  Why: the outline springs back, so a tap jiggles the drop instead of it acting like a solid object.
- **Rim press pulls a tendril, centre press moves the drop, double tap splits a drop or spawns one.**
  Why: one pointer gives three distinct liquid gestures without modes.
- **Split is a servo-driven division whose waist pinches as the halves part.**
  Why: it reads as a dividing cell and tears in about 0.8 s instead of stretching into a pill.
- **The opening composition is a hero drop plus two companions on a diagonal.**
  Why: it shows at once that these are separate drops that can merge, while the type stays readable.
- **The companions keep out of the Type poster's reading line, its captions and paragraph, and out of the hero's reach.**
  Why: on phones a companion was seeded on the reading line; the line, bent along its lower rim, looked like a contact patch gluing it there.

## Backgrounds
- **Six backgrounds: Type (live clock), Grid, Rings, Aurora, Bokeh, Photo or camera.**
  Why: each tests a different property of the glass: straight lines, fine stripes, color, highlights, your own picture.
- **Text in backgrounds is drawn once per layout into a Canvas2D coverage mask and colored in the shader.**
  Why: crisp system fonts, instant theme changes, nothing heavy per frame.
- **Every background has its own light and dark design, never an inverted copy.**
  Why: the dark Aurora glows and the light one prints like a riso poster; inversion looks cheap.
- **Background text is laid out around the toolbar zone and drops what does not fit.**
  Why: phones in portrait and landscape have no room for the Type body copy.
- **The Type numerals always end above the reading line's caption.**
  Why: in portrait the minutes came down over "Read at the bottom of the meniscus".
- **The Grid poster's text sits on its 8 px baseline grid, counted from the top of the frame; captions lead 16 px.**
  Why: the poster says "an 8 px baseline", and the headline and captions were 2 to 4 px off it. Narrow columns let the issue number take the place of the last column numbers.

## Interface
- **The toolbar, menus and hint are glass drawn by WebGL under transparent HTML.**
  Why: HTML stays the truth for layout, focus and screen readers; the glass is the same material as the drops.
- **Glass boxes follow each element's layout box on damped springs; CSS never transforms those elements.**
  Why: transforms would feed back into the measured rect; the glass carries all the motion.
- **A menu buds from its button as a bead; its content is clipped to the growing glass and fades in near full size.**
  Why: it reads as liquid flowing out of the bar, and text never floats outside the glass, even on slow frames.
- **Boxes are unioned before drops, and drops meet them at the drops' own reach.**
  Why: the larger UI blend radius swallowed nearby drops into a menu.
- **On drops the touch glow is a thin, faint glint along the edge, over a fingertip-sized area (0.8 r + 16 px, at most 96). The toolbar keeps its soft glow.**
  Why: spread over the whole drop it read as a grey matte fill under the finger and greyed the other lobe of a merging pair.
- **Menus get more tint and frost than the bar (a panel channel in the field).**
  Why: they carry text, which must stay legible over any background.
- **The page cannot be text-selected and shows no long-press callout; only inputs and the JSON field opt back in.**
  Why: on iPhone a long press on a menu selected its labels and raised Copy, Find and Translate over the glass.
- **The bar and the open menu are obstacles in the physics.**
  Why: drops bounce off the glass furniture instead of sliding under it.
- **Materials are presets over a subset of parameters, morphed over 0.6 s.**
  Why: switching looks like the liquid changing, and the debug panel can still override any key.
- **Icons are inline Lucide SVG paths, generated once from lucide-static and credited in THIRD_PARTY_NOTICES.md.**
  Why: rule 6, and no runtime dependency.
- **Keys B, M, N, S, R, T, F, D and Esc; on touch, a long press on the theme button opens the debug panel.**
  Why: every action works without a mouse, and phones have no D key.
- **The first-run hint shows once; a localStorage flag keeps it away afterwards.**
  Why: pulling an edge and double-tapping are not discoverable otherwise, and repeat visitors do not need it.
- **Photo and camera live in the background menu; the video is muted, playsinline and mirrored for the front camera.**
  Why: your own picture under glass is the most personal background, and mobile Safari needs those attributes.
- **The camera asks for the rear lens (`facingMode` ideal `environment`); only a camera that is not rear-facing is mirrored.**
  Why: on a phone you point the glass at the world; laptops fall back to their webcam, which stays a mirror.
- **Photos and video are uploaded unflipped and flipped once in the shader.**
  Why: WebGL ignores UNPACK_FLIP_Y_WEBGL for an ImageBitmap, so bitmaps came out upside down while the canvas path did not.

## Platform
- **One quality ladder of eight rungs: the device class picks the start, measured frame time moves along it.**
  Why: rule 7; desktop starts at full quality, touch devices start conservatively and climb only when a probe holds 60 fps.
- **The device class comes from the primary pointer, hover and the screen's short side, never from a touchscreen alone.**
  Why: hybrid laptops report a fine primary pointer that hovers; only a coarse pointer without hover means touch-first.
- **Frame rate is judged by the mean rAF interval and its 90th percentile over one-second windows.**
  Why: vsync quantizes single intervals, so a median can call a juddering 45 fps smooth.
- **Climbing stops at the first missed probe; slowness steps down at any time, two rungs when far off.**
  Why: no oscillation, and thermal throttling late in a session is still handled.
- **A hand-set quality value (panel or URL) pins the quality until Auto quality is switched back on.**
  Why: the debug panel must show and keep exactly what was set.
- **The background cross-fade advances by frame time capped at 50 ms, not by the wall clock.**
  Why: a slow first frame after a switch otherwise ate the whole fade.
- **Without WebGL2 the page becomes the Type poster in CSS with draggable backdrop-filter circles and a plain message.**
  Why: rule 4; the circles can be thrown and nudge each other, and the message says honestly what is missing.
- **A lost context shows "Restoring graphics…" over frosted control plates; after 6 s without a restore, the CSS fallback takes over.**
  Why: some browsers never give the context back after repeated GPU crashes.
- **Build target: es2020 plus Safari 15 and Chrome, Edge, Firefox 100.**
  Why: iOS Safari 15+ is a first-class target, so no newer syntax may reach the bundle.
- **Safari 15 gaps are bridged: webkit fullscreen, an image-element path when createImageBitmap options fail, vh before dvh, gesturestart blocked.**
  Why: those are the APIs Safari 15.0 to 15.3 lacks or handles differently.
- **Reduced transparency or more contrast make the toolbar glass denser; forced colors get system plates.**
  Why: text over glass must stay legible for those users.
- **Touch targets are 44 px: tools, menu items, and on coarse pointers the debug rows, sliders and group headers.**
  Why: rule 7.
- **Every parameter can be set from the URL, plus `t`, `seed`, `clock`, `theme` and `freeze`.**
  Why: captures and pixel checks are repeatable.
- **The poster backgrounds set their text inside the safe-area insets, read from a probe element.**
  Why: canvas drawing cannot use env(); in landscape and in Home Screen mode the scale, the date and the grid would sit under the notch or the status bar.
- **On screens up to 720 px the first-visit hint spans the width; at 320 px it shrinks to 12 px, and on fold cover screens it takes one phrase per line.**
  Why: a centred pill cut the Type poster's date and left a fragment outside it; full width hides it wholly under the frost, and phrases never break inside.
- **On short landscape screens the reading line lifts clear of the toolbar and the numerals fit between the date and its caption.**
  Why: on a phone on its side the line ran into the bar's top edge; taller screens keep their layout unchanged.
- **Headless verification uses Chromium with SwiftShader WebGL2.**
  Why: it renders the real shaders. WebKit and Firefox are attempted from the official Playwright image.

## Verification

- **The matrix (`scripts/verify.mjs`) runs 15 cases in Chromium, WebKit and Firefox against the production build, both themes, desktop and phone.**
  Why: the publish rule; one script so every engine sees exactly the same scenes. One case reads pixels back to check that a dropped photo is upright.
- **WebKit and Firefox come from the official Playwright image on mcr.microsoft.com; Firefox runs headful under Xvfb.**
  Why: `playwright install` is off limits here, and headless Firefox has no WebGL in this container (it shows the CSS fallback).
- **Captures draw a dozen frames inside requestAnimationFrame before the screenshot.**
  Why: headless WebKit shows a new WebGL frame only after several presented ones, so one bare render looked stale.
- **The blur pyramid gets its texel size from the CPU and samples lod 0 of the base level.**
  Why: textureSize and lod are relative to TEXTURE_BASE_LEVEL; the old read was out of range, and ANGLE and Mesa blurred differently (mercury, frost and menus changed per engine).
- **No reversed smoothstep edges and no pow of a possibly negative base in any shader.**
  Why: both are undefined in GLSL and Metal; Mesa returns NaN for pow, and real GPUs need not agree with what was tested.
- **The fallback honours `clock` and `freeze` like the WebGL poster.**
  Why: captures of both paths show the same time.
- **The README hero is a real capture: the Type poster in dark, a drop pulled into a thread that tears and is carried back to merge.**
  Why: no invented media. It is stepped at 20 fps (`scripts/capture-hero.mjs`), shares one palette with Floyd-Steinberg dithering, and its last 0.4 s cross-fades into the first frame; the return point lands the drop within 2 px of its start.
- **The gallery stills are tiles of the final Chromium verification captures.**
  Why: real output of the production build, not mock-ups.
- **Float render targets are required; a WebGL2 device without them gets the CSS version with its own message.**
  Why: the field holds signed distances in CSS px, so the old 8-bit path would have drawn broken glass instead of degrading.

## Publishing

- **GitHub Pages deploys from a workflow on every push to main: tests, build, then the `dist` artifact.**
  Why: HTTPS hosting lets anyone try it and makes the camera and real-phone checks possible; the relative base already serves from `/meniscus/`.
- **Startup waits until the canvas is styled before measuring or seeding the drops.**
  Why: the built page links its stylesheet after the module, and WebKit sometimes ran first, so the opening drops were laid out for a 300×150 canvas (seen on the live site).
