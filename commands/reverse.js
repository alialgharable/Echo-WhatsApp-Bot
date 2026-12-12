const { downloadMediaMessage } = require("@whiskeysockets/baileys")
const { runFfmpeg } = require("../utils/ffmpeg")
const fs = require("fs")
const path = require("path")
const crypto = require("crypto")

module.exports = {
    name: "reverse",
    description: "Reverse audio",
    requiresMedia: true,

    run: async ({ sock, msg }) => {
        const jid = msg.key.remoteJid
        const ctx = msg.message?.extendedTextMessage?.contextInfo
        if (!ctx?.quotedMessage?.audioMessage) {
            return sock.sendMessage(jid, { text: "❌ Reply to an audio with `.reverse`" })
        }

        const tempDir = path.join(__dirname, "../temp")
        if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir)

        const id = crypto.randomBytes(5).toString("hex")
        const input = path.join(tempDir, `rev-in-${id}.mp3`)
        const output = path.join(tempDir, `rev-out-${id}.mp3`)

        const mediaMsg = {
            key: { remoteJid: jid, fromMe: false, id: ctx.stanzaId, participant: ctx.participant },
            message: ctx.quotedMessage
        }

        try {
            const buffer = await downloadMediaMessage(mediaMsg, "buffer", {}, {
                logger: sock.logger,
                reuploadRequest: sock.updateMediaMessage
            })

            fs.writeFileSync(input, buffer)

            await new Promise((res, rej) => {
                runFfmpeg(["-y", "-i", input, "-filter:a", "areverse", output], async (err) => {
                    if (err) rej(err)
                    else {
                        await sock.sendMessage(jid, { audio: fs.readFileSync(output), mimetype: "audio/mpeg" })
                        res()
                    }
                })
            })

        } catch (e) {
            console.error("REVERSE ERROR:", e)
            await sock.sendMessage(jid, { text: "❌ Failed to reverse audio" })
        } finally {
            try {
                if (fs.existsSync(input)) fs.unlinkSync(input)
            } catch (cleanupErr) {
                console.error("REVERSE CLEANUP ERROR (input):", cleanupErr)
            }
            try {
                if (fs.existsSync(output)) fs.unlinkSync(output)
            } catch (cleanupErr) {
                console.error("REVERSE CLEANUP ERROR (output):", cleanupErr)
            }
        }
    }
}
