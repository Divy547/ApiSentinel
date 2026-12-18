import type { AuthUser } from "@/services/auth";

type Person = Pick<AuthUser, "id" | "name" | "email">;

// Grounds that all carry the dark ink text above 4.5:1
const GROUNDS = ["#B9E3D0", "#FFCFB3", "#BFDDF0", "#EBDC9C", "#E2CBEA", "#C5E0A8"];

export const displayName = (user: Person) => user.name ?? user.email;

/** First letters of the first and last name, or of the email while there is no name. */
export function initials(user: Person): string {
  const words = (user.name ?? "").trim().split(/\s+/).filter(Boolean);
  const first = (word: string) => [...word][0] ?? "";
  const letters = words.length > 1 ? first(words[0]) + first(words[words.length - 1]) : first(words[0] ?? user.email);
  return letters.toUpperCase();
}

/** The same account always gets the same colour. */
export function avatarColor(user: Person): string {
  let sum = 0;
  for (const c of user.id) sum = (sum * 31 + c.charCodeAt(0)) >>> 0;
  return GROUNDS[sum % GROUNDS.length];
}
