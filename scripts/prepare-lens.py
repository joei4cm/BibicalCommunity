"""Build Chinese study and semantic lexicon shards. See docs/reading.md.
Run with opencc==1.1.9 and a cache directory. No network at app runtime.
"""
import concurrent.futures
import hashlib
import html
import json
import re
import subprocess
import sys
from collections import defaultdict
from pathlib import Path
import runpy

base = runpy.run_path(str(Path(__file__).with_name("prepare-aquifer.py")))
OUT, COUNTS, pack, convert, valid = (base[k] for k in ("OUT", "COUNTS", "pack", "CONVERT", "valid"))
# Git revision, language, file numbers, SHA256 of the concatenated JSON files in filename order.
sources = {
    "UWTranslationWords": ("b3b46832b7185327134c573dcbbd1123ac101df5", "zhs",
        range(1, 243),
        "4508a453fbec7a9b7ba0fe348a921010ec6765438b1272345a2d29e0a291a713"),
    "BiblicaStudyNotesKeyTerms": ("0252088a77d59ba116acbc163401e36173cfad04", "zht",
        range(1, 160),
        "2869cc94ea7e8a754f7163d8b46d5d0db452f6ca6ab8e12d6169a645904aa310"),
    "UWTranslationNotes": ("c4cd0fa16203a86dd552fe72a4b08747cff73164", "zht",
        [1, 2, 6, 7, 8, 15, 16, 17, 18, 22, 29, 31, 32, 34, 37, 39, 40, 41, 42, 43, 44, 47, 51, 54, 56, 62, 63, 64],
        "c2231bb79b03a64bf2985cc278909e1de3f59d75cd6daf52d86e7d6bd7c791a4"),
    "UWTranslationQuestions": ("744753da2d7287c5507ce9fa48af6c317b57f4c2", "zht",
        range(1, 67),
        "19c726ef4b6669794296a9b844f1177a00424e31bcbc17165520f923739644ca"),
    "BiblicaStudyNotes": ("1a4501d9571f021bc99d07efb14c7bac79e5e13f", "zht",
        range(1, 67),
        "3bd063bc21519b2ff442911cac4aeaf3f288e2ee41ca94526e199379c1d0d677"),
    "UBSGreekNTDictionary": ("f50bf15ce3c0fae434d5807b06262719bdcb2a18", "zhs",
        range(1, 25),
        "48f5183553873318dd604545649253353302ea8e07ebff20a7bc8ab5c0f76446"),
    "UBSHebrewDictionary": ("02539a4e353b81c8159a418281e354f99c345bf7", "zhs",
        range(1, 23),
        "04cda24b41b112a6ce6aaf0bde25140f7f7407634b6b588d470a587b17c37561"),
}
SIL = "a977360528a8fb27722d88a625eef7b126448238"


def fetch(url, path):
    if not path.exists():
        tmp = path.with_suffix(".tmp")
        subprocess.run(["curl", "-fsSL", "--max-time", "90", "--retry", "3", url, "-o", str(tmp)], check=True)
        tmp.replace(path)
    return path


def rows(cache, repo):
    rev, lang, nums, sha = sources[repo]
    folder = cache / (repo + ".data")
    folder.mkdir(parents=True, exist_ok=True)
    url = f"https://raw.githubusercontent.com/BibleAquifer/{repo}/{rev}/{lang}/json/"
    files = [f"{n:0{2 if repo.endswith(('Notes', 'Questions')) else 3}d}.content.json" for n in nums]
    with concurrent.futures.ThreadPoolExecutor(5) as pool:
        paths = list(pool.map(lambda name: fetch(url + name, folder / name), files))
    digest = hashlib.sha256()
    for path in paths:
        digest.update(path.read_bytes())
    if digest.hexdigest() != sha:
        raise ValueError("Unexpected input for " + repo)
    for path in paths:
        for row in json.loads(path.read_bytes()):
            if row["language"] != lang or row["media_type"] != "Text":
                raise ValueError(path)
            yield row


