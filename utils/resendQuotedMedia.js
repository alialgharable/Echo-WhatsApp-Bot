/**
 * Shared flow for .photo, .video and .voice: resend the media a command
 * replied to as an ordinary message.
 *
 * View Once media is refused BEFORE any download. Baileys' downloadMediaMessage
 * silently unwraps View Once wrappers, so this check must stay here, in the
 * command, and must not be relaxed to make downloads succeed.
 */

const { getQuoted, buildQuotedMediaMessage } = require('./messageUtils')

/**
 * @param {object} p
 * @param {object} p.sock
 * @param {object} p.msg
 * @param {{ downloadMediaMessage: Function }} p.deps
 * @param {'imageMessage'|'videoMessage'|'audioMessage'} p.mediaType
 * @param {string} p.label           log prefix, e.g. "PHOTO"
 * @param {string} p.viewOnceText    reply for View Once media
 * @param {string} p.notFoundText    reply when the quoted message is not this media type
 * @param {string} p.noun            "image" / "video" / "voice message"
 * @param {(buffer: Buffer, media: object) => object} p.buildContent
 */
async function resendQuotedMedia({ sock, msg, deps, mediaType, label, viewOnceText, notFoundText, noun, buildContent }) {
    const jid = msg.key.remoteJid
    const quoted = getQuoted(msg)

    if (quoted?.viewOnce) {
        return sock.sendMessage(jid, { text: viewOnceText }, { quoted: msg })
    }

    const media = quoted?.message?.[mediaType]
    if (!media) {
        return sock.sendMessage(jid, { text: notFoundText })
    }

    let buffer
    try {
        buffer = await deps.downloadMediaMessage(
            buildQuotedMediaMessage(msg, quoted.ctx, { [mediaType]: media }),
            'buffer',
            {},
            { logger: sock.logger, reuploadRequest: sock.updateMediaMessage }
        )
    } catch (err) {
        console.error(`${label}: download failed:`, err?.message || err)
        return sock.sendMessage(jid, {
            text: `❌ Could not download that ${noun}. It may have expired or been deleted — ask for it to be sent again.`
        })
    }

    // Only an empty download is refused, so a failure is never reported as a resend.
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        console.error(`${label}: download returned no data`)
        return sock.sendMessage(jid, {
            text: `❌ The ${noun} could not be downloaded (it came back empty). Ask for it to be sent again.`
        })
    }

    try {
        await sock.sendMessage(jid, buildContent(buffer, media), { quoted: msg })
    } catch (err) {
        console.error(`${label}: send failed:`, err?.message || err)
        await sock.sendMessage(jid, { text: `❌ Failed to send the ${noun}. Please try again.` })
    }
}

const viewOnceReply = (noun) =>
    `🔒 This is a *View Once* ${noun}.\n\n` +
    'View Once media is private by design, so it will not be saved or resent. ' +
    `Reply to a normal ${noun} instead.`

module.exports = { resendQuotedMedia, viewOnceReply }
