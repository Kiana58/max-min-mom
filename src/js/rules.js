// Limits shared by the forms and both backends.
// firebase/firestore.rules enforces the same numbers on the server.
export const LIMITS = { nickname: 24, message: 500, ideaMin: 8, idea: 120, waitSeconds: 20 };

const LINK = /https?:\/\/|www\.|@/i;
const PHONE = /(?:\d[\s().-]*){7,}/;

const tidy = (text) => String(text ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

export class FriendlyError extends Error {}

function check(text, what) {
  if (LINK.test(text)) throw new FriendlyError(`Please leave out links, emails and @ signs from ${what}.`);
  if (PHONE.test(text)) throw new FriendlyError(`That looks like a phone number. Please take it out of ${what}.`);
}

function cleanNickname(value) {
  const nickname = tidy(value).replace(/\n/g, ' ');
  if (nickname.length > LIMITS.nickname) throw new FriendlyError(`Please keep the nickname under ${LIMITS.nickname + 1} letters.`);
  check(nickname, 'the nickname');
  return nickname;
}

export function cleanComment({ target, nickname, message }) {
  const text = tidy(message);
  if (text.length < 2) throw new FriendlyError('Please write a message first.');
  if (text.length > LIMITS.message) throw new FriendlyError(`Please keep it under ${LIMITS.message + 1} letters.`);
  check(text, 'your message');
  return { target, nickname: cleanNickname(nickname), message: text };
}

export function cleanIdea({ title, nickname }) {
  const text = tidy(title).replace(/\n/g, ' ');
  if (text.length < LIMITS.ideaMin) throw new FriendlyError('Tell us a little more about your question.');
  if (text.length > LIMITS.idea) throw new FriendlyError(`Please keep it under ${LIMITS.idea + 1} letters.`);
  check(text, 'your question');
  return { title: text, nickname: cleanNickname(nickname) };
}