def numbering(cache):
    """Use the Hebrew side of the SIL table as key. Do not attach psalm superscriptions to v1."""
    data = fetch(f"https://raw.githubusercontent.com/sillsdev/libpalaso/{SIL}/SIL.Scripture/Resources/eng.vrs.txt",
                 cache / "eng.vrs").read_bytes()
    if hashlib.sha256(data).hexdigest() != "003981c7f43c69b73b60d40a3f35f72e7ee017a686a6fb206f19a1b721157541":
        raise ValueError("Unexpected versification")
    lines = data.decode().splitlines()
    books = [x for x in lines if re.match(r"^[A-Z0-9]{3} 1:", x) and "=" not in x][:39]
    assert [list(map(int, re.findall(r":(\d+)", x))) for x in books] == COUNTS[:39]
    ids = {x[:3]: i for i, x in enumerate(books, 1)}

    def expand(ref):
        name, chapter, start, end = re.fullmatch(r"(\w+) (\d+):(\d+)(?:-(\d+))?", ref).groups()
        return [ids[name] * 1000000 + int(chapter) * 1000 + v for v in range(int(start), int(end or start) + 1)]

    result = {}
    for line in lines:
        if line[:3] in ids and " = " in line:
            cuv, heb = map(expand, line.strip().split(" = "))
            assert len(cuv) == len(heb)
            result.update(zip(heb, cuv))
    return result


def plain(raw):
    text = re.sub(r"<h[1-6][^>]*>", "\n# ", raw)
    text = re.sub(r"</(?:h[1-6]|p|li|tr)>|<br\s*/?>", "\n", text)
    text = html.unescape(re.sub(r"<[^>]*>", "", text))
    text = re.sub(r"[\x00-\x09\x0b-\x1f\u200b\ufeff]", "", text)
    return "\n".join(s.strip() for s in text.splitlines() if s.strip())


def field(s, name):
    # Extract inner text (including nested link labels) up to the next sibling.
    match = re.search(r'class="lex-' + name + r'">(.*?)(?=</span>\s*(?:<span class="lex-(?:def|comments|author|head-sep|subdomain)|</p>|</span>|$))', s)
    return plain(match[1]).replace("NO DATA YET", "").strip() if match else ""


def lexicons(cache, chapters, out):
    mapping = numbering(cache)
    index = []
    reverse = defaultdict(list)
    parts = defaultdict(dict)
    for letter, repo in [("g", "UBSGreekNTDictionary"), ("h", "UBSHebrewDictionary")]:
        for row in rows(cache, repo):
            key = letter + str(int(row["content_id"][:6]))
            lemma = row["title"].strip()
            data = row["content"].split("</style>")[-1]
            codes = list(dict.fromkeys(c + str(int(n)) + suffix for c, n, suffix in re.findall(
                r'class="lex-strong">([GHA])(\d+)([a-z]?)</span>', data)))
            authors = list(dict.fromkeys(plain(a) for a in re.findall(r'class="lex-author">(.*?)</span>', data)))
            senses = []
            for sense in data.split('class="lex-meaning"')[1:]:
                text = sense.split('class="lex-refs"')[0]
                gloss = field(text, "gloss")
                definition = field(text, "def")
                if gloss == "[Glosses - zhS]":
                    gloss = ""
                if gloss == "-" and definition.startswith("标记"):
                    gloss = "语法标记"
                if not re.search("[一-龥]", gloss + definition):
                    continue
                refs = set()
                for raw in re.findall(r'class="lex-refs">(.*?)</p>', sense):
                    for v in re.findall(r'data-start-ref="(\d{8})"', raw):
                        ref = mapping.get(int(v), int(v))
                        if valid(f"{ref:08d}"):
                            refs.add(ref)
                senses.append(dict(gloss=gloss, definition=definition, refs=sorted(refs)))
                for ref in sorted(refs):
                    reverse[ref].append([key, lemma, gloss or definition[:26]])
            if not senses:
                continue
            forms = list(dict.fromkeys(s["gloss"] for s in senses if s["gloss"]))
            if not forms:
                forms = [senses[0]["definition"][:26]]
            part = f"lens-{letter}-{int(key[1:]) // 500}"
            if key in parts[part]:
                raise ValueError(key)
            parts[part][key] = dict(lemma=lemma, codes=codes, authors=authors, senses=senses)
            index.append([key, lemma, "；".join(forms), codes])
    for ref, words in sorted(reverse.items()):
        b, cv = divmod(ref, 1000000)
        ch, v = divmod(cv, 1000)
        chapters[b][ch]["words"][v] = words
    for part, articles in parts.items():
        out[part] = articles
    out["lens-index"] = {"lens-index": index}
    print(len(index), "UBS entries,", sum(len(x["senses"]) for p in parts.values() for x in p.values()),
          "senses,", len(reverse), "verses,", sum(map(len, reverse.values())), "links")


