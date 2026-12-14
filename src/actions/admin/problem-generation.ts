"use server";

import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Groq } from "groq-sdk";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth-access";
import { checkHealth, executeCode, getRuntimes } from "@/lib/jet";
import type { GeneratedProblemDraft } from "@/types/problem-generation";

/* -------------------------------------------------------------------------- */
/*  NOTE: "use server" files may only export async functions.                 */
/*  Keep every type, constant and helper below NON-exported.                  */
/* -------------------------------------------------------------------------- */

/* ----------------------------- Types & constants --------------------------- */

type Difficulty = "easy" | "medium" | "hard";

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type RunResult = {
  ok: boolean;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  timeSec: number;
};

type Idea = { title: string; summary: string; pattern: string };

type BuildResult =
  | { success: true; problem: GeneratedProblemDraft }
  | { success: false; error: string };

type Verified =
  | {
      ok: true;
      testCases: { input: string; expectedOutput: string; isHidden: boolean }[];
    }
  | { ok: false; reason: string };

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

// Qwen3 32B and Llama 4 Scout were retired on Groq (404 model_not_found).
// Check what your key can use with: GET https://api.groq.com/openai/v1/models
const models = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"] as const;

// Free-tier Groq allows 8000 tokens/minute PER REQUEST BUDGET (prompt + max completion).
// Keep prompt (~2.5k) + this value safely under that.
const SPEC_MAX_TOKENS = 5000;
const RATE_LIMIT_WAIT_CAP_SECONDS = 65;
const MAX_RATE_LIMIT_WAITS = 2;

const MAX_ATTEMPTS_PER_MODEL = 2; // first try + one retry with feedback
const MAX_REFERENCE_SECONDS = 2; // reject reference solutions slower than this
const MIN_BRUTE_FORCE_CHECKS = 4; // at least 4 of 6 inputs must be cross-checked
const DELAY_BETWEEN_PROBLEMS_MS = 1500; // be gentle with Groq rate limits

const MARK_START = "# --- USER CODE START ---";
const MARK_END = "# --- USER CODE END ---";

/* --------------------------------- Helpers -------------------------------- */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const isZodError = (error: unknown): error is z.ZodError =>
  error instanceof z.ZodError;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Thrown when the code sandbox (Jet) itself is unreachable or broken. Not the model's fault. */
class SandboxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SandboxError";
  }
}

const normalize = (s: string) =>
  s
    .trim()
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+\n/g, "\n");

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Removes <think> blocks and markdown fences, then isolates the JSON object. */
const extractJson = (raw: string): string => {
  let text = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  text = text
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "")
    .trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start !== -1 && end > start ? text.slice(start, end + 1) : text;
};

/** Replaces the placeholder between the markers with the reference function. */
const injectSolution = (driver: string, fn: string): string | null => {
  const a = driver.indexOf(MARK_START);
  const b = driver.indexOf(MARK_END);
  if (a === -1 || b === -1 || b < a) return null;
  return `${driver.slice(0, a)}${MARK_START}\n${fn}\n${driver.slice(b)}`;
};

/* --------------------------------- Schemas -------------------------------- */

const problemIdeaSchema = z.object({
  idea: z
    .string()
    .trim()
    .min(10, "Please provide a more detailed idea for generation."),
});

const batchSchema = z.object({
  topic: z.enum(TOPICS),
  counts: z.object({
    easy: z.number().int().min(0).max(10),
    medium: z.number().int().min(0).max(10),
    hard: z.number().int().min(0).max(10),
  }),
});

const singleSchema = z.object({
  topic: z.enum(TOPICS),
  difficulty: z.enum(["easy", "medium", "hard"]),
  avoidTitles: z.array(z.string()).max(200).default([]),
});

const ideasSchema = z.object({
  ideas: z
    .array(
      z.object({
        title: z.string().trim().min(3),
        summary: z.string().trim().min(20),
        pattern: z.string().trim().min(3),
      }),
    )
    .min(1),
});

