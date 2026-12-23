import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { avatarRules, metaOf, saveAdjustments, type AdjustBounds, type AdjustKind, type AssetMeta, type MyAvatar, type WornAsset } from "../lib/api";
import { t } from "../lib/i18n";
import type { LiveLook, Shot } from "./AvatarRig";
import { BuildPanel, SkinPanel } from "./CustomizeSlots";
import { Icon, rangeFill, Spinner, Thumb, type IconName } from "./ui";

type Tool = "accessories" | "body" | "clothing" | "makeup" | "skin";
const TOOLS: { id: Tool; icon: IconName; label: () => string }[] = [
  { id: "accessories", icon: "hat-fedora", label: () => t("Accessory Adjustment") },
  { id: "body", icon: "person-standing-dual-arrows-vertical", label: () => t("Body Shape") },
  { id: "clothing", icon: "clothes-hanger", label: () => t("Clothing Layering") },
  { id: "makeup", icon: "compact-makeup-brush", label: () => t("Makeup Layering") },
  { id: "skin", icon: "head-blank", label: () => t("Skin Color") },
];

const KINDS: { id: AdjustKind; icon: IconName; label: () => string }[] = [
  { id: "position", icon: "arrows-small-directional", label: () => t("Move") },
  { id: "rotation", icon: "cube-arrow-rotate-right", label: () => t("Rotate") },
  { id: "scale", icon: "square-dual-arrows-to-corner", label: () => t("Scale") },
];
const AXES = ["X", "Y", "Z"] as const;
const DEFAULTS: Required<Pick<AssetMeta, AdjustKind>> = {
  position: { X: 0, Y: 0, Z: 0 },
  rotation: { X: 0, Y: 0, Z: 0 },
  scale: { X: 1, Y: 1, Z: 1 },
};
/** Where the camera goes for each accessory type. */
const ACCESSORY_SHOT: Record<number, Shot> = { 8: "head", 42: "face", 43: "upper", 44: "upper", 45: "upper", 46: "back" };

type PanelProps = {
  avatar: MyAvatar;
  onLive: (l: LiveLook) => void;
  onShot: (s: Shot) => void;
  onSaved: () => Promise<void> | void;
  onError: (e: unknown) => void;
};

function ApplyRow({ changed, busy, onReset, onApply }: { changed: boolean; busy: boolean; onReset: () => void; onApply: () => void }) {
  return (
    <div className="adjust-foot">
      <button className="btn btn-secondary" onClick={onReset} disabled={busy}>
        {t("Reset")}
      </button>
      <button className="btn btn-primary" onClick={onApply} disabled={busy || !changed}>
        {busy ? <Spinner size={18} /> : t("Apply")}
      </button>
    </div>
  );
}

