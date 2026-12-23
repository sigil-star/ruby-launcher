import { useEffect, useRef, useState } from "react";
import type { MyAvatar } from "./api";

/** What undo restores: rig, body, colours and worn items (not emotes or backgrounds). */
const signature = (a: MyAvatar) =>
  JSON.stringify([a.playerAvatarType, a.scales, a.bodyColor3s, [...a.assets].sort((x, y) => x.id - y.id).map((x) => [x.id, x.meta ?? null])]);

/** Undo and redo for avatar changes: every new look is remembered while this page is open. */
export function useAvatarHistory(avatar: MyAvatar | undefined, apply: (look: MyAvatar) => Promise<void>) {
  const last = useRef<MyAvatar | null>(null);
  const moving = useRef(false);
  const [past, setPast] = useState<MyAvatar[]>([]);
  const [future, setFuture] = useState<MyAvatar[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!avatar) return;
    const prev = last.current;
    last.current = avatar;
    if (!prev || moving.current || signature(prev) === signature(avatar)) return;
    setPast((p) => [...p.slice(-29), prev]);
    setFuture([]);
  }, [avatar]);

  const move = async (from: MyAvatar[], back: boolean) => {
    const target = from[from.length - 1];
    const here = last.current;
    if (!target || !here || moving.current) return;
    moving.current = true;
    setBusy(true);
    try {
      await apply(target);
      last.current = target;
      (back ? setPast : setFuture)((l) => l.slice(0, -1));
      (back ? setFuture : setPast)((l) => [...l, here]);
    } finally {
      moving.current = false;
      setBusy(false);
    }
  };
  return {
    busy,
    canUndo: past.length > 0,
    canRedo: future.length > 0,
    undo: () => move(past, true),
    redo: () => move(future, false),
  };
}
