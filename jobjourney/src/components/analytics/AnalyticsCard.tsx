import React from "react";

/** The shared panel shell every analytics card sits in. */
const AnalyticsCard: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="min-w-0 bg-white dark:bg-slate-900 p-4 sm:p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm transition-colors">
    {children}
  </div>
);

export default AnalyticsCard;
