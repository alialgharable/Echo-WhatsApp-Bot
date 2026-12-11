/**
 * Media On Command
 * Enables all media processing commands
 * Owner-only
 */

const { isOwner } = require("../helper_commands/owners");
const { isMediaEnabled, enableMediaMode } = require("../helper_commands/mediaMode");

module.exports = {
  name: "mediaon",
  description: "Enable all media processing commands",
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
    if (isMediaEnabled()) {
      return sock.sendMessage(jid, {
        text: "ℹ️ Media mode is already ENABLED."
      });
    }

    // Attempt to persist
    const success = enableMediaMode();
    
    if (!success) {
      return sock.sendMessage(jid, {
        text: "❌ Failed to enable media mode. Please check console logs."
      });
    }

    // Confirm to owner
    await sock.sendMessage(jid, {
      text: "✅ Media processing is now ENABLED.\n\n" +
            "All media commands are now available again."
    });
  }
};