const questionSpecSchema = z
  .object({
    title: z.string().trim().min(3),
    description: z.string().trim().min(20),
    difficulty: z.enum(["easy", "medium", "hard"]),
    driver_code: z.object({ python: z.string().trim().min(10) }),
    reference_function: z.string().trim().min(10),
    reference_solution: z.string().trim().min(10),
    brute_force_solution: z.string().trim().min(10),
    test_inputs: z
      .array(
        z.object({
          input: z.string().min(1),
          hidden: z.boolean(),
        }),
      )
      .length(6),
  })
  .refine((s) => s.test_inputs.filter((t) => !t.hidden).length === 3, {
    message: "test_inputs must contain exactly 3 hidden:false entries",
    path: ["test_inputs"],
  })
  .refine((s) => new Set(s.test_inputs.map((t) => t.input.trim())).size === 6, {
    message: "test_inputs must all be different",
    path: ["test_inputs"],
  });

type QuestionSpec = z.infer<typeof questionSpecSchema>;

/* --------------------------------- Prompts -------------------------------- */

const getIdeaPrompt = (
  topic: string,
  difficulty: Difficulty,
  count: number,
  avoid: string[],
) => `
You are a senior competitive-programming problem setter creating questions for a coding practice platform.

OUTPUT FORMAT (STRICT)
Return ONE valid JSON object and nothing else: no markdown, no comments, no prose.
{"ideas":[{"title":"string","summary":"string","pattern":"string"}]}
- Double-quoted keys and strings only. No trailing commas.

TASK
Generate exactly ${count} DISTINCT ${difficulty} questions on the topic "${topic}".

QUESTION RULES
- Algorithmic problems only: input from stdin, a single result printed to stdout.
- No GUI, web, database, networking, filesystem, randomness, interactivity or third-party libraries.
- Each question must use a DIFFERENT pattern or technique within the topic.
- The answer must be unique and deterministic. If several answers could be valid (for example "return any valid path"), change the question so exactly one output is correct.
- Output must be a single integer, a single string, "true"/"false", or one line of space-separated values.
- Use your own wording and your own story or setting. Classic problems are fine, but do not copy any LeetCode or GeeksforGeeks statement.

DIFFICULTY GUIDE
- easy: one clear idea, O(n) or O(n log n), solvable in about 10 lines.
- medium: needs a known technique (two pointers, prefix sums, 1D/2D DP, BFS/DFS, heap, binary search on answer, monotonic stack).
- hard: combines two techniques or needs a non-obvious optimization; a naive solution would be too slow for the constraints.

FIELD RULES
- title: 3-8 words, Title Case, unique, no numbering.
- summary: 2-3 sentences. State exactly what the input is (types, order, line layout), what the output is, and the key constraint sizes.
- pattern: the technique in 2-5 words, such as "sliding window" or "0/1 knapsack".

AVOID these existing titles and any near-duplicates: ${avoid.length ? avoid.join(", ") : "none"}.

Before answering, check that the JSON is valid and that you returned exactly ${count} ideas.
`;

