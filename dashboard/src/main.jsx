import React, { useEffect, useRef, useState } from 'react';
import { Alert, AppShell, Avatar, Burger, Button, Group, MantineProvider, NavLink, ScrollArea, Stack, Text, Title, createTheme } from '@mantine/core';
import { createRoot } from 'react-dom/client';
import '@mantine/core/styles.css';
import './theme.css';
import { Home, MyTeam, Teams, Directory } from './members';
import { Prizes, History } from './prizes';
import { Announcements, DiscordTools, Registrations, Tournaments } from './staff';
import { Empty, Feedback, Result, Section, request, useAction, useData } from './shared';

const theme = createTheme({
  primaryColor: 'coral', primaryShade: { light: 7, dark: 5 }, defaultRadius: 'md',
  fontFamily: 'Manrope, system-ui, sans-serif',
  headings: { fontFamily: 'Manrope, system-ui, sans-serif', fontWeight: '800' },
  colors: {
    coral: ['#fff0ec', '#ffdfd6', '#ffc0af', '#ffa18a', '#ff866e', '#f8745d', '#ec5c45', '#d34a36', '#b93324', '#99271b'],
    dark: ['#f2edf5', '#d1c5d6', '#b6aabf', '#9d8fa7', '#6d607b', '#4b4057', '#33283e', '#211827', '#17121d', '#0a0911'],
  },
  components: { Button: { defaultProps: { fw: 800, autoContrast: true } } },
});
const memberPages = [
  ['home', 'Overview'], ['register', 'Registration'], ['my-team', 'My team'],
  ['teams', 'Browse teams'], ['directory', 'Find a team'], ['prizes', 'Prizes'],
  ['history', 'Tournament history'], ['help', 'Help'],
];
const staffPages = [
  ['staff/tournaments', 'Manage tournaments'], ['staff/registrations', 'Review registrations'],
  ['staff/players', 'Teams and players'], ['staff/prizes', 'Manage prizes'],
  ['staff/announcements', 'Announcements'], ['staff/discord', 'Discord panels and updates'],
];
const invite = 'https://discord.gg/DKMRnJsqV';
const getPage = () => window.location.pathname.slice('/dashboard'.length).split('/').filter(Boolean).join('/') || 'home';
const pageUrl = (page) => page === 'home' ? '/dashboard/' : '/dashboard/' + page;
const loginUrl = (page) => '/auth/login?next=' + encodeURIComponent(pageUrl(page));

function Brand() {
  return <a className="brand" href="/"><img src="/assets/pro-noobs-ogre-logo.webp" alt="" width="42" height="42" />
    <span>ProNoobs <small>DOTA</small></span></a>;
}
function Welcome({ page, session, refresh }) {
  const [checking, setChecking] = useState(false);
  const state = new URLSearchParams(location.search).get('login');
  const loginMessage = {
    cancelled: 'Discord sign-in was cancelled. You can try again below.',
    unavailable: 'Discord sign-in could not be completed. Try again shortly.',
    expired: 'The Discord sign-in link expired. Start a new sign-in below.',
  }[state];
  async function check() {
    setChecking(true);
    await refresh();
    setChecking(false);
  }
  return <div className="welcome">
    <header className="welcome-header"><Brand /></header>
    <main className="welcome-main">
      <Section title={session?.user ? 'Join the ProNoobs server' : page === 'register' ? 'Register your team' : 'Tournament dashboard'}>
        {typeof loginMessage === 'string' && <Alert color="yellow" role="status">{loginMessage}</Alert>}
        {session?.loading ? <Text c="dimmed" role="status">Checking your Discord session…</Text> : session?.error ? <>
          <Alert color="red" role="alert">{session.error}</Alert><Button loading={checking} onClick={check}>Try again</Button>
        </> : session?.user ? <>
          <Text c="dimmed">Join the server as {session.user.displayName || session.user.username}, then come back to continue.</Text>
          <Group><Button component="a" href={invite} target="_blank" rel="noreferrer">Join ProNoobs on Discord</Button>
            <Button variant="default" loading={checking} onClick={check}>I’ve joined</Button></Group>
        </> : <>
          <Text c="dimmed">{page === 'register' ? 'Sign in with Discord to choose your team and register for the current tournament.' : 'Sign in with Discord to manage your team, follow tournaments, and take part in the community.'}</Text>
          <Button component="a" href={loginUrl(page)}>Log in with Discord</Button>
        </>}
      </Section>
    </main>
  </div>;
}

function Help() {
  return <Stack>
    <Section title="Team registration"><Text>Create a team, accept the captain agreement, and review your roster. Captains can register a recruiting team and add players later.</Text></Section>
    <Section title="Discord community"><Text>Use the registration panel or the /register command to enter from Discord. The /team command opens your roster.</Text>
      <Group><Button component="a" href={invite} target="_blank" rel="noreferrer" variant="light">Open ProNoobs Discord</Button></Group></Section>
  </Stack>;
}

