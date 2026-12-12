/**
 * Text input for text-processing commands: either the words after the
 * command, or the text of the message the command replied to.
 */

const { getQuoted } = require("./messageUtils");

/**
 * Text of a replied message (plain text, captions, document captions).
 * @param {object} msg the command message
 * @returns {string}
 */
function quotedText(msg) {
    const m = getQuoted(msg)?.message;
    if (!m) return "";
    return String(
        m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        m.documentMessage?.caption ||
        m.pollCreationMessage?.name ||
        m.pollCreationMessageV3?.name ||
        ""
    ).trim();
}

/**
 * Resolve the text a command should work on.
 * Explicit text after the command wins; otherwise the replied message.
 * @param {object} msg
 * @param {string[]} args remaining args after options were consumed
 * @returns {{ text: string, source: "args"|"reply"|"none" }}
 */
function getInputText(msg, args = []) {
    const fromArgs = args.join(" ").trim();
    if (fromArgs) return { text: fromArgs, source: "args" };
    const fromReply = quotedText(msg);
    if (fromReply) return { text: fromReply, source: "reply" };
    return { text: "", source: "none" };
}

/** Requester id used for per-user rate limits. */
function senderId(msg) {
    return msg?.key?.participant || msg?.key?.remoteJid || null;
}

module.exports = { quotedText, getInputText, senderId };
