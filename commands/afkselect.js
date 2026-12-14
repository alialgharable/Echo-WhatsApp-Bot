const { selectOwnerAfkMessage, setAfkStatus } = require("../helper_commands/afkStore");
const { getSenderJid } = require("../utils/afk");

module.exports = {
  name: "afkN",
  description: "Activate a saved response with `.afk<number>`",
  ownerOnly: true,
  primaryOwnerOnly: true,
  ignoreGlobal: true,
  run: async ({ sock, msg, selection, filePath, messagesFilePath }) => {
    const jid = await getSenderJid(sock, msg);
    if (!jid) {
      return sock.sendMessage(msg.key.remoteJid, { text: "❌ I could not identify your WhatsApp account." }, { quoted: msg });
    }
    const number = Number(selection);
    const selected = await selectOwnerAfkMessage(jid, number, messagesFilePath);
    if (!selected) {
      return sock.sendMessage(msg.key.remoteJid, {
        text: `❌ AFK message ${selection} does not exist. Use .afklist to see your saved messages.`
      }, { quoted: msg });
    }
    try {
      await setAfkStatus(jid, selected.message, filePath);
    } catch (err) {
      console.error("AFK ACTIVATION ERROR:", err?.message || err);
      try {
        return await sock.sendMessage(msg.key.remoteJid, {
          text: `❌ Message ${selected.index} remains selected, but I could not activate AFK. Please try again.`
        }, { quoted: msg });
      } catch (replyError) {
        console.error("AFK ACTIVATION ERROR REPLY FAILED:", replyError?.message || replyError);
        return;
      }
    }
    return sock.sendMessage(msg.key.remoteJid, {
      text: `✅ You are now marked AFK with message ${selected.index}: ${selected.message}`
    }, { quoted: msg });
  }
};
