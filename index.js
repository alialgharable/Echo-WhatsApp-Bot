process.on('unhandledRejection', err => {
    console.error('UNHANDLED REJECTION:', err)
})

process.on('uncaughtException', err => {
    console.error('UNCAUGHT EXCEPTION:', err)
})

const {
    default: makeWASocket,
    useMultiFileAuthState,
    fetchLatestBaileysVersion,
    proto
} = require('@whiskeysockets/baileys')

const qrcode = require('qrcode-terminal')
const handleMessage = require('./handlers/handleMessage')
const statusStore = require('./helper_commands/statusStore')

// Initialize sound sticker codec before creating the socket
// This patches Baileys' protobuf encoding/decoding to support field 134 (audioStickerMessage)
// Must be done BEFORE makeWASocket() is called to ensure the codec is installed
let soundStickerCodecInitialized = false;
async function initializeSoundStickerCodec() {
    if (soundStickerCodecInitialized) {
        return true;
    }
    try {
        const { installSoundStickerCodec } = await import('wa-sound-sticker');
        installSoundStickerCodec(proto);
        soundStickerCodecInitialized = true;
        console.log('✅ Sound sticker codec initialized successfully');
        return true;
    } catch (err) {
        console.error('❌ Failed to initialize sound sticker codec:', err);
        console.error('   Sound sticker feature will be unavailable.');
        return false;
    }
}

async function startBot() {
    // Initialize sound sticker codec before socket creation
    // This is CRITICAL: the codec must be installed before any messages are encoded/decoded
    const codecOk = await initializeSoundStickerCodec();
    if (!codecOk) {
        console.warn('⚠️  Sound sticker codec not available. The .soundsticker command will not work.');
    }

    const { state, saveCreds } = await useMultiFileAuthState('./auth')

    // 🔥 Fetch latest WhatsApp Web version (IMPORTANT FIX)
    const { version } = await fetchLatestBaileysVersion()

    const sock = makeWASocket({
        version,
        auth: state,
        printQRInTerminal: false
    })

    sock.ev.on('creds.update', saveCreds)

    sock.ev.on('connection.update', (update) => {
        const { connection, lastDisconnect, qr } = update

        if (qr) {
            console.log('\n📱 Scan this QR code:\n')
            qrcode.generate(qr, { small: true })
        }

        if (connection === 'open') {
            console.log('✅ WhatsApp connected successfully')
        }

        if (connection === 'close') {
            const shouldReconnect =
                lastDisconnect?.error?.output?.statusCode !== 401

            console.log('❌ Connection closed. Reconnecting:', shouldReconnect)

            if (shouldReconnect) {
                startBot()
            }
        }
    })

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify') return

        const msg = messages[0]
        if (!msg.message) return

        // Live story listener
        for (const m of messages) {
            if (m.key?.remoteJid === 'status@broadcast') {
                console.log('📥 New story received from:', m.key.participant)
                statusStore.addStatus(m)
            }
        }

        // Pass to your regular message handler
        if (typeof handleMessage === 'function') {
            await handleMessage(sock, msg)
        } else {
            console.error('handleMessage is not a function — handler not loaded')
        }
    })
}

startBot()