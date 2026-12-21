import reflections from "./reflections.json";

const labels = {
  lookup: ["查资料", "Explore", "資料"],
  desk: ["经文与资料", "Scripture & resources", "聖句と資料"],
  deskHint: ["经文、人物地名、原文编号…", "Verse, name, Strong’s…", "聖句、地名、原語番号…"],
  compareSet: ["整组对读", "Compare all", "まとめて比較"],
  together: ["对读", "Compare", "比較"],
  addText: ["加入对读", "Add to comparison", "比較に追加"],
  removeText: ["移出对读", "Remove from comparison", "比較から外す"],
  fullDesk: [
    "最多对读 6 处，请先移出部分经文。",
    "Remove a passage to add another (limit 6).",
    "比較は6か所までです。",
  ],
  emptyDesk: [
    "点经文旁的 ＋，把不同出处放在一起读。",
    "Tap + beside a passage to compare it here.",
    "聖句の横の＋で比較に追加できます。",
  ],
  copyAll: ["复制对读经文", "Copy passages", "まとめてコピー"],
  device: ["仅此设备 · 和合本", "This device · CUVS", "この端末 · 和合本"],
  trails: ["研读路线", "Reading paths", "読み進める"],
  place: ["地点", "Places", "場所"],
  person: ["人物", "People", "人物"],
  theme: ["主题", "Themes", "テーマ"],
  quick: ["本节线索", "Explore this verse", "この節から"],
  texts: ["经文", "Verses", "聖句"],
  ubs: ["原文释义", "UBS", "UBS"],
  lexicon: ["原文", "Words", "原語"],
  classics: ["经典", "Classics", "古典"],
  aquifer: ["中文资料", "Chinese", "中国語"],
  entries: ["百科", "Easton", "事典"],
  otScope: ["旧约", "OT", "旧約"],
  ntScope: ["新约", "NT", "新約"],
  inBook: ["本卷", "This book", "この書"],
  showMore: ["显示更多", "Show more", "もっと見る"],
  eachWord: [
    "分开输入多个词，查找同时包含它们的经节。",
    "Separate words with spaces to match all of them.",
    "空白で区切るとすべて含む節を検索します。",
  ],
  backList: ["返回结果", "Back to results", "結果に戻る"],
  noMatch: [
    "没有匹配的资料，试试更短的词或经文出处。",
    "No matches. Try a shorter word or a reference.",
    "別の語句や聖句で試してください。",
  ],
  translations: [
    "原文索引按经节关联，常见义仅供查词。",
    "Word links are verse-level. Glosses are lookup aids.",
    "原語は節単位で対応します。訳語は参考用です。",
  ],
  resourceGap: [
    "部分本地资料未载入",
    "Some local resources could not be loaded",
    "一部の資料を読み込めません",
  ],
  trailBy: ["加利利 · 研读路线", "Galilee · Reading path", "ガリラヤ · 読み方"],
  openText: ["阅读本章", "Open chapter", "章を読む"],
  distribution: ["按书卷筛选", "Filter by book", "書で絞り込む"],
  allGroups: ["全部资料", "All resources", "すべての資料"],
  allPaths: ["全部路线", "All paths", "すべての読み方"],
  resources: ["书房", "Library", "書斎"],
  verseContext: ["上下文", "Context", "前後の節"],
  collapse: ["收起", "Collapse", "折りたたむ"],
  onlineSource: ["联网查询", "Online", "オンライン"],
  offlineSource: ["随书收录", "On device", "収録済み"],
  seeAlso: ["同一原文词的其他经节", "Other uses of this word", "同じ原語が出る節"],
  noWords: [
    "本节尚未收录原文编号。可按编号或英文查词。",
    "No word index for this verse. Search by number or English word.",
    "この節の原語番号は未収録です。番号か英語で検索できます。",
  ],
  moreRefs: ["查询更多串珠 · TSK", "Look up more · TSK", "参照を取得 · TSK"],
  sourceRefs: ["相关经文 · 和合本", "Related verses · CUV", "関連する節 · 和合本"],
  noComment: [
    "随书的马太·亨利简明注释未收录本节。下方是前后经文。",
    "No bundled notes here. Read the surrounding verses.",
    "注解は未収録です。前後の節を読みましょう。",
  ],
  sourceLabel: ["查看释经来源", "Commentary source", "注解の出典"],
  wd: ["微读圣经", "WeDevote Bible", "微読聖書"],
  ed: ["恩道电子书", "Endao Books", "恩道電子書籍"],
  bookstore: [
    "浏览书城，查找注释书和研经读物",
    "Browse commentaries and study books",
    "注解書や研究書を探す",
  ],
  wdHint: ["在微读中对照本节", "Compare this verse on WeDevote", "微読でこの節を比較"],
  copyRef: ["复制出处", "Copy reference", "聖句箇所をコピー"],
  externalStudy: ["站外阅读", "External reading", "外部で読む"],
  externalHint: [
    "打开外部网站需要网络，部分书籍需在对方平台登录或购买。",
    "External sites require a connection. Some books require sign-in or purchase on the provider’s site.",
    "外部サイトには通信が必要です。一部の書籍はログインや購入が必要です。",
  ],
  offlineHint: [
    "当前离线，可以先复制经文出处。",
    "Offline. You can still copy the reference.",
    "オフラインです。聖句箇所はコピーできます。",
  ],
  moreSites: ["其他参考网站", "More resources", "その他の資料"],
  previousVerse: ["上一节", "Previous verse", "前の節"],
  nextVerse: ["下一节", "Next verse", "次の節"],
  completeDaily: ["完成今日灵修", "Finish reflection", "今日の黙想を完了"],
  observe: ["联系上下文", "Read in context", "前後の文脈"],
  observeBody: [
    "读一读前后几节。谁在说话？有哪些词反复出现？试着用自己的话概括这一段。",
    "Read the surrounding verses. Who is speaking? Which words recur? Summarize this passage in your own words.",
    "前後の節を読みましょう。誰が話していますか。どの言葉が繰り返されていますか。自分の言葉でまとめてみましょう。",
  ],
  title: ["读经计划", "Reading plans", "読書プラン"],
  daily: ["每日灵修", "Daily reflection", "今日の黙想"],
  weekly: ["每周循环 · 七日默想", "Weekly cycle · Seven reflections", "毎週繰り返す7日間の黙想"],
  meditate: ["开始灵修", "Reflect", "黙想する"],
  picks: ["精选计划", "Guided plans", "おすすめ"],
  preview: ["阅读安排", "Readings", "日程"],
  ready: ["加入并开始", "Start plan", "プランを始める"],
  today: ["今天", "Today", "今日"],
  all: ["全本搜索", "Entire Bible", "聖書全体"],
  here: ["本章", "Chapter", "この章"],
  study: ["研经", "Study", "研究"],
  verses: [" 节", " verses", "節"],
  close: ["关闭", "Close", "閉じる"],
  tools: ["更多工具", "Tools", "ツール"],
  reading: ["读经", "Read", "聖書"],
  plan: ["计划", "Plans", "プラン"],
  again: ["再读经文", "Read again", "もう一度読む"],
  guide: [
    "读完这段经文，哪个词让你停了下来？它和你今天的经历有什么联系？",
    "Which word made you pause? How does it connect with your day?",
    "心に留まった言葉は何ですか。今日の経験にどうつながりますか。",
  ],
  response: [
    "主啊，求你帮助我把今天读到的话活出来。",
    "Lord, help me put what I read today into practice.",
    "主よ、今日読んだ言葉を実行できるように助けてください。",
  ],
  prayer: [
    "慢慢读出这句祷告，再用自己的话回应。",
    "Read this prayer slowly, then respond in your own words.",
    "ゆっくり祈り、自分の言葉で応えましょう。",
  ],
  classic: [
    "延伸阅读 · 经典灵修原文（英文）",
    "More · Classic devotional",
    "関連する黙想資料（英語）",
  ],
  journal: ["写下默想", "Write a reflection", "黙想を記録"],
  journalHint: [
    "写下想记住的一句话…",
    "What do you want to remember?",
    "心に留めたいことを書きましょう…",
  ],
  saved: ["已保存到经文笔记", "Saved to verse notes", "聖句ノートに保存しました"],
  finished: ["今天的灵修已完成", "Reflection complete", "今日の黙想を終えました"],
  completed: ["读完这一天", "Finish this day", "この日を完了"],
  chapter: ["第 {{n}} 章", "Chapter {{n}}", "第{{n}}章"],
  unavailable: [
    "经文引用无效，请检查书卷和章节。",
    "Check the book, chapter and verse.",
    "書名と章節を確認してください。",
  ],
  prompt: ["请先选一节经文", "Select a verse", "節を選択"],
  notes: ["笔记", "Notes", "ノート"],
  retry: [
    "暂时无法保存，请重试。",
    "Couldn’t save. Please try again.",
    "保存できませんでした。再試行してください。",
  ],
  offlinePlans: [
    "每日灵修可离线使用。联网后会刷新读经计划。",
    "Daily reflection is available offline. Plans refresh when you reconnect.",
    "今日の黙想はオフラインでも利用できます。再接続すると読書プランを更新します。",
  ],
  loading: ["正在读取计划…", "Loading plans…", "読み込み中…"],
  loadError: [
    "无法读取计划，请重试。",
    "Couldn’t load your plans. Try again.",
    "プランを読み込めませんでした。",
  ],
  back: ["返回", "Back", "戻る"],
  intro: [
    "选择一个主题，按自己的步调阅读。",
    "Choose a theme and read at your own pace.",
    "テーマを選び、自分のペースで読みましょう。",
  ],
  source: ["公版和合本 · 繁转简", "Union Version · Simplified text", "和合本・簡体字変換"],
} as const;
export type ReadingLang = "zh" | "en" | "ja";
export const copy = (lang: ReadingLang) => (key: keyof typeof labels) =>
  labels[key][lang === "zh" ? 0 : lang === "en" ? 1 : 2];

