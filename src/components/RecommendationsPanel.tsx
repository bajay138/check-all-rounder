import { useState } from 'react';
import { Check, Copy, Lock, ShieldCheck, Wrench } from 'lucide-react';
import type { InvestigationReport, RecommendationItem } from '../types/telemetry';

interface RecommendationsPanelProps {
  report: InvestigationReport | null;
}

export default function RecommendationsPanel({ report }: RecommendationsPanelProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const items: RecommendationItem[] = report?.recommendations || [];
  const immediate = items.filter((i) => i.category === 'immediate');
  const preventive = items.filter((i) => i.category === 'preventive');

  const copyCommand = async (id: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Clipboard may be blocked in restricted iframes
    }
  };

  const renderCard = (rec: RecommendationItem) => (
    <div
      key={rec.id}
      className="rounded-xl border border-white/10 bg-black/60 p-4 flex flex-col gap-2.5 hover:border-amber-400/35 transition-all hover:-translate-y-0.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`px-2 py-0.5 rounded-md font-mono text-[10px] font-semibold ${
              rec.priority === 'P1'
                ? 'bg-amber-300/20 text-amber-100 border border-amber-300/50'
                : rec.priority === 'P2'
                  ? 'bg-amber-400/15 text-amber-200 border border-amber-400/35'
                  : 'bg-amber-200/10 text-amber-200/90 border border-amber-200/25'
            }`}
          >
            {rec.priority}
          </span>
          <span className="text-sm font-semibold text-amber-50">{rec.title}</span>
        </div>
        <span className="text-[11px] font-mono text-amber-200/80">{rec.service}</span>
      </div>

      <p className="text-xs text-stone-300 leading-relaxed">{rec.rationale}</p>

      <div className="rounded-lg border border-white/10 bg-[#050507]/90 px-3 py-2 flex items-center justify-between gap-2">
        <code className="text-[11px] font-mono text-amber-200 overflow-x-auto whitespace-nowrap">
          {rec.read_only_command}
        </code>
        <button
          type="button"
          onClick={() => void copyCommand(rec.id, rec.read_only_command)}
          className="px-2.5 py-1 rounded-md border border-amber-300/30 text-[10px] font-mono text-amber-200 hover:bg-amber-300/15 flex items-center gap-1 shrink-0 transition-colors cursor-pointer"
        >
          {copiedId === rec.id ? (
            <>
              <Check className="w-3 h-3 text-amber-100" />
              Copied
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              Copy
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-5">
      {/* Strict Read-Only Safety Banner */}
      <div className="glass-panel rounded-2xl p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3 border-amber-300/25">
        <div className="flex items-start gap-3">
          <Lock className="w-5 h-5 text-amber-200 shrink-0 mt-0.5" />
          <div>
            <h2 className="text-sm font-semibold text-amber-50">
              AI Recommendations · STRICT READ-ONLY Mode Enforced
            </h2>
            <p className="text-xs text-stone-300 mt-0.5">
              This platform never restarts services, edits configs, or executes write commands against production systems. All diagnostic commands below are safe read-only inspections.
            </p>
          </div>
        </div>
        <span className="px-3 py-1 rounded-lg border border-amber-300/35 bg-black/60 text-[11px] font-mono font-semibold text-amber-200 whitespace-nowrap">
          READ-ONLY SAFE
        </span>
      </div>

      {/* Immediate Mitigation Suggestions */}
      <section className="glass-panel rounded-2xl p-5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-white/10">
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-amber-300" />
            <h3 className="text-base font-semibold text-amber-50">
              Immediate Investigation & Mitigation Suggestions ({immediate.length})
            </h3>
          </div>
          <span className="text-xs font-mono text-stone-400">
            Cause: <span className="text-amber-200">{report?.root_cause_classification || 'nominal'}</span>
          </span>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {immediate.map(renderCard)}
        </div>
      </section>

      {/* Preventive Recommendations */}
      <section className="glass-panel rounded-2xl p-5 flex flex-col gap-3">
        <div className="flex items-center gap-2 pb-2.5 border-b border-white/10">
          <ShieldCheck className="w-4 h-4 text-amber-200" />
          <h3 className="text-base font-semibold text-amber-50">
            Preventive Recommendations ({preventive.length})
          </h3>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {preventive.map(renderCard)}
        </div>
      </section>
    </div>
  );
}
