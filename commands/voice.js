const { downloadMediaMessage } = require('@whiskeysockets/baileys')
const { resendQuotedMedia, viewOnceReply } = require('../utils/resendQuotedMedia')

// Indirection so tests can replace the network download.
const deps = { downloadMediaMessage }

module.exports = {
    name: 'voice',
    description: 'Resend a replied voice message as a normal voice message (View Once media is not supported)',
    requiresMedia: true,

    run: ({ sock, msg }) => resendQuotedMedia({
        sock,
        msg,
        deps,
        mediaType: 'audioMessage',
        label: 'VOICE',
        noun: 'voice message',
        viewOnceText: viewOnceReply('voice message'),
        notFoundText: '❌ Reply to a voice message with `.voice`',
        buildContent: (audio) => ({
            audio,
            ptt: true,
            mimetype: 'audio/ogg; codecs=opus'
        }),
    }),

    // Exposed for tests
    _deps: deps
}
