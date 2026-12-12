const { downloadMediaMessage } = require('@whiskeysockets/baileys')
const { resendQuotedMedia, viewOnceReply } = require('../utils/resendQuotedMedia')

// Indirection so tests can replace the network download.
const deps = { downloadMediaMessage }

module.exports = {
    name: 'photo',
    description: 'Resend a replied image as a normal image (View Once media is not supported)',
    requiresMedia: true,

    run: ({ sock, msg }) => resendQuotedMedia({
        sock,
        msg,
        deps,
        mediaType: 'imageMessage',
        label: 'PHOTO',
        noun: 'image',
        viewOnceText: viewOnceReply('image'),
        notFoundText: '❌ Reply to an image with `.photo`',
        // Any format WhatsApp delivered is resent as-is; Baileys labels it image/jpeg as before.
        buildContent: (image) => ({ image, caption: '🖼️ Resent image' }),
    }),

    // Exposed for tests
    _deps: deps
}
