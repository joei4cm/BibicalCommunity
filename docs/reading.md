# 读经、研经和灵修

## 数据与离线范围

在首页或登录页选择「离线读经」即可进入 `/app/read`。无需账号即可读简体和合本全书（66 卷、1,189 章）、搜索经文、查 Strong’s 和 Easton 词典、阅读随包提供的中文释经和串珠，并完成每日灵修。离线入口只保存本设备的最近章节、章内阅读位置和灵修完成日期，不读取账号笔记，也不上传访客记录。

Android、iOS 和桌面安装包已包含这些资源。PWA 首次安装需要联网，等待 Service Worker 安装完成后即可断网使用，首次查词也不必联网。如果系统回收了部分文件，在首页「下载与安装」或阅读设置中查看「离线资料」。联网后点「补齐离线资料」，只下载当前版本缺失的文件，保留已有的阅读记录。若阅读页因缺少模块无法打开，也可在提示页补齐后继续阅读。站点存储被完全清除时，需要联网重新打开应用。原文编号和中文释经仅覆盖已有资料的经节。马太·亨利简明释经按条目标示英文原文、中文机器翻译或中英混排。

登录后优先使用已下载的译本。简体和合本缺章时从 `cuvs-v1.pack` 读取，其他译本缺章时可在离线状态切换到同一章的内置和合本。全本搜索使用内置公版文本，本章搜索使用当前译本。不同版本的用字、标点和合节方式可能不同。新安装不再自动下载第二套和合本。已经完整安装的服务器版本保留每周修订检查。

阅读位置和最近记录按账号保存在本机。连续翻章时合并加密上传，断网时先保留本地记录，联网后或下次进入阅读器时同步。已有会话和已缓存消息可以离线查看。登录、发送消息、通话、扩展释经、计划同步和笔记保存需要联网。

“每日灵修”按设备当地星期轮换七组内容。完成日期仅在本设备按账号记录。计划进度保存在服务端，精选计划加入后成为私人计划。默想通过已有的经文笔记接口加密保存，沿用本机笔记密钥。清除浏览器存储前应确认密钥可以恢复。

注册时如有访客进度，可勾选「继续本机阅读」，复制最近章节、章内位置和当天灵修完成状态。默认不勾选。登录已有账号不会合并访客进度。指定了经文链接时优先打开链接。

登录后的灵修草稿按日期或计划和天数区分，聊天草稿按会话区分，包含回复对象。草稿仅保存在本设备，使用按账号区分的不可导出密钥加密。清除本机数据会删除草稿。若设备存储不可用，请在离开前复制文字。「先保留草稿」只收起灵修卡片。「保存笔记并完成」在服务器确认后才标记完成。同一版草稿在响应丢失后重试只写入一次。

## 把个人 EPUB 与经文关联

中文界面选中经文，打开「研经 → 书房 → 导入 EPUB」。请保留有权使用的原文件。支持 48 MB 以内、正文为标准 UTF-8 XHTML 的未加密文字版 EPUB。书库按原书阅读顺序重排文字，跳过脚本、外部资源和图片，仅保留图片替代文字。不支持带加密声明的书、纯扫描本或原版式还原。书内单个正文文档最大 6 MB，正文解压合计上限 112 MB。大书首次导入需要一些时间和足够的本机空间。

- 选中一节经文，打开「释经」或「书房」查看相关段落。可识别「约 3:16」「羅馬書八章二十八節」「John 3:16」及「创 1:1–2:3」等写法。自动识别以和合本章、节范围为准，可能漏掉省略书名的引用，也可能有误匹配。
- 点关联卡片，直接定位到原书段落。点选其他段落可关联当前经文，也可以解除已有的关联。手动修订只影响当前经文。多本书都有匹配时，先显示各书的首条匹配。
- 点书名继续上次阅读。用「目录」查找正文标题，或翻页、缩放文字。相同文件再次导入会保留原有进度。
- 书中文字、关联和进度保存在设备本地，访客和各账号分开。网页和桌面端使用 IndexedDB，Expo 原生端使用 SQLite。不会上传书籍或同步到其他设备。本机书库没有单独加密。清除应用数据、卸载或浏览器清理存储可能导致书库和手动关联丢失。确认移除一本书会一并移除本机进度和关联，保留原文件。

