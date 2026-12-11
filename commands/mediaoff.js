/**
 * Media Off Command
 * Disables all media processing commands
 * Owner-only
 */

const { isOwner } = require("../helper_commands/owners");
const { isMediaEnabled, disableMediaMode } = require("../helper_commands/mediaMode");

module.exports = {
  name: "mediaoff",
  description: "Disable all media processing commands",
  ownerOnly: true,

  run: async ({ sock, msg }) => {
    const jid = msg.key.remoteJid;

    // Defense in depth: the handler already enforces ownerOnly
    const isAuthorized = await isOwner(sock, msg);
    if (!isAuthorized) {
      return sock.sendMessage(jid, {
        text: "❌ This command is owner-only."
      });
    }

    // Check current state
    if (!isMediaEnabled()) {
      return sock.sendMessage(jid, {
        text: "ℹ️ Media mode is already DISABLED.\nUse `.mediaon` to re-enable."
      });
    }

    // Attempt to persist
    const success = disableMediaMode();
    
    if (!success) {
      return sock.sendMessage(jid, {
        text: "❌ Failed to disable media mode. Please check console logs."
      });
    }

    // Confirm to owner
    await sock.sendMessage(jid, {
      text: "✅ Media processing is now DISABLED.\n\n" +
            "All commands that download or process media (images, videos, " +
            "audio, stickers, screenshots, YouTube downloads, etc.) are now " +
            "BLOCKED until media mode is re-enabled.\n\n" +
            "Text-only commands and voice generation from text remain available.\n\n" +
            "Use `.mediaon` to re-enable media processing."
    });
  }
};
