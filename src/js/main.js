import { data, el, starIcon, getBackend, aboutLabel, when } from './common.js';
import { FriendlyError } from './rules.js';

// ---------- Video players: nothing loads from YouTube until a click ----------
for (const button of document.querySelectorAll('[data-video]')) {
  button.addEventListener('click', () => {
    const frame = el('iframe', {
      src: `https://www.youtube-nocookie.com/embed/${button.dataset.video}?rel=0&playsinline=1`,
      title: button.dataset.title,
      allow: 'encrypted-media; fullscreen; picture-in-picture',
      allowfullscreen: true,
      referrerpolicy: 'strict-origin-when-cross-origin',
    });
    button.replaceWith(frame);
    frame.focus();
  });
}

// ---------- Shared form behaviour ----------
const oops = (err) => (err instanceof FriendlyError
  ? err.message : 'Something went wrong on our side. Please try again in a little while.');

function setUpForm(form, submit) {
  const status = form.querySelector('[role=status]');
  const button = form.querySelector('button[type=submit]');
  for (const field of form.querySelectorAll('[maxlength][data-count]')) {
    const counter = form.querySelector(`#${field.dataset.count}`);
    const show = () => { counter.textContent = `${field.value.length} of ${field.maxLength}`; };
    field.addEventListener('input', show);
    form.addEventListener('reset', () => setTimeout(show));
    show();
  }
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    status.className = 'form-status';
    status.textContent = 'Sending…';
    button.disabled = true;
    try {
      // People never see the "website" box; only spam robots fill it in.
      if (!values.website) await submit(await getBackend(), values);
      const about = values.target;
      form.reset();
      if (about && form.elements.target) form.elements.target.value = about;
      status.classList.add('good');
      status.textContent = data.community.mode === 'demo'
        ? 'Saved in this preview! It stays hidden until it is approved on the moderation page.'
        : 'Thank you! It will show up here after Mom reads and approves it.';
    } catch (err) {
      if (!(err instanceof FriendlyError)) console.error(err);
      status.classList.add('bad');
      status.textContent = oops(err);
    } finally { button.disabled = false; }
  });
}

// ---------- Comments ----------
for (const section of document.querySelectorAll('[data-comments]')) {
  const list = section.querySelector('[data-list]');
  const filter = section.querySelector('[data-filter]');
  const form = section.querySelector('form');
  const fixed = section.dataset.comments;

  const bubble = (c) => el('li', { class: 'bubble' },
    fixed ? null : el('p', { class: 'bubble-about' }, aboutLabel(c.target)),
    el('p', { class: 'bubble-text' }, c.message),
    el('p', { class: 'bubble-by' }, `${c.nickname || 'A curious family'} · ${when(c.createdAt)}`));

  const show = async () => {
    const target = fixed || filter?.value || undefined;
    try {
      const comments = await (await getBackend()).listComments({ target });
      if (target !== (fixed || filter?.value || undefined)) return; // the filter moved on
      list.replaceChildren(...(comments.length ? comments.map(bubble)
        : [el('li', { class: 'empty' }, 'No comments here yet. Yours could be the first!')]));
    } catch (err) {
      console.error(err);
      list.replaceChildren(el('li', { class: 'empty' }, 'Comments are taking a nap. Please try again later.'));
    }
  };
  filter?.addEventListener('change', show);
  setUpForm(form, (api, v) => api.addComment({ target: fixed || v.target, nickname: v.nickname, message: v.message }));
  show();
}

// ---------- Ideas and votes ----------
for (const board of document.querySelectorAll('[data-ideas]')) {
  const list = board.querySelector('[data-list]');
  const status = board.querySelector('[data-vote-status]');
  const limit = Number(board.dataset.ideas) || Infinity;

  const row = (idea, voted) => {
    const count = el('span', { class: 'vote-count' });
    const word = el('span', { class: 'vote-word' });
    const button = el('button', { type: 'button', class: 'vote' }, starIcon(), count, word);
    const paint = () => {
      count.textContent = String(idea.votes);
      word.textContent = idea.votes === 1 ? 'vote' : 'votes';
      button.classList.toggle('voted', voted);
      button.setAttribute('aria-disabled', String(voted));
      button.setAttribute('aria-label', voted
        ? `You voted for: ${idea.title} ${idea.votes} so far.`
        : `Vote for: ${idea.title} ${idea.votes} so far.`);
    };
    let busy = false;
    button.addEventListener('click', async () => {
      if (busy) return;
      if (voted) { status.textContent = 'You already voted for this one. Thank you!'; return; }
      busy = true;
      try {
        await (await getBackend()).vote(idea.id);
        idea.votes += 1; voted = true;
        button.classList.add('pop');
        status.textContent = `Your vote is in for “${idea.title}”`;
      } catch (err) {
        if (!(err instanceof FriendlyError)) console.error(err);
        status.textContent = oops(err);
        if (err.message?.startsWith('You already voted')) voted = true;
      }
      busy = false; paint();
    });
    paint();
    return el('li', { class: 'idea' }, button,
      el('div', {}, el('p', { class: 'idea-title' }, idea.title),
        idea.nickname ? el('p', { class: 'idea-by' }, `Idea from ${idea.nickname}`) : null));
  };

  (async () => {
    try {
      const api = await getBackend();
      const ideas = (await api.listIdeas()).sort((a, b) => b.votes - a.votes || b.createdAt - a.createdAt);
      const voted = api.votedIds();
      list.replaceChildren(...(ideas.length ? ideas.slice(0, limit).map((i) => row(i, voted.has(i.id)))
        : [el('li', { class: 'empty' }, 'No questions on the board yet. Send us the first one!')]));
    } catch (err) {
      console.error(err);
      list.replaceChildren(el('li', { class: 'empty' }, 'The voting board is taking a nap. Please try again later.'));
    }
  })();
}
for (const form of document.querySelectorAll('[data-idea-form]')) {
  setUpForm(form, (api, v) => api.addIdea({ title: v.title, nickname: v.nickname }));
}
