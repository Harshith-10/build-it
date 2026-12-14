import { create } from "zustand";
import type { GeneratedProblemDraft } from "@/types/problem-generation";

export type BatchDifficulty = "easy" | "medium" | "hard";

export type BatchItem = {
  id: string;
  difficulty: BatchDifficulty;
  status: "pending" | "running" | "done" | "failed";
  title?: string;
  error?: string;
  problem?: GeneratedProblemDraft;
};

type GeneratedBatchState = {
  items: BatchItem[];
  setItems: (items: BatchItem[]) => void;
  updateItem: (id: string, patch: Partial<BatchItem>) => void;
  removeItem: (id: string) => void;
  clear: () => void;
};

// In-memory store: survives client-side navigation (list page -> review page -> back),
// but is cleared on a full page refresh.
export const useGeneratedBatchStore = create<GeneratedBatchState>((set) => ({
  items: [],
  setItems: (items) => set({ items }),
  updateItem: (id, patch) =>
    set((state) => ({
      items: state.items.map((item) =>
        item.id === id ? { ...item, ...patch } : item,
      ),
    })),
  removeItem: (id) =>
    set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
  clear: () => set({ items: [] }),
}));
