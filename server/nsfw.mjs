// 生成结果的 NSFW 自动判断。
//
// 只依据提示词与 LoRA 名称做保守的文本判定，不分析图片像素。
// 明确成人标签直接命中；暗示性标签需要多个同时出现才标记。
// loli、shota 是角色与画风标签，不构成成人内容证据，因此不参与命中。

const EXPLICIT = [
  "nsfw",
  "explicit",
  "porn",
  "pornographic",
  "hentai",
  "erotic",
  "sex",
  "sexual",
  "nude",
  "nudity",
  "naked",
  "topless",
  "nipples",
  "areola",
  "pussy",
  "vagina",
  "vulva",
  "penis",
  "cock",
  "semen",
  "cum",
  "orgasm",
  "masturbation",
  "ejaculation",
  "fellatio",
  "cunnilingus",
  "anal",
  "vaginal",
  "genitals",
  "genitalia",
  "erection",
  "bdsm",
  "bondage",
  "shibari",
  "裸体",
  "全裸",
  "裸露",
  "性交",
  "性爱",
  "色情",
  "情色",
  "乳头",
  "阴部",
  "阴道",
  "阴茎",
  "精液",
  "自慰",
  "口交",
  "肛交",
  "捆绑",
  "调教",
  "成人内容",
  "18禁",
];

const SUGGESTIVE = [
  "lingerie",
  "underwear",
  "panties",
  "bikini",
  "swimsuit",
  "cleavage",
  "breasts",
  "boobs",
  "seductive",
  "sensual",
  "suggestive",
  "undressing",
  "revealing",
  "内裤",
  "内衣",
  "比基尼",
  "泳装",
  "胸部",
  "乳沟",
  "性感",
  "诱惑",
];

function normalize(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[_\-]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(
      /\b(?:no|without|not|never|non)\s+(?:nudity|nude|nsfw|explicit|sexual|sex|topless|lingerie|underwear|panties|bikini|cleavage|breasts|boobs)\b/g,
      " ",
    )
    .replace(/(?:没有|不要|无)\s*(?:裸露|裸体|裸|色情|成人内容|内衣|内裤|比基尼|泳装|乳沟|胸部)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function asciiTerm(term) {
  return new RegExp(`(^|[^a-z0-9])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9]|$)`);
}

function hasTerm(text, term) {
  if (/[^\x00-\x7f]/.test(term)) {
    return text.includes(term);
  }
  return asciiTerm(term).test(text);
}

export function detectNsfw({ prompt = "", loras = [] } = {}) {
  const loraText = loras
    .map((item) => `${item.label ?? ""} ${item.id ?? ""} ${item.trigger ?? ""}`)
    .join(" ");
  const text = normalize(`${prompt} ${loraText}`);
  const explicit = EXPLICIT.filter((term) => hasTerm(text, term));
  if (explicit.length > 0) {
    return { nsfw: true, matches: explicit, reason: "explicit" };
  }
  const suggestive = [...new Set(SUGGESTIVE.filter((term) => hasTerm(text, term)))];
  if (suggestive.length >= 2) {
    return { nsfw: true, matches: suggestive, reason: "suggestive" };
  }
  return { nsfw: false, matches: suggestive, reason: "" };
}
