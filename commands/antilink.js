const { configureAntiLink } = require("../helper_commands/antiLinkConfig");

module.exports = {
  name: "antilink",
  description: "Owner: configure link moderation for a group (.antilink [#group] on|off|status|allow|remove|action|exempt)",
  ownerOnly: true,
  run: async context => configureAntiLink(context)
};
