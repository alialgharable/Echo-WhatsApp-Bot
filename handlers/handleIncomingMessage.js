const handleMessage = require("./handleMessage");
const { processAfkMessage } = require("../utils/afk");
const { moderateIncomingMessage } = require("../utils/antiLink");

const handledMessages = new Map();
const MESSAGE_DEDUPE_TTL_MS = 10 * 60 * 1000;
const MAX_HANDLED_MESSAGES = 5000;

function claimMessage(msg) {
  const jid = msg?.key?.remoteJid;
  const id = msg?.key?.id;
  if (!jid || !id) return true;
  const now = Date.now();
  for (const [key, timestamp] of handledMessages) {
    if (now - timestamp >= MESSAGE_DEDUPE_TTL_MS) handledMessages.delete(key);
  }
  const key = `${jid}\u0000${id}`;
  if (handledMessages.has(key)) return false;
  handledMessages.set(key, now);
  while (handledMessages.size > MAX_HANDLED_MESSAGES) {
    handledMessages.delete(handledMessages.keys().next().value);
  }
  return true;
}

async function handleIncomingMessage(sock, msg, { afkFilePath, antiLinkFilePath, commandHandler = handleMessage, moderator = moderateIncomingMessage } = {}) {
  if (!claimMessage(msg)) return;
  await processAfkMessage(sock, msg, { filePath: afkFilePath });
  const moderation = await moderator(sock, msg, { filePath: antiLinkFilePath });
  if (moderation?.moderated) return;
  await commandHandler(sock, msg);
}

function resetHandledMessages() {
  handledMessages.clear();
}

module.exports = handleIncomingMessage;
module.exports.resetHandledMessages = resetHandledMessages;
