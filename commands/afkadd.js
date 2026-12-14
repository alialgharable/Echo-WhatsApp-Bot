const { addOwnerAfkMessage } = require("../helper_commands/afkStore");
const { getSenderJid } = require("../utils/afk");
const { getCommandRemainder } = require("../utils/afkCommand");

module.exports = {
  name: "afkadd",
  description: "Save a custom AFK response",
  ownerOnly: true,
  primaryOwnerOnly: true,
  ignoreGlobal: true,
  run: async ({ sock, msg, args, messagesFilePath }) => {
    const jid = await getSenderJid(sock, msg);
    if (!jid) {
      return sock.sendMessage(msg.key.remoteJid, { text: "❌ I could not identify your WhatsApp account." }, { quoted: msg });
    }
    const message = getCommandRemainder(msg, "afkadd") || args.join(" ").trim();
    if (!message) {
      return sock.sendMessage(msg.key.remoteJid, {
        text: "Usage: `.afkadd <message>`\nExample: `.afkadd sleeping, call if urgent`"
      }, { quoted: msg });
    }

    const result = await addOwnerAfkMessage(jid, message, messagesFilePath);
    if (!result.added && result.reason === "duplicate") {
      return sock.sendMessage(msg.key.remoteJid, { text: "❌ That AFK message is already saved." }, { quoted: msg });
    }
    return sock.sendMessage(msg.key.remoteJid, {
      text: `✅ AFK message ${result.index} saved. Use .afk${result.index} to activate it.`
    }, { quoted: msg });
  }
};
