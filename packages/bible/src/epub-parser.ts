import { strFromU8, unzipSync } from "fflate";
import { SaxesParser } from "saxes";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { epubChapter, epubReferences, epubVerse, type BibleCounts } from "./epub-refs.js";
import { EpubError, type EpubBook, type EpubPage, type EpubLink, type EpubRows } from "./epub.js";

const mb = 1024 * 1024;
function limit(ok: unknown): asserts ok {
  if (!ok) throw new EpubError("书中内容过大或结构过于复杂，请拆分后重试。");
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new EpubError("EPUB 的目录或正文不完整，请检查原文件。");
}
function resolve(base: string, href: string) {
  const relative = decodeURIComponent(href.split(/[?#]/)[0]!);
  check(relative && !/^(?:[a-z]+:|\/)|[\\\0]/i.test(relative));
  const path = base.split("/").slice(0, -1);
  for (const dir of relative.split("/")) {
    if (dir === "..") check(path.pop());
    else if (dir !== "." && dir) path.push(dir);
  }
  return path.join("/");
}

function xml(
  bytes: Uint8Array,
  open: (name: string, a: Record<string, string>) => void,
  close: (name: string) => void = () => {},
  text: (value: string) => void = () => {},
) {
  const parser = new SaxesParser({ xmlns: false });
  let depth = 0;
  // No DOM, external entities, stylesheets, embedded web views or active content.
  parser.on("doctype", (value) => {
    check(!value.includes("["));
  });
  parser.on("opentag", (tag) => {
    limit(++depth <= 96);
    open(tag.name.split(":").pop()!.toLowerCase(), tag.attributes);
  });
  parser.on("closetag", (tag) => {
    depth--;
    close(tag.name.split(":").pop()!.toLowerCase());
  });
  parser.on("text", text);
  parser.on("cdata", text);
  Object.assign(parser.ENTITIES, {
    nbsp: " ",
    mdash: "—",
    ndash: "–",
    hellip: "…",
    ldquo: "“",
    rdquo: "”",
    lsquo: "‘",
    rsquo: "’",
    copy: "©",
  });
  parser.write(strFromU8(bytes)).close();
}

function structure(bytes: Uint8Array) {
  const sizes = new Map<string, number>();
  const root = "META-INF/container.xml";
  const meta = unzipSync(bytes, {
    filter: (entry) => {
      limit(sizes.size < 6000);
      check(!sizes.has(entry.name));
      if (/^META-INF\/(encryption|rights)\.xml$/i.test(entry.name))
        throw new EpubError("暂不支持含加密声明的 EPUB。请选用未加密的版本。");
      const size = Math.max(entry.originalSize, entry.size);
      sizes.set(entry.name, size);
      if (entry.name !== root) return false;
      limit(size < mb);
      return true;
    },
  });
  check(meta[root]);
  let opf = "";
  xml(meta[root], (name, a) => {
    if (name === "rootfile" && !opf && a["full-path"]) opf = resolve("", a["full-path"]);
  });
  check(sizes.has(opf));
  limit(sizes.get(opf)! <= 2 * mb);
  const manifest = new Map<string, string>(),
    order: string[] = [];
  let title = "",
    author = "",
    field = "";
  xml(
    unzipSync(bytes, { filter: (e) => e.name === opf })[opf]!,
    (tag, a) => {
      if ((tag === "title" && !title) || (tag === "creator" && !author)) field = tag;
      if (
        tag === "item" &&
        a.id &&
        a.href &&
        /^(application\/xhtml\+xml|text\/html)$/.test(a["media-type"] ?? "") &&
        !a.properties?.split(/\s+/).includes("nav")
      ) {
        manifest.set(a.id, resolve(opf, a.href));
      }
      if (tag === "itemref" && a.idref) order.push(a.idref);
    },
    (tag) => {
      if (field === tag) field = "";
    },
    (s) => {
      if (field === "title") title += s;
      if (field === "creator") author += s;
    },
  );
  const paths = [...new Set(order.map((k) => manifest.get(k)).filter((p): p is string => !!p))];
  check(paths.length);
  let total = 0;
  for (const path of paths) {
    const size = sizes.get(path);
    check(size);
    total += size;
    limit(size <= 6 * mb && total <= 112 * mb);
  }
  return {
    paths,
    sizes,
    title: title.trim().slice(0, 140) || "未命名书籍",
    author: author.trim().slice(0, 90),
  };
}

const block = /^(?:p|h[1-6]|div|li|article|section|blockquote|aside|td|pre|dt|dd|tr)$/;
const omit = /^(?:script|style|noscript|object|iframe|svg|math|nav|audio|video|form|canvas)$/;
function paragraphs(bytes: Uint8Array) {
  const lines: { text: string; heading: boolean; id: string }[] = [];
  let body = false,
    skip = 0,
    text = "",
    title = "",
    inTitle = false,
    heading = false,
    h1 = false,
    firstTitle = "",
    id = "";
  function flush() {
    const value = text.replace(/\s+/g, " ").trim();
    // A series label or subtitle may precede the actual chapter title.
    if (h1 && !firstTitle) firstTitle = value;
    h1 = false;
    for (let p = 0; p < value.length; p += 1800) {
      limit(lines.length < 50000);
      lines.push({ text: value.slice(p, p + 1800), heading, id });
      id = "";
    }
    text = "";
    heading = false;
    id = "";
  }
  xml(
    bytes,
    (tag, a) => {
      if (skip) {
        skip++;
        return;
      }
      if (
        omit.test(tag) ||
        a.hidden !== undefined ||
        a["aria-hidden"] === "true" ||
        a.class === "links"
      ) {
        skip = 1;
        return;
      }
      if (tag === "title") inTitle = true;
      if (tag === "body") body = true;
      if (!body) return;
      if (block.test(tag)) {
        flush();
        h1 = tag === "h1";
        heading = /^h[1-6]$/.test(tag) || a.class === "tag";
        id = a.id ?? "";
      }
      if (tag === "br") text += " ";
      if (tag === "img" && a.alt) text += "［" + a.alt.slice(0, 100) + "］";
    },
    (tag) => {
      if (skip) {
        skip--;
        return;
      }
      if (tag === "title") inTitle = false;
      if (body && (block.test(tag) || tag === "body")) flush();
      if (tag === "body") body = false;
    },
    (s) => {
      if (skip) return;
      if (inTitle) title += s;
      if (body) text += s;
    },
  );
  return {
    lines,
    title: (
      firstTitle ||
      lines.find((l) => l.heading)?.text ||
      title.trim() ||
      lines[0]?.text ||
      ""
    ).slice(0, 88),
  };
}

export async function extract(
  bytes: Uint8Array,
  counts: BibleCounts,
  progress: (n: number) => void,
) {
  const { paths, sizes, title, author } = structure(bytes);
  const book: EpubBook = {
    id: bytesToHex(sha256(bytes)),
    title,
    author,
    pages: 0,
    links: 0,
    contents: [],
  };
  const rows: EpubRows = new Map(),
    links = new Map<string, EpubLink[]>();
  const yieldUI = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  let time = Date.now();
  for (let i = 0; i < paths.length; ) {
    // Inflate bounded batches; skip images, fonts and anything outside the OPF spine.
    const batch = new Set<string>();
    let size = 0;
    while (i < paths.length && size < 3 * mb) {
      const path = paths[i++]!;
      batch.add(path);
      size += sizes.get(path)!;
    }
    const files = unzipSync(bytes, { filter: (e) => batch.has(e.name) });
    for (const path of batch) {
      const chapter = paragraphs(files[path]!);
      delete files[path];
      if (!chapter.lines.length) continue;
      const page: EpubPage = { title: chapter.title, lines: [] };
      book.contents.push([book.pages, page.title]);
      let length = 0;
      function save() {
        if (!page.lines.length) return;
        limit(book.pages < 30000);
        rows.set("p" + book.pages++, JSON.stringify(page));
        page.lines = [];
        length = 0;
      }
      let scope = epubChapter(page.title, counts);
      const numbered = chapter.lines.some((line) => /^v\d+$/i.test(line.id));
      for (const line of chapter.lines) {
        if (length + line.text.length > 3600 || page.lines.length >= 40) save();
        const heading = line.heading ? epubChapter(line.text, counts) : undefined;
        if (heading) scope = heading;
        const verse = epubVerse(scope, line.id, line.text, counts);
        const refs = epubReferences(line.text, counts);
        if (verse) refs.unshift(verse);
        if (heading && !numbered && !refs.length) {
          refs.push({
            book: heading.book,
            start: heading.chapter * 1000 + 1,
            end: heading.chapter * 1000 + heading.last,
          });
        }
        const seen = new Set<string>();
        for (const ref of refs) {
          const { book: id, start, end } = ref;
          const key = id + ":" + start + "-" + end;
          if (seen.has(key)) continue;
          seen.add(key);
          limit(++book.links <= 350000);
          const list = links.get(id) ?? [];
          const rank = ref === verse || line.heading ? (start === end ? 1 : 2) : 3;
          list.push([start, end, book.pages, page.lines.length, rank]);
          links.set(id, list);
        }
        page.lines.push(line.text);
        length += line.text.length;
      }
      save();
      if (Date.now() - time > 30) {
        progress(Math.floor((95 * i) / paths.length));
        await yieldUI();
        time = Date.now();
      }
    }
    await yieldUI();
  }
  if (!book.pages) throw new EpubError("未发现可阅读的文字，暂不支持纯图片扫描本。");
  for (const [name, index] of links) rows.set("r" + name, JSON.stringify(index));
  rows.set("book", JSON.stringify(book));
  return { book, rows };
}