const refs = [
  "Ps.23.1",
  "Ps.119.105",
  "Matt.5.9",
  "John.1.5",
  "Ps.121.2",
  "1John.4.19",
  "Ps.118.24",
];
export function dailyReading(date: Date, lang: ReadingLang) {
  const index = date.getDay();
  const [label, text, note] = reflections[lang === "zh" ? "zh-CN" : lang][index]!;
  return {
    label,
    text,
    note,
    ref: refs[index]!,
    key: [date.getFullYear(), date.getMonth() + 1, date.getDate()].join("-"),
  };
}

const trails = [
  {
    id: "peace",
    title: ["在诗篇中安歇", "Rest in the Psalms", "詩編に憩う"],
    description: [
      "从牧者的看顾到清晨的盼望",
      "From the shepherd’s care to morning hope",
      "羊飼いの守りから朝の希望へ",
    ],
    days: [
      [
        "Ps.23",
        "牧者为羊做了哪些事？你今天最需要哪一种照顾？",
        "What does the shepherd do for the sheep? Which care do you need today?",
        "羊飼いのどのような守りを今必要としていますか。",
      ],
      [
        "Ps.46.1-11",
        "在动荡和安静之间，诗人怎样描述神的同在？",
        "How does the poet describe God’s presence in the midst of upheaval?",
        "混乱の中で詩人は神の臨在をどう描いていますか。",
      ],
      [
        "Ps.121",
        "诗人从山转向造天地的主。今天你在向哪里寻求帮助？",
        "Where are you looking for help today?",
        "今日、どこに助けを求めていますか。",
      ],
      [
        "Ps.62.1-8",
        "你心里有什么事，愿意向神倾诉？",
        "What would you like to pour out before God?",
        "神に打ち明けたいことは何ですか。",
      ],
      [
        "Ps.139.1-12",
        "当你觉得无人理解时，哪一句话能安慰你？",
        "Which line comforts you when you feel misunderstood?",
        "理解されないと感じるとき、どの言葉に慰められますか。",
      ],
      [
        "Ps.103.1-5",
        "回想一件容易被忽略的恩惠。",
        "Remember a blessing you often overlook.",
        "見過ごしがちな恵みを一つ思い出しましょう。",
      ],
      [
        "Ps.30.1-5",
        "过去一周，什么时候你感到忧伤开始转为喜乐？",
        "When did you see sorrow turn towards joy this week?",
        "今週、悲しみが喜びに変わり始めたのはいつですか。",
      ],
    ],
  },
  {
    id: "light",
    title: ["约翰福音里的光", "Light in John", "ヨハネの光"],
    description: [
      "循着光、生命与爱的线索认识耶稣",
      "Follow the threads of light, life and love",
      "光、命、愛を通してイエスを知る",
    ],
    days: [
      [
        "John.1.1-14",
        "光照进黑暗，这让你想起哪段经历？",
        "What experience comes to mind as light shines in darkness?",
        "闇に輝く光から何を思い出しますか。",
      ],
      [
        "John.3.16-21",
        "读到神爱世人时，你想为谁祷告？",
        "Whom would you pray for as you read of God’s love for the world?",
        "神の愛を読み、誰のために祈りたいですか。",
      ],
      [
        "John.8.12",
        "今天跟从耶稣的一小步是什么？",
        "What small step can you take to follow Jesus today?",
        "今日イエスに従う小さな一歩は何ですか。",
      ],
      [
        "John.14.1-7",
        "耶稣如何回应门徒的忧愁和疑问？",
        "How does Jesus respond to the disciples’ worries and questions?",
        "弟子たちの不安にイエスはどう応えますか。",
      ],
      [
        "John.15.9-17",
        "你能怎样让一个朋友感受到爱？",
        "How could you help a friend feel loved?",
        "友人に愛をどう伝えますか。",
      ],
    ],
  },
  {
    id: "prayer",
    title: ["学习祷告", "Learning to pray", "祈りを学ぶ"],
    description: [
      "用三天练习倾听、交托与感恩",
      "Three days of listening, trust and gratitude",
      "聴くこと、委ねること、感謝の三日間",
    ],
    days: [
      [
        "Matt.6.5-13",
        "主祷文的哪一句最贴近你今天的心情？",
        "Which line of the Lord’s Prayer meets you today?",
        "主の祈りのどの言葉が今の気持ちに重なりますか。",
      ],
      [
        "Phil.4.4-9",
        "试着把心里的一件忧虑变成一句具体的祷告。",
        "Turn one worry into a specific prayer.",
        "心配事を一つ、具体的な祈りに変えましょう。",
      ],
      [
        "1Thess.5.16-24",
        "今天有哪些平凡小事值得你献上感谢？",
        "Which ordinary moments are you grateful for today?",
        "どんな日常の出来事に感謝しますか。",
      ],
    ],
  },
] as const;
export function guidedPlans(lang: ReadingLang) {
  const i = lang === "zh" ? 0 : lang === "en" ? 1 : 2;
  return trails.map((item) => ({
    id: item.id,
    title: item.title[i],
    description: item.description[i],
    days: item.days.map((d, index) => ({ day: index + 1, ref: d[0], note: d[i + 1]! })),
  }));
}

