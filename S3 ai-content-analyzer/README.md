# AI Video Highlighter

A Chrome extension that checks the YouTube video you have open, estimates whether it is AI-generated, and tags it with reasons. A Gemini agent picks the tools to call. The score is worked out in code.

## Install

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose this folder.
3. Click the extension's icon to open the side panel. Settings opens first.
4. Create a Gemini key at https://aistudio.google.com/apikey, paste it, click **Test key**, then **Save**.

## Use

1. Open any page on www.youtube.com. See **Where it works** below.
2. Click **Check this video**. Tick the footage box first if you want Gemini to watch 15 seconds of it.
3. Keep the panel open and stay on the page until the scan finishes.
4. Hover over a badge to see the reasons. Click **Copy full log** to copy every query as JSON.

## Where it works

| Page | Which video gets checked |
|---|---|
| A video | Only the open video, not the suggestions next to it. Its badge is above the title |
| A Short | The Short that is open. Check again after you move to the next one |
| Home, search, subscriptions, history, channels, playlists | The first video or Short on the page |

Moving to another page does not start a new scan. Click **Check this video** again there.

## Badges

| Tag | Colour | Meaning |
|---|---|---|
| Confirmed AI | Red | YouTube shows its own AI label |
| Likely AI | Red | Score of 60 or more |
| Not sure | Amber | Score of 20 to 59 |
| Unlikely | Green | Score below 20. Little or no sign of AI was found, which is not proof. The reasons say if the footage was not checked |

## Steps

| Tool | What it does |
|---|---|
| `read_video` | Finds the video, then reads YouTube's AI label, the text and the channel |
| `check_text` | A separate Gemini request: does the text say it was made with AI? |
| `check_footage` | A separate Gemini request: are there AI signs in the footage? Only if you tick the box |
| `show_result` | Works out the score in code and puts the tag on the page |

Gemini chooses the calls, and the two checks run at the same time. A normal check takes 5 Gemini requests with footage, or 4 without. With YouTube's AI label it takes 1. If Gemini skips a step, the extension runs it anyway. The summary is written in code from the real results.

If you checked a video without its footage, click **Check the footage too** under the result. That sends 1 request, adds the footage points to the same score, and updates the result and the tag. The button also appears if the footage check failed.

## How the score works

| Evidence | Points |
|---|---|
| YouTube's own AI label | Confirmed, 100 |
| The text says this video was made with AI | +60 |
| The text is unclear about it | +30 |
| No AI: nothing says this video was made with AI, or it is only about AI | 0 |
| Channel posts 7 or more / 14 or more videos a week | +8 / +15 |
| 30% or more / 50% or more of recent titles are alike | +8 / +15 |
| Channel description says its own content is AI-made | +40 |
| Footage: AI signs seen | up to +60, see below |
| Footage: clearly real filming and no AI signs | -10 |
| YouTube shows "captured with a camera" | -30 |

One video is checked at a time. If it has YouTube's AI label, it is confirmed at once and the scan ends there. Otherwise its title, description, tags and channel are checked, and its footage if you tick the box.

Posting often and using similar titles cannot lift an unclear text to Likely AI, because news and TV channels do that too. Those points are held at 59 together. Footage points are added after that, so they always count in full, up to the limits of 0 and 99. The result shows the sum, and says why if the footage check failed.

One separate Gemini request reads the text and answers made with AI, unclear or no AI. The prompt is in `judge.js`. Every quote it gives is checked against the real text, and an answer with a made-up quote counts as unclear. If the request fails, any AI word that the code finds counts as unclear.

### Footage check

Gemini watches one continuous 15-second clip from the middle of the video, or the whole video if it is shorter. It first says what kind of clip it is (real filming, animation, game or screen, cannot tell), then compares characters and objects between shots and lists each sign it sees. The result shows which part was watched, and in the side panel you can click it to open the video there.

| Sign | Clear | Slight |
|---|---|---|
| One detail changes between shots, such as an outfit | +30 | +10 |
| Two or more different details clearly change | +60 | |
| Shapes melt or change | +30 | +10 |
| Wrong hands or faces | +30 | +10 |
| Odd movement | +20 | +5 |
| Unreadable text | +15 | +5 |
| Synthetic voice | +10 | +5 |
| Skin too smooth (real filming only) | +5 | 0 |

The footage total stops at 60. Pictures and clips from other videos, shown as examples, should not count. A synthetic voice does not count if YouTube says the video is auto-dubbed. Things that look normal never take points away, and animation with no signs scores 0. The prompt and points are in `footage.js`. `scoring.js` does the rest. The points are hand-picked, not measured against a test set.

## Your key and data

- The key is stored in this Chrome profile, unencrypted, and sent only to Google. It never appears in the log. Remove it before you share the profile.
- Video titles, channel names and parts of video and channel descriptions from the page you scan are sent to Gemini. On Google's free tier, Google may use that data to improve its products.
- The copied log names the video you checked. Read it before you submit it.

## Limits

- Results are estimates, not proof. Many AI videos carry no label.
- Ads, mixes and links to whole playlists are skipped.
- YouTube Music, YouTube Studio and the mobile site (m.youtube.com) are not supported.
- If YouTube asks you to "confirm you're not a bot", the scan stops with an error. Sign in, wait a few minutes and try again.
- A YouTube redesign could break the scan. The page-reading code is all in `content.js`.
- The free tier limits requests per minute. The extension waits and tries again when it reaches that limit.
- For personal demo use, not public release.

## Files

| File | Job |
|---|---|
| `manifest.json` | Permissions and setup |
| `background.js` | Opens the side panel |
| `panel.html`, `panel.css`, `panel.js` | Side panel, settings, results and log |
| `agent.js` | The Gemini loop and the four tools |
| `footage.js` | The clip, prompt and points of the footage check |
| `judge.js` | The prompt that judges titles and descriptions, and the quote check |
| `gemini.js` | Gemini requests and retries |
| `scoring.js` | AI mentions, channel pattern and score |
| `content.js`, `content.css` | Reads YouTube and draws the badges |
