// Runs on the YouTube page. Reads the page and YouTube's own data, and draws the badges.
// It never sees the Gemini key and never talks to Gemini.
(() => {
  // ---------- Small helpers ----------

  /** Pull a JSON object such as `ytInitialData = {...}` out of a page's HTML. */
  function extractJson(html, name) {
    const marker = new RegExp(`${name}(?:"\\])?\\s*=\\s*\\{`, "g");
    let match;
    while ((match = marker.exec(html))) {
      const start = marker.lastIndex - 1;
      let depth = 0;
      let inString = false;
      for (let i = start; i < html.length; i++) {
        const c = html[i];
        if (inString) {
          if (c === "\\") i++;
          else if (c === '"') inString = false;
        } else if (c === '"') inString = true;
        else if (c === "{") depth++;
        else if (c === "}" && --depth === 0) {
          try {
            return JSON.parse(html.slice(start, i + 1));
          } catch {
            break; // Not the real data; try the next match.
          }
        }
      }
    }
    return null;
  }

  /** Collect every value stored under `key`, at any depth. */
  function findAll(node, key, out = []) {
    if (node && typeof node === "object") {
      for (const k in node) {
        if (k === key) out.push(node[k]);
        else findAll(node[k], key, out);
      }
    }
    return out;
  }

  const textOf = (t) => t?.content ?? t?.simpleText ?? t?.runs?.map((r) => r.text).join("") ?? "";

  async function fetchPage(path) {
    // hl=en asks YouTube for English text, so labels can be matched in any account language.
    const url = `${path}${path.includes("?") ? "&" : "?"}hl=en`;
    const get = () => fetch(url, { signal: AbortSignal.timeout(30000) });
    let res;
    try {
      // A single request can fail while the page is still loading, so try once more.
      res = await get().catch(() => new Promise((r) => setTimeout(r, 1500)).then(get));
    } catch {
      // This also happens when YouTube sends the request to its "unusual traffic" page.
      throw new Error("YouTube did not answer or blocked this request.");
    }
    if (!res.ok) throw new Error(`YouTube returned status ${res.status}`);
    return res.text();
  }

  /** "6 days ago" or "3 weeks ago" becomes a number of days. */
  function ageInDays(text) {
    const m = /(\d+)\s*(second|minute|hour|day|week|month|year)s?\s+ago/i.exec(text || "");
    if (!m) return null;
    const unit = { second: 1 / 86400, minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7, month: 30, year: 365 };
    return Number(m[1]) * unit[m[2].toLowerCase()];
  }

  // ---------- Tool: scan_page ----------

  // Every kind of video card YouTube uses: home, search, subscriptions, channels, playlists, history,
  // the suggestions next to a video, and Shorts.
  const CARD = [
    "ytd-rich-item-renderer",
    "ytd-video-renderer",
    "ytd-grid-video-renderer",
    "ytd-compact-video-renderer",
    "ytd-playlist-video-renderer",
    "ytd-playlist-panel-video-renderer",
    "ytd-channel-video-player-renderer",
    "ytd-reel-item-renderer",
    "yt-lockup-view-model",
    "ytm-shorts-lockup-view-model-v2",
    "ytm-shorts-lockup-view-model",
  ].join(", ");

  /** All cards on the page. Some card types sit inside others, so keep only the outermost. */
  const cards = () => [...document.querySelectorAll(CARD)].filter((c) => !c.parentElement?.closest(CARD));

  const shortIdIn = (path) => /^\/shorts\/([\w-]+)/.exec(path)?.[1] || null;

  function videoIdOf(card) {
    if (card.closest("ytd-ad-slot-renderer") || card.querySelector("ytd-ad-slot-renderer, ytd-in-feed-ad-layout-renderer")) return null;
    const link = card.querySelector('a[href^="/watch?"], a[href^="/shorts/"]');
    if (!link) return null;
    const url = new URL(link.getAttribute("href"), "https://www.youtube.com");
    const short = shortIdIn(url.pathname);
    if (short) return short;
    // A link with a list is normally a mix or playlist, not one video. Inside an open playlist it is a video.
    const inPlaylist = location.pathname === "/playlist" || card.matches("ytd-playlist-panel-video-renderer");
    return url.searchParams.has("list") && !inPlaylist ? null : url.searchParams.get("v");
  }

  const clean = (node) => (node?.textContent || "").replace(/\s+/g, " ").trim();
  const firstLine = (node) => (node?.textContent || "").trim().split("\n")[0].trim();

  function readCard(card) {
    const id = videoIdOf(card);
    if (!id) return null;
    const title =
      clean(card.querySelector("#video-title")) || // First, because chapter lists in search results also have h3 titles.
      card.querySelector("h3[title]")?.getAttribute("title") ||
      clean(card.querySelector("h3, #title"));
    if (!title) return null;
    // Cards on a channel's own page show views where other pages show the channel name.
    const onChannel = /^\/(@|channel\/|c\/|user\/)/.test(location.pathname);
    const meta = onChannel ? "" : clean(card.querySelector('[class*="ContentMetadataViewModelMetadataText"]'));
    const channel = meta || firstLine(card.querySelector("ytd-channel-name, #byline"));
    const badges = [
      ...card.querySelectorAll(
        'yt-thumbnail-badge-view-model, [class*="BadgeShapeText"], ytd-thumbnail-overlay-time-status-renderer'
      ),
    ].map((e) => e.textContent.trim());
    const isShort = Boolean(card.querySelector('a[href^="/shorts/"]'));
    const duration =
      badges.find((b) => /^\d+(:\d\d)+$/.test(b)) ||
      (badges.some((b) => /live/i.test(b)) ? "LIVE" : isShort ? "Short" : "");
    return { video_id: id, title, channel, duration };
  }

  /** The id of the video or Short that is open on this page, if any. */
  function currentId() {
    if (location.pathname === "/watch") return new URLSearchParams(location.search).get("v");
    return shortIdIn(location.pathname) || /^\/live\/([\w-]+)/.exec(location.pathname)?.[1] || null;
  }

  function readCurrent() {
    const id = currentId();
    if (!id) return null;
    const short = shortIdIn(location.pathname);
    const title =
      clean(document.querySelector(short ? "yt-shorts-video-title-view-model" : "ytd-watch-metadata h1")) ||
      document.title.replace(/^\(\d+\)\s*/, "").replace(/ - YouTube$/, "");
    const channel = short
      ? clean(document.querySelector("yt-reel-channel-bar-view-model a"))
      : firstLine(document.querySelector("ytd-watch-metadata ytd-channel-name"));
    return { video_id: id, title, channel, duration: short ? "Short" : "", now_playing: true };
  }

  /** The first video or Short listed on the page. */
  function readFirst() {
    for (const card of cards()) {
      if (!card.getClientRects().length) continue; // YouTube keeps earlier pages in the document, hidden.
      const video = readCard(card);
      if (video) return video;
    }
    return null;
  }

  /** One video: the one that is open, or else the first one on the page. */
  async function scanPage() {
    for (let i = 0; i < 10; i++) {
      const video = readCurrent() || readFirst();
      if (video) return [video];
      await new Promise((r) => setTimeout(r, 500)); // The page may still be loading.
    }
    return [];
  }

  // ---------- Tool: get_video_details ----------

  /** Read YouTube's own disclosure, shown as "How this was made" in the description. */
  function readDisclosure(data) {
    const results = data?.contents?.twoColumnWatchNextResults?.results?.results?.contents || [];
    const info = results.find((c) => c.videoPrimaryInfoRenderer)?.videoPrimaryInfoRenderer;
    const badges = (info?.badges || []).map((b) => b.metadataBadgeRenderer?.accessibilityData?.label || "");

    // Read only the disclosure row. The same panel can also hold YouTube's own
    // "AI-generated video summary", which says nothing about the video.
    const panel = (data?.engagementPanels || [])
      .map((p) => p.engagementPanelSectionListRenderer?.content?.structuredDescriptionContentRenderer)
      .find(Boolean);
    const rows = findAll(panel, "listItemViewModel")
      .filter((r) => /^how this (content )?was made$/i.test(textOf(r.title).trim()))
      .map((r) => textOf(r.trailingLabel) || textOf(r.subtitle))
      .filter(Boolean);
    const older = findAll(panel, "howThisWasMadeSectionViewModel").map(
      (s) => textOf(s.bodyHeader) || textOf(s.bodyText)
    );

    const all = [...rows, ...older, ...badges].filter(Boolean);
    const label = all.find((t) => /made with ai|altered or synthetic|digitally generated/i.test(t)) || null;
    return { label, how_made: [...rows, ...older].filter(Boolean).join("; ") || null };
  }

  function parseWatchPage(html, id) {
    const player = extractJson(html, "ytInitialPlayerResponse");
    const data = extractJson(html, "ytInitialData");
    const results = data?.contents?.twoColumnWatchNextResults?.results?.results?.contents || [];
    const primary = results.find((c) => c.videoPrimaryInfoRenderer)?.videoPrimaryInfoRenderer;
    const secondary = results.find((c) => c.videoSecondaryInfoRenderer)?.videoSecondaryInfoRenderer;
    const owner = secondary?.owner?.videoOwnerRenderer;
    // YouTube sometimes leaves the player data out. The page data then still has what is needed.
    const details = player?.videoDetails || {
      title: textOf(primary?.title),
      author: textOf(owner?.title),
      channelId: owner?.navigationEndpoint?.browseEndpoint?.browseId,
      shortDescription: textOf(secondary?.attributedDescription),
    };
    if (!details.title || !details.channelId || !primary) {
      const why = player?.playabilityStatus?.reason;
      throw new Error(`YouTube did not return this video's details${why ? `: ${why}` : ""}.`);
    }
    const micro = player?.microformat?.playerMicroformatRenderer || {};
    return {
      video_id: id,
      title: details.title,
      channel: details.author,
      channel_id: details.channelId,
      seconds: Number(details.lengthSeconds) || 0,
      description: details.shortDescription || "",
      keywords: details.keywords || [],
      category: micro.category || null,
      published: micro.publishDate?.slice(0, 10) || null,
      ...readDisclosure(data),
    };
  }

  const getVideo = async ({ id }) => parseWatchPage(await fetchPage(`/watch?v=${encodeURIComponent(id)}`), id);

  // ---------- Tool: get_channel_pattern ----------

  function parseChannelPage(html) {
    const data = extractJson(html, "ytInitialData");
    const meta = data?.metadata?.channelMetadataRenderer;
    if (!meta) throw new Error("YouTube did not return this channel's page.");
    const tab = (data.contents?.twoColumnBrowseResultsRenderer?.tabs || [])
      .map((t) => t.tabRenderer)
      .find((t) => t?.selected);
    const videos = (tab?.content?.richGridRenderer?.contents || [])
      .map((c) => c.richItemRenderer?.content)
      .filter(Boolean)
      .map((c) => {
        const lockup = c.lockupViewModel?.metadata?.lockupMetadataViewModel;
        if (lockup) {
          const parts = findAll(lockup.metadata, "metadataParts").flat();
          const age = parts.map((p) => ageInDays(p.accessibilityLabel) ?? ageInDays(textOf(p.text)));
          return { title: textOf(lockup.title), age_days: age.find((a) => a !== null) ?? null };
        }
        const short = c.shortsLockupViewModel;
        if (short) return { title: textOf(short.overlayMetadata?.primaryText), age_days: null };
        const old = c.videoRenderer;
        if (old) return { title: textOf(old.title), age_days: ageInDays(textOf(old.publishedTimeText)) };
        return null;
      })
      .filter((v) => v?.title);
    return { channel: meta.title, description: meta.description || "", keywords: meta.keywords || "", videos };
  }

  const getChannel = async ({ channelId }) =>
    parseChannelPage(await fetchPage(`/channel/${encodeURIComponent(channelId)}/videos`));

  // ---------- Tool: highlight_videos ----------

  let verdicts = new Map();

  // One tooltip for all badges, placed on the page itself so that narrow cards and shelves cannot cut it off.
  const tip = document.createElement("div");
  tip.className = "avh-tip";
  let tipOwner = null;

  function showTip(badge, reasons) {
    tip.replaceChildren(
      ...reasons.map((reason) => {
        const line = document.createElement("div");
        line.textContent = reason;
        return line;
      })
    );
    document.body.append(tip);
    tipOwner = badge;
    const at = badge.getBoundingClientRect();
    const below = at.bottom + 6;
    const top = below + tip.offsetHeight > window.innerHeight ? at.top - tip.offsetHeight - 6 : below;
    tip.style.top = `${Math.max(8, top)}px`;
    tip.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - tip.offsetWidth - 8))}px`;
  }

  function hideTip() {
    tip.remove();
    tipOwner = null;
  }
  window.addEventListener("scroll", hideTip, { passive: true, capture: true });

  function makeBadge(v) {
    const badge = document.createElement("div");
    badge.className = "avh-badge";
    badge.dataset.id = v.video_id;
    badge.dataset.stamp = v.stamp;
    const label = document.createElement("span");
    label.className = "avh-label";
    label.textContent = v.badge;
    badge.append(label);
    badge.addEventListener("mouseenter", () => showTip(badge, v.reasons));
    badge.addEventListener("mouseleave", hideTip);
    return badge;
  }

  /** Give `host` the badge for this verdict, or clear it when there is none. Returns true if it has a badge. */
  function mark(host, verdict, prepend = false) {
    const badge = host.querySelector(":scope > .avh-badge");
    if (!verdict) {
      badge?.remove();
      if (host.hasAttribute("data-avh")) host.removeAttribute("data-avh");
      return false;
    }
    if (host.getAttribute("data-avh") !== verdict.color) host.setAttribute("data-avh", verdict.color);
    if (badge?.dataset.id !== verdict.video_id || badge.dataset.stamp !== verdict.stamp) {
      badge?.remove();
      host[prepend ? "prepend" : "append"](makeBadge(verdict));
    }
    return true;
  }

  /** Hovering over a video opens a preview player on top of it, which hides the badge. Put the same badge on the player. */
  const PREVIEW = "ytd-video-preview";
  function drawPreviewBadge() {
    for (const preview of document.querySelectorAll(PREVIEW)) mark(preview, verdicts.get(videoIdOf(preview)));
  }

  /** Match badges to the videos now on the page. YouTube reuses thumbnails, so this runs often. */
  function drawBadges() {
    const drawn = new Set();
    for (const card of cards()) {
      const verdict = verdicts.get(videoIdOf(card));
      if (mark(card, verdict)) drawn.add(verdict.video_id);
    }
    // The open video gets its badge above the title. An open Short gets it on the player.
    const open = verdicts.get(currentId());
    const short = shortIdIn(location.pathname);
    for (const title of document.querySelectorAll("ytd-watch-metadata #title:has(> h1)")) {
      if (mark(title, short ? null : open, true)) drawn.add(open.video_id);
    }
    for (const player of document.querySelectorAll("ytd-reel-video-renderer-cow, ytd-reel-video-renderer")) {
      const active = short && player.querySelector("ytd-player");
      if (mark(player, active ? open : null)) drawn.add(open.video_id);
    }
    drawPreviewBadge();
    if (tipOwner && !tipOwner.isConnected) hideTip();
    return drawn.size;
  }

  let timer = null;
  const observer = new MutationObserver((changes) => {
    // The preview must not wait, or the badge would blink out when it opens.
    if (changes.some((c) => c.type === "attributes" && c.target.closest(PREVIEW))) drawPreviewBadge();
    if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        drawBadges();
      }, 300);
    }
  });

  function highlight({ videos }) {
    const stamp = String(Date.now());
    verdicts = new Map(videos.map((v) => [v.video_id, { ...v, stamp }]));
    const drawn = drawBadges();
    observer.disconnect();
    if (verdicts.size) {
      observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
    }
    return { highlighted: drawn };
  }

  // ---------- One copy at a time ----------

  // Reloading the extension leaves the old copy of this script running in open tabs. Two copies would keep
  // replacing each other's badges, which flickers. So a new copy tells the old one to stop, and clears its badges.
  const TAKEOVER = "avh-takeover";
  document.dispatchEvent(new CustomEvent(TAKEOVER));
  document.querySelectorAll(".avh-badge, .avh-tip").forEach((e) => e.remove());
  document.querySelectorAll("[data-avh]").forEach((e) => e.removeAttribute("data-avh"));
  document.addEventListener(
    TAKEOVER,
    () => {
      observer.disconnect();
      clearTimeout(timer);
      verdicts = new Map();
      hideTip();
    },
    { once: true }
  );

  // ---------- Messages from the side panel ----------

  const handlers = { ping: () => true, scanPage, getVideo, getChannel, highlight };

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    const handler = handlers[message?.type];
    if (!handler) return;
    Promise.resolve()
      .then(() => handler(message))
      .then((value) => reply({ ok: true, value }))
      .catch((error) => reply({ ok: false, error: error.message }));
    return true; // Keeps the channel open for the async reply.
  });
})();
