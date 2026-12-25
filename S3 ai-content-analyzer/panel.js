// The side panel: settings, the Scan button, results and the log.
import { addFootage, runAgent, tagVideo } from "./agent.js";
import { DEFAULT_MODEL, redact, testKey } from "./gemini.js";

const $ = (id) => document.getElementById(id);
const settings = { key: "", model: DEFAULT_MODEL };
let run = { log: [], results: [], summary: "", started: null };
let controller = null;
let busy = false;

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // Titles come from strangers, so never use innerHTML.
  return node;
}

function say(id, text, isError = false) {
  $(id).textContent = text;
  $(id).classList.toggle("error", isError);
}

// ---------- Settings ----------

function showSettings(open) {
  $("settings").hidden = !open;
  $("scanner").hidden = open;
  $("toggle-settings").textContent = open ? "Back to scan" : "Settings";
  $("toggle-settings").hidden = open && !settings.key;
  if (open) {
    $("key").value = "";
    $("key").placeholder = settings.key ? "Paste a new key to replace the saved one" : "Paste your key";
    say("key-state", settings.key ? "A key is saved." : "No key is saved. Create one at aistudio.google.com/apikey.");
    $("model").value = settings.model;
    $("remove").disabled = !settings.key;
  }
}

$("toggle-settings").addEventListener("click", () => {
  say("settings-message", "");
  showSettings($("settings").hidden);
});

$("settings-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const key = $("key").value.trim() || settings.key;
  if (!key) return say("settings-message", "Paste a key first.", true);
  settings.key = key;
  settings.model = $("model").value.trim().replace(/^models\//, "") || DEFAULT_MODEL;
  await chrome.storage.local.set(settings);
  showSettings(true);
  say("settings-message", "Saved.");
});

$("test").addEventListener("click", async () => {
  const key = $("key").value.trim() || settings.key;
  const model = $("model").value.trim().replace(/^models\//, "") || DEFAULT_MODEL;
  if (!key) return say("settings-message", "Paste a key first.", true);
  $("test").disabled = true;
  say("settings-message", "Testing…");
  try {
    await testKey(key, model);
    const unsaved = key !== settings.key || model !== settings.model;
    say("settings-message", `The key works with ${model}.${unsaved ? " Click Save to keep it." : ""}`);
  } catch (error) {
    say("settings-message", redact(error.message, key), true);
  }
  $("test").disabled = false;
});

$("remove").addEventListener("click", async () => {
  await chrome.storage.local.remove("key");
  settings.key = "";
  showSettings(true);
  say("settings-message", "Key removed.");
});

// ---------- The YouTube tab ----------

async function connectToPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab?.url ? new URL(tab.url) : null;
  if (url?.origin !== "https://www.youtube.com") {
    throw new Error("Open a www.youtube.com page in this window, then scan again.");
  }
  const send = async (type, args = {}) => {
    const answer = await chrome.tabs.sendMessage(tab.id, { ...args, type });
    if (!answer?.ok) throw new Error(answer?.error || "The YouTube page did not answer.");
    return answer.value;
  };
  try {
    await send("ping");
  } catch {
    await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ["content.css"] });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  }
  return send;
}

// ---------- Results and log ----------

function showResults() {
  $("results-section").hidden = !run.results.length;
  $("results").replaceChildren(
    ...run.results.map((r) => {
      const item = element("li");
      const score = r.score === null || r.verdict === "Confirmed AI" ? "" : ` · score ${r.score}`;
      item.append(element("div", `verdict ${r.color}`, r.verdict + score));
      const link = element("a", "", r.title);
      link.href = `https://www.youtube.com/watch?v=${encodeURIComponent(r.video_id)}`;
      link.target = "_blank";
      link.rel = "noopener";
      item.append(link, element("div", "note", [r.now_playing && "Open now", r.channel, r.duration].filter(Boolean).join(" · ")));
      const reasons = element("ul");
      for (const text of r.reasons) {
        const row = element("li", "", text === r.watched ? "" : text);
        if (text === r.watched) {
          // Opens the video at the start of the part that was checked.
          const part = element("a", "", text);
          part.href = `${link.href}&t=${r.watched_from}s`;
          part.target = "_blank";
          part.rel = "noopener";
          row.append(part);
        }
        reasons.append(row);
      }
      item.append(reasons);
      return item;
    })
  );
  showFootageOffer();
  showTotals();
}

/** Offer the footage check if this result does not have it yet. YouTube's label needs no other check. */
function showFootageOffer() {
  const [r] = run.results;
  $("footage-offer").hidden = busy || !r?.evidence || Boolean(r.evidence.details.label || r.watched);
}

function totals() {
  const sum = { input: 0, output: 0, thinking: 0, total: 0 };
  for (const entry of run.log) for (const k in sum) sum[k] += entry.tokens?.[k] || 0;
  return sum;
}

function showTotals() {
  const t = totals();
  const n = (x) => x.toLocaleString();
  say("totals", `${run.log.length} LLM queries, ${n(t.total)} tokens (${n(t.input)} input, ${n(t.output)} output, ${n(t.thinking)} thinking)`);
}