const getSpecPrompt = () => `
You are an expert problem setter and a meticulous verifier. Convert a coding question into a complete, self-consistent problem package.

OUTPUT FORMAT (STRICT)
Return ONE valid JSON object parseable by JSON.parse exactly as returned. No markdown fences around it, no comments, no prose.
- Double-quoted keys and strings only.
- Every newline inside a string MUST be written as the two characters \\n. Never use raw line breaks inside a string.
- Escape double quotes inside strings as \\" and backslashes as \\\\.
- No trailing commas. Do not rename keys.

EXACT SHAPE
{
  "title": "string",
  "description": "string (markdown)",
  "difficulty": "easy|medium|hard",
  "driver_code": { "python": "string" },
  "reference_function": "string",
  "reference_solution": "string",
  "brute_force_solution": "string",
  "test_inputs": [ {"input":"string","hidden":false} ]
}

SCOPE
- Algorithmic stdin/stdout problem only. Python 3 standard library only.
- The answer must be unique and deterministic. Pick the exact output format and state it clearly.
- The output is exactly ONE line (an integer, a string, true/false, or space-separated values).
- Write the statement in your own words. Do not reproduce any existing LeetCode or GeeksforGeeks text.

1) description (markdown, one JSON string) must contain, in this order:
   # <Title>
   A short problem statement.
   ## Input Format  (describe each stdin line exactly)
   ## Output Format (describe the single output line exactly)
   ## Example 1, ## Example 2, ## Example 3
   ## Constraints
 Each example must use this layout, inside one fenced code block (opened and closed with three backticks):
   Input:
   <the exact raw stdin, one line per line>
   Output: <the single output line>
 followed by a line "Explanation: ..." outside the code block.
 Rules:
 - The "Output:" line contains ONLY the answer, with no extra words, and sits on a single line.
 - The three examples use EXACTLY the three test_inputs that have hidden:false, in the same order.
 - Each Output must be the true answer. Work it out step by step before writing it.
 - Do not mention hidden tests, test cases, or this verification process.

2) driver_code.python: boilerplate only, in exactly this shape:
   # --- USER CODE START ---
   def solve(<params>):
       pass
   # --- USER CODE END ---

   <read stdin, parse into the params, call solve, print the result>
 Rules:
 - Both marker lines must appear exactly as written, each on its own line.
 - The placeholder body must be only "pass". No solution logic anywhere.
 - Non-interactive: no input() prompts, no labels. Print only the final result, in the exact output format.
 - Parsing code must match the Input Format exactly.

3) reference_function: only the code that replaces the lines between the markers. It must define the same function name and signature as the placeholder, and must be efficient enough for the stated constraints. It must not read stdin or print.

4) reference_solution: a COMPLETE standalone Python 3 program that reads the same stdin and prints the final answer. Same algorithm as reference_function. Efficient for the full constraints.

5) brute_force_solution: a COMPLETE standalone Python 3 program that uses a DIFFERENT, simple, obviously-correct approach (exhaustive search, plain recursion, or nested loops). It only needs to handle small inputs. Do not copy the logic of the reference solution.

6) test_inputs: exactly 6 objects, 3 with hidden:false and 3 with hidden:true.
 - "input" is the raw stdin text with the exact line layout from the Input Format, with no outputs included.
 - Every "input" MUST be a plain literal JSON string. NEVER use expressions, concatenation (+), repetition (*), code, or placeholders such as "1 " * 500. Write every character out explicitly, using \\n for line breaks.
 - Every input must satisfy the stated constraints.
 - Coverage: (a) a minimal or edge case, (b) a normal case, (c) duplicates or ties, (d) zero or negative values if allowed, (e) a case where a greedy or naive approach fails, if one exists, (f) one slightly larger case (under 300 characters, written out literally).
 - Inputs 1-5 must be SMALL (so the brute force can run). Only the 6th may be larger, but it must still be written out literally and stay under 300 characters.
 - All 6 inputs must be different.

SELF-CHECK BEFORE ANSWERING
 1. Mentally run reference_solution and brute_force_solution on every example input. They must agree and match the Output lines in the description.
 2. Confirm the driver parses exactly the format that the test inputs use.
 3. Confirm the JSON is valid, all newlines are escaped, and all keys are present.
`;

const buildUserMessage = (
  idea: Idea,
  difficulty: Difficulty | undefined,
): string =>
  [
    "Create the full problem package for this question.",
    "",
    idea.title ? `Title: ${idea.title}` : "",
    difficulty ? `Difficulty: ${difficulty}` : "",
    idea.pattern ? `Technique: ${idea.pattern}` : "",
    `Description of the question: ${idea.summary}`,
    "",
    idea.title
      ? "Keep the title unless it conflicts with the rules."
      : "Choose a short, original title.",
    difficulty ? `The difficulty must be "${difficulty}".` : "",
  ]
    .filter((line, i, arr) => line !== "" || arr[i - 1] !== "")
    .join("\n");

