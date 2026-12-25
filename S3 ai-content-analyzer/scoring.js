// All scoring happens here, in plain code. Gemini never sets a score.
// It only says what the text claims and what it saw in the footage.

// Names that are also everyday words in other languages ("veo" in Spanish, "suno" in Hindi)
// only count when a version number or "AI" follows them.
const TOOLS =
  "google veo|veo ?[23](?:\\.\\d)?|openai sora|sora ?2|sora ai|kling|runway ?(?:ml|gen)|midjourney|suno ?(?:ai|v\\d)|udio|" +
  "elevenlabs|heygen|synthesia|pika labs|hailuo|seedance|nano ?banana|stable diffusion|comfyui|higgsfield|invideo|grok imagine|dall-?e";
const AI = "a\\.?i\\.?|artificial intelligence";

const DENIAL = new RegExp(
  `\\b(?:no|not|without|zero|never|isn't|non)[\\s-]+(?:(?:any|the|use|using|help|of)\\s+){0,3}(?:${AI})(?!\\w)`,
  "i"
);

// "AI" must be in capitals, because "ai" is a word in Italian and other languages. The words after it can be in any case.
const anyCase = (source) => source.replace(/\\.|[a-z]/g, (c) => (c.length > 1 ? c : `[${c}${c.toUpperCase()}]`));
const afterAI = (source) => new RegExp(`\\bAI${anyCase(source)}\\b`, "u");