function block(title, value) {
  const node = element("details");
  node.append(element("summary", "", title));
  // Fill in the text only when opened, because inputs get long.
  node.addEventListener("toggle", () => {
    if (node.open && !node.querySelector("pre")) node.append(element("pre", "", JSON.stringify(value(), null, 2)));
  });
  return node;
}

function showEntry(entry) {
  $("log-section").hidden = false;
  const id = `query-${entry.number}`;
  const previous = $(id);
  const node = element("details");
  node.id = id;
  node.open = previous?.open || false;
  const state = entry.error ? "failed" : entry.tokens ? `${entry.tokens.total.toLocaleString()} tokens` : "waiting";
  node.append(element("summary", entry.error ? "error" : "", `${entry.number}. ${entry.purpose} (${state})`));
  if (entry.error) node.append(element("p", "error", entry.error));
  node.append(block("Full input", () => entry.input));
  if (entry.response) node.append(block("Response", () => entry.response));
  for (const t of entry.tool_results) {
    node.append(block(`Tool: ${t.tool}`, () => ({ arguments: t.args, result: t.result })));
  }
  if (previous) previous.replaceWith(node);
  else $("log").append(node);
}

// Keep the last run until Chrome closes, so closing the panel does not lose the log.
const remember = () => chrome.storage.session.set({ run }).catch(console.error);

$("copy").addEventListener("click", async () => {
  const text = JSON.stringify({ ...run, tokens: totals() }, null, 2);
  try {
    await navigator.clipboard.writeText(redact(text, settings.key));
    $("copy").textContent = "Copied";
  } catch {
    $("copy").textContent = "Copy failed";
  }
  setTimeout(() => ($("copy").textContent = "Copy full log"), 2000);
});

// ---------- Scan ----------

function setBusy(on) {
  busy = on;
  $("scan").disabled = $("footage").disabled = $("toggle-settings").disabled = on;
  $("stop").hidden = !on;
  showFootageOffer();
}

function showSummary() {
  $("summary").textContent = run.summary;
  $("summary").hidden = !run.summary;
}

/** Run a job with the buttons locked. Errors are shown in the status line. */
async function work(job) {
  controller = new AbortController();
  setBusy(true);
  try {
    await job();
  } catch (error) {
    const stopped = controller.signal.aborted;
    run.error = stopped ? "Stopped" : redact(error.message, settings.key);
    say("status", stopped ? "Stopped." : run.error, !stopped);
  }
  setBusy(false);
  if (run.log.length) remember();
}

/** What both kinds of check need. */
const options = () => ({
  key: settings.key,
  model: settings.model,
  signal: controller.signal,
  onStatus: (text) => say("status", text),
  onLog: (entry) => {
    if (!run.log.includes(entry)) run.log.push(entry);
    showEntry(entry);
    showTotals();
  },
});

$("scan").addEventListener("click", () =>
  work(async () => {
    $("summary").hidden = true;
    say("status", "Connecting to the page…");
    const send = await connectToPage();
    await send("highlight", { videos: [] }); // Clears the old badges.
    run = { started: new Date().toISOString(), model: settings.model, footage: $("footage").checked, summary: "", results: [], log: [] };
    $("log").replaceChildren();
    $("log-section").hidden = true;
    showResults();
    run.summary = await runAgent({
      ...options(),
      footage: run.footage,
      page: send,
      onResults: (results) => {
        run.results = results;
        showResults();
      },
    });
    say("status", `Done: ${run.results[0].verdict}.`);
    showSummary();
  })
);

// Adds the footage to the result on screen. Nothing else is checked again.
$("add-footage").addEventListener("click", () =>
  work(async () => {
    const before = run.results[0];
    const after = await addFootage({ ...options(), result: before, count: run.log.length });
    delete run.error;
    run.footage = true;
    run.results = [after];
    run.summary = `Footage checked. The score ${before.score === after.score ? `stayed at ${after.score}` : `went from ${before.score} to ${after.score}`}, and the tag ${before.verdict === after.verdict ? `is still ${after.verdict}` : `changed from ${before.verdict} to ${after.verdict}`}.`;
    showResults();
    showSummary();
    // The user may have moved to another page since the first check.
    const tagged = await connectToPage().then((send) => tagVideo(send, after)).catch(() => 0);
    say("status", `Done: ${after.verdict}.${tagged ? "" : " The video is not on the page you have open, so only this panel was updated."}`);
  })
);

$("stop").addEventListener("click", () => controller?.abort());

// ---------- Start ----------

const { movedModel, ...saved } = await chrome.storage.local.get(["key", "model", "movedModel"]);
Object.assign(settings, saved);
if (!movedModel) {
  // The default used to be gemini-3.8-flash. Move a saved copy of it once, so it can still be chosen later.
  if (settings.model === "gemini-3.8-flash") settings.model = DEFAULT_MODEL;
  await chrome.storage.local.set({ ...(saved.model ? { model: settings.model } : {}), movedModel: true });
}
const { run: last } = await chrome.storage.session.get("run");
if (last) {
  run = last;
  run.log.forEach(showEntry);
  showResults();
  showSummary();
  say("status", "Showing your last scan.");
}
showSettings(!settings.key);
