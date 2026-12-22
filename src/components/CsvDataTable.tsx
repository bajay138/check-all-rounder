import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Loader2,
  Search,
} from 'lucide-react';
import type { DetectorConfig } from '../types/telemetry';
import { PAGE_SIZE, type CsvStreamResult, type ParsedRowPreview } from '../utils/streamingCsv';
import { readUnifiedPage, type UnifiedDatasetResult } from '../utils/datasetParser';

interface CsvDataTableProps {
  dataset: UnifiedDatasetResult | CsvStreamResult;
  thresholds?: DetectorConfig['thresholds'];
}

export default function CsvDataTable({ dataset, thresholds }: CsvDataTableProps) {
  const [page, setPage] = useState(0); // 0-indexed
  const [jumpInput, setJumpInput] = useState('1');
  const [rows, setRows] = useState<ParsedRowPreview[]>([]);
  const [loadingPage, setLoadingPage] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'anomaly' | 'issues'>('all');

  useEffect(() => {
    setPage(0);
    setJumpInput('1');
    setSearchTerm('');
    setFilterMode('all');
  }, [dataset]);

  useEffect(() => {
    let cancelled = false;
    setLoadingPage(true);
    setPageError(null);
    readUnifiedPage(dataset, page, thresholds)
      .then((loaded) => {
        if (!cancelled) {
          setRows(loaded);
          setJumpInput(String(page + 1));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPageError((err as Error).message || 'Failed to read page from dataset.');
          setRows([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingPage(false);
      });
    return () => {
      cancelled = true;
    };
  }, [dataset, page, thresholds]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterMode === 'anomaly' && !r.isAnomaly) return false;
      if (filterMode === 'issues' && !r.isInvalid && !r.hasMissing) return false;
      if (!q) return true;
      for (let i = 0; i < r.cells.length; i++) {
        if (r.cells[i].toLowerCase().includes(q)) return true;
      }
      return String(r.rowNumber).includes(q);
    });
  }, [rows, searchTerm, filterMode]);

  const startRow = dataset.totalRows === 0 ? 0 : page * PAGE_SIZE + 1;
  const endRow = Math.min(dataset.totalRows, (page + 1) * PAGE_SIZE);

  const handleJumpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number.parseInt(jumpInput, 10);
    if (Number.isFinite(num)) {
      const clamped = Math.max(1, Math.min(dataset.totalPages, num));
      setPage(clamped - 1);
      setJumpInput(String(clamped));
    }
  };

  return (
    <div className="glass-panel rounded-2xl p-5 flex flex-col gap-4">
      {/* Header + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-amber-50">
            Interactive Dataset Table
          </h3>
          <p className="text-[11px] font-mono text-stone-400 mt-0.5 tabular-nums">
            Showing rows {startRow.toLocaleString()}–{endRow.toLocaleString()} of{' '}
            <span className="text-amber-300">{dataset.totalRows.toLocaleString()}</span> records ·{' '}
            <span className="text-amber-200">{dataset.totalColumns}</span> columns · {PAGE_SIZE} rows/page
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-stone-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter current page..."
              className="pl-8 pr-3 py-1.5 rounded-lg bg-black/70 border border-amber-300/20 text-xs text-amber-50 placeholder:text-stone-500 focus:outline-none focus:border-amber-300/55 w-44"
            />
          </div>

          <div className="flex items-center rounded-lg bg-black/70 border border-amber-300/20 p-0.5 text-[11px]">
            {(['all', 'anomaly', 'issues'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFilterMode(mode)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  filterMode === mode
                    ? 'bg-amber-300/20 text-amber-200 border border-amber-300/40'
                    : 'text-stone-400 hover:text-amber-200 border border-transparent'
                }`}
              >
                {mode === 'all' ? 'All' : mode === 'anomaly' ? 'Anomalies' : 'Missing/Invalid'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Pagination Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl bg-black/55 border border-white/10 text-xs font-mono">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={page === 0 || loadingPage}
            onClick={() => setPage(0)}
            aria-label="First page"
            className="p-1.5 rounded-md border border-white/15 text-stone-300 hover:border-amber-400/50 hover:text-amber-200 disabled:opacity-35 cursor-pointer"
          >
            <ChevronsLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={page === 0 || loadingPage}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            aria-label="Previous page"
            className="px-2.5 py-1 rounded-md border border-white/15 text-stone-300 hover:border-amber-400/50 hover:text-amber-200 disabled:opacity-35 flex items-center gap-1 cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            Prev
          </button>
        </div>

        <form onSubmit={handleJumpSubmit} className="flex items-center gap-2 text-stone-300 tabular-nums">
          <span>Page</span>
          <input
            type="number"
            min={1}
            max={dataset.totalPages}
            value={jumpInput}
            onChange={(e) => setJumpInput(e.target.value)}
            className="w-20 px-2 py-1 rounded-md bg-black/80 border border-white/20 text-center text-amber-200 focus:outline-none focus:border-cyan-400/60"
          />
          <span className="text-stone-400">of {dataset.totalPages.toLocaleString()}</span>
          <button
            type="submit"
            disabled={loadingPage}
            className="px-2 py-1 rounded-md border border-amber-300/35 bg-amber-300/10 text-amber-200 hover:bg-amber-300/20 text-[11px] cursor-pointer"
          >
            Go
          </button>
        </form>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={page >= dataset.totalPages - 1 || loadingPage}
            onClick={() => setPage((p) => Math.min(dataset.totalPages - 1, p + 1))}
            aria-label="Next page"
            className="px-2.5 py-1 rounded-md border border-white/15 text-stone-300 hover:border-amber-300/50 hover:text-amber-200 disabled:opacity-35 flex items-center gap-1 cursor-pointer"
          >
            Next
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={page >= dataset.totalPages - 1 || loadingPage}
            onClick={() => setPage(dataset.totalPages - 1)}
            aria-label="Last page"
            className="p-1.5 rounded-md border border-white/15 text-stone-300 hover:border-amber-300/50 hover:text-amber-200 disabled:opacity-35 cursor-pointer"
          >
            <ChevronsRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Error State */}
      {pageError && (
        <div className="rounded-xl border border-amber-300/40 bg-[#14110c]/85 px-4 py-3 text-xs text-amber-100">
          {pageError}
        </div>
      )}

      {/* Horizontally Scrollable Table (supports 11+ / unlimited columns) */}
      <div className="relative overflow-x-auto max-h-[480px] overflow-y-auto rounded-xl border border-amber-300/15 bg-[#050507]/85">
        {loadingPage && (
          <div className="sticky inset-0 z-20 flex items-center justify-center gap-2 py-4 bg-black/75 text-xs font-mono text-amber-200">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading page {page + 1}...
          </div>
        )}

        <table className="w-full text-xs font-mono tabular-nums border-collapse">
          <thead className="sticky top-0 z-10 bg-[#0d0c0a] border-b border-amber-300/18">
            <tr className="text-left text-amber-200/90">
              <th className="sticky left-0 z-10 bg-[#0d0c0a] px-3 py-2.5 font-medium whitespace-nowrap border-r border-amber-300/12">
                #
              </th>
              <th className="px-3 py-2.5 font-medium whitespace-nowrap">Flag</th>
              {dataset.headers.map((header, idx) => (
                <th key={`${header}-${idx}`} className="px-3 py-2.5 font-medium whitespace-nowrap">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-amber-300/[0.06] text-stone-300">
            {filteredRows.length === 0 ? (
              <tr>
                <td
                  colSpan={dataset.headers.length + 2}
                  className="px-4 py-8 text-center text-stone-500"
                >
                  {loadingPage
                    ? 'Reading dataset page...'
                    : 'No rows on this page match your current filter.'}
                </td>
              </tr>
            ) : (
              filteredRows.map((row) => (
                <tr
                  key={row.rowNumber}
                  className={`transition-colors hover:bg-amber-300/[0.04] ${
                    row.isAnomaly
                      ? 'bg-amber-900/15'
                      : row.isInvalid
                        ? 'bg-amber-950/15'
                        : ''
                  }`}
                >
                  <td className="sticky left-0 bg-[#080706] px-3 py-2 text-stone-500 whitespace-nowrap border-r border-amber-300/10">
                    {row.rowNumber.toLocaleString()}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {row.isAnomaly ? (
                      <span className="text-amber-300 font-semibold">anomaly</span>
                    ) : row.isInvalid ? (
                      <span className="text-amber-200">invalid</span>
                    ) : row.hasMissing ? (
                      <span className="text-amber-200/70">missing</span>
                    ) : (
                      <span className="text-stone-400">ok</span>
                    )}
                  </td>
                  {row.cells.map((cell, cIdx) => {
                    const isEmpty = !cell || cell.trim() === '';
                    return (
                      <td
                        key={cIdx}
                        className={`px-3 py-2 whitespace-nowrap max-w-[220px] truncate ${
                          isEmpty ? 'text-amber-200/65 italic' : 'text-stone-200'
                        }`}
                        title={cell || 'MISSING'}
                      >
                        {isEmpty ? 'MISSING' : cell}
                      </td>
                    );
                  })}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
