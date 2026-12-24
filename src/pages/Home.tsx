import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type UIEvent } from "react";
import { charts, discoverAvatars, friends, homeFeed, PrivateFriendsError, type Friend, type Hero, type Shelf } from "../lib/api";
import { useMe, useNav, useUi, type HomeTab } from "../app/store";
import { useFlip, usePresence } from "../lib/motion";
import { PlatformBanner, PlatformEventTab } from "../components/PlatformEvent";
import { usePlatformEvents } from "../lib/platformEvent";
import { FeaturedGrid, GameGrid, TileRow } from "../components/games";
import { gameEvents, rsvpEvent, type GameEvent } from "../lib/gamePage";
import { useGameArt, useThumb } from "../lib/thumbs";
import { Empty, ErrorState, Headshot, Icon, Robux, SectionHeader, Skel, SkeletonGrid, Thumb, Verified } from "../components/ui";
import { t, fmtDate } from "../lib/i18n";
import { useBanned } from "../lib/banned";

export const useHomeShelves = () => useQuery({ queryKey: ["home"], queryFn: homeFeed, staleTime: 5 * 60_000 });
export const useFriends = (userId: number) =>
  useQuery({
    queryKey: ["friends", userId],
    queryFn: () => friends(userId),
    // If some names didn't load (Roblox rate limit), try again soon instead of in 45 s.
    refetchInterval: (q) => (q.state.error instanceof PrivateFriendsError ? false : q.state.data?.some((f) => !f.displayName) && q.state.dataUpdateCount < 8 ? 5_000 : 45_000),
    enabled: !!userId,
    retry: (n, e) => n < 1 && !(e instanceof PrivateFriendsError),
  });

function presenceLine(f: Friend) {
  const p = f.presence;
  if (!p) return "";
  if (p.userPresenceType === 2) return p.lastLocation || t("In experience");
  if (p.userPresenceType === 3) return t("In Studio");
  if (p.userPresenceType === 1) return t("Online");
  return "";
}

function FriendSub({ f }: { f: Friend }) {
  const banned = useBanned(f.id);
  return <div className={`friend-sub ${banned ? "banned" : ""}`}>{banned ? t("Banned") : presenceLine(f)}</div>;
}

