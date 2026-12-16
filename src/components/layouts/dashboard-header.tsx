"use client";

import { usePathname } from "next/navigation";
import React from "react";
import { SidebarTrigger } from "@/components/animate-ui/components/radix/sidebar";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import JetIndicator from "../jet-indicator";

const labelMap: Record<string, string> = {
  dashboard: "Dashboard",
  faculty: "Faculty",
  problems: "Problems",
  collections: "Collections",
  playground: "Playground",
  exams: "Examinations",
  assessments: "Assessments",
  analytics: "Analytics",
  requests: "Requests",
  submissions: "Submissions",
  attendance: "Attendance",
  results: "Results",
  edit: "Edit",
  new: "Create",
  settings: "Settings",
  u: "User",
  me: "Profile",
  labs: "Laboratory",
  code365: "Code365",
};

const UUID_RE = /^[0-9a-f-]{36}$/i;

export function DashboardHeader() {
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean);
  const assessmentsIdx = segments.indexOf("assessments");

  const crumbs = segments.map((seg, idx) => {
    const href = `/${segments.slice(0, idx + 1).join("/")}`;
    let label = labelMap[seg];
    let isNonClickable = false;

    if (!label) {
      if (assessmentsIdx !== -1 && idx > assessmentsIdx) {
        if (idx === assessmentsIdx + 1) {
          label = "Folder";
        } else if (UUID_RE.test(seg)) {
          label = "Assessment";
          isNonClickable =
            segments[idx + 1] === "submissions" ||
            segments[idx + 1] === "attendance" ||
            segments[idx + 1] === "results";
        }
      } else if (UUID_RE.test(seg)) {
        if (segments[idx - 1] === "labs") {
          label = "Exercises";
        } else if (segments[idx - 1] === "exams") {
          label = "Exam";
        } else {
          label = "Workspace";
        }
      }
    }

    if (!label) {
      label = seg.charAt(0).toUpperCase() + seg.slice(1);
    }

    const isLast = idx === segments.length - 1;
    if (label === "Workspace" && segments[idx + 1] === "results") {
      isNonClickable = true;
    }
    return { href, label, isLast, isNonClickable };
  });

  return (
    <header className="sticky top-0 py-1 pr-4 z-50 flex shrink-0 items-center border-b bg-background">
      <SidebarTrigger className="m-2 mr-4" />
      <Breadcrumb className="flex-1">
        <BreadcrumbList>
          {crumbs.map((crumb, idx) => (
            <React.Fragment key={crumb.href}>
              {idx > 0 && <BreadcrumbSeparator />}
              <BreadcrumbItem>
                {crumb.isLast ? (
                  <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                ) : crumb.isNonClickable ? (
                  <span className="text-muted-foreground">{crumb.label}</span>
                ) : (
                  <BreadcrumbLink href={crumb.href}>
                    {crumb.label}
                  </BreadcrumbLink>
                )}
              </BreadcrumbItem>
            </React.Fragment>
          ))}
        </BreadcrumbList>
      </Breadcrumb>
      <JetIndicator />
    </header>
  );
}
