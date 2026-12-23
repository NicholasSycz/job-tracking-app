import { useCallback, useState, type RefObject } from "react";

import { UserSettings } from "../types";
import { apiService } from "../services/apiService";
import { DEFAULT_JOB_SOURCES } from "../constants";
import { useToast } from "../contexts/ToastContext";
import { findJobSource } from "../utils/jobSource";

/** Owns the user's settings payload (job sources, recruiting services, interview types). */
export function useSettings(sessionActive: RefObject<boolean>) {
  const { showWarning } = useToast();
  const [userSettings, setUserSettings] = useState<UserSettings | null>(null);
  const [isSavingSource, setIsSavingSource] = useState(false);

  const load = useCallback(async () => {
    setUserSettings(await apiService.fetchSettings());
  }, []);

  const rememberJobSource = useCallback(async (source: string) => {
    if (!sessionActive.current || findJobSource(userSettings?.jobSources ?? DEFAULT_JOB_SOURCES, source)) return;

    setIsSavingSource(true);
    try {
      // PUT replaces the whole list. Include changes from other tabs and devices.
      const settings = await apiService.fetchSettings();
      if (!sessionActive.current) return;
      const current = settings.jobSources ?? DEFAULT_JOB_SOURCES;
      if (findJobSource(current, source)) {
        setUserSettings(settings);
        return;
      }
      // Keep the free-text value used by the saved application and its exports.
      setUserSettings(await apiService.updateSettings({
        jobSources: [...current, { value: source, label: source }],
      }));
    } catch {
      showWarning("Application saved", "Couldn't add the source to your list. You can add it in Settings.");
    } finally {
      setIsSavingSource(false);
    }
  }, [sessionActive, userSettings, showWarning]);

  return { userSettings, setUserSettings, load, rememberJobSource, isSavingSource };
}
