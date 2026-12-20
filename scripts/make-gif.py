"""Assemble captured PNG frames into a looping GIF for the README.

Usage: python3 scripts/make-gif.py FRAMES_DIR OUT.gif [WIDTH=720] [FPS=20] [FADE=8]
One palette is shared by all frames (so flat areas stay steady), frames are dithered with
Floyd-Steinberg, and the last FADE frames cross-fade into the first for a seamless loop. Needs Pillow.
"""
import glob
import sys

from PIL import Image

src, out = sys.argv[1], sys.argv[2]
width = int(sys.argv[3]) if len(sys.argv) > 3 else 720
fps = float(sys.argv[4]) if len(sys.argv) > 4 else 20
fade = int(sys.argv[5]) if len(sys.argv) > 5 else 8

frames = [Image.open(f).convert('RGB') for f in sorted(glob.glob(f'{src}/f*.png'))]
height = round(frames[0].height * width / frames[0].width)
frames = [im.resize((width, height), Image.LANCZOS) for im in frames]
n = len(frames)
for j in range(fade):
    a = (j + 1) / (fade + 1)
    frames[n - fade + j] = Image.blend(frames[n - fade + j], frames[0], a * a * (3 - 2 * a))

strip = Image.new('RGB', (width, height * 6))
for i in range(6):
    strip.paste(frames[min(n - 1, i * n // 6 + 3)], (0, height * i))
palette = strip.quantize(colors=255, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
gif = [im.quantize(palette=palette, dither=Image.Dither.FLOYDSTEINBERG) for im in frames]
gif[0].save(out, save_all=True, append_images=gif[1:], duration=round(1000 / fps), loop=0, disposal=1)
print(out, n, (width, height))
