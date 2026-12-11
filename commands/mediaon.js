/**
 * Media On Command
 * Enables all media processing commands
 * Owner-only
 */

const { owners } = require("../config");
const { isMediaEnabled, enableMediaMode } = require("../helper_commands/mediaMode");

/**
 * Check if sender is owner (reuses logic from handleMessage.js)
 */
async function isOwner(sock, msg) {
  if (!msg || !msg.key) return false;
  if (msg.key.fromMe === true) return true;

  const lid = msg.key.participant || msg.key.remoteJid;
  const store = sock.signalRepository?.lidMapping;
  if (!store) return false;

  const pn = await store.getPNForLID(lid);
  if (!pn) return false;

  return owners.includes(pn.split(":")[0]);
}

module.exports = {
  name: "mediaon",
  description: "Enable all media processing commands",
  ownerOnly: true,

  run: async ({ sock, msg }) => {
    const jid = msg.key.remoteJid;

    // Check owner authorization (reusing handleMessage.js logic)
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
