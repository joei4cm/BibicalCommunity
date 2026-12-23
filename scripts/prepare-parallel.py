"""Rebuild the offline Chinese comparison. Python 3.10+, no app runtime downloads."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from xml.etree import ElementTree
import csv
import gzip
import hashlib
import json
import re
import subprocess
import sys

WEB = Path(__file__).resolve().parents[1] / "apps/web"
COUNTS = json.loads((WEB / "src/lib/cuvs-counts.json").read_text())
CODES = """GEN EXO LEV NUM DEU JOS JDG RUT 1SA 2SA 1KI 2KI 1CH 2CH EZR NEH EST JOB PSA PRO
ECC SNG ISA JER LAM EZK DAN HOS JOL AMO OBA JON MIC NAM HAB ZEP HAG ZEC MAL MAT MRK LUK
JHN ACT ROM 1CO 2CO GAL EPH PHP COL 1TH 2TH 1TI 2TI TIT PHM HEB JAS 1PE 2PE 1JN 2JN 3JN
JUD REV""".split()
CCB = "BiblicaOpenChineseContemporary2023Simplified/9ff83f2c189f6c585428ec1bd70f1e057f47b2e4/zhs/usx/"
UW = "UWTranslationNotes/c4cd0fa16203a86dd552fe72a4b08747cff73164/eng/json/"


def download(pair):
    remote, path = pair
    if not path.exists():
        tmp = path.with_suffix(".tmp")
        subprocess.run(["curl", "-fsSL", "--retry", "3", "--max-time", "90",
                        "https://raw.githubusercontent.com/BibleAquifer/" + remote, "-o", tmp], check=True)
        tmp.replace(path)
    return path


def digest(paths, expected):
    sha = hashlib.sha256()
    for path in paths:
        sha.update(path.read_bytes())
    if sha.hexdigest() != expected:
        raise ValueError("Unexpected content: " + str(paths[0]))


def parse(path, b):
    root = ElementTree.parse(path)
    assert root.find("book").get("code") == CODES[b-1]
    chapters = [[] for _ in COUNTS[b-1]]
    notes = []
    # Index the explicit footnote reference, not the preceding verse milestone.
    for i, note in enumerate(root.iter("note"), 1):
        text = " ".join("".join(note.itertext()).split())
        match = re.fullmatch(r"(\d+):(\d+)(?:[‑、-](\d+))?\s+(.+)", text)
        ch, start, end, body = match.groups()
        if start == "0":  # independent Psalm headings, not verse 1
            assert b == 19 and ch in ("9", "88")
            continue
        assert 1 <= int(start) <= int(end or start) <= COUNTS[b-1][int(ch)-1], (b,text)
        notes.append(dict(start=int(ch)*1000+int(start), end=int(ch)*1000+int(end or start),
                          text=body, id=f"ccb-{b}-{i}"))

    verse = None
    pieces = []

    def add(text):
        if text and verse:
            pieces.append(text.strip())

    def visit(node):
        nonlocal verse
        if node.tag == "note":
            return
        if node.tag == "verse":
            if "sid" in node.attrib:
                assert not verse
                verse = node.get("sid")
            else:
                assert verse and verse == node.get("eid")
                c, span = verse.split()[1].split(":")
                nums = span.split("-")
                chapters[int(c)-1].append([int(nums[0]), int(nums[-1]), "".join(pieces)])
                pieces.clear()
                verse = None
            return
        add(node.text)
        for child in node:
            visit(child)
            add(child.tail)

    for para in root.findall("para"):
        if para.get("style") in ("p", "q1", "q2", "li1", "m", "pr"):
            visit(para)
    assert not verse
    for ch, rows in enumerate(chapters, 1):
        rows.sort()  # Isaiah 38:21–22 appears after v6 in the source.
        assert [v for a, z, _ in rows for v in range(a, z+1)] == list(range(1, COUNTS[b-1][ch-1]+1)), (b, ch)
    return dict(chapters=chapters, notes=notes)


def main(cache):
    (cache / "usx").mkdir(parents=True, exist_ok=True)
    filenames = [f"{i:02}{code}BOCCB2023S.usx" for i, code in enumerate(CODES, 1)]
    with Path(__file__).with_name("uw-selections.tsv").open(encoding="utf8") as stream:
        selections = list(csv.DictReader(stream, delimiter="\t"))
    books = sorted({int(row["reference"][:2]) for row in selections})
    with ThreadPoolExecutor(5) as pool:
        usx = list(pool.map(download, [(CCB + name, cache / "usx" / name) for name in filenames]))
        sources = list(pool.map(download, [(UW + f"{n:02}.content.json", cache / f"eng{n}") for n in books]))
    digest(usx, "97e2bfd3002f0b5624b62eef05c12b3f4aa08679306c0651f26e94d3a3a70164")
    digest(sources, "58001e12856ea29da06f86ab9bd59083754f90279849a8a50cd1ab7fbed7cb77")
    corpus = [parse(path, b) for b, path in enumerate(usx, 1)]
    ids = {item["content_id"]: item["index_reference"] for path in sources for item in json.loads(path.read_bytes())}
    for row in selections:
        ref = row["reference"]
        b, cv = int(ref[:2]), int(ref[2:])
        assert ids[row["content_id"]] == ref and 0 < cv % 1000 <= COUNTS[b-1][cv//1000-1]
        corpus[b-1]["notes"].append(dict(start=cv, end=cv, text=row["zh-Hans"], id=row["content_id"]))
    for b, data in enumerate(corpus, 1):
        data["notes"].sort(key=lambda n: n["start"])
        # Only read existing Chinese translation chapters on an explicit book search.
        with gzip.open(WEB / f"public/study/aquifer-lens-book-{b}.pack") as src:
            lens = json.load(src)
        data["translated"] = [c for c in range(1, len(data["chapters"])+1)
                              if any(n["kind"] == "note" for n in lens[f"lens-{b}-{c}"]["notes"])]
        key = "parallel-" + str(b)
        payload = json.dumps({key: data}, ensure_ascii=False, separators=(",", ":"))
        (WEB / f"public/study/aquifer-{key}.pack").write_bytes(gzip.compress(payload.encode(), 9, mtime=0))
    print(len(selections), len(books), sum(len(x["notes"]) for x in corpus))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
