"use client";

import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";

const STORAGE_PREFIX = "nebula-preview:";
const MAX_SESSION_BYTES = 3.5 * 1024 * 1024; // stay safely within ~5MB sessionStorage quota

interface UploadedPreviewEntry {
  name: string;
  dataUrl: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

interface UploadedFilesContextValue {
  saveImageFile: (file: File) => void;
  getPreview: (fileName?: string | null) => UploadedPreviewEntry | null;
  removePreview: (fileName: string) => void;
}

const UploadedFilesContext = createContext<UploadedFilesContextValue>({
  saveImageFile: () => {},
  getPreview: () => null,
  removePreview: () => {},
});

function readFromSession(fileName: string): UploadedPreviewEntry | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`${STORAGE_PREFIX}${fileName}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UploadedPreviewEntry;
    if (parsed && typeof parsed.dataUrl === "string") return parsed;
  } catch {
    // Ignore storage read or parse errors
  }
  return null;
}

export function UploadedFilesProvider({ children }: { children: ReactNode }) {
  const [previews, setPreviews] = useState<
    Record<string, UploadedPreviewEntry>
  >({});

  const saveImageFile = useCallback((file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result;
      if (typeof result !== "string") return;

      const entry: UploadedPreviewEntry = {
        name: file.name,
        dataUrl: result,
        mimeType: file.type || "image/png",
        sizeBytes: file.size,
        uploadedAt: new Date().toISOString(),
      };

      setPreviews((prev) => ({ ...prev, [file.name]: entry }));

      if (file.size <= MAX_SESSION_BYTES) {
        try {
          window.sessionStorage.setItem(
            `${STORAGE_PREFIX}${file.name}`,
            JSON.stringify(entry)
          );
        } catch {
          // Quota exceeded or storage blocked; in-memory context still holds the image
        }
      }
    };
    reader.readAsDataURL(file);
  }, []);

  const getPreview = useCallback(
    (fileName?: string | null): UploadedPreviewEntry | null => {
      if (!fileName) return null;
      return previews[fileName] ?? readFromSession(fileName);
    },
    [previews]
  );

  const removePreview = useCallback((fileName: string) => {
    setPreviews((prev) => {
      if (!(fileName in prev)) return prev;
      const next = { ...prev };
      delete next[fileName];
      return next;
    });
    try {
      window.sessionStorage.removeItem(`${STORAGE_PREFIX}${fileName}`);
    } catch {
      // Ignore storage errors
    }
  }, []);

  return (
    <UploadedFilesContext.Provider
      value={{ saveImageFile, getPreview, removePreview }}
    >
      {children}
    </UploadedFilesContext.Provider>
  );
}

export function useUploadedFiles() {
  return useContext(UploadedFilesContext);
}