function FriendsRow() {
  const me = useMe();
  const { go } = useNav();
  const { play } = useUi();
  const { data, isFetching } = useFriends(me.id);
  const isLoading = !data?.length && isFetching;
  // Render in pages of 40 and add more as you near the end, so the whole list is reachable.
  const [limit, setLimit] = useState(40);
  const shown = (data ?? []).slice(0, limit);
  const onRowScroll = (e: UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollLeft + el.clientWidth > el.scrollWidth - 800 && limit < (data?.length ?? 0)) setLimit((l) => l + 40);
  };
  // Friends coming online pop in, going offline slide out, and re-sorting glides into place.
  const rowRef = useRef<HTMLDivElement>(null);
  const list = usePresence(shown, (f) => f.id);
  useFlip(rowRef, list.map((x) => `${x.key}:${x.phase}`).join(","));
  // Like the app: clicking a friend opens a small card under them (Join / Chat / View profile).
  const [pop, setPop] = useState<{ f: Friend; x: number; y: number } | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const toggle = (f: Friend, el: HTMLElement) => {
    if (pop?.f.id === f.id) return setPop(null);
    const r = el.getBoundingClientRect();
    setPop({ f, x: r.left + r.width / 2, y: r.bottom + 6 });
  };
  useEffect(() => {
    if (!pop) return;
    const close = (e: MouseEvent) => {
      const tg = e.target as HTMLElement;
      if (popRef.current?.contains(tg) || tg.closest(".friend-bubble")) return;
      setPop(null);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPop(null);
    const off = () => setPop(null);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    window.addEventListener("resize", off);
    document.querySelector(".content")?.addEventListener("scroll", off, { once: true });
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("resize", off);
    };
  }, [pop]);

  const popBanned = useBanned(pop?.f.id);
  const p = pop?.f.presence;
  const inGame = p?.userPresenceType === 2 && (p.placeId || p.rootPlaceId);
  const head = (name: string) =>
    popBanned ? t("{name}'s account is banned", { name }) : p?.userPresenceType === 2 ? t("{name} is playing", { name }) : p?.userPresenceType === 1 ? t("{name} is online", { name }) : t("{name} is offline", { name });

  return (
    <>
      <div className="friend-row hscroll" ref={rowRef} onScroll={onRowScroll}>
        <button className="friend-bubble" onClick={() => go({ name: "friends" })}>
          <div className="add-friends">
            <Icon name="person-plus" size={40} />
          </div>
          <div className="friend-name">{t("Add Friends")}</div>
        </button>
        {isLoading
          ? Array.from({ length: 12 }, (_, i) => (
              <div key={`sk${i}`} className="friend-bubble skel-bubble" style={{ animationDelay: `${i * 40}ms` }}>
                <Skel w={104} h={104} r="50%" />
                <Skel w={72} h={12} />
                <Skel w={56} h={10} />
              </div>
            ))
          : null}
        {list.map(({ item: f, phase }) => (
          <button
            key={f.id}
            data-flip={f.id}
            className={`friend-bubble ${phase} ${pop?.f.id === f.id ? "open" : ""}`}
            onClick={(e) => phase !== "exit" && toggle(f, e.currentTarget)}
          >
            <Headshot userId={f.id} size={104} presence={f.presence?.userPresenceType} />
            <div className="friend-name">{f.displayName}</div>
            <FriendSub f={f} />
          </button>
        ))}
      </div>
      {pop ? (
        <div className="presence-pop" ref={popRef} style={{ position: "fixed", left: pop.x, top: pop.y }}>
          {inGame ? (
            <div className="pop-game">
              <Thumb type="GameIcon" id={p!.universeId ?? undefined} className="square" />
              <div>
                <div className="pop-head">{head(pop.f.displayName)}</div>
                <div className="pop-title">{p!.lastLocation}</div>
              </div>
            </div>
          ) : (
            <div className="pop-head">{head(pop.f.displayName)}</div>
          )}
          {inGame ? (
            <button
              className="btn btn-primary"
              onClick={() => play(p!.placeId || p!.rootPlaceId!, p!.lastLocation || "experience", p!.gameId ?? undefined)}
            >
              {t("Join")}
            </button>
          ) : null}
          <button className="btn btn-secondary" onClick={() => go({ name: "chat", withUserId: pop.f.id })}>
            {t("Chat")}
          </button>
          <button className="link pop-link" onClick={() => go({ name: "profile", userId: pop.f.id })}>
            {t("View profile")}
          </button>
        </div>
      ) : null}
    </>
  );
}

function Shelves({ shelves }: { shelves: Shelf[] }) {
  const { go } = useNav();
  return (
    <>
      {shelves.map((s) => {
        const isContinue = /continue/i.test(s.title);
        return (
          <section key={s.id} className="shelf">
            <SectionHeader
              title={s.title}
              onMore={isContinue ? () => go({ name: "list", kind: "continue" }) : s.layout === "featured" ? () => go({ name: "home", tab: `event:${s.id}` }) : undefined}
            />
            {s.subtitle ? <p className="shelf-sub muted">{s.subtitle}</p> : null}
            {s.layout === "featured" ? (
              <FeaturedGrid games={s.games.slice(0, 4)} />
            ) : s.layout === "grid" ? (
              <GameGrid games={s.games.slice(0, 12)} />
            ) : (
              <TileRow games={s.games} />
            )}
          </section>
        );
      })}
    </>
  );
}

/** "Discover Avatars": tall full-body avatar cards (creator ✓, price) — opens the item page. */
function DiscoverAvatars() {
  const { go } = useNav();
  const q = useQuery({ queryKey: ["discoverAvatars"], queryFn: () => discoverAvatars(), staleTime: 30 * 60_000 });
  const items = q.data?.data ?? [];
  if (!items.length) return null;
  return (
    <section className="shelf">
      <SectionHeader title={t("Discover Avatars")} onMore={() => go({ name: "avatar", tab: "marketplace" })} />
      <div className="avatar-row hscroll">
        {items.slice(0, 20).map((it) => (
          <button key={`${it.itemType}${it.id}`} className="avatar-card" onClick={() => go({ name: "item", itemType: it.itemType, id: it.id })} title={it.name}>
            <div className="avatar-card-art">
              <Thumb type={it.itemType === "Bundle" ? "BundleThumbnail" : "Asset"} id={it.id} size="420x420" />
            </div>
            <div className="avatar-card-creator">
              {it.creatorName} {it.creatorHasVerifiedBadge ? <Verified size={11} /> : null}
            </div>
            <div className="avatar-card-price">
              {(it.lowestPrice ?? it.price) ? <Robux amount={(it.lowestPrice ?? it.price) as number} size={13} /> : <span>{t("Free")}</span>}
            </div>
          </button>
        ))}
      </div>
    </section>
  );
}

