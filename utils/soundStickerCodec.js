/**
 * Installs wa-sound-sticker's protobuf codec (audioStickerMessage, field 134)
 * into Baileys' proto object. Must run before makeWASocket() so messages are
 * encoded/decoded with the extension. Failure only disables .soundsticker.
 */

let state = { initialized: false, error: null };

async function initSoundStickerCodec(proto, { importer = () => import("wa-sound-sticker") } = {}) {
    if (state.initialized) return true;
    try {
        const { installSoundStickerCodec } = await importer();
        installSoundStickerCodec(proto);
        state = { initialized: true, error: null };
        return true;
    } catch (err) {
        state = { initialized: false, error: err?.message || String(err) };
        return false;
    }
}

function getSoundStickerCodecStatus() {
    return { ...state };
}

module.exports = {
    initSoundStickerCodec,
    getSoundStickerCodecStatus,
};
