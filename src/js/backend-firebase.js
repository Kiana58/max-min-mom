// Firebase backend. Loaded only when data/community.json says mode "firebase".
// What people may read and write is decided by firebase/firestore.rules.
import { cleanComment, cleanIdea, FriendlyError, LIMITS } from './rules.js';

const SDK = 'https://www.gstatic.com/firebasejs/13.0.0/';
const VOTED = 'mmm-voted-v1';
const OWNER_LIST_LIMIT = 300;

// Ids count down over time, so a plain read returns the newest items first
// without the owner having to create a Firestore index.
const newId = () => {
  const random = crypto.getRandomValues(new Uint8Array(10));
  return `${String(9999999999999 - Date.now()).padStart(13, '0')}-${Array.from(random, (b) => (b % 36).toString(36)).join('')}`;
};

export async function createBackend({ config, starters = [] }) {
  const [{ initializeApp }, fs] = await Promise.all([
    import(`${SDK}firebase-app.js`), import(`${SDK}firebase-firestore-lite.js`),
  ]);
  const app = initializeApp(config.firebase);
  const db = fs.getFirestore(app);
  if (config.emulator) fs.connectFirestoreEmulator(db, '127.0.0.1', config.emulator.firestore);

  // Sign-in code loads only when someone sends something, votes or moderates.
  let authReady;
  const auth = () => (authReady ??= (async () => {
    const lib = await import(`${SDK}firebase-auth.js`);
    const instance = lib.getAuth(app);
    if (config.emulator) lib.connectAuthEmulator(instance, `http://127.0.0.1:${config.emulator.auth}`, { disableWarnings: true });
    await instance.authStateReady();
    return { lib, instance };
  })());
  async function visitorId() {
    const { lib, instance } = await auth();
    return (instance.currentUser ?? (await lib.signInAnonymously(instance)).user).uid;
  }

  const read = (snap) => snap.docs.map((d) => {
    const data = d.data();
    return { id: d.id, ...data, createdAt: data.createdAt?.toMillis?.() ?? 0 };
  });
  const approved = fs.where('status', '==', 'approved');

  async function send(kind, fields) {
    const uid = await visitorId();
    const id = newId();
    const batch = fs.writeBatch(db);
    batch.set(fs.doc(db, 'limits', uid), { lastAt: fs.serverTimestamp(), post: `${kind}/${id}` });
    batch.set(fs.doc(db, kind, id), { ...fields, status: 'pending', createdAt: fs.serverTimestamp() });
    try { await batch.commit(); } catch (err) {
      if (err.code === 'permission-denied') {
        throw new FriendlyError(`We could not send that. If you just sent something, please wait ${LIMITS.waitSeconds} seconds and try again.`);
      }
      throw err;
    }
  }

  const votedIds = () => {
    try { return new Set(JSON.parse(localStorage.getItem(VOTED)) ?? []); } catch { return new Set(); }
  };
  const rememberVote = (id) => {
    try { localStorage.setItem(VOTED, JSON.stringify([...votedIds().add(id)])); } catch { /* the rules still hold */ }
  };

  return {
    mode: 'firebase',
    async listComments({ target } = {}) {
      const filters = target ? [approved, fs.where('target', '==', target)] : [approved];
      return read(await fs.getDocs(fs.query(fs.collection(db, 'comments'), ...filters, fs.limit(100))));
    },
    addComment: async (input) => send('comments', cleanComment(input)),
    async listIdeas() {
      return read(await fs.getDocs(fs.query(fs.collection(db, 'ideas'), approved, fs.limit(200))));
    },
    addIdea: async (input) => send('ideas', { ...cleanIdea(input), votes: 0 }),
    votedIds,
    async vote(id) {
      const uid = await visitorId();
      const mine = fs.doc(db, 'ideas', id, 'votes', uid);
      const batch = fs.writeBatch(db);
      batch.set(mine, { at: fs.serverTimestamp() });
      batch.update(fs.doc(db, 'ideas', id), { votes: fs.increment(1) });
      try { await batch.commit(); } catch (err) {
        if (err.code !== 'permission-denied') throw err;
        if ((await fs.getDoc(mine)).exists()) {
          rememberVote(id);
          throw new FriendlyError('You already voted for this one. Thank you!');
        }
        throw new FriendlyError('That idea is not open for votes right now.');
      }
      rememberVote(id);
    },
    admin: {
      async watch(fn) {
        const { lib, instance } = await auth();
        lib.onAuthStateChanged(instance, async (user) => {
          if (!user || user.isAnonymous) return fn({ signedIn: false, isOwner: false });
          let isOwner = false;
          try { isOwner = (await fs.getDoc(fs.doc(db, 'owners', user.uid))).exists(); } catch { /* not the owner */ }
          fn({ signedIn: true, isOwner, name: user.displayName ?? '', uid: user.uid });
        });
      },
      async signIn() {
        const { lib, instance } = await auth();
        await lib.signInWithPopup(instance, new lib.GoogleAuthProvider());
      },
      async signOut() { const { lib, instance } = await auth(); await lib.signOut(instance); },
      async listAll(kind, status) {
        return read(await fs.getDocs(fs.query(fs.collection(db, kind), fs.where('status', '==', status), fs.limit(OWNER_LIST_LIMIT))));
      },
      setStatus: (kind, id, status) => fs.updateDoc(fs.doc(db, kind, id), { status }),
      clearNickname: (kind, id) => fs.updateDoc(fs.doc(db, kind, id), { nickname: '' }),
      remove: (kind, id) => fs.deleteDoc(fs.doc(db, kind, id)),
      async seedStarters() {
        let added = 0;
        for (const s of starters) {
          const ref = fs.doc(db, 'ideas', s.id);
          if ((await fs.getDoc(ref)).exists()) continue;
          await fs.setDoc(ref, { title: s.title, nickname: '', status: 'approved', votes: 0, createdAt: fs.serverTimestamp() });
          added++;
        }
        return added;
      },
    },
  };
}