type HomeEvent = GameEvent & { universeId: number; placeId: number; gameName: string };

/** Live and upcoming events from the experiences on your Home: ones you play first, then campaign games. */
async function homeEvents(shelves: Shelf[]): Promise<HomeEvent[]> {
  const rank = (s: Shelf) => (/continue/i.test(s.title) ? 0 : s.layout === "featured" ? 1 : /favou?rite/i.test(s.title) ? 2 : 3);
  const seen = new Set<number>();
  const games = [...shelves]
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((sh) => sh.games.slice(0, 16))
    .filter((g) => !seen.has(g.universeId) && seen.add(g.universeId))
    .slice(0, 40);
  const lists = await Promise.all(
    games.map((g) =>
      gameEvents(g.universeId)
        .then((ev) => ev.map((e) => ({ ...e, universeId: g.universeId, placeId: g.placeId, gameName: g.name })))
        .catch(() => []),
    ),
  );
  const now = Date.now();
  const soon = now + 14 * 86_400_000;
  // Live events first (in the order above), then the ones starting soonest.
  return lists
    .flat()
    .filter((e) => Date.parse(e.start) < soon)
    .sort((a, b) => Math.max(Date.parse(a.start), now) - Math.max(Date.parse(b.start), now));
}

function useHomeEvents(shelves: Shelf[]) {
  // Roblox's own event first: this asks for up to 40 games and can use up the allowance.
  const official = usePlatformEvents();
  const ready = !official.isPending || official.failureCount > 0;
  return useQuery({ queryKey: ["homeEvents", shelves.map((s) => s.id).join()], queryFn: () => homeEvents(shelves), staleTime: 10 * 60_000, enabled: ready && shelves.length > 0 });
}

const isLive = (e: GameEvent) => Date.parse(e.start) <= Date.now();

function whenText(e: GameEvent) {
  const now = Date.now();
  const st = Date.parse(e.start);
  if (st <= now) {
    const left = Math.round((Date.parse(e.end) - now) / 3_600_000);
    if (left < 1) return t("Ending soon");
    if (left < 48) return t("Live now · {h}h left", { h: left });
    return t("Live now");
  }
  const h = Math.round((st - now) / 3_600_000);
  if (h < 1) return t("Starting soon");
  if (h < 24) return t("Starts in {h}h", { h });
  return fmtDate(new Date(st), { weekday: "short", month: "short", day: "numeric" });
}

/** One event: artwork, how long is left, and Join or Notify Me right on the card. */
function EventBanner({ e }: { e: HomeEvent }) {
  const { go } = useNav();
  const { play, toast } = useUi();
  const qc = useQueryClient();
  const art = useGameArt(e.universeId, e.imageId);
  const live = isLive(e);
  const [going, setGoing] = useState(e.rsvp === "going");
  const notify = async () => {
    const next = !going;
    setGoing(next);
    try {
      await rsvpEvent(e.id, next);
      qc.setQueriesData<HomeEvent[]>({ queryKey: ["homeEvents"] }, (old) => old?.map((x) => (x.id === e.id ? { ...x, rsvp: next ? "going" : "notGoing" } : x)));
      toast(next ? t("We'll notify you when it starts.") : t("You won't be notified."));
    } catch (err) {
      setGoing(!next);
      toast(t("Couldn't update: {error}", { error: (err as Error).message }), "error");
    }
  };
  return (
    <div className="event-banner">
      <button className="hev-hit" onClick={() => go({ name: "game", universeId: e.universeId })} aria-label={e.title} title={e.title} />
      {art ? <img className="hev-art" src={art} alt="" draggable={false} /> : null}
      <span className="hev-shade" />
      <span className="hev-text">
        <span className={`hev-when ${live ? "live" : ""}`}>{whenText(e)}</span>
        <b className="hev-title">{e.title}</b>
        <span className="hev-foot">
          <span className="small ellipsis">{e.subtitle ? `${e.gameName} · ${e.subtitle}` : e.gameName}</span>
          {live ? (
            e.placeId ? (
              <button className="btn btn-light btn-small hev-act" onClick={() => play(e.placeId, e.gameName)}>
                {t("Join Event")}
              </button>
            ) : null
          ) : (
            <button className="btn btn-secondary btn-small hev-act" onClick={() => void notify()}>
              {going ? t("✓ Notifying") : t("Notify Me")}
            </button>
          )}
        </span>
      </span>
    </div>
  );
}

