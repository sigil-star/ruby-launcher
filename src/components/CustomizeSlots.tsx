import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { avatarRules, setAvatarType, setBodyColors, setScales, type BodyPart, type MyAvatar, type ScaleRule, type Scales } from "../lib/api";
import { Icon, rangeFill, Thumb, type IconName } from "./ui";
import { t } from "../lib/i18n";

/** One tile in a Customize tab's slot bar, like the Roblox app's. */
export type Slot = {
  key: string;
  /** Translated at render time. */
  label: () => string;
  /** Asset types this slot shows. Empty for panels (Build, Skin). */
  types: number[];
  /** Shown while nothing is worn there (Roblox's own icon for it). */
  icon: IconName;
  panel?: "build" | "skin";
};

export const BODY_PARTS: { label: () => string; type: number }[] = [
  { label: () => t("Torso"), type: 27 },
  { label: () => t("Right Arm"), type: 28 },
  { label: () => t("Left Arm"), type: 29 },
  { label: () => t("Left Leg"), type: 30 },
  { label: () => t("Right Leg"), type: 31 },
];

export const SLOTS: Record<string, Slot[]> = {
  Body: [
    { key: "full", label: () => t("Full Body"), icon: "person-standing", types: [27, 28, 29, 30, 31] },
    { key: "hair", label: () => t("Hair"), icon: "head-female", types: [41] },
    { key: "head", label: () => t("Head"), icon: "head-blank", types: [17, 79, 18] },
    { key: "build", label: () => t("Build"), icon: "person-standing-dual-arrows-vertical", types: [], panel: "build" },
    { key: "skin", label: () => t("Skin"), icon: "head-blank", types: [], panel: "skin" },
  ],
  Clothing: [
    { key: "top", label: () => t("Top"), icon: "tshirt", types: [64, 65] },
    { key: "outer", label: () => t("Outerwear"), icon: "jacket", types: [67, 68] },
    { key: "bottom", label: () => t("Bottom"), icon: "pants", types: [66, 69, 72] },
    { key: "shoes", label: () => t("Shoes"), icon: "shoe-left", types: [70, 71] },
    { key: "shirt", label: () => t("Shirt Classic"), icon: "shirt", types: [11] },
    { key: "pants", label: () => t("Pants Classic"), icon: "pants", types: [12] },
    { key: "tshirt", label: () => t("T-Shirt Classic"), icon: "tshirt", types: [2] },
  ],
  Accessories: [
    { key: "head", label: () => t("Head"), icon: "hat-fedora", types: [8] },
    { key: "face", label: () => t("Face"), icon: "frame-face", types: [42] },
    { key: "neck", label: () => t("Neck"), icon: "necklace", types: [43] },
    { key: "back", label: () => t("Back"), icon: "butterfly-wings", types: [46] },
    { key: "waist", label: () => t("Waist"), icon: "belt", types: [47] },
    { key: "shoulder", label: () => t("Shoulder"), icon: "frame-person-torso", types: [44] },
    { key: "front", label: () => t("Front"), icon: "backpack", types: [45] },
    { key: "gear", label: () => t("Gear"), icon: "sword", types: [19] },
  ],
  Animations: [
    { key: "all", label: () => t("Full Set"), icon: "person-dancing", types: [51, 55, 53, 52, 50, 48, 54] },
    { key: "idle", label: () => t("Idle"), icon: "person-standing", types: [51] },
    { key: "walk", label: () => t("Walk"), icon: "person-walking", types: [55] },
    { key: "run", label: () => t("Run"), icon: "person-running", types: [53] },
    { key: "jump", label: () => t("Jump"), icon: "person-jumping", types: [52] },
    { key: "fall", label: () => t("Fall"), icon: "person-falling", types: [50] },
    { key: "climb", label: () => t("Climb"), icon: "person-climbing", types: [48] },
    { key: "swim", label: () => t("Swim"), icon: "person-swimming", types: [54] },
    { key: "spawn", label: () => t("Spawn Effect"), icon: "person-teleport", types: [97] },
  ],
};

