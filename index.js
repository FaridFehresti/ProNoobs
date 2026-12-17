const tournamentCta = document.querySelector('#tournament-cta');
const eventName = document.querySelector('#event-name');
const eventStatus = document.querySelector('#event-status');
const eventDeadline = document.querySelector('#event-deadline');
const deadlineTime = eventDeadline.querySelector('time');
const entryActions = document.querySelector('#entry-actions');
const eventFollow = document.querySelector('#event-follow');

const dateFormat = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
});
const statusLabels = new Map([
  ['upcoming', 'Registration has not opened yet.'],
  ['closed', 'Registration is closed.'],
  ['in_progress', 'The tournament is in progress.'],
  ['none', 'No tournament is currently scheduled.'],
  ['unavailable', 'Registration status is unavailable. Follow tournament updates on Discord.'],
  ['open', 'Registration is open.'],
]);
let deadlineTimer;

async function getJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(6000), cache: 'no-store' });
  if (!response.ok) throw new Error('Request failed.');
  return response.json();
}

function renderTournament(event, status) {
  clearTimeout(deadlineTimer);
  const deadline = event?.registration_deadline;
  const deadlineAt = deadline == null ? null : Date.parse(deadline);
  const remaining = deadlineAt == null ? Infinity : deadlineAt - Date.now();
  const open = status === 'registration_open' && remaining > 0;
  const label = status === 'registration_open' ? (open ? 'open' : 'closed') : status;

  eventName.textContent = event?.name || '';
  eventName.hidden = !eventName.textContent;
  eventStatus.textContent = statusLabels.get(label);
  eventDeadline.hidden = !Number.isFinite(deadlineAt);
  if (!eventDeadline.hidden) {
    deadlineTime.dateTime = new Date(deadlineAt).toISOString();
    deadlineTime.textContent = dateFormat.format(deadlineAt);
  }
  tournamentCta.href = open ? '/dashboard/register' : '#tournament';
  tournamentCta.querySelector('span').textContent = open ? 'Register for the tournament' : 'View tournament details';
  entryActions.hidden = !open;
  eventFollow.hidden = open;

  if (open && Number.isFinite(remaining)) {
    deadlineTimer = setTimeout(() => renderTournament(event, status), Math.min(remaining, 2_147_483_647));
  }
}

async function refreshTournament() {
  clearTimeout(deadlineTimer);
  try {
    const event = await getJson('/api/tournaments/current');
    if (event === null) {
      renderTournament(null, 'none');
    } else if (['upcoming', 'registration_open', 'in_progress'].includes(event?.status)) {
      if (event.registration_deadline != null && !Number.isFinite(Date.parse(event.registration_deadline))) {
        throw new Error('Invalid registration deadline.');
      }
      renderTournament(event, event.status);
    } else if (['completed', 'cancelled'].includes(event?.status)) {
      renderTournament(event, 'closed');
    } else {
      throw new Error('Unexpected tournament response.');
    }
  } catch {
    renderTournament(null, 'unavailable');
  }
}

const signIn = document.querySelector('#sign-in');
const signedIn = document.querySelector('#signed-in');
const accountMenu = document.querySelector('#account-menu');
const accountTrigger = accountMenu.querySelector('summary');
const accountName = document.querySelector('#account-name');
const accountInitial = document.querySelector('#account-initial');
const accountAvatar = document.querySelector('#account-avatar');
const signOut = document.querySelector('#sign-out');
const accountError = document.querySelector('#account-error');
const accountStatus = document.querySelector('#account-status');
let signingOut = false;
let sessionRequest;

function renderAccount(user) {
  const name = user?.displayName || user?.username;
  const hasAccount = Boolean(name);
  if (!hasAccount) {
    accountMenu.open = false;
    accountError.textContent = '';
  }
  signIn.hidden = hasAccount;
  signedIn.hidden = !hasAccount;
  accountName.textContent = name || '';
  accountInitial.textContent = Array.from(name || '')[0]?.toUpperCase() || '';
  accountAvatar.hidden = true;
  if (user?.avatar && user.id) {
    const avatarUrl = 'https://cdn.discordapp.com/avatars/' + encodeURIComponent(user.id) +
      '/' + encodeURIComponent(user.avatar) + '.png?size=64';
    if (accountAvatar.src !== avatarUrl) accountAvatar.src = avatarUrl;
    accountAvatar.hidden = !accountAvatar.complete || accountAvatar.naturalWidth === 0;
  } else {
    accountAvatar.removeAttribute('src');
  }
}

accountAvatar.addEventListener('load', () => { accountAvatar.hidden = false; });
accountAvatar.addEventListener('error', () => { accountAvatar.hidden = true; });

async function refreshAccount() {
  if (signingOut) return;
  const request = Symbol();
  sessionRequest = request;
  try {
    const session = await getJson('/auth/session?identity=1');
    if (sessionRequest === request) renderAccount(session.user);
  } catch {
    // Keep the last known account until the session endpoint responds.
  }
}

accountMenu.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !accountMenu.open) return;
  event.preventDefault();
  accountMenu.open = false;
  accountTrigger.focus();
});

document.addEventListener('pointerdown', (event) => {
  if (accountMenu.open && !accountMenu.contains(event.target)) accountMenu.open = false;
});

signOut.addEventListener('click', async () => {
  if (signingOut) return;
  signingOut = true;
  sessionRequest = null;
  signOut.setAttribute('aria-disabled', 'true');
  signOut.textContent = 'Logging out…';
  accountError.textContent = '';
  accountStatus.textContent = '';
  try {
    const response = await fetch('/auth/logout', { method: 'POST', signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error('Request failed.');
    const focusInMenu = accountMenu.contains(document.activeElement);
    renderAccount(null);
    if (focusInMenu) signIn.focus();
    accountStatus.textContent = 'You’ve been signed out.';
  } catch {
    const message = 'Could not sign out. Try again.';
    if (accountMenu.open) accountError.textContent = message;
    else accountStatus.textContent = message;
  } finally {
    signingOut = false;
    signOut.removeAttribute('aria-disabled');
    signOut.textContent = 'Log out';
  }
});

window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  void refreshAccount();
  void refreshTournament();
});
void refreshAccount();
void refreshTournament();
