const { randomUUID } = require('node:crypto');
const {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  MessageFlags,
} = require('discord.js');
const { withDashboard } = require('./admin-navigation');
const sessions = new Map();

function render(session, id, page) {
  const count = Math.ceil(session.items.length / 25);
  const menu = new StringSelectMenuBuilder()
    .setCustomId(session.key)
    .setPlaceholder(session.placeholder)
    .addOptions(session.items.slice(page * 25, page * 25 + 25));
  const rows = [new ActionRowBuilder().addComponents(menu)];
  if (count > 1)
    rows.push(
      new ActionRowBuilder().addComponents(
        ...[
          [-1, 'Previous'],
          [1, 'Next'],
        ].map(([step, label]) =>
          new ButtonBuilder()
            .setCustomId(`list:${id}:${page + step}`)
            .setLabel(label)
            .setStyle(ButtonStyle.Secondary)
            .setDisabled(page + step < 0 || page + step >= count),
        ),
      ),
    );
  return rows;
}

function pagedMenu(userId, key, placeholder, items) {
  const session = { userId, key, placeholder, items };
  const id = randomUUID();
  if (items.length > 25) {
    sessions.set(id, session);
    setTimeout(() => sessions.delete(id), 15 * 60_000).unref();
  }
  return render(session, id, 0);
}

async function turnPage(interaction, isAdmin) {
  const [, id, index] = interaction.customId.split(':');
  const session = sessions.get(id);
  const page = Number(index);
  if (
    !session ||
    session.userId !== interaction.user.id ||
    (session.key.startsWith('admin:') && !isAdmin(interaction)) ||
    !Number.isInteger(page) ||
    page < 0 ||
    page * 25 >= session.items.length
  ) {
    const payload = { content: 'Reopen the list from its panel.', flags: MessageFlags.Ephemeral };
    const adminList = session?.key.startsWith('admin:') || interaction.message?.components?.some((row) =>
      row.components.some((control) => control.customId?.startsWith('admin:')));
    return interaction.reply(adminList ? withDashboard(payload) : payload);
  }
  const extra = interaction.message.components.filter(
    (row) => !row.components.some((c) => c.customId === session.key || c.customId?.startsWith('list:')),
  );
  return interaction.update({ components: [...render(session, id, page), ...extra] });
}
module.exports = { pagedMenu, turnPage };
