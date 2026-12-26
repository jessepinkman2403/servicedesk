// Rule-based demo assistant: no LLM and no external calls. The UI labels it as such.
import { REOPEN_DAYS, MAX_REOPENS } from './rules.js';

const FAQS = [
  { q: 'How do I submit a complaint?', k: ['submit', 'raise', 'create', 'register', 'complaint', 'new ticket', 'report'], a: 'Open "New ticket", describe the problem, choose a category and priority, and submit. You can add one photo. You get a ticket number straight away.' },
  { q: 'How long will it take?', k: ['how long', 'sla', 'time', 'when will', 'target', 'response'], a: 'Target resolution times are: Urgent 8 hours, High 24 hours, Medium 72 hours and Low 120 hours. The due date is shown on your ticket.' },
  { q: 'How do I reopen a ticket?', k: ['reopen', 'not fixed', 'again', 'still broken', 'came back'], a: `Open the ticket and choose "Reopen". This works within ${REOPEN_DAYS} days of resolution, up to ${MAX_REOPENS} times. After that, please submit a new ticket.` },
  { q: 'How do I rate the service?', k: ['rate', 'rating', 'feedback', 'review', 'stars'], a: 'Once a ticket is resolved, confirm the fix to close it. You can then give 1 to 5 stars and a comment on the ticket page.' },
  { q: 'Can I add a photo?', k: ['photo', 'image', 'picture', 'attach', 'upload'], a: 'Yes. You can attach one PNG, JPG or WebP image of up to 2 MB when you create a ticket.' },
  { q: 'What do the statuses mean?', k: ['status mean', 'statuses', 'on hold', 'in progress'], a: 'New: waiting for assignment. Assigned: a technician has it. In progress: being worked on. On hold: waiting for parts or information. Resolved: fixed, waiting for your confirmation. Closed: finished.' },
  { q: 'Can I change my ticket?', k: ['edit', 'change', 'update my', 'mistake', 'wrong'], a: 'You can edit a ticket while its status is New. After that, add a message on the ticket page and the team will see it.' },
  { q: 'Who can see my ticket?', k: ['privacy', 'private', 'who can see', 'data'], a: 'Only you, the helpdesk, managers and the technician assigned to it. Other customers cannot see it.' },
];
export const SUGGESTED = FAQS.slice(0, 4).map((f) => f.q);

const hits = (text, words) => words.filter((w) => new RegExp(`\\b${w}`, 'i').test(text)).length;

export function matchFaq(text) {
  const exact = FAQS.find((f) => f.q.toLowerCase() === text.trim().toLowerCase());
  if (exact) return exact;
  const best = FAQS.map((f) => ({ f, n: hits(text, f.k) })).sort((a, b) => b.n - a.n)[0];
  return best.n ? best.f : null;
}

const CATEGORY_WORDS = {
  Installation: ['install', 'setup', 'set up', 'mount', 'fitting'],
  Billing: ['bill', 'invoice', 'charge', 'refund', 'payment', 'overcharg'],
  Connectivity: ['internet', 'wifi', 'wi-fi', 'network', 'router', 'signal', 'connection', 'disconnect'],
  'Product defect': ['defect', 'crack', 'damaged', 'faulty', 'missing part', 'scratch'],
  Repair: ['repair', 'broken', 'leak', 'noise', 'not working', 'stopped', 'not cooling', 'fix'],
};
const PRIORITY_WORDS = {
  urgent: ['fire', 'smoke', 'spark', 'electric shock', 'burning', 'flood', 'danger', 'gas'],
  high: ['urgent', 'completely', 'no internet', 'not working', 'stopped', 'leak', 'asap', 'immediately'],
  low: ['question', 'whenever', 'minor', 'cosmetic', 'scratch', 'no hurry'],
};
export function suggest(text) {
  const ranked = Object.entries(CATEGORY_WORDS).map(([name, w]) => [name, hits(text, w)]).sort((a, b) => b[1] - a[1]);
  const category = ranked[0][1] ? ranked[0][0] : 'Other';
  const priority = Object.keys(PRIORITY_WORDS).find((p) => hits(text, PRIORITY_WORDS[p])) ?? 'medium';
  const words = [...(CATEGORY_WORDS[category] ?? []), ...(PRIORITY_WORDS[priority] ?? [])].filter((w) => hits(text, [w]));
  return { category, priority, matched: [...new Set(words)], safety: priority === 'urgent' };
}
