const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const dashboardId = 'admin:dashboard:home';
const dashboardBack = () => new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId(dashboardId).setLabel('Back to dashboard').setStyle(ButtonStyle.Secondary),
);

function withDashboard(payload) {
  const message = typeof payload === 'string' ? { content: payload } : payload;
  const components = message.components || [];
  const hasBack = components.some((row) => (row.toJSON?.() || row).components.some((component) =>
    component.custom_id === dashboardId));
  return hasBack ? message : { ...message, components: [...components, dashboardBack()] };
}

const staffReply = (interaction, method, payload) => interaction[method](withDashboard(payload));

module.exports = { dashboardBack, withDashboard, staffReply };