function EventBanners({ shelves }: { shelves: Shelf[] }) {
  const { go } = useNav();
  const ev = useHomeEvents(shelves).data ?? [];
  if (!ev.length) return null;
  return (
    <section className="shelf">
      <SectionHeader title={t("Events")} onMore={() => go({ name: "home", tab: "events" })} />
      <div className="hev-row hscroll">
        {ev.slice(0, 8).map((e) => (
          <EventBanner key={e.id} e={e} />
        ))}
      </div>
    </section>
  );
}

/** Roblox's own event banner: background, title logo, character art and a Play button. */
function HeroBanner({ hero }: { hero: Hero }) {
  const { go } = useNav();
  const { play } = useUi();
  // 1320x440 is what Roblox asks for; useThumb falls back to nothing if it isn't ready yet.
  const bg = useThumb("Asset", hero.background, "768x432");
  const own = useGameArt(hero.background ? undefined : hero.universeId);
  const fg = useThumb("Asset", hero.foreground, "420x420");
  const logo = useThumb("Asset", hero.logo, "420x420");
  const back = bg ?? own;
  return (
    <section className="hero-banner">
      <button className="hev-hit" onClick={() => go({ name: "game", universeId: hero.universeId })} aria-label={hero.title} title={hero.title} />
      {back ? <img className="hero-bg" src={back} alt="" draggable={false} /> : null}
      <span className="hero-shade" style={hero.gradient ? { background: hero.gradient } : undefined} />
      {fg ? <img className="hero-fg" src={fg} alt="" draggable={false} /> : null}
      <div className="hero-text">
        {hero.badge ? <span className="hero-badge">{hero.badge}</span> : null}
        {logo ? <img className="hero-logo" src={logo} alt={hero.title} draggable={false} /> : <h2>{hero.title}</h2>}
        {hero.subtitle ? <p>{hero.subtitle}</p> : null}
        {hero.placeId ? (
          <button className="btn btn-light hero-play" onClick={() => play(hero.placeId, hero.name || hero.title)}>
            <Icon name="play-small" size={20} /> {hero.action || t("Play")}
          </button>
        ) : null}
      </div>
    </section>
  );
}

const Heroes = ({ heroes }: { heroes: Hero[] }) => (
  <>
    {heroes.map((h) => (
      <HeroBanner key={h.id} hero={h} />
    ))}
  </>
);

function ForYou() {
  const { go } = useNav();
  const official = usePlatformEvents().data ?? [];
  const q = useHomeShelves();
  const shelves = q.data?.shelves ?? [];
  return (
    <>
      <FriendsRow />
      {official.map((ev) => (
        <PlatformBanner key={ev.universeId} ev={ev} onOpen={() => go({ name: "home", tab: `platform:${ev.universeId}` })} />
      ))}
      {q.isLoading ? (
        <SkeletonShelves />
      ) : q.error ? (
        <ErrorState error={q.error} retry={() => q.refetch()} />
      ) : (
        <>
          <Heroes heroes={(q.data?.heroes ?? []).filter((h) => !official.some((ev) => ev.universeId === h.universeId))} />
          <Shelves shelves={shelves.filter((s) => s.layout === "featured")} />
          <EventBanners shelves={shelves} />
          <Shelves shelves={shelves.filter((s) => s.layout !== "featured").slice(0, 2)} />
          <DiscoverAvatars />
          <Shelves shelves={shelves.filter((s) => s.layout !== "featured").slice(2)} />
        </>
      )}
    </>
  );
}

