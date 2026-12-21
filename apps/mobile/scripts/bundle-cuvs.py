"""Build the native chapter index and check the actual exported Android/iOS assets."""
import gzip
import json
import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

MOBILE = Path(__file__).resolve().parents[1]
WEB = MOBILE.parent / "web"
CORPUS = WEB / "public/corpus"
TARGET = MOBILE / "assets/cuvs-v1.db"
STUDY = WEB / "public/study"
STUDY_DB = MOBILE / "assets/study-v2.db"


def chapters():
    with gzip.open(CORPUS / "cuvs-v1.pack", "rt", encoding="utf8") as src:
        books = json.load(src)
    counts = json.loads((WEB / "src/lib/cuvs-counts.json").read_text())
    if len(books) != 66 or [[len(c) for c in b] for b in books] != counts:
        raise ValueError("Unexpected book or verse counts in CUVS")
    for book, chapters in enumerate(books):
        for chapter, verses in enumerate(chapters, 1):
            yield book, chapter, json.dumps(verses, ensure_ascii=False, separators=(",", ":"))


def build():
    TARGET.parent.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=TARGET.parent) as tmp:
        path = Path(tmp) / TARGET.name
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("CREATE TABLE chapters (book INTEGER, chapter INTEGER, verses TEXT NOT NULL,"
                       " PRIMARY KEY(book, chapter)) WITHOUT ROWID")
            db.executemany("INSERT INTO chapters VALUES (?, ?, ?)", chapters())
            db.execute("CREATE TABLE attribution (notice TEXT)")
            db.execute("INSERT INTO attribution VALUES (?)",
                       ((CORPUS / "NOTICE.txt").read_text(encoding="utf8"),))
        if not TARGET.exists() or TARGET.read_bytes() != path.read_bytes():
            path.replace(TARGET)


def study_rows():
    with gzip.open(STUDY / "openbible-v1.pack", "rt", encoding="utf8") as src:
        links = json.load(src)
    sources = {"links": links, "words": {}, "comments": {}}
    for part in ("nt", "ot"):
        path = STUDY / f"{part}-verse-strongs.json"
        sources["words"].update(json.loads(path.read_text(encoding="utf8")))
    sources["lexicon"] = json.loads((STUDY / "strongs.json").read_text(encoding="utf8"))
    for path in sorted((STUDY / "mhcc-zh").glob("*/*.json")):
        chapter = json.loads(path.read_text(encoding="utf8"))
        sources["comments"][f"{chapter['book']}.{chapter['chapter']}"] = chapter
    for path in sorted(STUDY.glob("aquifer-*.pack")):
        with gzip.open(path, "rt", encoding="utf8") as stream:
            for key, item in json.load(stream).items():
                yield "aquifer", key, json.dumps(item, ensure_ascii=False, separators=(",", ":"))
    for kind, entries in sources.items():
        for key, item in entries.items():
            yield kind, key, json.dumps(item, ensure_ascii=False, separators=(",", ":"))


def build_study():
    # Separate file so updating study material never replaces an installed Bible.
    with TemporaryDirectory(dir=STUDY_DB.parent) as tmp:
        path = Path(tmp) / STUDY_DB.name
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("CREATE TABLE study (kind TEXT, id TEXT, payload TEXT NOT NULL,"
                       " PRIMARY KEY(kind, id)) WITHOUT ROWID")
            db.executemany("INSERT INTO study VALUES (?, ?, ?)", study_rows())
            db.execute("CREATE TABLE attribution (notice TEXT)")
            db.execute("INSERT INTO attribution VALUES (?)",
                       ((STUDY / "NOTICE.txt").read_text(encoding="utf8"),))
        if not STUDY_DB.exists() or STUDY_DB.read_bytes() != path.read_bytes():
            path.replace(STUDY_DB)


def check_export(dist):
    platforms = json.loads((dist / "metadata.json").read_text())["fileMetadata"]
    expected = list(chapters())
    study = sorted(study_rows())
    for os in ("android", "ios"):
        paths = [dist / a["path"] for a in platforms[os]["assets"] if a["ext"] == "db"]
        asset = next(p for p in paths if p.read_bytes() == TARGET.read_bytes())
        with closing(sqlite3.connect(asset.as_uri() + "?mode=ro", uri=True)) as db:
            rows = db.execute("SELECT book, chapter, verses FROM chapters ORDER BY book, chapter")
            if len(expected) != 1189 or list(rows) != expected:
                raise ValueError(f"Incomplete {os} corpus")
            print(f"{os}: verified all {len(expected)} chapters")
        study_asset = next(p for p in paths if p.read_bytes() == STUDY_DB.read_bytes())
        with closing(sqlite3.connect(study_asset.as_uri() + "?mode=ro", uri=True)) as db:
            rows = db.execute("SELECT kind, id, payload FROM study ORDER BY kind, id")
            if not study or list(rows) != study:
                raise ValueError(f"Incomplete {os} study index")
            print(f"{os}: verified {len(study)} study records")


if __name__ == "__main__":
    if len(sys.argv) == 1:
        build()
        build_study()
    else:
        check_export(Path(sys.argv[1]).resolve())
