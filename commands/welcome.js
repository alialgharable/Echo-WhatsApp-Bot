const { configureGroupMessage } = require("../helper_commands/groupMessages");

module.exports = {
  name: "welcome",
  description: "Owner: turn welcome messages on/off (.welcome [#group] on|off)",
  ownerOnly: true,
  run: async (context) => configureGroupMessage({ ...context, feature: "welcome", mode: "toggle" })
};