/* ------------------------------ Sandbox runner ----------------------------- */
/*
 * Runs Python through the Jet engine using executeCode from @/lib/jet.
 * Required env: JET_SERVER_URL, JET_HMAC_KEY_ID, JET_HMAC_SECRET
 * Optional env: JET_PYTHON_VERSION (otherwise resolved from GET /runtimes)
 *               JET_GENERATION_USER_ID (user id used for rate-limit headers)
 */
const JET_USER_ID =
  process.env.JET_GENERATION_USER_ID ?? "admin-problem-generation";

let cachedPythonVersion: string | null = null;

async function getPythonVersion(): Promise<string> {
  if (process.env.JET_PYTHON_VERSION) return process.env.JET_PYTHON_VERSION;
  if (cachedPythonVersion) return cachedPythonVersion;

  const runtimes = await getRuntimes();
  const python = runtimes.filter((r) => r.language.toLowerCase() === "python");
  if (python.length === 0) {
    throw new Error("Jet has no Python runtime installed");
  }

  // pick the highest version number
  python.sort((x, y) =>
    y.version.localeCompare(x.version, undefined, { numeric: true }),
  );
  cachedPythonVersion = python[0].version;
  return cachedPythonVersion;
}

/*
 * DEV ONLY: runs generated Python directly on this machine with python3.
 * Enable with LOCAL_PYTHON_SANDBOX=true in .env.local. Ignored in production.
 * This executes AI-written code without isolation, so use it only on a dev
 * machine and only for admin-triggered generation.
 */
const USE_LOCAL_PYTHON =
  process.env.LOCAL_PYTHON_SANDBOX === "true" &&
  process.env.NODE_ENV !== "production";
const LOCAL_TIMEOUT_MS = 5000;
const LOCAL_OUTPUT_CAP = 1_000_000;