/** Makeup filters under the layer tiles. */
export const MAKEUP_FILTERS: { label: () => string; icon: IconName; types: number[] }[] = [
  { label: () => t("All"), icon: "two-makeup-brushes", types: [88, 89, 90, 76, 77] },
  { label: () => t("Eyes"), icon: "eye-with-eyeliner", types: [90] },
  { label: () => t("Lips"), icon: "lips", types: [89] },
  { label: () => t("Face"), icon: "head-blush", types: [88] },
  { label: () => t("Eyelashes"), icon: "eyelashes", types: [77] },
  { label: () => t("Eyebrows"), icon: "eyebrows", types: [76] },
];
export const MAKEUP_LAYER_TYPES = [88, 89, 90];

/** The row of slot tiles: each shows what's worn there, or a plus when it's empty. */
export function SlotBar({
  slots,
  active,
  onPick,
  wornOf,
  onClear,
}: {
  slots: Slot[];
  active: string;
  onPick: (key: string) => void;
  wornOf: (types: number[]) => number | undefined;
  onClear?: () => void;
}) {
  return (
    <div className="slot-bar hscroll">
      {slots.map((s) => {
        const worn = s.types.length ? wornOf(s.types) : undefined;
        return (
          <button key={s.key} className={`slot-tile ${active === s.key ? "on" : ""}`} onClick={() => onPick(s.key)}>
            <span className="slot-art">
              {worn ? (
                <Thumb type="Asset" id={worn} className="square" />
              ) : s.panel === "skin" ? (
                <span className="slot-skin" />
              ) : (
                <Icon name={s.icon} size={30} />
              )}
            </span>
            <span className="slot-label">{s.label()}</span>
          </button>
        );
      })}
      {onClear ? (
        <button className="slot-tile" onClick={onClear} title={t("Take off everything in this tab")}>
          <span className="slot-art">
            <Icon name="arrow-spin-clockwise" size={22} />
          </span>
          <span className="slot-label">{t("Clear")}</span>
        </button>
      ) : null}
    </div>
  );
}

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/**
 * A pad you drag a dot around in, like the Roblox app's body shape controls.
 * Values are 0-1; in the triangle the bottom edge is widest and the top is a single point.
 */
function ShapePad({
  x,
  y,
  triangle,
  label,
  corners,
  disabled,
  onChange,
  onDone,
}: {
  x: number;
  y: number;
  triangle?: boolean;
  label: string;
  corners: { top?: string; bottom?: string; left?: string; right?: string };
  disabled?: boolean;
  onChange: (x: number, y: number) => void;
  onDone: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const pick = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const py = clamp01((e.clientY - r.top) / r.height);
    let px = clamp01((e.clientX - r.left) / r.width);
    // In the triangle a row is only as wide as its height allows, so spread it back out to 0-1.
    if (triangle) px = py < 0.02 ? x : clamp01((px - (1 - py) / 2) / py);
    onChange(px, py);
  };
  const keys = (e: KeyboardEvent) => {
    const d = { ArrowLeft: [-0.05, 0], ArrowRight: [0.05, 0], ArrowUp: [0, -0.05], ArrowDown: [0, 0.05] }[e.key];
    if (!d) return;
    e.preventDefault();
    onChange(clamp01(x + d[0]), clamp01(y + d[1]));
  };
  const left = triangle ? (1 - y) / 2 + x * y : x;
  return (
    <div className={`shape-pad-wrap ${disabled ? "disabled" : ""}`}>
      <span className="tiny muted">{corners.top ?? ""}</span>
      <div className="shape-pad-row">
        {corners.left ? <span className="tiny muted">{corners.left}</span> : null}
        <div
          ref={box}
          className={`shape-pad ${triangle ? "tri" : ""}`}
          role="application"
          aria-label={label}
          aria-disabled={disabled}
          tabIndex={disabled ? -1 : 0}
          onKeyDown={disabled ? undefined : keys}
          onKeyUp={disabled ? undefined : (e) => e.key.startsWith("Arrow") && onDone()}
          onPointerDown={(e) => {
            if (disabled) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            pick(e);
          }}
          onPointerMove={(e) => !disabled && e.currentTarget.hasPointerCapture(e.pointerId) && pick(e)}
          onPointerUp={() => !disabled && onDone()}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            {triangle ? <path d="M50 0 100 100H0Z" /> : <path d="M0 0H100V100H0Z" />}
          </svg>
          <span className="shape-dot" style={{ left: `${left * 100}%`, top: `${y * 100}%` }} />
        </div>
        {corners.right ? <span className="tiny muted">{corners.right}</span> : null}
      </div>
      <span className="shape-foot tiny muted">{triangle ? corners.bottom?.split("|").map((c) => <span key={c}>{c}</span>) : (corners.bottom ?? "")}</span>
    </div>
  );
}

