"use client";

import {
  AlertCircle,
  ChevronDown,
  Lock,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { getQuestionsForCollections } from "@/actions/admin/assessments";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type CodingAssessmentPart,
  type CodingPartStrategyType,
  computeDifficultyMixTotalMarks,
  computeExamTotalMarksFromParts,
  computePartQuestionCount,
  computePartTotalMarks,
  isExternalBestOfOnePart,
  roundMarks,
  validateDifficultyMarksConstraint,
} from "@/lib/coding-parts";

interface CollectionItem {
  id: string;
  title: string;
  description?: string | null;
}

interface CollectionQuestionItem {
  id: string;
  title: string;
  difficulty: "easy" | "medium" | "hard";
  collectionIds: string[];
}

interface CodingPartsBuilderProps {
  parts: CodingAssessmentPart[];
  onChange: (parts: CodingAssessmentPart[]) => void;
  availableCollections: CollectionItem[];
  locked?: boolean;
  lockReason?: string | null;
  isExternal?: boolean;
}

function getNextPartNumber(parts: CodingAssessmentPart[]): number {
  const existingTitles = new Set(
    parts.map((p) => p.title.trim().toLowerCase()),
  );
  let maxNumber = 0;
  for (const part of parts) {
    const match = /^part\s+(\d+)$/i.exec(part.title.trim());
    if (match) {
      const num = Number.parseInt(match[1], 10);
      if (num > maxNumber) {
        maxNumber = num;
      }
    }
  }

  let next = maxNumber > 0 ? maxNumber + 1 : parts.length + 1;
  while (existingTitles.has(`part ${next}`)) {
    next += 1;
  }
  return next;
}

export function createDefaultCodingPart(index: number): CodingAssessmentPart {
  return {
    id:
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `part-${Date.now()}-${index}`,
    title: `Part ${index}`,
    collectionIds: [],
    strategyType: "random_n",
    count: 2,
    questionIds: [],
    easy: 1,
    medium: 1,
    hard: 0,
    easyMarks: 10,
    mediumMarks: 20,
    hardMarks: 30,
    totalMarks: 50,
  };
}

function getDifficultyBadgeClass(difficulty: string) {
  switch (difficulty) {
    case "easy":
      return "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30";
    case "medium":
      return "bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30";
    case "hard":
      return "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30";
    default:
      return "";
  }
}