/** Every event from the experiences on your Home. */
function EventsTab() {
  const q = useHomeShelves();
  const ev = useHomeEvents(q.data?.shelves ?? []);
  const live = (ev.data ?? []).filter(isLive);
  const next = (ev.data ?? []).filter((e) => !isLive(e));
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  if (q.isLoading || ev.isLoading) return <SkeletonShelves />;
  if (!live.length && !next.length) return <Empty icon="calendar-star">{t("No events right now.")}</Empty>;
  return (
    <>
      <Heroes heroes={q.data?.heroes ?? []} />
      {[
        { title: t("Happening now"), list: live },
        { title: t("Coming up"), list: next },
      ].map((g) =>
        g.list.length ? (
          <section key={g.title} className="shelf">
            <SectionHeader title={g.title} />
            <div className="hev-grid">
              {g.list.map((e) => (
                <EventBanner key={e.id} e={e} />
              ))}
            </div>
          </section>
        ) : null,
      )}
    </>
  );
}

/** A campaign's own page: its games as wide cards, and any events those games are running. */
function CampaignTab({ shelf }: { shelf: Shelf }) {
  const ev = useHomeEvents([shelf]).data ?? [];
  return (
    <>
      <section className="shelf">
        <SectionHeader title={shelf.title} />
        {shelf.subtitle ? <p className="shelf-sub muted">{shelf.subtitle}</p> : null}
        <FeaturedGrid games={shelf.games} />
      </section>
      {ev.length ? (
        <section className="shelf">
          <SectionHeader title={t("Events")} />
          <div className="hev-grid">
            {ev.map((e) => (
              <EventBanner key={e.id} e={e} />
            ))}
          </div>
        </section>
      ) : null}
    </>
  );
}

function Charts() {
  const q = useQuery({ queryKey: ["charts"], queryFn: charts, staleTime: 10 * 60_000 });
  if (q.isLoading) return <SkeletonShelves />;
  if (q.error) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  return <Shelves shelves={q.data ?? []} />;
}

function SkeletonShelves() {
  return (
    <>
      {[0, 1, 2].map((i) => (
        <section key={i} className="shelf">
          <Skel w={220} h={22} />
          <div style={{ height: 12 }} />
          <SkeletonGrid count={6} variant="tile" />
        </section>
      ))}
    </>
  );
}

export function Home({ tab = "foryou" }: { tab?: HomeTab }) {
  const { go } = useNav();
  const feed = useHomeShelves().data;
  const events = usePlatformEvents().data;
  const official = events?.find((ev) => tab === `platform:${ev.universeId}`);
  // Campaigns come and go: each one Roblox is running gets a tab, and it disappears when it ends.
  const campaigns = (feed?.shelves ?? []).filter((s) => s.layout === "featured");
  const open = campaigns.find((s) => tab === `event:${s.id}`);
  const tabs: { id: HomeTab; label: string }[] = [
    { id: "foryou", label: t("For you") },
    ...(events ?? []).map((ev) => ({ id: `platform:${ev.universeId}` as HomeTab, label: ev.name })),
    { id: "charts", label: t("Charts") },
    { id: "events", label: t("Events") },
    ...campaigns.map((s) => ({ id: `event:${s.id}` as HomeTab, label: s.title })),
  ];
  const shown: HomeTab = (tab.startsWith("event:") && !open) || (tab.startsWith("platform:") && !official) ? "foryou" : tab;
  // A new tab starts at the top.
  const page = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (!first.current) page.current?.closest(".content")?.scrollTo({ top: 0 });
    first.current = false;
  }, [shown]);
  return (
    <div className="page" ref={page}>
      <div className="tabs">
        {tabs.map((x) => (
          <button key={x.id} className={shown === x.id ? "active" : ""} onClick={() => go({ name: "home", tab: x.id })}>
            {x.label}
          </button>
        ))}
      </div>
      {official ? (
        <PlatformEventTab
          key={official.universeId}
          ev={official}
          renderEvent={(e) => <EventBanner key={e.id} e={{ ...e, universeId: official.universeId, placeId: official.placeId, gameName: official.name }} />}
        />
      ) : open ? <CampaignTab key={open.id} shelf={open} /> : shown === "events" ? <EventsTab /> : shown === "charts" ? <Charts /> : <ForYou />}
    </div>
  );
}
