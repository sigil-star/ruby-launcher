import { useEffect, useState } from "react";
import { useNav, useUi } from "../app/store";
import { t } from "../lib/i18n";
import { useCollected, useEventPartners, useEventRewards, type EventPartner, type PlatformEvent } from "../lib/platformEvent";
import { useGameArt } from "../lib/thumbs";
import { Icon, SectionHeader, Skel, SkeletonGrid, Thumb } from "./ui";

function span(ms: number) {
  const m = Math.max(1, Math.round(ms / 60_000));
  const h = Math.floor(m / 60);
  return h >= 24 ? t("{d}d {h}h", { d: Math.floor(h / 24), h: h % 24 }) : t("{h}h {m}m", { h, m: m % 60 });
}

/** The next thing on the event's schedule, counting down. */
function useNextBeat(ev: PlatformEvent) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const next = ev.schedule.find((e) => Date.parse(e.end) > now);
  if (!next) return null;
  const wait = Date.parse(next.start) - now;
  return wait <= 0 ? { live: true, text: t("{title} is live now", { title: next.title }) } : { live: false, text: t("{title} in {time}", { title: next.title, time: span(wait) }) };
}

/** Banner for the event Roblox is running. On Home it opens the event's tab. */
export function PlatformBanner({ ev, onOpen }: { ev: PlatformEvent; onOpen?: () => void }) {
  const { go } = useNav();
  const { play } = useUi();
  const art = useGameArt(ev.universeId);
  const beat = useNextBeat(ev);
  const rewards = useEventRewards(ev.universeId).data ?? [];
  const have = useCollected(rewards).data;
  return (
    <section className="hero-banner platform-banner">
      <button className="hev-hit" onClick={onOpen ?? (() => go({ name: "game", universeId: ev.universeId }))} aria-label={ev.name} title={ev.name} />
      {art ? <img className="hero-bg" src={art} alt="" draggable={false} /> : null}
      <span className="hero-shade" />
      <div className="hero-text">
        {beat ? <span className={`hero-badge ${beat.live ? "live" : ""}`}>{beat.text}</span> : null}
        <h2>{ev.name}</h2>
        {have && rewards.length ? <p>{t("{n} of {total} collected", { n: have.size, total: rewards.length })}</p> : null}
        <button className="btn btn-light hero-play" onClick={() => play(ev.placeId, ev.name)}>
          <Icon name="play-small" size={20} /> {t("Play")}
        </button>
      </div>
    </section>
  );
}

function PartnerCard({ game, got }: { game: EventPartner; got: boolean }) {
  const { go } = useNav();
  const { play } = useUi();
  const art = useGameArt(game.universeId);
  // The avatar item you get, or the game's own badge for the event.
  const prize = game.reward ?? game.task;
  return (
    <div className={`partner-card ${got ? "got" : ""}`}>
      <button className="hev-hit" onClick={() => go({ name: "game", universeId: game.universeId })} aria-label={game.name} title={game.name} />
      <div className="thumb wide">{art ? <img src={art} alt="" draggable={false} loading="lazy" /> : null}</div>
      <div className="partner-body">
        {prize ? <Thumb type="BadgeIcon" id={prize.id} className="square partner-reward" /> : null}
        <div className="partner-text" title={game.task?.description || undefined}>
          <b className="ellipsis">{game.reward?.name ?? game.name}</b>
          <span className="small muted ellipsis">{game.reward ? game.name : game.task?.description || game.task?.name}</span>
        </div>
        {got ? (
          <span className="partner-got" title={t("Collected")}>
            <Icon name="check" size={18} />
          </span>
        ) : (
          <button className="btn btn-secondary btn-small partner-play" onClick={() => play(game.placeId, game.name)}>
            {t("Play")}
          </button>
        )}
      </div>
    </div>
  );
}

/** The event's own tab: schedule, the games taking part and every reward, with what you have. */
export function PlatformEventTab({ ev, renderEvent }: { ev: PlatformEvent; renderEvent: (e: PlatformEvent["schedule"][number]) => React.ReactNode }) {
  const rq = useEventRewards(ev.universeId);
  const rewards = rq.data ?? [];
  const have = useCollected(rewards).data ?? new Set<number>();
  // If rewards can't be read, the games still show.
  const pq = useEventPartners(ev, rq.isError ? [] : rq.data);
  const partners = pq.data ?? [];
  const done = useCollected(partners.flatMap((p) => (p.task ? [p.task] : []))).data;
  const got = (p: EventPartner) => (p.reward ? have.has(p.reward.id) : !!p.task && !!done?.has(p.task.id));
  const fromGames = new Set(partners.map((p) => p.reward?.id));
  const hubOnly = rewards.filter((r) => !fromGames.has(r.id));
  return (
    <>
      <PlatformBanner ev={ev} />
      {ev.schedule.length ? (
        <section className="shelf">
          <SectionHeader title={t("Schedule")} />
          <div className="hev-grid">{ev.schedule.map(renderEvent)}</div>
        </section>
      ) : null}
      {pq.isLoading || rq.isLoading ? (
        <section className="shelf">
          <Skel w={220} h={22} />
          <div style={{ height: 12 }} />
          <SkeletonGrid count={6} variant="tile" />
        </section>
      ) : null}
      {partners.length ? (
        <section className="shelf">
          <SectionHeader title={t("Featured games")} />
          <div className="partner-grid">
            {[...partners]
              .sort((a, b) => Number(got(a)) - Number(got(b)))
              .map((g) => (
                <PartnerCard key={g.universeId} game={g} got={got(g)} />
              ))}
          </div>
        </section>
      ) : null}
      {hubOnly.length && !pq.isLoading ? (
        <section className="shelf">
          <SectionHeader title={t("Rewards")} />
          <div className="reward-grid">
            {hubOnly.map((r) => (
              <div key={r.id} className={`reward ${have.has(r.id) ? "got" : ""}`} title={have.has(r.id) ? `${r.name} · ${t("Collected")}` : r.name}>
                <Thumb type="BadgeIcon" id={r.id} className="square" />
                {have.has(r.id) ? (
                  <span className="partner-got">
                    <Icon name="check" size={16} />
                  </span>
                ) : null}
                <span className="small ellipsis">{r.name}</span>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {ev.description ? (
        <section className="shelf">
          <SectionHeader title={t("How it works")} />
          <p className="event-about">{ev.description}</p>
        </section>
      ) : null}
    </>
  );
}
