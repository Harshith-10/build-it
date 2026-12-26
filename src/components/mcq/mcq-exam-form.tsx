"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  PlusCircle,
  Save,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";
import { useEffect, useState } from "react";
import {
  type FieldErrors,
  useFieldArray,
  useForm,
} from "react-hook-form";
import { toast } from "sonner";
import * as z from "zod";
import { getAvailableFaculty } from "@/actions/admin/exams";
import { upsertMcqExam } from "@/actions/admin/mcq";
import { FacultySelect } from "@/components/admin/exams/form-sections/faculty-select";
import {
  type Group,
  GroupSelectionDialog,
} from "@/components/admin/exams/group-selection-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DateTimePicker } from "@/components/ui/date-time-picker";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type {
  McqDifficulty,
  McqOptionKey,
  McqQuestionType,
  McqStrategyConfig,
  McqStrategyType,
} from "@/db/schema/mcq";
import {
  downloadMcqSampleTemplate,
  type McqParseError,
  type McqQuestionInput,
  type McqShuffleMode,
  parseMcqWorkbook,
  resolveCorrectOptions,
  resolveMcqDifficulty,
  resolveQuestionType,
  validateMcqPoolSplit,
} from "@/lib/mcq";

const mcqFormSchema = z.object({
  id: z.string().optional(),
  title: z.string().min(3, "Title must be at least 3 characters"),
  description: z.string().default(""),
  startTime: z.string().min(1, "Start time is required"),
  endTime: z.string().min(1, "End time is required"),
  timePerQuestionMinutes: z.coerce
    .number()
    .positive("Time per question must be greater than 0"),
  strategyType: z.enum(["random_n", "difficulty_mix"]).default("random_n"),
  strategyConfig: z
    .object({
      easy: z.coerce.number().min(0).default(0),
      medium: z.coerce.number().min(0).default(0),
      hard: z.coerce.number().min(0).default(0),
    })
    .default({ easy: 0, medium: 0, hard: 0 }),
  questionCount: z.coerce.number().min(0).default(30),
  marksPerQuestion: z.coerce
    .number()
    .positive("Marks per question must be greater than 0"),
  shuffleMode: z.enum(["both", "questions_only", "options_only", "none"]),
  requireShieldIt: z.boolean().default(true),
  assignments: z
    .array(
      z.object({
        groupId: z.string(),
        groupName: z.string().optional(),
        startTime: z.string().optional().nullable(),
        endTime: z.string().optional().nullable(),
        facultyIds: z.array(z.string()).default([]),
      }),
    )
    .default([]),
});

type McqFormInput = z.input<typeof mcqFormSchema>;
type McqFormValues = z.output<typeof mcqFormSchema>;

export interface McqExamInitialData {
  id: string;
  title: string;
  description: string | null;
  startTime: Date | string;
  endTime: Date | string;
  durationMinutes?: number;
  timePerQuestionMinutes?: number | null;
  strategyType?: McqStrategyType;
  strategyConfig?: McqStrategyConfig | null;
  questionCount: number;
  marksPerQuestion: number;
  shuffleMode: McqShuffleMode;
  requireShieldIt?: boolean;
  hasAttempts?: boolean;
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
    difficulty?: McqDifficulty | string;
    questionType?: McqQuestionType;
    correctOption: McqOptionKey;
    correctOptions?: McqOptionKey[];
  }>;
  groups: Array<{
    groupId: string;
    group: { id: string; name: string };
    startTime: Date | string | null;
    endTime: Date | string | null;
    facultyIds: string[];
  }>;
}

function getTabLabelForMcqField(fieldName: string): string {
  if (
    fieldName === "title" ||
    fieldName === "description" ||
    fieldName === "startTime" ||
    fieldName === "endTime"
  ) {
    return "Basic Details";
  }
  if (fieldName === "assignments") {
    return "Assignments";
  }
  return "Questions & Grading";
}

function collectErrorMessages(err: unknown, out: string[] = []): string[] {
  if (!err || typeof err !== "object") return out;
  if ("message" in err && typeof err.message === "string" && err.message) {
    out.push(err.message);
    return out;
  }
  if (Array.isArray(err)) {
    for (const item of err) {
      collectErrorMessages(item, out);
    }
    return out;
  }
  for (const val of Object.values(err)) {
    collectErrorMessages(val, out);
  }
  return out;
}

