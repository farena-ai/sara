# Makes every product icon and logo from the three brand pictures in assets/brand/, so every
# platform shows the same mark. Run it again whenever those pictures change, and commit the output.
#
#   uv run --with pillow python scripts/brand-icons.py
#
# (Pillow through uv, run on demand; nothing is installed for the repo. The wordmark is set in Inter,
# SIL Open Font License, from the repo's own website assets.)
#
# Sources (1024 x 1024):
#   assets/brand/noetrel-square.png  the mark on the dark navy square (full bleed)
#   assets/brand/noetrel-round.png   the same on a navy circle (transparent corners)
#   assets/brand/noetrel-mark.png    the mark alone on transparent
#
# The companion's own face is never made here: her pictures (web/sara-*.jpg, the looks, the widget's
# Face) stay hers, and a signed-in owner's installed app still shows her icon (src/app-icon.ts, the
# Ownicon). The screens before any companion is yours (sign-in and setup, the phones' launch and
# setup screens, the desktop apps' own pages) show the mark. src/app-icon.ts reads web/icon-512.png
# for the signed-out icon. Also made here: the README hero and the social previews.
import base64
import io
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
BRAND = ROOT / "assets/brand"
square = Image.open(BRAND / "noetrel-square.png").convert("RGBA")
round_ = Image.open(BRAND / "noetrel-round.png").convert("RGBA")
mark = Image.open(BRAND / "noetrel-mark.png").convert("RGBA")
NAVY = square.getpixel((4, 4))[:3]  # the square's background (#151329)
LAVENDER = (196, 180, 255)
written: list[str] = []

# The mark as two polygons, traced from noetrel-square.png (1024 space; the N is two parallelogram
# strokes with a diagonal break). Used for the vector files (Android, Wear, VS Code), which can't
# hold a picture; check_trace() below proves the trace matches the picture.
LEFT = [(232, 303), (377, 222), (557, 467), (467, 548), (377, 432), (377, 720), (232, 802)]
RIGHT = [(503, 602), (594, 521), (648, 592), (648, 303), (793, 222), (793, 720), (648, 802)]
BOX = (232, 222, 793, 802)  # the mark's bounds in that space


def out(rel: str) -> Path:
    p = ROOT / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    written.append(rel)
    return p


def fit(img: Image.Image, size: int) -> Image.Image:
    return img.resize((size, size), Image.LANCZOS)


def save_png(img: Image.Image, rel: str, rgb: bool = False) -> None:
    (img.convert("RGB") if rgb else img).save(out(rel), format="PNG", optimize=True)


def crop_frac(img: Image.Image, f: float) -> Image.Image:
    """The middle of the picture, leaving f of each side out (a closer view of the mark)."""
    n = img.width
    return img.crop((round(n * f), round(n * f), round(n * (1 - f)), round(n * (1 - f))))


