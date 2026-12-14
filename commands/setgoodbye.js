const { configureGroupMessage } = require("../helper_commands/groupMessages");

module.exports = {
  name: "setgoodbye",
  description: "Owner: set the goodbye message (@user, @group placeholders)",
  ownerOnly: true,
  run: async (context) => configureGroupMessage({ ...context, feature: "goodbye", mode: "message" })
};
