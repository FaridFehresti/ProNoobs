import React, { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Card, Group, Modal, NumberInput, Select, Skeleton, Stack, Text, TextInput, Title } from '@mantine/core';

export async function request(path, method = 'GET', body, signal) {
  const json = body != null && !(body instanceof FormData);
  const response = await fetch(path.startsWith('/auth/') ? path : '/api/dashboard' + path, {
    method, signal, headers: json ? { 'Content-Type': 'application/json' } : undefined,
    body: json ? JSON.stringify(body) : body,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new Event('session-expired'));
    if (['staff_required', 'membership_required'].includes(result?.code)) {
      window.dispatchEvent(new CustomEvent('dashboard-access-changed', { detail: result.code }));
    }
    throw new Error(result?.error || (response.status === 400 ? 'Check the submitted details and try again.' : 'The request could not be completed. Try again shortly.'));
  }
  return result;
}

export function useData(path, revision = 0) {
  const [state, setState] = useState({ loading: Boolean(path) });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!path) { setState({}); return; }
    const controller = new AbortController();
    setState((current) => current.path === path && Object.hasOwn(current, 'data') ? current : { path, loading: true });
    request(path, 'GET', undefined, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setState({ path, data }); },
      (error) => { if (!controller.signal.aborted) setState({ path, error: error.message }); },
    );
    return () => controller.abort();
  }, [path, revision, attempt]);
  return state.path === path ? { ...state, retry: () => setAttempt((value) => value + 1) } : { loading: Boolean(path) };
}

export function useAction(refresh) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const active = useRef(false);
  async function run(task, message = 'Changes saved.') {
    if (active.current) return false;
    active.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await task();
      if (message) setNotice(message);
      refresh?.();
      return true;
    } catch (error) {
      setError(error.message);
      return false;
    } finally {
      active.current = false;
      setBusy(false);
    }
  }
  return { busy, error, notice, run };
}

export function Feedback({ action }) {
  return <>{action.error && <Alert role="alert" color="red">{action.error}</Alert>}
    {action.notice && <Alert role="status" color="teal">{action.notice}</Alert>}</>;
}

export function Result({ state, children }) {
  if (state.loading) return <div className="loading-panel" role="status" aria-label="Loading">
    <Skeleton height={16} width="34%" /><Skeleton height={12} width="62%" />
  </div>;
  if (state.error) return <Alert color="red" role="alert">
    <Group justify="space-between"><Text size="sm">{state.error}</Text>{state.retry && <Button variant="light" size="compact-sm" onClick={state.retry}>Try again</Button>}</Group>
  </Alert>;
  return children(state.data);
}
export function Empty({ children }) {
  return <Card className="surface empty-panel"><Text c="dimmed">{children}</Text></Card>;
}
export function Section({ title, children, action, className = '' }) {
  return <Card component="section" className={'surface ' + className}>
    <Group className="section-heading" justify="space-between" align="center">
      <Title order={2} size="h4">{title}</Title>{action}
    </Group>
    <Stack className="section-body" gap="md">{children}</Stack>
  </Card>;
}
export function Status({ value }) {
  const key = String(value || '').toLowerCase().replaceAll(' ', '_');
  const color = ({ approved: 'teal', registration_open: 'teal', rejected: 'red', failed: 'red', delivered: 'teal', pending: 'yellow', unconfirmed: 'yellow' })[key] || 'violet';
  return <Badge className="status-pill" color={color} variant="light">{String(value || '').replaceAll('_', ' ')}</Badge>;
}
export const options = (items) => items.map(({ id, name }) => ({ value: String(id), label: name }));
export const stamp = (value) => value ? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';

export function Confirm({ title, children, label = 'Confirm', danger, action, onClose, onConfirm }) {
  return <Modal opened onClose={onClose} title={title} closeOnClickOutside={!action.busy} closeOnEscape={!action.busy}>
    <Stack><Text size="sm">{children}</Text><Feedback action={action} />
      <Group justify="flex-end"><Button variant="default" disabled={action.busy} onClick={onClose}>Cancel</Button>
        <Button color={danger ? 'red' : undefined} loading={action.busy} onClick={onConfirm}>{label}</Button></Group>
    </Stack>
  </Modal>;
}

export function MemberSearch({ selected, onChange, label = 'Discord server member' }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timeout = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(timeout);
  }, [search]);
  const members = useData(query.length >= 2 ? '/members?q=' + encodeURIComponent(query) : null);
  const choices = [...(members.data || [])];
  if (selected && !choices.some((entry) => entry.id === selected.id)) choices.unshift(selected);
  return <Select label={label} description="Search by Discord name or user ID." placeholder="Search server members"
    searchable clearable searchValue={search} onSearchChange={setSearch} value={selected?.id || null}
    data={choices.map((member) => ({ value: member.id, label: member.username && member.username !== member.name ? member.name + ' (@' + member.username + ')' : member.name }))}
    filter={({ options }) => options} onChange={(id) => onChange(choices.find((member) => member.id === id) || null)}
    nothingFoundMessage={members.error || (members.loading ? 'Searching…' : query.length < 2 ? 'Enter at least two characters' : 'No members found')} />;
}

export function PlayerForm({ player, allowLink, onSave, onClose, action }) {
  const [displayName, setDisplayName] = useState(player?.displayName || '');
  const [mmr, setMmr] = useState(player?.mmr ?? '');
  const [member, setMember] = useState(player?.discordId ? { id: player.discordId, name: player.displayName } : null);
  return <Modal opened onClose={() => !action.busy && onClose()} title={player ? 'Edit player' : 'Add teammate'}>
    <form onSubmit={async (event) => {
      event.preventDefault();
      const payload = { displayName, mmr };
      if (allowLink && !player?.isCaptain && (member?.id || null) !== (player?.discordId || null)) payload.discordId = member?.id || null;
      await onSave(payload);
    }}>
      <Stack><TextInput label="Dota name" required maxLength={120} value={displayName} onChange={(event) => setDisplayName(event.currentTarget.value)} />
        <NumberInput label="MMR" required min={0} max={2147483647} allowDecimal={false} value={mmr} onChange={setMmr} />
        {allowLink && !player?.isCaptain && <MemberSearch selected={member} onChange={(entry) => { setMember(entry); if (entry && !displayName) setDisplayName(entry.name); }} />}
        <Feedback action={action} />
        <Button type="submit" loading={action.busy} disabled={!Number.isInteger(mmr) || !displayName.trim()}>Save player</Button>
      </Stack>
    </form>
  </Modal>;
}
