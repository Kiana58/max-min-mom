import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, cp, mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { updateAll } from '../scripts/update-episodes.mjs';
import { parseFeed, blurbFrom, episodeNumber, decodeXml, rescueFromChannel } from '../scripts/lib/feed.mjs';

const repo = join(import.meta.dirname, '..');
const good = await readFile(join(import.meta.dirname, 'fixtures/playlist.xml'), 'utf8');
const CHANNEL = 'UCElqkC9nfrkGq5mKPjhvzaQ';

const entry = ({ id, title, description = 'A new question!', short = false, published = '2027-01-10T00:00:00+00:00' }) => `
 <entry><yt:videoId>${id}</yt:videoId><title>${title}</title>
  <link rel="alternate" href="https://www.youtube.com/${short ? 'shorts/' : 'watch?v='}${id}"/>
  <published>${published}</published>
  <media:group><media:description>${description}</media:description></media:group></entry>`;
const feed = (entries, playlist = 'PLZOINm3PW8DM') =>
  `<?xml version="1.0"?><feed xmlns="x"><yt:playlistId>${playlist}</yt:playlistId><title>T</title>${entries.map(entry).join('')}</feed>`;
const channelFeed = (entries) =>
  `<?xml version="1.0"?><feed xmlns="x"><yt:channelId>${CHANNEL.slice(2)}</yt:channelId><title>T</title>${entries.map(entry).join('')}</feed>`;

async function run({ playlist, channel, status = 200, throws = false, thumbs = true, setup }) {
  const root = await mkdtemp(join(tmpdir(), 'mmm-'));
  await cp(join(repo, 'data'), join(root, 'data'), { recursive: true });
  await mkdir(join(root, 'src/assets/episodes'), { recursive: true });
  // Start from fixed data so these tests keep working as real episodes arrive.
  const seedFile = join(root, 'data/episodes/ask-mom.json');
  await cp(join(import.meta.dirname, 'fixtures/ask-mom.json'), seedFile);
  await setup?.(root);
  const before = await readFile(seedFile, 'utf8');
  const asked = [];
  const fetchFn = async (url) => {
    asked.push(url);
    if (url.includes('ytimg')) return thumbs
      ? new Response(Buffer.from([0xff, 0xd8, 0xff, 0xd9])) : new Response('', { status: 404 });
    if (throws) throw new Error('network down');
    return new Response(url.includes('channel_id') ? channel ?? '' : playlist, { status });
  };
  const result = await updateAll({ root, fetchFn, log: () => {}, retry: { tries: 2, pause: 1 } });
  const after = await readFile(seedFile, 'utf8');
  return { root, asked, before, after, episodes: JSON.parse(after).episodes, ...result };
}

test('current feed changes no episode data', async () => {
  const r = await run({ playlist: good });
  assert.equal(r.after, r.before);
  assert.deepEqual(r.warnings, []);
});

for (const [name, opts] of Object.entries({
  'empty feed': { playlist: feed([]) },
  'server error': { playlist: 'oops', status: 500 },
  'not found': { playlist: '', status: 404 },
  'network failure': { throws: true },
  'blank body': { playlist: '' },
  'web page instead of a feed': { playlist: '<html><body>Consent</body></html>' },
  'feed cut off half way': { playlist: good.slice(0, 4000) },
  'feed for another playlist': { playlist: feed([{ id: 'ZZZZZZZZZZZ', title: 'EP09: Other' }], 'PLother') },
})) {
  test(`${name} keeps every episode and warns`, async () => {
    const r = await run(opts);
    assert.equal(r.after, r.before);
    assert.equal(r.warnings.length, 1);
  });
}

test('partial feed keeps the episodes it leaves out', async () => {
  const r = await run({ playlist: feed([{ id: 'i41FPzsI9XQ', title: 'EP02: Do Heavier Things ALWAYS Fall Faster? The World Paper Championships' }]) });
  assert.equal(r.after, r.before);
});

test('new episodes are added in EP order with a blurb and covers', async () => {
  const r = await run({ playlist: feed([
    { id: 'NEWVIDEO010', title: 'EP10: Ten?', published: '2027-02-01T00:00:00+00:00' },
    { id: 'NEWVIDEO004', title: 'EP04: Salt &amp; Pepper?', description: 'Is it magic?\n\n#ScienceForKids', published: '2027-03-01T00:00:00+00:00' },
  ]) });
  assert.deepEqual(r.episodes.map((e) => e.slug), ['ep01', 'ep02', 'ep03', 'ep04', 'ep10']);
  assert.equal(r.episodes[3].title, 'EP04: Salt & Pepper?');
  assert.equal(r.episodes[3].blurb, 'Is it magic?');
  await access(join(r.root, 'src/assets/episodes/NEWVIDEO004.jpg'));
  assert.equal(r.changed, true);
});

test('title change is picked up; blurb, link and Short survive', async () => {
  const r = await run({ playlist: feed([{ id: 'kyd_-JZ6VQ8', title: 'EP01: Brand New Title' }]) });
  const [ep] = r.episodes;
  const [old] = JSON.parse(r.before).episodes;
  assert.equal(ep.title, 'EP01: Brand New Title');
  assert.deepEqual([ep.slug, ep.blurb, ep.extras], [old.slug, old.blurb, old.extras]);
  assert.equal(r.episodes.length, 3);
});