### 在书库查找、对读和批注

1. 进入「书房」，在书库搜索框输入词句，按「搜索」。搜索覆盖已导入的所有书籍正文、划线和批注，旧书无需重新导入。英文忽略大小写，并统一全角和半角。按段落查找连续文字，不跨段拼接。结果按书分组，每本先列五段，点「更多匹配」继续。清除或更改关键词会停止上一次搜索。
2. 点击结果定位书页，点「对读」展开当前章。宽屏左右并排，手机窄屏上下分区，两边可以分别滚动。点经文改变当前关联目标，保留原书位置。
3. 点一段正文，再点「划线批注」。网页和桌面端也可先在同一段内选取短句。每段保留一条划线和一则批注，可切换三种颜色。内容自动存入本机书库，出现错误时请在离开前重试。点已划线的段落可查看和修改，移除划线会同时删除该批注。
4. 新划线默认关联当前经文。点批注编辑区的经文可取消关联，再点一次可关联到当前选中的经文。这与原书自动识别的引用分开保存。回到「释经」可从本节批注跳回书页。在「书房 → 全部划线与批注」也能查看没有关联经文的划线。
5. 写经文笔记时，展开「引用本节划线与批注」，点「附到笔记末尾」加入批注、摘录、书名、章目和重排后的页码。仅所选引用随笔记保存，后续修改或删除原书批注不会改写已引用的笔记。个人书库仍仅存本机，不参与笔记同步。

## 继续写手记

- 在经文上选一节或一段，打开「笔记」。草稿按译本、书卷、章节和起止节号区分。保存期间可以继续写，旧版本的确认不会清空后续输入。
- 在「计划 → 未完成的手记」按出处和日期找回本机草稿。每日灵修跨过午夜时，正在写的内容仍属于原来的日期。读经计划完成当天前可以保存笔记，也可以保留草稿。点「阅读安排」里相应日期的草稿按钮可续写，不改变计划进度。
- 同一账号的不同窗口可以看到草稿更新。同时编辑产生的独立版本可通过「切换草稿」查看。聊天文字若显示「发送未确认」，可重试同一次发送。历史记录确认已送达时会自动清除对应草稿。编辑后再发送视为一次新操作。
- 手记和聊天草稿均保存在本机。只在加密存储可用时支持重启恢复。清空站点数据或卸载应用前，请先保存需要保留的内容。

## 手机阅读操作

轻点阅读页标题，可切换书卷全称与简称，再连续选择书卷、章和节。选完章也可以点「阅读整章」。返回键或 Esc 优先关闭选经面板。跨章选节以随包简体和合本的节数为准，已打开章节使用当前译本实际节号。

在网页和当前 Capacitor 安装包中，滚动停下后，标题显示靠近正文顶部的经节。未手动选经文时，打开「研经」、写笔记或添加书签会使用这个位置。调整字号、行距或旋转屏幕时，阅读器会尽量把这一节留在原处。

切到每日灵修再返回，或断网重开最近一章，可接着上次的经节阅读。章内位置仅保存在当前设备，访客和各账号分别存放。搜索结果、经节链接和读经计划优先跳到指定位置，翻章会从章首开始。

轻点选一节，再点另一节可选择中间的全部经文。点唯一选中的经节或工具栏的关闭按钮可取消。手指上下滑动滚屏，明显横滑翻章。滑过经节边界、滑出再回到起点、第二根手指加入或系统取消触摸都应保留原选区。鼠标仍可拖选。可用 `CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/test-reader-touch.mjs` 检查已构建的阅读页。

### 纸色与底纹

在阅读页点右上角「…」，打开「阅读设置」。网页和当前安装包可直接预览经文。独立 React Native 版在「Aa」面板内调整，面板下方显示正文。原有纸色和底纹可以分别设置。「无纹」保留原来的版面，也可选择亚麻、橄榄枝、麦穗、水波或星辰，再选择浅、适中或深。选择仅保存在当前设备。夜间底纹会减淡，网页高对比度主题会暂时隐藏底纹。

