const statusStore = require("../helper_commands/statusStore");
const handleIncomingMessage = require("./handleIncomingMessage");

/** Process a Baileys notify batch without dropping later messages. */
async function handleMessageBatch(sock, { messages = [], type }, options = {}) {
  if (type !== "notify") return;
  const addStatus = options.addStatus || statusStore.addStatus;
  const log = options.log || console.log;
  const error = options.error || console.error;
  const processMessage = options.handleIncomingMessage || handleIncomingMessage;

  // Preserve the existing behavior of recording every status message in a batch.
  for (const msg of messages) {
    if (msg?.key?.remoteJid === "status@broadcast") {
      log("📥 New story received");
      addStatus(msg);
    }
  }

  for (const msg of messages) {
    if (!msg?.message || msg.key?.remoteJid === "status@broadcast") continue;
    try {
      await processMessage(sock, msg, options.incomingOptions);
    } catch (err) {
      error("MESSAGE HANDLER ERROR:", err);
    }
  }
}

module.exports = handleMessageBatch;
