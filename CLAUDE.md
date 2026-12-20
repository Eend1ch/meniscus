# meniscus — working rules

A one-page liquid sandbox: fullscreen WebGL2 canvas with glass drops (in the spirit of Apple's Liquid Glass) that can be dragged, merge viscously, stretch into a neck and tear apart, over switchable backgrounds. Goal: maximum beauty and interest, Apple-studio level. Development speed does not matter.

## Language and economy
- English only: thinking, code, comments, commit messages, README, DECISIONS.md and all messages to the owner.
- Be terse. No restated plans, long recaps or repeated explanations.
- Batch independent tool calls. Do not re-read files you already know.
- Screenshots only at checkpoints, as moderate-size JPEGs.
- Record every significant decision in DECISIONS.md in two lines (what and why).
- Ask the owner only about licenses, irreversible or expensive actions, and taste calls that need their eyes. Decide everything else.

## Hard rules (do not change)
1. Glass and shaders are written by us in raw WebGL2: no three.js, no ready-made glass libraries. Other people's code is read-only. If a repository has no LICENSE file, take nothing from it at all.
2. Do not install, run or build anything until the owner writes "ok" after the plan.
3. A hidden debug panel (key D) with sliders for all glass parameters and a button "copy parameters as JSON". No blindly hardcoded parameters.
4. Respect prefers-reduced-motion. Without WebGL2 show a clear message and a fallback of draggable CSS circles with backdrop-filter.
5. Do not push and do not create a remote repository until the final verification passes; then follow "Publish" below. Never touch credentials: if gh is not authenticated, stop and tell the owner. Local git and per-stage commits are fine. The repo needs README, LICENSE (MIT) and .gitignore.
6. Icons: inline SVG only (Lucide). No SF Symbols or Apple fonts; system font stack with Inter as fallback.
7. Each platform gets its own maximum: desktop renders at the highest quality the hardware allows; phones at the highest quality they can hold smoothly. Separate quality profiles are chosen automatically at startup by pointer type, screen size and measured frame time (never by a hybrid-laptop touchscreen alone). Desktop is the priority target and is tuned first; phones are tuned in M4 and must never lower the desktop look. Mobile must work and degrade gracefully: pointer events with touch-action: none on the canvas, dvh viewport handling, muted playsinline video, WebGL context-loss handling, the -webkit- prefix for backdrop-filter, thumb-sized controls (44px minimum). The final report lists exactly what must be checked by hand on a real phone.

## Stages
M1 one drop over a beautiful background → screenshots, wait for feedback.
M2 several drops, merging, tearing, physics → short video or frames, wait for feedback.
M3 remaining backgrounds, materials, UI, themes, debug panel D, README with a GIF slot.
M4 performance, reduced motion, fallback.
Verification: Playwright screenshots (chromium, webkit, firefox), both themes. If WebGL2 does not start headless, say so plainly. Give an honest list of where look or speed degrades and what to check by hand on a real iPhone in Safari.

## Publish (only after M4 and verification pass)
- Audit: scan tree and git history for secrets, keys, tokens, .env files, personal paths, oversized files. Confirm nothing was copied without a compatible license; list every inspiration reference in README "Credits and inspiration" as links only. No invented media: every GIF or screenshot comes from a real capture, otherwise a clearly marked placeholder.
- Run `gh auth status`; if it fails, stop and tell the owner (do not log in).
- Create PUBLIC repo Eend1ch/meniscus, description "Liquid-glass drops you can drag, merge and tear. Raw WebGL2 + SDF shaders, no libraries.", topics: webgl2, glsl, shader, sdf, metaballs, liquid-glass, typescript, vite. If the name is taken, stop and tell the owner.
- Push main with the per-stage history. No force-push. Report the URL and every placeholder left.
- README: title + one-line description, hero GIF slot, features, run (install, dev, build), controls incl. D panel, short "How it works", browser support and known limits, "Credits and inspiration", MIT license, "Not affiliated with or endorsed by Apple."
