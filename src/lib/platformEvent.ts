import { useQuery } from "@tanstack/react-query";
import { useMe } from "../app/store";
import { gameDetails, gameVotes, type GameSummary } from "./api";
import { gameEvents, type GameEvent } from "./gamePage";
import { rbx } from "./ipc";

/**
 * Roblox's own events (The Hunt, The Hatch, Giftsplosion…). dsk.wtf works out which are on and which
 * games take part, once for everyone, so Ruby gets it all in one request that says nothing about you.
 * Only ids come from there: names, art, players and rewards are read from Roblox.
 */
const LIST = "https://dsk.wtf/ruby/events.json";
const SAVED = "ruby.events";
const DAY = 86_400_000;

export type EventReward = { id: number; name: string };
/** The badge a game made for the event: its task there. */
export type EventTask = { id: number; name: string; description: string };
export type EventPartner = GameSummary & { reward?: EventReward; task?: EventTask };
export type PlatformEvent = {
  universeId: number;
  placeId: number;
  name: string;
  description: string;
  playing: number;
  created: number;
  /** What's live or still to come at the hub, soonest first. */
  schedule: GameEvent[];
  games: ListedGame[];
};

type ListedGame = { universeId: number; reward?: number; task?: EventTask };
type Listed = { universeId: number; created: string; games: ListedGame[] };

type Badge = { id: number; name: string; description?: string | null; enabled: boolean };

async function badgesOf(universeId: number, pages = 1): Promise<Badge[]> {
  const out: Badge[] = [];
  let cursor = "";
  for (let i = 0; i < pages; i++) {
    const r = await rbx<{ data: Badge[]; nextPageCursor?: string | null }>(
      `https://badges.roblox.com/v1/universes/${universeId}/badges?limit=100&sortOrder=Desc${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`,
    );
    out.push(...(r.data ?? []).filter((b) => b.enabled));
    if (!r.nextPageCursor) break;
    cursor = r.nextPageCursor;
  }
  return out;
}

async function listed(): Promise<Listed[]> {
  try {
    const r = await fetch(LIST, { credentials: "omit", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`The event list isn't available (${r.status}).`);
    const { events } = (await r.json()) as { events: Listed[] };
    if (!Array.isArray(events)) throw new Error("The event list couldn't be read.");
    localStorage.setItem(SAVED, JSON.stringify({ at: Date.now(), events }));
    return events;
  } catch (e) {
    // dsk.wtf can't be reached: yesterday's list is still right far more often than not.
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? "null") as { at: number; events: Listed[] } | null;
    if (saved && Date.now() - saved.at < DAY) return saved.events;
    throw e;
  }
}

/** Every event Roblox is running now, newest first. */
async function currentEvents(): Promise<PlatformEvent[]> {
  const events = await listed();
  if (!events.length) return [];
  const [details, schedules] = await Promise.all([gameDetails(events.map((e) => e.universeId)), Promise.all(events.map((e) => gameEvents(e.universeId, true)))]);
  return events.flatMap((e, i): PlatformEvent[] => {
    const d = details.get(e.universeId);
    if (!d) return [];
    return [{ universeId: e.universeId, placeId: d.rootPlaceId, name: d.name, description: d.description ?? "", playing: d.playing, created: Date.parse(e.created), schedule: schedules[i], games: e.games }];
  });
}

export const usePlatformEvents = () =>
  useQuery({
    queryKey: ["platformEvents"],
    queryFn: currentEvents,
    staleTime: 10 * 60_000,
    refetchInterval: 15 * 60_000,
    // Home asks Roblox for a lot at once: if this one is turned away, wait and ask again rather than calling the event over.
    retry: 6,
    retryDelay: (n) => Math.min(2_000 * 2 ** n, 30_000),
  });

async function hubRewards(universeId: number): Promise<EventReward[]> {
  return (await badgesOf(universeId, 5)).reverse().map((b) => ({ id: b.id, name: b.name.trim() }));
}

export const useEventRewards = (universeId: number) =>
  useQuery({ queryKey: ["eventRewards", universeId], queryFn: () => hubRewards(universeId), staleTime: 30 * 60_000 });

/** Which of these rewards you already have. */
export function useCollected(rewards: { id: number }[]) {
  const me = useMe();
  return useQuery({
    queryKey: ["eventCollected", me.id, rewards.map((r) => r.id).join()],
    enabled: !!me.id && rewards.length > 0,
    staleTime: 60_000,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const have = new Set<number>();
      for (let i = 0; i < rewards.length; i += 50) {
        const ids = rewards.slice(i, i + 50).map((r) => r.id);
        const r = await rbx<{ data: { badgeId: number }[] }>(`https://badges.roblox.com/v1/users/${me.id}/badges/awarded-dates?badgeIds=${ids.join(",")}`);
        (r.data ?? []).forEach((b) => have.add(b.badgeId));
      }
      return have;
    },
  });
}

async function eventPartners(ev: PlatformEvent, rewards: EventReward[]): Promise<EventPartner[]> {
  const ids = ev.games.map((g) => g.universeId);
  if (!ids.length) return [];
  const [details, votes] = await Promise.all([gameDetails(ids), gameVotes(ids).catch(() => new Map<number, { upVotes: number; downVotes: number }>())]);
  return ev.games
    .flatMap((g): EventPartner[] => {
      const d = details.get(g.universeId);
      if (!d) return [];
      const v = votes.get(g.universeId);
      return [
        {
          universeId: g.universeId,
          placeId: d.rootPlaceId,
          name: d.name,
          playing: d.playing,
          upVotes: v?.upVotes,
          downVotes: v?.downVotes,
          reward: rewards.find((r) => r.id === g.reward),
          task: g.task,
        },
      ];
    })
    .sort((a, b) => (b.playing ?? 0) - (a.playing ?? 0));
}

export const useEventPartners = (ev: PlatformEvent, rewards: EventReward[] | undefined) =>
  useQuery({
    queryKey: ["eventPartners", ev.universeId, rewards?.length ?? 0, ev.games.map((g) => `${g.universeId}:${g.reward}:${g.task?.id}`).join()],
    queryFn: () => eventPartners(ev, rewards ?? []),
    enabled: !!rewards,
    staleTime: 10 * 60_000,
    placeholderData: (prev) => prev,
  });
