// Pure helpers for reading YouTube feeds and merging them into episode data.
// Nothing here touches the network or the disk, so every rule can be tested.

export const FEED_CAP = 15; // YouTube feeds list at most 15 videos.
const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;
const HIDDEN_TITLES = /^(private video|deleted video)$/i;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export function decodeXml(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (whole, code) => {
    if (code[0] !== '#') return ENTITIES[code] ?? whole;
    const n = /^#x/i.test(code) ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
  });
}

const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return m ? decodeXml(m[1]).trim() : '';
};

/** Returns the feed's videos. Throws if the text is not the feed we asked for. */
export function parseFeed(xml, { playlistId, channelId } = {}) {
  if (typeof xml !== 'string' || !/<feed[\s>]/.test(xml)) throw new Error('not a YouTube feed');
  if (!/<\/feed>\s*$/.test(xml)) throw new Error('feed was cut short');
  const head = xml.split('<entry>')[0];
  if (playlistId && tag(head, 'yt:playlistId') !== playlistId) throw new Error('feed is for a different playlist');
  // Channel feeds sometimes print the id without its leading "UC".
  if (channelId && !channelId.endsWith(tag(head, 'yt:channelId') || '!')) throw new Error('feed is for a different channel');

  const videos = [];
  for (const [, body] of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const videoId = tag(body, 'yt:videoId');
    const title = tag(body, 'title');
    if (!VIDEO_ID.test(videoId) || !title || HIDDEN_TITLES.test(title)) continue;
    videos.push({
      videoId,
      title,
      published: tag(body, 'published'),
      description: tag(body, 'media:description'),
      isShort: /<link[^>]+href="[^"]*\/shorts\//.test(body),
    });
  }
  return videos;
}

export function episodeNumber(title) {
  const m = title.match(/^\s*EP\.?\s*0*(\d{1,4})\b/i);
  return m ? Number(m[1]) : null;
}

/** First paragraph of the public description, without links or hashtags. */
export function blurbFrom(description, max = 280) {
  const first = description.split(/\n\s*\n/)
    .map((p) => p.replace(/https?:\/\/\S+/g, '').replace(/#[\p{L}\p{N}_]+/gu, '').replace(/\s+/g, ' ').trim())
    .find(Boolean) ?? '';
  if (first.length <= max) return first;
  const cut = first.slice(0, max);
  const stop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return stop > 80 ? cut.slice(0, stop + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}…`;
}

export function sortEpisodes(list) {
  return [...list].sort((a, b) =>
    (a.number ?? Infinity) - (b.number ?? Infinity) || a.published.localeCompare(b.published));
}

/**
 * Adds new videos and refreshes changed titles.
 * Existing entries are never removed, whatever the feed says.
 */
export function mergeEpisodes(existing, videos) {
  const episodes = existing.map((e) => ({ ...e, extras: [...(e.extras ?? [])] }));
  const changes = [];
  const find = (id) => {
    for (const e of episodes) {
      if (e.videoId === id) return e;
      const extra = e.extras.find((x) => x.videoId === id);
      if (extra) return extra;
    }
  };

  // Full episodes first, so a Short can attach to an episode from the same feed.
  for (const v of [...videos].sort((a, b) => a.isShort - b.isShort)) {
    const number = episodeNumber(v.title);
    const known = find(v.videoId);
    if (known) {
      if (known.title !== v.title) {
        changes.push(`renamed ${v.videoId}: "${known.title}" -> "${v.title}"`);
        known.title = v.title;
        // The page address (slug) stays the same so shared links keep working.
        if ('slug' in known && number !== null) known.number = number;
      }
      if (known.blurbSource === 'youtube' && blurbFrom(v.description) && known.blurb !== blurbFrom(v.description)) {
        known.blurb = blurbFrom(v.description);
        changes.push(`new blurb for ${v.videoId}`);
      }
      continue;
    }
    const parent = v.isShort && number !== null && episodes.find((e) => e.number === number);
    if (parent) {
      parent.extras.push({ videoId: v.videoId, title: v.title, kind: 'short' });
      changes.push(`added Short ${v.videoId} to ${parent.slug}`);
      continue;
    }
    const wanted = number === null ? `video-${v.videoId}` : `ep${String(number).padStart(2, '0')}`;
    const slug = episodes.some((e) => e.slug === wanted) ? `${wanted}-${v.videoId}` : wanted;
    episodes.push({
      videoId: v.videoId, number, slug, title: v.title, published: v.published,
      blurb: blurbFrom(v.description), blurbSource: 'youtube', tryIt: '', extras: [],
    });
    changes.push(`added ${slug}: "${v.title}"`);
  }
  return { episodes: sortEpisodes(episodes), changes };
}

/**
 * A playlist feed only shows the first 15 videos, so a 16th episode would never
 * appear there. The channel feed shows the 15 newest uploads; use the ones that
 * carry the series hashtag and an EP number.
 */
export function rescueFromChannel(channelVideos, hashtag) {
  if (!hashtag) return [];
  const tagRe = new RegExp(`${hashtag.replace(/[^#\w]/g, '')}(?![\\w])`, 'i');
  return channelVideos.filter((v) => !v.isShort && episodeNumber(v.title) !== null && tagRe.test(v.description));
}
