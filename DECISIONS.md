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
- **A half-res shadow pass shifts every shape toward the light by its own height.**
  Why: each drop and satellite casts its own tight shadow; one global offset doubled small beads.
- **Small drops get a bevel capped at 0.72R and float lower.**
  Why: they keep a clear window instead of turning into all-rim marbles.

## Scene and physics
- **The first background, "Type", is a giant live clock with graduations and meniscus copy.**
  Why: big high-contrast shapes show lensing best, and the clock keeps the page alive.
- **Physics runs at a fixed 240 Hz with implicit damped oscillators.**
  Why: stable at any stiffness or frame rate, and deterministic for tests and captures.
- **Shape modes n = 2, 3 with frequency ∝ R^-1.5 (Rayleigh).**
  Why: small drops quiver fast and big ones wobble slowly, which reads as surface tension.
- **Drops connect through bonds: a coalescence neck that opens over `mergeTime`, then a thread with conserved area.**
  Why: one model covers merging, stretching and tearing, and total area (drops, threads, stubs) is conserved to 1e-7.
- **Coalescence inflates both drops so the union keeps its area (circle-lens fixed point).**
  Why: without it the peanut loses volume mid-merge and visibly shrinks.
- **A thread tears when its waist falls below rS/`neckStretch` (24), leaving a satellite and two retracting stubs.**
  Why: long glassy threads before pinch-off, as in Rayleigh–Plateau breakup; the satellite gives the tear a beat.
- **Slow contact coalesces; an impact faster than `bounceSpeed` bounces with squash.**
  Why: drops feel elastic when thrown and viscous when nudged.
- **Rim press pulls a tendril, centre press moves the drop, double tap splits a drop or spawns one.**
  Why: one pointer gives three distinct liquid gestures without modes.
- **Split is a servo-driven division whose waist pinches as the halves part.**
  Why: it reads as a dividing cell and tears in about 0.8 s instead of stretching into a pill.
- **The opening composition is a hero drop plus two companions on a diagonal.**
  Why: it shows at once that these are separate drops that can merge, while the type stays readable.

## Platform
- **Quality profiles are picked from pointer type, screen size and measured frame time (rule 7).**
  Why: desktop gets the full look; phones hold their frame rate without lowering desktop.
- **Every parameter can be set from the URL, plus `t`, `seed`, `clock`, `theme` and `freeze`.**
  Why: captures and pixel checks are repeatable.
- **Headless verification uses Chromium with SwiftShader WebGL2.**
  Why: it renders the real shaders. WebKit and Firefox are attempted from the official Playwright image.
