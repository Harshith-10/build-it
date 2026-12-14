"use client";

import { CheckCircle2, Circle, Loader2, Sparkles, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  generateProblemFromIdea,
  generateSingleProblem,
} from "@/actions/admin/problem-generation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  type BatchDifficulty,
  type BatchItem,
  useGeneratedBatchStore,
} from "./use-generated-batch-store";
import { useProblemStore } from "./use-problem-store";

const TOPICS = [
  "array",
  "string",
  "dp",
  "graph",
  "tree",
  "greedy",
  "stack",
  "hashing",
  "math",
  "binary search",
] as const;

const DIFFICULTIES: BatchDifficulty[] = ["easy", "medium", "hard"];
const MAX_TOTAL = 10;

type Mode = "idea" | "batch";

export function GenerateProblemDialog() {
  const router = useRouter();
  const setGeneratedDraft = useProblemStore((state) => state.setGeneratedDraft);

  const items = useGeneratedBatchStore((state) => state.items);
  const setItems = useGeneratedBatchStore((state) => state.setItems);
  const updateItem = useGeneratedBatchStore((state) => state.updateItem);
  const removeItem = useGeneratedBatchStore((state) => state.removeItem);
  const clearItems = useGeneratedBatchStore((state) => state.clear);

  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("batch");
  const [idea, setIdea] = useState("");
  const [topic, setTopic] = useState<(typeof TOPICS)[number]>("array");
  const [counts, setCounts] = useState<Record<BatchDifficulty, number>>({
    easy: 1,
    medium: 1,
    hard: 0,
  });
  const [isGenerating, setIsGenerating] = useState(false);
  const cancelRef = useRef(false);

  const total = counts.easy + counts.medium + counts.hard;

  const reviewDraft = (item: BatchItem) => {
    if (!item.problem) return;
    setGeneratedDraft(item.problem);
    removeItem(item.id);
    setOpen(false);
    router.push("/admin/problems/new?generated=1");
  };

  /* ------------------------------ Idea mode ------------------------------ */

  const handleGenerateFromIdea = async () => {
    const trimmedIdea = idea.trim();
    if (!trimmedIdea) {
      toast.error("Please enter a problem idea before generating.");
      return;
    }

    setIsGenerating(true);
    try {
      const result = await generateProblemFromIdea(trimmedIdea);
      if (!result.success) {
        toast.error(result.error);
        return;
      }

      setGeneratedDraft(result.problem);
      setOpen(false);
      setIdea("");
      toast.success("Problem generated. Review and save it on the next page.");
      router.push("/admin/problems/new?generated=1");
    } catch {
      toast.error("Failed to generate problem. Please try again.");
    } finally {
      setIsGenerating(false);
    }
  };

  /* ------------------------------ Batch mode ----------------------------- */

  const handleGenerateBatch = async () => {
    if (total === 0) {
      toast.error("Choose at least one problem to generate.");
      return;
    }
    if (total > MAX_TOTAL) {
      toast.error(`Generate at most ${MAX_TOTAL} problems at a time.`);
      return;
    }

    // Build the queue: easy first, then medium, then hard
    const queue: BatchItem[] = DIFFICULTIES.flatMap((difficulty) =>
      Array.from({ length: counts[difficulty] }, (_, i) => ({
        id: `${difficulty}-${i}-${Date.now()}`,
        difficulty,
        status: "pending" as const,
      })),
    );

    cancelRef.current = false;
    setItems(queue);
    setIsGenerating(true);

    const doneTitles: string[] = [];
    let successCount = 0;

    try {
      for (const item of queue) {
        if (cancelRef.current) break;

        updateItem(item.id, { status: "running" });

        try {
          // One request per problem: avoids serverless timeouts, gives live progress
          const result = await generateSingleProblem({
            topic,
            difficulty: item.difficulty,
            avoidTitles: doneTitles,
          });

          if (result.success) {
            doneTitles.push(result.problem.title);
            successCount += 1;
            updateItem(item.id, {
              status: "done",
              title: result.problem.title,
              problem: result.problem,
            });
          } else {
            updateItem(item.id, { status: "failed", error: result.error });
          }
        } catch {
          updateItem(item.id, {
            status: "failed",
            error: "Request failed or timed out.",
          });
        }
      }

      if (cancelRef.current) {
        toast.info("Generation stopped.");
      } else if (successCount === queue.length) {
        toast.success("All problems generated. Review them below.");
      } else {
        toast.warning(
          `${successCount}/${queue.length} problems generated. Some failed.`,
        );
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const updateCount = (difficulty: BatchDifficulty, raw: string) => {
    const value = Math.max(
      0,
      Math.min(MAX_TOTAL, Number.parseInt(raw, 10) || 0),
    );
    setCounts((prev) => ({ ...prev, [difficulty]: value }));
  };

  const handleClose = () => {
    if (isGenerating && mode === "batch") {
      cancelRef.current = true;
    }
    setOpen(false);
  };

  /* --------------------------------- UI ---------------------------------- */

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? setOpen(true) : handleClose())}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Sparkles className="mr-2 h-4 w-4" /> Generate
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Generate Problems With AI</DialogTitle>
          <DialogDescription>
            Every generated problem is verified by running a reference solution
            and an independent brute-force solution against all test cases.
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-2">
          <Button
            type="button"
            size="sm"
            variant={mode === "batch" ? "default" : "outline"}
            onClick={() => setMode("batch")}
            disabled={isGenerating}
          >
            By topic and difficulty
          </Button>
          <Button
            type="button"
            size="sm"
            variant={mode === "idea" ? "default" : "outline"}
            onClick={() => setMode("idea")}
            disabled={isGenerating}
          >
            From my own idea
          </Button>
        </div>

        {mode === "idea" ? (
          <div className="py-2">
            <Textarea
              value={idea}
              onChange={(event) => setIdea(event.target.value)}
              className="min-h-72 resize-y"
              disabled={isGenerating}
              placeholder="Example: Create a medium difficulty array problem where students find the first equilibrium index. Include negative numbers and duplicate values in test cases."
            />
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <div className="grid gap-4 sm:grid-cols-4">
              <div className="space-y-1.5 sm:col-span-1">
                <label className="text-sm font-medium" htmlFor="gen-topic">
                  Topic
                </label>
                <select
                  id="gen-topic"
                  value={topic}
                  onChange={(e) =>
                    setTopic(e.target.value as (typeof TOPICS)[number])
                  }
                  disabled={isGenerating}
                  className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm capitalize"
                >
                  {TOPICS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>

              {DIFFICULTIES.map((difficulty) => (
                <div key={difficulty} className="space-y-1.5">
                  <label
                    className="text-sm font-medium capitalize"
                    htmlFor={`gen-${difficulty}`}
                  >
                    {difficulty}
                  </label>
                  <Input
                    id={`gen-${difficulty}`}
                    type="number"
                    min={0}
                    max={MAX_TOTAL}
                    value={counts[difficulty]}
                    onChange={(e) => updateCount(difficulty, e.target.value)}
                    disabled={isGenerating}
                  />
                </div>
              ))}
            </div>

            <p className="text-muted-foreground text-xs">
              Total: {total} (max {MAX_TOTAL}). Each problem takes roughly 30-90
              seconds because it is verified in a sandbox.
            </p>

            {items.length > 0 && (
              <div className="rounded-md border">
                <div className="flex items-center justify-between border-b px-3 py-2">
                  <span className="text-sm font-medium">
                    Generated problems
                  </span>
                  {!isGenerating && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={clearItems}
                    >
                      Clear
                    </Button>
                  )}
                </div>
                <ul className="max-h-64 divide-y overflow-y-auto">
                  {items.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {item.status === "pending" && (
                          <Circle className="text-muted-foreground h-4 w-4 shrink-0" />
                        )}
                        {item.status === "running" && (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                        )}
                        {item.status === "done" && (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-green-600" />
                        )}
                        {item.status === "failed" && (
                          <XCircle className="text-destructive h-4 w-4 shrink-0" />
                        )}
                        <span className="text-muted-foreground w-16 shrink-0 capitalize">
                          {item.difficulty}
                        </span>
                        <span className="truncate">
                          {item.status === "done"
                            ? item.title
                            : item.status === "failed"
                              ? (item.error ?? "Failed")
                              : item.status === "running"
                                ? "Generating and verifying..."
                                : "Waiting"}
                        </span>
                      </div>

                      {item.status === "done" && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => reviewDraft(item)}
                        >
                          Review
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={handleClose}>
            {isGenerating && mode === "batch" ? "Stop" : "Close"}
          </Button>
          <Button
            type="button"
            onClick={
              mode === "idea" ? handleGenerateFromIdea : handleGenerateBatch
            }
            disabled={isGenerating}
          >
            {isGenerating ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Generating...
              </>
            ) : (
              <>
                <Sparkles className="mr-2 h-4 w-4" />
                {mode === "idea" ? "Generate" : `Generate ${total}`}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
