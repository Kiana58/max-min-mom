// Demo backend: everything stays in this browser's own storage. Nothing is sent.
import { cleanComment, cleanIdea, FriendlyError, LIMITS } from './rules.js';

const KEY = 'mmm-demo-v1';
const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

export function createBackend({ starters = [], storage = localStorage, now = Date.now } = {}) {
  const blank = () => ({
    comments: [],
    ideas: starters.map((s) => ({ ...s, nickname: '', status: 'approved', votes: 0, createdAt: 0 })),
    voted: [], lastAt: 0, owner: false,
  });
  const load = () => {
    try { return { ...blank(), ...JSON.parse(storage.getItem(KEY)) }; } catch { return blank(); }
  };
  const save = (state) => {
    try { storage.setItem(KEY, JSON.stringify(state)); }
    catch { throw new FriendlyError('This browser is not letting the preview save anything.'); }
  };
  const change = (fn) => { const s = load(); const out = fn(s); save(s); return out; };
  const takeTurn = (s) => {
    const left = Math.ceil(LIMITS.waitSeconds - (now() - s.lastAt) / 1000);
    if (left > 0) throw new FriendlyError(`Thanks! Please wait ${left} seconds before sending another one.`);
    s.lastAt = now();
  };
  const ownerOnly = (s) => { if (!s.owner) throw new FriendlyError('Only the channel owner can do that.'); };
  const listeners = new Set();
  const tell = () => { const s = load(); listeners.forEach((fn) => fn({ signedIn: s.owner, isOwner: s.owner, name: 'Demo owner' })); };

  return {
    mode: 'demo',
    async listComments({ target } = {}) {
      return load().comments.filter((c) => c.status === 'approved' && (!target || c.target === target))
        .sort((a, b) => b.createdAt - a.createdAt);
    },
    async addComment(input) {
      const clean = cleanComment(input);
      change((s) => { takeTurn(s); s.comments.push({ id: newId(), ...clean, status: 'pending', createdAt: now() }); });
    },
    async listIdeas() { return load().ideas.filter((i) => i.status === 'approved'); },
    async addIdea(input) {
      const clean = cleanIdea(input);
      change((s) => { takeTurn(s); s.ideas.push({ id: newId(), ...clean, status: 'pending', votes: 0, createdAt: now() }); });
    },
    votedIds() { return new Set(load().voted); },
    async vote(id) {
      change((s) => {
        const idea = s.ideas.find((i) => i.id === id && i.status === 'approved');
        if (!idea) throw new FriendlyError('That idea is not open for votes right now.');
        if (s.voted.includes(id)) throw new FriendlyError('You already voted for this one. Thank you!');
        s.voted.push(id); idea.votes += 1;
      });
    },
    admin: {
      async watch(fn) { listeners.add(fn); tell(); },
      async signIn() { change((s) => { s.owner = true; }); tell(); },
      async signOut() { change((s) => { s.owner = false; }); tell(); },
      async listAll(kind) { const s = load(); ownerOnly(s); return s[kind]; },
      async setStatus(kind, id, status) { change((s) => { ownerOnly(s); s[kind].find((x) => x.id === id).status = status; }); },
      async clearNickname(kind, id) { change((s) => { ownerOnly(s); s[kind].find((x) => x.id === id).nickname = ''; }); },
      async remove(kind, id) { change((s) => { ownerOnly(s); s[kind] = s[kind].filter((x) => x.id !== id); }); },
      async seedStarters() {
        return change((s) => {
          ownerOnly(s);
          const missing = blank().ideas.filter((i) => !s.ideas.some((x) => x.id === i.id));
          s.ideas.push(...missing);
          return missing.length;
        });
      },
    },
  };
}
