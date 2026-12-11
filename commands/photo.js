const { downloadMediaMessage } = require('@whiskeysockets/baileys')
const { getQuoted, buildQuotedMediaMessage } = require('../utils/messageUtils')

// Indirection so tests can replace the network download.
const deps = { downloadMediaMessage }

const VIEW_ONCE_REPLY =
    '🔒 This is a *View Once* image.\n\n' +
    'View Once media is private by design, so `.photo` will not save or resend it. ' +
    'Reply to a normal image instead.'

/**
 * Identify common image formats by their magic bytes so a corrupted or
 * non-image download is never sent back as if it were a photo.
 * @param {Buffer} buf
 * @returns {string|null} detected format
 */
function detectImageFormat(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return null
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg'
    if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp'
    if (buf.toString('ascii', 0, 4) === 'GIF8') return 'gif'
    return null
}

module.exports = {
    name: 'photo',
    description: 'Resend a replied image as a normal image (View Once media is not supported)',
    requiresMedia: true,

    run: async ({ sock, msg }) => {
        const jid = msg.key.remoteJid
        const quoted = getQuoted(msg)

        if (quoted?.viewOnce) {
            return sock.sendMessage(jid, { text: VIEW_ONCE_REPLY }, { quoted: msg })
        }

        const imageMessage = quoted?.message?.imageMessage
        if (!imageMessage) {
            return sock.sendMessage(jid, {
                text: '❌ Reply to an image with `.photo`'
            })
        }

        const mediaMsg = buildQuotedMediaMessage(msg, quoted.ctx, { imageMessage })

        let imgBuffer
        try {
            imgBuffer = await deps.downloadMediaMessage(
                mediaMsg,
                'buffer',
                {},
                {
                    logger: sock.logger,
                    reuploadRequest: sock.updateMediaMessage
                }
            )
        } catch (err) {
            console.error('PHOTO: download failed:', err?.message || err)
            return sock.sendMessage(jid, {
                text: '❌ Could not download that image. It may have expired or been deleted — ask for it to be sent again.'
            })
        }

        const format = detectImageFormat(imgBuffer)
        if (!format) {
            console.error(`PHOTO: downloaded data is not a recognised image (${imgBuffer?.length || 0} bytes)`)
            return sock.sendMessage(jid, {
                text: '❌ The image appears to be corrupted or in an unsupported format.'
            })
        }

        try {
            await sock.sendMessage(
                jid,
                {
                    image: imgBuffer,
                    mimetype: `image/${format}`,
                    caption: '🖼️ Resent image'
                },
                { quoted: msg }
            )
        } catch (err) {
            console.error('PHOTO: send failed:', err?.message || err)
            await sock.sendMessage(jid, {
                text: '❌ Failed to send the photo. Please try again.'
            })
        }
    },

    // Exposed for tests
    _deps: deps,
    _detectImageFormat: detectImageFormat
}
