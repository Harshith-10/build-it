import { ClipboardCheck, Pencil, Users } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/admin/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type { McqStrategyConfig, McqStrategyType } from "@/db/schema/mcq";
import { formatLocalDateTime, getLocalTimeZoneName } from "@/lib/date-time";
import { formatMcqShuffleMode } from "@/lib/mcq";
import { McqScheduleSectionDialog } from "./mcq-schedule-section-dialog";

function formatDate(value: Date | string | null | undefined) {
  if (!value) return "-";
  const date = new Date(value);
  const zone = getLocalTimeZoneName(date);
  const formatted = formatLocalDateTime(date, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "numeric",
  });
  return zone ? `${formatted} ${zone}` : formatted;
}

export function McqExamDetailsView({
  exam,
  basePath,
}: {
  exam: {
    id: string;
    title: string;
    description: string | null;
    startTime: Date | string;
    endTime: Date | string;
    durationMinutes: number;
    timePerQuestionMinutes?: number | null;
    strategyType?: McqStrategyType;
    strategyConfig?: McqStrategyConfig | null;
    questionCount: number;
    marksPerQuestion: number;
    totalMarks: number;
    poolSize: number;
    shuffleMode: string;
    requireShieldIt?: boolean;
    attendancePosted: boolean;
    hasAttempts: boolean;
    canManage: boolean;
    questions: Array<{
      id: string;
      questionOrder: number;
      questionText: string;
      optionA: string;
      optionB: string;
      optionC: string;
      optionD: string;
      optionE?: string | null;
      optionF?: string | null;
      difficulty?: string;
      questionType?: string;
      correctOption: string;
      correctOptions?: string[];
    }>;
    groups: Array<{
      groupId: string;
      group: { id: string; name: string };
      startTime: Date | string | null;
      endTime: Date | string | null;
      attendancePosted?: boolean;
      hasAttempts?: boolean;
      hasCustomQuestionBank?: boolean;
      poolSize?: number;
      questions?: Array<{
        id: string;
        questionOrder: number;
        questionText: string;
        optionA: string;
        optionB: string;
        optionC: string;
        optionD: string;
        optionE?: string | null;
        optionF?: string | null;
        difficulty?: string;
        questionType?: string;
        correctOption: string;
        correctOptions?: string[];
      }>;
      facultyList: Array<{ id: string; name: string | null; email: string }>;
    }>;
  };
  basePath: "/admin" | "/faculty";
}) {
  const scheduleSections = exam.groups.map((g) => ({
    groupId: g.groupId,
    groupName: g.group.name,
    startTime: g.startTime ?? exam.startTime,
    endTime: g.endTime ?? exam.endTime,
    hasAttempts: g.hasAttempts ?? exam.hasAttempts,
    hasCustomQuestionBank: g.hasCustomQuestionBank ?? false,
    currentQuestions: g.questions ?? exam.questions,
  }));

  return (
    <div className="flex flex-1 flex-col gap-6 min-h-0 overflow-y-auto pr-1">
      <PageHeader
        title={exam.title}
        description={
          exam.canManage
            ? "MCQ examination details, assigned sections, and question pool"
            : "Assigned MCQ section schedule, question bank, attendance, and submissions"
        }
        backHref={`${basePath}/mcq`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`${basePath}/mcq/${exam.id}/attendance`}>
              <Button variant="outline" size="sm" className="gap-1.5">
                <ClipboardCheck className="h-4 w-4" />
                Attendance
              </Button>
            </Link>
            <Link href={`${basePath}/mcq/${exam.id}/submissions`}>
              <Button variant="outline" size="sm" className="gap-1.5">
                <Users className="h-4 w-4" />
                Submissions
              </Button>
            </Link>
            {!exam.canManage && (
              <McqScheduleSectionDialog
                examId={exam.id}
                examTitle={exam.title}
                questionCount={exam.questionCount}
                strategyType={exam.strategyType}
                strategyConfig={exam.strategyConfig}
                sections={scheduleSections}
              />
            )}
            {exam.canManage && (
              <Link href={`${basePath}/mcq/${exam.id}/edit`}>
                <Button size="sm" className="gap-1.5">
                  <Pencil className="h-4 w-4" />
                  Edit
                </Button>
              </Link>
            )}
          </div>
        }
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Timeline</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div>
              <p className="text-muted-foreground text-xs">Default Start</p>
              <p className="font-medium">{formatDate(exam.startTime)}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">Default End</p>
              <p className="font-medium">{formatDate(exam.endTime)}</p>
            </div>
            <div>
              <p className="text-muted-foreground text-xs">Duration</p>
              <p className="font-medium">{exam.durationMinutes} minutes</p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Questions &amp; Grading</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Selection</span>
              <Badge variant="outline">
                {exam.strategyType === "difficulty_mix" && exam.strategyConfig
                  ? `Difficulty (${exam.strategyConfig.easy ?? 0}E/${exam.strategyConfig.medium ?? 0}M/${exam.strategyConfig.hard ?? 0}H) of ${exam.poolSize}`
                  : `Random ${exam.questionCount} of ${exam.poolSize}`}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Marks / Question</span>
              <span className="font-medium">{exam.marksPerQuestion}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Total Marks</span>
              <span className="font-semibold">
                {exam.totalMarks} (No negative marking)
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Shuffle Mode</span>
              <Badge variant="secondary">
                {formatMcqShuffleMode(exam.shuffleMode)}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">ShieldIt Proctoring</span>
              <Badge
                variant={
                  (exam.requireShieldIt ?? true) ? "default" : "secondary"
                }
              >
                {(exam.requireShieldIt ?? true) ? "Enabled" : "Disabled"}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">Time / Question</span>
              <span className="font-medium">
                {exam.timePerQuestionMinutes
                  ? `${exam.timePerQuestionMinutes} min (auto-advance)`
                  : `${Number((exam.durationMinutes / Math.max(1, exam.questionCount)).toFixed(2))} min`}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Assigned Sections</CardTitle>
            <CardDescription>
              {exam.groups.length} section{exam.groups.length === 1 ? "" : "s"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5 text-sm">
            {exam.groups.map((g) => (
              <div
                key={g.groupId}
                className="rounded-lg border p-2.5 space-y-1 bg-muted/30"
              >
                <div className="flex items-center justify-between gap-2 font-medium">
                  <span>{g.group.name}</span>
                  <div className="flex items-center gap-1.5">
                    {g.hasCustomQuestionBank && (
                      <Badge variant="secondary" className="text-[10px]">
                        Custom QB ({g.poolSize ?? g.questions?.length ?? 0})
                      </Badge>
                    )}
                    {g.attendancePosted && (
                      <Badge variant="outline" className="text-[10px]">
                        Attendance Posted
                      </Badge>
                    )}
                    <Badge variant="outline" className="text-[11px]">
                      {g.startTime || g.endTime ? "Custom Window" : "Default"}
                    </Badge>
                  </div>
                </div>
                <div className="text-xs text-muted-foreground">
                  {formatDate(g.startTime ?? exam.startTime)} →{" "}
                  {formatDate(g.endTime ?? exam.endTime)}
                </div>
                {g.facultyList.length > 0 && (
                  <div className="text-xs text-muted-foreground">
                    Faculty:{" "}
                    {g.facultyList.map((f) => f.name || f.email).join(", ")}
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      {exam.description && (
        <Card>
          <CardHeader>
            <CardTitle>Instructions</CardTitle>
          </CardHeader>
          <CardContent className="text-sm text-muted-foreground whitespace-pre-wrap">
            {exam.description}
          </CardContent>
        </Card>
      )}

      {exam.questions.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Uploaded Questions ({exam.questions.length})</CardTitle>
            <CardDescription>
              {exam.canManage
                ? "Default question pool scoped exclusively to this MCQ exam."
                : `Active question pool for ${exam.groups[0]?.group.name ?? "assigned section"}. Use Schedule & Edit above to update a specific section's question bank.`}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="border rounded-lg overflow-hidden max-h-96 overflow-y-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-12">#</TableHead>
                    <TableHead>Question</TableHead>
                    <TableHead>Options</TableHead>
                    <TableHead className="w-24 text-center">
                      Difficulty
                    </TableHead>
                    <TableHead className="w-20 text-center">Type</TableHead>
                    <TableHead className="w-28 text-center">Answer</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {exam.questions.map((q) => (
                    <TableRow key={q.id}>
                      <TableCell className="text-xs text-muted-foreground">
                        {q.questionOrder}
                      </TableCell>
                      <TableCell className="text-xs max-w-md whitespace-pre-wrap">
                        {q.questionText}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground space-y-0.5">
                        <div>A: {q.optionA}</div>
                        <div>B: {q.optionB}</div>
                        <div>C: {q.optionC}</div>
                        <div>D: {q.optionD}</div>
                        {q.optionE?.trim() && <div>E: {q.optionE}</div>}
                        {q.optionF?.trim() && <div>F: {q.optionF}</div>}
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge
                          variant="outline"
                          className="text-[10px] capitalize"
                        >
                          {q.difficulty ?? "medium"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge
                          variant={
                            q.questionType === "multi" ? "default" : "secondary"
                          }
                          className="text-[10px] capitalize"
                        >
                          {q.questionType ?? "single"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge variant="outline" className="font-mono">
                          {q.correctOptions && q.correctOptions.length > 0
                            ? q.correctOptions.join(", ")
                            : q.correctOption}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
