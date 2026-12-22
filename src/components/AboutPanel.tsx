import { Activity, Database, Lock, ShieldCheck, Target, Upload } from 'lucide-react';

export default function AboutPanel() {
  const pillars = [
    {
      icon: Activity,
      title: 'Hybrid Detection Engine',
      text: 'Combines an Isolation Forest anomaly model with configurable per-channel threshold rules and frozen-sensor checks.',
    },
    {
      icon: Target,
      title: '6-Step Root Cause Flow',
      text: 'Monitor → Detect → Investigate → Diagnose → Report → Recommend, with ranked hypotheses and dependency path tracing.',
    },
    {
      icon: Database,
      title: 'Transparent Data Sources',
      text: 'Clearly distinguishes Simulated Streaming Data from Uploaded CSV, SQL, JSON, or JSONL datasets. Derived DB/API metrics are explicitly labeled.',
    },
    {
      icon: Lock,
      title: 'Strictly Read-Only Safety',
      text: 'Never restarts services, alters configurations, or modifies production databases. All suggested diagnostic commands are read-only inspections.',
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="glass-panel rounded-2xl p-6">
        <div className="flex items-center gap-2.5 text-cyan-300 text-xs font-mono uppercase tracking-wider mb-2">
          <ShieldCheck className="w-4 h-4" />
          About Check All Rounder
        </div>
        <h2 className="text-xl font-semibold text-amber-50 tracking-tight">
          AI Root Cause Intelligence & Telemetry Anomaly Monitor
        </h2>
        <p className="text-sm text-stone-300 mt-2 leading-relaxed max-w-3xl">
          Built to continuously monitor infrastructure performance, pinpoint abnormal spikes and drops, correlate metrics with events and logs, diagnose likely root causes with confidence scores, and propose safe read-only remediation steps.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {pillars.map((p, idx) => {
          const Icon = p.icon;
          const cardCls =
            idx === 0
              ? 'glass-panel'
              : idx === 1
                ? 'glass-panel-purple'
                : idx === 2
                  ? 'glass-panel-cyan'
                  : 'glass-panel';
          const iconCls =
            idx === 0
              ? 'text-amber-400'
              : idx === 1
                ? 'text-purple-400'
                : idx === 2
                  ? 'text-cyan-400'
                  : 'text-amber-300';
          return (
            <div
              key={p.title}
              className={`${cardCls} rounded-2xl p-5 flex flex-col gap-2 hover:-translate-y-0.5 transition-all`}
            >
              <div className="flex items-center gap-2 text-amber-50 font-semibold text-sm">
                <Icon className={`w-4 h-4 ${iconCls}`} />
                {p.title}
              </div>
              <p className="text-xs text-stone-300 leading-relaxed">{p.text}</p>
            </div>
          );
        })}
      </div>

      <div className="glass-panel-cyan rounded-2xl p-5 flex items-start gap-3">
        <Upload className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
        <div className="text-xs text-stone-300 leading-relaxed">
          <div className="font-semibold text-amber-50 mb-1">Supported Dataset Formats</div>
          Upload or paste <code className="font-mono text-amber-300">.csv</code>,{' '}
          <code className="font-mono text-cyan-300">.sql</code> (INSERT statements),{' '}
          <code className="font-mono text-purple-300">.json</code>, and{' '}
          <code className="font-mono text-amber-300">.jsonl</code> files directly in Dataset Upload, complete with built-in problem detection, remediation guides, and one-click Auto-Clean.
        </div>
      </div>
    </div>
  );
}
