#!/usr/bin/env python3
"""Savvy Salli share cards.

Makes the pictures and small pages that Facebook (and texts, email, etc.) show
when someone shares a savvysalli.com link:

  img/share.jpg            the site-wide card (Salli logo + tagline)
  s/<slug>/index.html      a share page for each public sale, with its own preview tags
  s/<slug>/card.jpg        that sale's card: name, pickup date, cause, photo collage

It reads only public information (live, paused and closed sales) with the site's
public key, the same data any visitor can see. Run it from the repository root:

  python3 scripts/make_cards.py           # site card + every sale
  python3 scripts/make_cards.py --site    # site card only
"""
import hashlib, html, io, json, os, re, shutil, sys, urllib.request
from datetime import date
from PIL import Image, ImageDraw, ImageFont, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = "https://www.savvysalli.com"
W, H = 1200, 630
CREAM, PAPER, INK, SOFT = (246, 240, 225), (255, 249, 236), (59, 50, 38), (92, 81, 64)
SAGE, TERRA, MUSTARD, MUSTARD_INK, LINE = (78, 98, 41), (180, 83, 42), (242, 217, 140), (90, 67, 16), (228, 217, 189)
FONT_URL = "https://raw.githubusercontent.com/google/fonts/main/ofl/fredoka/Fredoka%5Bwdth,wght%5D.ttf"


def config():
    """The Supabase address and public key, read from the site's own config.js."""
    txt = open(os.path.join(ROOT, "js", "config.js"), encoding="utf-8").read()
    url = re.search(r"url:\s*['\"]([^'\"]+)", txt).group(1)
    key = re.search(r"key:\s*['\"]([^'\"]+)", txt).group(1)
    return url.rstrip("/"), key


def font_file():
    path = os.path.join(ROOT, ".cache", "Fredoka.ttf")
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with urllib.request.urlopen(FONT_URL, timeout=60) as r, open(path, "wb") as f:
            f.write(r.read())
    return path


def font(size, weight=600):
    f = ImageFont.truetype(font_file(), size)
    try:
        f.set_variation_by_axes([weight, 100])  # weight, width
    except Exception:
        pass
    return f


def wrap(draw, text, fnt, width, max_lines):
    words, lines, line = text.split(), [], ""
    for w in words:
        test = (line + " " + w).strip()
        if draw.textlength(test, font=fnt) <= width:
            line = test
        else:
            if line:
                lines.append(line)
            line = w
    if line:
        lines.append(line)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        while draw.textlength(lines[-1] + "…", font=fnt) > width and " " in lines[-1]:
            lines[-1] = lines[-1].rsplit(" ", 1)[0]
        lines[-1] += "…"
    return lines


def rounded(img, radius):
    mask = Image.new("L", (img.width * 3, img.height * 3), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, mask.width - 1, mask.height - 1), radius * 3, fill=255)
    return mask.resize(img.size, Image.LANCZOS)


def logo(size):
    """The Salli badge, cut to its circle (paste it with logo_mask)."""
    src = Image.open(os.path.join(ROOT, "img", "icon-512.png")).convert("RGB")
    return src.resize((size, size), Image.LANCZOS)


def logo_mask(size):
    m = Image.new("L", (size * 3, size * 3), 0)
    inset = int(size * 3 * 0.035)
    ImageDraw.Draw(m).ellipse((inset, inset, size * 3 - inset, size * 3 - inset), fill=255)
    return m.resize((size, size), Image.LANCZOS)


def fit(draw, text, size, weight, width):
    """The biggest font, up to size, that fits text on one line."""
    while size > 18 and draw.textlength(text, font=font(size, weight)) > width:
        size -= 2
    return font(size, weight)


def save_jpg(img, path):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.convert("RGB").save(path, "JPEG", quality=86, optimize=False, progressive=True)


