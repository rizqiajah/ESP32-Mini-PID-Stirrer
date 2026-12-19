import React, { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Btn } from './ui';

interface ResetDialogProps {
  simulationRuns: number;
  deviceRuns: number;
  onCancel: () => void;
  onConfirm: (keepConnection: boolean) => void;
}

/** Konfirmasi reset. <dialog> bawaan browser sudah menangani Esc dan fokus keyboard. */
export const ResetDialog: React.FC<ResetDialogProps> = ({ simulationRuns, deviceRuns, onCancel, onConfirm }) => {
  const ref = useRef<HTMLDialogElement>(null);
  const [keepConnection, setKeepConnection] = useState(true);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby="reset-title"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-[#3b4658] bg-[#222730] p-5 text-slate-200 shadow-2xl backdrop:bg-black/60"
    >
      <h2 id="reset-title" className="text-base font-bold text-white">
        Reset semua data?
      </h2>
      <div className="mt-3 space-y-3 text-xs leading-relaxed text-slate-300">
        <p>
          Semua hasil uji akan dihapus: open-loop, perbandingan tuning, konsistensi, dan gangguan. Saat ini
          tersimpan <strong className="text-white">{deviceRuns} rekaman ESP32</strong> dan {simulationRuns}{' '}
          rekaman simulasi. Grafik, log aktivitas, dan log MQTT juga dikosongkan.
        </p>
        <p>
          Gain PID, setpoint, catatan, dan pengaturan uji kembali ke nilai awal. Pengujian yang sedang berjalan
          dihentikan dan motor dimatikan.
        </p>
        <p className="font-semibold text-amber-300">
          Data yang dihapus tidak bisa dikembalikan. Unduh CSV dulu bila masih diperlukan.
        </p>
      </div>
      <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-lg border border-[#2f3642] bg-[#1a1f27] p-3 text-xs">
        <input
          type="checkbox"
          checked={keepConnection}
          onChange={(e) => setKeepConnection(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[#3b82f6]"
        />
        <span>Pertahankan pengaturan koneksi ESP32 (broker, awalan topik)</span>
      </label>
      <div className="mt-5 flex justify-end gap-2">
        <Btn autoFocus className="px-4 py-2" onClick={onCancel}>
          Batal
        </Btn>
        <Btn tone="danger" className="px-4 py-2" onClick={() => onConfirm(keepConnection)}>
          <RotateCcw className="h-3.5 w-3.5" /> Ya, reset
        </Btn>
      </div>
    </dialog>
  );
};
