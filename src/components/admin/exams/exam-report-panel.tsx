"use client";

import {
  ArrowLeft,
  ChevronDown,
  Download,
  FileText,
  Loader2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  type ExamCdcReportData,
  getAvailableExamSections,
  getExamCdcReportData,
} from "@/actions/admin/exams";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  exportExamCdcReportCSV,
  exportExamCdcReportExcel,
  exportExamCdcReportWord,
} from "@/lib/export-exam-cdc-formats";
import { exportExamCdcReportPDF } from "@/lib/export-exam-cdc-pdf";

interface Section {
  id: string;
  name: string;
}

interface ExamReportPanelProps {
  examId: string;
  initialTitle?: string;
  initialSections?: Section[];
  backHref?: string;
}

function getBadgeClassName(badge: string): string {
  switch (badge) {
    case "Excellence":
      return "text-purple-700 dark:text-purple-400 font-semibold";
    case "Elite":
      return "text-blue-700 dark:text-blue-400 font-semibold";
    case "Gold":
      return "text-amber-700 dark:text-amber-400 font-semibold";
    case "Silver":
      return "text-slate-600 dark:text-slate-400 font-semibold";
    default:
      return "text-muted-foreground";
  }
}

export function ExamReportPanel({
  examId,
  initialTitle = "",
  initialSections = [],
  backHref = "/admin/exams",
}: ExamReportPanelProps) {
  const [sections, setSections] = useState<Section[]>(initialSections);
  const [selectedGroupId, setSelectedGroupId] = useState<string>("all");
  const [reportName, setReportName] = useState<string>(initialTitle);
  const [reportData, setReportData] = useState<ExamCdcReportData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isDownloading, setIsDownloading] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadSections() {
      try {
        const available = await getAvailableExamSections(examId);
        if (active) {
          setSections(available);
        }
      } catch (err) {
        console.error("Failed to load sections", err);
      }
    }
    loadSections();
    return () => {
      active = false;
    };
  }, [examId]);

  useEffect(() => {
    let active = true;
    async function loadReport() {
      setIsLoading(true);
      try {
        const groupFilter =
          selectedGroupId === "all" ? undefined : selectedGroupId;
        const res = await getExamCdcReportData(examId, groupFilter);
        if (!active) return;

        if (res.success && res.data) {
          const loadedData = res.data;
          setReportData(loadedData);
          setReportName((prev) => prev || loadedData.exam.title);
        } else {
          setReportData(null);
          toast.error(res.error || "Failed to load report data");
        }
      } catch (err) {
        if (!active) return;
        console.error("Failed to load report data", err);
        setReportData(null);
        toast.error("Failed to load report data");
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }
    loadReport();
    return () => {
      active = false;
    };
  }, [examId, selectedGroupId]);

  const effectiveReportData = useMemo<ExamCdcReportData | null>(() => {
    if (!reportData) return null;
    const customName = reportName.trim();
    if (!customName) return reportData;

    const upperCustom = customName.toUpperCase();
    let nextCourseHeader = reportData.courseHeader;
    let nextResultHeader = reportData.resultHeader;

    if (reportData.resultHeader.trim()) {
      nextResultHeader = upperCustom;
    } else {
      const semMatch = reportData.courseHeader.match(
        /^(B\.TECH\s+[IVX]+\s+SEMESTER\s*-\s*)/i,
      );
      const semPrefix =
        semMatch && !/b\.?\s*tech|semester/i.test(customName)
          ? semMatch[1]
          : "";
      nextCourseHeader = `${semPrefix}${upperCustom}`;
    }

    return {
      ...reportData,
      exam: {
        ...reportData.exam,
        title: customName,
      },
      assessmentName: customName,
      courseHeader: nextCourseHeader,
      resultHeader: nextResultHeader,
    };
  }, [reportData, reportName]);

  const handleDownload = async (format: "pdf" | "excel" | "csv" | "word") => {
    if (!effectiveReportData || effectiveReportData.students.length === 0) {
      toast.error(
        "No student records available to download for this selection.",
      );
      return;
    }

    const formatLabels: Record<typeof format, string> = {
      pdf: "PDF",
      excel: "Excel",
      csv: "CSV",
      word: "Word",
    };

    setIsDownloading(true);
    const label = formatLabels[format];
    const toastId = toast.loading(`Generating CDC Report ${label}...`);
    try {
      if (format === "pdf") {
        await exportExamCdcReportPDF(effectiveReportData);
      } else if (format === "excel") {
        exportExamCdcReportExcel(effectiveReportData);
      } else if (format === "csv") {
        exportExamCdcReportCSV(effectiveReportData);
      } else {
        await exportExamCdcReportWord(effectiveReportData);
      }
      toast.success(`CDC Report ${label} downloaded!`, { id: toastId });
    } catch (error) {
      console.error(`Failed to generate CDC report ${label}`, error);
      const msg =
        error instanceof Error
          ? error.message
          : `Failed to generate CDC report ${label}`;
      toast.error(msg, { id: toastId });
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-5 min-h-0">
      {/* Section selector & Download bar */}
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 bg-muted/40 p-4 rounded-xl border">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-muted-foreground">
              Section:
            </span>
            <Select
              value={selectedGroupId}
              onValueChange={setSelectedGroupId}
              disabled={isDownloading}
            >
              <SelectTrigger className="w-60 h-9 bg-background">
                <SelectValue placeholder="Select section..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Sections (All Students)</SelectItem>
                {sections.map((section) => (
                  <SelectItem key={section.id} value={section.id}>
                    {section.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-muted-foreground whitespace-nowrap">
              Report Name:
            </span>
            <Input
              value={reportName}
              onChange={(e) => setReportName(e.target.value)}
              placeholder="Enter report / assessment name..."
              aria-label="Report Name"
              className="w-64 h-9 bg-background"
              disabled={isDownloading}
            />
          </div>

          {reportData && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground bg-background px-3 py-1.5 rounded-lg border">
              <Users className="h-4 w-4" />
              <span>
                <span className="font-semibold text-foreground">
                  {reportData.totalAppeared}
                </span>{" "}
                {reportData.totalAppeared === 1 ? "student" : "students"}
              </span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 self-end md:self-auto">
          <Link href={backHref}>
            <Button variant="outline" size="sm" className="gap-1.5">
              <ArrowLeft className="h-4 w-4" />
              Back to Exams
            </Button>
          </Link>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                disabled={
                  isLoading ||
                  isDownloading ||
                  !reportData ||
                  reportData.students.length === 0
                }
                className="gap-1.5"
              >
                {isDownloading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Download Report
                <ChevronDown className="h-3.5 w-3.5 opacity-80" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => handleDownload("pdf")}>
                PDF (.pdf)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleDownload("excel")}>
                Excel (.xlsx)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleDownload("csv")}>
                CSV (.csv)
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => handleDownload("word")}>
                Word (.doc)
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Report Metadata & Band Counts */}
      {reportData && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-sm">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-muted-foreground">
            <span>
              <strong className="text-foreground">Faculty:</strong>{" "}
              {reportData.facultyName || "Faculty Incharge"}
            </span>
            <span>
              <strong className="text-foreground">Branch &amp; Section:</strong>{" "}
              {reportData.branchAndSection}
            </span>
            <span>
              <strong className="text-foreground">Assessment:</strong>{" "}
              {reportName.trim() || reportData.exam.title}
            </span>
            {reportData.weekNo && (
              <span>
                <strong className="text-foreground">Week No:</strong>{" "}
                {reportData.weekNo}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="text-purple-700 dark:text-purple-400"
            >
              Excellence: {reportData.totals.excellence}
            </Badge>
            <Badge
              variant="outline"
              className="text-blue-700 dark:text-blue-400"
            >
              Elite: {reportData.totals.elite}
            </Badge>
            <Badge
              variant="outline"
              className="text-amber-700 dark:text-amber-400"
            >
              Gold: {reportData.totals.gold}
            </Badge>
            <Badge
              variant="outline"
              className="text-slate-600 dark:text-slate-400"
            >
              Silver: {reportData.totals.silver}
            </Badge>
          </div>
        </div>
      )}

      {/* Student Preview Table */}
      <div className="flex-1 rounded-xl border bg-background overflow-auto">
        {isLoading ? (
          <div className="flex items-center justify-center py-16 text-sm text-muted-foreground gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading report data...
          </div>
        ) : !reportData || reportData.students.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center px-4 gap-2">
            <FileText className="h-8 w-8 text-muted-foreground/60" />
            <p className="text-sm font-medium">No student submissions found</p>
            <p className="text-xs text-muted-foreground">
              {selectedGroupId === "all"
                ? "There are no student attempts recorded for this exam yet."
                : "No students from the selected section have attempted this exam yet."}
            </p>
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-16 text-center">S No.</TableHead>
                <TableHead className="w-36 text-center">Roll No.</TableHead>
                <TableHead>Name of the Student</TableHead>
                <TableHead className="w-24 text-center">Score</TableHead>
                <TableHead className="w-32 text-center">Badge</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reportData.students.map((student, index) => (
                <TableRow key={`${student.rollNumber}-${index}`}>
                  <TableCell className="text-center">{index + 1}</TableCell>
                  <TableCell className="text-center font-mono text-xs">
                    {student.rollNumber.toUpperCase()}
                  </TableCell>
                  <TableCell className="uppercase">{student.name}</TableCell>
                  <TableCell className="text-center font-medium">
                    {student.marks}
                  </TableCell>
                  <TableCell
                    className={`text-center ${getBadgeClassName(student.badge)}`}
                  >
                    {student.badge && student.badge !== "-"
                      ? student.badge
                      : ""}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
