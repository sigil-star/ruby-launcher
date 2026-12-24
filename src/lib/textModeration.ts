import { t } from "./i18n";
import { RobloxError } from "./ipc";

/*
 * Roblox checks everything you write. It says no in three ways: an error, a "successful" answer
 * whose status is "moderated", or by saving the text with # over the part it hid.
 */

/** Roblox refused this text. The message is ready to show. */
export class ModeratedError extends Error {
  constructor(message = t("Roblox's filter blocked this text. Change it and try again.")) {
    super(message);
  }
}

/** The error is about the words themselves, not about the account ("User is moderated") or a limit. */
export function isTextRefusal(e: unknown): boolean {
  if (e instanceof ModeratedError) return true;
  if (!(e instanceof RobloxError) || e.status === 401 || e.status === 429 || e.status >= 500) return false;
  const m = e.message.toLowerCase();
  if (/\b(user|account)\b[^.]*\bmoderated/.test(m)) return false;
  return /moderated|inappropriate|not appropriate|profan|offensive|text ?filter|fully filtered|community standards/.test(m);
}

/** Runs a request that saves something you typed, turning a refusal into a ModeratedError. */
export async function sendText<T>(request: Promise<T>): Promise<T> {
  try {
    return await request;
  } catch (e) {
    throw isTextRefusal(e) ? new ModeratedError() : e;
  }
}

const hashes = (s: string) => (s.match(/#{2,}/g) ?? []).join("").length;
/** Roblox saved the text but put # over some of it. */
export const partlyHidden = (sent: string, saved?: string | null) => !!saved && hashes(saved) > hashes(sent);
export const partlyHiddenNote = () => t("Saved, but Roblox's filter hid part of it with #.");

/** Nothing but # is left of the message. */
export const fullyHidden = (s: string) => /^[#\s.,!?'"-]+$/.test(s) && /#{3,}/.test(s);
