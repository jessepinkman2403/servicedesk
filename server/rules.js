// Business rules in one place, shared by the API and the tests.
export const REOPEN_DAYS = 7;
export const MAX_REOPENS = 2;
export const FINISHED = ['resolved', 'closed'];

// Which status moves each role may make through POST /tickets/:id/status.
// Assigning and reopening have their own endpoints because they need extra data.
const WORK = {
  assigned: ['in_progress'],
  reopened: ['in_progress'],
  in_progress: ['on_hold', 'resolved'],
  on_hold: ['in_progress'],
};
const TRANSITIONS = {
  technician: WORK,
  agent: { resolved: ['closed'] },
  manager: { ...WORK, resolved: ['closed'] },
  customer: { resolved: ['closed'] },
};
export const allowedMoves = (role, ticket) =>
  ticket.technician_id || FINISHED.includes(ticket.status) ? (TRANSITIONS[role]?.[ticket.status] ?? []) : [];

export function reopenProblem(t, now = Date.now()) {
  if (!FINISHED.includes(t.status)) return 'Only resolved or closed tickets can be reopened.';
  if (t.reopen_count >= MAX_REOPENS) return `This ticket has already been reopened ${MAX_REOPENS} times. Please submit a new ticket.`;
  if (now - new Date(t.resolved_at).getTime() > REOPEN_DAYS * 864e5)
    return `Tickets can only be reopened within ${REOPEN_DAYS} days of being resolved. Please submit a new ticket.`;
  return null;
}
