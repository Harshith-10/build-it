export type AssessmentCategory =
  | "lab_assessment"
  | "coding_assessment"
  | "external_assessment";

export const ASSESSMENT_CATEGORIES: AssessmentCategory[] = [
  "lab_assessment",
  "coding_assessment",
  "external_assessment",
];

export function parseAssessmentCategoryParam(
  category?: string | null,
): AssessmentCategory {
  if (category === "coding_assessment") return "coding_assessment";
  if (category === "external_assessment") return "external_assessment";
  return "lab_assessment";
}

export function getCategoryFromFolderBranch(
  branch?: string | null,
): AssessmentCategory {
  if (branch === "CODING") return "coding_assessment";
  if (branch === "EXTERNAL") return "external_assessment";
  return "lab_assessment";
}

export function isNonExamAssessmentType(
  assessmentType?: string | null,
): boolean {
  return (
    assessmentType === "lab_assessment" ||
    assessmentType === "coding_assessment" ||
    assessmentType === "external_assessment"
  );
}
