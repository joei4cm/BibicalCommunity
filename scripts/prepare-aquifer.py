"""Rebuild the CC BY-SA Chinese reading packs. Maintainer tool only.
Install opencc==1.1.9, then pass a source cache directory on the command line.
See apps/web/public/study/NOTICE.txt for attribution and adaptation details.
"""
import concurrent.futures
import gzip
import hashlib
import html
import json
import re
import subprocess
import sys
from pathlib import Path

from opencc import OpenCC

WEB = Path(__file__).resolve().parents[1] / "apps/web"
OUT = WEB / "public/study"
COUNTS = json.loads((WEB / "src/lib/cuvs-counts.json").read_text())
SOURCES = {
    # repository, pinned upstream commit, zht/json file count, expected articles
    "notes": ("AquiferOpenStudyNotes", "ca9c0ae60caf923e1ff403b837bd9565c470f19d", 66, 16923),
    "intro": ("AquiferOpenStudyNotesBookIntros", "92529c72615dca661479c7b2b8696640010e0d95", 66, 66),
    "theme": ("AquiferOpenStudyNotesThemes", "93f27ed7ff1eb013509e0a64cde15299c4a123b5", 117, 299),
    "profile": ("AquiferOpenStudyNotesProfiles", "9f67cde62dba008588ed8329efa9353e3b0aada4", 45, 124),
    "dictionary": ("AquiferOpenBibleDictionary", "d9768f2e942796c9083c80a764b0140536c8dafc", 231, 1263),
}
SHA256 = {
    "AquiferOpenStudyNotes": "5f407319d79b0387b09278f8580368b63288622d18dad8df39c1ed606eccb6a3",
    "AquiferOpenStudyNotesBookIntros": "65c8fa3af054f426df103a04951e03b6cfd8b0e19e593557fd30a56c420e584c",
    "AquiferOpenStudyNotesThemes": "6bc0a2f4bb64f7befe42b93f09f62806c5a492c4fd5abfae2b2b36639d469a25",
    "AquiferOpenStudyNotesProfiles": "a7c4666801ec99ba16003ec817ba8e27974bf4a870b7f914801f9db7bb79aeff",
    "AquiferOpenBibleDictionary": "2aa2ff5a8bd7e497f08834777a980934f1104b9fd97dbd018ab107c80faf36d6",
}
CONVERT = OpenCC("t2s").convert


def download(pair):
    url, path = pair
    if not path.exists():
        tmp = path.with_suffix(".tmp")
        subprocess.run(["curl", "-fsSL", "--retry", "3", "--max-time", "60", url,
                        "-o", str(tmp)], check=True)
        tmp.replace(path)


def source(cache, kind):
    repo, revision, count, total = SOURCES[kind]
    folder = cache / repo
    folder.mkdir(parents=True, exist_ok=True)
    digits = 2 if count == 66 else 3
    files = [folder / f"{i:0{digits}d}.content.json" for i in range(1, count + 1)]
    base = f"https://raw.githubusercontent.com/BibleAquifer/{repo}/{revision}/zht/json/"
    with concurrent.futures.ThreadPoolExecutor(5) as pool:
        list(pool.map(download, [(base + p.name, p) for p in files]))
    digest = hashlib.sha256()
    rows = []
    for path in files:
        data = path.read_bytes()
        digest.update(data)
        rows.extend(json.loads(data))
    if digest.hexdigest() != SHA256[repo]:
        raise ValueError(f"Source digest mismatch for {repo}")
    if len(rows) != total or any(r["language"] != "zht" or r["media_type"] != "Text" for r in rows):
        raise ValueError(repo)
    return rows


def valid(code):
    b, c, v = int(code[:2]), int(code[2:5]), int(code[5:])
    return 1 <= b <= 66 and 1 <= c <= len(COUNTS[b-1]) and 1 <= v <= COUNTS[b-1][c-1]


def article(row):
    raw = row["content"]
    # Convert to inert text only. Keep headings, lists and paragraph breaks.
    text = re.sub(r"<h[1-6][^>]*>", "\n# ", raw)
    text = re.sub(r"<li[^>]*>", "\n• ", text)
    text = re.sub(r"</(?:td|th)>", "  ", text)
    text = re.sub(r"</(?:h[1-6]|p|tr|li)>|<br\s*/?>", "\n", text)
    text = html.unescape(re.sub("<[^>]+>", "", text)).replace("\u200b", "")
    # Stray backspaces split words in some original Chinese records and
    # make exports to XML-based readers invalid.
    text = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", "", text)
    text = "\n".join(line.strip() for line in text.splitlines() if line.strip())
    if row["content_id"] == "574047":
        text = text.replace("死百奇蹟", "死人奇蹟").replace("死百奇迹", "死人奇迹")
    if not text:
        raise ValueError(row["content_id"])
    links = re.findall(r'data-start-ref="([0-9]{8})"', raw)
    return {"id": row["content_id"], "title": CONVERT(row["title"].strip()).replace("30:title", "30:标题"),
            "text": CONVERT(text), "refs": list(dict.fromkeys(int(x) for x in links if valid(x)))[:6]}


def pack(name, data):
    raw = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode()
    with (OUT / f"aquifer-{name}.pack").open("wb") as target:
        with gzip.GzipFile(filename="", fileobj=target, mode="wb", mtime=0) as out:
            out.write(raw)


def prepare(cache):
    books = {b: [] for b in range(1, 67)}
    for row in source(cache, "notes"):
        key = row["index_reference"]
        start, end = key[:8], key[-8:]
        # The upstream chapter sentinel means the end of a psalm, except
        # for Psalm 142:7, whose heading and text explicitly address verse 7.
        if key == "19142001-19142999":
            start = end = "19142007"
        # The paired heading for 142:1 is indexed as 142:7 upstream.
        if row["content_id"] == "774126":
            start = end = "19142001"
        if row["content_id"] == "313705":  # Deut 13:12,13
            start = "05013012"
        if end.endswith("999"):
            end = end[:5] + f"{COUNTS[int(end[:2])-1][int(end[2:5])-1]:03d}"
        if not (start[:2] == end[:2] and start <= end and valid(start) and valid(end)):
            raise ValueError(key)
        book = int(start[:2])
        books[book].append(dict(article(row), start=int(start[2:]), end=int(end[2:])))
    for b in range(1, 67, 6):
        pack(f"books-{b}", {f"book-{i}": books[i] for i in range(b, b+6)})

    index, articles = [], {}
    for kind in ("intro", "theme", "profile", "dictionary"):
        for row in source(cache, kind):
            item = article(row)
            part = "articles-" + str(len(index) // 120)
            entry = {"kind": kind, "title": item["title"], "original": row["title"],
                     "id": item["id"], "part": part}
            if kind == "intro":
                entry["book"] = int(row["index_reference"][:2])
            index.append(entry)
            articles.setdefault(part, {})[item["id"]] = item
    if len(set(x["id"] for x in index)) != len(index):
        raise ValueError("duplicate id")
    for part, chunk in articles.items():
        pack(part, chunk)
    pack("index", {"index": index})


if __name__ == "__main__":
    prepare(Path(sys.argv[1]))
