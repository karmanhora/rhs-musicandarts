import { useCallback, useEffect, useState } from "react";
import { DEFAULT_CHECKIN_GRACE_MINUTES } from "../lib/checkin";
import { getCheckinSettings } from "../lib/rpc";

/**
 * The program's check-in grace window in minutes. Starts at the named default
 * (60) so a slow or failed read never invents a window: the screens fall back
 * to the same default the database uses until the server value arrives.
 */
export function useCheckinGrace(programId: string | null | undefined): {
  graceMinutes: number;
  refresh: () => Promise<void>;
  setGraceMinutes: (minutes: number) => void;
} {
  const [graceMinutes, setGraceMinutes] = useState(DEFAULT_CHECKIN_GRACE_MINUTES);

  const refresh = useCallback(async () => {
    if (!programId) return;
    const { result, error } = await getCheckinSettings(programId);
    if (!error && result?.ok && typeof result.grace_minutes === "number") {
      setGraceMinutes(result.grace_minutes);
    }
  }, [programId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { graceMinutes, refresh, setGraceMinutes };
}
