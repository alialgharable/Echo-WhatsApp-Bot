const { downloadMediaMessage } = require('@whiskeysockets/baileys')
const { resendQuotedMedia, viewOnceReply } = require('../utils/resendQuotedMedia')

// Indirection so tests can replace the network download.
const deps = { downloadMediaMessage }

module.exports = {
    name: 'video',
    description: 'Resend a replied video as a normal video (View Once media is not supported)',
    requiresMedia: true,

    run: ({ sock, msg }) => resendQuotedMedia({
        sock,
        msg,
        deps,
        mediaType: 'videoMessage',
        label: 'VIDEO',
        noun: 'video',
        viewOnceText: viewOnceReply('video'),
        notFoundText: '❌ Reply to a video with `.video`',
        buildContent: (video, media) => ({
            video,
            mimetype: media.mimetype || undefined,
            caption: '🎥 Resent video'
        }),
    }),

    // Exposed for tests
    _deps: deps
}
