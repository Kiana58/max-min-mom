// Reads each series' public YouTube feed and adds anything new to data/episodes.
// Safe by design: a missing, empty, partial or broken feed never removes anything.
import { readFile, writeFile, rename, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseFeed, mergeEpisodes, rescueFromChannel, FEED_CAP } from './lib/feed.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FEED = 'https://www.youtube.com/feeds/videos.xml';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function download(fetchFn, url, { tries = 3, pause = 3000 } = {}) {
  let last;
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(20000) });
      if (res.ok) return res;
      last = new Error(`HTTP ${res.status}`);
      if (res.status === 404 && url.includes('ytimg')) break;
    } catch (err) { last = err; }
    if (i < tries) await wait(pause * i);
  }
  throw last;
}

const exists = (file) => access(file).then(() => true, () => false);

async function saveThumbnails(fetchFn, dir, videoId, retry) {
  const wanted = [
    [`${videoId}.jpg`, ['maxresdefault', 'sddefault', 'hqdefault']],
    [`${videoId}-card.jpg`, ['sddefault', 'hqdefault']],
  ];
  let saved = 0;
  for (const [file, sizes] of wanted) {
    if (await exists(join(dir, file))) continue;
    for (const size of sizes) {
      try {
        const res = await download(fetchFn, `https://i.ytimg.com/vi/${videoId}/${size}.jpg`, retry);
        const bytes = Buffer.from(await res.arrayBuffer());
        if (bytes[0] !== 0xff || bytes[1] !== 0xd8) continue; // not a JPEG
        await writeFile(join(dir, file), bytes);
        saved++;
        break;
      } catch { /* try the next size; a missing cover is retried next run */ }
    }
  }
  return saved;
}

export async function updateAll({ root = ROOT, fetchFn = fetch, log = console.log, retry } = {}) {
  const site = JSON.parse(await readFile(join(root, 'data/site.json'), 'utf8'));
  const seriesList = JSON.parse(await readFile(join(root, 'data/series.json'), 'utf8'));
  let changed = false;
  const warnings = [];
  const warn = (text) => { warnings.push(text); log(`::warning::${text}`); };

  for (const series of seriesList) {
    const file = join(root, 'data/episodes', `${series.slug}.json`);
    // A missing file means a new series. An unreadable one stops the run, so
    // damaged data is never overwritten.
    const data = (await exists(file)) ? JSON.parse(await readFile(file, 'utf8')) : { episodes: [] };
    if (!Array.isArray(data.episodes)) throw new Error(`${series.slug}.json has no episode list`);

    let videos = [];
    try {
      const res = await download(fetchFn, `${FEED}?playlist_id=${series.playlistId}`, retry);
      videos = parseFeed(await res.text(), { playlistId: series.playlistId });
      if (!videos.length) warn(`${series.slug}: the feed was empty; keeping ${data.episodes.length} saved episodes`);
    } catch (err) {
      warn(`${series.slug}: could not read the feed (${err.message}); keeping ${data.episodes.length} saved episodes`);
    }

    if (videos.length >= FEED_CAP || data.episodes.length >= FEED_CAP) {
      try {
        const res = await download(fetchFn, `${FEED}?channel_id=${site.channelId}`, retry);
        const extra = rescueFromChannel(parseFeed(await res.text(), { channelId: site.channelId }), series.hashtag);
        const have = new Set(videos.map((v) => v.videoId));
        videos.push(...extra.filter((v) => !have.has(v.videoId)));
        log(`${series.slug}: playlist feed is at its 15-video limit, also checked the channel feed`);
      } catch (err) { warn(`${series.slug}: could not read the channel feed (${err.message})`); }
    }

    // Videos taken off the site stay off, even if an old copy of a feed still lists them.
    videos = videos.filter((v) => !data.hidden?.includes(v.videoId));
    const { episodes, changes } = mergeEpisodes(data.episodes, videos);
    if (episodes.length < data.episodes.length) throw new Error('refusing to save fewer episodes than before');
    if (changes.length || !(await exists(file))) {
      await writeFile(`${file}.tmp`, `${JSON.stringify({ ...data, episodes }, null, 2)}\n`);
      await rename(`${file}.tmp`, file);
      changed = true;
    }
    for (const c of changes) log(`${series.slug}: ${c}`);
    if (!changes.length) log(`${series.slug}: no episode changes (${episodes.length} saved)`);

    for (const e of episodes) {
      for (const id of [e.videoId, ...e.extras.map((x) => x.videoId)]) {
        if (await saveThumbnails(fetchFn, join(root, 'src/assets/episodes'), id, retry)) changed = true;
      }
    }
  }
  return { changed, warnings };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { changed } = await updateAll();
  console.log(changed ? 'Updated.' : 'Nothing new.');
}
