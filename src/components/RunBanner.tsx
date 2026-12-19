import React from 'react';
import { Loader2, Square } from 'lucide-react';
import { RunnerView } from '../experiments/runner';
import { Btn } from './ui';

export const RunBanner: React.FC<{ runner: RunnerView; onAbort: () => void }> = ({ runner, onAbort }) => {
  const { plan } = runner;
  if (!plan) return null;
  const pct = Math.min(100, (runner.tSec / plan.durationSec) * 100);
  const status =
    runner.phase === 'settling'
      ? plan.baseDutyPct > 0
        ? `Menunggu RPM tunak pada duty awal ${plan.baseDutyPct}%`
        : 'Menunggu motor berhenti total'
      : runner.phase === 'starting'
      ? 'Mengirim step ke perangkat'
      : `Merekam ${runner.tSec.toFixed(1)} dari ${plan.durationSec} detik`;
  return (
    <div
      role="status"
      className="sticky top-0 z-20 border-b border-[#3b82f6]/40 bg-[#1b2a44] px-5 py-2.5 text-xs text-slate-100"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Loader2 className="h-4 w-4 animate-spin text-[#93c5fd]" />
          <span className="font-semibold">
            {plan.label}
            {runner.total > 1 ? ` (${runner.index + 1}/${runner.total})` : ''}
          </span>
          <span className="text-slate-300">{status}</span>
        </div>
        <Btn tone="danger" onClick={onAbort}>
          <Square className="h-3 w-3" />
          <span>Batalkan &amp; matikan motor</span>
        </Btn>
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded bg-[#0f1b30]">
        <div className="h-full bg-[#3b82f6]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
};
