#!/usr/bin/env python3
"""One-off: regenerate the Material Symbols subset INCLUDING the new
notification-feed icons (done_all, delete, notifications, biotech, …).
Safe variant of scripts/subset_icons_font.py — keeps the full source font.

Source: public/assets/fonts/material-symbols-outlined.woff2 (full variable font)
Output: public/assets/fonts/material-symbols-subset.woff2
"""
import glob, re, subprocess, os

ROOT = "/home/z/my-project/risheh"
SRC_FONT = f"{ROOT}/public/assets/fonts/material-symbols-outlined.woff2"
OUT = f"{ROOT}/public/assets/fonts/material-symbols-subset.woff2"

# ---- 1. collect candidate icon names from source ----
names = set()
for f in glob.glob(f"{ROOT}/src/**/*.ts*", recursive=True):
    txt = open(f, encoding="utf-8").read()
    names.update(re.findall(r'name="([a-z_0-9]+)"', txt))
    names.update(re.findall(r'name: "([a-z_0-9]+)"', txt))
    names.update(re.findall(r': "([a-z_0-9]+)"', txt))
names.discard("")
# runtime-toggled variants + DB-driven notification icons (stored in rows,
# never visible as name="…" literals)
names.update({
    "star", "favorite", "favorite_border",
    "notifications", "notifications_off", "done_all", "check", "delete",
    "expand_less", "expand_more", "person_add", "chat", "rate_review",
    "receipt_long", "shopping_bag", "local_shipping", "brush", "biotech",
    "account_balance", "account_balance_wallet", "workspace_premium",
    "error_outline", "info", "sell", "support_agent",
})
names = sorted(n for n in names if re.fullmatch(r"[a-z_0-9]+", n))
print(f"{len(names)} candidate icon names")

# ---- 2. subset (ligatures + fill axis + digits/latin kept) ----
text = "".join(sorted(set("".join(names)))) + "0123456789"
subprocess.run(
    [
        "pyftsubset", SRC_FONT,
        f"--output-file={OUT}",
        f"--text={text}",
        "--layout-features=liga,rvrn",
        "--flavor=woff2",
        "--unicodes=U+0020-007E",
        "--no-hinting",
        "--desubroutinize",
    ],
    check=True,
)
old, new = os.path.getsize(SRC_FONT), os.path.getsize(OUT)
print(f"subset: {old/1048576:.1f} MB -> {new/1024:.0f} KB ({100-100*new/old:.0f}% smaller)")

# ---- 3. verify the critical ligatures really exist in the subset ----
from fontTools.ttLib import TTFont
font = TTFont(OUT)
gsub = font["GSUB"].table
ligs = set()
for lookup in gsub.LookupList.Lookup:
    for st in lookup.SubTable:
        if hasattr(st, "ligatures"):
            for lig in st.ligatures:
                ligs.add(lig.Ligature)
missing = [n for n in names if n not in ligs]
print(f"ligatures in subset: {len(ligs)}")
print("missing:", missing[:20] if missing else "NONE — all icons covered")
