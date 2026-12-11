// commands/pitchlow.js
const { downloadMediaMessage } = require("@whiskeysockets/baileys")
const { exec } = require("child_process")
const fs = require("fs")
const path = require("path")

module.exports = {
    name: "pitchlow",
    description: "Lower audio pitch",
    requiresMedia: true,

    run: async ({ sock, msg }) => {
        const jid = msg.key.remoteJid
        const ctx = msg.message?.extendedTextMessage?.contextInfo

        if (!ctx?.quotedMessage?.audioMessage) {
            return sock.sendMessage(jid, { text: "❌ Reply to an audio with `.pitchlow`" })
        }

        const tempDir = path.join(__dirname, "../temp")
        if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir)

        const input = path.join(tempDir, "in.mp3")
        const output = path.join(tempDir, "out.mp3")

        const mediaMsg = {
            key: {
                remoteJid: jid,
                fromMe: false,
                id: ctx.stanzaId,
                participant: ctx.participant
            },
            message: ctx.quotedMessage
        }

        try {
            const buffer = await downloadMediaMessage(
                mediaMsg,
                "buffer",
                {},
                { logger: sock.logger, reuploadRequest: sock.updateMediaMessage }
            )

            fs.writeFileSync(input, buffer)

            await new Promise((res, rej) => {
                exec(
                    `ffmpeg -y -i "${input}" -af "rubberband=pitch=0.8" "${output}"`,
                    async (err) => {
                        if (err) rej(err)
                        else {
                            await sock.sendMessage(jid, {
                                audio: fs.readFileSync(output),
                                mimetype: "audio/mpeg"
                            })
                            res()
                        }
                    }
                )
            })

        } catch (e) {
            console.error("PITCH LOW ERROR:", e)
            await sock.sendMessage(jid, { text: "❌ Failed to edit audio" })
        } finally {
            try {
                if (fs.existsSync(input)) fs.unlinkSync(input)
            } catch (cleanupErr) {
                console.error("PITCH LOW CLEANUP ERROR (input):", cleanupErr)
            }
            try {
                if (fs.existsSync(output)) fs.unlinkSync(output)
            } catch (cleanupErr) {
                console.error("PITCH LOW CLEANUP ERROR (output):", cleanupErr)
            }
        }
    }
}
