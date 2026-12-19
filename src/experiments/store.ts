import { useCallback, useEffect, useState } from 'react';
import { RunRecord } from '../types/telemetry';

const PREFIX = 'pengaduk-pid:';

/** Menghapus semua data tersimpan milik aplikasi ini, kecuali kunci yang disebut. */
export function clearPersistedState(keep: string[] = []) {
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith(PREFIX) && !keep.includes(k.slice(PREFIX.length)))
      .forEach((k) => localStorage.removeItem(k));
  } catch {
    // Penyimpanan diblokir browser: tidak ada yang perlu dihapus
  }
}

/** useState yang tersimpan di browser, sehingga data uji tidak hilang saat halaman dimuat ulang. */
export function usePersistentState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const [saveFailed, setSaveFailed] = useState(false);
  useEffect(() => {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }, [key, value]);
  return [value, setValue, saveFailed] as const;
}

export function useRunStore() {
  const [runs, setRuns, saveFailed] = usePersistentState<RunRecord[]>('runs', []);

  /** Repetisi selalu ditambahkan; jenis lain menggantikan hasil lama dengan kunci & sumber sama. */
  const addRun = useCallback(
    (run: RunRecord) =>
      setRuns((prev) => [
        ...(run.kind === 'repeat'
          ? prev
          : prev.filter(
              (r) => !(r.kind === run.kind && r.key === run.key && r.source === run.source)
            )),
        run,
      ]),
    [setRuns]
  );
  const removeRuns = useCallback(
    (match: (r: RunRecord) => boolean) => setRuns((prev) => prev.filter((r) => !match(r))),
    [setRuns]
  );
  return { runs, addRun, removeRuns, saveFailed };
}
