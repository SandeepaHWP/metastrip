"""Render a terminal-style demo GIF from captured metastrip output.

Usage: python3 make_gif.py OUT.gif  (run in the demo folder with inspect.txt,
clean.txt and verify.txt next to it).
"""
import sys
import textwrap
from PIL import Image, ImageDraw, ImageFont

FONT = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf', 15)
BOLD = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSansMono-Bold.ttf', 15)
CW = round(FONT.getlength('M'))
LH = 21
COLS = 100
ROWS = 26
PAD = 20
BAR = 34
W = PAD * 2 + CW * COLS
H = BAR + PAD * 2 + LH * ROWS

BG = (24, 26, 32)
BAR_BG = (36, 39, 47)
FG = (214, 218, 226)
DIM = (128, 136, 152)
GREEN = (126, 211, 140)
YELLOW = (236, 196, 104)
CYAN = (110, 196, 230)
PROMPT = (150, 160, 255)


def styled(line: str):
    """Return [(text, colour, font)] segments for one output line."""
    s = line.lstrip()
    indent = line[: len(line) - len(s)]
    if line.startswith('$ '):
        return [('$ ', PROMPT, BOLD), (line[2:], FG, BOLD)]
    for word, colour in (('verified', GREEN), ('unchanged', GREEN), ('skipped', YELLOW), ('failed', YELLOW)):
        if line.startswith(word):
            return [(word, colour, BOLD), (line[len(word):], FG, FONT)]
    if s.startswith('note:'):
        return [(indent + 'note:', DIM, FONT), (s[5:], DIM, FONT)]
    if s.startswith('→ can be cleaned'):
        return [(indent + s, GREEN, FONT)]
    if s.startswith('→'):
        return [(indent + s, YELLOW, FONT)]
    if s.startswith(('metadata:', 'keeps:')):
        key, rest = s.split(':', 1)
        return [(indent + key + ':', CYAN, FONT), (rest, FG, FONT)]
    if line and not line.startswith(' ') and ('jpeg' in line or 'png' in line):
        return [(line, FG, BOLD)]
    if line and line[0].isdigit():
        return [(line, CYAN, BOLD)]
    return [(line, FG, FONT)]


def wrap(line: str) -> list[str]:
    if len(line) <= COLS:
        return [line]
    indent = len(line) - len(line.lstrip())
    # Continue under the reason text for skip lines, otherwise under the indent.
    hang = indent + 4 if line.lstrip().startswith(('note:', '→')) else 10
    return textwrap.wrap(line, COLS, subsequent_indent=' ' * hang, break_on_hyphens=False)


def frame(lines: list[str], cursor: bool) -> Image.Image:
    img = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, BAR], fill=BAR_BG)
    for i, c in enumerate([(255, 95, 86), (255, 189, 46), (39, 201, 63)]):
        d.ellipse([16 + i * 22, 11, 28 + i * 22, 23], fill=c)
    title = 'metastrip — offline metadata stripper'
    d.text(((W - FONT.getlength(title)) / 2, 8), title, font=FONT, fill=DIM)
    visible = lines[-ROWS:]
    for r, line in enumerate(visible):
        x, y = PAD, BAR + PAD + r * LH
        for text, colour, font in styled(line):
            d.text((x, y), text, font=font, fill=colour)
            x += font.getlength(text)
        if cursor and r == len(visible) - 1:
            d.rectangle([x + 2, y + 2, x + CW, y + LH - 3], fill=FG)
    return img


def main(out: str) -> None:
    scenes = [
        [('$ metastrip inspect photos', 'inspect.txt')],
        [('$ metastrip clean photos --out clean', 'clean.txt'),
         ('$ metastrip verify photos/beach.jpg clean/beach.clean.jpg', 'verify.txt')],
    ]
    frames: list[tuple[Image.Image, int]] = []
    for scene in scenes:
        screen: list[str] = []
        for command, output in scene:
            for i in range(2, len(command) + 1, 2):
                frames.append((frame(screen + [command[:i]], True), 45))
            screen.append(command)
            frames.append((frame(screen, False), 500))
            for raw in open(output, encoding='utf-8').read().rstrip('\n').split('\n'):
                for line in wrap(raw):
                    screen.append(line)
                    frames.append((frame(screen, False), 70))
            screen.append('')
            frames.append((frame(screen + ['$ '], True), 2200))
        frames[-1] = (frames[-1][0], 4500)

    # One shared palette keeps colours stable between frames.
    palette = frames[-1][0].quantize(colors=64, method=Image.Quantize.MEDIANCUT)
    images = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f, _ in frames]
    images[0].save(out, save_all=True, append_images=images[1:], duration=[d for _, d in frames],
                   loop=0, optimize=True, disposal=1)
    print(f'{out}: {len(images)} frames, {W}x{H}')


if __name__ == '__main__':
    main(sys.argv[1])
