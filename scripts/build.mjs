// Turns data/ and src/ into plain HTML pages in dist/. No dependencies.
import { readFile, writeFile, mkdir, cp, rm, access, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LIMITS } from '../src/js/rules.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const exists = (f) => access(f).then(() => true, () => false);

const ICONS = {
  home: '<path d="M3.5 11.5 12 4l8.5 7.5V20h-6v-5.5h-5V20h-6z"/>',
  episodes: '<rect x="3" y="5" width="18" height="14" rx="4"/><path d="m10 9 5 3-5 3z" fill="currentColor"/>',
  ideas: '<path d="M9 18h6M10 21h4M12 3a6.5 6.5 0 0 0-3.8 11.8c.6.5.8 1 .8 1.7h6c0-.7.2-1.2.8-1.7A6.5 6.5 0 0 0 12 3z"/>',
  comments: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H12l-5 4v-4h-.5A2.5 2.5 0 0 1 4 13.5z"/>',
  about: '<path d="M12 20s-8-4.7-8-10.3A4.2 4.2 0 0 1 12 7.5a4.2 4.2 0 0 1 8 2.2C20 15.3 12 20 12 20z"/>',
};
const icon = (n) => `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.9l10.5-6.5a1 1 0 0 0 0-1.8L9.5 4.6A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>';

export async function build({ root = ROOT, out = join(root, 'dist'), production = process.env.SITE_ENV === 'production', community, log = console.log } = {}) {
  const json = async (f) => JSON.parse(await readFile(join(root, 'data', f), 'utf8'));
  const site = await json('site.json');
  const seriesList = await json('series.json');
  const starters = await json('starter-ideas.json');
  community = { ...(community ?? await json('community.json')) };
  if (!['demo', 'firebase', 'off'].includes(community.mode)) throw new Error('community mode must be demo, firebase or off');
  if (production && community.mode === 'demo') {
    // A public demo would look like it works while quietly losing every message.
    log('::warning::Comments and voting are in demo mode, so the public build shows "opening soon" instead.');
    community.mode = 'off';
  }
  if (community.mode === 'firebase' && !(community.firebase?.apiKey && community.firebase?.projectId && community.firebase?.authDomain)) {
    throw new Error('community mode is "firebase" but the firebase settings in data/community.json are blank');
  }
  const mode = community.mode;
  const base = site.basePath;
  const url = (p = '') => base + p;

  for (const s of seriesList) {
    if (!/^[a-z0-9-]+$/.test(s.slug)) throw new Error(`series slug "${s.slug}" may only use a-z, 0-9 and dashes`);
    const file = `episodes/${s.slug}.json`;
    s.episodes = (await exists(join(root, 'data', file))) ? (await json(file)).episodes : [];
    s.fullName ??= s.name;
    s.playlistUrl = `https://www.youtube.com/playlist?list=${s.playlistId}`;
    for (const e of s.episodes) {
      e.series = s;
      e.path = `episodes/${s.slug}/${e.slug}/`;
      e.code = e.number === null ? 'Bonus' : `EP${String(e.number).padStart(2, '0')}`;
      e.name = e.title.replace(/^\s*EP\.?\s*\d+\s*[:.\-–—]\s*/i, '');
      e.target = `episode/${s.slug}/${e.videoId}`;
    }
  }
  const all = seriesList.flatMap((s) => s.episodes);
  const newest = [...all].sort((a, b) => b.published.localeCompare(a.published))[0];
  const targets = [
    { value: 'channel', label: 'The Max&Min&Mom channel' },
    ...seriesList.flatMap((s) => [
      { value: `series/${s.slug}`, label: `The ${s.name} series` },
      ...s.episodes.map((e) => ({ value: e.target, label: `${s.name} ${e.title}` })),
    ]),
  ];

  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await cp(join(root, 'src/assets'), join(out, 'assets'), { recursive: true });
  await cp(join(root, 'src/js'), join(out, 'js'), { recursive: true });
  for (const f of ['styles.css', 'favicon.svg']) await cp(join(root, 'src', f), join(out, f));
  const hash = createHash('sha256').update(await readFile(join(root, 'src/styles.css')));
  for (const f of (await readdir(join(root, 'src/js'))).sort()) hash.update(await readFile(join(root, 'src/js', f)));
  const v = hash.digest('hex').slice(0, 8);

  const covers = new Set(await readdir(join(out, 'assets/episodes')).catch(() => []));
  const coverSrc = (id, card) => {
    const names = card ? [`${id}-card.jpg`, `${id}.jpg`] : [`${id}.jpg`, `${id}-card.jpg`];
    const found = names.find((n) => covers.has(n));
    return found ? url(`assets/episodes/${found}`) : url('assets/art/scene-garden-small.webp');
  };

  // ---------- pieces ----------
  const scene = (name, alt, { eager = true, sizes = '(max-width: 760px) 100vw, 640px', w = 1500, h = 752 } = {}) =>
    `<img src="${url(`assets/art/${name}.webp`)}" srcset="${url(`assets/art/${name}-small.webp`)} ${name === 'family' ? 600 : 800}w, ${url(`assets/art/${name}.webp`)} ${name === 'family' ? 1000 : 1500}w" sizes="${sizes}" width="${w}" height="${h}" alt="${esc(alt)}"${eager ? ' fetchpriority="high"' : ' loading="lazy"'}>`;

  const cover = ({ eyebrow, line, pill, lead, actions = '', art, position = '50%', big = false }) => `
<section class="cover${big ? ' cover-big' : ''}">
  <div class="cover-art" data-pos="${position}">${art}</div>
  <div class="cover-panel">
    <p class="eyebrow">${esc(eyebrow)}</p>
    <h1><span class="line">${esc(line)}</span> <span class="pill">${esc(pill)}</span></h1>
    <p class="lead">${esc(lead)}</p>
    ${actions ? `<div class="actions">${actions}</div>` : ''}
  </div>
</section>`;

  const subscribe = (label = 'Subscribe on YouTube', cls = '') =>
    `<a class="btn sub ${cls}" href="${esc(site.subscribeUrl)}" target="_blank" rel="noopener">${esc(label)}</a>`;

  const card = (e, level = 3) => `
<li class="shelf-item">
  <a href="${url(e.path)}" class="shelf-link">
    <span class="shelf-cover"><img src="${coverSrc(e.videoId, true)}" width="640" height="360" alt="" loading="lazy"></span>
    <span class="plank" aria-hidden="true"></span>
    <span class="shelf-label"><span class="code">${esc(e.code)}</span><span class="h${level} shelf-title">${esc(e.name)}</span></span>
  </a>
  <p class="shelf-blurb">${esc(e.blurb)}</p>
  <p class="shelf-links"><a class="btn small" href="${url(e.path)}" aria-label="Watch ${esc(e.title)} here">Watch here</a>
  <a class="btn small plain" href="https://www.youtube.com/watch?v=${esc(e.videoId)}" target="_blank" rel="noopener" aria-label="Watch ${esc(e.title)} on YouTube">On YouTube</a></p>
</li>`;

  const nextSlot = (s) => `
<li class="shelf-item shelf-next">
  <a class="shelf-link" href="${esc(site.subscribeUrl)}" target="_blank" rel="noopener">
    <span class="shelf-cover next-cover"><span>What will they ask next?</span></span>
    <span class="plank" aria-hidden="true"></span>
    <span class="shelf-label"><span class="shelf-title">${s.episodes.length ? 'More episodes are on the way' : 'The first episode is on the way'}</span></span>
  </a>
  <p class="shelf-blurb">New ${esc(s.name)} episodes land here as soon as they are out. Subscribe so you never miss one.</p>
  <p class="shelf-links">${subscribe('Subscribe', 'small')}</p>
</li>`;

  const player = (id, title, img, label) => `
<div class="player"><button type="button" data-video="${esc(id)}" data-title="${esc(title)}" aria-label="${esc(label)}: ${esc(title)}">
  <img src="${img}" width="1280" height="720" alt=""><span class="play">${PLAY}</span></button></div>`;

  const safety = `<p class="reminder"><strong>Grown-ups:</strong> please post with or for your kids. Leave out real names, ages, schools, emails, phone numbers and links.</p>`;
  const extras = (id) => `
    <label class="field" for="${id}-nick">Nickname <span class="optional">(optional, please make one up)</span></label>
    <input id="${id}-nick" name="nickname" maxlength="${LIMITS.nickname}" autocomplete="off" placeholder="Captain Curious">
    <div class="trap" aria-hidden="true"><label for="${id}-web">Leave this empty</label><input id="${id}-web" name="website" tabindex="-1" autocomplete="off"></div>
    <label class="check"><input type="checkbox" name="grownup" required> I am a grown-up, posting with or for my family.</label>`;
  const soon = (what) => `<p class="soon">${esc(what)} will open here soon. Subscribe on YouTube so you don’t miss it!</p>`;
  const noscript = '<noscript><p class="soon">Please turn on JavaScript to use this part of the page.</p></noscript>';

  const targetOptions = (selected) => `
    <option value="channel"${selected === 'channel' ? ' selected' : ''}>The whole channel</option>
    ${seriesList.map((s) => `<optgroup label="${esc(s.name)}"><option value="series/${s.slug}">The ${esc(s.name)} series</option>
    ${s.episodes.map((e) => `<option value="${esc(e.target)}">${esc(e.title)}</option>`).join('')}</optgroup>`).join('')}`;

  const comments = ({ target = '', heading, intro }) => mode === 'off'
    ? `<section class="talk" id="comments"><h2>${esc(heading)}</h2>${soon('Comments')}</section>` : `
<section class="talk" id="comments" data-comments="${esc(target)}">
  <h2>${esc(heading)}</h2>
  <p class="intro">${esc(intro)}</p>
  <div class="talk-grid">
    <form class="card form" autocomplete="off">
      ${target ? '' : `<label class="field" for="c-target">What is it about?</label><select id="c-target" name="target">${targetOptions('channel')}</select>`}
      <label class="field" for="c-message">Your message</label>
      <textarea id="c-message" name="message" rows="5" required maxlength="${LIMITS.message}" data-count="c-count" aria-describedby="c-count"></textarea>
      <p class="count" id="c-count"></p>
      ${extras('c')}
      ${safety}
      <button type="submit" class="btn">Send comment</button>
      <p class="form-status" role="status"></p>
    </form>
    <div>
      ${target ? '' : `<label class="field" for="c-filter">Show comments about</label><select id="c-filter" data-filter><option value="">Everything</option>${targetOptions('')}</select>`}
      <ul class="bubbles" data-list aria-live="polite"><li class="empty">Loading comments…</li></ul>
    </div>
  </div>${noscript}
</section>`;

  const board = ({ limit = '', heading, intro, more = '' }) => `
<section class="board">
  <div class="board-head"><h2>${esc(heading)}</h2><p>${esc(intro)}</p></div>
  ${mode === 'off' ? `<ul class="ideas">${starters.slice(0, limit || undefined).map((s) => `<li class="idea"><p class="idea-title">${esc(s.title)}</p></li>`).join('')}</ul>${soon('Voting')}`
    : `<div data-ideas="${limit}"><p class="vote-status" data-vote-status role="status"></p><ul class="ideas" data-list><li class="empty">Loading questions…</li></ul></div>${noscript}`}
  ${more}
</section>`;

  const subscribeBand = `
<section class="band">
  <div class="band-art">${scene('scene-living-room', '', { eager: false, sizes: '(max-width: 760px) 100vw, 480px' })}</div>
  <div class="band-text"><h2>New episodes keep coming. So do new series!</h2>
  <p>This site grows with the channel. Subscribe for free on YouTube and be there when the next question pops up.</p>
  ${subscribe()}</div>
</section>`;

  // ---------- page shell ----------
  const NAV = [['home', '', 'Home'], ['episodes', 'episodes/', 'Episodes'], ['ideas', 'ideas/', 'Ideas & Votes'], ['comments', 'comments/', 'Comments'], ['about', 'about/', 'About']];
  const emulator = community.emulator ? ' http://127.0.0.1:*' : '';
  const csp = ["default-src 'self'", "img-src 'self' data:", "style-src 'self'", "base-uri 'none'", "object-src 'none'", "form-action 'self'",
    `script-src 'self'${mode === 'firebase' ? ' https://www.gstatic.com https://apis.google.com' : ''}`,
    `connect-src 'self'${mode === 'firebase' ? ` https://*.googleapis.com https://www.gstatic.com${emulator}` : ''}`,
    `frame-src https://www.youtube-nocookie.com${mode === 'firebase' ? ` https://${community.firebase.authDomain}${emulator}` : ''}`].join('; ');
  const publicCommunity = { mode, ...(mode === 'firebase' ? { firebase: community.firebase, emulator: community.emulator } : {}) };
  const siteData = JSON.stringify({ community: publicCommunity, targets, starters }).replace(/</g, '\\u003c');
  const paths = [];

  async function page({ path, tab, title, description, body, image = 'assets/share.jpg', imageAlt = 'Max, Min and Mom, the cartoon family from the Max&Min&Mom channel', script = 'main', hidden = false, ribbon = false }) {
    const full = path.endsWith('.html') ? path : `${path}index.html`;
    const absolute = site.origin + url(path);
    if (!hidden) paths.push(absolute);
    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
${hidden ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${absolute}">
<meta property="og:type" content="website"><meta property="og:site_name" content="${esc(site.name)}">
<meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${absolute}"><meta property="og:image" content="${site.origin}${url(image)}"><meta property="og:image:alt" content="${esc(imageAlt)}">
<meta name="twitter:card" content="summary_large_image">`}
<meta name="theme-color" content="#17345a">
<link rel="icon" href="${url('favicon.svg')}" type="image/svg+xml">
<link rel="icon" href="${url('assets/icon-32.png')}" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="${url('assets/icon-180.png')}">
<link rel="preload" href="${url('assets/fonts/fredoka-latin-wght-normal.woff2')}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${url('styles.css')}?v=${v}">
</head>
<body>
<a class="skip" href="#main">Skip to the main part</a>
<header class="top">
  <a class="brand" href="${url()}"><img src="${url('assets/art/wordmark.webp')}" width="640" height="108" alt="Max&amp;Min&amp;Mom home"></a>
  <nav class="tabs" aria-label="Main">${NAV.map(([id, p, label]) => `<a href="${url(p)}"${id === tab ? ' aria-current="page"' : ''}>${icon(id)}<span>${esc(label).replace(' &amp; Votes', '<span class="wide"> &amp; Votes</span>')}</span></a>`).join('')}</nav>
  ${subscribe('Subscribe', 'small top-sub')}
</header>
${ribbon && mode === 'demo' ? `<aside class="ribbon" aria-label="About this preview"><strong>Preview mode.</strong> Comments, ideas and votes are saved only in this browser. Nobody else can see them. <a href="${url('moderate/')}">Try the moderation page</a></aside>` : ''}
<main id="main">
${body}
</main>
<footer class="foot">
  <div class="fence" aria-hidden="true"></div>
  <div class="foot-in">
    <p class="foot-big">Stay curious!</p>
    <nav aria-label="More links"><a href="${esc(site.channelUrl)}" target="_blank" rel="noopener">YouTube channel</a>
    <a href="${esc(site.subscribeUrl)}" target="_blank" rel="noopener">Subscribe</a>
    <a href="${url('about/#privacy')}">Privacy</a>${mode === 'off' ? '' : `
    <a href="${url('moderate/')}">Owner sign-in</a>`}</nav>
  </div>
</footer>
<script type="application/json" id="site-data">${siteData}</script>
${script ? `<script type="module" src="${url(`js/${script}.js`)}?v=${v}"></script>` : ''}
</body>
</html>
`;
    const file = join(out, full);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, html);
  }

  // ---------- pages ----------
  const ytPlaylist = (s) => `<a class="btn small plain" href="${esc(s.playlistUrl)}" target="_blank" rel="noopener">Playlist on YouTube</a>`;
  const shelf = (s, episodes) => `<ul class="shelf">${episodes.map((e) => card(e)).join('')}${nextSlot(s)}</ul>`;

  await page({
    path: '', tab: 'home', title: 'Max&Min&Mom | Big questions, family fun',
    description: 'Watch Max and Min ask Mom the big why questions, vote for the next one, and share your family’s ideas.',
    ribbon: true,
    body: cover({
      big: true, eyebrow: 'Max & Min & Mom', line: 'What do you', pill: 'wonder about?',
      lead: 'Max and Min ask the questions. Mom helps them find out. Come and be curious with us!',
      actions: `${newest ? `<a class="btn sun" href="${url(newest.path)}">Watch the newest episode</a>` : ''}${subscribe('Subscribe')}`,
      art: scene('scene-garden', 'Cartoon Max waves next to Mom, in her red cape, and Min in a sunny garden'), position: '34%',
    })
    + seriesList.map((s) => `
<section class="series"><div class="section-head"><h2>${esc(s.fullName)}</h2><p>${esc(s.tagline ?? '')}</p></div>
${shelf(s, s.episodes.slice(-5))}
${s.episodes.length > 5 ? `<p class="center"><a class="btn" href="${url('episodes/')}">See all ${s.episodes.length} episodes</a></p>` : ''}</section>`).join('')
    + board({ limit: 4, heading: 'You help pick the next question', intro: 'Vote for the one your family wants to see, or send us your own.', more: `<p class="center"><a class="btn sun" href="${url('ideas/')}">See every question</a></p>` })
    + `
<section class="chat"><div class="chat-art">${scene('scene-sofa', 'Cartoon Max and Min on the sofa, each holding up a paper with a star', { eager: false, sizes: '(max-width: 760px) 100vw, 560px' })}</div>
<div class="chat-text"><h2>Tell us what you think</h2><p>What made you laugh? What should we try? Comments are off on YouTube because our videos are made for kids, so this is the place to talk to us.</p>
<a class="btn" href="${url('comments/')}">Leave a comment</a></div></section>`
    + subscribeBand,
  });

  await page({
    path: 'episodes/', tab: 'episodes', title: 'All episodes | Max&Min&Mom',
    description: `Every ${seriesList.map((s) => s.name).join(', ')} episode in order. Watch here or on YouTube.`,
    body: cover({
      eyebrow: 'All episodes', line: 'Pick a question,', pill: 'press play!',
      lead: 'Every episode, in order. Watch right here or over on YouTube.',
      art: scene('scene-living-room', 'Cartoon Max, Mom and Min in front of a coral sofa'), position: '46%',
    }) + seriesList.map((s) => `
<section class="series" id="${s.slug}"><div class="section-head"><h2>${esc(s.fullName)}</h2><p>${esc(s.tagline ?? '')}</p>${ytPlaylist(s)}</div>${shelf(s, s.episodes)}</section>`).join('') + subscribeBand,
  });

  for (const s of seriesList) {
    for (const [i, e] of s.episodes.entries()) {
      const prev = s.episodes[i - 1];
      const next = s.episodes[i + 1];
      const step = (x, label, cls) => `<a class="step ${cls}" href="${url(x.path)}"><img src="${coverSrc(x.videoId, true)}" width="640" height="360" alt="" loading="lazy"><span><small>${label}</small>${esc(x.title)}</span></a>`;
      await page({
        path: e.path, tab: 'episodes', title: `${e.title} | ${site.name}`, description: e.blurb || `Watch ${e.title}`, ribbon: true,
        image: covers.has(`${e.videoId}.jpg`) ? `assets/episodes/${e.videoId}.jpg` : 'assets/share.jpg', imageAlt: `Cover of ${e.title}`,
        body: `
<article class="episode">
  <p class="crumb"><a href="${url(`episodes/#${s.slug}`)}">${esc(s.fullName)}</a></p>
  <h1 class="episode-title"><span class="code">${esc(e.code)}</span> ${esc(e.name)}</h1>
  <div class="episode-grid">
    <div>${player(e.videoId, e.title, coverSrc(e.videoId), 'Open the video')}
      <p class="player-note">The video loads from YouTube when you tap it.</p></div>
    <div class="episode-side">
      <p class="episode-blurb">${esc(e.blurb)}</p>
      ${e.tryIt ? `<div class="try"><h2>Try it together</h2><p>${esc(e.tryIt)}</p></div>` : ''}
      <p class="actions"><a class="btn" href="https://www.youtube.com/watch?v=${esc(e.videoId)}" target="_blank" rel="noopener">Watch on YouTube</a>${subscribe('Subscribe')}</p>
    </div>
  </div>
  ${e.extras.length ? `<section class="extras"><h2>A little extra</h2><ul>${e.extras.map((x) => `
    <li><div class="short">${player(x.videoId, x.title, coverSrc(x.videoId), 'Open the Short')}</div><div><p class="extra-kind">YouTube Short</p><h3>${esc(x.title)}</h3>
    <a class="btn small plain" href="https://www.youtube.com/shorts/${esc(x.videoId)}" target="_blank" rel="noopener">Watch the Short on YouTube</a></div></li>`).join('')}</ul></section>` : ''}
</article>
${comments({ target: e.target, heading: 'Talk about this episode', intro: 'What did you try at home? What do you still wonder about?' })}
<nav class="steps" aria-label="More episodes">${prev ? step(prev, 'Previous', 'prev') : ''}${next ? step(next, 'Next', 'next') : `<a class="step next" href="${url('ideas/')}"><span><small>What comes next?</small>Vote for a future episode</span></a>`}</nav>`,
      });
    }
  }

  await page({
    path: 'ideas/', tab: 'ideas', title: 'Ideas and voting | Max&Min&Mom', ribbon: true,
    description: 'Vote for the question Max and Min should ask next, or send us one from your family.',
    body: cover({
      eyebrow: 'Ideas & votes', line: 'What should', pill: 'we solve next?',
      lead: 'Vote for the questions you love and send us your own. We use this board to choose future episodes.',
      art: scene('scene-detectives', 'Cartoon Max peers through a magnifying glass beside Min in green goggles'), position: '86%',
    }) + board({ heading: 'Vote for a question', intro: 'One vote for each question. Pick as many questions as you like!' })
    + (mode === 'off' ? `<section class="talk"><h2>Send us a question</h2>${soon('The question box')}</section>` : `
<section class="talk"><h2>Send us a question</h2><p class="intro">What does your family wonder about? Mom reads every question before it joins the board.</p>
<div class="with-sticker"><form class="card form" data-idea-form autocomplete="off">
  <label class="field" for="i-title">Your question or topic</label>
  <textarea id="i-title" name="title" rows="2" required maxlength="${LIMITS.idea}" data-count="i-count" aria-describedby="i-count" placeholder="Why do…?"></textarea>
  <p class="count" id="i-count"></p>
  ${extras('i')}
  ${safety}
  <button type="submit" class="btn">Send question</button><p class="form-status" role="status"></p>
</form><img class="sticker" src="${url('assets/art/kid-approved.webp')}" width="360" height="353" alt="Three gold stars with the letters M, M, M. Kid approved!" loading="lazy"></div>${noscript}</section>`),
  });

  await page({
    path: 'comments/', tab: 'comments', title: 'Comments | Max&Min&Mom', ribbon: true,
    description: 'Tell us what your family thinks about the channel, a series or an episode.',
    body: cover({
      eyebrow: 'Comments', line: 'We would love to', pill: 'hear from you!',
      lead: 'Share a thought or a suggestion about the channel, a series or one special episode.',
      art: scene('scene-sofa', 'Cartoon Max and Min on the sofa, each holding up a paper with a star'), position: '50%',
    }) + comments({ heading: 'Leave a comment', intro: 'Mom reads every comment before it appears here.' }),
  });

  await page({
    path: 'about/', tab: 'about', title: 'About us | Max&Min&Mom',
    description: 'Meet Max, Min and Mom: a family channel about learning, creativity, science, songs, stories and everyday fun.',
    body: cover({
      eyebrow: 'About us', line: 'Hello from', pill: 'Max, Min & Mom!',
      lead: 'Our family’s adventures in learning, creativity, curiosity, songs, stories, school life, science, AI and everyday fun.',
      art: scene('family', 'Cartoon portrait of Mom with a gold crown and red cape, hugging Max and Min', { w: 1000, h: 1000 }), position: '50%',
    }) + `
<section class="numbers" aria-label="Mom in numbers"><ul>
  <li><b>1</b><span>PhD</span></li><li><b>2</b><span>amazing kids</span></li><li><b>3</b><span>master’s degrees</span></li><li><b>12+</b><span>years in data science</span></li></ul></section>
<section class="line-story">
  <h2>Why Max and Min?</h2>
  <p>“I’m a data scientist who loves learning almost as much as I love being a Mom. Being a data nerd, I named my kids Max &amp; Min (yes, as in Maximum &amp; Minimum!).”</p>
  <div class="number-line"><span class="end min">Min</span><span class="track"><span>a whole world of possibilities</span></span><span class="end max">Max</span></div>
</section>
<section class="find"><h2>Find us on YouTube</h2><ul class="find-list">
  <li><a href="${esc(site.channelUrl)}" target="_blank" rel="noopener"><b>Our channel</b><span>@MaxMinMom</span></a></li>
  ${seriesList.map((s) => `<li><a href="${esc(s.playlistUrl)}" target="_blank" rel="noopener"><b>${esc(s.fullName)}</b><span>The full playlist</span></a></li>`).join('')}
  <li><a href="${esc(site.subscribeUrl)}" target="_blank" rel="noopener"><b>Subscribe</b><span>See new episodes and new series first</span></a></li></ul></section>
<section class="privacy card" id="privacy"><h2>Privacy, in plain English</h2>
<ul>
  <li><strong>We ask for very little.</strong> A comment or idea has your message and, if you like, a made-up nickname. We never ask for an email, age, photo, school or real name.</li>
  <li><strong>Grown-ups do the posting.</strong> The forms are for adults posting with or for their kids.</li>
  <li><strong>Mom reads everything first.</strong> Nothing appears on the site until it is approved, and anything with personal details is deleted.</li>
  ${mode === 'demo' ? '<li><strong>This is a preview.</strong> Right now comments, ideas and votes stay in your own browser and are not sent anywhere.</li>' : ''}
  ${mode === 'firebase' ? '<li><strong>Where messages are kept.</strong> Comments, ideas and votes are stored with Google Firebase. When you send something or vote, your browser gets a random ID so each question gets one vote per browser. We do not use it to find out who you are.</li>' : ''}
  <li><strong>No ads or trackers.</strong> We do not run ads or analytics on this site. Like any website, the companies that host it can see basic connection details such as an IP address.</li>
  <li><strong>YouTube loads only when you tap a video.</strong> We use YouTube’s privacy-enhanced player. Once you open a video, YouTube’s own rules apply.</li>
  ${mode === 'off' ? '' : `<li><strong>Want something taken down?</strong> Tell us in a <a href="${url('comments/')}">comment</a>. Say what it was about, and we will remove it. Your request does not have to appear on the site.</li>`}
</ul></section>` + subscribeBand,
  });

  if (mode !== 'off') await page({
    path: 'moderate/', tab: '', title: 'Moderation | Max&Min&Mom', description: 'Owner only.', hidden: true, script: 'moderate',
    body: `
<section class="moderate"><h1>Moderation</h1>
${mode === 'demo' ? '<p class="ribbon inline"><strong>Preview mode.</strong> This page shows only what was typed in this browser.</p>' : ''}
<div class="card gate" data-gate><p>Loading…</p></div>
<p class="form-status good" data-note role="status"></p>
<div data-desk hidden>
  <div class="desk-top"><p data-who></p><button type="button" class="btn small plain" data-sign-out>Sign out</button></div>
  <div class="switches"><div role="group" aria-label="What to review"><button type="button" data-kind="comments">Comments</button><button type="button" data-kind="ideas">Ideas</button></div>
  <div role="group" aria-label="Status"><button type="button" data-status="pending">Waiting</button><button type="button" data-status="approved">Approved</button><button type="button" data-status="hidden">Hidden</button></div></div>
  <ul class="mod-list" data-list></ul>
  <p><button type="button" class="btn small plain" data-seed>Add the starter questions</button></p>
</div>${noscript}</section>`,
  });

  await page({
    path: '404.html', tab: '', title: 'Page not found | Max&Min&Mom', description: 'This page is missing.', hidden: true, script: '',
    body: cover({
      eyebrow: 'Page not found', line: 'Somebody stole', pill: 'this page!',
      lead: 'Detective Max is on the case. While he looks for clues, let’s get you back home.',
      actions: `<a class="btn sun" href="${url()}">Go home</a><a class="btn" href="${url('episodes/')}">See the episodes</a>`,
      art: scene('scene-sunset', 'Cartoon Max shrugs beside Mom and Min under a pink cloud at sunset'), position: '46%',
    }),
  });

  await writeFile(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `<url><loc>${esc(p)}</loc></url>`).join('\n')}\n</urlset>\n`);
  await writeFile(join(out, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${site.origin}${url('sitemap.xml')}\n`);
  await writeFile(join(out, '.nojekyll'), '');
  log(`Built ${paths.length} public pages (${mode} mode) in ${out}`);
  return { out, base, mode };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await build();
