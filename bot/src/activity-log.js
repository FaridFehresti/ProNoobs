const { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require('discord.js');
const { plain } = require('./community-posts');

function createActivityLog(api) {
  return async function activity(interaction, { title, description, kind, eventId, recordId }, { strict = false } = {}) {
    try {
      const panels = await api('/discord/community/panels');
      const panel = panels.find((item) => item.guild === interaction.guildId && item.kind === 'admin');
      if (!panel) return;
      const channel = await interaction.client.channels.fetch(panel.channel);
      const embed = new EmbedBuilder()
        .setColor(kind === 'prize' ? 0xf0ad4e : kind === 'solo' ? 0x62c5a1 : 0x9b7de4)
        .setAuthor({ name: 'PRONOOBS  •  ACTIVITY' })
        .setTitle(title)
        .setDescription(`${plain(description)}\n\nBy <@${interaction.user.id}>`)
        .setTimestamp();
      const actions = {
        prize: recordId ? `admin:club:detail:${eventId}:${recordId}` : 'admin:club:review',
        solo: `admin:club:directory:${eventId}:0`,
        team: `admin:team:open:${recordId}`,
        registration: `admin:registration:open:${eventId}:${recordId}`,
      };
      const labels = { prize: recordId ? 'Review pledge' : 'Manage prizes', solo: 'Browse players', team: 'View team', registration: 'Review entry' };
      const button = actions[kind]
        ? [new ActionRowBuilder().addComponents(new ButtonBuilder()
          .setCustomId(actions[kind]).setLabel(labels[kind]).setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('admin:dashboard:home').setLabel('Back to dashboard').setStyle(ButtonStyle.Secondary))]
        : [new ActionRowBuilder().addComponents(new ButtonBuilder()
          .setCustomId('admin:dashboard:home').setLabel('Back to dashboard').setStyle(ButtonStyle.Secondary))];
      await channel.send({ embeds: [embed], components: button, allowedMentions: { parse: [] } });
    } catch (error) {
      if (strict) throw error;
      console.error('Could not post staff activity:', error);
    }
  };
}

module.exports = { createActivityLog };
