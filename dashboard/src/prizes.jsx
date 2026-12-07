import React, { useState } from 'react';
import { Button, Group, Modal, Select, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { Confirm, Empty, Feedback, Result, Section, Status, options, request, stamp, useAction, useData } from './shared';

export function PrizeBoard({ event }) {
  const prizes = useData(event ? '/events/' + event + '/prizes' : null);
  return <Result state={prizes}>{(items) => items?.length ? items.map((item) => <Section key={item.id} title={item.name}
    action={item.winner && <Status value={'Winner · ' + item.winner} />}><Text className="preserve">{item.description}</Text></Section>)
    : <Empty>No approved prizes for this event.</Empty>}</Result>;
}

export function History() {
  const history = useData('/history');
  const [picked, setPicked] = useState(null);
  return <Result state={history}>{(items) => {
    if (!items?.length) return <Empty>No past tournaments yet.</Empty>;
    const id = picked || String(items[0].event);
    const event = items.find((item) => String(item.event) === id);
    return <Stack>
      <Select label="Past tournament" allowDeselect={false} value={id} onChange={setPicked}
        data={options(items.map((item) => ({ id: item.event, name: item.name })))} />
      {event && <Section title={event.name} action={<Status value={event.status} />}>
        {event.ended_at && <Text c="dimmed">Ended {stamp(event.ended_at)}</Text>}
        <Text fw={700}>Teams</Text><Text>{event.teams?.join(', ') || 'No teams recorded.'}</Text>
      </Section>}
      <PrizeBoard event={id} />
    </Stack>;
  }}</Result>;
}

function PledgeForm({ item, path, action, close }) {
  const categories = useData(item ? null : path + '/categories');
  const [category, setCategory] = useState(item?.name || null);
  const [custom, setCustom] = useState('');
  const [description, setDescription] = useState(item?.description || '');
  const award = category === '__custom' ? custom.trim() : category;
  return <Modal opened title={item ? 'Edit prize pledge' : 'Pledge a prize'} onClose={() => !action.busy && close()}>
    <form onSubmit={async (event) => {
      event.preventDefault();
      const saved = await action.run(() => item
        ? request(path + '/pledges/' + item.id, 'PATCH', { revision: item.revision, description })
        : request(path + '/pledges', 'POST', { category: award, description }), 'Pledge submitted for staff review.');
      if (saved) close();
    }}><Stack>
      {item ? <Text fw={700}>{item.name}</Text> : <Result state={categories}>{(data) =>
        <Select label="Award category" required data={[...(data || []).map((name) => ({ value: name, label: name })), { value: '__custom', label: 'Custom award' }]} value={category} onChange={setCategory} />
      }</Result>}
      {category === '__custom' && <TextInput label="Custom award name" required maxLength={80} value={custom} onChange={(e) => setCustom(e.currentTarget.value)} />}
      <Textarea label="What are you pledging?" required maxLength={300} value={description} onChange={(e) => setDescription(e.currentTarget.value)} />
      <Feedback action={action} />
      <Button loading={action.busy} type="submit" disabled={!award || !description.trim()}>Submit for review</Button>
    </Stack></form>
  </Modal>;
}

function WinnerForm({ event, award, action, close }) {
  const [name, setName] = useState(award.winner || '');
  return <Modal opened title={'Record winner · ' + award.name} onClose={() => !action.busy && close()}>
    <form onSubmit={async (e) => {
      e.preventDefault();
      if (await action.run(() => request('/staff/events/' + event + '/awards/' + award.award, 'PUT', { name }))) close();
    }}><Stack><TextInput label="Winner’s team or player name" required maxLength={120} value={name} onChange={(e) => setName(e.currentTarget.value)} />
      <Feedback action={action} /><Button loading={action.busy} type="submit">Save winner</Button></Stack></form>
  </Modal>;
}

export function Prizes({ event, staff = false }) {
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(null);
  const [decision, setDecision] = useState(null);
  const [winner, setWinner] = useState(null);
  const tournaments = useData(staff ? '/staff/tournaments' : null);
  const [picked, setPicked] = useState(null);
  const id = staff ? picked || event?.id || tournaments.data?.[0]?.id : event?.id;
  const path = id ? (staff ? '/staff' : '') + '/events/' + id : null;
  const pledges = useData(path ? path + '/pledges' : null, revision);
  const action = useAction(() => setRevision((n) => n + 1));
  if (!id && !staff) return <Empty>Prizes open when a tournament is announced. Past rewards are in Tournament history.</Empty>;
  const labels = { approve: 'Approve', reject: 'Reject', remove: 'Remove pledge' };
  const selected = staff ? tournaments.data?.find((item) => String(item.id) === String(id)) : event;
  const closed = ['completed', 'cancelled'].includes(selected?.status);
  return <Stack>
    {staff && <Result state={tournaments}>{(items) => items?.length ? <Select label="Tournament" data={options(items)}
      value={String(id)} allowDeselect={false} onChange={setPicked} /> : <Empty>No tournaments to manage.</Empty>}</Result>}
    {id && <>
      {!staff && <Section title={'Approved prizes · ' + event.name} action={<Button onClick={() => setEditing(true)}>Pledge a prize</Button>}>
        <PrizeBoard event={id} />
      </Section>}
      <Section title={staff ? 'Prize pledges' : 'My pledges'}>
        <Feedback action={action} />
        <Result state={pledges}>{(items) => items?.length ? items.map((item) => <Stack key={item.id} gap="xs" className="data-row">
          <Group justify="space-between"><Text fw={700}>{item.name}</Text><Status value={item.status} /></Group>
          <Text className="preserve">{item.description}</Text>
          {item.approved && item.approved !== item.description && <Text size="sm" c="dimmed">Currently published: {item.approved}</Text>}
          {item.winner && <Text size="sm" c="dimmed">Winner: {item.winner}</Text>}
          <Group>
            {!staff && <Button variant="light" onClick={() => setEditing(item)}>Edit pledge</Button>}
            {staff && item.status === 'pending' && !closed && ['approve', 'reject'].map((type) =>
              <Button key={type} variant="light" onClick={() => setDecision({ item, type })}>{labels[type]}</Button>)}
            {staff && !closed && <Button color="red" variant="subtle" onClick={() => setDecision({ item, type: 'remove' })}>Remove</Button>}
            {staff && item.approved && <Button variant="default" onClick={() => setWinner(item)}>Record winner</Button>}
          </Group>
        </Stack>) : <Text c="dimmed">No pledges yet.</Text>}</Result>
      </Section>
    </>}
    {editing && <PledgeForm item={editing === true ? null : editing} path={path} action={action} close={() => setEditing(null)} />}
    {decision && <Confirm action={action} danger={decision.type === 'remove'} label={labels[decision.type]} title={labels[decision.type]}
      onClose={() => !action.busy && setDecision(null)} onConfirm={async () => {
        if (await action.run(() => request(path + '/pledges/' + decision.item.id, 'PATCH', { action: decision.type, revision: decision.item.revision }))) setDecision(null);
      }}>{decision.item.name} · {decision.item.description}</Confirm>}
    {winner && <WinnerForm event={id} award={winner} action={action} close={() => setWinner(null)} />}
  </Stack>;
}