const PATTERNS = [
  // Phrases that say the content itself was made with AI.
  ["strong", new RegExp(`\\b(?:made|created|generated|produced|animated)\\s+(?:\\w+\\s+){0,2}?(?:with|by|using|in)\\s+(?:\\w+\\s+){0,3}?(?:${AI}|${TOOLS})(?![\\w])`, "iu")],
  ["strong", /\bA\.?I\.?[\s-]?(?:generated|made|created|animated)\b/iu],
  ["strong", afterAI("\\s+(?:short\\s+|music\\s+|animated\\s+|cinematic\\s+)?(?:films?|movies?|animations?|videos?|shorts|covers?|stor(?:y|ies)|trailers?)")],
  ["strong", /#ai_?(?:generated|video|videos|film|art|animation|shorts?|music|movie|story|cinema|baby)\b/iu],
  // An AI video, image or voice tool is named.
  ["tool", new RegExp(`(?<![\\p{L}\\p{N}])#?(?:${TOOLS}|#veo\\d?|#sora\\d?)(?![\\p{L}])`, "iu")],
  // AI comes up in any way. Capitals only, because "ai" is a word in several languages.
  ["weak", /(?<![\p{L}\p{N}])(?:AI|A\.I\.)(?![\p{L}\p{N}])|\bartificial intelligence\b|#ai\b/u],
];

const RANK = { strong: 3, tool: 2, weak: 1 };

/** Find AI mentions in one piece of text. Returns the kind and a short quote for each. */
export function findMentions(text, field) {
  const found = [];
  for (const [kind, pattern] of PATTERNS) {
    const m = pattern.exec(text || "");
    if (!m) continue;
    const from = Math.max(0, m.index - 50);
    const quote = text.slice(from, m.index + m[0].length + 50).replace(/\s+/g, " ").trim();
    const nearby = text.slice(Math.max(0, m.index - 25), m.index + m[0].length);
    found.push({ kind: DENIAL.test(nearby) || NOT_AI.test(nearby) ? "denial" : kind, field, quote });
  }
  // Keep the strongest hit and drop repeats of the same quote.
  return found.filter((f, i) => found.findIndex((g) => g.quote === f.quote) === i).slice(0, 2);
}

export function mentionsIn(video) {
  return [
    ...findMentions(video.title, "title"),
    ...findMentions(video.description, "description"),
    ...findMentions((video.keywords || []).join(", "), "tags"),
  ];
}

const words = (title) => new Set((title.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []).filter((w) => w.length > 2));

/** Share of titles that closely match another title on the same channel, from 0 to 1. */
export function similarTitleShare(titles) {
  const sets = titles.map(words).filter((s) => s.size >= 2);
  if (sets.length < 4) return null;
  const alike = sets.filter((a, i) =>
    sets.some((b, j) => {
      if (i === j) return false;
      const shared = [...a].filter((w) => b.has(w)).length;
      return shared / (a.size + b.size - shared) >= 0.5;
    })
  );
  return alike.length / sets.length;
}

/** Videos posted per week, from the ages on the channel page. */
export function postsPerWeek(ages) {
  const known = ages.filter((a) => a !== null);
  if (known.length < 3) return null;
  const recent = known.filter((a) => a <= 28);
  const reachesBack = known.length > recent.length;
  const weeks = reachesBack ? 4 : Math.max(Math.max(...known), 1) / 7;
  return Math.round((recent.length / weeks) * 10) / 10;
}

// ---------- Does the channel make AI content, or only talk about AI? ----------

const MAKE = "(?:creat|mak|made|generat|produc|animat|craft|build|bring|brought|tell|visuali[sz])\\w*";

// The channel's content is made with AI: "AI-generated stories", "made with Kling", "we use AI to create films".
const MAKES_AI = [
  PATTERNS[0][1],
  PATTERNS[1][1],
  new RegExp(`\\b(?:us(?:e|es|ing)|with|through|via|by|power of)\\s+(?:the\\s+)?(?:\\w+\\s+)?(?:${AI}|${TOOLS})(?:\\s+(?:tools?|technology))?\\s+(?:to|and|we|i)\\s+(?:\\w+\\s+)?${MAKE}`, "iu"),
  new RegExp(`\\b${MAKE}\\s+(?:\\w+\\s+){0,4}?(?:with|by|using|through|via)\\s+(?:\\w+\\s+){0,3}?(?:${AI}|${TOOLS})(?!\\w)`, "iu"),
];
// Probably makes it: "AI short films every week", "AI artist". Ignored if the channel also teaches or covers AI.
const LIKELY_MAKES_AI = [
  PATTERNS[2][1],
  PATTERNS[3][1],
  afterAI("[\\s-](?:\\w+\\s+)?(?:content|art|artist|artwork|music|songs?|visuals|creator|filmmaker|filmmaking|storyteller|storytelling|cinema|dramas?|series)"),
];

const TEACH = "(?:teach\\w*|master(?:ing)?|learn\\w*|tutorials?|courses?|lessons?|guides?|how to|how you can|show(?:s|ing)? you|tips|tricks|reviews?|reviewing|news|updates|explain\\w*|explor(?:e|es|ing) (?:the|how|what|ai)|discuss\\w*|talk(?:s|ing)? about|test(?:s|ing)?|try(?:ing)?|earn\\w*|money|prompts?|detect\\w*|spot(?:ting)?|compar\\w*|help(?:s|ing)? you)";
const AI_WORD = `(?:${AI}|${TOOLS})(?!\\w)`;
// "how to make AI videos", "tutorials on Kling", "AI news", "AI video reviews".
const TEACHES_AI = [
  new RegExp(`\\b${TEACH}\\b.*?(?<!\\w)${AI_WORD}`, "iu"),
  new RegExp(`(?<!\\w)${AI_WORD}(?![\\s-]*(?:generated|made|created|animated))\\s+(?:\\w+\\s+){0,2}?${TEACH}\\b`, "iu"),
];
// "Learn history through AI-generated videos": AI is how it is made, not what is taught.
const TAUGHT_THROUGH_AI = new RegExp(
  `\\b${TEACH}\\b(?:(?!\\b(?:${MAKE}|us(?:e|es|ing))\\b).)*?\\b(?:(?:through|via|in)\\s+(?:\\w+\\s+){0,2}?(?:${AI})[\\s-]*(?:videos?|films?|animations?|stories|generated|made|created|animated)|` +
    `(?:with|using)\\s+(?:\\w+\\s+){0,2}?(?:${AI})[\\s-]*(?:generated|made|created|animated))`,
  "iu"
);

// "Not made with AI", "nothing here is AI-generated".
const NOT_AI = new RegExp(`\\b(?:not|never|no|none|nothing|without|zero|\\w+n['\u2019]t)\\b\\s+(?:(?!just |only |all )[\\w-]+\\s+){0,4}?${AI_WORD}`, "iu");

// "Which AI video tool is best?"
const AI_TOOLS = /\bAI\s+(?:\w+\s+)?(?:tools?|generators?|makers?|editors?)\b/i;

// "I build apps with AI" is about software, not videos.
const SOFTWARE = /\b(?:apps?|software|agents?|(?:chat)?bots?|websites?|saas|startups?|coding|code|automations?)\b/i;

/** The sentence where a channel says its own content is AI-made, or null. Teaching or covering AI does not count. */
export function aiStatement(description) {
  const sentences = (description || "").split(/(?<=[.!?])(?<!\bA\.I\.)\s+|[\n|\u2022]+/).map((t) => t.trim()).filter(Boolean);
  const teaches = (t) => TEACHES_AI.some((p) => p.test(t)) && !TAUGHT_THROUGH_AI.test(t);
  const own = sentences.filter((t) => !NOT_AI.test(t) && !SOFTWARE.test(t) && !teaches(t));
  const clear = own.find((t) => MAKES_AI.some((p) => p.test(t)));
  const likely = sentences.some(teaches) ? null : own.find((t) => LIKELY_MAKES_AI.some((p) => p.test(t)) && !AI_TOOLS.test(t));
  return (clear || likely)?.slice(0, 140) ?? null;
}

export function channelPattern(channel) {
  const share = similarTitleShare(channel.videos.map((v) => v.title));
  return {
    channel: channel.channel,
    videos_read: channel.videos.length,
    posts_per_week: postsPerWeek(channel.videos.map((v) => v.age_days)),
    similar_titles_percent: share === null ? null : Math.round(share * 100),
    ai_mentions: findMentions(`${channel.description} ${channel.keywords}`, "channel description"),
    says_ai_made: aiStatement(channel.description),
    sample_titles: channel.videos.slice(0, 6).map((v) => v.title),
  };
}

/** The four tags, and their colours. */
const TAGS = { "Confirmed AI": "red", "Likely AI": "red", "Not sure": "amber", "Unlikely": "green" };

const result = (verdict, score, reasons) => ({
  score,
  verdict,
  color: TAGS[verdict],
  badge: verdict,
  reasons: score === null || score === 100 ? reasons : [...reasons, `Score: ${score} out of 100`],
});

/**
 * Score one video from 0 to 100.
 * evidence = { details, channel, footage, claim, error }
 *   details: from get_video_details, or null if it could not be read
 *   channel: from get_channel_pattern, or null
 *   footage: from inspect_video, or null. Its points are worked out in footage.js
 *   claim: what Gemini read in the text (made_with_ai, unclear or no_ai), from judge.js, or undefined if that failed
 *   footageError: why the footage check failed, if it did
 *   error: why the details could not be read
 */
export function scoreVideo({ details, channel, footage, claim, error, footageError }) {
  const reasons = [];
  let score = 0;
  const add = (points, reason) => {
    score += points;
    reasons.push(points ? `${reason} (${points > 0 ? "+" : ""}${points})` : reason);
  };

  if (!details) {
    return result("Not sure", null, [error || "YouTube did not return this video's details.", "This video could not be checked"]);
  }
  if (details.label) {
    return result("Confirmed AI", 100, [`YouTube shows an AI label: "${details.label}". It can apply to part of the video.`]);
  }

  // Normally Gemini has judged the text. If that request failed, a word match counts as unclear.
  const match = details.mentions.filter((m) => m.kind !== "denial").sort((a, b) => RANK[b.kind] - RANK[a.kind])[0];
  const answer = claim ? claim.answer : match ? "unclear" : "no_ai";
  const source = claim ? claim : { quote: match?.quote, field: match?.field, reason: "Gemini did not check this text." };
  const quoted = source.quote ? `: "${source.quote}" in the ${source.field}` : "";
  if (answer === "made_with_ai") add(60, `Says it was made with AI${quoted}`);
  else if (answer === "unclear") add(30, `May be made with AI, but the text is unclear${quoted}. ${source.reason}`);
  else if (match && claim) reasons.push(`Mentions AI, but does not say this video was made with it. ${claim.reason}`);
  if (/captured with a camera/i.test(details.how_made || "")) add(-30, "YouTube shows it was captured with a camera");

  const channelQuote = claim ? claim.channel_quote : channel?.says_ai_made;
  if (channel) {
    if (channel.posts_per_week >= 14) add(15, `Channel posts about ${channel.posts_per_week} videos a week`);
    else if (channel.posts_per_week >= 7) add(8, `Channel posts about ${channel.posts_per_week} videos a week`);
    if (channel.similar_titles_percent >= 50) add(15, `${channel.similar_titles_percent}% of the channel's recent titles are near copies`);
    else if (channel.similar_titles_percent >= 30) add(8, `${channel.similar_titles_percent}% of the channel's recent titles are alike`);
    if (channelQuote) add(40, `Channel says its content is AI-made: "${channelQuote}"`);
  }

  // Busy news, sport and TV channels also post a lot under similar titles, so that must not turn an unclear mention into Likely AI.
  // This comes before the footage, so footage points always count in full.
  if (score >= 60 && answer === "unclear" && !channelQuote) {
    score = 59;
    reasons.push("The text is unclear and posting habits prove nothing, so they are held at 59 together");
  }

  const other = score;
  if (footage) {
    add(footage.points, footage.reason);
    reasons.push(...footage.details);
  } else if (footageError) reasons.push(`The footage check failed, so it added no points. ${footageError}`);

  // Show the sum, so it is clear what the footage did to the score.
  const sum = other + (footage?.points || 0);
  score = Math.max(0, Math.min(99, sum)); // 100 is kept for YouTube's own label.
  if (footage) {
    const limit = sum < 0 ? " The lowest score is 0." : sum > 99 ? " The highest score is 99." : "";
    reasons.push(`Text and channel ${other}, footage ${footage.points > 0 ? "+" : ""}${footage.points}.${limit}`);
  }

  const missing = [!channel && "The channel could not be read", !footage && !footageError && "The footage was not checked"].filter(Boolean);
  if (score >= 60) return result("Likely AI", score, reasons);
  if (score >= 20) return result("Not sure", score, [...reasons, ...missing]);
  return result("Unlikely", score, [...(reasons.length ? [] : ["No sign of AI was found"]), ...reasons, ...missing]);
}
