import type { ExamCdcReportData } from "@/actions/admin/exams";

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
    throw new Error("Failed to initialize PDF generation engine. Please refresh and try again.");
  }

  const doc = new jsPDF({ unit: "pt", format: "letter" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginL = 54;
  const marginR = 54;
  const contentWidth = pageWidth - marginL - marginR;

  // 1. IARE Crest Logo (left side of header)
  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = "/iare-shield-crest.png";
    await new Promise((resolve) => {
      img.onload = resolve;
      img.onerror = resolve; // Continue even if image load fails
    });
    if (img.complete && img.naturalWidth > 0) {
      doc.addImage(img, "PNG", 54, 30, 46, 52);
    }
  } catch (err) {
    console.warn("Could not render crest logo", err);
  }

  // 2. College Header text (centered)
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.setTextColor(0, 0, 0);
  doc.text("INSTITUTE OF AERONAUTICAL ENGINEERING", pageWidth / 2, 45, { align: "center" });

  doc.setFontSize(9.5);
  doc.text("(AUTONOMOUS)", pageWidth / 2, 58, { align: "center" });

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text("Dundigal - 500 043, Hyderabad", pageWidth / 2, 71, { align: "center" });

  // 3. Official CDC Red Title
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(192, 0, 0);
  doc.text("CAREER DEVELOPMENT CENTRE", pageWidth / 2, 94, { align: "center" });

  // 4. Blue Exam Title
  doc.setFontSize(11);
  doc.setTextColor(43, 87, 154);
  doc.text(data.exam.title.toUpperCase(), pageWidth / 2, 112, {
    align: "center",
    maxWidth: contentWidth,
  });

  // 5. Date (Right-aligned, exam end date)
  const rawDate = data.exam.endTime ? new Date(data.exam.endTime) : new Date();
  const stamp = isNaN(rawDate.getTime()) ? new Date() : rawDate;
  const MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];
  const dateStr = `${stamp.getDate()} ${MONTHS[stamp.getMonth()]}, ${stamp.getFullYear()}`;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(0, 0, 0);
  doc.text(dateStr, pageWidth - marginR, 132, { align: "right" });

  // 6. Left Column: Metadata Block
  let leftY = 148;
  const drawMeta = (key: string, val: string) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.setTextColor(0, 0, 0);
    doc.text(key, marginL, leftY);
    const keyWidth = doc.getTextWidth(key);
    doc.setFont("helvetica", "normal");
    doc.text(val, marginL + keyWidth, leftY);
    leftY += 15;
  };

  drawMeta("Assessment Platform: ", "BuildIT");
  drawMeta("Name of the Faculty: ", data.facultyName || "Faculty Incharge");
  drawMeta("Batch: ", data.batch || data.scopeLabel || "Overall");
  drawMeta("Topic: ", data.topic || data.exam.title);

  // 7. Right Column: Performance Band Criteria Legend (Pushed to the right under the date)
  const rightX = 350;
  let rightY = 148;
  const drawLegend = (badge: string, color: [number, number, number], desc: string) => {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(color[0], color[1], color[2]);
    doc.text(badge, rightX, rightY);
    const w = doc.getTextWidth(badge);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(0, 0, 0);
    doc.text(` – ${desc}`, rightX + w, rightY);
    rightY += 14;
  };

  drawLegend("Excellence", [107, 33, 168], "100% cumulative score");
  drawLegend("Elite", [30, 64, 175], "90% to below 100%");
  drawLegend("Gold", [180, 83, 9], "80% to below 90%");
  drawLegend("Silver", [100, 116, 139], "75% to below 80%");

  const startTableY = Math.max(leftY, rightY) + 8;

  // 8. Ranked Student Table (Starts higher up to maximize page space)
  const studentRows = data.students.map((s, i) => [
    `${i + 1}.`,
    s.rollNumber.toUpperCase(),
    s.name.toUpperCase(),
    String(s.marks),
    s.badge,
  ]);

  autoTable(doc, {
    head: [["S No.", "Roll No.", "Name of the Student", "Score", "Badge"]],
    body: studentRows,
    startY: startTableY,
    margin: { left: marginL, right: marginR },
    styles: {
      fontSize: 9,
      cellPadding: 4.5,
      lineColor: [0, 0, 0],
      lineWidth: 0.5,
      textColor: [0, 0, 0],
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
      0: { halign: "center", cellWidth: 40 },
      1: { halign: "center", cellWidth: 80 },
      2: { halign: "left", cellWidth: 234 },
      3: { halign: "center", cellWidth: 65 },
      4: { halign: "center", cellWidth: 85 },
    },
    didParseCell: (hookData: any) => {
      if (hookData.section === "body" && hookData.column.index === 4) {
        hookData.cell.styles.fontStyle = "bold";
        const badge = hookData.cell.raw;
        if (badge === "Excellence") hookData.cell.styles.textColor = [107, 33, 168];
        else if (badge === "Elite") hookData.cell.styles.textColor = [30, 64, 175];
        else if (badge === "Gold") hookData.cell.styles.textColor = [180, 83, 9];
        else if (badge === "Silver") hookData.cell.styles.textColor = [100, 116, 139];
      }
    },
    theme: "grid",
    didDrawPage: (dataHook: any) => {
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.setTextColor(120, 120, 120);
      const pageNum = dataHook.pageNumber || doc.internal.getCurrentPageInfo().pageNumber;
      doc.text(`Page ${pageNum}`, marginL, pageHeight - 24);
      doc.setTextColor(0, 0, 0);
    },
  });

  // 9. Signer Title at report end
  const studentTable = (doc as any).lastAutoTable;
  const finalY = studentTable ? studentTable.finalY : pageHeight - 50;
  if (finalY + 36 > pageHeight - 24) {
    doc.addPage();
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(120, 120, 120);
    doc.text(`Page ${doc.internal.getNumberOfPages()}`, marginL, pageHeight - 24);
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(80, 80, 80);
  const signerTitle = data.role === "admin" ? "DEAN - CDC" : "FACULTY INCHARGE";
  doc.text(signerTitle, pageWidth - marginR, pageHeight - 24, { align: "right" });
  doc.setTextColor(0, 0, 0);

  // Download directly
  const cleanTitle = data.exam.title.replace(/[^a-zA-Z0-9]/g, "_") || "Exam";
  doc.save(`${cleanTitle}_Official_Results.pdf`);
}