export function CodingPartsBuilder({
  parts,
  onChange,
  availableCollections,
  locked = false,
  lockReason,
  isExternal = false,
}: CodingPartsBuilderProps) {
  const [questionsById, setQuestionsById] = useState<
    Record<string, CollectionQuestionItem>
  >({});
  const [loadingQuestions, setLoadingQuestions] = useState(false);

  // Fetch questions whenever the union of collectionIds across fixed_set parts changes
  const fixedCollectionKey = useMemo(() => {
    const ids = new Set<string>();
    for (const part of parts) {
      if (part.strategyType === "fixed_set") {
        for (const cid of part.collectionIds) ids.add(cid);
      }
    }
    return Array.from(ids).sort().join(",");
  }, [parts]);

  useEffect(() => {
    if (!fixedCollectionKey) {
      return;
    }
    let cancelled = false;
    const colIds = fixedCollectionKey.split(",").filter(Boolean);
    setLoadingQuestions(true);
    getQuestionsForCollections(colIds)
      .then((rows) => {
        if (cancelled) return;
        setQuestionsById((prev) => {
          const next = { ...prev };
          for (const row of rows) {
            next[row.id] = row;
          }
          return next;
        });
      })
      .catch((err) => {
        console.error("[CodingPartsBuilder] Failed to fetch questions:", err);
      })
      .finally(() => {
        if (!cancelled) setLoadingQuestions(false);
      });

    return () => {
      cancelled = true;
    };
  }, [fixedCollectionKey]);

  const allCollectionQuestions = useMemo(
    () => Object.values(questionsById),
    [questionsById],
  );

  const updatePart = (
    partId: string,
    updater: (prev: CodingAssessmentPart) => CodingAssessmentPart,
  ) => {
    if (locked) return;
    onChange(parts.map((p) => (p.id === partId ? updater(p) : p)));
  };

  const handleAddPart = () => {
    if (locked) return;
    onChange([...parts, createDefaultCodingPart(getNextPartNumber(parts))]);
  };

  const handleRemovePart = (partId: string) => {
    if (locked || parts.length <= 1) return;
    onChange(parts.filter((p) => p.id !== partId));
  };

  const examTotalMarks = computeExamTotalMarksFromParts(parts);
  const totalQuestions = parts.reduce(
    (sum, p) => sum + computePartQuestionCount(p),
    0,
  );

  return (
    <div className="space-y-3 border-t pt-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <Label className="text-xs sm:text-sm font-medium">Exam Parts *</Label>
          <p className="text-[11px] text-muted-foreground">
            Add one or more parts to this assessment. Exam total marks is the
            sum of all parts.
          </p>
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={handleAddPart}
          disabled={locked}
          className="h-8 gap-1 text-xs shrink-0"
          title="Add Part"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Part
        </Button>
      </div>

      {locked && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
          <Lock className="h-4 w-4 shrink-0 mt-0.5" />
          <span>
            {lockReason ||
              "Parts cannot be modified while the assessment is ongoing or after students have started."}
          </span>
        </div>
      )}

      <div className="space-y-3">
        {parts.map((part, index) => {
          const fixedIdsUsedElsewhere = new Set<string>();
          for (const other of parts) {
            if (other.id !== part.id && other.strategyType === "fixed_set") {
              for (const qId of other.questionIds || []) {
                fixedIdsUsedElsewhere.add(qId);
              }
            }
          }

          return (
            <PartCard
              key={part.id}
              index={index}
              part={part}
              isExternal={isExternal}
              canRemove={parts.length > 1 && !locked}
              locked={locked}
              availableCollections={availableCollections}
              allQuestions={allCollectionQuestions}
              loadingQuestions={loadingQuestions}
              fixedIdsUsedElsewhere={fixedIdsUsedElsewhere}
              onUpdate={(updater) => updatePart(part.id, updater)}
              onRemove={() => handleRemovePart(part.id)}
            />
          );
        })}
      </div>

      {/* Visible Summary of Part Marks & Exam Total Marks */}
      <div className="rounded-lg border bg-muted/40 p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-muted-foreground">
            Marks Breakdown ({parts.length}{" "}
            {parts.length === 1 ? "Part" : "Parts"} &bull; {totalQuestions}{" "}
            {totalQuestions === 1 ? "Question" : "Questions"})
          </span>
          <span className="text-xs sm:text-sm font-semibold text-foreground">
            Exam Total: {examTotalMarks} Marks
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {parts.map((p, idx) => {
            const pMarks = computePartTotalMarks(p);
            const pQuestions = computePartQuestionCount(p);
            const isBestOfOne = isExternalBestOfOnePart(p, idx, isExternal);
            return (
              <Badge
                key={p.id}
                variant="secondary"
                className="text-[11px] font-normal gap-1.5 py-0.5 px-2"
              >
                <span className="font-medium">
                  {p.title.trim() || `Part ${idx + 1}`}:
                </span>
                <span>
                  {pQuestions} {pQuestions === 1 ? "Q" : "Qs"}
                  {isBestOfOne ? " (Best of 1)" : ""} &bull; {pMarks}{" "}
                  {pMarks === 1 ? "Mark" : "Marks"}
                </span>
              </Badge>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PartCard({
  index,
  part,
  isExternal,
  canRemove,
  locked,
  availableCollections,
  allQuestions,
  loadingQuestions,
  fixedIdsUsedElsewhere,
  onUpdate,
  onRemove,
}: {
  index: number;
  part: CodingAssessmentPart;
  isExternal: boolean;
  canRemove: boolean;
  locked: boolean;
  availableCollections: CollectionItem[];
  allQuestions: CollectionQuestionItem[];
  loadingQuestions: boolean;
  fixedIdsUsedElsewhere: Set<string>;
  onUpdate: (
    updater: (prev: CodingAssessmentPart) => CodingAssessmentPart,
  ) => void;
  onRemove: () => void;
}) {
  const [collectionsOpen, setCollectionsOpen] = useState(false);
  const [collectionSearch, setCollectionSearch] = useState("");
  const [questionSearch, setQuestionSearch] = useState("");
  const collectionsContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!collectionsOpen) return;
    function handleClickOutside(event: MouseEvent) {
      if (
        collectionsContainerRef.current &&
        !collectionsContainerRef.current.contains(event.target as Node)
      ) {
        setCollectionsOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [collectionsOpen]);

  const filteredCollections = useMemo(
    () =>
      availableCollections.filter(
        (c) =>
          c.title.toLowerCase().includes(collectionSearch.toLowerCase()) ||
          (c.description &&
            c.description
              .toLowerCase()
              .includes(collectionSearch.toLowerCase())),
      ),
    [availableCollections, collectionSearch],
  );

  // Questions available for Fixed Set from this part's selected collections
  const partEligibleQuestions = useMemo(() => {
    if (part.collectionIds.length === 0) return [];
    const selectedColSet = new Set(part.collectionIds);
    const q = questionSearch.trim().toLowerCase();
    return allQuestions.filter((item) => {
      const inSelectedCol = item.collectionIds.some((cid) =>
        selectedColSet.has(cid),
      );
      if (!inSelectedCol) return false;
      if (q && !item.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [allQuestions, part.collectionIds, questionSearch]);

  const partTotalMarks = computePartTotalMarks(part);
  const partQuestionCount = computePartQuestionCount(part);
  const isBestOfOne = isExternalBestOfOnePart(part, index, isExternal);

  const perQuestionMarks =
    part.strategyType !== "difficulty_mix" && partQuestionCount > 0
      ? isBestOfOne
        ? roundMarks(partTotalMarks)
        : roundMarks(partTotalMarks / partQuestionCount)
      : 0;

  const difficultyConstraintError =
    part.strategyType === "difficulty_mix"
      ? validateDifficultyMarksConstraint(
          Number(part.easyMarks ?? 0),
          Number(part.mediumMarks ?? 0),
          Number(part.hardMarks ?? 0),
        )
      : null;

  const toggleCollection = (colId: string) => {
    onUpdate((prev) => {
      const exists = prev.collectionIds.includes(colId);
      const nextCollections = exists
        ? prev.collectionIds.filter((id) => id !== colId)
        : [...prev.collectionIds, colId];

      // If fixed_set, filter out any previously selected question that is no longer in nextCollections
      let nextQuestionIds = prev.questionIds || [];
      if (prev.strategyType === "fixed_set") {
        const nextColSet = new Set(nextCollections);
        nextQuestionIds = nextQuestionIds.filter((qId) => {
          const qObj = allQuestions.find((item) => item.id === qId);
          return !qObj || qObj.collectionIds.some((cid) => nextColSet.has(cid));
        });
      }

      return {
        ...prev,
        collectionIds: nextCollections,
        questionIds: nextQuestionIds,
      };
    });
  };

  const handleStrategyChange = (nextStrategy: CodingPartStrategyType) => {
    onUpdate((prev) => {
      if (nextStrategy === "difficulty_mix") {
        const easy = prev.easy ?? 1;
        const medium = prev.medium ?? 1;
        const hard = prev.hard ?? 0;
        const easyMarks = prev.easyMarks ?? 10;
        const mediumMarks = prev.mediumMarks ?? 20;
        const hardMarks = prev.hardMarks ?? 30;
        return {
          ...prev,
          strategyType: nextStrategy,
          easy,
          medium,
          hard,
          easyMarks,
          mediumMarks,
          hardMarks,
          totalMarks: computeDifficultyMixTotalMarks({
            easy,
            medium,
            hard,
            easyMarks,
            mediumMarks,
            hardMarks,
          }),
        };
      }
      return {
        ...prev,
        strategyType: nextStrategy,
        totalMarks: prev.totalMarks > 0 ? prev.totalMarks : 50,
      };
    });
  };

  return (
    <div className="rounded-lg border bg-card p-3.5 space-y-3">
      {/* Header Row: Part Name + Marks Badge + Remove */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <Badge variant="outline" className="text-[11px] font-mono shrink-0">
            #{index + 1}
          </Badge>
          <Input
            placeholder={`Part ${index + 1}`}
            value={part.title}
            disabled={locked}
            onChange={(e) =>
              onUpdate((prev) => ({ ...prev, title: e.target.value }))
            }
            className="h-8 text-xs sm:text-sm font-medium"
            required
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Badge variant="secondary" className="text-[11px] font-medium">
            {partTotalMarks} Marks
          </Badge>
          {canRemove && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={onRemove}
              className="h-7 w-7 text-muted-foreground hover:text-destructive"
              title="Remove Part"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Strategy Type Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label className="text-xs">Question Selection Mode *</Label>
          <Select
            value={part.strategyType}
            onValueChange={(v) =>
              handleStrategyChange(v as CodingPartStrategyType)
            }
            disabled={locked}
          >
            <SelectTrigger className="h-8 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="random_n" className="text-xs">
                Random N Questions
              </SelectItem>
              <SelectItem value="fixed_set" className="text-xs">
                Fixed Set
              </SelectItem>
              <SelectItem value="difficulty_mix" className="text-xs">
                Difficulty Mix
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        {/* Part Total Marks (editable for random_n / fixed_set; computed for difficulty_mix) */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <Label className="text-xs">Part Total Marks *</Label>
            {part.strategyType !== "difficulty_mix" &&
              partQuestionCount > 0 && (
                <span className="text-[11px] text-muted-foreground">
                  {isBestOfOne
                    ? `Best of ${partQuestionCount} • ${perQuestionMarks} / question`
                    : `${perQuestionMarks} / question`}
                </span>
              )}
          </div>
          {part.strategyType === "difficulty_mix" ? (
            <Input
              type="number"
              value={partTotalMarks}
              readOnly
              disabled
              className="h-8 text-xs bg-muted/60 font-medium"
              title="Auto-calculated from difficulty counts × marks"
            />
          ) : (
            <Input
              type="number"
              min={1}
              max={1000}
              step="any"
              disabled={locked}
              value={part.totalMarks || ""}
              onChange={(e) =>
                onUpdate((prev) => ({
                  ...prev,
                  totalMarks: Number(e.target.value),
                }))
              }
              className="h-8 text-xs"
            />
          )}
        </div>
      </div>

      {/* Collections Multi-Select (>= 1 required) */}
      <div className="space-y-1.5" ref={collectionsContainerRef}>
        <div className="flex items-center justify-between">
          <Label className="text-xs font-medium">Select Collections *</Label>
          {part.collectionIds.length > 0 && !locked && (
            <button
              type="button"
              onClick={() =>
                onUpdate((prev) => ({
                  ...prev,
                  collectionIds: [],
                  questionIds: [],
                }))
              }
              className="text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        <Button
          type="button"
          variant="outline"
          role="combobox"
          disabled={locked}
          aria-expanded={collectionsOpen}
          onClick={() => setCollectionsOpen((prev) => !prev)}
          className="w-full justify-between text-xs h-8 font-normal bg-background px-3"
        >
          <span className="truncate">
            {part.collectionIds.length === 0
              ? "Choose problem collections (at least 1)..."
              : part.collectionIds.length === 1
                ? availableCollections.find(
                    (c) => c.id === part.collectionIds[0],
                  )?.title || "1 collection selected"
                : `${part.collectionIds.length} collections selected`}
          </span>
          <ChevronDown
            className={`h-3.5 w-3.5 opacity-50 shrink-0 ml-2 transition-transform ${
              collectionsOpen ? "rotate-180" : ""
            }`}
          />
        </Button>

        {part.collectionIds.length > 0 && (
          <div className="flex flex-wrap gap-1 pt-0.5 max-h-20 overflow-y-auto">
            {part.collectionIds.map((id) => {
              const col = availableCollections.find((c) => c.id === id);
              if (!col) return null;
              return (
                <Badge
                  key={id}
                  variant="secondary"
                  className="text-[11px] font-normal gap-1 pl-2 pr-1 py-0.5"
                >
                  <span className="truncate max-w-[160px]">{col.title}</span>
                  {!locked && (
                    <button
                      type="button"
                      onClick={() => toggleCollection(id)}
                      className="hover:text-destructive text-muted-foreground ml-0.5 cursor-pointer text-xs"
                    >
                      ×
                    </button>
                  )}
                </Badge>
              );
            })}
          </div>
        )}

        {collectionsOpen && !locked && (
          <div className="rounded-md border bg-popover text-popover-foreground shadow-md overflow-hidden">
            <div className="p-2 border-b bg-muted/20 flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                <Input
                  placeholder="Search collections..."
                  value={collectionSearch}
                  onChange={(e) => setCollectionSearch(e.target.value)}
                  className="h-7 pl-8 pr-7 text-xs bg-background"
                  autoFocus
                />
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setCollectionsOpen(false)}
                className="h-7 px-2 text-xs shrink-0"
              >
                Done
              </Button>
            </div>
            <div className="p-1.5 overflow-y-auto max-h-40 space-y-0.5">
              {filteredCollections.length === 0 ? (
                <div className="p-2 text-xs text-muted-foreground text-center">
                  No matching collections
                </div>
              ) : (
                filteredCollections.map((col) => {
                  const isSelected = part.collectionIds.includes(col.id);
                  return (
                    <label
                      key={col.id}
                      className={`flex items-center gap-2 px-2 py-1 text-xs rounded-md cursor-pointer transition-colors select-none ${
                        isSelected
                          ? "bg-primary/10 text-foreground font-medium"
                          : "hover:bg-muted/70"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleCollection(col.id)}
                        className="rounded border-border text-primary"
                      />
                      <span className="truncate flex-1">{col.title}</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Strategy-specific configuration */}
      {part.strategyType === "random_n" && (
        <div className="space-y-1.5">
          <Label className="text-xs">Number of Questions *</Label>
          <Input
            type="number"
            min={1}
            max={50}
            disabled={locked}
            value={part.count ?? ""}
            onChange={(e) =>
              onUpdate((prev) => ({
                ...prev,
                count: Number(e.target.value),
              }))
            }
            className="h-8 text-xs"
          />
        </div>
      )}

      {part.strategyType === "fixed_set" && (
        <div className="space-y-2 rounded-md border bg-muted/20 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <Label className="text-xs font-medium">
              Select Fixed Questions ({(part.questionIds || []).length}{" "}
              selected) *
            </Label>
            {loadingQuestions && (
              <span className="text-[11px] text-muted-foreground">
                Loading questions...
              </span>
            )}
          </div>

          {part.collectionIds.length === 0 ? (
            <p className="text-xs text-muted-foreground py-2">
              Select at least one collection above to pick questions.
            </p>
          ) : (
            <>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                <Input
                  placeholder="Search questions in selected collections..."
                  value={questionSearch}
                  disabled={locked}
                  onChange={(e) => setQuestionSearch(e.target.value)}
                  className="h-7 pl-8 text-xs bg-background"
                />
              </div>

              <div className="max-h-40 overflow-y-auto space-y-1 pr-0.5">
                {partEligibleQuestions.length === 0 ? (
                  <p className="text-xs text-muted-foreground text-center py-2">
                    {loadingQuestions
                      ? "Loading..."
                      : "No questions found in selected collections."}
                  </p>
                ) : (
                  partEligibleQuestions.map((q) => {
                    const isChecked = (part.questionIds || []).includes(q.id);
                    const usedElsewhere = fixedIdsUsedElsewhere.has(q.id);
                    return (
                      <label
                        key={q.id}
                        className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded border text-xs ${
                          usedElsewhere
                            ? "opacity-50 cursor-not-allowed bg-muted/40"
                            : isChecked
                              ? "border-primary/50 bg-primary/5 cursor-pointer"
                              : "bg-background hover:bg-muted/50 cursor-pointer"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            disabled={locked || usedElsewhere}
                            onChange={() =>
                              onUpdate((prev) => {
                                const current = prev.questionIds || [];
                                const next = current.includes(q.id)
                                  ? current.filter((id) => id !== q.id)
                                  : [...current, q.id];
                                return { ...prev, questionIds: next };
                              })
                            }
                            className="rounded border-border text-primary"
                          />
                          <span className="truncate">{q.title}</span>
                          {usedElsewhere && (
                            <span className="text-[10px] text-muted-foreground shrink-0">
                              (Used in another part)
                            </span>
                          )}
                        </div>
                        <Badge
                          variant="outline"
                          className={`capitalize text-[10px] py-0 px-1.5 shrink-0 ${getDifficultyBadgeClass(q.difficulty)}`}
                        >
                          {q.difficulty}
                        </Badge>
                      </label>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      )}

      {part.strategyType === "difficulty_mix" && (
        <div className="space-y-2.5 rounded-md border bg-muted/20 p-2.5">
          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label className="text-[11px]">Easy Qs</Label>
              <Input
                type="number"
                min={0}
                max={50}
                disabled={locked}
                value={part.easy ?? 0}
                onChange={(e) => {
                  const easy = Math.max(0, Number(e.target.value) || 0);
                  onUpdate((prev) => ({
                    ...prev,
                    easy,
                    totalMarks: computeDifficultyMixTotalMarks({
                      ...prev,
                      easy,
                    }),
                  }));
                }}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Medium Qs</Label>
              <Input
                type="number"
                min={0}
                max={50}
                disabled={locked}
                value={part.medium ?? 0}
                onChange={(e) => {
                  const medium = Math.max(0, Number(e.target.value) || 0);
                  onUpdate((prev) => ({
                    ...prev,
                    medium,
                    totalMarks: computeDifficultyMixTotalMarks({
                      ...prev,
                      medium,
                    }),
                  }));
                }}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Hard Qs</Label>
              <Input
                type="number"
                min={0}
                max={50}
                disabled={locked}
                value={part.hard ?? 0}
                onChange={(e) => {
                  const hard = Math.max(0, Number(e.target.value) || 0);
                  onUpdate((prev) => ({
                    ...prev,
                    hard,
                    totalMarks: computeDifficultyMixTotalMarks({
                      ...prev,
                      hard,
                    }),
                  }));
                }}
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Label className="text-[11px]">Easy Marks / Q</Label>
              <Input
                type="number"
                min={0}
                max={500}
                step="any"
                disabled={locked}
                value={part.easyMarks ?? 0}
                onChange={(e) => {
                  const easyMarks = Math.max(0, Number(e.target.value) || 0);
                  onUpdate((prev) => ({
                    ...prev,
                    easyMarks,
                    totalMarks: computeDifficultyMixTotalMarks({
                      ...prev,
                      easyMarks,
                    }),
                  }));
                }}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Medium Marks / Q</Label>
              <Input
                type="number"
                min={0}
                max={500}
                step="any"
                disabled={locked}
                value={part.mediumMarks ?? 0}
                onChange={(e) => {
                  const mediumMarks = Math.max(0, Number(e.target.value) || 0);
                  onUpdate((prev) => ({
                    ...prev,
                    mediumMarks,
                    totalMarks: computeDifficultyMixTotalMarks({
                      ...prev,
                      mediumMarks,
                    }),
                  }));
                }}
                className="h-8 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label className="text-[11px]">Hard Marks / Q</Label>
              <Input
                type="number"
                min={0}
                max={500}
                step="any"
                disabled={locked}
                value={part.hardMarks ?? 0}
                onChange={(e) => {
                  const hardMarks = Math.max(0, Number(e.target.value) || 0);
                  onUpdate((prev) => ({
                    ...prev,
                    hardMarks,
                    totalMarks: computeDifficultyMixTotalMarks({
                      ...prev,
                      hardMarks,
                    }),
                  }));
                }}
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-0.5">
            <span>
              Total Qs: {partQuestionCount} &bull; Constraint: Easy &le; Medium
              &le; Hard
            </span>
            <span className="font-medium text-foreground">
              Part Total: {partTotalMarks} Marks
            </span>
          </div>

          {difficultyConstraintError && (
            <div className="flex items-center gap-1.5 text-xs text-destructive font-medium">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{difficultyConstraintError}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
