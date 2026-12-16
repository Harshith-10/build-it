import { Calendar, ListChecks, Timer, Trophy } from "lucide-react";
import { getStudentMcqExams } from "@/actions/student/mcq";
import { PageHeader } from "@/components/admin/page-header";
import { StudentMcqCardAction } from "@/components/mcq/student-mcq-card-action";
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

function getStatusColor(status: "upcoming" | "active" | "ended") {
  switch (status) {
    case "upcoming":
      return "bg-blue-500 hover:bg-blue-600 border-transparent text-white";
    case "active":
      return "bg-green-500 hover:bg-green-600 border-transparent text-white";
    case "ended":
      return "bg-neutral-500 hover:bg-neutral-600 border-transparent text-white";
  }
}

const statusPriority: Record<"upcoming" | "active" | "ended", number> = {
  active: 0,
  upcoming: 1,
  ended: 2,
};

export default async function StudentMcqPage() {
  const exams = await getStudentMcqExams();
  const serverNowMs = Date.now();

  const sorted = [...exams].sort((a, b) => {
    const pDiff =
      statusPriority[a.computedStatus] - statusPriority[b.computedStatus];
    if (pDiff !== 0) return pDiff;
    return (
      new Date(a.effectiveStart).getTime() -
      new Date(b.effectiveStart).getTime()
    );
  });

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:p-6 max-w-7xl mx-auto w-full">
      <PageHeader
        title="MCQ Examinations"
        description="Write your assigned multiple-choice examinations with proctored security."
      />

      {sorted.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed p-16 text-center">
          <ListChecks className="h-10 w-10 text-muted-foreground mb-3" />
          <h3 className="text-base font-semibold">No MCQ Exams Assigned</h3>
          <p className="text-sm text-muted-foreground mt-1 max-w-sm">
            No MCQ examinations have been assigned to your section yet.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {sorted.map((exam) => (
            <Card key={exam.id} className="flex flex-col justify-between">
              <CardHeader className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="text-base line-clamp-2">
                    {exam.title}
                  </CardTitle>
                  <Badge className={getStatusColor(exam.computedStatus)}>
                    {exam.computedStatus}
                  </Badge>
                </div>
                {exam.description && (
                  <CardDescription className="line-clamp-2 text-xs">
                    {exam.description}
                  </CardDescription>
                )}
              </CardHeader>
              <CardContent className="space-y-2.5 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <Calendar className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    <LocalDateTimeText
                      value={exam.effectiveStart}
                      options={{
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "numeric",
                      }}
                    />{" "}
                    –{" "}
                    <LocalDateTimeText
                      value={exam.effectiveEnd}
                      options={{
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "numeric",
                      }}
                    />
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Timer className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {exam.durationMinutes} mins · {exam.questionCount} Questions
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Trophy className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {exam.totalMarks} Total Marks · No Negative Marking
                  </span>
                </div>
                {exam.attemptStatus === "completed" && exam.score !== null && (
                  <div className="pt-1">
                    <Badge variant="outline" className="font-semibold">
                      Score: {exam.score} / {exam.totalMarks}
                    </Badge>
                  </div>
                )}
              </CardContent>
              <CardFooter>
                <StudentMcqCardAction
                  examId={exam.id}
                  status={exam.computedStatus}
                  effectiveStart={exam.effectiveStart}
                  attemptStatus={exam.attemptStatus}
                  attendanceLocked={exam.attendanceLocked}
                  serverNowMs={serverNowMs}
                />
              </CardFooter>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
