import { useApp } from "@/lib/store";
import AdminFirebaseNotice from "@/components/AdminFirebaseNotice";
import AdminHeader from "@/components/AdminHeader";
import { Mail, MapPin, Users } from "lucide-react";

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
        {title === "Users by county" && <MapPin className="h-4 w-4 text-brand-green" />}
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