export function McqExamForm({
  initialData,
  basePath = "/admin",
}: {
  initialData?: McqExamInitialData;
  basePath?: "/admin" | "/faculty";
}) {
  const router = useRouter();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [availableFaculty, setAvailableFaculty] = useState<
    Array<{
      id: string;
      name: string | null;
      email: string;
      username: string | null;
    }>
  >([]);
  const [uploadedQuestions, setUploadedQuestions] = useState<
    McqQuestionInput[]
  >([]);
  const [uploadErrors, setUploadErrors] = useState<McqParseError[]>([]);
  const [uploadedFileName, setUploadedFileName] = useState<string>("");
  const [openGroupDialog, setOpenGroupDialog] = useState(false);
  const [groupSearch, setGroupSearch] = useState("");
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    getAvailableFaculty().then(setAvailableFaculty).catch(console.error);
  }, []);

  const form = useForm<McqFormInput, unknown, McqFormValues>({
    resolver: zodResolver(mcqFormSchema),
    defaultValues: initialData
      ? {
          id: initialData.id,
          title: initialData.title,
          description: initialData.description || "",
          startTime: new Date(initialData.startTime).toISOString(),
          endTime: new Date(initialData.endTime).toISOString(),
          timePerQuestionMinutes:
            initialData.timePerQuestionMinutes &&
            initialData.timePerQuestionMinutes > 0
              ? initialData.timePerQuestionMinutes
              : initialData.durationMinutes && initialData.questionCount > 0
                ? Number(
                    (
                      initialData.durationMinutes / initialData.questionCount
                    ).toFixed(2),
                  )
                : 1.5,
          strategyType:
            initialData.strategyType === "difficulty_mix"
              ? "difficulty_mix"
              : "random_n",
          strategyConfig: {
            easy: initialData.strategyConfig?.easy ?? 0,
            medium: initialData.strategyConfig?.medium ?? 0,
            hard: initialData.strategyConfig?.hard ?? 0,
          },
          questionCount: initialData.questionCount,
          marksPerQuestion: initialData.marksPerQuestion,
          shuffleMode: initialData.shuffleMode,
          requireShieldIt: initialData.requireShieldIt ?? true,
          assignments: initialData.groups.map((g) => ({
            groupId: g.groupId,
            groupName: g.group.name,
            startTime: g.startTime ? new Date(g.startTime).toISOString() : "",
            endTime: g.endTime ? new Date(g.endTime).toISOString() : "",
            facultyIds: g.facultyIds || [],
          })),
        }
      : {
          title: "",
          description: "",
          startTime: "",
          endTime: "",
          timePerQuestionMinutes: 1.5,
          strategyType: "random_n",
          strategyConfig: { easy: 10, medium: 10, hard: 10 },
          questionCount: 30,
          marksPerQuestion: 1,
          shuffleMode: "both",
          requireShieldIt: true,
          assignments: [],
        },
  });

  const assignmentFieldArray = useFieldArray({
    control: form.control,
    name: "assignments",
  });

  const existingPool: McqQuestionInput[] = (initialData?.questions || []).map(
    (q) => {
      const correctOptions = resolveCorrectOptions(q);
      return {
        questionText: q.questionText,
        optionA: q.optionA,
        optionB: q.optionB,
        optionC: q.optionC,
        optionD: q.optionD,
        optionE: q.optionE ?? null,
        optionF: q.optionF ?? null,
        difficulty: resolveMcqDifficulty(q.difficulty),
        questionType: resolveQuestionType({
          questionType: q.questionType,
          correctOptions,
        }),
        correctOption: correctOptions[0],
        correctOptions,
      };
    },
  );

  const activePool =
    uploadedQuestions.length > 0 ? uploadedQuestions : existingPool;

  const strategyTypeVal = form.watch("strategyType") ?? "random_n";
  const easyCountVal = Math.max(
    0,
    Math.floor(Number(form.watch("strategyConfig.easy") || 0)),
  );
  const mediumCountVal = Math.max(
    0,
    Math.floor(Number(form.watch("strategyConfig.medium") || 0)),
  );
  const hardCountVal = Math.max(
    0,
    Math.floor(Number(form.watch("strategyConfig.hard") || 0)),
  );
  const rawQuestionCountVal = Math.max(
    0,
    Math.floor(Number(form.watch("questionCount") || 0)),
  );
  const questionCountVal =
    strategyTypeVal === "difficulty_mix"
      ? easyCountVal + mediumCountVal + hardCountVal
      : rawQuestionCountVal;
  const marksPerQVal = Number(form.watch("marksPerQuestion") || 0);
  const timePerQuestionVal = Number(form.watch("timePerQuestionMinutes") || 0);
  const totalDurationMinutes =
    questionCountVal > 0 && timePerQuestionVal > 0
      ? Math.max(1, Math.ceil(questionCountVal * timePerQuestionVal))
      : 0;
  const totalMarksPreview = Number(
    (questionCountVal * marksPerQVal).toFixed(2),
  );
  const poolSplit = validateMcqPoolSplit(
    activePool,
    questionCountVal,
    strategyTypeVal,
    { easy: easyCountVal, medium: mediumCountVal, hard: hardCountVal },
  );

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    if (initialData?.hasAttempts) {
      toast.error(
        "Cannot replace question bank because students have already attempted this exam.",
      );
      return;
    }

    try {
      const buffer = await file.arrayBuffer();
      const result = parseMcqWorkbook(buffer);
      setUploadedFileName(file.name);
      setUploadedQuestions(result.questions);
      setUploadErrors(result.errors);

      if (result.questions.length === 0) {
        toast.error("No valid MCQ rows found in the uploaded file.");
      } else {
        toast.success(
          `Loaded ${result.questions.length} valid question${result.questions.length === 1 ? "" : "s"} from ${file.name}.`,
        );
        const currentStrategy = form.getValues("strategyType") ?? "random_n";
        if (currentStrategy === "random_n") {
          const currentCount = Number(form.getValues("questionCount") || 0);
          if (currentCount > result.questions.length || currentCount < 1) {
            form.setValue("questionCount", result.questions.length);
          }
        }
      }
    } catch (err) {
      console.error(err);
      toast.error("Failed to parse file. Please upload a valid .csv or .xlsx.");
    }
  };

  const handleSelectGroups = (selectedGroups: Group[]) => {
    selectedGroups.forEach((group) => {
      if (
        !assignmentFieldArray.fields.some((field) => field.groupId === group.id)
      ) {
        assignmentFieldArray.append({
          groupId: group.id,
          groupName: group.name,
          startTime: "",
          endTime: "",
          facultyIds: [],
        });
      }
    });
  };

  const onSubmit = async (data: McqFormValues) => {
    if (activePool.length === 0) {
      toast.error(
        "Questions & Grading: Please upload a CSV or XLSX question bank.",
      );
      return;
    }

    const effectiveStrategy: McqStrategyType =
      data.strategyType === "difficulty_mix" ? "difficulty_mix" : "random_n";
    const easyTarget = Math.max(
      0,
      Math.floor(Number(data.strategyConfig?.easy ?? 0)),
    );
    const mediumTarget = Math.max(
      0,
      Math.floor(Number(data.strategyConfig?.medium ?? 0)),
    );
    const hardTarget = Math.max(
      0,
      Math.floor(Number(data.strategyConfig?.hard ?? 0)),
    );
    const effectiveQuestionCount =
      effectiveStrategy === "difficulty_mix"
        ? easyTarget + mediumTarget + hardTarget
        : Math.max(0, Math.floor(Number(data.questionCount)));

    const effectiveStrategyConfig: McqStrategyConfig =
      effectiveStrategy === "difficulty_mix"
        ? { easy: easyTarget, medium: mediumTarget, hard: hardTarget }
        : { count: effectiveQuestionCount };

    if (effectiveQuestionCount < 1) {
      toast.error(
        effectiveStrategy === "difficulty_mix"
          ? "Questions & Grading: Total Easy + Medium + Hard questions must be at least 1."
          : "Questions & Grading: Number of questions must be at least 1.",
      );
      return;
    }

    const submitSplit = validateMcqPoolSplit(
      activePool,
      effectiveQuestionCount,
      effectiveStrategy,
      effectiveStrategyConfig,
    );
    if (!submitSplit.valid) {
      toast.error(
        `Questions & Grading: ${submitSplit.error || "Question bank does not match strategy counts."}`,
      );
      return;
    }
    if (new Date(data.endTime) <= new Date(data.startTime)) {
      form.setError("endTime", {
        message: "End time must be after start time.",
      });
      toast.error("Basic Details: End time must be after start time.");
      return;
    }
    if (data.assignments.length === 0) {
      toast.error("Assignments: Please assign at least one group/section.");
      return;
    }

    const computedDurationMinutes = Math.max(
      1,
      Math.ceil(effectiveQuestionCount * data.timePerQuestionMinutes),
    );

    setIsSubmitting(true);
    try {
      const res = await upsertMcqExam({
        ...data,
        strategyType: effectiveStrategy,
        strategyConfig: effectiveStrategyConfig,
        questionCount: effectiveQuestionCount,
        durationMinutes: computedDurationMinutes,
        questions: uploadedQuestions.length > 0 ? uploadedQuestions : undefined,
      });

      if (res.success) {
        toast.success(
          initialData
            ? "MCQ exam updated successfully."
            : "MCQ exam created successfully.",
        );
        router.push(`${basePath}/mcq`);
        router.refresh();
      } else {
        toast.error(res.error || "Failed to save MCQ exam.");
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredAssignmentIndices = assignmentFieldArray.fields
    .map((field, index) => ({ field, index }))
    .filter(({ field }) =>
      !groupSearch.trim()
        ? true
        : (field.groupName || "")
            .toLowerCase()
            .includes(groupSearch.trim().toLowerCase()),
    );

  const onInvalid = (errors: FieldErrors<McqFormInput>) => {
    const items: string[] = [];
    for (const [fieldKey, errValue] of Object.entries(errors)) {
      const tabLabel = getTabLabelForMcqField(fieldKey);
      for (const message of collectErrorMessages(errValue)) {
        items.push(`${tabLabel}: ${message}`);
      }
    }

    if (items.length === 0) {
      toast.error("Please fix the validation errors before saving.");
      return;
    }

    toast.error(items[0], {
      description:
        items.length > 1 ? items.slice(1, 4).join(" • ") : undefined,
    });
  };

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit, onInvalid)}
        className="flex flex-col h-full w-full min-h-0"
      >
        <Tabs defaultValue="basic" className="flex-1 flex flex-col min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4 shrink-0">
            <TabsList>
              <TabsTrigger value="basic">Basic Details</TabsTrigger>
              <TabsTrigger value="questions">
                Questions &amp; Grading
              </TabsTrigger>
              <TabsTrigger value="assignments">Assignments</TabsTrigger>
            </TabsList>

            <div className="flex items-center gap-2">
              <Badge variant="outline" className="py-1.5 px-3 font-medium">
                {questionCountVal || 0} Qs • {timePerQuestionVal || 0} min/Q (
                {totalDurationMinutes} min total) • {totalMarksPreview} Marks •
                No Negative Marking
              </Badge>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? (
                  <Loader2 className="animate-spin mr-2 h-4 w-4" />
                ) : (
                  <Save className="mr-2 h-4 w-4" />
                )}
                Save MCQ Exam
              </Button>
            </div>
          </div>

          <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
            {/* TAB 1: BASIC DETAILS */}
            <TabsContent
              value="basic"
              className="mt-0 h-full flex flex-col data-[state=inactive]:hidden"
            >
              <div className="h-full overflow-y-auto pr-1">
                <Card>
                  <CardHeader>
                    <CardTitle>Basic Details</CardTitle>
                    <CardDescription>
                      Configure MCQ examination title, instructions, and
                      schedule window.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <FormField
                      control={form.control}
                      name="title"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Exam Title *</FormLabel>
                          <FormControl>
                            <Input
                              placeholder="e.g. Data Structures Mid-Term MCQ"
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name="description"
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>Exam Instructions</FormLabel>
                          <FormControl>
                            <Textarea
                              placeholder="Optional syllabus or exam instructions..."
                              rows={3}
                              {...field}
                            />
                          </FormControl>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <FormField
                        control={form.control}
                        name="startTime"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Start Time (Login Start Time) *</FormLabel>
                            <DateTimePicker
                              value={field.value}
                              onChange={field.onChange}
                              placeholder="Select start time"
                            />
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="endTime"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>End Time (Login End Time) *</FormLabel>
                            <DateTimePicker
                              value={field.value}
                              onChange={field.onChange}
                              placeholder="Select end time"
                            />
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                    <FormField
                      control={form.control}
                      name="requireShieldIt"
                      render={({ field }) => (
                        <FormItem className="flex flex-row items-center justify-between rounded-lg border p-4 shadow-xs">
                          <div className="space-y-0.5">
                            <FormLabel className="text-base font-semibold flex items-center gap-2">
                              <ShieldCheck className="h-5 w-5 text-primary" />
                              Require ShieldIt Extension Proctoring
                            </FormLabel>
                            <FormDescription className="text-xs text-muted-foreground">
                              Enforces secure environment: pauses unauthorized
                              extensions/AI assistants, detects secondary
                              monitors, and monitors tab focus.
                            </FormDescription>
                          </div>
                          <FormControl>
                            <Switch
                              checked={field.value}
                              onCheckedChange={field.onChange}
                            />
                          </FormControl>
                        </FormItem>
                      )}
                    />
                    <p className="text-xs text-muted-foreground">
                      Times are selected in your local timezone and stored as
                      exact UTC timestamps.
                    </p>
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            {/* TAB 2: QUESTIONS & GRADING */}
            <TabsContent
              value="questions"
              className="mt-0 h-full flex flex-col data-[state=inactive]:hidden"
            >
              <div className="h-full overflow-y-auto pr-1 space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle>Question Selection &amp; Grading</CardTitle>
                    <CardDescription>
                      Choose Random N or Difficulty-Based sampling, fixed time
                      per question (auto-computes total duration &amp;
                      auto-advances), marks per question (no negative marking),
                      and shuffle mode.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                      <FormField
                        control={form.control}
                        name="strategyType"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Strategy Type *</FormLabel>
                            <Select
                              value={field.value}
                              onValueChange={field.onChange}
                            >
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue placeholder="Select strategy" />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                <SelectItem value="random_n">
                                  Random N Questions
                                </SelectItem>
                                <SelectItem value="difficulty_mix">
                                  Difficulty Based (E / M / H)
                                </SelectItem>
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground">
                              {strategyTypeVal === "difficulty_mix"
                                ? `Total: ${questionCountVal} questions across Easy/Medium/Hard.`
                                : "Samples N random questions per student."}
                            </p>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="marksPerQuestion"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Marks per Question *</FormLabel>
                            <FormControl>
                              <Input
                                type="number"
                                min={0.5}
                                step={0.5}
                                value={
                                  typeof field.value === "number"
                                    ? field.value
                                    : ""
                                }
                                onChange={(e) =>
                                  field.onChange(Number(e.target.value))
                                }
                              />
                            </FormControl>
                            <p className="text-xs text-muted-foreground">
                              Total Marks: {totalMarksPreview} (No negative
                              marking)
                            </p>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="shuffleMode"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Shuffle Mode *</FormLabel>
                            <Select
                              value={field.value}
                              onValueChange={field.onChange}
                            >
                              <FormControl>
                                <SelectTrigger>
                                  <SelectValue placeholder="Select shuffle mode" />
                                </SelectTrigger>
                              </FormControl>
                              <SelectContent>
                                <SelectItem value="both">
                                  Both Questions &amp; Options
                                </SelectItem>
                                <SelectItem value="questions_only">
                                  Only Questions
                                </SelectItem>
                                <SelectItem value="options_only">
                                  Only Options
                                </SelectItem>
                                <SelectItem value="none">No Shuffle</SelectItem>
                              </SelectContent>
                            </Select>
                            <p className="text-xs text-muted-foreground">
                              Controls per-student randomization order.
                            </p>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="timePerQuestionMinutes"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Time per Question (Min) *</FormLabel>
                            <FormControl>
                              <Input
                                type="number"
                                min={0.25}
                                step={0.25}
                                value={
                                  typeof field.value === "number" &&
                                  !Number.isNaN(field.value)
                                    ? field.value
                                    : ""
                                }
                                onChange={(e) =>
                                  field.onChange(Number(e.target.value))
                                }
                              />
                            </FormControl>
                            <p className="text-xs text-muted-foreground">
                              {timePerQuestionVal > 0
                                ? `Total Duration: ${totalDurationMinutes} min (${Math.round(timePerQuestionVal * 60)}s/Q • auto-advances)`
                                : "Enter minutes per question (e.g. 0.5, 1, 1.5)."}
                            </p>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>

                    {strategyTypeVal === "random_n" ? (
                      <div className="max-w-xs">
                        <FormField
                          control={form.control}
                          name="questionCount"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>
                                No. of Questions (Random N) *
                              </FormLabel>
                              <FormControl>
                                <Input
                                  type="number"
                                  min={1}
                                  max={
                                    activePool.length > 0
                                      ? activePool.length
                                      : undefined
                                  }
                                  value={
                                    typeof field.value === "number"
                                      ? field.value
                                      : ""
                                  }
                                  onChange={(e) =>
                                    field.onChange(Number(e.target.value))
                                  }
                                />
                              </FormControl>
                              <p className="text-xs text-muted-foreground">
                                {activePool.length > 0
                                  ? `Pool has ${activePool.length} questions (${poolSplit.singleCount} single, ${poolSplit.multiCount} multi). Prefers ~60/40 mix when available.`
                                  : "Randomly selects N questions per student."}
                              </p>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 rounded-lg border bg-muted/20 p-4">
                        <FormField
                          control={form.control}
                          name="strategyConfig.easy"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Easy Questions *</FormLabel>
                              <FormControl>
                                <Input
                                  type="number"
                                  min={0}
                                  max={
                                    activePool.length > 0
                                      ? poolSplit.easyCount
                                      : undefined
                                  }
                                  value={
                                    typeof field.value === "number"
                                      ? field.value
                                      : ""
                                  }
                                  onChange={(e) =>
                                    field.onChange(Number(e.target.value))
                                  }
                                />
                              </FormControl>
                              <p className="text-xs text-muted-foreground">
                                Available in pool: {poolSplit.easyCount}
                              </p>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="strategyConfig.medium"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Medium Questions *</FormLabel>
                              <FormControl>
                                <Input
                                  type="number"
                                  min={0}
                                  max={
                                    activePool.length > 0
                                      ? poolSplit.mediumCount
                                      : undefined
                                  }
                                  value={
                                    typeof field.value === "number"
                                      ? field.value
                                      : ""
                                  }
                                  onChange={(e) =>
                                    field.onChange(Number(e.target.value))
                                  }
                                />
                              </FormControl>
                              <p className="text-xs text-muted-foreground">
                                Available in pool: {poolSplit.mediumCount}
                              </p>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <FormField
                          control={form.control}
                          name="strategyConfig.hard"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Hard Questions *</FormLabel>
                              <FormControl>
                                <Input
                                  type="number"
                                  min={0}
                                  max={
                                    activePool.length > 0
                                      ? poolSplit.hardCount
                                      : undefined
                                  }
                                  value={
                                    typeof field.value === "number"
                                      ? field.value
                                      : ""
                                  }
                                  onChange={(e) =>
                                    field.onChange(Number(e.target.value))
                                  }
                                />
                              </FormControl>
                              <p className="text-xs text-muted-foreground">
                                Available in pool: {poolSplit.hardCount}
                              </p>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                    )}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader className="flex flex-row items-start justify-between gap-4">
                    <div>
                      <CardTitle>Upload Question Bank (CSV / XLSX)</CardTitle>
                      <CardDescription>
                        Required columns:{" "}
                        <code className="font-mono text-xs">
                          question, option_a, option_b, option_c, option_d,
                          correct_option, difficulty_level
                        </code>{" "}
                        (optional:{" "}
                        <code className="font-mono text-xs">
                          option_e, option_f, question_type
                        </code>
                        ; use <code className="font-mono text-xs">easy</code>,{" "}
                        <code className="font-mono text-xs">medium</code>,{" "}
                        <code className="font-mono text-xs">hard</code> and{" "}
                        <code className="font-mono text-xs">B</code> or{" "}
                        <code className="font-mono text-xs">A,C</code>).
                      </CardDescription>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="gap-1.5 shrink-0"
                      onClick={downloadMcqSampleTemplate}
                    >
                      <Download className="h-4 w-4" />
                      Download Sample .xlsx
                    </Button>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0] ?? null;
                        handleFileChange(file);
                        e.target.value = "";
                      }}
                    />

                    <button
                      type="button"
                      disabled={Boolean(initialData?.hasAttempts)}
                      onClick={() => fileInputRef.current?.click()}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const file = e.dataTransfer.files?.[0] ?? null;
                        handleFileChange(file);
                      }}
                      className="w-full border-2 border-dashed rounded-lg p-6 text-center hover:border-primary/60 hover:bg-muted/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                    >
                      <div className="flex flex-col items-center gap-2">
                        <Upload className="h-7 w-7 text-muted-foreground" />
                        <div className="text-sm font-medium">
                          {initialData?.hasAttempts
                            ? "Question bank locked (students have already attempted)"
                            : "Click or drag & drop your .xlsx or .csv file here"}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          Supports 4–6 options (A–D required, E &amp; F
                          optional), single &amp; multi-correct, and
                          easy/medium/hard difficulty levels
                        </div>
                      </div>
                    </button>

                    {uploadErrors.length > 0 && (
                      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 space-y-1.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-destructive">
                          <AlertCircle className="h-4 w-4" />
                          {uploadErrors.length} row(s) skipped due to validation
                          errors:
                        </div>
                        <ul className="text-xs text-destructive/90 space-y-0.5 max-h-28 overflow-y-auto pl-6 list-disc">
                          {uploadErrors.map((err) => (
                            <li key={`${err.row}-${err.message}`}>
                              Row {err.row}: {err.message}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {activePool.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 font-medium text-emerald-600 dark:text-emerald-400">
                            <CheckCircle2 className="h-4 w-4" />
                            <span>
                              {uploadedFileName
                                ? `${uploadedFileName}: ${activePool.length} valid questions ready`
                                : `${activePool.length} questions currently stored in this exam`}{" "}
                              ({poolSplit.singleCount} single,{" "}
                              {poolSplit.multiCount} multi · Easy:{" "}
                              {poolSplit.easyCount}, Medium:{" "}
                              {poolSplit.mediumCount}, Hard:{" "}
                              {poolSplit.hardCount})
                            </span>
                          </div>
                          <Badge variant="secondary" className="gap-1">
                            <FileSpreadsheet className="h-3 w-3" />
                            Showing all {activePool.length} questions
                          </Badge>
                        </div>

                        {!poolSplit.valid && poolSplit.error && (
                          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
                            <AlertCircle className="h-4 w-4 shrink-0" />
                            <span>{poolSplit.error}</span>
                          </div>
                        )}

                        <div className="border rounded-lg overflow-hidden max-h-80 overflow-y-auto">
                          <Table>
                            <TableHeader>
                              <TableRow>
                                <TableHead className="w-12">#</TableHead>
                                <TableHead>Question</TableHead>
                                <TableHead>Options</TableHead>
                                <TableHead className="w-24 text-center">
                                  Difficulty
                                </TableHead>
                                <TableHead className="w-20 text-center">
                                  Type
                                </TableHead>
                                <TableHead className="w-28 text-center">
                                  Correct
                                </TableHead>
                              </TableRow>
                            </TableHeader>
                            <TableBody>
                              {activePool.map((q, idx) => (
                                <TableRow
                                  key={`${idx}-${q.questionText.slice(0, 20)}`}
                                >
                                  <TableCell className="text-xs text-muted-foreground">
                                    {idx + 1}
                                  </TableCell>
                                  <TableCell className="text-xs max-w-md whitespace-pre-wrap">
                                    {q.questionText}
                                  </TableCell>
                                  <TableCell className="text-xs text-muted-foreground space-y-0.5">
                                    <div>
                                      <span className="font-semibold">A:</span>{" "}
                                      {q.optionA}
                                    </div>
                                    <div>
                                      <span className="font-semibold">B:</span>{" "}
                                      {q.optionB}
                                    </div>
                                    <div>
                                      <span className="font-semibold">C:</span>{" "}
                                      {q.optionC}
                                    </div>
                                    <div>
                                      <span className="font-semibold">D:</span>{" "}
                                      {q.optionD}
                                    </div>
                                    {q.optionE?.trim() && (
                                      <div>
                                        <span className="font-semibold">
                                          E:
                                        </span>{" "}
                                        {q.optionE}
                                      </div>
                                    )}
                                    {q.optionF?.trim() && (
                                      <div>
                                        <span className="font-semibold">
                                          F:
                                        </span>{" "}
                                        {q.optionF}
                                      </div>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <Badge
                                      variant="outline"
                                      className="text-[10px] capitalize"
                                    >
                                      {q.difficulty}
                                    </Badge>
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <Badge
                                      variant={
                                        q.questionType === "multi"
                                          ? "default"
                                          : "secondary"
                                      }
                                      className="text-[10px] capitalize"
                                    >
                                      {q.questionType}
                                    </Badge>
                                  </TableCell>
                                  <TableCell className="text-center">
                                    <Badge
                                      variant="outline"
                                      className="font-mono"
                                    >
                                      {q.correctOptions.join(", ")}
                                    </Badge>
                                  </TableCell>
                                </TableRow>
                              ))}
                            </TableBody>
                          </Table>
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            {/* TAB 3: ASSIGNMENTS (GROUPS + SEARCH + FACULTY PER GROUP, NO PIN) */}
            <TabsContent
              value="assignments"
              className="mt-0 h-full flex flex-col data-[state=inactive]:hidden"
            >
              <Card className="flex flex-col min-h-0 h-full">
                <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <CardTitle>Section &amp; Faculty Assignments</CardTitle>
                    <CardDescription>
                      Search and select student groups, optionally override
                      schedule window, and assign faculty per group.
                    </CardDescription>
                  </div>
                  {assignmentFieldArray.fields.length > 0 && (
                    <div className="relative w-full sm:w-64">
                      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                      <Input
                        placeholder="Filter assigned groups..."
                        value={groupSearch}
                        onChange={(e) => setGroupSearch(e.target.value)}
                        className="pl-8 h-9 text-xs"
                      />
                    </div>
                  )}
                </CardHeader>
                <CardContent className="overflow-y-auto space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {filteredAssignmentIndices.map(({ field, index }) => (
                      <Card
                        key={field.id}
                        className="p-4 flex flex-col justify-between overflow-hidden"
                      >
                        <div>
                          <div className="flex justify-between items-start mb-3">
                            <h4 className="font-semibold text-lg truncate pr-2">
                              {field.groupName || "Group"}
                            </h4>
                            <Button
                              type="button"
                              variant="destructive"
                              size="icon-sm"
                              onClick={() => assignmentFieldArray.remove(index)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </div>

                          <div className="flex flex-col gap-3">
                            <FormField
                              control={form.control}
                              name={`assignments.${index}.startTime`}
                              render={({ field: startField }) => (
                                <FormItem>
                                  <FormLabel className="text-xs">
                                    Override Start (Login Start Time)
                                  </FormLabel>
                                  <DateTimePicker
                                    value={startField.value || ""}
                                    onChange={startField.onChange}
                                    placeholder="Same as exam"
                                  />
                                </FormItem>
                              )}
                            />

                            <FormField
                              control={form.control}
                              name={`assignments.${index}.endTime`}
                              render={({ field: endField }) => (
                                <FormItem>
                                  <FormLabel className="text-xs">
                                    Override End (Login End Time)
                                  </FormLabel>
                                  <DateTimePicker
                                    value={endField.value || ""}
                                    onChange={endField.onChange}
                                    placeholder="Same as exam"
                                  />
                                </FormItem>
                              )}
                            />

                            <FormField
                              control={form.control}
                              name={`assignments.${index}.facultyIds`}
                              render={({ field: facField }) => {
                                const assignedElsewhereMap = new Map<
                                  string,
                                  string
                                >();
                                const currentAssignments =
                                  form.getValues("assignments") || [];
                                currentAssignments.forEach((assign, i) => {
                                  if (
                                    i !== index &&
                                    assign.facultyIds?.length
                                  ) {
                                    for (const fId of assign.facultyIds) {
                                      if (fId) {
                                        assignedElsewhereMap.set(
                                          fId,
                                          assign.groupName ||
                                            `Section ${i + 1}`,
                                        );
                                      }
                                    }
                                  }
                                });

                                return (
                                  <FormItem>
                                    <FormLabel className="text-xs">
                                      Assigned Faculty
                                    </FormLabel>
                                    <FormControl>
                                      <FacultySelect
                                        availableFaculty={availableFaculty}
                                        selectedFacultyId={facField.value?.[0]}
                                        onSelect={(facId) =>
                                          facField.onChange(
                                            facId ? [facId] : [],
                                          )
                                        }
                                        assignedElsewhereMap={
                                          assignedElsewhereMap
                                        }
                                        placeholder="Select assigned faculty..."
                                      />
                                    </FormControl>
                                  </FormItem>
                                );
                              }}
                            />
                          </div>
                        </div>
                      </Card>
                    ))}

                    <Card
                      className="min-h-60 outline-none border-2 hover:border-ring border-dashed focus:border-ring flex items-center justify-center focus:bg-accent hover:bg-accent transition-all group cursor-pointer"
                      onClick={() => setOpenGroupDialog(true)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setOpenGroupDialog(true);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                    >
                      <div className="flex flex-col items-center gap-2 transition-all group-hover:scale-105">
                        <PlusCircle className="h-9 w-9 text-muted-foreground group-hover:text-foreground" />
                        <span className="text-muted-foreground group-hover:text-foreground font-medium text-sm">
                          Search &amp; Add Group
                        </span>
                      </div>
                    </Card>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          </div>
        </Tabs>
      </form>

      <GroupSelectionDialog
        open={openGroupDialog}
        onOpenChange={setOpenGroupDialog}
        onSelect={handleSelectGroups}
        selectedGroupIds={assignmentFieldArray.fields.map((f) => f.groupId)}
      />
    </Form>
  );
}