function Dashboard({ page, session, go, refreshSession }) {
  const [opened, setOpened] = useState(false);
  const [version, setVersion] = useState(0);
  const mainHeading = useRef(null);
  const event = useData('/current', version);
  const action = useAction();
  const links = [...memberPages, ...(session.admin ? staffPages : [])];
  const title = links.find(([key]) => key === page)?.[1];
  useEffect(() => {
    document.title = (title || 'Dashboard') + ' · ProNoobs Dota';
    mainHeading.current?.focus({ preventScroll: true });
  }, [page, title]);
  const user = session.user;
  function navigate(event, key) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button) return;
    event.preventDefault();
    setOpened(false);
    go(key);
  }
  function navigation(entries) {
    return entries.map(([key, label]) => <NavLink key={key} component="a" href={pageUrl(key)} label={label}
      active={page === key} aria-current={page === key ? 'page' : undefined} onClick={(event) => navigate(event, key)} />);
  }
  const views = {
    home: <Result state={event}>{(value) => <Home event={value} go={go} />}</Result>,
    register: <MyTeam key="register" registration />,
    'my-team': <MyTeam key="my-team" />,
    teams: <Teams key="teams" />,
    directory: <Result state={event}>{(value) => <Directory event={value} user={user} go={go} />}</Result>,
    prizes: <Result state={event}>{(value) => <Prizes event={value} />}</Result>,
    history: <History />,
    help: <Help />,
  };
  if (session.admin) Object.assign(views, {
    'staff/tournaments': <Tournaments refreshCurrent={() => setVersion((n) => n + 1)} />,
    'staff/registrations': <Registrations event={event.data} />,
    'staff/players': <Teams key="staff-players" staff />,
    'staff/prizes': <Prizes event={event.data} staff />,
    'staff/discord': <DiscordTools />,
    'staff/announcements': <Announcements event={event.data} />,
  });
  const view = Object.hasOwn(views, page) ? views[page]
    : <Empty>{page.startsWith('staff/') ? 'This page is available to tournament staff.' : 'This dashboard page could not be found.'}</Empty>;
  return <AppShell header={{ height: 66 }} navbar={{ width: 246, breakpoint: 'sm', collapsed: { mobile: !opened } }}
    padding={{ base: 'md', sm: 'xl' }}>
    <a className="skip" href="#dashboard-content">Skip to content</a>
    <AppShell.Header className="shell-header"><Group h="100%" px="md" justify="space-between" wrap="nowrap">
      <Group gap="sm" wrap="nowrap"><Burger opened={opened} onClick={() => setOpened(!opened)} hiddenFrom="sm" size="sm"
        aria-label={opened ? 'Close dashboard navigation' : 'Open dashboard navigation'} aria-expanded={opened} aria-controls="dashboard-nav" /><Brand /></Group>
      <Group wrap="nowrap" gap="sm">
        <Avatar size="sm" alt="" src={user.avatar ? 'https://cdn.discordapp.com/avatars/' + user.id + '/' + user.avatar + '.png?size=64' : undefined} />
        <Text visibleFrom="sm" size="sm" fw={700} className="account-name">{user.displayName || user.username}</Text>
        <Button size="compact-sm" variant="default" loading={action.busy}
          onClick={() => action.run(async () => { await request('/auth/logout', 'POST'); await refreshSession(); }, '')}>Log out</Button>
      </Group>
    </Group></AppShell.Header>
    <AppShell.Navbar p="sm" component="nav" id="dashboard-nav" aria-label="Dashboard" className="shell-nav">
      <AppShell.Section grow component={ScrollArea}><Stack gap={4}>
        {navigation(memberPages)}
        {session.admin && <><Text className="nav-heading" size="xs" fw={800} c="dimmed" mt="lg" px="sm">Tournament staff</Text>{navigation(staffPages)}</>}
      </Stack></AppShell.Section>
    </AppShell.Navbar>
    <AppShell.Main id="dashboard-content"><Stack className="content" gap="lg">
      <Title ref={mainHeading} tabIndex={-1} order={1}>{title || 'Dashboard'}</Title>
      <Feedback action={action} />{view}
    </Stack></AppShell.Main>
  </AppShell>;
}

function App() {
  const [page, setPage] = useState(getPage);
  const [session, setSession] = useState({ loading: true });
  async function refresh() {
    try {
      setSession(await request('/auth/session'));
    } catch (error) {
      setSession({ error: error.message });
    }
  }
  useEffect(() => {
    void refresh();
    const update = () => setPage(getPage());
    const expired = () => setSession({ user: null });
    window.addEventListener('popstate', update);
    window.addEventListener('session-expired', expired);
    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener('session-expired', expired);
    };
  }, []);
  const go = (key) => {
    if (page === key) return;
    history.pushState({}, '', pageUrl(key));
    setPage(key);
    window.scrollTo(0, 0);
  };
  return session?.member ? <Dashboard page={page} session={session} go={go} refreshSession={refresh} />
    : <Welcome page={page} session={session} refresh={refresh} />;
}

createRoot(document.getElementById('root')).render(<MantineProvider theme={theme} forceColorScheme="dark"><App /></MantineProvider>);
