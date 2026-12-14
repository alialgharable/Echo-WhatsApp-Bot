/**
 * Message reactions for every command, applied centrally by the dispatcher.
 *
 * Modelled on .transcribe, the original reference:
 *   - the reaction goes on the COMMAND message (msg.key), not on a replied-to
 *     message, even when the command works on a reply;
 *   - a "working on it" reaction is shown while real work is in progress;
 *   - a failed reaction never affects the command (errors are swallowed).
 *
 * Extended so the reaction always ends in a truthful state:
 *   ⏳  shown only if the command is still running after PROCESSING_DELAY_MS
 *       (instant commands such as .ping skip it, so no flicker or noise);
 *       skipped as well when the command sets its own working reaction
 *       (.transcribe's 🎧);
 *   ✅  the command finished normally;
 *   ❌  the command threw, or replied with an error / refusal / usage message.
 *
 * A WhatsApp reaction replaces the sender's previous reaction on the same
 * message, so a command produces at most two reaction updates and never
 * extra chat messages.
 *
 * A command whose failure reply does not start with one of those prefixes
 * can call sock.markCommandFailed() (available on the socket it receives).
 *
 * Command options:
 *   reactions: false      opt out entirely
 *   reactBeforeRun: true  react ✅ before running (commands that end the
 *                         process, e.g. .stop / .restart)
 */

const PROCESSING = "⏳";
const SUCCESS = "✅";
const FAILURE = "❌";
const PROCESSING_DELAY_MS = 800;

// Replies starting with these mark the command as not completed.
const FAILURE_PREFIXES = ["❌", "🔒", "⏳", "⌛", "🚦", "⚠️", "🌐"];

/** True when a reply text reports an error, refusal, cooldown or bad usage. */
function isFailureText(text) {
    if (typeof text !== "string") return false;
    const t = text.trimStart();
    return FAILURE_PREFIXES.some((p) => t.startsWith(p)) || /^usage\b/i.test(t);
}

/** React to the command message; never throws. */
async function react(sock, msg, emoji) {
    try {
        await sock.sendMessage(msg.key.remoteJid, { react: { text: emoji, key: msg.key } });
    } catch (err) {
        console.error("REACTION ERROR:", err?.message || err);
    }
}

function sameKey(a, b) {
    return Boolean(a && b) && a.id === b.id && a.remoteJid === b.remoteJid;
}

/**
 * A view of the socket for one command run that records what the command
 * sends, without changing how anything is sent. Every other socket property
 * and method is inherited unchanged.
 */
function trackingSocket(sock, msg, state) {
    const tracked = Object.create(sock);
    tracked.sendMessage = (jid, content, options) => {
        if (content && typeof content === "object" && content.react) {
            if (sameKey(content.react.key, msg.key)) state.ownReaction = true;
        } else if (isFailureText(content?.text)) {
            state.failed = true;
        }
        return sock.sendMessage(jid, content, options);
    };
    // Explicit signal for failure replies that keep a custom format.
    tracked.markCommandFailed = () => { state.failed = true; };
    return tracked;
}

/**
 * Run a command with reactions.
 * @param {object} p
 * @param {object} p.sock
 * @param {object} p.msg       the command message (gets the reaction)
 * @param {object} p.command   command module (reads reactions / reactBeforeRun)
 * @param {(sock: object) => Promise<any>} p.run  runs the command with the given socket
 * @param {number} [p.delayMs]
 */
async function runWithReactions({ sock, msg, command, run, delayMs = PROCESSING_DELAY_MS }) {
    if (command?.reactions === false || !msg?.key?.remoteJid) {
        try {
            return await run(sock);
        } catch (err) {
            console.error("COMMAND ERROR:", err);
            return undefined;
        }
    }

    if (command?.reactBeforeRun) {
        await react(sock, msg, SUCCESS);
        try {
            return await run(sock);
        } catch (err) {
            console.error("COMMAND ERROR:", err);
            await react(sock, msg, FAILURE);
            return undefined;
        }
    }

    const state = { failed: false, ownReaction: false };
    const tracked = trackingSocket(sock, msg, state);

    let processing = null;
    const timer = setTimeout(() => {
        if (!state.ownReaction) processing = react(sock, msg, PROCESSING);
    }, delayMs);

    let threw = false;
    try {
        await run(tracked);
    } catch (err) {
        threw = true;
        console.error("COMMAND ERROR:", err);
    } finally {
        clearTimeout(timer);
        if (processing) await processing; // keep ⏳ strictly before the final state
        await react(sock, msg, threw || state.failed ? FAILURE : SUCCESS);
    }
    return undefined;
}

/** Send a refusal reply (handler-level checks) and mark the command ❌. */
async function refuse(sock, msg, text) {
    await sock.sendMessage(msg.key.remoteJid, { text });
    await react(sock, msg, FAILURE);
}

module.exports = {
    runWithReactions,
    refuse,
    react,
    isFailureText,
    PROCESSING,
    SUCCESS,
    FAILURE,
    PROCESSING_DELAY_MS,
};