五种底纹为本地资源，网页和原生客户端共用 `packages/bible/assets/reader`。若要修改图案，可调整绘制脚本后运行 `CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/draw-reader-patterns.mjs`，提交更新后的 PNG 即可。

## 中文开放研读馆

中文界面选择经节后，在「研经 → 释经」查阅 Aquifer 的本节注释和本卷导论。单节说明排在段落背景之前，跨章注释在覆盖范围内均可查看。没有单节注释时可查阅导论。文末列出最多六个可定位的经文出处，点按跳到对应的起始节。

在「查资料」中选「书卷导论」「主题研读」「人物与背景」「圣经辞典」浏览分类，或用简繁体标题关键词检索。查「加利利」可同时读到辞典的地理说明和《加利利的打鱼生活》。查「复活」可对照辞典释义与新旧约专题。资料标题匹配与和合本经文全文检索分别展示。

来源为 Mission Mutual 的 [Aquifer Open Study Notes](https://github.com/BibleAquifer/AquiferOpenStudyNotes) 及其配套资料、[Aquifer Open Bible Dictionary](https://github.com/BibleAquifer/AquiferOpenBibleDictionary)。这两个系列改编自 Tyndale House Publishers 的开放版，属福音派研经传统。导论中的作者、年代以及注释中的神学解释代表撰写者的看法。中文记录的审校字段为 `None`，本项目未逐条进行神学校审。繁转简可能带来用词差异，引用请复核原文。许可、署名与加工说明见 [资料声明](../apps/web/public/study/NOTICE.txt)。改编资料沿用 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)。

随包内容含 16,923 条注释、66 篇导论、299 篇主题、124 篇人物与背景资料、1,263 条辞典词条。网页、桌面与 Capacitor 按需解压 `study/aquifer-*.pack`，Expo 在构建时转成 SQLite。首次安装后无需在线请求原站。维护者仅在重建资料时需要安装 `opencc==1.1.9`，运行 `python3 scripts/prepare-aquifer.py <缓存目录>`。脚本固定上游提交和源文件校验值。升级内容时要同步变更原生研经库版本，避免设备沿用旧数据。

## 在经文中查原文、译注和问答

简体界面选择经节进入「研经」。中文研读注释下方按本节实际资料显示原文、译注、背景和问答。先读约翰福音 1:1，点 λόγος，在「本节」义项中比较 1:14。查「恩典」可以并读三个来源的词条。「查资料」还支持中文释义、原文词头（可省略元音点或重音）、词典标注的编号，如 H430、G3056。

| 资料 | 随包范围 | 使用提示 |
| --- | --- | --- |
| [Biblica Study Notes](https://github.com/BibleAquifer/BiblicaStudyNotes) | 751 篇，涉及 66 卷 | 段落背景内可打开关联的关键词 |
| [unfoldingWord Translation Notes](https://github.com/BibleAquifer/UWTranslationNotes) | 28,073 条，涉及 14 卷 | 原文表达、文化背景与译法建议，部分卷仅覆盖少数经节 |
| [unfoldingWord Translation Questions](https://github.com/BibleAquifer/UWTranslationQuestions) | 15,210 条，涉及 66 卷 | 先自己观察经文，点问题核对参考答案 |
| [Biblica Key Terms](https://github.com/BibleAquifer/BiblicaStudyNotesKeyTerms) 和 [Translation Words](https://github.com/BibleAquifer/UWTranslationWords) | 551 + 961 条 | 与原有词典共 2,775 条，保留不同来源的同名解释 |
| UBS [希伯来语](https://github.com/BibleAquifer/UBSHebrewDictionary)及[新约希腊语](https://github.com/BibleAquifer/UBSGreekNTDictionary)词典 | 13,068 个词头，24,488 个中文义项 | 以 UBS 各义项的经文索引关联 31,080 个经节，可从同一义项的用例跳转或选取前六处对读 |

原文卡按词典词头排列，不代表和合本逐词对齐或完整形态分析。先显示 UBS 对本节标注的义项，同一经节可能有多种用法。编号供检索，多词头与多个编号可以互相关联。旧约从希伯来经节编号转换到和合本，跳过独立题注和越界引用。中文条目的上游审校等级为 None，释义和译法代表作者观点，未逐条经过神学校审。开放内容依 CC BY-SA 4.0 共享，完整版权、改编和许可说明见[资料声明](../apps/web/public/study/NOTICE.txt)。

新资料包约 10.7 MB，按书卷和词典分片。Web 首次安装需等离线缓存完成，Capacitor 和桌面端随安装包携带。Expo 随包生成只读 SQLite，升级不改动用户笔记或经文。维护者可用 Python 3.10+ 和 opencc==1.1.9 运行 `python3 scripts/prepare-lens.py <缓存目录>`。脚本按固定提交和 SHA-256 核对 JSON 和 SIL 经节表。常规编译直接使用已提交的压缩包，不下载上游资料。新增资料须更新原生研经库文件版本，并运行 `apps/web/src/lib/study-lens.test.ts` 和断网回归测试。

## 译本对照与本卷查注

简体界面的「研经 → 释经」里，展开「当代译本」即可把当前经文与简体《当代译本》一起读。前后切节会保留对照状态。两版分节不同时，合节保留原范围。例如创世记 13:4 会显示 3–4 节全文。诗篇的题注不附到第 1 节。《以赛亚书》38 章按节号定位，不依赖源文件的排版顺序。

点「本卷查注」输入关键词或章节，例如在《耶利米哀歌》搜「抄本」或「３：２２」，在《约翰三书》搜「旅途」。可以切换「译注与脚注」和「研读注释」。前者查译本脚注、翻译注释和节译，后者查 Aquifer 研读注释。展开结果可读全文，点「读上下文」跳到起始节。

- [Biblica® 圣经当代译本开放资源](https://github.com/BibleAquifer/BiblicaOpenChineseContemporary2023Simplified) 简体版，按经节重排 66 卷经文，收录 880 条经节脚注，含异文、译法、释义与平行经文。省去标题和两条诗篇题注。
- [unfoldingWord 翻译注释](https://github.com/BibleAquifer/UWTranslationNotes) 英文版选取 96 条，用 AI 节译为中文，覆盖 48 卷。每条保留原始编号，见 [节译对照表](../scripts/uw-selections.tsv)。不代表原作者审定，未逐条进行神学校审。
- 两种来源及改编资料按 CC BY-SA 4.0 共享，见[授权说明](../apps/web/public/study/NOTICE.txt)。原先没有中文翻译注释的 52 卷新增 620 条，关联 616 个经节。仍有许多经节缺少独立注释，详见[逐卷覆盖表](parallel-coverage.md)。

新增压缩包约 1.33 MB。应用保留最近一卷的对照文本，只在查注时读取本卷有中文翻译注释的章节。网页版首次离线使用前需等缓存完成。原生端使用独立只读研经库。维护者在现有 lens 包基础上运行 `python3 scripts/prepare-parallel.py <缓存目录>`，脚本核对固定版本、文件摘要、节号、节译来源编号。日常构建直接使用仓库中的成品。

## 教会经典

简体中文界面的「查资料」提供四组离线读物。可按目录翻篇、按编号查问答，或从经文进入对应读物。例如，读约翰福音 1:3 时打开《尼西亚－君士坦丁堡信经》，在「对照经文」按整组对读，比较同章的 1:1–3 和 1:14。关联覆盖选段里的每一节。出处链接需要联网。

- 历代信经共四份。《使徒信经》和《尼西亚－君士坦丁堡信经》为中文研读译文，另收迦克墩信仰定义要点和亚他那修信经节选。381 年信经按早期希腊传统作「从父而出」，附英文对照本「和子句」的差异说明。
- 教父选读共十二篇。按「奥古斯丁」等作者名检索，查看作品章节、中文节译与研讨问题。
- 「七日共读」每天用一个问题串起三篇选读，读到任一篇可从文末切换到当天另两篇。第一天并读《忏悔录》卷一和两套要理问答的第 1 问。
- 两套改革宗问答保留完整编号，内容为中文摘要。可搜「海德堡 21」「HC 21」「主日 52」「小要理 1」或「WSC 107」。海德堡共 129 问，按 52 个主日编排，小要理共 107 问。
- 465 处经文引用由加利利选配，含重复引用。请对照上下文阅读。各系列标明历史传统与版本性质，未逐条经过神学校审，使用时可查阅教会审订译本。

252 条读物随 `packages/bible/src/classics` 打包到 Web、桌面、Capacitor 与 Expo，不计入 Aquifer 数量或 SQLite 行数。来源版本与 CC BY-SA 4.0 改编声明见 `apps/web/public/study/NOTICE.txt`。增补资料需保留来源和体裁标注，按原典编号，保持既有条目 ID 稳定，并在 `apps/web/src/lib/classics.test.ts` 校验双向索引。

## 逐节研经

在阅读页选一节，点「研经」。面板逐节显示资料，选中多节时从第一节开始。「上下文」显示本节及前后各两节。左右按钮逐节切换，点关闭回到正文。桌面版并排展示经文和资料。

- **释经**可展开「本章分段」，在当前面板切换到段落开头。分段沿用阅读器已有的和合本标题，按当前译本显示的经节计算范围。注释另标实际覆盖的经段。随包的马太·亨利简明版共 58 章、228 条，其中 143 条为英文、78 条为中文机译、7 条中英混排。这 58 章另配本应用编写的中文「本章导读」，与原注释分开。马太·亨利注释没有收录的章节仍可查阅下方所述的 Aquifer 资料。登录并联网后可主动选择 getBible 英文注释。中文缺章时不会自动把整章送往第三方翻译服务。
- **原文字典**提供 Strong’s、Macula 原文编号和 Easton 查词。可输入编号、原文、英文或部分中文常见义，例如「爱心」。中文提示仅用于辅助检索，具体词义须结合上下文。点开词条可预览最多四处同编号经文。原文索引未覆盖所有旧约章节。
- **串珠**优先列出编选经文和随包的 OpenBible.info 索引。关联段落以首节为入口，预览使用简体和合本。登录后可按需查询 Treasury of Scripture Knowledge。
- **书房**可复制出处并主动前往[微读圣经](https://wd.bible/)或[恩道电子书](https://ebook.endao.co/)。微读链接只含公开书卷代码、章、节和版本代码。若逐节链接失效，可使用下方首页入口。读经搜索框和书房均可粘贴微读公开章节或经节链接，如 `https://wd.bible/verse/php.4.11.cunps`。应用仅在本地解析书卷、章、节，不访问输入的地址，不导入分享参数或微读译本。独立 React Native 客户端可在书房粘贴。两站的账号、购买和阅读权限由各自平台管理，应用不抓取、缓存或复刻其内容，不会将笔记或用户标识附在链接中。

外部站点路径来自公开引用，尚未实测目标站点。微读示例见 [bibleThought 中的逐节链接](https://github.com/search?q=repo%3Athomaszhang2661%2FbibleThought+wd.bible%2Fverse%2F&type=code)，恩道域名参考[书目中的书城链接](https://github.com/search?q=repo%3Ayanyue404%2Fchristian-books+ebook.endao.co&type=code)。尚未核实两站的第三方内容 API、OAuth 或再分发许可。保留旧版内部标识 `weread`，它指微读圣经。研经书房不调用登录接口。旧版服务端适配器仅在明确配置合作方授权地址和客户端 ID 后才能构造真实授权链接，交换令牌也须指定令牌地址。仅在取得合作方确认后配置。开发用模拟登录不代表已取得授权。

### 书房主题研读

选「祷告」「守心」「知足」「试探」或「亲子」，对照三处随包和合本经文。在这些经节打开释经也能直接进入对应主题。问题和选经由本应用编写，与下列延伸读物分开。书目地址来自[公开书目引用](https://github.com/yanyue404/christian-books/tree/778413a71cb25c7c8377d67fafd1aab61e076cde/guides)，未核实库存、版本或站点可用性。如书页变更，请在恩道书城按作者或书名查找。

| 主题 | 对照经文 | 延伸阅读 |
| --- | --- | --- |
| 祷告 | 太 6:8、腓 4:6、西 4:2 | D. L. Moody [《得勝的祈禱》](https://ebook.endao.co/zh-CN/book/1813) |
| 守心 | 箴 4:23、诗 51:10、路 6:45 | John Flavel [《保守你心》](https://ebook.endao.co/zh-CN/book/500) |
| 知足 | 腓 4:11、腓 4:12、来 13:5 | Jeremiah Burroughs [《稀世珍宝》](https://ebook.endao.co/zh-CN/book/718) |
| 试探 | 雅 1:14、太 26:41、林前 10:13 | John Owen [《胜过罪与试探》](https://ebook.endao.co/zh-CN/book/569) |
| 亲子 | 申 6:7、弗 6:4、西 3:21 | Paul David Tripp [《父母之道》](https://ebook.endao.co/zh-CN/book/1063) |

### 离线串珠数据

[来源与署名](../apps/web/public/study/NOTICE.txt)记录了 OpenBible.info 的 CC BY 数据及修改方式。原始文件不进入安装包。按得票顺序每节保留最多五条正票关联，去重并按本地章节边界过滤，现有 29,343 个起点和 133,642 条关联。可在仓库根目录用以下命令重新生成。

```sh
gh api repos/neuu-org/bible-crossrefs-dataset/contents/data/00_raw/openbible/cross_references.txt?ref=8aa012820f5881a787e87d71005a22f52844c4fb -H 'Accept: application/vnd.github.raw+json' > cross_references.txt
python3 scripts/prepare-study.py cross_references.txt
```

## React Native 测试版

`apps/mobile` 单独构建。顶部点章节标题切换书卷和章节，点译本或 Aa 展开设置。轻点选中单节，再点一次取消。笔记同步和其他译本下载需要联网。

原生阅读页选节后点「研经」，可读随包注释和前后文、查本节原文词义、预览串珠或前往外部书房。原生端可查 Aquifer 中文资料标题，尚未接入网页端的 Easton 英文百科全文搜索与在线扩展注释。研经数据库 `assets/study-v4.db` 与经文数据库分开，按需导入。更新研经数据时同步升级打包脚本、`.gitignore` 和 `src/StudySheet.tsx` 中的研经数据库文件名。

Metro 启动时使用 Python 3 标准库，从下述资源生成 `assets/cuvs-v1.db` 并随应用打包。首次读和合本时 Expo SQLite 导入本地数据库，按章查询。旧版演示章节不再参与和合本读取，其他译本仍保存在 AsyncStorage。更换随包正文或表结构时须同步升级打包脚本和 `src/bundled-bible.ts` 中的数据库文件名，以便已安装的设备导入新版。

在 `apps/mobile` 执行以下命令逐章检查两端导出资源。真机验收还需在首次启动前打开飞行模式，验证《约翰福音》第一章、《诗篇》第一百一十九篇及末卷可读，快速滚动和打断惯性时不误选。

```sh
pnpm exec expo export --platform android --platform ios
python3 scripts/bundle-cuvs.py dist
```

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
CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/test-reader-picker-abbr.mjs
CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/test-draft-continuity.mjs
CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/test-notebook.mjs
```

生产构建的离线测试在本机临时端口运行。PWA 测试只安装 Service Worker，随后断网打开页面。修复测试会删除阅读模块和研经词典，再模拟离线、错误版本和恢复联网，检查能否只补齐缺失项并回到原章节。打包测试拦截所有外部请求，并关闭浏览器内置 gzip 解压功能来模拟旧版 WebView。两者均检查免登录阅读、首次查词、章节恢复、每日灵修、切换译本和已缓存会话。

```sh
pnpm --filter @logoshome/web build
CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/test-offline.mjs
CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/test-offline-repair.mjs
VITE_PACKAGED=1 pnpm --filter @logoshome/web exec vite build --outDir dist-packaged
PACKAGED_DIST="$PWD/apps/web/dist-packaged" CHROMIUM_PATH=/usr/bin/chromium node apps/web/scripts/test-offline.mjs
```
