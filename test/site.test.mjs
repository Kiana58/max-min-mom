import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, readFile, readdir, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from '../scripts/build.mjs';
import { cleanComment, cleanIdea, LIMITS } from '../src/js/rules.js';
import { createBackend } from '../src/js/backend-demo.js';

const repo = join(import.meta.dirname, '..');
const quiet = { log: () => {} };
const temp = () => mkdtemp(join(tmpdir(), 'mmm-'));
const demo = { mode: 'demo' };

async function files(dir) {
  return (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => join(f.parentPath, f.name));
}

async function rootWith(site) {
  const root = await temp();
  await cp(join(repo, 'data'), join(root, 'data'), { recursive: true });
  await cp(join(repo, 'src'), join(root, 'src'), { recursive: true });
  const file = join(root, 'data/site.json');
  await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), ...site }));
  return root;
}

for (const basePath of ['/', '/some-folder/']) test(`every local link, image and #anchor works under ${basePath}`, async () => {
  const { out, base } = await build({ root: await rootWith({ basePath }), community: demo, ...quiet });
  assert.equal(base, basePath);
  const pages = (await files(out)).filter((f) => f.endsWith('.html'));
  assert.ok(pages.length >= 10);
  for (const page of pages) {
    const html = await readFile(page, 'utf8');
    const refs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
    for (const m of html.matchAll(/srcset="([^"]+)"/g)) refs.push(...m[1].split(',').map((x) => x.trim().split(' ')[0]));
    for (const ref of refs) {
      if (ref.startsWith('https://') || ref === '#main') continue;
      assert.ok(ref.startsWith(base), `${page}: ${ref} is outside ${base}`);
      const [path, anchor] = ref.split('#');
      let file = join(out, path.slice(base.length).split('?')[0]);
      if (path.endsWith('/')) file = join(file, 'index.html');
      await access(file);
      if (anchor) assert.ok((await readFile(file, 'utf8')).includes(`id="${anchor}"`), `missing #${anchor}`);
    }
  }
});

test('search and share addresses use the real domain', async () => {
  const { out } = await build({ out: join(await temp(), 'dist'), community: demo, ...quiet });
  const home = await readFile(join(out, 'index.html'), 'utf8');
  assert.ok(home.includes('<link rel="canonical" href="https://maxminmom.com/">'));
  assert.ok(home.includes('property="og:image" content="https://maxminmom.com/assets/share.jpg"'));
  const sitemap = await readFile(join(out, 'sitemap.xml'), 'utf8');
  assert.ok(sitemap.includes('<loc>https://maxminmom.com/episodes/ask-mom/ep01/</loc>'));
  assert.ok((await readFile(join(out, 'robots.txt'), 'utf8')).includes('Sitemap: https://maxminmom.com/sitemap.xml'));
  for (const file of (await files(out)).filter((f) => /\.(html|js|css|xml|txt)$/.test(f))) {
    assert.ok(!/github\.io|\/max-min-mom\//.test(await readFile(file, 'utf8')), `${file} mentions the old address`);
  }
});

test('a public build never ships demo mode', async () => {
  const { out, mode } = await build({ out: join(await temp(), 'dist'), community: demo, production: true, ...quiet });
  assert.equal(mode, 'off');
  const ideas = await readFile(join(out, 'ideas/index.html'), 'utf8');
  assert.ok(ideas.includes('will open here soon') && !ideas.includes('<form') && !ideas.includes('Preview mode'));
  await assert.rejects(access(join(out, 'moderate/index.html')));
});

test('firebase mode refuses blank settings', async () => {
  await assert.rejects(build({ out: join(await temp(), 'dist'), community: { mode: 'firebase', firebase: {} }, ...quiet }), /blank/);
});

test('a second series appears after one config entry, even with hostile titles', async () => {
  const root = await temp();
  await cp(join(repo, 'data'), join(root, 'data'), { recursive: true });
  await cp(join(repo, 'src'), join(root, 'src'), { recursive: true });
  const list = JSON.parse(await readFile(join(root, 'data/series.json'), 'utf8'));
  list.push({ slug: 'songs', name: 'Songs', playlistId: 'PLsongs' }, { slug: 'soon', name: 'Soon', playlistId: 'PLsoon' });
  await writeFile(join(root, 'data/series.json'), JSON.stringify(list));
  await writeFile(join(root, 'data/episodes/songs.json'), JSON.stringify({ episodes: [{
    videoId: 'SONGVIDEO01', number: 1, slug: 'ep01', title: 'EP01: </script><img src=x onerror=alert(1)>', published: '2027-01-01', blurb: 'La', extras: [] }] }));
  const { out } = await build({ root, community: demo, ...quiet });
  const page = await readFile(join(out, 'episodes/songs/ep01/index.html'), 'utf8');
  assert.ok(!page.includes('<img src=x') && !page.includes('EP01: </script>'));
  assert.ok((await readFile(join(out, 'episodes/index.html'), 'utf8')).includes('The first episode is on the way'));
});

test('text checks', () => {
  const ok = { target: 'channel', nickname: '', message: 'We loved it!' };
  assert.equal(cleanComment(ok).message, 'We loved it!');
  for (const message of ['', 'x'.repeat(LIMITS.message + 1), 'see https://a.b', 'WWW.x.y', 'me@home', 'call 555-123-4567']) {
    assert.throws(() => cleanComment({ ...ok, message }));
  }
  assert.throws(() => cleanComment({ ...ok, nickname: 'x'.repeat(25) }));
  assert.throws(() => cleanIdea({ title: 'Why?' }));
  assert.equal(cleanIdea({ title: ' Why is  water wet? ' }).title, 'Why is water wet?');
});

test('demo backend: hidden until approved, one vote, waiting time, owner only', async () => {
  const store = new Map();
  let clock = 1e12;
  const api = createBackend({
    starters: [{ id: 's1', title: 'Why does popcorn pop?' }], now: () => clock,
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
  });
  await api.addComment({ target: 'channel', nickname: 'Star', message: 'Hello!' });
  assert.equal((await api.listComments()).length, 0);
  await assert.rejects(api.addIdea({ title: 'Why is the moon round?' }), /wait/);
  clock += 21000;
  await api.addIdea({ title: 'Why is the moon round?' });
  assert.equal((await api.listIdeas()).length, 1);
  await assert.rejects(api.admin.listAll('comments'));
  await api.admin.signIn();
  const [c] = await api.admin.listAll('comments');
  await api.admin.setStatus('comments', c.id, 'approved');
  assert.equal((await api.listComments({ target: 'channel' })).length, 1);
  assert.equal((await api.listComments({ target: 'series/ask-mom' })).length, 0);
  const moon = (await api.admin.listAll('ideas')).find((i) => i.status === 'pending');
  await assert.rejects(api.vote(moon.id));
  await api.vote('s1');
  await assert.rejects(api.vote('s1'), /already/);
  assert.equal((await api.listIdeas())[0].votes, 1);
});
