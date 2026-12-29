import "dotenv/config";
import { sql } from "drizzle-orm";
import { db } from "../src/db";

async function main() {
  console.log("Creating MCQ Examinations enums and tables (idempotent)...");

  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "public"."mcq_attempt_status" AS ENUM('not_started', 'in_progress', 'completed');
    EXCEPTION WHEN duplicate_object THEN null;
    END $$;
  `);

  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "public"."mcq_option_key" AS ENUM('A', 'B', 'C', 'D', 'E', 'F');
    EXCEPTION WHEN duplicate_object THEN null;
    END $$;
  `);

  await db.execute(
    sql`ALTER TYPE "public"."mcq_option_key" ADD VALUE IF NOT EXISTS 'E';`,
  );
  await db.execute(
    sql`ALTER TYPE "public"."mcq_option_key" ADD VALUE IF NOT EXISTS 'F';`,
  );

  await db.execute(sql`
    DO $$ BEGIN
      CREATE TYPE "public"."mcq_shuffle_mode" AS ENUM('both', 'questions_only', 'options_only', 'none');
    EXCEPTION WHEN duplicate_object THEN null;
    END $$;
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "mcq_exams" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "department_id" uuid,
      "created_by" text,
      "title" text NOT NULL,
      "description" text,
      "start_time" timestamp NOT NULL,
      "end_time" timestamp NOT NULL,
      "duration_minutes" integer NOT NULL,
      "time_per_question_minutes" double precision,
      "strategy_type" text DEFAULT 'random_n' NOT NULL,
      "strategy_config" jsonb,
      "question_count" integer NOT NULL,
      "marks_per_question" double precision DEFAULT 1 NOT NULL,
      "shuffle_mode" "mcq_shuffle_mode" DEFAULT 'both' NOT NULL,
      "require_shieldit" boolean DEFAULT true NOT NULL,
      "attendance_posted" boolean DEFAULT false NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "mcq_questions" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "exam_id" uuid NOT NULL,
      "group_id" uuid,
      "question_order" integer NOT NULL,
      "question_text" text NOT NULL,
      "option_a" text NOT NULL,
      "option_b" text NOT NULL,
      "option_c" text NOT NULL,
      "option_d" text NOT NULL,
      "option_e" text,
      "option_f" text,
      "difficulty" text DEFAULT 'medium' NOT NULL,
      "question_type" text DEFAULT 'single' NOT NULL,
      "correct_option" "mcq_option_key" NOT NULL,
      "correct_options" jsonb DEFAULT '[]'::jsonb NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL
    );
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "mcq_exam_groups" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "exam_id" uuid NOT NULL,
      "group_id" uuid NOT NULL,
      "start_time" timestamp,
      "end_time" timestamp,
      "attendance_posted" boolean DEFAULT false NOT NULL,
      "assigned_at" timestamp DEFAULT now() NOT NULL,
      CONSTRAINT "mcq_exam_groups_exam_id_group_id_unique" UNIQUE("exam_id","group_id")
    );
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "mcq_exam_group_faculty" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "exam_id" uuid NOT NULL,
      "group_id" uuid NOT NULL,
      "faculty_id" text NOT NULL,
      "assigned_at" timestamp DEFAULT now() NOT NULL,
      CONSTRAINT "mcq_exam_group_faculty_exam_id_group_id_faculty_id_unique" UNIQUE("exam_id","group_id","faculty_id")
    );
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "mcq_exam_attendance" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "exam_id" uuid NOT NULL,
      "group_id" uuid,
      "user_id" text NOT NULL,
      "present" boolean DEFAULT false NOT NULL,
      "marked_at" timestamp DEFAULT now() NOT NULL,
      CONSTRAINT "mcq_exam_attendance_exam_id_group_id_user_id_unique" UNIQUE("exam_id","group_id","user_id")
    );
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "mcq_attempts" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "exam_id" uuid NOT NULL,
      "user_id" text NOT NULL,
      "assigned_questions" jsonb NOT NULL,
      "status" "mcq_attempt_status" DEFAULT 'not_started' NOT NULL,
      "score" double precision DEFAULT 0 NOT NULL,
      "correct_count" integer DEFAULT 0 NOT NULL,
      "started_at" timestamp,
      "completed_at" timestamp,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "malpractice_count" integer DEFAULT 0 NOT NULL,
      "is_terminated" boolean DEFAULT false NOT NULL,
      CONSTRAINT "mcq_attempts_exam_id_user_id_unique" UNIQUE("exam_id","user_id")
    );
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "mcq_attempt_answers" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "attempt_id" uuid NOT NULL,
      "question_id" uuid NOT NULL,
      "selected_option" "mcq_option_key",
      "selected_options" jsonb DEFAULT '[]'::jsonb NOT NULL,
      "marked_for_review" boolean DEFAULT false NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL,
      CONSTRAINT "mcq_attempt_answers_attempt_id_question_id_unique" UNIQUE("attempt_id","question_id")
    );
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "mcq_malpractice_events" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "attempt_id" uuid NOT NULL,
      "type" text NOT NULL,
      "details" text,
      "created_at" timestamp DEFAULT now() NOT NULL
    );
  `);

  await db.execute(sql`
    ALTER TABLE "mcq_exams"
      ADD COLUMN IF NOT EXISTS "time_per_question_minutes" double precision,
      ADD COLUMN IF NOT EXISTS "strategy_type" text DEFAULT 'random_n' NOT NULL,
      ADD COLUMN IF NOT EXISTS "strategy_config" jsonb,
      ADD COLUMN IF NOT EXISTS "require_shieldit" boolean DEFAULT true NOT NULL;
  `);

  await db.execute(sql`
    ALTER TABLE "mcq_exam_groups"
      ADD COLUMN IF NOT EXISTS "attendance_posted" boolean DEFAULT false NOT NULL;
  `);

  await db.execute(sql`
    ALTER TABLE "mcq_questions"
      ADD COLUMN IF NOT EXISTS "group_id" uuid,
      ADD COLUMN IF NOT EXISTS "option_e" text,
      ADD COLUMN IF NOT EXISTS "option_f" text,
      ADD COLUMN IF NOT EXISTS "difficulty" text DEFAULT 'medium' NOT NULL,
      ADD COLUMN IF NOT EXISTS "question_type" text DEFAULT 'single' NOT NULL,
      ADD COLUMN IF NOT EXISTS "correct_options" jsonb DEFAULT '[]'::jsonb NOT NULL;
  `);

  await db.execute(sql`
    ALTER TABLE "mcq_exam_attendance"
      ADD COLUMN IF NOT EXISTS "group_id" uuid;
  `);

  await db.execute(sql`
    ALTER TABLE "mcq_exam_attendance"
      DROP CONSTRAINT IF EXISTS "mcq_exam_attendance_exam_id_user_id_unique";
  `);

  const constraints = [
    sql`ALTER TABLE "mcq_exams" ADD CONSTRAINT "mcq_exams_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."departments"("id") ON DELETE set null ON UPDATE no action`,
    sql`ALTER TABLE "mcq_exams" ADD CONSTRAINT "mcq_exams_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action`,
    sql`ALTER TABLE "mcq_questions" ADD CONSTRAINT "mcq_questions_exam_id_mcq_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."mcq_exams"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_questions" ADD CONSTRAINT "mcq_questions_group_id_user_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."user_group"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_exam_groups" ADD CONSTRAINT "mcq_exam_groups_exam_id_mcq_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."mcq_exams"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_exam_groups" ADD CONSTRAINT "mcq_exam_groups_group_id_user_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."user_group"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_exam_group_faculty" ADD CONSTRAINT "mcq_exam_group_faculty_exam_id_mcq_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."mcq_exams"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_exam_group_faculty" ADD CONSTRAINT "mcq_exam_group_faculty_group_id_user_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."user_group"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_exam_group_faculty" ADD CONSTRAINT "mcq_exam_group_faculty_faculty_id_user_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_exam_attendance" ADD CONSTRAINT "mcq_exam_attendance_exam_id_mcq_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."mcq_exams"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_exam_attendance" ADD CONSTRAINT "mcq_exam_attendance_group_id_user_group_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."user_group"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_exam_attendance" ADD CONSTRAINT "mcq_exam_attendance_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_exam_attendance" ADD CONSTRAINT "mcq_exam_attendance_exam_id_group_id_user_id_unique" UNIQUE("exam_id","group_id","user_id")`,
    sql`ALTER TABLE "mcq_attempts" ADD CONSTRAINT "mcq_attempts_exam_id_mcq_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."mcq_exams"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_attempts" ADD CONSTRAINT "mcq_attempts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_attempt_answers" ADD CONSTRAINT "mcq_attempt_answers_attempt_id_mcq_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."mcq_attempts"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_attempt_answers" ADD CONSTRAINT "mcq_attempt_answers_question_id_mcq_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."mcq_questions"("id") ON DELETE cascade ON UPDATE no action`,
    sql`ALTER TABLE "mcq_malpractice_events" ADD CONSTRAINT "mcq_malpractice_events_attempt_id_mcq_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."mcq_attempts"("id") ON DELETE cascade ON UPDATE no action`,
  ];

  for (const stmt of constraints) {
    await db.execute(sql`
      DO $$ BEGIN
        ${stmt};
      EXCEPTION WHEN duplicate_object THEN null;
      END $$;
    `);
  }

  await db.execute(sql`
    ALTER TABLE "mcq_attempt_answers"
      ADD COLUMN IF NOT EXISTS "selected_options" jsonb DEFAULT '[]'::jsonb NOT NULL,
      ADD COLUMN IF NOT EXISTS "marked_for_review" boolean DEFAULT false NOT NULL;
  `);

  console.log("MCQ Examinations tables created successfully!");
  process.exit(0);
}

main().catch((err) => {
  console.error("Failed to create MCQ tables:", err);
  process.exit(1);
});
