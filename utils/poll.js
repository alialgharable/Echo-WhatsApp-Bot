const MAX_QUESTION_LENGTH = 255;
const MAX_OPTION_LENGTH = 100;
const MIN_OPTIONS = 2;
const MAX_OPTIONS = 12;

// Message IDs are kept briefly to avoid sending a second poll when Baileys
// redelivers the same incoming command event.
const recentlyHandled = new Map();
const DEDUPE_TTL_MS = 10 * 60 * 1000;
const MAX_DEDUPE_ENTRIES = 2000;

function characterLength(value) {
  return Array.from(value).length;
}

/** Parse and validate `<question>? <option>, <option>` poll input. */
function parsePollInput(input) {
  const text = String(input || "").trim();
  const questionMark = text.indexOf("?");
  const comma = text.indexOf(",");

  // Prefer an explicit question mark, as in the documented syntax. The
  // first-comma form also accepts unpunctuated questions: `Question, A, B`.
  const boundary = questionMark >= 0 ? questionMark : comma;
  if (boundary < 0) return { error: "Add a question and comma-separated options." };

  const question = text.slice(0, boundary + (questionMark >= 0 ? 1 : 0)).trim();
  const optionsText = text.slice(boundary + (questionMark >= 0 ? 1 : 0)).replace(/^\s*,?\s*/, "");
  if (!question || !question.replace(/[?!.,]/g, "").trim()) {
    return { error: "The poll question cannot be empty." };
  }
  if (!optionsText.trim()) return { error: "Add at least two options, separated by commas." };

  if (characterLength(question) > MAX_QUESTION_LENGTH) {
    return { error: `The question is too long (maximum ${MAX_QUESTION_LENGTH} characters).` };
  }

  const options = optionsText.split(",").map(option => option.trim());
  if (options.some(option => !option)) {
    return { error: "Options cannot be empty. Separate each option with a comma." };
  }
  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) {
    return { error: `A poll needs ${MIN_OPTIONS} to ${MAX_OPTIONS} options.` };
  }
  if (options.some(option => characterLength(option) > MAX_OPTION_LENGTH)) {
    return { error: `Each option can be at most ${MAX_OPTION_LENGTH} characters.` };
  }

  const normalized = options.map(option => option.toLowerCase());
  if (new Set(normalized).size !== normalized.length) {
    return { error: "Poll options must be unique (duplicates ignore letter case)." };
  }

  return { question, options };
}

function claimPollMessage(msg) {
  const jid = msg?.key?.remoteJid;
  const id = msg?.key?.id;
  if (!jid || !id) return true;

  const now = Date.now();
  for (const [key, timestamp] of recentlyHandled) {
    if (now - timestamp > DEDUPE_TTL_MS) recentlyHandled.delete(key);
  }

  const key = `${jid}\u0000${id}`;
  if (recentlyHandled.has(key)) return false;
  recentlyHandled.set(key, now);

  while (recentlyHandled.size > MAX_DEDUPE_ENTRIES) {
    recentlyHandled.delete(recentlyHandled.keys().next().value);
  }
  return true;
}

async function createPoll({ sock, msg, args, multiple }) {
  const jid = msg?.key?.remoteJid;
  const reply = (text) => sock.sendMessage(jid, { text }, { quoted: msg });
  const input = args.join(" ").trim();
  const parsed = parsePollInput(input);

  if (parsed.error) {
    return reply(
      `❌ ${parsed.error}\n\n` +
      `Usage: .${multiple ? "pollmulti" : "poll"} <question>? <option 1>, <option 2>, ...\n` +
      "Example: .poll What should we play tonight? Minecraft, Roblox, PUBG"
    );
  }

  if (!claimPollMessage(msg)) return;

  try {
    await sock.sendMessage(jid, {
      poll: {
        name: parsed.question,
        values: parsed.options,
        selectableCount: multiple ? 0 : 1
      }
    }, { quoted: msg });
  } catch (err) {
    console.error("POLL SEND ERROR:", err?.message || err);
    try {
      await reply("❌ WhatsApp could not send that poll. Please try again later.");
    } catch (replyError) {
      console.error("POLL ERROR REPLY FAILED:", replyError?.message || replyError);
    }
  }
}

module.exports = {
  parsePollInput,
  createPoll,
  _limits: { MAX_QUESTION_LENGTH, MAX_OPTION_LENGTH, MIN_OPTIONS, MAX_OPTIONS }
};