def on_navy(scale: float, size: int) -> Image.Image:
    """The square's mark shrunk to `scale` of the canvas on the same navy (more padding)."""
    c = Image.new("RGBA", (size, size), NAVY + (255,))
    inner = fit(square, round(size * scale))
    c.alpha_composite(inner, ((size - inner.width) // 2, (size - inner.height) // 2))
    return c


def rounded(img: Image.Image, radius: float) -> Image.Image:
    n = img.width
    big = n * 4
    m = Image.new("L", (big, big), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, big - 1, big - 1), radius=radius * big, fill=255)
    res = img.copy()
    res.putalpha(ImageChops.multiply(img.getchannel("A"), m.resize((n, n), Image.LANCZOS)))
    return res


def circle(img: Image.Image) -> Image.Image:
    n = img.width
    big = n * 4
    m = Image.new("L", (big, big), 0)
    ImageDraw.Draw(m).ellipse((0, 0, big - 1, big - 1), fill=255)
    res = img.copy()
    res.putalpha(ImageChops.multiply(img.getchannel("A"), m.resize((n, n), Image.LANCZOS)))
    return res


def mark_only(size: int, pad: float, colour: tuple[int, int, int]) -> Image.Image:
    """The mark alone in one colour on transparent, its longer side filling (1 - 2*pad) of size."""
    a = mark.getchannel("A")
    a = a.crop(a.getbbox())
    room = size * (1 - 2 * pad)
    k = room / max(a.width, a.height)
    a = a.resize((max(1, round(a.width * k)), max(1, round(a.height * k))), Image.LANCZOS)
    c = Image.new("RGBA", (size, size), colour + (0,))
    solid = Image.new("RGBA", a.size, colour + (255,))
    solid.putalpha(a)
    c.alpha_composite(solid, ((size - a.width) // 2, (size - a.height) // 2))
    return c


def check_trace() -> float:
    """How well LEFT/RIGHT cover the picture's mark (intersection over union, 0..1)."""
    drawn = Image.new("L", (1024, 1024), 0)
    d = ImageDraw.Draw(drawn)
    d.polygon(LEFT, fill=255)
    d.polygon(RIGHT, fill=255)
    pic = square.convert("RGB").getchannel("R").point(lambda v: 255 if v > 110 else 0)
    both = ImageChops.multiply(drawn, pic).histogram()[255]
    either = ImageChops.lighter(drawn, pic).histogram()[255]
    return both / either


def path_d(scale: float, dx: float, dy: float, digits: int = 2) -> str:
    def pt(p: tuple[int, int]) -> str:
        return f"{round((p[0] - dx) * scale, digits):g},{round((p[1] - dy) * scale, digits):g}"

    return " ".join("M" + " L".join(pt(p) for p in poly) + " Z" for poly in (LEFT, RIGHT))


iou = check_trace()
assert iou > 0.985, f"the traced mark drifted from the picture ({iou:.4f})"

# ---------- web (served by the server; src/app-icon.ts rounds web/icon-512.png for the signed-out icon)
save_png(fit(square, 512), "web/icon-512.png", rgb=True)
save_png(fit(square, 192), "web/icon-192.png", rgb=True)
save_png(fit(square, 180), "web/apple-touch-icon.png", rgb=True)
# Maskable: the launcher may cut a circle of 80 % out of it; the mark sits well inside that.
save_png(on_navy(0.82, 512), "web/icon-maskable-512.png", rgb=True)
# The mark beside the product name on the pages (help); 128 px for a 30-40 px place at 3x.
save_png(mark_only(128, 0.04, LAVENDER), "web/brand-mark.png")
# The notification badge (Android shows only its shape, in the system's colour).
save_png(mark_only(96, 0.1, (255, 255, 255)), "web/brand-badge.png")

# ---------- iPhone and iPad (one 1024 icon; the share extension and the widget use the app's)
save_png(fit(square, 1024), "ios/Sara/Assets.xcassets/AppIcon.appiconset/icon-1024.png", rgb=True)
# The call screen's button (CallKit): a template, only the shape counts.
for scale, size in ((1, 40), (2, 80), (3, 120)):
    name = "CallIcon" + ("" if scale == 1 else f"@{scale}x") + ".png"
    save_png(mark_only(size, 0.12, (255, 255, 255)), f"ios/Sara/Assets.xcassets/CallIcon.imageset/{name}")

# ---------- Android
# Adaptive launcher icon: 432 px (108 dp at xxxhdpi); the square's picture fills the 72 dp middle
# that every launcher shape shows, on the same navy (@color/brand_bg) all around.
fg = Image.new("RGBA", (432, 432), (0, 0, 0, 0))
fg.alpha_composite(fit(square, 288), (72, 72))
save_png(fg, "android/app/src/main/res/drawable-nodpi/icon_foreground.png")
# Shortcuts and the home-screen widget: the round picture.
save_png(fit(round_, 192), "android/app/src/main/res/drawable/icon.png")
NOTE = "Made by scripts/brand-icons.py from assets/brand (the traced mark). Don't edit by hand."
s24 = 20 / 580  # the mark 20 dp tall in a 24 dp icon, centred
dx24 = BOX[0] - (24 / s24 - (BOX[2] - BOX[0])) / 2
dy24 = BOX[1] - 2 / s24
out("android/app/src/main/res/drawable/ic_notify.xml").write_text(
    f"""<?xml version="1.0" encoding="utf-8"?>
<!-- Notification icon: the product mark (one colour, as Android requires). {NOTE} -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#FFFFFFFF"
        android:pathData="{path_d(s24, dx24, dy24)}" />
</vector>
""", encoding="utf-8", newline="\n")
# Wear: the round icon, drawn (a navy circle with the mark, as noetrel-round.png).
s48 = 48 / 1024
out("android/wear/src/main/res/drawable/ic_sara.xml").write_text(
    f"""<?xml version="1.0" encoding="utf-8"?>
<!-- The watch app's icon: the product mark on its navy circle. {NOTE} -->
<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="48dp" android:height="48dp" android:viewportWidth="48" android:viewportHeight="48">
    <path android:fillColor="#FF{'%02X%02X%02X' % NAVY}" android:pathData="M24,0a24,24 0,1 1,0 48a24,24 0,1 1,0 -48z" />
    <path android:fillColor="#FF{'%02X%02X%02X' % LAVENDER}" android:pathData="{path_d(s48, 0, 0)}" />
</vector>
""", encoding="utf-8", newline="\n")

# ---------- VS Code (the activity bar wants one colour: currentColor)
out("clients/vscode/media/sara.svg").write_text(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor"><path d="{path_d(s24, dx24, dy24)}"/></svg>\n',
    encoding="utf-8", newline="\n")
# The mark as a vector for anything else that wants one (docs, the website), in its own colour.
w, h = BOX[2] - BOX[0], BOX[3] - BOX[1]
out("assets/brand/noetrel-mark.svg").write_text(
    f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" fill="#{"%02X%02X%02X" % LAVENDER}"><path d="{path_d(1, BOX[0], BOX[1], 0)}"/></svg>\n',
    encoding="utf-8", newline="\n")

# ---------- Windows: one .ico with every size Windows asks for (app, taskbar, tray, installer).
# Up to 48 px a closer view of the mark, so the tray icon stays readable; a rounded square throughout.
sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256]
close = crop_frac(square, 0.13)
frames = [rounded(fit(close if s <= 48 else square, s), 0.18 if s <= 48 else 0.2) for s in sizes]
frames[-1].save(out("desktop/windows/src/sara.ico"), format="ICO", sizes=[(s, s) for s in sizes], append_images=frames[:-1])

# ---------- Mac: 824 px rounded square (radius 185) centred on a 1024 canvas, with a soft shadow
# (desktop/mac/build.sh turns it into Sara.icns with every size).
canvas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
shadow = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
ImageDraw.Draw(shadow).rounded_rectangle((100, 112, 923, 935), radius=185, fill=(0, 0, 0, 90))
canvas.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(14)))
canvas.alpha_composite(rounded(fit(square, 824), 185 / 824), (100, 100))
save_png(canvas, "desktop/mac/AppIcon.png")
# The menu bar icon: a template image (black with alpha; macOS colours it for light and dark).
save_png(mark_only(18, 0.06, (0, 0, 0)), "desktop/mac/TrayTemplate.png")
save_png(mark_only(36, 0.06, (0, 0, 0)), "desktop/mac/TrayTemplate@2x.png")

