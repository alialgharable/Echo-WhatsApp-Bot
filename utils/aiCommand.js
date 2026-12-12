/**
 * Shared reply flow for AI text commands: checks configuration, runs the
 * task, and turns every failure into a safe, friendly chat message.
 */

const ai = require("../services/ai");

/**
 * @param {object} p
 * @param {object} p.sock
 * @param {object} p.msg
 * @param {() => Promise<string>} p.work  produces the reply text
 */
async function replyWithAi({ sock, msg, work }) {
    const jid = msg.key.remoteJid;
    const reply = (text) => sock.sendMessage(jid, { text }, { quoted: msg });

    if (!ai.isConfigured()) {
        return reply(new ai.AIError("not_configured").userMessage);
    }

    try {
        const text = await work();
        return reply(text);
    } catch (err) {
        if (err instanceof ai.AIError) return reply(err.userMessage);
        console.error("[ai-command] unexpected error:", err?.message || err);
        return reply(new ai.AIError("failed").userMessage);
    }
}

module.exports = { replyWithAi };