/** Shared by the panels with an Apply button: a draft shown on the avatar, saved on Apply. */
function useDraft({ onLive, onSaved, onError }: PanelProps) {
  const [draft, setDraft] = useState<Record<number, AssetMeta>>({});
  const [busy, setBusy] = useState(false);
  const update = (next: Record<number, AssetMeta>) => {
    setDraft(next);
    onLive(Object.keys(next).length ? { meta: next } : null);
  };
  const apply = async () => {
    setBusy(true);
    try {
      await saveAdjustments(draft);
      await onSaved();
      update({});
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  return { draft, update, apply, busy };
}

/** Move, turn and resize what you're wearing, within the limits Roblox sets for each type. */
function AccessoryPanel(p: PanelProps & { bounds: Record<number, AdjustBounds> }) {
  const { draft, update, apply, busy } = useDraft(p);
  const list = p.avatar.assets.filter((a) => p.bounds[a.assetType.id]);
  const [pick, setPick] = useState<number | null>(null);
  const [kind, setKind] = useState<AdjustKind>("position");
  const item = list.find((a) => a.id === pick) ?? list[0];
  const type = item?.assetType.id;
  const { onShot } = p;
  useEffect(() => onShot(type ? (ACCESSORY_SHOT[type] ?? "upper") : "body"), [type, onShot]);
  if (!item) return <p className="muted adjust-empty">{t("You aren't wearing any accessories that can be adjusted.")}</p>;

  const meta = draft[item.id] ?? item.meta ?? {};
  const range = p.bounds[item.assetType.id][kind];
  const values = meta[kind] ?? DEFAULTS[kind];
  const set = (v: { X: number; Y: number; Z: number }) =>
    update({
      ...draft,
      [item.id]: { ...meta, position: meta.position ?? DEFAULTS.position, rotation: meta.rotation ?? DEFAULTS.rotation, scale: meta.scale ?? DEFAULTS.scale, [kind]: v, version: 1 },
    });
  const slider = (axis: (typeof AXES)[number], name: string, all: boolean) => (
    <label key={name} className={`axis axis-${all ? "all" : axis.toLowerCase()}`}>
      <b>{name}</b>
      <input
        type="range"
        min={range.min[axis]}
        max={range.max[axis]}
        step={kind === "rotation" ? 1 : 0.01}
        value={values[axis]}
        style={rangeFill(values[axis], range.min[axis], range.max[axis])}
        onChange={(e) => {
          const n = Number(e.target.value);
          set(all ? { X: n, Y: n, Z: n } : { ...values, [axis]: n });
        }}
        aria-label={name}
      />
      <span className="axis-value">{kind === "rotation" ? `${Math.round(values[axis])}°` : kind === "scale" ? `${Math.round(values[axis] * 100)}%` : values[axis].toFixed(2)}</span>
    </label>
  );
  return (
    <>
      <div className="adjust-items hscroll">
        {list.map((a) => (
          <button key={a.id} className={`adjust-item ${a.id === item.id ? "on" : ""}`} onClick={() => setPick(a.id)} title={a.name} aria-label={a.name}>
            <Thumb type="Asset" id={a.id} className="square" />
          </button>
        ))}
      </div>
      <div className="segmented adjust-kinds">
        {KINDS.map((k) => (
          <button key={k.id} className={kind === k.id ? "active" : ""} onClick={() => setKind(k.id)}>
            <Icon name={k.icon} size={18} /> {k.label()}
          </button>
        ))}
      </div>
      <div className="axes">{kind === "scale" ? slider("X", t("Scale"), true) : AXES.map((a) => slider(a, a, false))}</div>
      <ApplyRow
        changed={Object.keys(draft).length > 0}
        busy={busy}
        onApply={() => void apply()}
        onReset={() => update({ ...draft, [item.id]: { ...meta, ...DEFAULTS, version: 1 } })}
      />
    </>
  );
}

const CLOTHING_LAYERS = [64, 65, 66, 67, 68, 69, 72];
const MAKEUP_LAYERS = [88, 89, 90];

/** Which piece sits on top of which. The top of the list is the outermost layer. */
function LayerPanel(p: PanelProps & { types: number[]; shot: Shot; empty: string; note?: string }) {
  const { draft, update, apply, busy } = useDraft(p);
  const { onShot, shot } = p;
  useEffect(() => onShot(shot), [onShot, shot]);
  const worn = p.avatar.assets.filter((a) => p.types.includes(a.assetType.id));
  if (!worn.length) return <p className="muted adjust-empty">{p.empty}</p>;
  const orderOf = (a: WornAsset) => draft[a.id]?.order ?? metaOf(a.assetType.id, a.meta)?.order ?? 0;
  const list = worn.map((a, i) => ({ a, i })).sort((x, y) => orderOf(y.a) - orderOf(x.a) || y.i - x.i).map((x) => x.a);
  const move = (from: number, to: number) => {
    const next = [...list];
    next.splice(to, 0, next.splice(from, 1)[0]);
    // Reuse the numbers already in play, so these stay where they were around hair and shoes.
    const orders = worn.map(orderOf).sort((x, y) => x - y);
    for (let i = 1; i < orders.length; i++) orders[i] = Math.max(orders[i], orders[i - 1] + 1);
    // Every layer gets an explicit number: Roblox picks its own for any that are left out.
    const changes = Object.fromEntries([...next].reverse().map((a, i) => [a.id, { ...(metaOf(a.assetType.id, a.meta) ?? {}), order: orders[i], version: 1 }]));
    const back = [...next].reverse().every((a, i) => (metaOf(a.assetType.id, a.meta)?.order ?? 0) === orders[i]);
    update(back ? {} : changes);
  };
  return (
    <>
      <div className="layer-list">
        {list.map((a, i) => (
          <div key={a.id} className="layer-row">
            <Thumb type="Asset" id={a.id} className="square" />
            <span className="ellipsis">{a.name}</span>
            <button className="icon-btn" disabled={i === 0 || busy} onClick={() => move(i, i - 1)} aria-label={t("Move up")} title={t("Move up")}>
              <Icon name="arrow-small-up" size={20} />
            </button>
            <button className="icon-btn" disabled={i === list.length - 1 || busy} onClick={() => move(i, i + 1)} aria-label={t("Move down")} title={t("Move down")}>
              <Icon name="arrow-small-down" size={20} />
            </button>
          </div>
        ))}
      </div>
      {p.note ? <p className="muted small">{p.note}</p> : null}
      <ApplyRow changed={Object.keys(draft).length > 0} busy={busy} onApply={() => void apply()} onReset={() => update({})} />
    </>
  );
}

/** The adjust menu over the avatar preview: accessories, body shape, layering and skin. */
export function AvatarAdjust({ onClose, ...p }: Omit<PanelProps, "avatar"> & { avatar: MyAvatar | undefined; onClose: () => void }) {
  const [tool, setTool] = useState<Tool>("accessories");
  const rules = useQuery({ queryKey: ["avatarRules"], queryFn: avatarRules, staleTime: 60 * 60_000 });
  const { onLive, onShot } = p;
  useEffect(() => {
    onLive(null);
    if (tool === "body" || tool === "skin") onShot("fit");
  }, [tool, onLive, onShot]);
  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  if (!p.avatar) return null;
  const props = { ...p, avatar: p.avatar };
  const skin = `#${(p.avatar.bodyColor3s?.headColor3 ?? "A3A2A5").replace("#", "")}`;
  return (
    <div className="adjust">
      <div className="adjust-head">
        <button className="icon-btn" onClick={onClose} aria-label={t("Back")} title={t("Back")}>
          <Icon name="arrow-large-left" size={22} />
        </button>
        <b>{TOOLS.find((x) => x.id === tool)!.label()}</b>
      </div>
      <div className="adjust-rail" role="tablist">
        {TOOLS.map((x) => (
          <button key={x.id} role="tab" aria-selected={tool === x.id} className={tool === x.id ? "on" : ""} onClick={() => setTool(x.id)} aria-label={x.label()} title={x.label()}>
            {x.id === "skin" ? <span className="adjust-skin" style={{ background: skin }} /> : <Icon name={x.icon} size={24} />}
          </button>
        ))}
      </div>
      <div className="adjust-panel">
        {rules.isLoading ? (
          <Spinner size={24} />
        ) : tool === "accessories" ? (
          <AccessoryPanel key="a" {...props} bounds={rules.data?.adjust ?? {}} />
        ) : tool === "body" ? (
          <BuildPanel avatar={p.avatar} onLive={(s) => onLive(s ? { scales: s } : null)} onSaved={() => void p.onSaved()} onError={p.onError} />
        ) : tool === "clothing" ? (
          <LayerPanel key="c" {...props} types={CLOTHING_LAYERS} shot="fit" empty={t("You aren't wearing any 3D clothing. Put some on to change its layers.")} note={t("Classic shirts and pants always sit underneath.")} />
        ) : tool === "makeup" ? (
          <LayerPanel key="m" {...props} types={MAKEUP_LAYERS} shot="face" empty={t("You aren't wearing any makeup. Put some on to change its layers.")} />
        ) : (
          <SkinPanel avatar={p.avatar} onSaved={() => void p.onSaved()} onError={p.onError} />
        )}
      </div>
    </div>
  );
}
