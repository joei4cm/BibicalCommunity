// Original reading prompts. The illustrations evoke the texts, not historical reconstructions.
// An anchor is the verse to preview, followed by the passage where the image is relevant.
type Anchor = [ref: string, first: number, last: number];
const words = (zh: string, en: string, ja: string) => ({ zh, en, ja });
function scene<Id extends string>(
  id: Id,
  title: ReturnType<typeof words>,
  question: ReturnType<typeof words>,
  ...anchors: Anchor[]
) {
  return { id, title, question, anchors, refs: anchors.map(([ref]) => ref) };
}

export const STUDY_ART = [
  scene(
    "dawn",
    words("起初的光", "Light in the darkness", "初めの光"),
    words(
      "从创造的第一道光，读到约翰笔下的光。保罗说，这光又照在哪里？",
      "From creation to John's prologue, follow the light. Where does Paul say it shines?",
      "創造の光からヨハネの光へ。パウロはその光がどこを照らすと言いますか。",
    ),
    ["Gen.1.3", 1, 5],
    ["John.1.5", 1, 18],
    ["2Cor.4.6", 1, 6],
  ),
  scene(
    "desert",
    words("旷野的日粮", "Bread in the wilderness", "荒れ野の糧"),
    words(
      "旷野中一天收多少吗哪？试着把「每天」与主祷文里的「今日」连起来读。",
      "How much manna was gathered each day? Compare that rhythm with the Lord's Prayer.",
      "荒れ野で一日に集めたマナの量と、主の祈りの「今日」を照らし合わせましょう。",
    ),
    ["Exod.16.4", 1, 36],
    ["Deut.8.3", 1, 10],
    ["Matt.6.11", 9, 13],
  ),
  scene(
    "river",
    words("约旦河的石头", "Stones by the Jordan", "ヨルダン川の石"),
    words(
      "把三节连起来看，石头从哪里来？孩子问起时，父母要讲述什么？",
      "Where did the stones come from? What were parents to tell their children?",
      "石はどこから運ばれ、親たちは子どもに何を伝えるのでしょう。",
    ),
    ["Josh.4.3", 1, 5],
    ["Josh.4.6", 6, 14],
    ["Josh.4.22", 15, 24],
  ),
  scene(
    "pasture",
    words("青草地与溪水", "Beside still waters", "憩いの水辺"),
    words(
      "留意牧人的动作。从领到水边，到寻找和舍命，三处经文各让你看见什么？",
      "Watch the shepherd's actions. What do leading, seeking and laying down a life reveal?",
      "導き、捜し、命を捨てる。羊飼いの三つの行動に何が見えますか。",
    ),
    ["Ps.23.2", 1, 6],
    ["Ezek.34.16", 11, 24],
    ["John.10.11", 1, 18],
  ),
  scene(
    "lamp",
    words("脚前的灯", "A lamp for the path", "足もとの灯"),
    words(
      "灯照亮脚前，也照亮一屋的人。这几处的光分别指向什么？",
      "A lamp lights a path or a whole house. What does light stand for in each verse?",
      "足もとや家の中を照らす灯。それぞれの光は何を表していますか。",
    ),
    ["Ps.119.105", 97, 112],
    ["Prov.6.23", 20, 24],
    ["Matt.5.15", 13, 16],
  ),
  scene(
    "manger",
    words("马槽的记号", "The sign of the manger", "飼い葉桶のしるし"),
    words(
      "为什么是马槽？比较路加的叙述、天使给的记号和牧羊人所见的细节。",
      "Compare Luke's account, the angel's sign and what the shepherds found. What repeats?",
      "ルカの記述、天使のしるし、羊飼いたちが見たものに共通する細部は何でしょう。",
    ),
    ["Luke.2.7", 1, 7],
    ["Luke.2.12", 8, 14],
    ["Luke.2.16", 15, 20],
  ),
  scene(
    "boat",
    words("湖边的呼召", "Called by the lake", "湖畔の招き"),
    words(
      "读这几处湖边的故事，留意渔网、船和岸上的火。门徒听见了怎样的邀请？",
      "Notice the nets, the boats and the shore. What invitations do the disciples hear?",
      "網、舟、岸辺に目を留めましょう。弟子たちはどんな招きを聞きましたか。",
    ),
    ["Matt.4.19", 18, 22],
    ["Luke.5.11", 1, 11],
    ["John.21.12", 1, 14],
  ),
  scene(
    "well",
    words("井旁的对话", "At the well", "井戸のそばで"),
    words(
      "从雅各井到活水，再到留下的水罐，妇人的关注点怎样改变了？",
      "From Jacob's well to living water and a jar left behind, how does the woman's focus change?",
      "ヤコブの井戸、生ける水、置き去りにした水がめ。女性の関心はどう変わりましたか。",
    ),
    ["John.4.6", 1, 9],
    ["John.4.14", 10, 26],
    ["John.4.28", 27, 42],
  ),
  scene(
    "seed",
    words("种子与土壤", "Seed and soil", "種と土"),
    words(
      "三卷福音书怎样描写好土？找出与「听」相伴的动作。",
      "How do three Gospels describe good soil? Find the verbs that accompany hearing.",
      "三つの福音書は良い土地をどう描きますか。「聞く」に続く動詞を探しましょう。",
    ),
    ["Matt.13.23", 1, 23],
    ["Mark.4.20", 1, 20],
    ["Luke.8.15", 4, 15],
  ),
  scene(
    "bread",
    words("山坡上的饼", "Bread on the hillside", "丘の上のパン"),
    words(
      "从孩子手里的饼，到众人吃饱后留下的零碎，中间发生了哪些事？",
      "Follow the bread from the boy to the leftover pieces. What happened in between?",
      "少年のパンから食べ残りのかけらまで、どんなことが起きましたか。",
    ),
    ["John.6.9", 1, 10],
    ["Matt.14.19", 13, 21],
    ["John.6.13", 11, 15],
  ),
  scene(
    "vine",
    words("葡萄树与枝子", "Vine and branches", "ぶどうの木と枝"),
    words(
      "枝子怎样结果子？将「常在」与「彼此相爱」放在一起读。",
      "How does a branch bear fruit? Read abiding alongside the command to love one another.",
      "枝はどう実を結びますか。「つながっている」と「互いに愛する」を重ねて読みましょう。",
    ),
    ["John.15.4", 1, 4],
    ["John.15.5", 5, 11],
    ["John.15.12", 12, 17],
  ),
  scene(
    "city",
    words("遥望耶路撒冷", "Facing Jerusalem", "エルサレムを望む"),
    words(
      "诗人为城求平安，耶稣望城流泪。使徒又要从这座城出发，走到哪里？",
      "The psalmist prays for peace and Jesus weeps. How far will the witnesses go from this city?",
      "詩人は平和を祈り、イエスは涙を流します。証人たちはこの都からどこまで行くでしょう。",
    ),
    ["Ps.122.6", 1, 9],
    ["Luke.19.41", 28, 44],
    ["Acts.1.8", 1, 12],
  ),
];

export type StudyScene = (typeof STUDY_ART)[number];
export function artForVerse(book: string, chapter: number, verse: number, end = verse) {
  const prefix = book + "." + chapter + ".";
  return STUDY_ART.find((item) =>
    item.anchors.some(
      ([ref, first, last]) => ref.startsWith(prefix) && verse <= last && end >= first,
    ),
  );
}
