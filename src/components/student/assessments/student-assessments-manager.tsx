"use client";

import {
  Calendar,
  Code2,
  FlaskConical,
  Globe,
  Key,
  LayoutList,
  Timer,
  Trophy,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ExamCardAction } from "@/app/(student)/exams/exam-card-action";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { LocalDateTimeText } from "@/components/ui/local-date-time-text";
import type { AssessmentCategory } from "@/lib/assessments";

export interface StudentAssessmentItem {
  id: string;
  title: string;
  description: string | null;
  assessmentType: AssessmentCategory;
  lab: {
    id: string;
    name: string;
    code: string | null;
  } | null;
  durationMinutes: number;
  totalMarks: number;
  questionCount?: number | null;
  partsCount?: number | null;
  requiresPin: boolean;
  startTime: Date;
  endTime: Date;
  status: "upcoming" | "active" | "ended";
  slotGroupName: string;
  attemptStatus: string;
  score: number | null;
  attendanceBlockedReason?:
    | "not_posted"
    | "marked_absent"
    | "not_marked_present"
    | null;
}

interface StudentAssessmentsManagerProps {
  assessments: StudentAssessmentItem[];
  serverNowMs: number;
  initialCategory?: AssessmentCategory;
  folderId?: string;
}

function buildStudentCustomFolders(items: StudentAssessmentItem[]) {
  const folderMap = new Map<
    string,
    {
      id: string;
      name: string;
      description?: string | null;
      assessments: StudentAssessmentItem[];
      activeCount: number;
    }
  >();

  items.forEach((item) => {
    const fId = item.lab?.id || "general";
    const folderName = item.lab?.name || "General";
    const folderDesc = item.description || null;

    let entry = folderMap.get(fId);
    if (!entry) {
      entry = {
        id: fId,
        name: folderName,
        description: folderDesc,
        assessments: [],
        activeCount: 0,
      };
      folderMap.set(fId, entry);
    }
    entry.assessments.push(item);
    if (item.status === "active") entry.activeCount++;
  });

  return Array.from(folderMap.values());
}

