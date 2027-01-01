# Max&Min&Mom website

The website for the YouTube channel [Max&Min&Mom](https://www.youtube.com/@MaxMinMom). It is a small static site: plain HTML, CSS and JavaScript, built by one Node script with no packages to install.

## Preview it

You need Node 22 or newer.

```sh
node scripts/preview.mjs
```

Open http://localhost:4173/. The preview always uses "demo mode": comments, ideas and votes stay in your own browser and never reach the real site.

## How new episodes appear

`.github/workflows/site.yml` runs every 6 hours, on every push to `main`, and when you press **Actions > Update and publish the site > Run workflow**. It:

1. reads the public YouTube feed of each playlist in `data/series.json`
2. adds new public videos to `data/episodes/<series>.json`, sorted by the EP number in the title, and saves their covers
3. updates titles you changed on YouTube
4. rebuilds and publishes the site

It never removes an episode. If the feed is empty, partial or down, the saved episodes stay and the run shows a warning. To remove an episode, delete its entry from the data file yourself and take the video out of the playlist. To keep a video off the site even if a feed still lists it, such as one you made private, also add its ID to `hidden` at the top of that file.

Good to know:

- Start titles with `EP04:` so episodes sort correctly.
- New episodes use the first paragraph of the YouTube description as their blurb. To write your own, edit `blurb`, set `"blurbSource": "hand"`, and add a `tryIt` question if you like.
- YouTube feeds list only 15 videos. After 15 episodes the script also checks the channel feed for videos with an EP number and the series hashtag, so keep `#MaxAndMinAskMom` in descriptions.
- GitHub pauses scheduled runs after 60 days without repository activity. It emails you first, and one click turns them back on.

Check for new episodes on your own computer with `node scripts/update-episodes.mjs`.

## Add a series

Add one entry to `data/series.json`:

```json
{
  "slug": "songs",
  "name": "Songs",
  "fullName": "Max & Min Songs",
  "playlistId": "PLxxxxxxxx",
  "hashtag": "#MaxAndMinSongs",
  "tagline": "One short line about the series."
}
```

The next run creates its episodes, pages, shelf and comment topics.

## Publish it

1. Push this repository to `Kiana58/max-min-mom`.
2. In **Settings > Pages**, set **Source** to **GitHub Actions**.
3. At your domain provider, point the name at GitHub Pages. In Cloudflare, set each record to **DNS only** (grey cloud) so GitHub can create the security certificate:
   - `maxminmom.com`: four `A` records, `185.199.108.153`, `185.199.109.153`, `185.199.110.153` and `185.199.111.153`
   - `www`: a `CNAME` record to `kiana58.github.io`
4. In **Settings > Pages**, set **Custom domain** to `maxminmom.com`, then run the workflow straight away.
5. When GitHub has made the certificate (minutes, sometimes up to a day), tick **Enforce HTTPS**.

The site lives at https://maxminmom.com/. The address is set in two places that must match: the Pages setting above and `data/site.json`. No `CNAME` file is needed, because the site is published by GitHub Actions. The old address, https://kiana58.github.io/max-min-mom/, forwards to the new one.

Until Firebase is on, the public site shows "opening soon" in place of comments and voting. Demo mode is never published, because visitors would think their messages had been sent.

## Turn on comments, ideas and voting

This uses the free Firebase "Spark" plan. No payment card is needed.

1. Go to https://console.firebase.google.com and create a project. Turn Google Analytics **off**.
2. **Build > Authentication > Get started**. Under **Sign-in method**, enable **Anonymous** and **Google**.
3. **Authentication > Settings > Authorized domains**: add `maxminmom.com` and `www.maxminmom.com`.
4. **Build > Firestore Database > Create database**. Choose a location near you and **production mode**.
5. On the Firestore **Rules** tab, replace everything with the contents of `firebase/firestore.rules` and press **Publish**. Do not skip this step: these rules are what protect the site.
6. **Project settings > General > Your apps**: add a web app (no Hosting). Copy `apiKey`, `authDomain`, `projectId` and `appId` into `data/community.json` and change `"mode"` to `"firebase"`. These values are public by design, not passwords. GitHub may still send an alert about the API key.
7. Push the change and wait for the site to publish.
8. Open https://maxminmom.com/moderate/ and sign in with your Google account. It shows your user ID.
9. In **Firestore > Data**, start a collection named `owners`. Use your user ID as the **Document ID**, add no fields (or any one field), and save.
10. Reload the moderation page and press **Add the starter questions**. Send yourself a test comment and approve it.

To pause everything, set `"mode"` to `"off"` in `data/community.json`.

### What the free setup protects, and what it cannot

The database rules enforce these even if someone bypasses the website:

- nothing is public until the owner approves it
- only accounts listed in `owners` can review, hide or delete
- one vote per idea per anonymous visitor, on approved ideas only
- length limits, no links or @ signs, and 20 seconds between posts from one visitor

It cannot stop:

- someone voting again from another browser or device, a private window, or after clearing browser data. Treat votes as a friendly hint, not an election.
- a determined person with a script creating many anonymous visitors. That could skew votes, fill the waiting list, or use up the free daily limits (about 50,000 reads and 20,000 writes). The site would then show "taking a nap" until the next day. The free plan does not bill you. Firebase App Check can be added if this ever happens.
- someone typing personal details. The forms block links, emails and phone-like numbers, but not names. Read before you approve. **Remove nickname** and **Delete** are there for this.
- children ticking the grown-up box. It is a reminder, not an age check.

There are no email alerts. Check the moderation page now and then.

## Tests

```sh
npm test
```

The database rules have their own tests, which need Java 25 but no Firebase account:

```sh
cd firebase && npm install && npm test
```

## Pictures and fonts

- `src/assets/episodes`: the public YouTube thumbnails
- `src/assets/art/scene-*`: frames from the published Ask Mom episodes 1 to 3
- `src/assets/art/family*`, `wordmark`, `kid-approved`: the channel's cartoon brand art
- `src/assets/share.jpg`, the favicon and the icons: made for this site
- Fonts: Fredoka and Nunito, SIL Open Font License, in `src/assets/fonts`

All characters and artwork belong to Max&Min&Mom.