def site_card():
    img = Image.new("RGB", (W, H), CREAM)
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((28, 28, W - 28, H - 28), 36, fill=PAPER, outline=LINE, width=3)
    img.paste(logo(400), (80, 115), logo_mask(400))
    x, room = 530, W - 70 - 530
    d.text((x, 140), "Savvy Salli", font=fit(d, "Savvy Salli", 92, 600, room), fill=SAGE)
    d.text((x, 250), "Yard sales that give back", font=fit(d, "Yard sales that give back", 50, 600, room), fill=TERRA)
    for i, line in enumerate(["Declutter with Salli.", "Help a local cause."]):
        d.text((x, 335 + i * 52), line, font=font(40, 500), fill=INK)
    d.text((x, 472), "www.savvysalli.com", font=font(32, 600), fill=SOFT)
    save_jpg(img, os.path.join(ROOT, "img", "share.jpg"))


def fmt_date(iso):
    y, m, dd = map(int, iso.split("-"))
    return date(y, m, dd).strftime("%a, %b ") + str(dd)


def fetch_photo(url):
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return Image.open(io.BytesIO(r.read())).convert("RGB")
    except Exception as e:
        print("  photo skipped:", url, e)
        return None


def photo_url(base, path):
    if not path:
        return None
    if path.startswith("/"):
        return SITE + path if not os.path.exists(os.path.join(ROOT, path.lstrip("/"))) else "file://" + os.path.join(ROOT, path.lstrip("/"))
    if path.startswith("http"):
        return path
    return f"{base}/storage/v1/object/public/item-photos/{path}"


def open_photo(url):
    if url.startswith("file://"):
        try:
            return Image.open(url[7:]).convert("RGB")
        except Exception:
            return None
    return fetch_photo(url)