export function StudentAssessmentsManager({
  assessments,
  serverNowMs,
  initialCategory = "lab_assessment",
  folderId,
}: StudentAssessmentsManagerProps) {
  const router = useRouter();
  const [selectedCategory, setSelectedCategory] =
    useState<AssessmentCategory>(initialCategory);

  useEffect(() => {
    setSelectedCategory(initialCategory);
  }, [initialCategory]);

  const selectedLabId =
    folderId && selectedCategory === "lab_assessment" ? folderId : null;
  const selectedCustomFolderId =
    folderId && selectedCategory !== "lab_assessment" ? folderId : null;

  const getStatusColor = (status: string) => {
    switch (status) {
      case "active":
        return "bg-green-500 hover:bg-green-600 text-white";
      case "upcoming":
        return "bg-blue-500 hover:bg-blue-600 text-white";
      case "ended":
        return "bg-neutral-500 hover:bg-neutral-600 text-white";
      default:
        return "bg-neutral-500 hover:bg-neutral-600 text-white";
    }
  };

  const labAssessments = useMemo(
    () => assessments.filter((a) => a.assessmentType === "lab_assessment"),
    [assessments],
  );

  const codingAssessments = useMemo(
    () => assessments.filter((a) => a.assessmentType === "coding_assessment"),
    [assessments],
  );

  const externalAssessments = useMemo(
    () => assessments.filter((a) => a.assessmentType === "external_assessment"),
    [assessments],
  );

  // Group lab assessments into subject folders
  const labFolders = useMemo(() => {
    const labMap = new Map<
      string,
      {
        id: string;
        name: string;
        code?: string | null;
        description?: string | null;
        assessments: StudentAssessmentItem[];
        activeCount: number;
      }
    >();

    labAssessments.forEach((item) => {
      const labId = item.lab?.id || "general";
      const labName = item.lab?.name || "General Lab Assessments";
      const labCode = item.lab?.code || null;
      const labDesc = item.description || null;

      let entry = labMap.get(labId);
      if (!entry) {
        entry = {
          id: labId,
          name: labName,
          code: labCode,
          description: labDesc,
          assessments: [],
          activeCount: 0,
        };
        labMap.set(labId, entry);
      }
      entry.assessments.push(item);
      if (item.status === "active") entry.activeCount++;
    });

    return Array.from(labMap.values());
  }, [labAssessments]);

  const displayedLabAssessments = useMemo(() => {
    return selectedLabId
      ? labAssessments.filter((a) => (a.lab?.id || "general") === selectedLabId)
      : [];
  }, [selectedLabId, labAssessments]);

  // Group coding & external assessments into folders
  const codingFolders = useMemo(
    () => buildStudentCustomFolders(codingAssessments),
    [codingAssessments],
  );

  const externalFolders = useMemo(
    () => buildStudentCustomFolders(externalAssessments),
    [externalAssessments],
  );

  const displayedCustomAssessments = useMemo(() => {
    if (!selectedCustomFolderId || selectedCategory === "lab_assessment") {
      return [];
    }
    const items =
      selectedCategory === "external_assessment"
        ? externalAssessments
        : codingAssessments;
    return items.filter(
      (a) => (a.lab?.id || "general") === selectedCustomFolderId,
    );
  }, [
    selectedCustomFolderId,
    selectedCategory,
    codingAssessments,
    externalAssessments,
  ]);

  return (
    <div className="flex flex-col gap-5 max-w-6xl w-full">
      {/* ─── 1. TOP CATEGORY SWITCHER ────────────────────────────────────── */}
      <div className="flex items-center justify-between pb-1">
        <div className="flex items-center gap-1.5 p-1 bg-muted/50 rounded-lg border w-fit">
          <button
            type="button"
            onClick={() => {
              if (folderId) {
                router.push("/assessments");
              } else {
                setSelectedCategory("lab_assessment");
                router.replace("/assessments");
              }
            }}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
              selectedCategory === "lab_assessment"
                ? "bg-background text-foreground shadow-sm font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5 text-violet-500" />
            Lab Assessments
            <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-violet-500/10 text-violet-600 dark:text-violet-400 font-normal">
              {labFolders.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (folderId) {
                router.push("/assessments?category=coding_assessment");
              } else {
                setSelectedCategory("coding_assessment");
                router.replace("/assessments?category=coding_assessment");
              }
            }}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
              selectedCategory === "coding_assessment"
                ? "bg-background text-foreground shadow-sm font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Code2 className="h-3.5 w-3.5 text-cyan-500" />
            Coding Assessments
            <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-cyan-500/10 text-cyan-600 dark:text-cyan-400 font-normal">
              {codingFolders.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (folderId) {
                router.push("/assessments?category=external_assessment");
              } else {
                setSelectedCategory("external_assessment");
                router.replace("/assessments?category=external_assessment");
              }
            }}
            className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-medium transition-all ${
              selectedCategory === "external_assessment"
                ? "bg-background text-foreground shadow-sm font-semibold"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Globe className="h-3.5 w-3.5 text-amber-500" />
            External Assessments
            <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 font-normal">
              {externalFolders.length}
            </span>
          </button>
        </div>
      </div>

      {/* ─── 2. LAB CARDS GRID (FIRST PAGE / ROOT VIEW) ──────────────────── */}
      {selectedCategory === "lab_assessment" && !selectedLabId && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              {labFolders.length} lab subject
              {labFolders.length !== 1 ? "s" : ""} &bull;{" "}
              {labAssessments.length} assessment
              {labAssessments.length !== 1 ? "s" : ""}
            </p>
          </div>

          {labFolders.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
              <FlaskConical className="h-8 w-8 text-muted-foreground/60 mb-2" />
              <p className="text-sm font-medium text-foreground">
                No lab assessments assigned
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                You do not have any lab assessments assigned to your section at
                this time.
              </p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {labFolders.map((lab) => (
                <Link
                  key={lab.id}
                  href={`/assessments/${lab.id}${lab.id === "general" ? "?category=lab_assessment" : ""}`}
                  className="border rounded-lg p-4 flex flex-col gap-3 hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer min-w-0 bg-card"
                >
                  <div className="flex items-start justify-between gap-2 min-w-0">
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <FlaskConical className="h-4 w-4 text-muted-foreground shrink-0 mt-0.5" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium text-sm break-words">
                            {lab.name}
                          </span>
                          {lab.code && (
                            <Badge
                              variant="secondary"
                              className="font-mono text-[10px] px-1.5 py-0 font-normal"
                            >
                              {lab.code}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {lab.description && (
                    <p className="text-xs text-muted-foreground line-clamp-2">
                      {lab.description}
                    </p>
                  )}

                  <div className="flex items-center justify-between mt-auto pt-2 border-t text-xs text-muted-foreground">
                    <span>
                      {lab.assessments.length} assessment
                      {lab.assessments.length !== 1 ? "s" : ""}
                    </span>
                    {lab.activeCount > 0 ? (
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                        {lab.activeCount} active now
                      </span>
                    ) : (
                      <span className="group-hover:text-foreground">
                        Open Lab &rarr;
                      </span>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─── 3. INSIDE LAB ASSESSMENTS (CARDS GRID) ────────────────────────── */}
      {selectedCategory === "lab_assessment" && selectedLabId && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">
              {displayedLabAssessments.length} assessment
              {displayedLabAssessments.length !== 1 ? "s" : ""}
            </p>
          </div>

          {displayedLabAssessments.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
              <FlaskConical className="h-8 w-8 text-muted-foreground/60 mb-2" />
              <p className="text-sm font-medium text-foreground">
                No assessments found
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                No assessments scheduled in this section.
              </p>
            </div>
          ) : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {displayedLabAssessments.map((assessment) => (
                <Card key={assessment.id} className="flex flex-col">
                  <CardHeader>
                    <div className="mb-2 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge className={getStatusColor(assessment.status)}>
                          {assessment.status.charAt(0).toUpperCase() +
                            assessment.status.slice(1)}
                        </Badge>
                        {assessment.requiresPin && (
                          <Badge
                            variant="outline"
                            className="text-[10px] py-0 font-normal gap-1"
                          >
                            <Key className="h-2.5 w-2.5 text-amber-500" />
                            PIN
                          </Badge>
                        )}
                      </div>
                      {assessment.status === "active" && (
                        <span className="flex h-2 w-2 animate-pulse rounded-full bg-green-500" />
                      )}
                    </div>
                    <CardTitle className="line-clamp-1">
                      {assessment.title}
                    </CardTitle>
                    <CardDescription className="line-clamp-2 min-h-[40px]">
                      {assessment.description || "No description provided."}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex-1 space-y-4">
                    <div className="grid grid-cols-2 gap-4 text-sm text-neutral-600 dark:text-neutral-400">
                      <div className="col-span-2 flex items-start gap-2">
                        <Calendar className="mt-0.5 h-4 w-4" />
                        <div className="leading-tight">
                          <span className="font-bold">Starts At:</span>{" "}
                          <LocalDateTimeText
                            value={assessment.startTime}
                            options={{
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                              timeZoneName: "short",
                            }}
                          />
                        </div>
                      </div>
                      <div className="col-span-2 flex items-start gap-2">
                        <Calendar className="mt-0.5 h-4 w-4" />
                        <div className="leading-tight">
                          <span className="font-bold">Ends At:</span>{" "}
                          <LocalDateTimeText
                            value={assessment.endTime}
                            options={{
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                              timeZoneName: "short",
                            }}
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Timer className="h-4 w-4" />
                        <span>{assessment.durationMinutes} mins</span>
                      </div>
                      {assessment.totalMarks ? (
                        <div className="flex items-center gap-2">
                          <Trophy className="h-4 w-4" />
                          <span>{assessment.totalMarks} Total Marks</span>
                        </div>
                      ) : null}
                      {assessment.questionCount ? (
                        <div className="flex items-center gap-2">
                          <LayoutList className="h-4 w-4" />
                          <span>
                            {assessment.partsCount
                              ? `${assessment.partsCount} ${assessment.partsCount === 1 ? "Part" : "Parts"} • `
                              : ""}
                            {assessment.questionCount} Questions
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </CardContent>
                  <CardFooter>
                    <ExamCardAction
                      examId={assessment.id}
                      status={assessment.status}
                      effectiveStart={assessment.startTime}
                      isSubmitted={assessment.attemptStatus === "completed"}
                      isInProgress={assessment.attemptStatus === "in_progress"}
                      serverNowMs={serverNowMs}
                      attendanceBlockedReason={
                        assessment.attendanceBlockedReason
                      }
                      resultsHref={`/assessments/${folderId || assessment.lab?.id || "general"}/${assessment.id}/results`}
                    />
                  </CardFooter>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ─── 4. CODING & EXTERNAL ASSESSMENTS: FOLDERS VIEW (FIRST PAGE) ── */}
      {selectedCategory !== "lab_assessment" &&
        !selectedCustomFolderId &&
        (() => {
          const isExternal = selectedCategory === "external_assessment";
          const activeFolders = isExternal ? externalFolders : codingFolders;
          const activeAssessments = isExternal
            ? externalAssessments
            : codingAssessments;

          return (
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <p className="text-xs text-muted-foreground">
                  {activeFolders.length} folder
                  {activeFolders.length !== 1 ? "s" : ""} &bull;{" "}
                  {activeAssessments.length} assessment
                  {activeAssessments.length !== 1 ? "s" : ""}
                </p>
              </div>

              {activeFolders.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
                  {isExternal ? (
                    <Globe className="h-8 w-8 text-muted-foreground/60 mb-2" />
                  ) : (
                    <Code2 className="h-8 w-8 text-muted-foreground/60 mb-2" />
                  )}
                  <p className="text-sm font-medium text-foreground">
                    No {isExternal ? "external" : "coding"} assessments found
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    No {isExternal ? "external" : "coding"} assessments
                    scheduled in your section.
                  </p>
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {activeFolders.map((folder) => (
                    <Link
                      key={folder.id}
                      href={`/assessments/${folder.id}${folder.id === "general" ? `?category=${selectedCategory}` : ""}`}
                      className="border rounded-lg p-4 flex flex-col gap-3 hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-colors cursor-pointer min-w-0 bg-card"
                    >
                      <div className="flex items-start justify-between gap-2 min-w-0">
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <div
                            className={`p-2 rounded-md shrink-0 mt-0.5 ${
                              isExternal
                                ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                                : "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400"
                            }`}
                          >
                            {isExternal ? (
                              <Globe className="h-4 w-4" />
                            ) : (
                              <Code2 className="h-4 w-4" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <span className="font-semibold text-sm break-words text-foreground">
                              {folder.name}
                            </span>
                            {folder.description && (
                              <p className="text-xs text-muted-foreground line-clamp-2 mt-0.5">
                                {folder.description}
                              </p>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between mt-auto pt-2 border-t text-xs text-muted-foreground">
                        <span>
                          {folder.assessments.length} assessment
                          {folder.assessments.length !== 1 ? "s" : ""}
                        </span>
                        {folder.activeCount > 0 ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                            {folder.activeCount} active now
                          </span>
                        ) : (
                          <span>Open Folder &rarr;</span>
                        )}
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

      {/* ─── 5. CODING & EXTERNAL ASSESSMENTS INSIDE FOLDER ──────────────── */}
      {selectedCategory !== "lab_assessment" && selectedCustomFolderId && (
        <div className="flex flex-col gap-4">
          {displayedCustomAssessments.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 px-4 text-center rounded-lg border border-dashed bg-muted/20">
              {selectedCategory === "external_assessment" ? (
                <Globe className="h-8 w-8 text-muted-foreground/60 mb-2" />
              ) : (
                <Code2 className="h-8 w-8 text-muted-foreground/60 mb-2" />
              )}
              <p className="text-sm font-medium text-foreground">
                No assessments in this folder
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                There are no{" "}
                {selectedCategory === "external_assessment"
                  ? "external"
                  : "coding"}{" "}
                assessments scheduled in this folder for your section.
              </p>
            </div>
          ) : (
            <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {displayedCustomAssessments.map((assessment) => (
                <Card key={assessment.id} className="flex flex-col">
                  <CardHeader>
                    <div className="mb-2 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge className={getStatusColor(assessment.status)}>
                          {assessment.status.charAt(0).toUpperCase() +
                            assessment.status.slice(1)}
                        </Badge>
                        {assessment.requiresPin && (
                          <Badge
                            variant="outline"
                            className="text-[10px] py-0 font-normal gap-1"
                          >
                            <Key className="h-2.5 w-2.5 text-amber-500" />
                            PIN
                          </Badge>
                        )}
                      </div>
                      {assessment.status === "active" && (
                        <span className="flex h-2 w-2 animate-pulse rounded-full bg-green-500" />
                      )}
                    </div>
                    <CardTitle className="line-clamp-1">
                      {assessment.title}
                    </CardTitle>
                    <CardDescription className="line-clamp-2 min-h-[40px]">
                      {assessment.description || "No description provided."}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex-1 space-y-4">
                    <div className="grid grid-cols-2 gap-4 text-sm text-neutral-600 dark:text-neutral-400">
                      <div className="col-span-2 flex items-start gap-2">
                        <Calendar className="mt-0.5 h-4 w-4" />
                        <div className="leading-tight">
                          <span className="font-bold">Starts At:</span>{" "}
                          <LocalDateTimeText
                            value={assessment.startTime}
                            options={{
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                              timeZoneName: "short",
                            }}
                          />
                        </div>
                      </div>
                      <div className="col-span-2 flex items-start gap-2">
                        <Calendar className="mt-0.5 h-4 w-4" />
                        <div className="leading-tight">
                          <span className="font-bold">Ends At:</span>{" "}
                          <LocalDateTimeText
                            value={assessment.endTime}
                            options={{
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                              timeZoneName: "short",
                            }}
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Timer className="h-4 w-4" />
                        <span>{assessment.durationMinutes} mins</span>
                      </div>
                      {assessment.totalMarks ? (
                        <div className="flex items-center gap-2">
                          <Trophy className="h-4 w-4" />
                          <span>{assessment.totalMarks} Total Marks</span>
                        </div>
                      ) : null}
                      {assessment.questionCount ? (
                        <div className="flex items-center gap-2">
                          <LayoutList className="h-4 w-4" />
                          <span>
                            {assessment.partsCount
                              ? `${assessment.partsCount} ${assessment.partsCount === 1 ? "Part" : "Parts"} • `
                              : ""}
                            {assessment.questionCount} Questions
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </CardContent>
                  <CardFooter>
                    <ExamCardAction
                      examId={assessment.id}
                      status={assessment.status}
                      effectiveStart={assessment.startTime}
                      isSubmitted={assessment.attemptStatus === "completed"}
                      isInProgress={assessment.attemptStatus === "in_progress"}
                      serverNowMs={serverNowMs}
                      attendanceBlockedReason={
                        assessment.attendanceBlockedReason
                      }
                      resultsHref={`/assessments/${folderId || assessment.lab?.id || "general"}/${assessment.id}/results`}
                    />
                  </CardFooter>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