def build(cache):
    chapters = {b: {c: dict(notes=[], words={}) for c in range(1, len(chs)+1)}
                for b, chs in enumerate(COUNTS, 1)}
    out = defaultdict(dict)
    terms = {}
    for kind, repo in [("key", "BiblicaStudyNotesKeyTerms"), ("translation", "UWTranslationWords")]:
        for row in rows(cache, repo):
            title = convert(row["title"].strip())
            key = "term-" + row["content_id"]
            text = plain(row["content"])
            part = "lens-terms-" + str(len(terms) // 400)
            refs = [i["start_ref"] for i in row["associations"]["passage"]]
            if not text or key in terms:
                raise ValueError(key)
            out[part][key] = dict(id=key, title=title, text=convert(text) if kind == "key" else text,
                                  refs=list(dict.fromkeys(int(v) for v in refs if valid(v)))[:12])
            terms[key] = dict(kind=kind, title=title, original=row["title"], id=key, part=part)
    out["lens-terms"] = {"terms": list(terms.values())}
    print(len(terms), "additional dictionary articles")
    for kind, repo in [("context", "BiblicaStudyNotes"), ("note", "UWTranslationNotes"),
                       ("question", "UWTranslationQuestions")]:
        n = 0
        books = set()
        for row in rows(cache, repo):
            loc = row["index_reference"]
            if loc.endswith("000"):  # book and chapter headings have no verse
                continue
            assert valid(loc[:8]) and valid(loc[-8:]) and loc[:2] == loc[-8:-6]
            b, start, end = int(loc[:2]), int(loc[2:8]), int(loc[-6:])
            text = convert(plain(row["content"])).replace("这是是神的话", "这是神的话")
            if not text:
                raise ValueError(row["content_id"])
            item = dict(id=row["content_id"], kind=kind, start=start, end=end,
                        title=convert(row["title"]), text=text)
            if kind == "context":
                ids = ["term-" + str(r.get("content_id")) for r in row["associations"]["resource"]]
                item["terms"] = list(dict.fromkeys(i for i in ids if i in terms))
            for ch in range(start // 1000, end // 1000 + 1):
                chapters[b][ch]["notes"].append(item)
            n += 1
            books.add(b)
        print(kind, n, "notes across", len(books), "books")
    lexicons(cache, chapters, out)
    for b, book in chapters.items():
        out[f"lens-book-{b}"] = {f"lens-{b}-{c}": data for c, data in book.items()}
    for name, data in out.items():
        pack(name, data)
    paths = list(OUT.glob("aquifer-lens-*.pack"))
    assert len(paths) == len(out)
    print(len(paths), "packs,", sum(p.stat().st_size for p in paths), "bytes, largest",
          max((p.stat().st_size, p.name) for p in paths))


if __name__ == "__main__":
    build(Path(sys.argv[1]))
