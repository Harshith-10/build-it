import {
  FileQuestion,
  FlaskConical,
  GraduationCap,
  Library,
  MessageSquare,
  Plus,
  Users,
} from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";
import { getDashboardAnalytics } from "@/actions/admin/analytics";
import { getAdminDashboardStats } from "@/actions/admin/dashboard";
import { DashboardAnalytics } from "@/components/admin/dashboard/dashboard-analytics";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";

async function DashboardAnalyticsSection() {
  const analyticsData = await getDashboardAnalytics();
  return <DashboardAnalytics initialData={analyticsData} />;
}

function DashboardAnalyticsSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-2">
          <Skeleton className="h-6 w-64" />
          <Skeleton className="h-4 w-80" />
        </div>
        <div className="flex items-center gap-2.5">
          <Skeleton className="h-9 w-52" />
          <Skeleton className="h-9 w-24" />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {[1, 2, 3].map((item) => (
          <Card key={item}>
            <CardHeader className="pb-2">
              <Skeleton className="h-4 w-28" />
            </CardHeader>
            <CardContent className="space-y-2">
              <Skeleton className="h-9 w-24" />
              <Skeleton className="h-3 w-36" />
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader className="pb-4">
            <Skeleton className="h-5 w-44" />
            <Skeleton className="h-4 w-56" />
          </CardHeader>
          <CardContent>
            <Skeleton className="h-[280px] w-full" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-3">
            <Skeleton className="h-5 w-40" />
            <Skeleton className="h-4 w-48" />
          </CardHeader>
          <CardContent className="space-y-3">
            <Skeleton className="h-[210px] w-full" />
            <Skeleton className="h-4 w-full" />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export default async function AdminDashboard() {
  const counts = await getAdminDashboardStats();

  const stats = [
    {
      title: "Users",
      value: counts.users,
      icon: Users,
      href: "/admin/users",
      color:
        "from-blue-500/10 to-blue-500/5 dark:from-blue-500/20 dark:to-blue-500/5",
      iconColor: "text-blue-600 dark:text-blue-400",
    },
    {
      title: "Examinations",
      value: counts.exams,
      icon: GraduationCap,
      href: "/admin/exams",
      color:
        "from-violet-500/10 to-violet-500/5 dark:from-violet-500/20 dark:to-violet-500/5",
      iconColor: "text-violet-600 dark:text-violet-400",
    },
    {
      title: "Laboratories",
      value: counts.labs,
      icon: FlaskConical,
      href: "/admin/labs",
      color:
        "from-cyan-500/10 to-cyan-500/5 dark:from-cyan-500/20 dark:to-cyan-500/5",
      iconColor: "text-cyan-600 dark:text-cyan-400",
    },
    {
      title: "Problems",
      value: counts.problems,
      icon: FileQuestion,
      href: "/admin/problems",
      color:
        "from-amber-500/10 to-amber-500/5 dark:from-amber-500/20 dark:to-amber-500/5",
      iconColor: "text-amber-600 dark:text-amber-400",
    },
    {
      title: "Groups",
      value: counts.groups,
      icon: Users,
      href: "/admin/groups",
      color:
        "from-emerald-500/10 to-emerald-500/5 dark:from-emerald-500/20 dark:to-emerald-500/5",
      iconColor: "text-emerald-600 dark:text-emerald-400",
    },
    {
      title: "Collections",
      value: counts.collections,
      icon: Library,
      href: "/admin/collections",
      color:
        "from-rose-500/10 to-rose-500/5 dark:from-rose-500/20 dark:to-rose-500/5",
      iconColor: "text-rose-600 dark:text-rose-400",
    },
    {
      title: "Open Requests",
      value: counts.openRequests,
      icon: MessageSquare,
      href: "/admin/requests",
      color:
        "from-indigo-500/10 to-indigo-500/5 dark:from-indigo-500/20 dark:to-indigo-500/5",
      iconColor: "text-indigo-600 dark:text-indigo-400",
    },
  ];

  const quickActions = [
    {
      label: "Create Problem",
      href: "/admin/problems/new",
      icon: FileQuestion,
      description: "Add a new coding problem",
    },
    {
      label: "Create Exam",
      href: "/admin/exams/new",
      icon: GraduationCap,
      description: "Schedule a new exam",
    },
    {
      label: "Create Lab",
      href: "/admin/labs/new",
      icon: FlaskConical,
      description: "Setup laboratory exercises",
    },
    {
      label: "Import Users",
      href: "/admin/users",
      icon: Users,
      description: "Bulk import from CSV",
    },
    {
      label: "Create Collection",
      href: "/admin/collections/new",
      icon: Library,
      description: "Organize problems",
    },
  ];

  return (
    <div className="flex flex-col gap-8 pb-8">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Admin Dashboard</h1>
        <p className="text-muted-foreground">
          Real-time analytics and overview of the BuildIT platform
        </p>
      </div>

      {/* Resource Stats */}
      <div className="grid gap-3.5 grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
        {stats.map((stat) => (
          <Link key={stat.title} href={stat.href}>
            <Card
              className={`bg-linear-to-br ${stat.color} border transition-all hover:shadow-md hover:scale-[1.01] hover:border-primary/30 cursor-pointer h-full`}
            >
              <CardContent className="p-4 flex items-center justify-between gap-3 h-full">
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold text-muted-foreground truncate">
                    {stat.title}
                  </p>
                  <div className="text-3xl font-bold tracking-tight">
                    {stat.value}
                  </div>
                </div>
                <div className="rounded-xl bg-background/60 dark:bg-background/40 p-2.5 border border-border/50 shrink-0 shadow-xs">
                  <stat.icon className={`h-5 w-5 ${stat.iconColor}`} />
                </div>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>

      <Separator />

      {/* Live Visit & Group Analytics Section */}
      <Suspense fallback={<DashboardAnalyticsSkeleton />}>
        <DashboardAnalyticsSection />
      </Suspense>

      <Separator />

      {/* Quick Actions */}
      <div>
        <h2 className="text-lg font-semibold mb-3">Quick Actions</h2>
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
          {quickActions.map((action) => (
            <Link key={action.label} href={action.href}>
              <Card className="transition-all hover:shadow-md hover:border-primary/30 cursor-pointer group h-full">
                <CardContent className="flex items-center gap-3.5 p-4">
                  <div className="rounded-lg bg-primary/10 p-2.5 group-hover:bg-primary/20 transition-colors shrink-0">
                    <action.icon className="h-5 w-5 text-primary" />
                  </div>
                  <div className="min-w-0">
                    <div className="font-medium text-sm flex items-center gap-1">
                      <span className="truncate">{action.label}</span>
                      <Plus className="h-3.5 w-3.5 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" />
                    </div>
                    <p className="text-xs text-muted-foreground truncate">
                      {action.description}
                    </p>
                  </div>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