/** Body shape, head size and R6/R15. The avatar follows as you drag; it's saved when you let go. */
export function BuildPanel({
  avatar,
  onLive,
  onSaved,
  onError,
}: {
  avatar: MyAvatar | undefined;
  onLive?: (s: Scales | null) => void;
  onSaved: () => void;
  onError: (e: unknown) => void;
}) {
  const rules = useQuery({ queryKey: ["avatarRules"], queryFn: avatarRules, staleTime: 60 * 60_000 });
  const [scales, setLocal] = useState<Scales | null>(null);
  const latest = useRef<Scales | null>(null);
  useEffect(() => {
    if (!avatar?.scales) return;
    const next = { height: 1, width: 1, head: 1, depth: 1, proportion: 0, bodyType: 0, ...avatar.scales } as Scales;
    latest.current = next;
    setLocal(next);
  }, [avatar?.scales]);
  const change = (p: Partial<Scales>) => {
    if (!latest.current) return;
    const next = { ...latest.current, ...p };
    latest.current = next;
    setLocal(next);
    onLive?.(next);
  };
  const save = async () => {
    if (!latest.current) return;
    try {
      await setScales(latest.current);
      onSaved();
    } catch (e) {
      onLive?.(null);
      onError(e);
    }
  };
  const r15 = avatar?.playerAvatarType !== "R6";
  const rule = (k: keyof Scales): ScaleRule => rules.data?.scales[k] ?? { min: 0, max: 1, increment: 0.01 };
  const to01 = (k: keyof Scales, v: number) => clamp01((v - rule(k).min) / (rule(k).max - rule(k).min || 1));
  const from01 = (k: keyof Scales, v: number) => {
    const step = rule(k).increment || 0.01;
    return Number((Math.round((rule(k).min + v * (rule(k).max - rule(k).min)) / step) * step).toFixed(3));
  };
  return (
    <div className="build-panel">
      {scales ? (
        <>
          <div className="shape-pads">
            <ShapePad
              triangle
              label={t("Body Type")}
              x={to01("proportion", scales.proportion)}
              y={to01("bodyType", scales.bodyType)}
              corners={{ top: t("Blocky"), bottom: `${t("Realistic")}|${t("Slender")}` }}
              disabled={!r15}
              onChange={(x, y) => change({ proportion: from01("proportion", x), bodyType: from01("bodyType", y) })}
              onDone={() => void save()}
            />
            <ShapePad
              label={`${t("Height")} / ${t("Width")}`}
              x={to01("width", scales.width)}
              y={1 - to01("height", scales.height)}
              corners={{ top: t("Tall"), bottom: t("Short"), left: t("Narrow"), right: t("Wide") }}
              disabled={!r15}
              onChange={(x, y) => {
                const width = from01("width", x);
                // Roblox ties depth to width.
                change({ width, depth: Number((0.5 + width / 2).toFixed(3)), height: from01("height", 1 - y) });
              }}
              onDone={() => void save()}
            />
          </div>
          <label className={`build-row ${r15 ? "" : "disabled"}`}>
            <span className="build-label">{t("Head Size")}</span>
            <input
              type="range"
              min={rule("head").min}
              max={rule("head").max}
              step={rule("head").increment || 0.01}
              value={scales.head}
              style={rangeFill(scales.head, rule("head").min, rule("head").max)}
              disabled={!r15}
              onChange={(e) => change({ head: Number(e.target.value) })}
              onPointerUp={() => void save()}
              onKeyUp={() => void save()}
            />
          </label>
        </>
      ) : null}
      {!r15 ? <p className="muted small">{t("Body scales only apply to R15 avatars.")}</p> : null}
      <div className="build-row">
        <span className="build-label">R6/R15</span>
        <div className="segmented small">
          {(["R6", "R15"] as const).map((rig) => (
            <button
              key={rig}
              className={(avatar?.playerAvatarType ?? "R15") === rig ? "active" : ""}
              onClick={async () => {
                try {
                  await setAvatarType(rig);
                  onSaved();
                } catch (e) {
                  onError(e);
                }
              }}
            >
              {rig}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const PARTS: { key: BodyPart | "all"; label: () => string }[] = [
  { key: "all", label: () => t("All") },
  { key: "head", label: () => t("Head") },
  { key: "torso", label: () => t("Torso") },
  { key: "leftArm", label: () => t("Left Arm") },
  { key: "rightArm", label: () => t("Right Arm") },
  { key: "leftLeg", label: () => t("Left Leg") },
  { key: "rightLeg", label: () => t("Right Leg") },
];
const ALL_PARTS: BodyPart[] = ["head", "torso", "leftArm", "rightArm", "leftLeg", "rightLeg"];

/** Skin colours: Roblox's palette, per body part, plus any colour in Advanced. */
export function SkinPanel({ avatar, onSaved, onError }: { avatar: MyAvatar | undefined; onSaved: () => void; onError: (e: unknown) => void }) {
  const rules = useQuery({ queryKey: ["avatarRules"], queryFn: avatarRules, staleTime: 60 * 60_000 });
  const [advanced, setAdvanced] = useState(false);
  const [part, setPart] = useState<BodyPart | "all">("all");
  const [picking, setPicking] = useState<string | null>(null);
  const current = (p: BodyPart) => (avatar?.bodyColor3s?.[`${p}Color3`] ?? "").replace("#", "").toUpperCase();
  const shown = part === "all" ? current("torso") : current(part);
  const apply = async (hex: string) => {
    const parts = part === "all" ? ALL_PARTS : [part];
    try {
      await setBodyColors(Object.fromEntries(parts.map((p) => [p, hex])));
      onSaved();
    } catch (e) {
      onError(e);
    }
  };
  const palette = (advanced ? rules.data?.all : rules.data?.basic) ?? [];
  return (
    <div className={`skin-panel ${advanced ? "advanced" : ""}`}>
      {advanced ? (
        <div className="skin-parts" role="radiogroup" aria-label={t("Body part")}>
          {PARTS.map((p) => (
            <label key={p.key} className="radio-row">
              <input type="radio" name="skin-part" checked={part === p.key} onChange={() => setPart(p.key)} />
              {p.label()}
            </label>
          ))}
        </div>
      ) : null}
      <div className="skin-main">
        <div className="skin-swatches">
          {palette.map((c) => {
            const hex = c.hexColor.replace("#", "").toUpperCase();
            const on = hex === shown;
            return (
              <button key={c.hexColor + c.name} className={`skin-swatch ${on ? "on" : ""}`} style={{ background: c.hexColor }} title={c.name} onClick={() => void apply(hex)}>
                {on ? <Icon name="check" size={16} /> : null}
              </button>
            );
          })}
        </div>
        <div className="skin-foot">
          <label className="skin-custom" title={t("Any colour")}>
            <input
              type="color"
              value={picking ?? `#${shown || "A3A2A5"}`}
              onChange={(e) => setPicking(e.target.value)}
              onBlur={() => {
                if (picking) void apply(picking.slice(1).toUpperCase());
                setPicking(null);
              }}
            />
            <span className="small">{t("Custom colour")}</span>
          </label>
          <button className="link small" onClick={() => (setAdvanced((v) => !v), setPart("all"))}>
            {advanced ? t("Standard") : t("Advanced")}
          </button>
        </div>
      </div>
    </div>
  );
}
