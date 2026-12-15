// Client-safe pieces of the status-change people list (the server half, with the DB
// access, is lib/status-change-people.ts).

export interface StatusChangePerson { name: string; email: string }

export const isValidEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
