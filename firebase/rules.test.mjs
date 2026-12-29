import { test, before, beforeEach, after } from 'node:test';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import {
  collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, increment, query, serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch,
} from 'firebase/firestore';

let env;
const google = { firebase: { sign_in_provider: 'google.com' } };
const anon = { firebase: { sign_in_provider: 'anonymous' } };
const as = (uid, token = anon) => env.authenticatedContext(uid, token).firestore();
const owner = () => as('mom', google);
const nobody = () => env.unauthenticatedContext().firestore();
const admin = (fn) => env.withSecurityRulesDisabled((c) => fn(c.firestore()));
let n = 0;
const id = () => `${8000000000000 + n++}-abcdefghij`;

const comment = (over = {}) => ({ target: 'channel', nickname: 'Star', message: 'We loved it!', status: 'pending', createdAt: serverTimestamp(), ...over });
const idea = (over = {}) => ({ title: 'Why is the moon round?', nickname: '', status: 'pending', votes: 0, createdAt: serverTimestamp(), ...over });
function send(db, uid, kind, data, { postId = id(), stamp = {}, noStamp = false } = {}) {
  const b = writeBatch(db);
  if (!noStamp) b.set(doc(db, 'limits', uid), { lastAt: serverTimestamp(), post: `${kind}/${postId}`, ...stamp });
  b.set(doc(db, kind, postId), data);
  return b.commit();
}
function vote(db, uid, ideaId = 'open', { by = 1, extra = {} } = {}) {
  const b = writeBatch(db);
  b.set(doc(db, 'ideas', ideaId, 'votes', uid), { at: serverTimestamp() });
  b.update(doc(db, 'ideas', ideaId), { votes: increment(by), ...extra });
  return b.commit();
}

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-max-min-mom', firestore: { rules: await readFile(new URL('./firestore.rules', import.meta.url), 'utf8') } });
});
beforeEach(async () => {
  await env.clearFirestore();
  await admin(async (db) => {
    await setDoc(doc(db, 'owners/mom'), {});
    for (const [name, status] of [['open', 'approved'], ['waiting', 'pending'], ['gone', 'hidden']]) {
      await setDoc(doc(db, 'ideas', name), idea({ status, createdAt: Timestamp.now() }));
      await setDoc(doc(db, 'comments', name), comment({ status, createdAt: Timestamp.now() }));
    }
  });
});
after(() => env.cleanup());

test('visitors read approved items only', async () => {
  for (const kind of ['comments', 'ideas']) {
    await assertSucceeds(getDoc(doc(nobody(), kind, 'open')));
    await assertFails(getDoc(doc(nobody(), kind, 'waiting')));
    await assertFails(getDoc(doc(as('a'), kind, 'gone')));
    await assertFails(getDocs(collection(nobody(), kind)));
    await assertSucceeds(getDocs(query(collection(nobody(), kind), where('status', '==', 'approved'))));
    await assertFails(getDocs(query(collection(as('a'), kind), where('status', '==', 'pending'))));
  }
});

test('a visitor can send a pending comment and idea', async () => {
  await assertSucceeds(send(as('a'), 'a', 'comments', comment()));
  await assertSucceeds(send(as('b'), 'b', 'ideas', idea()));
  await assertSucceeds(send(as('c'), 'c', 'comments', comment({ target: 'episode/ask-mom/kyd_-JZ6VQ8', message: 'Line one\nLine two 🎈' })));
});

test('sending needs a sign-in', () => assertFails(send(nobody(), 'x', 'comments', comment())));

test('nobody can approve their own item', async () => {
  await assertFails(send(as('a'), 'a', 'comments', comment({ status: 'approved' })));
  await assertFails(send(as('b'), 'b', 'ideas', idea({ status: 'approved' })));
  await assertFails(updateDoc(doc(as('a'), 'comments/waiting'), { status: 'approved' }));
  await assertFails(updateDoc(doc(as('a'), 'ideas/waiting'), { status: 'approved' }));
});

test('bad content is refused', async () => {
  const bad = [
    { message: '' }, { message: 'x'.repeat(501) }, { message: 'see http://spam.example' }, { message: 'hi\nwww.spam.example' },
    { message: 'mail me@example' }, { message: 42 }, { nickname: 'x'.repeat(25) }, { nickname: 'a@b' }, { target: 'somewhere' },
    { target: 'series/../x' }, { extra: 1 }, { createdAt: Timestamp.fromMillis(0) },
  ];
  for (const [i, over] of bad.entries()) await assertFails(send(as(`u${i}`), `u${i}`, 'comments', comment(over)));
  for (const [i, over] of [{ title: 'Why?' }, { title: 'x'.repeat(121) }, { votes: 5 }, { title: 'Why https://spam.example' }].entries()) {
    await assertFails(send(as(`i${i}`), `i${i}`, 'ideas', idea(over)));
  }
  const { nickname, ...missing } = comment();
  await assertFails(send(as('m'), 'm', 'comments', missing));
  await assertFails(send(as('m'), 'm', 'comments', comment(), { postId: 'my-own-id' }));
});

