import { relations } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { departments } from "./departments";
import { userGroups } from "./groups";

export const mcqShuffleModeEnum = pgEnum("mcq_shuffle_mode", [
  "both",
  "questions_only",
  "options_only",
  "none",
]);

export const mcqOptionKeyEnum = pgEnum("mcq_option_key", [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
]);

export const mcqAttemptStatusEnum = pgEnum("mcq_attempt_status", [
  "not_started",
  "in_progress",
  "completed",
]);

export type McqOptionKey = "A" | "B" | "C" | "D" | "E" | "F";
export type McqQuestionType = "single" | "multi";
export type McqDifficulty = "easy" | "medium" | "hard";
export type McqStrategyType = "random_n" | "difficulty_mix";

export interface McqStrategyConfig {
  count?: number;
  easy?: number;
  medium?: number;
  hard?: number;
}

export interface McqAssignedQuestionSlot {
  questionId: string;
  optionOrder: McqOptionKey[];
}

export const mcqExams = pgTable("mcq_exams", {
  id: uuid("id").primaryKey().defaultRandom(),
  departmentId: uuid("department_id").references(() => departments.id, {
    onDelete: "set null",
  }),
  createdBy: text("created_by").references(() => user.id, {
    onDelete: "set null",
  }),
  title: text("title").notNull(),
  description: text("description"),
  startTime: timestamp("start_time").notNull(),
  endTime: timestamp("end_time").notNull(),
  durationMinutes: integer("duration_minutes").notNull(),
  timePerQuestionMinutes: doublePrecision("time_per_question_minutes"),
  strategyType: text("strategy_type")
    .$type<McqStrategyType>()
    .default("random_n")
    .notNull(),
  strategyConfig: jsonb("strategy_config").$type<McqStrategyConfig>(),
  questionCount: integer("question_count").notNull(),
  marksPerQuestion: doublePrecision("marks_per_question").default(1).notNull(),
  shuffleMode: mcqShuffleModeEnum("shuffle_mode").default("both").notNull(),
  requireShieldIt: boolean("require_shieldit").default(true).notNull(),
  attendancePosted: boolean("attendance_posted").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const mcqQuestions = pgTable("mcq_questions", {
  id: uuid("id").primaryKey().defaultRandom(),
  examId: uuid("exam_id")
    .notNull()
    .references(() => mcqExams.id, { onDelete: "cascade" }),
  groupId: uuid("group_id").references(() => userGroups.id, {
    onDelete: "cascade",
  }),
  questionOrder: integer("question_order").notNull(),
  questionText: text("question_text").notNull(),
  optionA: text("option_a").notNull(),
  optionB: text("option_b").notNull(),
  optionC: text("option_c").notNull(),
  optionD: text("option_d").notNull(),
  optionE: text("option_e"),
  optionF: text("option_f"),
  difficulty: text("difficulty")
    .$type<McqDifficulty>()
    .default("medium")
    .notNull(),
  questionType: text("question_type")
    .$type<McqQuestionType>()
    .default("single")
    .notNull(),
  correctOption: mcqOptionKeyEnum("correct_option").notNull(),
  correctOptions: jsonb("correct_options")
    .$type<McqOptionKey[]>()
    .default([])
    .notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const mcqExamGroups = pgTable(
  "mcq_exam_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    examId: uuid("exam_id")
      .notNull()
      .references(() => mcqExams.id, { onDelete: "cascade" }),
    groupId: uuid("group_id")
      .notNull()
      .references(() => userGroups.id, { onDelete: "cascade" }),
    startTime: timestamp("start_time"),
    endTime: timestamp("end_time"),
    attendancePosted: boolean("attendance_posted").default(false).notNull(),
    assignedAt: timestamp("assigned_at").defaultNow().notNull(),
  },
  (t) => [unique().on(t.examId, t.groupId)],
);

export const mcqExamGroupFaculty = pgTable(
  "mcq_exam_group_faculty",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    examId: uuid("exam_id")
      .notNull()
      .references(() => mcqExams.id, { onDelete: "cascade" }),
    groupId: uuid("group_id")
      .notNull()
      .references(() => userGroups.id, { onDelete: "cascade" }),
    facultyId: text("faculty_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    assignedAt: timestamp("assigned_at").defaultNow().notNull(),
  },
  (t) => [unique().on(t.examId, t.groupId, t.facultyId)],
);

export const mcqExamAttendance = pgTable(
  "mcq_exam_attendance",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    examId: uuid("exam_id")
      .notNull()
      .references(() => mcqExams.id, { onDelete: "cascade" }),
    groupId: uuid("group_id").references(() => userGroups.id, {
      onDelete: "cascade",
    }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    present: boolean("present").default(false).notNull(),
    markedAt: timestamp("marked_at").defaultNow().notNull(),
  },
  (t) => [unique().on(t.examId, t.groupId, t.userId)],
);

export const mcqAttempts = pgTable(
  "mcq_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    examId: uuid("exam_id")
      .notNull()
      .references(() => mcqExams.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    assignedQuestions: jsonb("assigned_questions")
      .$type<McqAssignedQuestionSlot[]>()
      .notNull(),
    status: mcqAttemptStatusEnum("status").default("not_started").notNull(),
    score: doublePrecision("score").default(0).notNull(),
    correctCount: integer("correct_count").default(0).notNull(),
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    malpracticeCount: integer("malpractice_count").default(0).notNull(),
    isTerminated: boolean("is_terminated").default(false).notNull(),
  },
  (t) => [unique().on(t.examId, t.userId)],
);

export const mcqAttemptAnswers = pgTable(
  "mcq_attempt_answers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => mcqAttempts.id, { onDelete: "cascade" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => mcqQuestions.id, { onDelete: "cascade" }),
    selectedOption: mcqOptionKeyEnum("selected_option"),
    selectedOptions: jsonb("selected_options")
      .$type<McqOptionKey[]>()
      .default([])
      .notNull(),
    markedForReview: boolean("marked_for_review").default(false).notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (t) => [unique().on(t.attemptId, t.questionId)],
);

export const mcqMalpracticeEvents = pgTable("mcq_malpractice_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  attemptId: uuid("attempt_id")
    .notNull()
    .references(() => mcqAttempts.id, { onDelete: "cascade" }),
  type: text("type").notNull(),
  details: text("details"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ─── Relations ───────────────────────────────────────────────────────────────

export const mcqExamsRelations = relations(mcqExams, ({ one, many }) => ({
  creator: one(user, {
    fields: [mcqExams.createdBy],
    references: [user.id],
  }),
  questions: many(mcqQuestions),
  groups: many(mcqExamGroups),
  groupFaculty: many(mcqExamGroupFaculty),
  attendance: many(mcqExamAttendance),
  attempts: many(mcqAttempts),
}));

export const mcqQuestionsRelations = relations(mcqQuestions, ({ one }) => ({
  exam: one(mcqExams, {
    fields: [mcqQuestions.examId],
    references: [mcqExams.id],
  }),
  group: one(userGroups, {
    fields: [mcqQuestions.groupId],
    references: [userGroups.id],
  }),
}));

export const mcqExamGroupsRelations = relations(mcqExamGroups, ({ one }) => ({
  exam: one(mcqExams, {
    fields: [mcqExamGroups.examId],
    references: [mcqExams.id],
  }),
  group: one(userGroups, {
    fields: [mcqExamGroups.groupId],
    references: [userGroups.id],
  }),
}));

export const mcqExamGroupFacultyRelations = relations(
  mcqExamGroupFaculty,
  ({ one }) => ({
    exam: one(mcqExams, {
      fields: [mcqExamGroupFaculty.examId],
      references: [mcqExams.id],
    }),
    group: one(userGroups, {
      fields: [mcqExamGroupFaculty.groupId],
      references: [userGroups.id],
    }),
    faculty: one(user, {
      fields: [mcqExamGroupFaculty.facultyId],
      references: [user.id],
    }),
  }),
);

export const mcqExamAttendanceRelations = relations(
  mcqExamAttendance,
  ({ one }) => ({
    exam: one(mcqExams, {
      fields: [mcqExamAttendance.examId],
      references: [mcqExams.id],
    }),
    group: one(userGroups, {
      fields: [mcqExamAttendance.groupId],
      references: [userGroups.id],
    }),
    user: one(user, {
      fields: [mcqExamAttendance.userId],
      references: [user.id],
    }),
  }),
);

export const mcqAttemptsRelations = relations(mcqAttempts, ({ one, many }) => ({
  exam: one(mcqExams, {
    fields: [mcqAttempts.examId],
    references: [mcqExams.id],
  }),
  user: one(user, {
    fields: [mcqAttempts.userId],
    references: [user.id],
  }),
  answers: many(mcqAttemptAnswers),
  malpracticeEvents: many(mcqMalpracticeEvents),
}));

export const mcqAttemptAnswersRelations = relations(
  mcqAttemptAnswers,
  ({ one }) => ({
    attempt: one(mcqAttempts, {
      fields: [mcqAttemptAnswers.attemptId],
      references: [mcqAttempts.id],
    }),
    question: one(mcqQuestions, {
      fields: [mcqAttemptAnswers.questionId],
      references: [mcqQuestions.id],
    }),
  }),
);

export const mcqMalpracticeEventsRelations = relations(
  mcqMalpracticeEvents,
  ({ one }) => ({
    attempt: one(mcqAttempts, {
      fields: [mcqMalpracticeEvents.attemptId],
      references: [mcqAttempts.id],
    }),
  }),
);