# ---------- browser extension (Chrome, Edge, Firefox): round, a closer view at 16 and 32
for s in (16, 32, 48, 128):
    src = circle(fit(crop_frac(square, 0.1), s)) if s <= 32 else fit(round_, s)
    save_png(src, f"extension/icons/icon{s}.png")
save_png(fit(round_, 300), "docs/store/extension/logo-300.png")

# ---------- Home Assistant (brands: icon 256 and 512, square)
for base in ("integrations/home-assistant/brand", "integrations/home-assistant/custom_components/sara/brand"):
    save_png(fit(square, 256), f"{base}/icon.png")
    save_png(fit(square, 512), f"{base}/icon@2x.png")

# ---------- the screens before any companion is yours (product, not her face)
# The sign-in / setup screen's picture (web/index.html .login-portrait, a 96 px circle).
save_png(fit(round_, 192), "web/brand-round.png")
# The iPhone launch screen (Info.plist UILaunchScreen → LaunchFace) and the phone's setup screen.
for scale in (1, 2, 3):
    name = "launch-face" + ("" if scale == 1 else f"@{scale}x") + ".png"
    save_png(fit(round_, 120 * scale), f"ios/Sara/Assets.xcassets/LaunchFace.imageset/{name}")
# The desktop apps' own pages (welcome, can't reach the server): a PNG data URL compiled in.
buf = io.BytesIO()
fit(round_, 128).save(buf, format="PNG", optimize=True)
url = "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()
page_note = "Made by scripts/brand-icons.py (the product mark for the app's own pages). Don't edit by hand."
# MSVC refuses one string literal over about 16 KB (C2026); adjacent pieces of 2,000 characters join into one.
pieces = "\n".join(f"    L\"{url[i:i + 2000]}\"" for i in range(0, len(url), 2000))
out("desktop/windows/src/page-logo.h").write_text(f"// {page_note}\n#pragma once\nstatic const wchar_t* kLogoDataUrl =\n{pieces};\n", encoding="utf-8", newline="\n")
out("desktop/mac/Sources/PageLogo.swift").write_text(f"// {page_note}\nlet pageLogoDataURL = \"{url}\"\n", encoding="utf-8", newline="\n")

