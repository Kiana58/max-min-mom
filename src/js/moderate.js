import { data, el, getBackend, aboutLabel, when } from './common.js';
import { FriendlyError } from './rules.js';

const gate = document.querySelector('[data-gate]');
const desk = document.querySelector('[data-desk]');
const list = desk.querySelector('[data-list]');
const note = document.querySelector('[data-note]');
const say = (text) => { note.textContent = text; };
const api = await getBackend();
const demo = api.mode === 'demo';
let kind = 'comments';
let status = 'pending';

const guard = (fn) => async (...args) => {
  try { await fn(...args); } catch (err) {
    console.error(err);
    say(err instanceof FriendlyError ? err.message : `That did not work (${err.code ?? err.message}).`);
  }
};

async function show() {
  for (const b of desk.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
  for (const b of desk.querySelectorAll('[data-status]')) b.setAttribute('aria-pressed', String(b.dataset.status === status));
  const items = (await api.admin.listAll(kind, status)).filter((x) => x.status === status);
  if (kind === 'ideas' && status === 'approved') items.sort((a, b) => b.votes - a.votes);
  else items.sort((a, b) => b.createdAt - a.createdAt);
  list.replaceChildren(...(items.length ? items.map(card) : [el('li', { class: 'empty' }, 'Nothing here right now.')]));
}

function card(item) {
  const act = (label, className, fn, done) => el('button', {
    type: 'button', class: `btn small ${className}`, onclick: guard(async () => { if (await fn() === false) return; await show(); say(done); }),
  }, label);
  return el('li', { class: 'mod-card' },
    el('p', { class: 'bubble-about' }, kind === 'comments' ? aboutLabel(item.target) : `${item.votes} ${item.votes === 1 ? 'vote' : 'votes'}`),
    el('p', { class: 'bubble-text' }, kind === 'comments' ? item.message : item.title),
    el('p', { class: 'bubble-by' }, [item.nickname || 'No nickname', when(item.createdAt)].filter(Boolean).join(' · ')),
    el('div', { class: 'mod-actions' },
      item.status !== 'approved' ? act('Approve', 'go', () => api.admin.setStatus(kind, item.id, 'approved'), 'Approved. Everyone can see it now.') : null,
      item.status !== 'hidden' ? act('Hide', 'plain', () => api.admin.setStatus(kind, item.id, 'hidden'), 'Hidden. Only you can see it.') : null,
      item.nickname ? act('Remove nickname', 'plain', () => api.admin.clearNickname(kind, item.id), 'Nickname removed.') : null,
      act('Delete', 'stop', () => (confirm('Delete this for good?') ? api.admin.remove(kind, item.id) : false), 'Deleted.')));
}

for (const b of desk.querySelectorAll('[data-kind]')) b.addEventListener('click', guard(() => { kind = b.dataset.kind; say(''); return show(); }));
for (const b of desk.querySelectorAll('[data-status]')) b.addEventListener('click', guard(() => { status = b.dataset.status; say(''); return show(); }));
desk.querySelector('[data-seed]').addEventListener('click', guard(async () => {
  const added = await api.admin.seedStarters();
  await show();
  say(added ? `Added ${added} starter questions.` : 'All the starter questions are already there.');
}));
desk.querySelector('[data-sign-out]').addEventListener('click', guard(() => api.admin.signOut()));

await guard(() => api.admin.watch(guard(async (who) => {
  desk.hidden = !who.isOwner;
  gate.hidden = who.isOwner;
  say('');
  if (who.isOwner) { desk.querySelector('[data-who]').textContent = who.name ? `Signed in: ${who.name}` : 'Signed in'; return show(); }
  list.replaceChildren();
  gate.replaceChildren(...(who.signedIn
    ? [el('h2', {}, 'This account is not the owner'),
      el('p', {}, 'If this is your site, finish the setup by adding this user ID to the “owners” collection, as the README explains:'),
      el('p', {}, el('code', {}, who.uid)),
      el('button', { type: 'button', class: 'btn', onclick: guard(() => api.admin.signOut()) }, 'Sign out')]
    : [el('h2', {}, 'For the channel owner'),
      el('p', {}, demo
        ? 'In the finished site this is a Google sign-in, and the database refuses anyone who is not the owner. In this preview the button simply lets you in.'
        : 'Sign in with the owner’s Google account to read and approve messages.'),
      el('button', { type: 'button', class: 'btn', onclick: guard(() => api.admin.signIn()) }, demo ? 'Try it as the owner' : 'Sign in with Google')]));
})))();
