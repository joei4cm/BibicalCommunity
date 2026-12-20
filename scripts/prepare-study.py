"""Create the offline verse index from the attributed OpenBible TSV, without network access."""
import gzip
import hashlib
import json
import sys
from collections import defaultdict
from pathlib import Path

WEB = Path(__file__).resolve().parents[1] / "apps/web"
BOOKS = """Gen Exod Lev Num Deut Josh Judg Ruth 1Sam 2Sam 1Kgs 2Kgs 1Chr 2Chr Ezra Neh Esth
Job Ps Prov Eccl Song Isa Jer Lam Ezek Dan Hos Joel Amos Obad Jonah Mic Nah Hab Zeph Hag Zech Mal
Matt Mark Luke John Acts Rom 1Cor 2Cor Gal Eph Phil Col 1Thess 2Thess 1Tim 2Tim Titus Phlm Heb
Jas 1Pet 2Pet 1John 2John 3John Jude Rev""".split()
COUNTS = json.loads((WEB / "src/lib/cuvs-counts.json").read_text())
SOURCE_SHA256 = "cc4f1266eb682d50665604b0b10133196e5a97b9b5f7c1f6680d7b41f6fde68a"


def build(path):
    source = path.read_bytes()
    if hashlib.sha256(source).hexdigest() != SOURCE_SHA256:
        raise ValueError("Unexpected OpenBible TSV, see study/NOTICE.txt for source")
    valid = {f"{book}.{c}.{v}" for book, chapters in zip(BOOKS, COUNTS)
             for c, count in enumerate(chapters, 1) for v in range(1, count + 1)}
    scores = defaultdict(dict)
    for line in source.decode().splitlines()[1:]:
        start, target, votes = line.split("\t")
        # Link to the first verse of a cited range, never to a nonexistent location.
        target = target.split("-")[0]
        if start in valid and target in valid and start != target and int(votes) > 0:
            scores[start][target] = max(int(votes), scores[start].get(target, 0))
    index = {key: sorted(group, key=group.get, reverse=True)[:5] for key, group in scores.items()}
    payload = json.dumps(index, separators=(",", ":"), sort_keys=True).encode()
    dest = WEB / "public/study/openbible-v1.pack"
    dest.write_bytes(gzip.compress(payload, mtime=0))
    print(len(index), "verses,", sum(map(len, index.values())), "links,", dest.stat().st_size, "bytes")


if __name__ == "__main__":
    build(Path(sys.argv[1]))
