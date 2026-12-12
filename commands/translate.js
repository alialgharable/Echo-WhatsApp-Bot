const ai = require("../services/ai");
const { replyWithAi } = require("../utils/aiCommand");
const { getInputText, senderId } = require("../utils/textInput");

const MAX_INPUT_CHARS = 5000;
const DEFAULT_TARGET = "English";

// Common languages by code and name, so ".translate fr ..." and
// ".translate french ..." both work. Anything else can be given with "to":
// ".translate to Tagalog ..."
const LANGUAGES = {
    en: "English", ar: "Arabic", fr: "French", es: "Spanish", de: "German", it: "Italian",
    pt: "Portuguese", ru: "Russian", zh: "Chinese (Simplified)", ja: "Japanese", ko: "Korean",
    tr: "Turkish", hi: "Hindi", ur: "Urdu", fa: "Persian", nl: "Dutch", sv: "Swedish",
    pl: "Polish", uk: "Ukrainian", el: "Greek", he: "Hebrew", id: "Indonesian", ms: "Malay",
    th: "Thai", vi: "Vietnamese", bn: "Bengali", ro: "Romanian", cs: "Czech", hu: "Hungarian",
    da: "Danish", fi: "Finnish", no: "Norwegian", hy: "Armenian", sw: "Swahili", tl: "Tagalog",
};
// Codes that are also everyday words: only a language when used alone
// (".translate it" as a reply) or after "to" (".translate to it ...").
const AMBIGUOUS_CODES = new Set(["hi", "he", "it", "no", "id", "da", "el", "ms", "am", "to"]);
const NAMES = Object.fromEntries(
    Object.values(LANGUAGES).map((name) => [name.toLowerCase().split(" ")[0], name])
);

/** Language from a code or name ("fr", "French", "FRENCH"), else null. */
function lookupLanguage(word) {
    const w = String(word || "").toLowerCase();
    if (Object.hasOwn(LANGUAGES, w)) return LANGUAGES[w];
    if (Object.hasOwn(NAMES, w)) return NAMES[w];
    return null;
}

/**
 * Parse ".translate [to] [language] [text]".
 * @returns {{ target: string, rest: string[], error?: string }}
 */
function parseArgs(args) {
    const words = [...args];
    let explicit = false;
    if (words[0]?.toLowerCase() === "to") {
        words.shift();
        explicit = true;
    }
    if (!words.length) {
        return explicit
            ? { target: DEFAULT_TARGET, rest: [], error: "❌ Which language? Example: `.translate to French`" }
            : { target: DEFAULT_TARGET, rest: [] };
    }

    const first = words[0].toLowerCase();
    const known = lookupLanguage(first);
    const ambiguous = AMBIGUOUS_CODES.has(first) && !explicit && words.length > 1;
    if (known && !ambiguous) {
        words.shift();
        return { target: known, rest: words };
    }
    if (explicit) {
        const candidate = words.shift();
        if (!/^[\p{L}][\p{L}\-']{1,24}$/u.test(candidate)) {
            return { target: DEFAULT_TARGET, rest: words, error: "❌ That does not look like a language name." };
        }
        return { target: candidate.charAt(0).toUpperCase() + candidate.slice(1), rest: words };
    }
    // First word is not a language: translate everything to the default.
    return { target: DEFAULT_TARGET, rest: words };
}

const SYSTEM =
    "You are a professional translator. Translate the given text into the target language faithfully: keep the meaning, " +
    "tone, names, numbers, emojis, links and line breaks. Do not add explanations or notes. " +
    "Detect the source language yourself. If the text is already in the target language, return it unchanged. " +
    'Respond with a JSON object only: {"source_language": "<English name of the detected language>", "translation": "<translated text>"}';

module.exports = {
    name: "translate",
    description: "Translate a replied message or text, e.g. .translate fr, .translate to Arabic <text>",

    run: async ({ sock, msg, args = [] }) => {
        const jid = msg.key.remoteJid;
        const parsed = parseArgs(args);
        if (parsed.error) return sock.sendMessage(jid, { text: parsed.error });

        const { text } = getInputText(msg, parsed.rest);
        if (!text) {
            return sock.sendMessage(jid, {
                text: "❌ Reply to a message with `.translate <language>`, or use `.translate <language> <text>`\n\n" +
                      "Examples: `.translate fr`, `.translate arabic good morning`, `.translate to Tagalog thank you`\n" +
                      `Without a language, text is translated to ${DEFAULT_TARGET}.`
            });
        }

        return replyWithAi({
            sock,
            msg,
            work: async () => {
                const result = await ai.runTask({
                    system: SYSTEM,
                    input: text,
                    instruction: `Target language: ${parsed.target}`,
                    user: senderId(msg),
                    json: true,
                    maxInputChars: MAX_INPUT_CHARS,
                    maxOutputTokens: 4096,
                    temperature: 0.1,
                });
                const translation = typeof result.translation === "string" ? result.translation.trim() : "";
                if (!translation) throw new ai.AIError("bad_response", "missing translation field");
                const source = typeof result.source_language === "string" && result.source_language.trim()
                    ? result.source_language.trim().slice(0, 40)
                    : "Detected";
                return `🌐 *${source} → ${parsed.target}*\n\n${translation}`;
            },
        });
    },

    // Exposed for tests
    _parseArgs: parseArgs,
    _lookupLanguage: lookupLanguage,
};
