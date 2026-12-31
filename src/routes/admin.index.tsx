import { useApp } from "@/lib/store";
import AdminFirebaseNotice from "@/components/AdminFirebaseNotice";
import AdminHeader from "@/components/AdminHeader";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { BarChart3, Mail, MapPin, Users } from "lucide-react";

export default function Dashboard() {
  const { users, applications, audits, bulkInviteStatus } = useApp();
  const seekers = users.filter((u) => u.role === "seeker");
  const allTimeApplicants = applications.length;
  const sentApplicantIds = new Set(
    bulkInviteStatus
      .filter((status) => status.status === "sent" && status.applicationId)
      .map((status) => status.applicationId as string),
  );
  const newApplicants = applications.filter(
    (application) => !sentApplicantIds.has(application.id),
  ).length;
  const sent = sentApplicantIds.size;

  const countySources = [
    ...seekers.map((user) => user.county || "—"),
    ...applications.map((application) => application.county || "—"),
  ].filter(Boolean);
  const byCounty = group(countySources, (value) => value);

  const validApplications = applications.flatMap((application) => {
    const submittedAt = new Date(application.createdAt);
    return Number.isNaN(submittedAt.getTime()) ? [] : [{ application, submittedAt }];
  });
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const hourlyApplications = Array.from({ length: 24 }, (_, hour) => ({
    hour: new Date(2000, 0, 1, hour).toLocaleTimeString([], { hour: "numeric" }),
    applications: validApplications.filter(
      ({ submittedAt }) =>
        localDateKey(submittedAt) === localDateKey(today) && submittedAt.getHours() === hour,
    ).length,
  }));
  const dailyApplications = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(today);
    date.setDate(today.getDate() - (6 - index));
    const dateKey = localDateKey(date);
    return {
      day: date.toLocaleDateString([], { weekday: "short" }),
      applications: validApplications.filter(
        ({ submittedAt }) => localDateKey(submittedAt) === dateKey,
      ).length,
    };
  });
  const applicationStatuses = [
    ["Submitted", "submitted"],
    ["Reviewed", "reviewed"],
    ["Shortlisted", "shortlisted"],
    ["Hired", "hired"],
    ["Rejected", "rejected"],
  ].map(([label, status]): [string, number] => [
    label,
    applications.filter((application) => application.status === status).length,
  ]);

  return (
    <div className="space-y-6">
      <AdminFirebaseNotice />
      <AdminHeader
        title="Dashboard"
        subtitle="Monitor applicants, email activity, and regional recruitment data."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="All-time applicants" value={allTimeApplicants} icon={Users} tone="green" />
        <Stat label="New applicants" value={newApplicants} icon={Users} tone="gold" />
        <Stat label="Emails sent" value={sent} icon={Mail} tone="blue" />
      </div>

      <div className="grid gap-4">
        <Panel title="Users by county">
          <Bars data={byCounty} />
        </Panel>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Applications by hour">
          <p className="mb-3 text-xs text-muted-foreground">Today’s submissions · local time</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={hourlyApplications}
                margin={{ top: 4, right: 8, left: -20, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="hour" interval={2} tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar
                  dataKey="applications"
                  name="Applications"
                  fill="#14804a"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Applications — last 7 days">
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart
                data={dailyApplications}
                margin={{ top: 8, right: 12, left: -20, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line
                  type="monotone"
                  dataKey="applications"
                  name="Applications"
                  stroke="#14804a"
                  strokeWidth={3}
                  dot={{ r: 4, fill: "#14804a" }}
                  activeDot={{ r: 6 }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Application stages">
          <Bars data={applicationStatuses} />
        </Panel>
      </div>

      <Panel title="Recent admin activity">
        <ul className="divide-y text-sm">
          {audits.slice(0, 10).map((a) => (
            <li key={a.id} className="flex justify-between py-2">
              <span>
                <span className="font-mono text-xs text-muted-foreground">{a.adminAction}</span>{" "}
                {a.target}
              </span>
              <span className="text-xs text-muted-foreground">
                {new Date(a.createdAt).toLocaleString()}
              </span>
            </li>
          ))}
          {audits.length === 0 && <li className="py-2 text-muted-foreground">No activity yet.</li>}
        </ul>
      </Panel>
    </div>
  );
}

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

function Stat({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string;
  value: number;
  icon: typeof Users;
  tone: "green" | "gold" | "blue";
}) {
  const tones = {
    green: "bg-brand-green/10 text-brand-green",
    gold: "bg-brand-gold/20 text-brand-gold-dark",
    blue: "bg-blue-50 text-blue-600",
  };
  return (
    <div className="rounded-2xl border border-brand-green/10 bg-white p-5 shadow-[0_12px_35px_rgba(7,53,44,0.07)]">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {label}
          </div>
          <div className="mt-2 text-3xl font-bold tracking-tight text-brand-green-deep">
            {value}
          </div>
        </div>
        <div className={`rounded-xl p-3 ${tones[tone]}`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-brand-green/10 bg-white p-5 shadow-[0_12px_35px_rgba(7,53,44,0.07)]">
      <h2 className="mb-4 flex items-center gap-2 font-semibold text-brand-green-deep">
        {title === "Users by county" ? (
          <MapPin className="h-4 w-4 text-brand-green" />
        ) : title !== "Recent admin activity" ? (
          <BarChart3 className="h-4 w-4 text-brand-green" />
        ) : null}
        {title}
      </h2>
      {children}
    </div>
  );
}

function isRecentApplication(application: { createdAt?: string; status?: string }) {
  if (!application.createdAt) return application.status === "submitted";
  const createdAt = new Date(application.createdAt);
  if (Number.isNaN(createdAt.getTime())) return application.status === "submitted";
  const ageDays = (Date.now() - createdAt.getTime()) / (1000 * 60 * 60 * 24);
  return ageDays <= 30 || application.status === "submitted";
}

function group<T>(items: T[], key: (t: T) => string) {
  const m = new Map<string, number>();
  items.forEach((i) => {
    const k = key(i);
    m.set(k, (m.get(k) ?? 0) + 1);
  });
  return Array.from(m.entries()).sort((a, b) => b[1] - a[1]);
}

function Bars({ data }: { data: [string, number][] }) {
  const max = Math.max(1, ...data.map(([, v]) => v));
  if (!data.length) return <p className="text-sm text-muted-foreground">No data yet.</p>;
  return (
    <div className="space-y-2">
      {data.slice(0, 8).map(([k, v]) => (
        <div key={k} className="flex items-center gap-3 text-sm">
          <div className="w-24 truncate">{k}</div>
          <div className="h-2 flex-1 rounded bg-secondary">
            <div className="h-2 rounded bg-primary" style={{ width: `${(v / max) * 100}%` }} />
          </div>
          <div className="w-8 text-right tabular-nums">{v}</div>
        </div>
      ))}
    </div>
  );
}