// Original prompts, kept separate from the translation and from published commentary.
const responses: Record<string, [string, string]> = {
  "Ps.23": [
    "主啊，当我走过幽谷，求你让我记得你仍与我同行。",
    "为自己留出十分钟安静的时间。想起一位正在经历难处的朋友，问问他近况如何。",
  ],
  "Ps.46.1-11": [
    "神啊，在喧闹中，求你让我听见你叫我休息的声音。",
    "下一次被消息打断时，先停一停，慢慢读一遍第十节。",
  ],
  "Ps.121": ["创造天地的主，求你看顾我今天的出入。", "出门前，为一个也在路上的人祷告。"],
  "Ps.62.1-8": [
    "主啊，我把难以对人说的话带到你面前。",
    "从今天的待办事项中选一件最让你担心的事，写下你希望得到的帮助。",
  ],
  "Ps.139.1-12": [
    "主啊，你知道我的起坐，也知道我未说出口的心事。求你引导我。",
    "今天与人交谈时，给对方一点时间把话说完。",
  ],
  "Ps.103.1-5": [
    "主啊，求你提醒我记住你给我的恩惠。",
    "向一个曾帮助过你的人说声谢谢，说出他做的那件具体的事。",
  ],
  "Ps.30.1-5": [
    "主啊，求你陪我走过漫长的夜，赐我等候清晨的盼望。",
    "睡前写下一件今天使你心里稍稍轻松的事。",
  ],
  "John.1.1-14": [
    "主耶稣，求你的光照进我不知如何面对的地方。",
    "读第十四节，想想今天哪句话可以说得既诚实又温柔。",
  ],
  "John.3.16-21": [
    "天父，谢谢你爱世人。求你帮助我留意那些容易被我忽略的人。",
    "主动问候一位很少有人注意到的人，听听他的一天。",
  ],
  "John.8.12": [
    "主耶稣，求你照亮我今天要作的选择，帮助我跟从你。",
    "写下一个需要决定的问题，以及今天就能迈出的一小步。",
  ],
  "John.14.1-7": [
    "主啊，我也有像多马一样的疑问。求你在忧愁中引导我信靠你。",
    "把今天最想问主的一个问题写下来，晚上再读一遍这段对话。",
  ],
  "John.15.9-17": [
    "主啊，谢谢你称我们为朋友。求你教我用行动爱身边的人。",
    "为一位朋友腾出一点时间，问问他现在最需要什么。",
  ],
  "Matt.6.5-13": [
    "天父，你知道我今天的需要。求你赐我日用的饮食，也教我饶恕。",
    "找一个安静的地方，放下手机，用自己的话慢慢祷告一分钟。",
  ],
  "Phil.4.4-9": [
    "主啊，我把这件忧虑交给你。求你保守我的心怀意念。",
    "把一件忧虑写下来。在它旁边写下你能做的一件事和愿意交托的部分。",
  ],
  "1Thess.5.16-24": [
    "信实的主，求你帮助我在平凡的生活里常常祷告，凡事谢恩。",
    "今天每次用餐前，为一件不同的小事献上感谢。",
  ],
};
export function responseFor(ref: string | undefined, lang: ReadingLang) {
  const entry = lang === "zh" && ref ? responses[ref] : undefined;
  return { prayer: entry?.[0] ?? copy(lang)("response"), action: entry?.[1] };
}
