import React, { useState } from 'react';
import { Button, Group, Modal, NumberInput, Select, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { Confirm, Empty, Feedback, MemberSearch, Result, Section, Status, options, request, stamp, useAction, useData } from './shared';
import { Teams } from './members';
import { Prizes } from './prizes';

export default function StaffWorkspace({ page, event, refreshCurrent }) {
  switch (page) {
    case 'staff/tournaments': return <Tournaments refreshCurrent={refreshCurrent} />;
    case 'staff/registrations': return <Registrations event={event} />;
    case 'staff/players': return <Teams staff />;
    case 'staff/prizes': return <Prizes event={event} staff />;
    case 'staff/discord': return <DiscordTools />;
    case 'staff/announcements': return <Announcements event={event} />;
    default: return null;
  }
}

const statuses = [
  { value: 'upcoming', label: 'Upcoming' }, { value: 'registration_open', label: 'Registration open' },
  { value: 'in_progress', label: 'In progress' }, { value: 'completed', label: 'Completed' }, { value: 'cancelled', label: 'Cancelled' },
];
function inputTime(value) {
  if (!value) return '';
  const date = new Date(value);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
function EventForm({ event, action, close }) {
  const [form, set] = useState({
    name: event?.name || '', description: event?.description || '', status: event?.status || 'upcoming',
    startsAt: inputTime(event?.starts_at), registrationDeadline: inputTime(event?.registration_deadline), maxTeams: event?.max_teams ?? '',
  });
  const update = (key, value) => set((current) => ({ ...current, [key]: value }));
  return <Modal opened title={event ? 'Edit tournament' : 'Create tournament'} onClose={() => !action.busy && close()}>
    <form onSubmit={async (e) => {
      e.preventDefault();
      if (await action.run(() => request(event ? '/staff/tournaments/' + event.id : '/staff/tournaments', event ? 'PATCH' : 'POST', {
        ...form, maxTeams: form.maxTeams === '' ? null : form.maxTeams,
        startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : null,
        registrationDeadline: form.registrationDeadline ? new Date(form.registrationDeadline).toISOString() : null,
      }))) close();
    }}><Stack>
      <TextInput label="Tournament name" required maxLength={120} value={form.name} onChange={(e) => update('name', e.currentTarget.value)} />
      <Textarea label="Description" value={form.description} onChange={(e) => update('description', e.currentTarget.value)} />
      <Select label="Status" data={statuses} allowDeselect={false} value={form.status} onChange={(value) => update('status', value)} />
      <TextInput label="Start time" type="datetime-local" value={form.startsAt} onChange={(e) => update('startsAt', e.currentTarget.value)} />
      <TextInput label="Registration deadline" type="datetime-local" value={form.registrationDeadline} onChange={(e) => update('registrationDeadline', e.currentTarget.value)} />
      <NumberInput label="Team limit" placeholder="Unlimited" min={1} max={2147483647} allowDecimal={false} value={form.maxTeams} onChange={(value) => update('maxTeams', value)} />
      <Feedback action={action} /><Button type="submit" loading={action.busy}>Save tournament</Button>
    </Stack></form>
  </Modal>;
}

export function Tournaments({ refreshCurrent }) {
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const events = useData('/staff/tournaments', version);
  const action = useAction(() => { setVersion((n) => n + 1); refreshCurrent(); });
  return <Stack>
    <Group justify="flex-end"><Button onClick={() => setEditing(true)}>Create tournament</Button></Group>
    <Feedback action={action} />
    <Result state={events}>{(items) => items?.length ? items.map((event) => <Section key={event.id} title={event.name} action={<Status value={event.status} />}>
      {event.description && <Text className="preserve">{event.description}</Text>}
      <Text c="dimmed">{event.starts_at ? 'Starts ' + stamp(event.starts_at) : 'Start time to be announced'} · {event.max_teams ? event.max_teams + ' teams' : 'Unlimited teams'}</Text>
      <Group><Button variant="light" onClick={() => setEditing(event)}>Edit details or status</Button>
        <Button color="red" variant="subtle" onClick={() => setDeleting(event)}>Delete</Button></Group>
    </Section>) : <Empty>No tournaments yet.</Empty>}</Result>
    {editing && <EventForm event={editing === true ? null : editing} action={action} close={() => setEditing(null)} />}
    {deleting && <Confirm title="Delete tournament" danger label="Delete tournament" onClose={() => !action.busy && setDeleting(null)} action={action}
      onConfirm={async () => { if (await action.run(() => request('/staff/tournaments/' + deleting.id, 'DELETE'))) setDeleting(null); }}>
      Permanently remove {deleting.name} and its registration, prize, and history records.
    </Confirm>}
  </Stack>;
}

export function Registrations({ event }) {
  const [selected, setSelected] = useState(null);
  const [version, setVersion] = useState(0);
  const [filter, setFilter] = useState('all');
  const events = useData('/staff/tournaments');
  const id = selected || event?.id || events.data?.[0]?.id;
  const entries = useData(id ? '/staff/tournaments/' + id + '/registrations' : null, version);
  const action = useAction(() => setVersion((n) => n + 1));
  const options = ['pending', 'approved', 'rejected', 'withdrawn'];
  return <Stack className="workspace-stack">
    <Result state={events}>{(items) => items?.length ? <Group className="filter-toolbar" align="end">
      <Select label="Tournament" data={items.map((item) => ({ value: String(item.id), label: item.name }))} value={String(id)} onChange={setSelected} allowDeselect={false} />
      <Select label="Filter by status" data={['all', ...options]} value={filter} onChange={setFilter} allowDeselect={false} />
    </Group> : <Empty>No tournaments yet.</Empty>}</Result>
    <Feedback action={action} />
    {id && <Result state={entries}>{(items) => {
      const shown = (items || []).filter(({ status }) => filter === 'all' || status === filter);
      return <Section title="Team entries" action={<Text c="dimmed" size="sm">{shown.length} {shown.length === 1 ? 'entry' : 'entries'}</Text>}>
        {shown.length ? <div className="row-list">{shown.map((entry) => <Group key={entry.id} className="data-row" justify="space-between">
          <div className="record-title"><Text fw={800}>{entry.team_name}</Text><Text size="sm" c="dimmed">Entered {stamp(entry.registered_at)}</Text></div>
          <Group gap="sm"><Status value={entry.status} />
            <Select className="row-control" aria-label={'Registration status for ' + entry.team_name} data={options} value={entry.status} allowDeselect={false} disabled={action.busy}
              onChange={(status) => action.run(() => request('/staff/registrations/' + entry.id, 'PATCH', { status }))} />
          </Group>
        </Group>)}</div> : <Text c="dimmed">No registrations match this view.</Text>}
      </Section>;
    }}</Result>}
  </Stack>;
}

const panels = [{ value: 'registration', label: 'Registration panel' }, { value: 'prizes', label: 'Prize board' }, { value: 'admin', label: 'Admin dashboard' }];

function RecentJobs({ revision, refresh }) {
  const jobs = useData('/jobs', revision);
  return <Section title="Recent Discord actions" action={<Button variant="subtle" onClick={refresh}>Refresh</Button>}>
    <Result state={jobs}>{(items) => items?.length ? items.map((job) => <Group key={job.id} justify="space-between" className="data-row">
      <div><Text fw={700} tt="capitalize">{job.kind}</Text><Text size="xs" c="dimmed">{stamp(job.created_at)}{job.detail && ' · ' + job.detail}</Text></div>
      <Status value={job.status === 'running' ? 'Processing' : job.status} />
    </Group>) : <Text c="dimmed">No web actions have been queued.</Text>}</Result>
  </Section>;
}

export function DiscordTools() {
  const [panel, setPanel] = useState(null);
  const [channel, setChannel] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((n) => n + 1);
  const destinations = useData('/staff/destinations');
  const action = useAction(refresh);
  const publishing = confirm?.kind === 'panel';
  return <Stack>
    <Feedback action={action} />
    <Section title="Publish a Discord panel">
      <Result state={destinations}>{(data) => <Group align="end">
        <Select label="Panel" data={panels} value={panel} onChange={setPanel} />
        <Select label="Text channel" data={options(data?.channels || [])} searchable value={channel} onChange={setChannel} />
        <Button disabled={!panel || !channel} onClick={() => setConfirm({ kind: 'panel', id: crypto.randomUUID() })}>Review publish</Button>
      </Group>}</Result>
    </Section>
    <Section title="Tournament update">
      <Text c="dimmed">Post the current countdown to the registration channel now. This resets the scheduled countdown interval.</Text>
      <Button variant="light" onClick={() => setConfirm({ kind: 'countdown', id: crypto.randomUUID() })}>Review update</Button>
    </Section>
    <RecentJobs revision={version} refresh={refresh} />
    {confirm && <Confirm title={publishing ? 'Publish panel' : 'Post tournament update'} label={publishing ? 'Publish panel' : 'Post update'} action={action}
      onClose={() => !action.busy && setConfirm(null)} onConfirm={async () => {
        if (await action.run(() => request('/staff/' + (publishing ? 'publish' : 'countdown'), 'POST',
          publishing ? { panel, channel, id: confirm.id } : { id: confirm.id }), 'Queued for delivery in Discord.')) setConfirm(null);
      }}>{publishing ? 'The bot will post the panel in #' + destinations.data?.channels.find((entry) => entry.id === channel)?.name + '.'
        : 'Post the countdown to the configured registration channel?'}</Confirm>}
  </Stack>;
}

const audienceOptions = [
  { value: 'channel', label: 'Channel' }, { value: 'role', label: 'Mention a role' },
  { value: 'members', label: 'DM selected members' }, { value: 'teamRole', label: 'Mention a team role' },
  { value: 'teamDm', label: 'DM a team' },
];

export function Announcements({ event }) {
  const [version, setVersion] = useState(0);
  const refresh = () => setVersion((n) => n + 1);
  const [page, setPage] = useState(0);
  const [draft, setDraft] = useState({ mode: 'channel', title: '', message: '' });
  const [members, setMembers] = useState([]);
  const [preview, setPreview] = useState(null);
  const set = (key, value) => setDraft((current) => ({ ...current, [key]: value }));
  const destinations = useData('/staff/destinations');
  const teams = useData('/teams');
  const prizes = useData(event ? '/events/' + event.id + '/prizes' : null);
  const history = useData('/staff/announcements?page=' + page, version);
  const action = useAction(refresh);
  const direct = ['members', 'teamDm'].includes(draft.mode);
  const awards = [...new Map((prizes.data || []).map((p) => [p.award, { id: p.award, name: p.name }])).values()];
  return <Stack>
    <Feedback action={action} />
    <Section title="Compose announcement">
      <form onSubmit={(e) => {
        e.preventDefault();
        const body = { ...draft, members: members.map(({ id }) => id), id: crypto.randomUUID() };
        void action.run(async () => setPreview({ body, data: await request('/staff/announcements/preview', 'POST', body) }), '');
      }}><Stack>
        <Select label="Audience" data={audienceOptions} value={draft.mode} onChange={(value) => set('mode', value)} allowDeselect={false} />
        {!direct && <Result state={destinations}>{(data) => <Group align="end" grow>
          <Select label="Text channel" searchable data={options(data?.channels || [])} value={draft.channel || null} onChange={(value) => set('channel', value)} />
          {draft.mode === 'role' && <Select label="Role to mention" searchable data={options(data?.roles || [])} value={draft.role || null} onChange={(value) => set('role', value)} />}
        </Group>}</Result>}
        {draft.mode.startsWith('team') && <Result state={teams}>{(items) => <Select label="Team" searchable data={options(items || [])}
          value={draft.team || null} onChange={(value) => set('team', value)} />}</Result>}
        {draft.mode === 'members' && <Stack>
          {members.length < 25 && <MemberSearch label="Add member to audience" onChange={(entry) => {
            if (entry && !members.some((item) => item.id === entry.id)) setMembers([...members, entry]);
          }} />}
          <Group gap="xs">{members.map((entry) => <Button key={entry.id} variant="default" size="compact-sm"
            onClick={() => setMembers(members.filter((item) => item.id !== entry.id))} aria-label={'Remove ' + entry.name}>{entry.name} ×</Button>)}</Group>
        </Stack>}
        <TextInput label="Title" required maxLength={200} value={draft.title} onChange={(e) => set('title', e.currentTarget.value)} />
        <Textarea label="Message" required minRows={4} maxLength={3500} value={draft.message} onChange={(e) => set('message', e.currentTarget.value)} />
        {!!awards.length && <Select label="Include approved prize" clearable data={options(awards)} value={draft.award || null} onChange={(value) => set('award', value)} />}
        <Button type="submit" loading={action.busy}>Preview announcement</Button>
      </Stack></form>
    </Section>
    <RecentJobs revision={version} refresh={refresh} />
    <Section title="Announcement history">
      <Result state={history}>{(data) => data?.entry ? <>
        <Group justify="space-between"><Text fw={700}>{data.entry.title}</Text><Text size="sm" c="dimmed">{stamp(data.entry.created_at)}</Text></Group>
        <Text size="sm" c="dimmed">{data.entry.audience.label}</Text><Text className="preserve">{data.entry.message}</Text>
        <Group>{Object.entries(Object.values(data.entry.results || {}).reduce((counts, value) => ({ ...counts, [value]: (counts[value] || 0) + 1 }), {}))
          .map(([key, count]) => <Status key={key} value={count + ' ' + (key === 'unknown' ? 'unconfirmed' : key)} />)}</Group>
        <Group><Button variant="default" disabled={!page} onClick={() => setPage(page - 1)}>Newer</Button>
          <Button variant="default" disabled={!data.more} onClick={() => setPage(page + 1)}>Older</Button></Group>
      </> : <Text c="dimmed">No announcements yet.</Text>}</Result>
    </Section>
    {preview && <Modal opened title="Review announcement" onClose={() => !action.busy && setPreview(null)}>
      <Stack>
        <Text fw={700}>{preview.data.title}</Text><Text size="sm" c="dimmed">{preview.data.audience.label}</Text>
        <Text className="preserve">{preview.data.message}</Text>
        <Stack gap="xs">{preview.data.targets.map((target) => <Text key={target.id} size="sm">{target.name}{target.outcome === 'skipped' && ' · Skipped (Discord unlinked)'}</Text>)}</Stack>
        <Feedback action={action} />
        <Group justify="flex-end"><Button variant="default" disabled={action.busy} onClick={() => setPreview(null)}>Edit draft</Button>
          <Button loading={action.busy} onClick={async () => {
            if (await action.run(() => request('/staff/announcements/send', 'POST',
              { ...preview.body, previewHash: preview.data.previewHash }), 'Announcement queued for Discord delivery.')) {
              setPreview(null); setPage(0);
            }
          }}>Send announcement</Button></Group>
      </Stack>
    </Modal>}
  </Stack>;
}