# ---------- the README hero and the social previews: the mark, the wordmark and the tagline on navy
# Inter (SIL Open Font License) from the repo's own website assets; no font is downloaded.
INTER = ROOT / "docs/store/website/assets/addons/inter-variable.woff2"
WHITE = (241, 237, 247)
SOFT = (190, 183, 214)


def inter(size: int, weight: int) -> ImageFont.FreeTypeFont:
    f = ImageFont.truetype(str(INTER), size)
    f.set_variation_by_axes([min(32, max(14, size)), weight])
    return f


def lockup(w: int, h: int, mark_h: int, word: int, tag: int, caps: int) -> Image.Image:
    """Navy with a soft lavender glow; the mark left of the wordmark, the tagline and a caps line."""
    c = Image.new("RGBA", (w, h), NAVY + (255,))
    glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    r = int(h * 0.36)
    gcx = round(w * 0.5 - (w * 0.5 - h * 0.45) * 0.62)
    gd.ellipse((gcx - r, h // 2 - r, gcx + r, h // 2 + r), fill=LAVENDER + (30,))
    c.alpha_composite(glow.filter(ImageFilter.GaussianBlur(h // 7)))
    a = mark.getchannel("A")
    a = a.crop(a.getbbox())
    k = mark_h / a.height
    a = a.resize((round(a.width * k), mark_h), Image.LANCZOS)
    m = Image.new("RGBA", a.size, LAVENDER + (255,))
    m.putalpha(a)
    d = ImageDraw.Draw(c)
    fw, ft, fc = inter(word, 700), inter(tag, 500), inter(caps, 600)
    t1 = "Noetrel"
    t2 = "Your companion. Your coding partner. Your server."
    t3 = "SELF-HOSTED AI COMPANION & AGENT HARNESS"
    gap = round(mark_h * 0.32)
    bw = d.textbbox((0, 0), t1, font=fw)
    text_w = max(bw[2], d.textlength(t2, font=ft), d.textlength(t3, font=fc) + len(t3) * caps * 0.12)
    x0 = round((w - (m.width + gap + text_w)) / 2)
    c.alpha_composite(m, (x0, (h - mark_h) // 2))
    tx = x0 + m.width + gap
    block = (bw[3] - bw[1]) + round(tag * 0.9) + tag + round(caps * 1.3) + caps
    y = (h - block) // 2 - bw[1]
    d.text((tx - bw[0], y), t1, font=fw, fill=WHITE)
    y += bw[3] + round(tag * 0.9)
    d.text((tx, y), t2, font=ft, fill=SOFT)
    y += tag + round(caps * 1.3)
    x = tx
    for ch in t3:  # letter-spaced capitals
        d.text((x, y), ch, font=fc, fill=LAVENDER)
        x += d.textlength(ch, font=fc) + caps * 0.12
    return c


lockup(1600, 640, 300, 150, 34, 20).convert("RGB").save(out("docs/images/brand/sara-hero.webp"), format="WEBP", quality=90, method=6)
social = lockup(1280, 640, 250, 128, 29, 17).convert("RGB")
social.save(out("docs/social-preview.png"), format="PNG", optimize=True)
social.save(out("docs/images/brand/sara-social-preview.jpg"), format="JPEG", quality=90, optimize=True)

print(f"trace match {iou:.4f}; {len(written)} files written:")
for f in written:
    print("  " + f)
