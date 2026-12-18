import React from "react";

export default function AdminHeader({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3 sm:gap-4">
        <div className="shrink-0 rounded-xl bg-brand-green p-3 shadow-[0_8px_24px_rgba(19,121,91,0.22)]">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="h-6 w-6 text-brand-cream"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3-.895 3-2-1.343-2-3-2z"
            />
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 14v6" />
          </svg>
        </div>
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-brand-green-deep sm:text-2xl">
            {title}
          </h1>
          {subtitle && <p className="mt-1 text-sm leading-5 text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:justify-end">{children}</div>
    </div>
  );
}
