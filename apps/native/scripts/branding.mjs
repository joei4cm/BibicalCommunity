import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import sharp from "sharp";
import { background, icon } from "./artwork.mjs";

const file = (path) => new URL("../" + path, import.meta.url);
const read = (path) => readFileSync(file(path), "utf8");
const version = JSON.parse(read("package.json")).version;
const build = process.env.NATIVE_BUILD_NUMBER || "1";
const { appName } = JSON.parse(read("capacitor.config.json"));
if (!/^\d+\.\d+\.\d+$/.test(version) || !/^[1-9]\d*$/.test(build) || Number(build) > 2100000000) {
  throw new Error("Invalid app version or native build number");
}

function patch(path, edits) {
  let source = read(path);
  for (const [pattern, value] of edits) {
    if (!source.match(pattern)) throw new Error("Unexpected generated project format in " + path);
    source = source.replace(pattern, value);
  }
  writeFileSync(file(path), source);
}

async function tile(width, height, logoSize) {
  return sharp({ create: { width, height, channels: 3, background } })
    .composite([{ input: await icon(logoSize, { transparent: true }), gravity: "centre" }])
    .removeAlpha()
    .png()
    .toBuffer();
}

export async function brandAndroid() {
  patch("android/app/build.gradle", [
    [/versionCode \d+/, "versionCode " + build],
    [/versionName "[^"]+"/, 'versionName "' + version + '"'],
  ]);
  const res = "android/app/src/main/res/";
  // cap sync alone does not rename previously generated projects.
  patch(res + "values/strings.xml", [
    [/(<string name="app_name">)[^<]+/, "$1" + appName],
    [/(<string name="title_activity_main">)[^<]+/, "$1" + appName],
  ]);
  patch(res + "values/ic_launcher_background.xml", [
    [
      /<color name="ic_launcher_background">[^<]+/,
      '<color name="ic_launcher_background">' + background,
    ],
  ]);
  for (const [density, size] of Object.entries({
    mdpi: 48,
    hdpi: 72,
    xhdpi: 96,
    xxhdpi: 144,
    xxxhdpi: 192,
  })) {
    const prefix = res + "mipmap-" + density + "/ic_launcher";
    const image = await icon(size, { radius: 22 });
    writeFileSync(file(prefix + ".png"), image);
    writeFileSync(file(prefix + "_round.png"), await icon(size, { radius: 50 }));
    // Android crops the 108dp foreground to an adaptive mask.
    writeFileSync(
      file(prefix + "_foreground.png"),
      await icon(size * 2.25, { transparent: true, scale: 0.5 }),
    );
  }
  for (const dir of readdirSync(file(res)).filter((name) =>
    /^drawable(?:-(land|port)-\w+)?$/.test(name),
  )) {
    const target = file(res + dir + "/splash.png");
    const { width, height } = await sharp(readFileSync(target)).metadata();
    writeFileSync(target, await tile(width, height, Math.round(Math.min(width, height) * 0.32)));
  }
}

export async function brandIOS() {
  patch("ios/App/App/Info.plist", [
    [/(<key>CFBundleDisplayName<\/key>\s*<string>)[^<]+/, "$1" + appName],
  ]);
  patch("ios/App/App.xcodeproj/project.pbxproj", [
    [/MARKETING_VERSION = [^;]+;/g, "MARKETING_VERSION = " + version + ";"],
    [/CURRENT_PROJECT_VERSION = [^;]+;/g, "CURRENT_PROJECT_VERSION = " + build + ";"],
  ]);
  const assets = "ios/App/App/Assets.xcassets/";
  for (const [dir, image] of [
    ["AppIcon.appiconset", await icon(1024)],
    ["Splash.imageset", await tile(2732, 2732, 380)],
  ]) {
    const images = JSON.parse(read(assets + dir + "/Contents.json")).images;
    for (const { filename } of images) writeFileSync(file(assets + dir + "/" + filename), image);
  }
}
