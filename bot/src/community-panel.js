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
const canRecruit = (event) => ['upcoming', 'registration_open'].includes(event.status) &&
  (!event.starts_at || Date.parse(event.starts_at) > Date.now());
const soloAction = (action, key, draft) => `club:${action}:${key}:${draft.revision}`;
const soloModal = (key, draft) => modal(
  soloAction('previewSolo', key, draft), 'Looking for a team',
  input('name', 'Dota name', 80, draft.name),
  input('mmr', 'Current MMR', 10, draft.mmrText),
  input('position', 'Preferred position (optional)', 60, draft.position, false),
);
function soloPreview(key, draft) {
  const listing = [plain(draft.name), draft.mmr + ' MMR', plain(draft.position)].filter(Boolean).join(' · ');
  const visibility = draft.feature
    ? 'Your name may appear in countdowns without a ping.'
    : 'Your name will appear in the directory.';
  return {
    content: `**Your public listing**\n${listing}\n${visibility}`,
    components: [row(
      btn(soloAction('toggleSolo', key, draft), (draft.feature ? '☑' : '☐') + ' Feature my name in updates'),
      btn(soloAction('saveSolo', key, draft), 'Publish listing', ButtonStyle.Success),
      btn(soloAction('editSolo', key, draft), 'Edit details'),
      btn(soloAction('cancelSolo', key, draft), 'Cancel'),
    )],
  };
}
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
    if (['previewSolo', 'editSolo', 'toggleSolo', 'saveSolo', 'cancelSolo'].includes(action)) {
      const draft = drafts.get(eventId);
      if (draft?.type !== 'solo' || draft.actor !== actor || draft.guild !== guild ||
          String(draft.revision) !== arg)
        return say('This listing form has expired. Use the latest preview or reopen Find a team.');
      if (draft.saving) return say('Your listing is being published.');
      if (action === 'editSolo') return i.showModal(soloModal(eventId, draft));
      if (action === 'cancelSolo') {
        drafts.delete(eventId);
        return update('Cancelled.');
      }
      if (action === 'previewSolo') {
        draft.name = i.fields.getTextInputValue('name').trim();
        draft.position = i.fields.getTextInputValue('position').trim();
        draft.mmrText = i.fields.getTextInputValue('mmr').trim();
        draft.revision++;
        const mmr = Number(draft.mmrText);
        if (!draft.name || !/^\d+$/.test(draft.mmrText) || mmr > 2147483647) {
          draft.mmr = undefined;
          return say('Enter your Dota name and a whole-number MMR between 0 and 2,147,483,647.',
            [row(btn(soloAction('editSolo', eventId, draft), 'Try again', ButtonStyle.Primary))]);
        }
        draft.mmr = mmr;
        const preview = soloPreview(eventId, draft);
        return say(preview.content, preview.components);
      }
      if (draft.mmr == null) return say('Complete the listing form first.');
      if (action === 'toggleSolo') {
        draft.feature = !draft.feature;
        const preview = soloPreview(eventId, draft);
        return update(preview.content, preview.components);
      }
      draft.saving = true;
      try {
        await i.deferUpdate();
        await write(path + '/' + draft.event + '/solo', 'PUT', {
          actor, name: draft.name, position: draft.position, feature: draft.feature, mmr: draft.mmr,
        });
      } catch (error) {
        draft.saving = false;
        const preview = soloPreview(eventId, draft);
        const message = 'Could not publish your listing. ' + (error.message || 'Try again.');
        return i.deferred
          ? i.editReply({ ...preview, content: message + '\n\n' + preview.content, allowedMentions: quiet })
          : say(message, preview.components);
      }
      drafts.delete(eventId);
      await i.editReply({ content: 'Your listing is visible in Find a team.', components: [], allowedMentions: quiet });
      return activity(i, { title: '🧩 Player looking for a team', description: `${draft.name}${draft.position ? ` · ${draft.position}` : ''}${draft.feature ? ' · Can appear in updates' : ''}`, kind: 'solo', eventId: draft.event });
    }
    if (['previewPrize', 'save', 'cancel'].includes(action)) {
      const draft = drafts.get(eventId);
      if (draft?.type !== 'prize' || draft.actor !== actor || draft.guild !== guild)
        return say('This preview expired. Open the panel again.');
      if (action === 'cancel') {
        drafts.delete(eventId);
        return update('Cancelled.');
      }
      if (action === 'save') {
        drafts.delete(eventId);
        const pledge = await write(path + '/' + draft.event + '/pledges', 'POST', {
          actor, category: draft.category, description: draft.description,
        });
        await activity(i, { title: '🎁 Prize pledged', description: `${draft.category} · ${draft.description}`, kind: 'prize', eventId: draft.event, recordId: pledge.id });
        return update('Pledge submitted for staff review.');
      }
      draft.category = i.fields.getTextInputValue('category').trim();
      draft.description = i.fields.getTextInputValue('description').trim();
      return say('**Review your pledge**\n' + plain(draft.category) + ' · ' + plain(draft.description), [row(
        btn('club:save:' + eventId, 'Submit pledge', ButtonStyle.Success),
        btn('club:cancel:' + eventId, 'Cancel'),
      )]);
    }
    if (action === 'listSolo') {
      const dir = await api(scoped + '/directory'),
        own = dir.solos.find((s) => s.actor === actor);
      const draft = { type: 'solo', guild, actor, event: eventId, revision: 0,
        feature: own?.feature || false, name: own?.name, position: own?.position, mmrText: own?.mmr?.toString() };
      return i.showModal(soloModal(keep(draft), draft));
    }
    if (action === 'withdraw') {
      await write(scoped + '/solo', 'DELETE', { actor });
      await activity(i, { title: '🧩 Player withdrew their listing', description: 'Looking for a team listing removed.', kind: 'solo', eventId });
      return update('Your listing has been withdrawn.');
    }
    if (action === 'contact' || action === 'setContact') {
      const url = path + '/teams/' + eventId + '/contact';
      const settings = action === 'contact'
        ? await api(url + '?actor=' + actor)
        : await write(url, 'PUT', { actor, enabled: arg === 'on' });
      const text = settings.enabled
        ? 'Your Discord profile is shared on this server while your team appears in Recruiting teams.'
        : 'Your Discord profile is private in Recruiting teams. Sharing lets players in this server open it while your team is recruiting.';
      return (action === 'contact' ? say : update)(text, [row(btn(
        'club:setContact:' + eventId + ':' + (settings.enabled ? 'off' : 'on'),
        settings.enabled ? 'Hide my Discord profile' : 'Share my Discord profile',
      ), btn('register:panel-mine', 'Manage roster'))]);
    }
    if (action === 'recruiting' || action === 'recruitingTeam') {
      await i.deferReply({ flags: MessageFlags.Ephemeral });
      const back = row(btn('club:find', 'Find a team'));
      const respond = (content, components) => i.editReply({ content, components, allowedMentions: quiet });
      if (action === 'recruitingTeam') {
        const team = await api(scoped + '/recruiting/' + i.values[0]);
        const browse = row(btn('club:recruiting:' + eventId, 'Back to recruiting teams'));
        if (!team) return respond('This team is no longer recruiting for this tournament.', [browse, back]);
        const open = 5 - team.players;
        const roster = team.roster.map((p) => `${plain(p.name)} · ${p.mmr} MMR${p.captain ? ' · Captain' : ''}`);
        const contact = team.captainContact ? '\nCaptain contact · <@' + team.captainContact + '>' : '';
        return respond([`**${plain(team.name)}** · ${open} open ${open === 1 ? 'slot' : 'slots'}`, ...roster].join('\n') + contact, [browse, back]);
      }
      const event = await api(path + '/current');
      if (!event || String(event.id) !== eventId || !canRecruit(event))
        return respond('Recruiting is closed for this tournament.', [back]);
      const dir = await api(scoped + '/directory');
      const teams = dir.teams.filter((team) => team.players < 5);
      return respond(teams.length ? '**Recruiting teams**' : 'No teams are recruiting for this tournament.', [
        ...options('recruitingTeam:' + eventId, 'Choose a team to view its roster',
          teams.map((team) => item(team.name, team.id, (5 - team.players) + ' open slots'))),
        back,
      ]);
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
      const active = canRecruit(event);
      const recruiting = active ? dir.teams.filter((t) => t.players < 5).length : 0;
      const controls = [btn('club:directory:' + eid + ':0', 'Browse players and teams')];
      if (recruiting) controls.push(btn('club:recruiting:' + eid, 'Recruiting teams'));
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
          recruiting +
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
            (s) => plain(s.name) + ' · <@' + s.actor + '>' +
              (s.mmr == null ? '' : ' · ' + s.mmr + ' MMR') +
              (s.position ? ' · ' + plain(s.position) : ''),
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
