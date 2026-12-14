const { prefix } = require("../helper_commands/settings");
const { extractText } = require("./afk");

function getCommandRemainder(msg, commandName) {
  const text = extractText(msg);
  if (typeof text !== "string" || !text.startsWith(prefix)) return "";
  const body = text.slice(prefix.length);
  const match = body.match(/^([^\s]+)(?:\s+([\s\S]*))?$/);
  if (!match || match[1].toLowerCase() !== commandName.toLowerCase()) return "";
  return (match[2] || "").trim();
}

module.exports = { getCommandRemainder };
