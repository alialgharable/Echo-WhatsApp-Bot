process.on('unhandledRejection', err => {
    console.error('UNHANDLED REJECTION:', err)
})

process.on('uncaughtException', err => {
    console.error('UNCAUGHT EXCEPTION:', err)
})

// 1. Configuration first: loads .env before any module that reads it.
const config = require('./config')
if (!config.reportConfig()) {
    console.error('\n❌ Fix the configuration errors above in your .env file, then start Echo again.')
    process.exit(1)
}

// 2. Make FFmpeg/FFprobe from FFMPEG_PATH/FFPROBE_PATH or ./bin visible to all commands.
const { ensureFfmpegOnPath, checkBinary } = require('./utils/ffmpeg')
ensureFfmpegOnPath()
for (const name of ['ffmpeg', 'ffprobe']) {
    const info = checkBinary(name)
    if (info.available) {
        console.log(`✅ ${name} found (${info.source === 'path' ? 'PATH' : info.command})`)
    } else {
        console.warn(
            `⚠️  ${name} not found (${info.error}). Audio/video commands such as .soundsticker, ` +
            `.sticker (video), .tts and voice effects will fail until FFmpeg is installed. See SETUP.md.`
        )
    }
}

const {
    default: makeWASocket,
    useMultiFileAuthState,
    fetchLatestBaileysVersion,
    DisconnectReason,
    proto
} = require('@whiskeysockets/baileys')

const qrcode = require('qrcode-terminal')
const handleMessage = require('./handlers/handleMessage')
const statusStore = require('./helper_commands/statusStore')
const { initSoundStickerCodec, getSoundStickerCodecStatus } = require('./utils/soundStickerCodec')

const AUTH_DIR = './auth'
const MAX_RECONNECT_DELAY_MS = 60_000

let currentSock = null
let generation = 0
let reconnectAttempts = 0
let reconnectTimer = null

function scheduleReconnect(reason) {
    if (reconnectTimer) return // a reconnect is already pending
    const delay = Math.min(MAX_RECONNECT_DELAY_MS, 1000 * 2 ** Math.min(reconnectAttempts, 6))
    reconnectAttempts++
    console.log(`🔁 Reconnecting in ${Math.round(delay / 1000)}s (${reason})...`)
    reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        startBot().catch(err => {
            console.error('❌ Failed to start WhatsApp connection:', err?.message || err)
            scheduleReconnect('start failed')
        })
    }, delay)
}

async function startBot() {
    // The codec must be installed BEFORE makeWASocket() so audioStickerMessage
    // (field 134) is encoded/decoded. Failure only disables .soundsticker.
    if (!getSoundStickerCodecStatus().initialized) {
        if (await initSoundStickerCodec(proto)) {
            console.log('✅ Sound sticker codec initialized')
        } else {
            console.warn(
                `⚠️  Sound sticker codec unavailable (${getSoundStickerCodecStatus().error}). ` +
                'The .soundsticker command will not work; everything else continues.'
            )
        }
    }

    // Reuses the existing session in ./auth; a QR code is only shown when no valid session exists.
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR)

    const { version, error: versionError } = await fetchLatestBaileysVersion()
    if (versionError) {
        console.warn('⚠️  Could not fetch the latest WhatsApp Web version; using Baileys\' built-in version.')
    }

    // Close any previous socket so only one connection is ever active.
    if (currentSock) {
        try { currentSock.ev.removeAllListeners() } catch {}
        try { currentSock.end(undefined) } catch {}
    }

    const myGeneration = ++generation
    const sock = makeWASocket({
        version,
        auth: state,
        printQRInTerminal: false
    })
    currentSock = sock

    sock.ev.on('creds.update', saveCreds)

    sock.ev.on('connection.update', (update) => {
        if (myGeneration !== generation) return // stale socket

        const { connection, lastDisconnect, qr } = update

        if (qr) {
            console.log('\n📱 No saved WhatsApp session. Scan this QR code with WhatsApp > Linked devices > Link a device:\n')
            qrcode.generate(qr, { small: true })
        }

        if (connection === 'open') {
            reconnectAttempts = 0
            console.log('✅ WhatsApp connected successfully')
        }

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode
            const reason = lastDisconnect?.error?.message || 'unknown reason'

            if (statusCode === DisconnectReason.loggedOut) {
                console.error(
                    '❌ WhatsApp logged this device out (401). Echo will not reconnect.\n' +
                    '   The ./auth folder was left untouched. To link again, stop Echo, move or rename ' +
                    'the auth folder, and start Echo to get a new QR code.'
                )
                return
            }

            if (statusCode === DisconnectReason.connectionReplaced) {
                console.error(
                    '❌ Another Echo instance (or WhatsApp Web session using these credentials) took over the ' +
                    'connection (440). Not reconnecting, to avoid two bots fighting. Stop the other instance and restart Echo.'
                )
                return
            }

            if (statusCode === DisconnectReason.restartRequired) {
                // Normal right after scanning a QR code: reconnect immediately.
                console.log('🔄 WhatsApp requested a restart (normal after linking).')
                reconnectAttempts = 0
            } else {
                console.log(`❌ Connection closed (${statusCode ?? 'no status'}: ${reason}).`)
            }
            scheduleReconnect(`status ${statusCode ?? 'unknown'}`)
        }
    })

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return

        // Live story listener
        for (const m of messages) {
            if (m.key?.remoteJid === 'status@broadcast') {
                console.log('📥 New story received')
                statusStore.addStatus(m)
            }
        }

        const msg = messages[0]
        if (!msg?.message) return

        try {
            await handleMessage(sock, msg)
        } catch (err) {
            console.error('MESSAGE HANDLER ERROR:', err)
        }
    })
}

startBot().catch(err => {
    console.error('❌ Failed to start WhatsApp connection:', err?.message || err)
    scheduleReconnect('start failed')
})
