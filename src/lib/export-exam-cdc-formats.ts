import * as XLSX from "xlsx";
import type { ExamCdcReportData } from "@/actions/admin/exams";
import {
  formatCdcReportDate,
  getCdcReportBaseFilename,
} from "./export-exam-cdc-pdf";

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function escapeCsvField(value: string | number): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeBadge(badge: string): string {
  return badge && badge !== "-" ? badge : "";
}

function getBadgeHexColor(badge: string): string {
  switch (badge) {
    case "Excellence":
      return "#6b21a8";
    case "Elite":
      return "#1e40af";
    case "Gold":
      return "#b46e09";
    case "Silver":
      return "#64748b";
    default:
      return "#000000";
  }
}

export function exportExamCdcReportExcel(data: ExamCdcReportData) {
  if (typeof window === "undefined") {
    throw new Error("Excel export is only supported in the browser");
  }

  const courseText = (data.courseHeader || data.exam.title).toUpperCase();
  const resultText = (data.resultHeader || "").trim().toUpperCase();
  const dateStr = formatCdcReportDate(data.exam.endTime);

  const metaRows: (string | number)[][] = [
    ["INSTITUTE OF AERONAUTICAL ENGINEERING (AUTONOMOUS)"],
    ["Dundigal - 500 043, Hyderabad"],
    ["CAREER DEVELOPMENT CENTRE"],
    [courseText],
  ];
  if (resultText) {
    metaRows.push([resultText]);
  }
  const customAssessment = data.assessmentName?.trim();
  const assessmentValue = customAssessment || data.exam.title;
  metaRows.push(
    [`Date: ${dateStr}`],
    [`Name of the Faculty: ${data.facultyName || "Faculty Incharge"}`],
    [
      `Branch and Section: ${data.branchAndSection || data.scopeLabel || "Overall"}`,
    ],
  );
  if (customAssessment) {
    metaRows.push([`Assessment: ${customAssessment}`]);
    if (data.weekNo) {
      metaRows.push([`Week No:${data.weekNo}`]);
    }
  } else if (data.weekNo) {
    metaRows.push([`Week No:${data.weekNo}`]);
  } else {
    metaRows.push([`Assessment: ${assessmentValue}`]);
  }
  metaRows.push([]);

  const tableHeader = [
    "S No.",
    "Roll No.",
    "Name of the Student",
    "Score",
    "Badge",
  ];
  const studentRows = data.students.map((s, idx) => [
    idx + 1,
    s.rollNumber.toUpperCase(),
    s.name.toUpperCase(),
    s.marks,
    normalizeBadge(s.badge),
  ]);

  const ws = XLSX.utils.aoa_to_sheet([
    ...metaRows,
    tableHeader,
    ...studentRows,
  ]);
  ws["!cols"] = [
    { wch: 8 },
    { wch: 18 },
    { wch: 38 },
    { wch: 10 },
    { wch: 16 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Official Results");
  XLSX.writeFile(wb, `${getCdcReportBaseFilename(data)}.xlsx`);
}

export function exportExamCdcReportCSV(data: ExamCdcReportData) {
  if (typeof window === "undefined") {
    throw new Error("CSV export is only supported in the browser");
  }

  const headers = [
    "S No.",
    "Roll No.",
    "Name of the Student",
    "Score",
    "Badge",
  ];
  const lines = [
    headers.map(escapeCsvField).join(","),
    ...data.students.map((s, idx) =>
      [
        idx + 1,
        s.rollNumber.toUpperCase(),
        s.name.toUpperCase(),
        s.marks,
        normalizeBadge(s.badge),
      ]
        .map(escapeCsvField)
        .join(","),
    ),
  ];

  const blob = new Blob(["\ufeff", lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  triggerBlobDownload(blob, `${getCdcReportBaseFilename(data)}.csv`);
}

async function fetchCrestDataUri(): Promise<string> {
  try {
    const resp = await fetch("/iare-shield-crest.png");
    if (!resp.ok) return "";
    const blob = await resp.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        resolve(typeof reader.result === "string" ? reader.result : "");
      reader.onerror = () => resolve("");
      reader.readAsDataURL(blob);
    });
  } catch {
    return "";
  }
}

export async function exportExamCdcReportWord(data: ExamCdcReportData) {
  if (typeof window === "undefined") {
    throw new Error("Word export is only supported in the browser");
  }

  const crestUri = await fetchCrestDataUri();
  const dateStr = formatCdcReportDate(data.exam.endTime);
  const courseText = (data.courseHeader || data.exam.title).toUpperCase();
  const resultText = (data.resultHeader || "").trim().toUpperCase();
  const customAssessment = data.assessmentName?.trim();
  const metaExtraLines = customAssessment
    ? `<div>Assessment: ${escapeHtml(customAssessment)}</div>${
        data.weekNo ? `<div>Week No:${escapeHtml(data.weekNo)}</div>` : ""
      }`
    : data.weekNo
      ? `<div>Week No:${escapeHtml(data.weekNo)}</div>`
      : `<div>Assessment: ${escapeHtml(data.exam.title)}</div>`;

  const rowsHtml = data.students
    .map((s, idx) => {
      const badge = normalizeBadge(s.badge);
      const badgeColor = getBadgeHexColor(badge);
      return `
        <tr>
          <td style="text-align:center;padding:5px 8px;border:1px solid #000;">${idx + 1}</td>
          <td style="text-align:center;padding:5px 8px;border:1px solid #000;">${escapeHtml(s.rollNumber.toUpperCase())}</td>
          <td style="text-align:left;padding:5px 8px;border:1px solid #000;">${escapeHtml(s.name.toUpperCase())}</td>
          <td style="text-align:center;padding:5px 8px;border:1px solid #000;">${s.marks}</td>
          <td style="text-align:center;padding:5px 8px;border:1px solid #000;font-weight:bold;color:${badgeColor};">${escapeHtml(badge)}</td>
        </tr>
      `;
    })
    .join("");

  const htmlDoc = `
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(data.exam.title)} - Official Results</title>
</head>
<body style="font-family:Arial,Helvetica,sans-serif;color:#000;margin:28px 36px;">
  <table style="width:100%;border-collapse:collapse;margin-bottom:6px;">
    <tr>
      ${crestUri ? `<td style="width:52px;vertical-align:middle;"><img src="${crestUri}" width="44" height="48" alt="IARE Crest" /></td>` : ""}
      <td style="text-align:center;vertical-align:middle;">
        <div style="font-size:15px;font-weight:bold;">INSTITUTE OF AERONAUTICAL ENGINEERING</div>
        <div style="font-size:11px;font-weight:bold;">(AUTONOMOUS)</div>
        <div style="font-size:10.5px;">Dundigal - 500 043, Hyderabad</div>
      </td>
      ${crestUri ? `<td style="width:52px;"></td>` : ""}
    </tr>
  </table>

  <div style="text-align:center;font-size:13px;font-weight:bold;color:#c00000;margin-top:6px;">CAREER DEVELOPMENT CENTRE</div>
  <div style="text-align:center;font-size:11.5px;font-weight:bold;color:${resultText ? "#000000" : "#2b579a"};margin-top:4px;">${escapeHtml(courseText)}</div>
  ${resultText ? `<div style="text-align:center;font-size:11.5px;font-weight:bold;color:#2b579a;margin-top:4px;">${escapeHtml(resultText)}</div>` : ""}

  <div style="text-align:right;font-size:10.5px;margin-top:8px;">${escapeHtml(dateStr)}</div>

  <div style="font-size:10.5px;font-weight:bold;color:#1b365d;margin-top:8px;line-height:1.55;">
    <div>Name of the Faculty: ${escapeHtml(data.facultyName || "Faculty Incharge")}</div>
    <div>Branch and Section: ${escapeHtml(data.branchAndSection || data.scopeLabel || "Overall")}</div>
    ${metaExtraLines}
  </div>

  <div style="font-size:10px;font-weight:bold;color:#1b365d;margin-top:8px;margin-bottom:10px;line-height:1.5;">
    <div><span style="color:#6b21a8;">Excellence</span> &ndash; 100% cumulative score</div>
    <div><span style="color:#1e40af;">Elite</span> &ndash; 90% to below 100%</div>
    <div><span style="color:#b46e09;">Gold</span> &ndash; 80% to below 90%</div>
    <div><span style="color:#64748b;">Silver</span> &ndash; 75% to below 80%</div>
  </div>

  <table style="width:100%;border-collapse:collapse;font-size:10.5px;">
    <thead>
      <tr>
        <th style="width:50px;text-align:center;padding:6px 8px;border:1px solid #000;background:#ffffff;color:#000;">S No.</th>
        <th style="width:110px;text-align:center;padding:6px 8px;border:1px solid #000;background:#ffffff;color:#000;">Roll No.</th>
        <th style="text-align:center;padding:6px 8px;border:1px solid #000;background:#ffffff;color:#000;">Name of the Student</th>
        <th style="width:70px;text-align:center;padding:6px 8px;border:1px solid #000;background:#ffffff;color:#000;">Score</th>
        <th style="width:95px;text-align:center;padding:6px 8px;border:1px solid #000;background:#ffffff;color:#000;">Badge</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div style="text-align:right;font-size:11px;font-weight:bold;margin-top:28px;">DEAN, CDC</div>
</body>
</html>`;

  const blob = new Blob(["\ufeff", htmlDoc], { type: "application/msword" });
  triggerBlobDownload(blob, `${getCdcReportBaseFilename(data)}.doc`);
}
