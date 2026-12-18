/** Only same-site paths are allowed as a destination after login, so a crafted link cannot send people elsewhere. */
export function safeNextPath(raw: string | null): string {
  if (raw && raw.startsWith("/") && !raw.startsWith("//") && !raw.startsWith("/\\")) return raw;
  return "/dashboard";
}