async function runLocalPython(code: string, stdin: string): Promise<RunResult> {
  const dir = await mkdtemp(path.join(tmpdir(), "problem-gen-"));
  const file = path.join(dir, "main.py");
  await writeFile(file, code, "utf8");
  const started = Date.now();

  try {
    return await new Promise<RunResult>((resolve, reject) => {
      const child = spawn(process.env.LOCAL_PYTHON_BIN ?? "python3", [file], {
        cwd: dir,
        env: {
          PATH: process.env.PATH ?? "",
          NODE_ENV: process.env.NODE_ENV,
        }, // no app secrets leak to the script
      });

      let stdout = "";
      let stderr = "";
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill("SIGKILL");
      }, LOCAL_TIMEOUT_MS);

      child.stdout.on("data", (d) => {
        if (stdout.length < LOCAL_OUTPUT_CAP) stdout += d;
      });
      child.stderr.on("data", (d) => {
        if (stderr.length < LOCAL_OUTPUT_CAP) stderr += d;
      });
      child.stdin.on("error", () => {}); // script may exit before reading stdin

      child.on("error", (err) => {
        clearTimeout(timer);
        reject(new SandboxError(`could not start python3: ${err.message}`));
      });
      child.on("close", (exitCode) => {
        clearTimeout(timer);
        resolve({
          ok: !timedOut && exitCode === 0,
          timedOut,
          stdout,
          stderr,
          timeSec: (Date.now() - started) / 1000,
        });
      });

      child.stdin.end(stdin);
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function runPython(code: string, stdin: string): Promise<RunResult> {
  if (USE_LOCAL_PYTHON) return runLocalPython(code, stdin);

  let result: Awaited<ReturnType<typeof executeCode>>;
  try {
    const version = await getPythonVersion();
    result = await executeCode(
      JET_USER_ID,
      code,
      "python",
      version,
      undefined, // single-run mode, not testcase mode
      stdin,
    );
  } catch (error) {
    // Jet down, auth failure, polling timeout: stop instead of blaming the model
    throw new SandboxError(
      error instanceof Error ? error.message : "code sandbox error",
    );
  }

  // Python has no compile stage, but handle it if the runtime reports one
  if (result.compile && result.compile.status !== "SUCCESS") {
    return {
      ok: false,
      timedOut: result.compile.status === "TIME_LIMIT_EXCEEDED",
      stdout: result.compile.stdout ?? "",
      stderr: result.compile.stderr || result.compile.status,
      timeSec: 0,
    };
  }

  const run = result.run;
  if (!run) {
    return {
      ok: false,
      timedOut: false,
      stdout: "",
      stderr: "Jet returned no run result",
      timeSec: 0,
    };
  }

  const timedOut = run.status === "TIME_LIMIT_EXCEEDED";
  // Jet execution_time is in milliseconds; cpu_time is in microseconds
  const timeSec =
    run.execution_time !== null
      ? run.execution_time / 1000
      : run.cpu_time !== null
        ? run.cpu_time / 1_000_000
        : 0;

  return {
    ok:
      run.status === "SUCCESS" &&
      (run.exit_code === 0 || run.exit_code === null),
    timedOut,
    stdout: run.stdout ?? "",
    stderr: run.stderr || (run.status !== "SUCCESS" ? run.status : ""),
    timeSec,
  };
}

/* ------------------------------- Verification ------------------------------ */

async function verifySpec(spec: QuestionSpec): Promise<Verified> {
  const driver = spec.driver_code.python;

  if (!driver.includes(MARK_START) || !driver.includes(MARK_END)) {
    return { ok: false, reason: "driver is missing the USER CODE markers" };
  }
  const filledDriver = injectSolution(driver, spec.reference_function);
  if (!filledDriver) {
    return { ok: false, reason: "could not inject reference into the driver" };
  }

  const testCases: {
    input: string;
    expectedOutput: string;
    isHidden: boolean;
  }[] = [];
  let bruteChecked = 0;

  for (const [i, t] of spec.test_inputs.entries()) {
    const label = `tc-${i + 1}`;

    // 1. Reference solution runs, is correct-format and fast enough
    const ref = await runPython(spec.reference_solution, t.input);
    if (ref.timedOut) {
      return { ok: false, reason: `reference solution timed out on ${label}` };
    }
    if (!ref.ok || !ref.stdout.trim()) {
      return {
        ok: false,
        reason: `reference solution failed on ${label}: ${ref.stderr.slice(0, 120)}`,
      };
    }
    if (ref.timeSec > MAX_REFERENCE_SECONDS) {
      return {
        ok: false,
        reason: `reference solution too slow on ${label} (${ref.timeSec}s)`,
      };
    }
    const expected = normalize(ref.stdout);

    // 2. Driver + reference function must match the standalone reference
    const viaDriver = await runPython(filledDriver, t.input);
    if (!viaDriver.ok || normalize(viaDriver.stdout) !== expected) {
      return {
        ok: false,
        reason: `driver output differs from the reference on ${label} (driver gave "${normalize(viaDriver.stdout).slice(0, 40)}" but reference gave "${expected.slice(0, 40)}")`,
      };
    }

    // 3. Independent brute force must agree (skipped only on timeout)
    const brute = await runPython(spec.brute_force_solution, t.input);
    if (brute.timedOut) {
      // cannot cross-check this input
    } else if (!brute.ok) {
      return {
        ok: false,
        reason: `brute force crashed on ${label}: ${brute.stderr.slice(0, 100)}`,
      };
    } else if (normalize(brute.stdout) !== expected) {
      return {
        ok: false,
        reason: `brute force disagrees with the reference on ${label} (brute "${normalize(brute.stdout).slice(0, 40)}" vs reference "${expected.slice(0, 40)}")`,
      };
    } else {
      bruteChecked += 1;
    }

    testCases.push({
      input: t.input,
      expectedOutput: expected,
      isHidden: t.hidden,
    });
  }

  if (bruteChecked < MIN_BRUTE_FORCE_CHECKS) {
    return {
      ok: false,
      reason: `only ${bruteChecked}/6 inputs could be cross-checked by brute force; make inputs 1-5 smaller`,
    };
  }

  // 4. Examples in the description must match the visible tests
  const visible = testCases.filter((t) => !t.isHidden);
  for (const [i, v] of visible.entries()) {
    const firstOutLine = v.expectedOutput.split("\n")[0];
    const outRe = new RegExp(`Output:\\s*${escapeRe(firstOutLine)}\\s*$`, "m");
    if (!outRe.test(spec.description)) {
      return {
        ok: false,
        reason: `Example ${i + 1} Output line does not equal the true answer "${firstOutLine.slice(0, 40)}"`,
      };
    }
    if (!spec.description.includes(v.input.trim())) {
      return {
        ok: false,
        reason: `Example ${i + 1} does not use the hidden:false input number ${i + 1}`,
      };
    }
  }

  // 5. The placeholder driver alone must not already be correct
  const placeholder = await runPython(driver, testCases[0].input);
  if (
    placeholder.ok &&
    normalize(placeholder.stdout) === testCases[0].expectedOutput
  ) {
    return {
      ok: false,
      reason: "the placeholder driver already prints the correct answer",
    };
  }

  return { ok: true, testCases };
}

/* ------------------------------- Groq plumbing ----------------------------- */

const getRetryAfterMs = (error: unknown): number => {
  if (isRecord(error) && isRecord(error.headers)) {
    const headers = error.headers as unknown as {
      get?: (key: string) => string | null;
    };
    const value =
      typeof headers.get === "function" ? headers.get("retry-after") : null;
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.min(seconds, RATE_LIMIT_WAIT_CAP_SECONDS) * 1000;
    }
  }
  return 20_000;
};

const isRateLimit = (error: unknown): boolean => {
  const status = getStatus(error);
  if (status === 429) return true;
  // Groq reports tokens-per-minute overruns as 413 with code rate_limit_exceeded
  return status === 413 && errorText(error).includes("rate_limit");
};

async function chatJson(
  groq: Groq,
  model: string,
  messages: ChatMessage[],
  opts: { temperature: number; maxTokens: number },
): Promise<string> {
  const params: Record<string, unknown> = {
    model,
    messages,
    temperature: opts.temperature,
    response_format: { type: "json_object" },
    max_completion_tokens: opts.maxTokens,
  };
  // Fewer reasoning tokens = fewer tokens against the per-minute limit
  if (model.startsWith("openai/gpt-oss")) params.reasoning_effort = "low";

  for (let wait = 0; ; wait++) {
    try {
      const res = (await groq.chat.completions.create(
        params as never,
      )) as unknown as {
        choices: { message?: { content?: string | null } }[];
      };
      return res.choices[0]?.message?.content ?? "";
    } catch (error) {
      if (isRateLimit(error) && wait < MAX_RATE_LIMIT_WAITS) {
        await sleep(getRetryAfterMs(error) + 1000);
        continue;
      }
      throw error;
    }
  }
}

function errorText(error: unknown): string {
  try {
    return error instanceof Error
      ? `${error.message} ${JSON.stringify(error)}`
      : JSON.stringify(error ?? "");
  } catch {
    return String(error);
  }
}

function getStatus(error: unknown): number | undefined {
  return isRecord(error) && "status" in error
    ? Number(error.status)
    : undefined;
}

/* ------------------------------ Idea generation ---------------------------- */

async function generateIdeas(
  groq: Groq,
  topic: string,
  difficulty: Difficulty,
  count: number,
  avoid: string[],
): Promise<Idea[]> {
  for (const model of models) {
    try {
      const raw = await chatJson(
        groq,
        model,
        [
          {
            role: "system",
            content: getIdeaPrompt(topic, difficulty, count, avoid),
          },
          {
            role: "user",
            content: `Generate the ${count} ${difficulty} ${topic} questions.`,
          },
        ],
        { temperature: 0.7, maxTokens: 2000 },
      );
      if (!raw) continue;
      return ideasSchema
        .parse(JSON.parse(extractJson(raw)))
        .ideas.slice(0, count);
    } catch (error) {
      console.error(`Idea generation failed on ${model}:`, error);
    }
  }
  return [];
}

/* -------------------- Build one verified problem from an idea -------------- */

async function buildProblem(
  groq: Groq,
  idea: Idea,
  difficulty: Difficulty | undefined,
): Promise<BuildResult> {
  const failures: string[] = [];

  for (const model of models) {
    const baseUser = buildUserMessage(idea, difficulty);
    let retryNote = "";

    for (let attempt = 1; attempt <= MAX_ATTEMPTS_PER_MODEL; attempt++) {
      let raw = "";
      let reason = "";

      // Retries restart from a fresh, compact prompt plus a short failure note.
      // Re-sending the previous answer would blow the per-minute token limit.
      const messages: ChatMessage[] = [
        { role: "system", content: getSpecPrompt() },
        { role: "user", content: baseUser + retryNote },
      ];

      try {
        raw = await chatJson(groq, model, messages, {
          temperature: 0.2,
          maxTokens: SPEC_MAX_TOKENS,
        });

        if (!raw) {
          failures.push(`${model}: empty response`);
          break; // try next model
        }

        const spec = questionSpecSchema.parse(JSON.parse(extractJson(raw)));
        const verdict = await verifySpec(spec);

        if (verdict.ok) {
          return {
            success: true,
            problem: {
              title: spec.title,
              difficulty: difficulty ?? spec.difficulty,
              problemStatement: spec.description,
              allowedLanguages: ["python"],
              driverCodeMap: { python: spec.driver_code.python },
              testCases: verdict.testCases,
            },
          };
        }

        reason = verdict.reason;
      } catch (error) {
        if (error instanceof SandboxError) {
          return {
            success: false,
            error: `Code sandbox unavailable: ${error.message}`,
          };
        }
        if (isRateLimit(error)) {
          failures.push(`${model}: rate limited`);
          break; // go to the next model
        }
        if (
          getStatus(error) === 400 &&
          errorText(error).includes("json_validate_failed")
        ) {
          reason =
            'the response was not valid JSON (a string likely contained an expression such as "1 " * 500 or a bad escape)';
        } else if (isZodError(error)) {
          reason =
            "schema mismatch: " +
            error.issues
              .slice(0, 2)
              .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
              .join(" | ");
        } else if (error instanceof SyntaxError) {
          reason = "the response was not valid JSON";
        } else {
          console.error(`Problem generation failed on ${model}:`, error);
          failures.push(
            `${model}: ${error instanceof Error ? error.message.slice(0, 100) : "unexpected error"}`,
          );
          break;
        }
      }

      failures.push(`${model} (try ${attempt}): ${reason}`);

      // Tell the next attempt what went wrong (short note, not the old answer)
      retryNote = `\n\nYOUR PREVIOUS ATTEMPT FAILED VERIFICATION: "${reason.slice(0, 300)}". Avoid this mistake. Every test input must be a literal string (no expressions). Return the complete JSON object only.`;
    }
  }

  return {
    success: false,
    error: `Unable to generate a verified problem. ${failures.join("; ")}`,
  };
}

/* --------------------------- Shared pre-flight checks ---------------------- */

async function preflight(): Promise<string | null> {
  if (!process.env.GROQ_API_KEY) {
    return "GROQ_API_KEY is not configured on the server.";
  }
  if (USE_LOCAL_PYTHON) return null; // dev mode: no Jet needed
  if (
    !process.env.JET_SERVER_URL ||
    !process.env.JET_HMAC_KEY_ID ||
    !process.env.JET_HMAC_SECRET
  ) {
    return "Jet sandbox is not configured (JET_SERVER_URL, JET_HMAC_KEY_ID, JET_HMAC_SECRET).";
  }
  if (!(await checkHealth())) {
    return `Jet sandbox is not reachable at ${process.env.JET_SERVER_URL}. Start the Jet server first.`;
  }
  return null;
}

/** Replace with a real DB query: SELECT title FROM problems */
async function getExistingTitles(): Promise<string[]> {
  return [];
}

/* ================================ Server actions ========================== */

/**
 * Generate ONE problem for a topic + difficulty.
 * Call this in a loop from the client (one request per problem) to avoid
 * serverless timeouts and to show live progress.
 */
export async function generateSingleProblem(
  input: unknown,
): Promise<
  | { success: true; problem: GeneratedProblemDraft; idea: Idea }
  | { success: false; error: string }
> {
  await requireAdmin();

  const parsed = singleSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: "Invalid topic or difficulty." };
  }
  const missing = await preflight();
  if (missing) return { success: false, error: missing };

  const { topic, difficulty, avoidTitles } = parsed.data;
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

  const existing = await getExistingTitles();
  const avoid = [...existing, ...avoidTitles];
  const used = new Set(avoid.map((t) => t.toLowerCase()));

  const ideas = await generateIdeas(groq, topic, difficulty, 3, avoid);
  const candidates = ideas.filter((i) => !used.has(i.title.toLowerCase()));
  if (candidates.length === 0) {
    return {
      success: false,
      error: "Could not generate a fresh question idea.",
    };
  }

  const errors: string[] = [];
  for (const idea of candidates) {
    const res = await buildProblem(groq, idea, difficulty);
    if (res.success) return { success: true, problem: res.problem, idea };
    errors.push(`${idea.title}: ${res.error}`);
  }

  return { success: false, error: errors.join(" || ") };
}