def sale_card(sale, photos, out):
    img = Image.new("RGB", (W, H), CREAM)
    d = ImageDraw.Draw(img)
    # left: words
    d.rounded_rectangle((28, 28, 640, H - 28), 34, fill=PAPER, outline=LINE, width=3)
    pill_font = font(24, 700)
    label = "YARD SALE FOR A CAUSE"
    pw = d.textlength(label, font=pill_font) + 36
    d.rounded_rectangle((64, 64, 64 + pw, 108), 22, fill=MUSTARD)
    d.text((82, 72), label, font=pill_font, fill=MUSTARD_INK)
    pill_font = pill_font
    for size, most in ((62, 2), (52, 3), (44, 3)):
        tf = font(size, 600)
        lines = wrap(d, sale["title"], tf, 540, most)
        if not lines[-1].endswith("…") or size == 44:
            break
    y = 132
    for line in lines:
        d.text((64, y), line, font=tf, fill=INK)
        y += int(size * 1.14)
    y += 12
    pick = f"Pickup {fmt_date(sale['pickup_date'])} · {sale.get('town') or ''}".strip(" ·")
    d.text((64, y), pick, font=fit(d, pick, 34, 500, 540), fill=SOFT)
    y += 50
    cause = (sale.get("causes") or {}).get("name") or "a local cause"
    give = f"{sale['give_pct']}% to {cause}"
    cf = fit(d, give, 36, 600, 540)
    d.text((64, y), give, font=cf, fill=TERRA)
    img.paste(logo(84), (60, H - 140), logo_mask(84))
    d.text((160, H - 118), "www.savvysalli.com", font=font(30, 600), fill=SAGE)
    # right: photo collage (or Salli, when there are no photos yet)
    box = (664, 28, W - 28, H - 28)
    bw, bh = box[2] - box[0], box[3] - box[1]
    pics = [p for p in photos if p is not None][:4]
    if not pics:
        panel = Image.new("RGB", (bw, bh), PAPER)
        panel.paste(logo(380), ((bw - 380) // 2, (bh - 380) // 2), logo_mask(380))
        img.paste(panel, box[:2], rounded(panel, 34))
    else:
        gap = 12
        cells = {1: [(0, 0, 1, 1)], 2: [(0, 0, .5, 1), (.5, 0, 1, 1)], 3: [(0, 0, .5, 1), (.5, 0, 1, .5), (.5, .5, 1, 1)],
                 4: [(0, 0, .5, .5), (.5, 0, 1, .5), (0, .5, .5, 1), (.5, .5, 1, 1)]}[len(pics)]
        for pic, (a, b, c, e) in zip(pics, cells):
            x0 = box[0] + int(a * bw) + (gap // 2 if a else 0)
            y0 = box[1] + int(b * bh) + (gap // 2 if b else 0)
            x1 = box[0] + int(c * bw) - (gap // 2 if c < 1 else 0)
            y1 = box[1] + int(e * bh) - (gap // 2 if e < 1 else 0)
            tile = ImageOps.fit(ImageOps.exif_transpose(pic), (x1 - x0, y1 - y0), Image.LANCZOS)
            img.paste(tile, (x0, y0), rounded(tile, 26))
    save_jpg(img, out)


def share_page(sale, version):
    slug = sale["slug"]
    cause = (sale.get("causes") or {}).get("name") or "a local cause"
    title = f"{sale['title']} · Savvy Salli yard sale"
    desc = (f"Shop online, pick up {fmt_date(sale['pickup_date'])} in {sale.get('town') or 'town'}. "
            f"{sale['give_pct']}% goes to {cause}.")
    target = f"/sale/?s={slug}"
    e = html.escape
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta name="description" content="{e(desc)}">
<link rel="canonical" href="{SITE}/s/{e(slug)}/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Savvy Salli">
<meta property="og:url" content="{SITE}/s/{e(slug)}/">
<meta property="og:title" content="{e(title)}">
<meta property="og:description" content="{e(desc)}">
<meta property="og:image" content="{SITE}/s/{e(slug)}/card.jpg?v={version}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="{e(sale['title'])}: a yard sale for {e(cause)}">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/img/favicon-48.png">
<script>location.replace({json.dumps(target)});</script>
</head>
<body style="font-family:system-ui,sans-serif;background:#F6F0E1;color:#3B3226;text-align:center;padding:48px 16px">
<p>Taking you to <a href="{e(target)}">{e(sale['title'])}</a>…</p>
</body>
</html>
"""


def sales():
    base, key = config()
    q = ("select=slug,title,town,kind,pickup_date,give_pct,status,causes(name),"
         "items(photo_path,status,sort,created_at)&status=in.(live,paused,closed)&order=pickup_date")
    req = urllib.request.Request(f"{base}/rest/v1/sales?{q}", headers={"apikey": key, "Authorization": f"Bearer {key}"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return base, json.load(r)


def main():
    site_card()
    print("site card: img/share.jpg")
    if "--site" in sys.argv:
        return
    base, rows = sales()
    keep = set()
    for s in rows:
        slug = s["slug"]
        if not re.fullmatch(r"[a-z0-9-]+", slug or ""):
            continue
        keep.add(slug)
        items = sorted([i for i in (s.get("items") or []) if i.get("photo_path") and i.get("status") != "hidden"],
                       key=lambda i: (i.get("sort") or 0, i.get("created_at") or ""))
        # available items first, so the card shows what's still for sale
        items = [i for i in items if i["status"] == "available"] + [i for i in items if i["status"] != "available"]
        chosen = [i["photo_path"] for i in items[:4]]
        sig = hashlib.sha1(json.dumps([s["title"], s["pickup_date"], s.get("town"), s["give_pct"],
                                       (s.get("causes") or {}).get("name"), chosen, 3]).encode()).hexdigest()[:10]
        folder = os.path.join(ROOT, "s", slug)
        meta = os.path.join(folder, "card.json")
        if os.path.exists(meta) and json.load(open(meta)).get("sig") == sig:
            continue
        photos = [open_photo(photo_url(base, p)) for p in chosen]
        sale_card(s, photos, os.path.join(folder, "card.jpg"))
        open(os.path.join(folder, "index.html"), "w", encoding="utf-8").write(share_page(s, sig))
        json.dump({"sig": sig, "slug": slug}, open(meta, "w"))
        print("sale card:", slug)
    # remove share pages for sales that are no longer public (drafts, deleted)
    sdir = os.path.join(ROOT, "s")
    if os.path.isdir(sdir):
        for name in os.listdir(sdir):
            if name not in keep and os.path.isdir(os.path.join(sdir, name)):
                shutil.rmtree(os.path.join(sdir, name))
                print("removed:", name)


if __name__ == "__main__":
    main()
