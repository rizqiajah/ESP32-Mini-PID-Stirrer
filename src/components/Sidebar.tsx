import React from 'react';
import {
  Activity,
  Cable,
  ClipboardCheck,
  Clock,
  Cpu,
  LayoutGrid,
  SlidersHorizontal,
} from 'lucide-react';
import { ActiveTab, JGA25_370_SPEC } from '../types/telemetry';

interface SidebarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
}

const NAV_ITEMS: { id: ActiveTab; label: string; icon: React.ReactNode }[] = [
  {
    id: 'overview',
    label: 'Beranda Utama',
    icon: <LayoutGrid className="h-4 w-4" />,
  },
  {
    id: 'step-duty',
    label: 'Open-Loop',
    icon: <SlidersHorizontal className="h-4 w-4" />,
  },
  {
    id: 'pid',
    label: 'PID Tuning',
    icon: <Activity className="h-4 w-4" />,
  },
  {
    id: 'report-tests',
    label: 'Uji Konsistensi & Gangguan',
    icon: <ClipboardCheck className="h-4 w-4" />,
  },
  {
    id: 'ts-analysis',
    label: 'Pengaruh Ts',
    icon: <Clock className="h-4 w-4" />,
  },
  {
    id: 'connection',
    label: 'Koneksi ESP32',
    icon: <Cable className="h-4 w-4" />,
  },
];

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, onTabChange }) => {
  return (
    <aside className="flex w-full shrink-0 flex-col justify-between border-b border-[#2c333f] bg-[#1f242c] lg:min-h-screen lg:w-60 lg:border-b-0 lg:border-r">
      <div>
        {/* Brand Title */}
        <div className="flex items-center gap-3 px-5 py-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#2563eb]/20 text-[#60a5fa] ring-1 ring-[#3b82f6]/30">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <div className="text-xs font-extrabold tracking-wider text-white">
              MONITORING
            </div>
            <div className="text-[11px] font-medium text-slate-400">
              Pengaduk Mini PID
            </div>
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="flex flex-row gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:pb-0">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`flex items-center gap-3 whitespace-nowrap rounded-lg px-3.5 py-2.5 text-left text-xs font-medium transition sm:text-[13px] ${
                  active
                    ? 'bg-[#2c3442] text-white shadow-sm ring-1 ring-[#3b4658]'
                    : 'text-slate-400 hover:bg-[#262c36] hover:text-slate-200'
                }`}
              >
                <span className={active ? 'text-[#60a5fa]' : 'text-slate-400'}>
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Compact Spec Card at Bottom */}
      <div className="hidden p-4 lg:block">
        <div className="rounded-xl border border-[#2f3642] bg-[#181c23] p-3 text-[11px]">
          <div className="mb-1.5 font-semibold text-slate-200">
            Spesifikasi Motor DC
          </div>
          <div className="space-y-1 text-slate-400">
            <div className="flex justify-between">
              <span>Model</span>
              <span className="font-mono-num text-slate-200">JGA25-370 12V</span>
            </div>
            <div className="flex justify-between">
              <span>Kecepatan Maks</span>
              <span className="font-mono-num text-[#4ade80]">
                {JGA25_370_SPEC.maxRpm} RPM
              </span>
            </div>
            <div className="flex justify-between">
              <span>Arus Rated / Stall</span>
              <span className="font-mono-num text-slate-200">
                {JGA25_370_SPEC.ratedCurrentA}A / {JGA25_370_SPEC.stallCurrentA}A
              </span>
            </div>
            <div className="flex justify-between">
              <span>Torsi Rated / Stall</span>
              <span className="font-mono-num text-slate-200">
                {JGA25_370_SPEC.ratedTorqueKgCm} / {JGA25_370_SPEC.stallTorqueKgCm} kg.cm
              </span>
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
};
