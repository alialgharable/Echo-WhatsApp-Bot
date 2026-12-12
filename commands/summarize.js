/**
 * .summarize — summarise a replied message or pasted text.
 *
 * New implementation (the old .summary command is intentionally not restored).
 * It only uses text the user explicitly provides or replies to; it does not
 * read stored chat history.
 */

const ai = require("../services/ai");
const { replyWithAi } = require("../utils/aiCommand");
const { getInputText, senderId } = require("../utils/textInput");

const MAX_INPUT_CHARS = 20000;
const MIN_INPUT_CHARS = 200;

const STYLES = {
    short:    { label: "Summary", task: "Summarise in 1-3 sentences.", tokens: 400 },
    bullets:  { label: "Key points", task: "Summarise as 3-7 short bullet points (•), most important first.", tokens: 900 },
    detailed: { label: "Detailed summary", task: "Write a structured summary: a 2-3 sentence overview, then the main points as bullets (•), then any decisions, dates, numbers or action items.", tokens: 1800 },
};
const DEFAULT_STYLE = "bullets";

const SYSTEM =
    "You summarise text for WhatsApp readers. Be accurate and neutral: include only information that is in the text, " +
    "keep names, numbers and dates exactly, and do not add opinions or advice. " +
    "If the text is a conversation, attribute points to speakers where it matters. " +
    "Reply in the same language as the text. Use WhatsApp formatting (*bold*, • bullets), never Markdown headings or tables. " +
    "Return only the summary.";

function parseArgs(args) {
    const words = [...args];
    const first = words[0]?.toLowerCase();
    if (first && Object.hasOwn(STYLES, first)) {
        words.shift();
        return { style: first, rest: words };
    }
    return { style: DEFAULT_STYLE, rest: words };
}

module.exports = {
    name: "summarize",
    description: "Summarise a replied message or long text (.summarize [short|bullets|detailed])",

    run: async ({ sock, msg, args = [] }) => {
        const jid = msg.key.remoteJid;
        const { style, rest } = parseArgs(args);
        const { text } = getInputText(msg, rest);

        if (!text) {
            return sock.sendMessage(jid, {
                text: "❌ Reply to a long message with `.summarize`, or paste the text after the command.\n\n" +
                      "Styles: `.summarize short`, `.summarize bullets` (default), `.summarize detailed`"
            });
        }
        if (text.length < MIN_INPUT_CHARS) {
            return sock.sendMessage(jid, {
                text: `ℹ️ That text is already short (${text.length} characters), so there is nothing to summarise. Try \`.explain\` instead.`
            });
        }

        const spec = STYLES[style];
        return replyWithAi({
            sock,
            msg,
            work: async () => {
                const summary = await ai.runTask({
                    system: SYSTEM,
                    input: text,
                    instruction: `Task: ${spec.task}`,
                    user: senderId(msg),
                    maxInputChars: MAX_INPUT_CHARS,
                    maxOutputTokens: spec.tokens,
                    temperature: 0.2,
                    timeoutMs: 90 * 1000,
                });
                return `📋 *${spec.label}*\n\n${summary}`;
            },
        });
    },

    // Exposed for tests
    _parseArgs: parseArgs,
    STYLES,
    MIN_INPUT_CHARS,
    MAX_INPUT_CHARS,
};
