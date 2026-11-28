"use client";
import { useSyncExternalStore } from "react";
import { getPlayer, type PlayerState } from "@/lib/tts/player";

const SERVER: PlayerState = {
  item: null,
  doc: null,
  index: 0,
  status: "idle",
  mode: null,
  made: null,
  progress: null,
  message: null,
  error: null,
  speed: 1,
  queue: [],
  editing: false,
  resumedFrom: null,
  voiceLabel: "",
};

/** The read-aloud player's state (re-renders when it changes). */
export function useReadAloud() {
  const p = getPlayer();
  const state = useSyncExternalStore(p.subscribe, p.getState, () => SERVER);
  return { state, player: p };
}

/** True while this note is being read (its page shows the locked reader instead of the editor). */
export function useIsReading(noteId: string) {
  const { state, player } = useReadAloud();
  void state;
  return player.isReading(noteId);
}
