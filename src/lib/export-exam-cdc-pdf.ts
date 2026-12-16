import type { ExamCdcReportData } from "@/actions/admin/exams";

export function formatCdcReportDate(endTime?: Date | string | null): string {
  const rawDate = endTime ? new Date(endTime) : new Date();
  const stamp = Number.isNaN(rawDate.getTime()) ? new Date() : rawDate;
  const MONTHS = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  return `${stamp.getDate()} ${MONTHS[stamp.getMonth()]}, ${stamp.getFullYear()}`;
}

export function getCdcReportBaseFilename(data: ExamCdcReportData): string {
  const rawTitle = data.assessmentName?.trim() || data.exam.title;
  const cleanTitle =
    rawTitle.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Exam";
  const cleanScope =
    data.scopeLabel && data.scopeLabel !== "Overall"
      ? data.scopeLabel.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "")
      : "All_Sections";
  return cleanScope
    ? `${cleanTitle}_${cleanScope}_Official_Results`
    : `${cleanTitle}_Official_Results`;
}

export async function exportExamCdcReportPDF(data: ExamCdcReportData) {
  if (typeof window === "undefined") {
    throw new Error("PDF generation is only supported in the browser");
  }

  let jsPDF: any;
  let autoTable: any;

  try {
    const jspdfModule = await import("jspdf");
    jsPDF = jspdfModule.default || jspdfModule.jsPDF || jspdfModule;
    const autotableModule = await import("jspdf-autotable");
    autoTable = autotableModule.default || autotableModule;
  } catch (err) {
    console.error("Failed to load PDF library", err);
    throw new Error(
      "Failed to initialize PDF generation engine. Please refresh and try again.",
    );
  }

  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginL = 54;
  const marginR = 54;
  const marginTop = 36;
  const marginBottom = 36;
  const contentWidth = pageWidth - marginL - marginR;

  // 1. College Header text (centered) & IARE Crest Logo immediately to its left
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13.5);
  const titleText = "INSTITUTE OF AERONAUTICAL ENGINEERING";
  const titleWidth = doc.getTextWidth(titleText);

  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = "/iare-shield-crest.png";
    await new Promise((resolve) => {
      img.onload = resolve;
      img.onerror = resolve; // Continue even if image load fails
    });
    if (img.complete && img.naturalWidth > 0) {
      const crestWidth = 40;
      const crestHeight = 44;
      const crestX = Math.max(
        marginL,
        (pageWidth - titleWidth) / 2 - crestWidth - 8,
      );
      doc.addImage(img, "PNG", crestX, 30, crestWidth, crestHeight);
    }
  } catch (err) {
    console.warn("Could not render crest logo", err);
  }

  doc.setTextColor(0, 0, 0);
  doc.text(titleText, pageWidth / 2, 46, { align: "center" });

  doc.setFontSize(10);
  doc.text("(AUTONOMOUS)", pageWidth / 2, 60, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.text("Dundigal - 500 043, Hyderabad", pageWidth / 2, 74, {
    align: "center",
  });

  // 2. Official CDC Red Title
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11.5);
  doc.setTextColor(192, 0, 0);
  doc.text("CAREER DEVELOPMENT CENTRE", pageWidth / 2, 96, { align: "center" });

  // 3. Course / Exam Subtitle & Optional Result Title
  let headerY = 114;
  const courseText = (data.courseHeader || data.exam.title).toUpperCase();
  const resultText = (data.resultHeader || "").trim().toUpperCase();

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  if (resultText) {
    doc.setTextColor(0, 0, 0);
  } else {
    doc.setTextColor(43, 87, 154);
  }
  const courseLines: string[] = doc.splitTextToSize(courseText, contentWidth);
  doc.text(courseLines, pageWidth / 2, headerY, { align: "center" });
  headerY += courseLines.length * 14 + 4;

  if (resultText) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(43, 87, 154);
    const resultLines: string[] = doc.splitTextToSize(resultText, contentWidth);
    doc.text(resultLines, pageWidth / 2, headerY, { align: "center" });
    headerY += resultLines.length * 14 + 4;
  }

  // 5. Date (Right-aligned, exam end date)
  const dateStr = formatCdcReportDate(data.exam.endTime);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(0, 0, 0);
  doc.text(dateStr, pageWidth - marginR, headerY, { align: "right" });

  // 6. Single-Column Metadata Block (Left-aligned, Dark Navy Bold)
  const navyColor: [number, number, number] = [27, 54, 93];
  let metaY = headerY + 18;

  const drawMetaLine = (label: string, value: string) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(navyColor[0], navyColor[1], navyColor[2]);
    const lines: string[] = doc.splitTextToSize(
      `${label}${value}`,
      contentWidth,
    );
    doc.text(lines, marginL, metaY);
    metaY += lines.length * 14 + 3;
  };

  drawMetaLine("Name of the Faculty: ", data.facultyName || "Faculty Incharge");
  drawMetaLine(
    "Branch and Section: ",
    data.branchAndSection || data.scopeLabel || "Overall",
  );
  const customAssessment = data.assessmentName?.trim();
  if (customAssessment) {
    drawMetaLine("Assessment: ", customAssessment);
    if (data.weekNo) {
      drawMetaLine("Week No:", data.weekNo);
    }
  } else if (data.weekNo) {
    drawMetaLine("Week No:", data.weekNo);
  } else {
    drawMetaLine("Assessment: ", data.exam.title);
  }

  // 7. Stacked Performance Band Legend (Left-aligned, directly below metadata)
  metaY += 2;
  const drawLegend = (
    badge: string,
    badgeColor: [number, number, number],
    desc: string,
  ) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(badgeColor[0], badgeColor[1], badgeColor[2]);
    doc.text(badge, marginL, metaY);
    const badgeWidth = doc.getTextWidth(badge);
    doc.setTextColor(navyColor[0], navyColor[1], navyColor[2]);
    doc.text(` – ${desc}`, marginL + badgeWidth, metaY);
    metaY += 15;
  };

  drawLegend("Excellence", [107, 33, 168], "100% cumulative score");
  drawLegend("Elite", [30, 64, 175], "90% to below 100%");
  drawLegend("Gold", [180, 110, 9], "80% to below 90%");
  drawLegend("Silver", [100, 116, 139], "75% to below 80%");

  const startTableY = metaY + 4;

  // 8. Ranked Student Table (Header only on Page 1, blank Badge for < 75%)
  const studentRows = data.students.map((s, i) => [
    String(i + 1),
    s.rollNumber.toUpperCase(),
    s.name.toUpperCase(),
    String(s.marks),
    s.badge && s.badge !== "-" ? s.badge : "",
  ]);

  autoTable(doc, {
    head: [["S No.", "Roll No.", "Name of the Student", "Score", "Badge"]],
    body: studentRows,
    startY: startTableY,
    margin: {
      top: marginTop,
      bottom: marginBottom,
      left: marginL,
      right: marginR,
    },
    showHead: "firstPage",
    styles: {
      fontSize: 9,
      cellPadding: 4,
      lineColor: [0, 0, 0],
      lineWidth: 0.5,
      textColor: [0, 0, 0],
      valign: "middle",
    },
    headStyles: {
      fillColor: [255, 255, 255],
      textColor: [0, 0, 0],
      fontStyle: "bold",
      halign: "center",
      lineColor: [0, 0, 0],
      lineWidth: 0.5,
    },
    bodyStyles: {
      fillColor: [255, 255, 255],
      textColor: [0, 0, 0],
      lineColor: [0, 0, 0],
      lineWidth: 0.5,
    },
    columnStyles: {
      0: { halign: "center", cellWidth: 42 },
      1: { halign: "center", cellWidth: 82 },
      2: { halign: "left", cellWidth: 230 },
      3: { halign: "center", cellWidth: 65 },
      4: { halign: "center", cellWidth: 85 },
    },
    didParseCell: (hookData: any) => {
      if (hookData.section === "body" && hookData.column.index === 4) {
        hookData.cell.styles.fontStyle = "bold";
        const badge = hookData.cell.raw;
        if (badge === "Excellence")
          hookData.cell.styles.textColor = [107, 33, 168];
        else if (badge === "Elite")
          hookData.cell.styles.textColor = [30, 64, 175];
        else if (badge === "Gold")
          hookData.cell.styles.textColor = [180, 110, 9];
        else if (badge === "Silver")
          hookData.cell.styles.textColor = [100, 116, 139];
      }
    },
    theme: "grid",
  });

  // 9. Signer Title immediately below the table at report end
  const studentTable = (doc as any).lastAutoTable;
  const finalY = studentTable ? studentTable.finalY : startTableY + 40;
  let sigY = finalY + 36;
  if (sigY > pageHeight - marginBottom) {
    doc.addPage();
    sigY = marginTop + 20;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(0, 0, 0);
  doc.text("DEAN, CDC", pageWidth - marginR, sigY, { align: "right" });

  // Download directly
  doc.save(`${getCdcReportBaseFilename(data)}.pdf`);
}