test('waiting time holds and cannot be dodged', async () => {
  const db = as('a');
  await assertFails(send(db, 'a', 'comments', comment(), { noStamp: true }));
  await assertFails(send(db, 'a', 'comments', comment(), { stamp: { lastAt: Timestamp.fromMillis(0) } }));
  await assertSucceeds(send(db, 'a', 'comments', comment()));
  await assertFails(send(db, 'a', 'comments', comment()));
  await assertFails(send(db, 'a', 'ideas', idea()));
  await assertFails(deleteDoc(doc(db, 'limits/a')));
  await assertFails(send(db, 'b', 'comments', comment())); // someone else's stamp
  await admin((d) => setDoc(doc(d, 'limits/a'), { lastAt: Timestamp.fromMillis(Date.now() - 25000), post: 'x' }));
  await assertSucceeds(send(db, 'a', 'comments', comment()));
});

test('one batch cannot carry two posts', async () => {
  const db = as('a'); const [one, two] = [id(), id()];
  const b = writeBatch(db);
  b.set(doc(db, 'limits/a'), { lastAt: serverTimestamp(), post: `comments/${one}` });
  b.set(doc(db, 'comments', one), comment());
  b.set(doc(db, 'comments', two), comment());
  await assertFails(b.commit());
});

test('one vote per idea per visitor', async () => {
  await assertSucceeds(vote(as('a'), 'a'));
  await assertFails(vote(as('a'), 'a'));
  await assertSucceeds(vote(as('b'), 'b'));
  await admin(async (db) => {
    const { votes } = (await getDoc(doc(db, 'ideas/open'))).data();
    if (votes !== 2) throw new Error(`expected 2 votes, got ${votes}`);
  });
});

test('votes cannot be faked', async () => {
  const db = as('a');
  await assertFails(vote(db, 'a', 'waiting'));
  await assertFails(vote(db, 'a', 'gone'));
  await assertFails(vote(db, 'a', 'open', { by: 5 }));
  await assertFails(vote(db, 'a', 'open', { by: -1 }));
  await assertFails(vote(db, 'a', 'open', { extra: { title: 'Changed the title' } }));
  await assertFails(vote(db, 'b'));
  await assertFails(vote(nobody(), 'a'));
  await assertFails(updateDoc(doc(db, 'ideas/open'), { votes: increment(1) }));
  await assertFails(setDoc(doc(db, 'ideas/open/votes/a'), { at: serverTimestamp() }));
  await assertSucceeds(vote(db, 'a'));
  await assertFails(deleteDoc(doc(db, 'ideas/open/votes/a')));
});

test('who voted stays private', async () => {
  await vote(as('a'), 'a');
  await assertSucceeds(getDoc(doc(as('a'), 'ideas/open/votes/a')));
  await assertFails(getDoc(doc(as('b'), 'ideas/open/votes/a')));
  await assertFails(getDocs(collection(owner(), 'ideas/open/votes')));
  await assertFails(getDocs(collectionGroup(as('b'), 'votes')));
});

test('the owner can review, but not change words or votes', async () => {
  const db = owner();
  for (const kind of ['comments', 'ideas']) {
    await assertSucceeds(getDocs(query(collection(db, kind), where('status', '==', 'pending'))));
    await assertSucceeds(updateDoc(doc(db, kind, 'waiting'), { status: 'approved' }));
    await assertSucceeds(updateDoc(doc(db, kind, 'waiting'), { status: 'hidden' }));
    await assertFails(updateDoc(doc(db, kind, 'waiting'), { status: 'other' }));
    await assertFails(updateDoc(doc(db, kind, 'waiting'), { nickname: 'Someone else' }));
    await assertSucceeds(updateDoc(doc(db, kind, 'waiting'), { nickname: '' }));
    await assertSucceeds(deleteDoc(doc(db, kind, 'waiting')));
  }
  await assertFails(updateDoc(doc(db, 'comments/open'), { message: 'Edited' }));
  await assertFails(updateDoc(doc(db, 'ideas/open'), { votes: 99 }));
  await assertSucceeds(setDoc(doc(db, 'ideas/starter-popcorn'), idea({ title: 'Why does popcorn pop?', status: 'approved' })));
  await assertFails(setDoc(doc(db, 'ideas/starter-cheat'), idea({ status: 'approved', votes: 50 })));
  await assertSucceeds(vote(db, 'mom'));
});

test('only the listed owner, signed in with Google, is the owner', async () => {
  for (const db of [as('stranger', google), as('mom', anon), nobody()]) {
    await assertFails(getDoc(doc(db, 'comments/waiting')));
    await assertFails(updateDoc(doc(db, 'comments/waiting'), { status: 'approved' }));
    await assertFails(deleteDoc(doc(db, 'comments/open')));
    await assertFails(setDoc(doc(db, 'owners/stranger'), {}));
    await assertFails(setDoc(doc(db, 'ideas/starter-x'), idea({ status: 'approved' })));
    await assertFails(getDocs(collection(db, 'owners')));
  }
  await assertFails(setDoc(doc(owner(), 'owners/friend'), {}));
});

test('anything else in the database is closed', async () => {
  await assertFails(getDoc(doc(owner(), 'other/thing')));
  await assertFails(setDoc(doc(as('a'), 'other/thing'), {}));
});
