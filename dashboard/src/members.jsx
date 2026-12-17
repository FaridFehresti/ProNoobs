import React, { useState } from 'react';
import { Alert, Button, Checkbox, FileButton, Group, Image, Modal, NumberInput, Select, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import { Confirm, Empty, Feedback, PlayerForm, Result, Section, Status, options, request, stamp, useAction, useData } from './shared';

export function Home({ event, go }) {
  const registrations = useData(event ? '/my-registrations' : null);
  return <Stack className="workspace-stack">
    <section className="event-hero" aria-labelledby="current-event-title" style={{ '--event-art': 'url("/assets/drow-ranger-scene.webp")' }}>
      <Stack className="event-hero-content" gap="md">
        {event && <Group><Status value={event.status} /></Group>}
        <Title id="current-event-title" order={2}>{event?.name || 'Get ready for the next tournament'}</Title>
        <Text>{event?.description || (event ? 'See the tournament schedule and get your roster ready.' : 'You can manage your roster and browse previous tournaments while the next event is being scheduled.')}</Text>
        <Group>
          <Button onClick={() => go(event ? 'register' : 'my-team')}>{event ? 'View registration' : 'Manage my team'}</Button>
          <Button variant="default" onClick={() => go(event ? 'teams' : 'history')}>{event ? 'Browse teams' : 'Tournament history'}</Button>
        </Group>
      </Stack>
    </section>
    {event && <SimpleGrid cols={{ base: 1, sm: 3 }} className="summary-grid">
      <Section title="Tournament start"><Text fw={700}>{event.starts_at ? stamp(event.starts_at) : 'To be announced'}</Text></Section>
      <Section title="Registration deadline"><Text fw={700}>{event.registration_deadline ? stamp(event.registration_deadline) : 'To be announced'}</Text></Section>
      <Section title="Your registration"><Result state={registrations}>{(entries) => {
        const entry = entries?.find(({ tournament_id }) => String(tournament_id) === String(event.id));
        return entry ? <Status value={entry.status} /> : <Text fw={700}>No entry yet</Text>;
      }}</Result></Section>
    </SimpleGrid>}
    <SimpleGrid cols={{ base: 1, sm: 2 }}>
      <Section className="shortcut-panel" title="My team"><Text c="dimmed">Manage your roster, team name, and logo.</Text><Button variant="default" onClick={() => go('my-team')}>Manage my team</Button></Section>
      <Section className="shortcut-panel" title="Tournament prizes"><Text c="dimmed">See approved rewards or pledge a prize.</Text><Button variant="default" onClick={() => go('prizes')}>View prizes</Button></Section>
    </SimpleGrid>
  </Stack>;
}

function CreateTeam({ close, created, action }) {
  const [form, setForm] = useState({ name: '', captainDisplayName: '', captainMmr: '', captainAgreementAccepted: false });
  const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  return <Modal opened title="Create your team" onClose={() => !action.busy && close()}>
    <form onSubmit={async (event) => {
      event.preventDefault();
      const saved = await action.run(async () => created(await request('/teams', 'POST', form)), 'Team created. You can now build your roster.');
      if (saved) close();
    }}>
      <Stack>
        <TextInput label="Team name" required maxLength={120} value={form.name} onChange={(e) => set('name', e.currentTarget.value)} />
        <TextInput label="Your Dota name" required maxLength={120} value={form.captainDisplayName} onChange={(e) => set('captainDisplayName', e.currentTarget.value)} />
        <NumberInput label="Your MMR" required allowDecimal={false} min={0} max={2147483647} value={form.captainMmr} onChange={(value) => set('captainMmr', value)} />
        <Text size="sm">As captain, you take responsibility for your team, agree to follow tournament rules and fair-play MMR limits, treat players respectfully, and communicate with organizers.</Text>
        <Checkbox label="I accept the captain agreement" checked={form.captainAgreementAccepted} onChange={(e) => set('captainAgreementAccepted', e.currentTarget.checked)} />
        <Feedback action={action} />
        <Button type="submit" loading={action.busy} disabled={!form.captainAgreementAccepted || !Number.isInteger(form.captainMmr)}>Create team</Button>
      </Stack>
    </form>
  </Modal>;
}

export function Roster({ team, edit }) {
  return <Stack gap={0} className="row-list">{team.members?.map((player) => <Group key={player.id} justify="space-between" className="data-row">
    <Group gap="xs"><Text fw={700}>{player.displayName}</Text>{player.isCaptain && <Status value="captain" />}</Group>
    <Group gap="sm"><Text c="dimmed" size="sm">{player.mmr} MMR</Text>{edit && <Button variant="subtle" size="compact-sm" aria-label={'Edit ' + player.displayName} onClick={() => edit(player)}>Edit player</Button>}</Group>
  </Group>)}</Stack>;
}

function TeamEditor({ team, refresh, entry, onRegistered }) {
  const [editor, setEditor] = useState(null);
  const [remove, setRemove] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(team.name);
  const action = useAction(refresh);
  const path = '/teams/' + team.id;
  return <Section title={team.name} action={<Status value={team.recruiting ? 'Recruiting · ' + team.memberCount + '/5' : 'Full roster'} />}>
    {team.logoUrl && <Image src={team.logoUrl} alt={team.name + ' logo'} w={72} h={72} fit="contain" />}
    <Group>
      <Button variant="default" onClick={() => { setName(team.name); setRenaming(true); }}>Edit team name</Button>
      <FileButton accept="image/png,image/jpeg,image/webp" onChange={(file) => file && action.run(() => {
        if (file.size > 5 * 1024 * 1024) throw new Error('Choose a logo 5 MB or smaller.');
        const body = new FormData();
        body.set('logo', file);
        return request(path + '/logo', 'PUT', body);
      }, 'Logo updated.')}>{(props) => <Button variant="default" disabled={action.busy} {...props}>Change logo</Button>}</FileButton>
    </Group>
    <Stack gap={0} className="row-list">{team.members?.map((player) => <Group key={player.id} justify="space-between" className="data-row">
      <div><Text fw={700}>{player.displayName} {player.isCaptain && <Status value="captain" />}</Text><Text size="sm" c="dimmed">{player.mmr} MMR{player.discordId ? ' · Discord linked' : ''}</Text></div>
      <Group gap="xs">
        <Button variant="subtle" size="compact-sm" onClick={() => setEditor(player)}>Edit</Button>
        {!player.isCaptain && <Button variant="subtle" color="red" size="compact-sm" onClick={() => setRemove(player)}>Remove</Button>}
      </Group>
    </Group>)}</Stack>
    <Feedback action={action} />
    <Group>
      {team.recruiting && <Button variant="light" onClick={() => setEditor(true)}>Add teammate</Button>}
      {entry && <Button onClick={() => setConfirm(true)}>Review and register</Button>}
    </Group>
    {editor && <PlayerForm player={editor === true ? null : editor} allowLink action={action} onClose={() => setEditor(null)}
      onSave={async (body) => {
        const saved = await action.run(() => request(path + '/members' + (editor === true ? '' : '/' + editor.id), editor === true ? 'POST' : 'PATCH', body));
        if (saved) setEditor(null);
      }} />}
    {remove && <Confirm title="Remove teammate" danger label="Remove teammate" action={action} onClose={() => !action.busy && setRemove(null)}
      onConfirm={async () => { if (await action.run(() => request(path + '/members/' + remove.id, 'DELETE'))) setRemove(null); }}>{remove.displayName} will be removed from {team.name}.</Confirm>}
    {confirm && <Confirm title="Confirm registration" label="Register team" action={action} onClose={() => !action.busy && setConfirm(false)}
      onConfirm={async () => {
        if (await action.run(() => request(path + '/register', 'POST', { tournamentId: entry.id }), 'Team entered. Your registration is pending staff review.')) {
          setConfirm(false);
          onRegistered?.(team.id);
        }
      }}>Enter {team.name} in {entry.name} with {team.memberCount} of 5 players. You can continue recruiting after submitting.</Confirm>}
    {renaming && <Modal opened title="Edit team name" onClose={() => !action.busy && setRenaming(false)}>
      <form onSubmit={async (e) => {
        e.preventDefault();
        if (await action.run(() => request(path, 'PATCH', { name }))) setRenaming(false);
      }}><Stack><TextInput label="Team name" required maxLength={120} value={name} onChange={(e) => setName(e.currentTarget.value)} />
        <Feedback action={action} /><Button loading={action.busy} type="submit">Save name</Button></Stack></form>
    </Modal>}
  </Section>;
}

export function MyTeam({ registration = false }) {
  const [revision, setRevision] = useState(0);
  const [chosen, setChosen] = useState(null);
  const [creating, setCreating] = useState(false);
  const mine = useData('/teams/mine', revision);
  const tournament = useData(registration ? '/open' : null);
  const id = chosen || mine.data?.[0]?.id;
  const team = useData(id ? '/teams/' + id : null, revision);
  const refresh = () => setRevision((n) => n + 1);
  const action = useAction(refresh);
  const event = tournament.data?.[0];
  const [registered, setRegistered] = useState(null);
  const entries = useData(registration ? '/my-registrations' : null, revision);
  const existing = event && entries.data?.find((row) => String(row.tournament_id) === String(event.id) && String(row.team_id) === String(id));
  return <Stack>
    {registration && <Result state={tournament}>{(open) => open?.length
      ? <Section title={open[0].name} action={<Status value="Registration open" />}>
        <Text c="dimmed">Choose or create your team, review the roster, and confirm your entry.</Text>
        {open[0].spotsRemaining != null && <Text>{open[0].spotsRemaining} places remaining</Text>}
      </Section> : <Empty>Registration is closed. You can still get your team ready below.</Empty>}</Result>}
    <Result state={mine}>{(teams) => <Group className="filter-toolbar" align="end">
      {!!teams?.length && <Select label="Your team" allowDeselect={false} data={options(teams)} value={String(id)} onChange={setChosen} />}
      {!teams?.length && <Button onClick={() => setCreating(true)}>Create a team</Button>}
    </Group>}</Result>
    {registration && id && <Result state={entries}>{() => (existing || registered === String(id))
      ? <Alert color="teal">Registration status: {existing?.status || 'pending'}</Alert> : null}</Result>}
    {id && <Result state={team}>{(value) => value && <TeamEditor key={value.id} team={value} refresh={refresh}
      entry={registration && entries.data && !existing && registered !== String(id) && event?.spotsRemaining !== 0 ? event : null}
      onRegistered={(teamId) => setRegistered(String(teamId))} />}</Result>}
    {creating && <CreateTeam action={action} close={() => setCreating(false)} created={(saved) => setChosen(saved.id)} />}
    {!creating && <Feedback action={action} />}
  </Stack>;
}

export function Teams({ staff = false }) {
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [opened, setOpened] = useState(null);
  const teams = useData(staff ? '/staff/teams' : '/teams', revision);
  const action = useAction(() => setRevision((n) => n + 1));
  return <Stack className="workspace-stack">
    <Feedback action={action} />
    <Result state={teams}>{(items) => {
      const shown = (items || []).filter(({ name }) => name.toLowerCase().includes(search.trim().toLowerCase()));
      return <Section title="Team directory" action={<Text c="dimmed" size="sm">{shown.length} {shown.length === 1 ? 'team' : 'teams'}</Text>}>
        <div className="filter-toolbar"><TextInput label="Search teams" placeholder="Team name" value={search} onChange={(e) => setSearch(e.currentTarget.value)} /></div>
        {shown.length ? <div className="row-list">
          {shown.map((team) => <div key={team.id} className="team-record">
            <Group className="data-row" justify="space-between">
              <Group className="record-title" gap="sm" wrap="nowrap">
                {team.logoUrl ? <Image className="team-mark" src={team.logoUrl} alt="" /> : <span className="team-mark" aria-hidden="true">{Array.from(team.name.trim())[0]}</span>}
                <div><Text fw={800}>{team.name}</Text><Text c="dimmed" size="sm">Captain {team.captainDiscordName}</Text></div>
              </Group>
              <Group gap="sm">
                <Status value={team.memberCount + '/5 players'} />
                <Button variant="default" size="compact-sm" aria-expanded={opened === team.id}
                  onClick={() => setOpened(opened === team.id ? null : team.id)}>{opened === team.id ? 'Hide roster' : 'View roster'}</Button>
              </Group>
            </Group>
            {opened === team.id && <div className="record-detail"><Roster team={team} edit={staff ? setEditing : undefined} /></div>}
          </div>)}
        </div> : <Text c="dimmed">No teams match your search.</Text>}
      </Section>;
    }}</Result>
    {editing && <PlayerForm player={editing} action={action} onClose={() => setEditing(null)} onSave={async (body) => {
      if (await action.run(() => request('/staff/players/' + editing.id, 'PATCH', body))) setEditing(null);
    }} />}
  </Stack>;
}

export function Directory({ event, user, go }) {
  const [revision, setRevision] = useState(0);
  const [draft, setDraft] = useState(null);
  const [preview, setPreview] = useState(false);
  const [remove, setRemove] = useState(false);
  const path = event ? '/events/' + event.id : '';
  const directory = useData(event ? path + '/directory' : null, revision);
  const action = useAction(() => setRevision((n) => n + 1));
  if (!event) return <Empty>The recruiting directory is available during an active tournament.</Empty>;
  return <Result state={directory}>{(data) => {
    if (!data) return null;
    const mine = data.solos.find(({ actor }) => actor === user.id);
    return <Stack>
      <Feedback action={action} />
      <Section title="Recruiting teams" action={<Button variant="subtle" onClick={() => go('teams')}>Browse rosters</Button>}>
        {data.teams.filter((team) => team.players < 5).map((team) => <Group key={team.id} justify="space-between" className="data-row"><Text>{team.name}</Text><Status value={team.players + '/5 players'} /></Group>)}
        {!data.teams.some((team) => team.players < 5) && <Text c="dimmed">No teams are recruiting.</Text>}
      </Section>
      <Section title="Solo players" action={['upcoming', 'registration_open'].includes(event.status) &&
        <Button onClick={() => { setDraft(mine || { name: user.displayName || user.username, position: '', feature: false }); setPreview(false); }}>{mine ? 'Edit my listing' : 'List myself'}</Button>}>
        {data.solos.map((solo) => <Group key={solo.actor} justify="space-between" className="data-row"><Text>{solo.name}</Text><Text c="dimmed">{solo.mmr != null && `${solo.mmr} MMR · `}{solo.position || 'Any position'}</Text></Group>)}
        {!data.solos.length && <Text c="dimmed">No players are listed.</Text>}
        {mine && <Button color="red" variant="subtle" onClick={() => setRemove(true)}>Remove my listing</Button>}
      </Section>
      {draft && <Modal opened title={preview ? 'Preview solo listing' : 'Looking for a team'} onClose={() => !action.busy && setDraft(null)}>
        <form onSubmit={async (e) => {
          e.preventDefault();
          if (!Number.isInteger(draft.mmr) || draft.mmr < 0 || draft.mmr > 2147483647) return;
          if (!preview) return setPreview(true);
          if (await action.run(() => request(path + '/solo', 'PUT', draft))) setDraft(null);
        }}><Stack>
          {preview ? <><Text fw={700}>{draft.name} · {draft.mmr} MMR · {draft.position || 'Any position'}</Text>
            <Text size="sm" c="dimmed">{draft.feature ? 'Your name may appear in Discord countdowns.' : 'Your name will stay off countdowns.'}</Text></> : <>
            <TextInput label="Display name" required maxLength={80} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.currentTarget.value })} />
            <NumberInput label="Current MMR" required allowDecimal={false} min={0} max={2147483647} value={draft.mmr ?? ''} onChange={(mmr) => setDraft({ ...draft, mmr })} />
            <TextInput label="Preferred position" maxLength={60} value={draft.position} onChange={(e) => setDraft({ ...draft, position: e.currentTarget.value })} />
            <Checkbox label="Allow my name in Discord countdowns" checked={draft.feature} onChange={(e) => setDraft({ ...draft, feature: e.currentTarget.checked })} />
          </>}
          <Feedback action={action} />
          <Group>{preview && <Button variant="default" onClick={() => setPreview(false)}>Back</Button>}
            <Button type="submit" loading={action.busy}>{preview ? 'Save listing' : 'Preview listing'}</Button></Group>
        </Stack></form>
      </Modal>}
      {remove && <Confirm title="Remove solo listing" label="Remove listing" danger action={action} onClose={() => !action.busy && setRemove(false)}
        onConfirm={async () => { if (await action.run(() => request(path + '/solo', 'DELETE'))) setRemove(false); }}>Your listing will be removed from this tournament’s directory.</Confirm>}
    </Stack>;
  }}</Result>;
}