test('renumbering re-sorts but keeps the page address', async () => {
  const r = await run({ playlist: feed([{ id: 'kyd_-JZ6VQ8', title: 'EP05: Moved' }]) });
  assert.deepEqual(r.episodes.map((e) => [e.number, e.slug]), [[2, 'ep02'], [3, 'ep03'], [5, 'ep01']]);
});

test('capped playlist feed keeps old episodes and finds EP16 in the channel feed', async () => {
  const fifteen = Array.from({ length: 15 }, (_, i) => ({
    id: ['kyd_-JZ6VQ8', 'i41FPzsI9XQ', 'mJEJVwF45KM'][i] ?? `VIDEOID00${String(i + 1).padStart(2, '0')}`,
    title: `EP${String(i + 1).padStart(2, '0')}: Q`,
  }));
  const r = await run({
    playlist: feed(fifteen),
    channel: channelFeed([
      { id: 'SIXTEENTH16', title: 'EP16: New', description: 'Hi #MaxAndMinAskMom' },
      { id: 'OTHERSERIES', title: 'EP01: Song', description: 'La la #OtherSeries' },
      { id: 'VLOGVLOGVLO', title: 'A day out', description: '#MaxAndMinAskMom' },
      { id: 'SHORTSHORTS', title: 'EP02: Tiny', description: '#MaxAndMinAskMom', short: true },
    ]),
  });
  assert.equal(r.episodes.length, 16);
  assert.equal(r.episodes.at(-1).videoId, 'SIXTEENTH16');
  assert.ok(!r.after.includes('SHORTSHORTS') && !r.after.includes('OTHERSERIES'));
});

test('a Short in the playlist joins its episode', async () => {
  const r = await run({ playlist: feed([{ id: 'SHORT000002', title: 'EP02: Quick one', short: true }]) });
  assert.equal(r.episodes.length, 3);
  assert.deepEqual(r.episodes[1].extras, [{ videoId: 'SHORT000002', title: 'EP02: Quick one', kind: 'short' }]);
});

test('a video listed as hidden is not added back', async () => {
  const r = await run({
    playlist: feed([{ id: 'HIDDENSHORT', title: 'EP02: Old one', short: true }, { id: 'SHORT000002', title: 'EP02: Quick one', short: true }]),
    setup: async (root) => {
      const file = join(root, 'data/episodes/ask-mom.json');
      const data = JSON.parse(await readFile(file, 'utf8'));
      await writeFile(file, JSON.stringify({ hidden: ['HIDDENSHORT'], ...data }));
    },
  });
  assert.deepEqual(r.episodes[1].extras.map((x) => x.videoId), ['SHORT000002']);
  assert.deepEqual(JSON.parse(r.after).hidden, ['HIDDENSHORT']);
});

test('duplicate numbers, missing numbers and hidden videos are handled', async () => {
  const r = await run({ playlist: feed([
    { id: 'DUPLICATE01', title: 'EP01: Again' },
    { id: 'NONUMBER000', title: 'Bonus fun' },
    { id: 'PRIVATEVID0', title: 'Private video' },
  ]) });
  assert.deepEqual(r.episodes.map((e) => e.slug), ['ep01', 'ep01-DUPLICATE01', 'ep02', 'ep03', 'video-NONUMBER000']);
});

test('missing covers never block an update', async () => {
  const r = await run({ playlist: feed([{ id: 'NEWVIDEO004', title: 'EP04: X' }]), thumbs: false });
  assert.equal(r.episodes.length, 4);
});

test('a new series needs only a config entry', async () => {
  const r = await run({
    playlist: feed([{ id: 'SONGVIDEO01', title: 'EP01: First Song' }], 'PLsongs'),
    setup: (root) => writeFile(join(root, 'data/series.json'),
      JSON.stringify([{ slug: 'songs', name: 'Songs', playlistId: 'PLsongs', hashtag: '#Songs' }])),
  });
  const songs = JSON.parse(await readFile(join(r.root, 'data/episodes/songs.json'), 'utf8'));
  assert.deepEqual(songs.episodes.map((e) => e.slug), ['ep01']);
  assert.equal(r.after, r.before);
});

test('damaged data stops the run and is left alone', async () => {
  let file;
  await assert.rejects(run({
    playlist: good,
    setup: (root) => writeFile(file = join(root, 'data/episodes/ask-mom.json'), '{ broken'),
  }));
  assert.equal(await readFile(file, 'utf8'), '{ broken');
});

test('helpers', () => {
  assert.equal(decodeXml('A &amp;lt; &#39;B&#x27; &nope;'), "A &lt; 'B' &nope;");
  assert.equal(episodeNumber('EP007: x'), 7);
  assert.equal(episodeNumber('Episode one'), null);
  assert.ok(blurbFrom('word '.repeat(200)).length <= 281);
  assert.equal(parseFeed(good).length, 3);
  assert.equal(rescueFromChannel([{ title: 'EP1: a', description: '#MaxAndMinAskMomToo' }], '#MaxAndMinAskMom').length, 0);
});
