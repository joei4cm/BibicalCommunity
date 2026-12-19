# 读经、研经和灵修

## 数据与离线范围

Web 阅读器优先使用已安装的正文。简体和合本缺章时，支持 DecompressionStream 的浏览器会从站内资源 cuvs-v1.pack 读取。读取失败时仍可通过原章节接口获取。全本关键词搜索使用这份本地公版文本，本章搜索使用屏幕上所选的译本。不同版本的用字、标点和合节方式可能有差异。

PWA 安装时会缓存公版正文、声明和随应用发布的中文释经。原文字典首次联网打开后缓存。其他释经、部分串珠、计划进度和笔记保存需要联网。中文马太·亨利简明释经来自机器翻译，界面会标示来源。

“每日灵修”按设备当地星期轮换七组内容。完成日期仅在本设备按账号记录。计划进度保存在服务端，精选计划加入后成为私人计划。默想通过已有的经文笔记接口加密保存，沿用本机笔记密钥。清除浏览器存储前应确认密钥可以恢复。

## 生成简体备用正文

[原文与授权声明](../apps/web/public/corpus/NOTICE.txt) 列出公版和合本和数据库来源。此版本为自动转换，尚未逐节校勘。生成时使用的 ChiUn.json 的 SHA-256 为 `7bdc5bd1ed6830dd0e898ccbbe28d0aab844900797e8ea028a239a50c3be8fdf`。

在仓库根目录执行以下命令，可同时生成资源包和用于检查引用范围的 cuvs-counts.json。

```sh
python3 -m venv /tmp/reading-env
/tmp/reading-env/bin/python -m pip install opencc-python-reimplemented==0.1.7
curl --fail --location https://raw.githubusercontent.com/scrollmapper/bible_databases/master/formats/json/ChiUn.json --output /tmp/ChiUn.json
sha256sum /tmp/ChiUn.json
/tmp/reading-env/bin/python scripts/prepare-cuvs.py /tmp/ChiUn.json
pnpm --filter @logoshome/web test
```

## 回归测试

使用已执行迁移的本地 Wrangler 开发数据库和代理到该 API 的 Vite 开发服务器。下面的脚本会检查开发环境、创建临时账号和私人计划，屏蔽外部 HTTPS 请求，并用触屏模式测试。可用 READING_SHOTS 指定已经存在的截图目录。

```sh
LOCAL_WEB_PORT=5173 CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/test-reading-local.mjs
```

生产版离线复测需先运行 Web 构建和本地预览。在线打开约翰福音第一章，等待 Service Worker 接管页面，进入研经并查询 G26。将浏览器网络切到离线，打开 `/app/bible/cuvs/ps/119?verse=105`。应定位到第 105 节，并能读到第 176 节。搜索“太初有道”回到约翰福音第一章，确认可读取本地释经并再次查到 G26。
