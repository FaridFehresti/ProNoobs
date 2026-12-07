const { randomUUID } = require('node:crypto');
const { ButtonStyle, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } = require('discord.js');
const { base, btn, row, plain, quiet, prizePanel, postPrizeDonation } = require('./community-posts');
const { pagedMenu } = require('./paged-menu');
const { withDashboard } = require('./admin-navigation');
const priv = { flags: MessageFlags.Ephemeral, allowedMentions: quiet };
const input = (id, label, max, value = '', required = true) => {
  const field = new TextInputBuilder()
    .setCustomId(id)
    .setLabel(label)
    .setMaxLength(max)
    .setRequired(required)
    .setStyle(max > 120 ? TextInputStyle.Paragraph : TextInputStyle.Short);
  if (value) field.setValue(value);
  return row(field);
};
const modal = (key, title, ...fields) =>
  new ModalBuilder()
    .setCustomId(key)
    .setTitle(title)
    .addComponents(...fields);
const item = (label, value, description) => ({
  label: String(label).slice(0, 100),
  value: String(value),
  ...(description ? { description: String(description).slice(0, 100) } : {}),
});
function createCommunityPanel(api, activity = async () => {}) {
  const drafts = new Map();
  function keep(data) {
    const key = randomUUID();
    drafts.set(key, data);
    setTimeout(() => drafts.delete(key), 15 * 60_000).unref();
    return key;
  }
  return async function handle(i) {
    const staff = i.customId.startsWith('admin:club:');
    const [action, eventId, arg, rev] = i.customId.replace(/^(admin:)?club:/, '').split(':');
    if (
      !staff &&
      ['review', 'pickEvent', 'manageEvent', 'winner', 'winnerForm', 'approve', 'reject', 'remove'].includes(
        action,
      )
    )
      return i.reply({ ...priv, content: 'Staff access required.' });
    const prefix = staff ? 'admin:club:' : 'club:';
    const guild = i.guildId,
      actor = i.user.id,
      path = base(guild);
    const say = (content, components = []) => i.reply(staff
      ? withDashboard({ ...priv, content, components }) : { ...priv, content, components });
    const update = (content, components = []) => i.update(staff
      ? withDashboard({ content, components, allowedMentions: quiet }) : { content, components, allowedMentions: quiet });
    const options = (key, title, items) => (items.length ? pagedMenu(actor, prefix + key, title, items) : []);
    const write = (url, method, body) => api(url, { method, body: JSON.stringify(body) });
    const scoped = eventId ? path + '/' + eventId : null;
    const display = (title, lines, pageKey, page = 0) => {
      const pages = [''];
      for (const line of lines) {
        if ((pages.at(-1) + line).length > 1450) pages.push('');
        pages[pages.length - 1] += line + '\n';
      }
      const n = Math.max(0, Math.min(pages.length - 1, page));
      const nav = [];
      if (n) nav.push(btn(prefix + pageKey + ':' + (n - 1), 'Previous'));
      if (n + 1 < pages.length) nav.push(btn(prefix + pageKey + ':' + (n + 1), 'Next'));
      return say(
        '**' + title + '**\n' + (pages[n] || 'Nothing listed yet.'),
        nav.length ? [row(...nav)] : [],
      );
    };
    const showPrizes = async (selectedEvent, page = 0) => {
      const all = await api(path + '/' + selectedEvent.id + '/prizes');
      const awards = [...new Set(all.map((prize) => prize.name))];
      const pageCount = Math.max(1, Math.ceil(awards.length / 6));
      const currentPage = Math.max(0, Math.min(page, pageCount - 1));
      const names = new Set(awards.slice(currentPage * 6, currentPage * 6 + 6));
      const card = prizePanel(selectedEvent, all.filter((prize) => names.has(prize.name)),
        { awards: awards.length, prizes: all.length });
      const buttons = [];
      if (currentPage > 0) buttons.push(btn('club:prizesFor:' + selectedEvent.id + ':' + (currentPage - 1), 'Previous'));
      if (currentPage + 1 < pageCount) buttons.push(btn('club:prizesFor:' + selectedEvent.id + ':' + (currentPage + 1), 'Next'));
      return i.reply({ ...priv, content: '', embeds: card.embeds,
        components: buttons.length ? [row(...buttons), ...card.components] : card.components });
    };
    if (action === 'history' || action === 'past') {
      const archive = await api(path + '/history');
      if (action === 'history')
        return say(
          '**Tournament history**' + (archive.length ? '' : '\nNo finished tournaments yet.'),
          options(
            'past',
            'Choose an event',
            archive.map((e) => item(e.name, e.event, e.status)),
          ),
        );
      const selected = i.values?.[0] || eventId,
        e = archive.find((e) => e.event === selected);
      if (!e) return say('That tournament is no longer archived.');
      const awards = await api(path + '/' + selected + '/prizes');
      const date = (x) => (x ? ' <t:' + Math.floor(Date.parse(x) / 1000) + ':d>' : ' unavailable');
      return display(
        plain(e.name),
        [
          'Start:' + date(e.starts_at) + ' · End:' + date(e.ended_at) + ' · ' + e.status,
          '**Registered teams**',
          ...e.teams.map(plain),
          '**Prizes and winners**',
          ...awards.map(
            (p) =>
              plain(p.name) +
              ' · ' +
              plain(p.description) +
              (p.winner ? ' · Winner: ' + plain(p.winner) : ' · Winner pending'),
          ),
        ],
        'past:' + selected,
        Number(arg || 0),
      );
    }
    if (
      action === 'previewSolo' ||
      action === 'previewPrize' ||
      action === 'save' ||
      action === 'toggle' ||
      action === 'cancel'
    ) {
      const draft = drafts.get(eventId);
      if (!draft || draft.actor !== actor || draft.guild !== guild)
        return say('This preview expired. Open the panel again.');
      if (action === 'cancel') {
        drafts.delete(eventId);
        return update('Cancelled.');
      }
      if (action === 'save') {
        drafts.delete(eventId);
        const target = path + '/' + draft.event;
        if (draft.type === 'solo') {
          await write(target + '/solo', 'PUT', {
            actor,
            name: draft.name,
            position: draft.position,
            feature: draft.feature,
          });
          await activity(i, { title: '🧩 Player looking for a team', description: `${draft.name}${draft.position ? ` · ${draft.position}` : ''}${draft.feature ? ' · Can appear in updates' : ''}`, kind: 'solo', eventId: draft.event });
        } else {
          const pledge = await write(target + '/pledges', 'POST', {
            actor,
            category: draft.category,
            description: draft.description,
          });
          await activity(i, { title: '🎁 Prize pledged', description: `${draft.category} · ${draft.description}`, kind: 'prize', eventId: draft.event, recordId: pledge.id });
        }
        return update(
          draft.type === 'solo'
            ? 'Your listing is visible in Find a team.'
            : 'Pledge submitted for staff review.',
        );
      }
      const solo = draft.type === 'solo';
      if (action === 'toggle') draft.feature = !draft.feature;
      if (action === 'previewSolo') {
        draft.name = i.fields.getTextInputValue('name').trim();
        draft.position = i.fields.getTextInputValue('position').trim();
      }
      if (action === 'previewPrize') {
        draft.category = i.fields.getTextInputValue('category').trim();
        draft.description = i.fields.getTextInputValue('description').trim();
      }
      const controls = [
        btn('club:save:' + eventId, solo ? 'Publish listing' : 'Submit pledge', ButtonStyle.Success),
        btn('club:cancel:' + eventId, 'Cancel'),
      ];
      if (solo)
        controls.unshift(
          btn('club:toggle:' + eventId, (draft.feature ? '☑' : '☐') + ' Feature my name in updates'),
        );
      const text = solo
        ? '**Your public listing**\n' +
          plain(draft.name) +
          (draft.position ? ' · ' + plain(draft.position) : '') +
          '\n' +
          (draft.feature
            ? 'Your name may appear in countdowns without a ping.'
            : 'Only the directory will show your name.')
        : '**Review your pledge**\n' + plain(draft.category) + ' · ' + plain(draft.description);
      return (action === 'toggle' ? update : say)(text, [row(...controls)]);
    }
    if (action === 'listSolo') {
      const dir = await api(scoped + '/directory'),
        own = dir.solos.find((s) => s.actor === actor);
      const key = keep({ type: 'solo', guild, actor, event: eventId, feature: own?.feature || false });
      return i.showModal(
        modal(
          'club:previewSolo:' + key,
          'Looking for a team',
          input('name', 'Dota name', 80, own?.name),
          input('position', 'Preferred position (optional)', 60, own?.position, false),
        ),
      );
    }
    if (action === 'withdraw') {
      await write(scoped + '/solo', 'DELETE', { actor });
      await activity(i, { title: '🧩 Player withdrew their listing', description: 'Looking for a team listing removed.', kind: 'solo', eventId });
      return update('Your listing has been withdrawn.');
    }
    if (action === 'category') {
      const cat = i.values[0] === 'custom' ? '' : i.values[0].slice(1);
      const key = keep({ type: 'prize', guild, actor, event: eventId });
      return i.showModal(
        modal(
          'club:previewPrize:' + key,
          'Donate a prize',
          input('category', 'Award category', 80, cat),
          input('description', 'What are you pledging?', 300),
        ),
      );
    }
    if (action === 'editPrize' || action === 'winnerForm') {
      return i.showModal(
        action === 'editPrize'
          ? modal(
              prefix + 'revision:' + eventId + ':' + arg + ':' + rev,
              'Edit prize pledge',
              input('description', 'Revised prize text', 300),
            )
          : modal(
              prefix + 'winner:' + eventId + ':' + arg,
              'Record award winner',
              input('name', 'Winning player or team', 120),
            ),
      );
    }
    if (action === 'winner') {
      await write(scoped + '/awards/' + arg + '/winner', 'PUT', { name: i.fields.getTextInputValue('name') });
      await activity(i, { title: '🏆 Award winner recorded', description: i.fields.getTextInputValue('name'), kind: 'prize', eventId });
      return say('Winner saved to the prize board and tournament history.');
    }
    if (['revision', 'approve', 'reject', 'remove'].includes(action)) {
      if (action !== 'revision' && !staff) return say('Staff access required.');
      if (action === 'approve') await i.deferReply({ flags: MessageFlags.Ephemeral });
      await write(scoped + '/pledges/' + arg, 'PATCH', {
        action: action === 'revision' ? 'edit' : action,
        revision: Number(rev),
        actor,
        ...(action === 'revision' ? { description: i.fields.getTextInputValue('description') } : {}),
      });
      const verb = { revision: 'edited', approve: 'approved', reject: 'rejected', remove: 'removed' }[action];
      await activity(i, { title: `🎁 Prize ${verb}`, description: `Pledge #${arg}`, kind: 'prize', eventId, recordId: arg });
      if (action === 'approve') {
        const approvedReply = (content) => i.editReply(withDashboard({ content, allowedMentions: quiet }));
        try {
          const channel = await postPrizeDonation(i.client, api, guild, eventId, arg);
          return approvedReply(channel
            ? `Prize approved and celebrated in <#${channel}>. The prize board will refresh shortly.`
            : 'Prize approved. Set up a prize channel to share future bounties.');
        } catch (error) {
          console.error('Could not announce approved prize:', error);
          return approvedReply('Prize approved, but the prize channel message could not be posted. Check the bot’s access to that channel.');
        }
      }
      return say('Prize updated.');
    }
    if (action === 'detail') {
      const list = await api(scoped + '/manage' + (staff ? '' : '?actor=' + actor)),
        p = list.find((p) => String(p.id) === String(i.values?.[0] || arg));
      if (!p) return say('Pledge unavailable.');
      const key = eventId + ':' + p.id + ':' + p.revision;
      const controls = staff
        ? [
            ...(p.status === 'pending'
              ? [
                  btn(prefix + 'approve:' + key, 'Approve', ButtonStyle.Success),
                  btn(prefix + 'reject:' + key, 'Reject'),
                ]
              : []),
            btn(prefix + 'remove:' + key, 'Remove prize', ButtonStyle.Danger),
            ...(p.approved ? [btn(prefix + 'winnerForm:' + eventId + ':' + p.award, 'Record winner')] : []),
          ]
        : [btn('club:editPrize:' + key, 'Edit pledge')];
      return say(
        '**' +
          plain(p.name) +
          '** · ' +
          p.status +
          '\nPledge: ' +
          plain(p.description) +
          '\nDonor: <@' +
          p.donor +
          '>' +
          (p.approved ? '\nOn the board: ' + plain(p.approved) : ''),
        [row(...controls)],
      );
    }
    if (action === 'prizesFor') return showPrizes(await api('/tournaments/' + eventId), Number(arg || 0));
    const event = eventId && action === 'manageEvent' ? { id: eventId } : await api(path + '/current');
    if (action === 'review') {
      if (event) {
        const list = await api(path + '/' + event.id + '/manage');
        return say(
          `**Manage prizes · ${plain(event.name)}**\n${list.length ? 'Choose a pledge to review.' : 'No pledges to review yet.'}`,
          [...options('detail:' + event.id, 'Choose pledge',
            list.map((p) => item(p.name, p.id, p.status + ' · ' + p.description))),
          row(btn('admin:club:archive', 'Past tournaments'))],
        );
      }
    }
    if (action === 'review' || action === 'archive') {
      const past = await api(path + '/history');
      return say(
        '**Past tournament prizes**\nChoose a finished tournament to review pledges or record a winner.',
        options('pickEvent', 'Choose tournament', past.map((e) => item(e.name, e.event, 'Archived · record winners'))),
      );
    }
    if (action === 'pickEvent' || action === 'manageEvent' || action === 'mine') {
      const eid = i.values?.[0] || event?.id;
      if (!eid) return say('No current tournament.');
      const list = await api(path + '/' + eid + '/manage' + (staff ? '' : '?actor=' + actor));
      return say(
        list.length ? 'Choose a pledge.' : 'No pledges to review.',
        options(
          'detail:' + eid,
          'Choose pledge',
          list.map((p) => item(p.name, p.id, p.status + ' · ' + p.description)),
        ),
      );
    }
    if (!event)
      return say('No current tournament. You can still browse previous events.', [
        row(btn('club:history', 'Tournament history')),
      ]);
    const eid = event.id,
      target = path + '/' + eid;
    if (action === 'find') {
      const dir = await api(target + '/directory'),
        own = dir.solos.find((s) => s.actor === actor);
      const active =
        ['upcoming', 'registration_open'].includes(event.status) &&
        (!event.starts_at || Date.parse(event.starts_at) > Date.now());
      const controls = [btn('club:directory:' + eid + ':0', 'Browse players and teams')];
      if (active)
        controls.push(
          btn(
            'club:listSolo:' + eid,
            own ? 'Edit my listing' : 'I’m looking for a team',
            ButtonStyle.Primary,
          ),
        );
      if (own) controls.push(btn('club:withdraw:' + eid, 'Withdraw listing'));
      return say(
        '**Find a team · ' +
          plain(event.name) +
          '**\n' +
          dir.solos.length +
          ' solo players · ' +
          dir.teams.filter((t) => t.players < 5).length +
          ' recruiting teams',
        [row(...controls)],
      );
    }
    if (action === 'directory') {
      const dir = await api(scoped + '/directory');
      return display(
        'Looking for a stack',
        [
          ...dir.teams
            .filter((t) => t.players < 5)
            .map((t) => plain(t.name) + ' · ' + (5 - t.players) + ' open slots'),
          ...dir.solos.map(
            (s) => plain(s.name) + ' · <@' + s.actor + '>' + (s.position ? ' · ' + plain(s.position) : ''),
          ),
        ],
        'directory:' + eventId,
        Number(arg || 0),
      );
    }
    if (action === 'donate') {
      const cats = await api(target + '/categories');
      return say(
        'Choose an award or create your own.',
        options('category:' + eid, 'Award category', [
          item('Create a custom award', 'custom'),
          ...cats.map((n) => item(n, '=' + n)),
        ]),
      );
    }
    if (action === 'prizes') return showPrizes(event);
    return false;
  };
}
module.exports = { createCommunityPanel };