/**
 * Generate a whole batch: topic + how many easy / medium / hard.
 * Fine for small batches; for larger ones loop generateSingleProblem client-side.
 */
export async function generateProblemBatch(input: unknown): Promise<
  | {
      success: true;
      problems: GeneratedProblemDraft[];
      failures: string[];
    }
  | { success: false; error: string }
> {
  await requireAdmin();

  const parsed = batchSchema.safeParse(input);
  if (!parsed.success) {
    return { success: false, error: "Invalid topic or counts." };
  }
  const missing = await preflight();
  if (missing) return { success: false, error: missing };

  const { topic, counts } = parsed.data;
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

  const usedTitles = new Set(
    (await getExistingTitles()).map((t) => t.toLowerCase()),
  );
  const problems: GeneratedProblemDraft[] = [];
  const failures: string[] = [];

  for (const difficulty of ["easy", "medium", "hard"] as const) {
    const wanted = counts[difficulty];
    if (wanted === 0) continue;

    // ask for 2 extra ideas so failed ones can be replaced
    const ideas = await generateIdeas(groq, topic, difficulty, wanted + 2, [
      ...usedTitles,
    ]);
    let made = 0;

    for (const idea of ideas) {
      if (made >= wanted) break;
      if (usedTitles.has(idea.title.toLowerCase())) continue;

      const res = await buildProblem(groq, idea, difficulty);
      if (!res.success) {
        failures.push(`${idea.title}: ${res.error}`);
        continue;
      }

      usedTitles.add(idea.title.toLowerCase());
      usedTitles.add(res.problem.title.toLowerCase());
      problems.push(res.problem);
      made += 1;
      await sleep(DELAY_BETWEEN_PROBLEMS_MS);
    }

    if (made < wanted) {
      failures.push(`Only generated ${made}/${wanted} ${difficulty} problems`);
    }
  }

  return { success: true, problems, failures };
}

/**
 * Backwards-compatible: free-text idea -> one verified problem.
 * Same signature as your original function.
 */
export async function generateProblemFromIdea(
  idea: string,
): Promise<
  | { success: true; problem: GeneratedProblemDraft }
  | { success: false; error: string }
> {
  await requireAdmin();

  const parsedIdea = problemIdeaSchema.safeParse({ idea });
  if (!parsedIdea.success) {
    return {
      success: false,
      error:
        parsedIdea.error.issues[0]?.message ||
        "Please provide a valid problem idea.",
    };
  }
  const missing = await preflight();
  if (missing) return { success: false, error: missing };

  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
  return buildProblem(
    groq,
    { title: "", summary: parsedIdea.data.idea, pattern: "" },
    undefined,
  );
}
