"""Build local Chinese UI fonts from the Glow Sans SC Normal 0.93 OTFs."""

import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

sources = ["src/web/locale.ts", "src/web/locales/messages.ts"]
text = "".join(Path(name).read_text(encoding="utf-8") for name in sources)
chars = set(re.findall(r"[\u3000-\u9fff\uff00-\uffef]", text))

for weight in ("Medium", "Heavy"):
    source = Path(sys.argv[1]) / f"GlowSansSC-Normal-{weight}.otf"
    output = Path(f"public/fonts/glow-{weight.lower()}.woff2")
    subset.main([
        str(source), "--text=" + "".join(sorted(chars)), "--flavor=woff2",
        "--no-hinting", "--layout-features=", "--name-IDs=0,1,2,3,4,5,6,8,9,11,12,13,14",
        "--output-file=" + str(output),
    ])
    with TTFont(output) as font:
        missing = chars.difference(map(chr, font.getBestCmap()))
        if missing:
            raise ValueError(f"{source} missing glyphs: {sorted(missing)}")
    print(f"{output}: {len(chars)} characters")
