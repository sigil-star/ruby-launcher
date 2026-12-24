import { useEffect, useState } from "react";
import { rbx } from "./ipc";

/*
 * Accounts Roblox banned. Their picture comes back "Blocked", but so could one Roblox only took
 * the picture from, so each is confirmed with Roblox (many at a time) before it's marked.
 */
const known = new Map<number, boolean>();
const listeners = new Map<number, Set<(banned: boolean) => void>>();
const tries = new Map<number, number>();
const queue = new Set<number>();
let timer: ReturnType<typeof setTimeout> | null = null;

function ask(id: number, wait: number) {
  queue.add(id);
  timer ??= setTimeout(flush, wait);
}

async function flush() {
  timer = null;
  const ids = [...queue].slice(0, 100);
  ids.forEach((id) => queue.delete(id));
  if (queue.size) timer = setTimeout(flush, 300);
  try {
    const r = await rbx<{ profileDetails?: { userId: number; isDeleted?: boolean }[] }>("https://apis.roblox.com/user-profile-api/v1/user/profiles/get-profiles", {
      method: "POST",
      body: { userIds: ids, fields: ["isDeleted"] },
    });
    for (const p of r.profileDetails ?? []) setBanned(p.userId, !!p.isDeleted);
  } catch {
    // Usually a rate limit: ask again a few times, slower each time.
    for (const id of ids) {
      const n = (tries.get(id) ?? 0) + 1;
      tries.set(id, n);
      if (n < 4) setTimeout(() => ask(id, 100), n * 5_000);
    }
  }
}

export function setBanned(id: number, banned: boolean) {
  if (known.get(id) === banned) return;
  known.set(id, banned);
  listeners.get(id)?.forEach((fn) => fn(banned));
}

/** Their avatar picture is blocked: find out whether the account is too. */
export function checkBanned(id: number) {
  if (id && !known.has(id) && !queue.has(id)) ask(id, 100);
}

/** True once Roblox has confirmed the account is banned. */
export function useBanned(id: number | undefined | null): boolean {
  const [banned, setState] = useState(() => !!id && !!known.get(id));
  useEffect(() => {
    setState(!!id && !!known.get(id));
    if (!id) return;
    const set = listeners.get(id) ?? new Set();
    set.add(setState);
    listeners.set(id, set);
    return () => {
      set.delete(setState);
    };
  }, [id]);
  return banned;
}
