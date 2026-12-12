// commands/qr.js
const QRCode = require("qrcode")
const { getQuoted } = require("../utils/messageUtils")

// QR byte-mode capacity (version 40): level H 1273 bytes, level M 2331 bytes.
const MAX_BYTES_HIGH = 1273
const MAX_BYTES = 2331
const CAPTION_PREVIEW = 200

/** Text of a replied message, if any (lets users do: reply + .qr). */
function quotedText(msg) {
    const m = getQuoted(msg)?.message
    if (!m) return ""
    return m.conversation ||
        m.extendedTextMessage?.text ||
        m.imageMessage?.caption ||
        m.videoMessage?.caption ||
        ""
}

/** Highest error-correction level that still fits the text, or null if too long. */
function pickErrorCorrection(text) {
    const bytes = Buffer.byteLength(text, "utf8")
    if (bytes <= MAX_BYTES_HIGH) return "H"
    if (bytes <= MAX_BYTES) return "M"
    return null
}

module.exports = {
    name: "qr",
    description: "Convert text or a link (or a replied message) to a QR code",

    run: async ({ sock, msg, args }) => {
        const jid = msg.key.remoteJid
        const text = (args.join(" ") || quotedText(msg)).trim()

        if (!text) {
            return sock.sendMessage(jid, {
                text: "❌ Usage: `.qr <link or text>`, or reply to a message with `.qr`"
            })
        }

        const level = pickErrorCorrection(text)
        if (!level) {
            return sock.sendMessage(jid, {
                text: `❌ That text is too long for a QR code (max about ${MAX_BYTES} bytes; yours is ${Buffer.byteLength(text, "utf8")}).`
            })
        }

        try {
            const qrBuffer = await QRCode.toBuffer(text, {
                type: "png",
                width: 512,
                margin: 2,
                errorCorrectionLevel: level
            })

            const preview = text.length > CAPTION_PREVIEW ? `${text.slice(0, CAPTION_PREVIEW)}…` : text
            await sock.sendMessage(jid, {
                image: qrBuffer,
                caption: `🔲 QR Code for:\n${preview}`
            }, { quoted: msg })
        } catch (e) {
            console.error("QR ERROR:", e?.message || e)
            await sock.sendMessage(jid, {
                text: "❌ Failed to generate QR code"
            })
        }
    },

    // Exposed for tests
    _pickErrorCorrection: pickErrorCorrection
}
