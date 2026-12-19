"""Generate the optional public-domain Chinese Union fallback from scrollmapper ChiUn.
Usage after installing opencc-python-reimplemented: python scripts/prepare-cuvs.py ChiUn.json
"""
import gzip
import json
import sys
from pathlib import Path

from opencc import OpenCC

source = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
assert source["translation"].startswith("ChiUn:")
assert len(source["books"]) == 66
cc = OpenCC("t2s")
books = []
for book in source["books"]:
    chapters = []
    for chapter in book["chapters"]:
        assert chapter["chapter"] == len(chapters) + 1
        verses = []
        for item in chapter["verses"]:
            assert item["verse"] == len(verses) + 1
            line = cc.convert(item["text"]).replace(" ", "").strip()
            verses.append("" if line in ("并入上节", "併入上节") else line)
        chapters.append(verses)
    books.append(chapters)

# In this CrossWire edition John 7:53 is attached to the first line of 8:1.
john = books[42]
assert not john[6][52] and john[7][0].startswith("于是各人都回家去了；")
john[6][52], john[7][0] = john[7][0].split("；", 1)
john[6][52] += "。"
assert sum(map(len,books)) == 1189
target = Path(__file__).resolve().parents[1] / "apps/web/public/corpus/cuvs-v1.pack"
target.parent.mkdir(parents=True, exist_ok=True)
counts = [[len(chapter) for chapter in book] for book in books]
(target.parents[2] / "src/lib/cuvs-counts.json").write_text(json.dumps(counts,separators=(",",":"))+"\n")
target.write_bytes(gzip.compress(json.dumps(books,ensure_ascii=False,separators=(",",":")).encode(),mtime=0))
