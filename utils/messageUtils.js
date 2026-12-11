/**
 * Helpers for reading WhatsApp (Baileys) message structures.
 *
 * Messages can arrive wrapped: disappearing-message chats wrap content in
 * `ephemeralMessage`, View Once media is wrapped in `viewOnceMessage`,
 * `viewOnceMessageV2` or `viewOnceMessageV2Extension` (and newer clients may
 * only set `viewOnce: true` on the media itself), and captioned documents in
 * `documentWithCaptionMessage`.
 */

const VIEW_ONCE_WRAPPERS = [
    "viewOnceMessage",
    "viewOnceMessageV2",
    "viewOnceMessageV2Extension",
];

const PLAIN_WRAPPERS = [
    "ephemeralMessage",
    "documentWithCaptionMessage",
    "editedMessage",
];

const MEDIA_TYPES = [
    "imageMessage",
    "videoMessage",
    "audioMessage",
    "stickerMessage",
    "documentMessage",
];

/**
 * Remove wrapper layers from a message content object.
 * @param {object|null|undefined} content e.g. msg.message or contextInfo.quotedMessage
 * @returns {{ message: object|null, viewOnce: boolean }}
 */
function unwrapMessage(content) {
    let message = content || null;
    let viewOnce = false;

    // Bounded loop: wrappers can nest (ephemeral -> viewOnce -> media).
    for (let depth = 0; message && depth < 5; depth++) {
        const viewOnceKey = VIEW_ONCE_WRAPPERS.find((k) => message[k]);
        if (viewOnceKey) {
            viewOnce = true;
            message = message[viewOnceKey].message || null;
            continue;
        }
        const plainKey = PLAIN_WRAPPERS.find((k) => message[k]?.message);
        if (plainKey) {
            message = message[plainKey].message;
            continue;
        }
        break;
    }

    if (message) {
        for (const type of MEDIA_TYPES) {
            if (message[type]?.viewOnce === true) viewOnce = true;
        }
    }

    return { message, viewOnce };
}

/**
 * Find the contextInfo (reply information) of a command message.
 * @param {object} msg full Baileys message
 * @returns {object|null}
 */
function getContextInfo(msg) {
    const { message } = unwrapMessage(msg?.message);
    if (!message) return null;

    if (message.extendedTextMessage?.contextInfo) {
        return message.extendedTextMessage.contextInfo;
    }
    for (const value of Object.values(message)) {
        if (value && typeof value === "object" && value.contextInfo) {
            return value.contextInfo;
        }
    }
    return null;
}

/**
 * Describe the message a command replied to.
 * @param {object} msg full Baileys message (the command)
 * @returns {null | { ctx: object, message: object|null, viewOnce: boolean, raw: object }}
 */
function getQuoted(msg) {
    const ctx = getContextInfo(msg);
    if (!ctx?.quotedMessage) return null;
    const { message, viewOnce } = unwrapMessage(ctx.quotedMessage);
    return { ctx, message, viewOnce, raw: ctx.quotedMessage };
}

/**
 * Build the pseudo-message Baileys' downloadMediaMessage expects for a quoted message.
 */
function buildQuotedMediaMessage(msg, ctx, message) {
    return {
        key: {
            remoteJid: msg.key.remoteJid,
            fromMe: false,
            id: ctx.stanzaId,
            participant: ctx.participant,
        },
        message,
    };
}

module.exports = {
    unwrapMessage,
    getContextInfo,
    getQuoted,
    buildQuotedMediaMessage,
};
