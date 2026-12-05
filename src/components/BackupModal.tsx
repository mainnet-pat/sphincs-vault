"use client";

import React, { useEffect, useState } from "react";
import { Download, Eye, EyeOff, Lock, X } from "lucide-react";
import type { VaultRecord } from "@/lib/vault/public";

const NO_PW_MGR_PROPS = {
  autoComplete: "off",
  autoCorrect: "off",
  autoCapitalize: "off",
  spellCheck: false,
  "data-1p-ignore": "true",
  "data-lpignore": "true",
  "data-bwignore": "true",
  "data-form-type": "other",
} as const;

export function BackupModal({
  open,
  vault,
  exporting,
  onExport,
  onClose,
}: {
  open: boolean;
  vault: VaultRecord | null;
  exporting: boolean;
  onExport: (passphrase: string) => Promise<void>;
  onClose: () => void;
}) {
  const [pass, setPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [showPass, setShowPass] = useState(false);

  useEffect(() => {
    if (!open) {
      setPass("");
      setConfirmPass("");
      setShowPass(false);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !exporting) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, exporting, onClose]);

  if (!open || !vault) return null;

  const tooShort = pass.length > 0 && pass.trim().length < 8;
  const mismatch = confirmPass.length > 0 && pass !== confirmPass;
  const canSubmit = !exporting && pass.trim().length >= 8 && pass === confirmPass;

  const submit = async () => {
    if (!canSubmit) return;
    await onExport(pass);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={() => !exporting && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="backup-modal-title"
        className="w-full max-w-md rounded-2xl border border-white/15 bg-[#11192B] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3
            id="backup-modal-title"
            className="font-display flex items-center gap-2 text-lg font-semibold text-white"
          >
            <Lock className="h-5 w-5 text-[#24DDA2]" />
            Encrypted Backup
          </h3>
          <button
            type="button"
            disabled={exporting}
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[#9EB0CE] hover:text-white disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="mb-4 text-sm text-[#9EB0CE]">
          Encrypt <strong className="text-white">{vault.label}</strong> with AES-256-GCM before
          downloading a <span className="font-mono text-xs">.json</span> backup file.
        </p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          className="space-y-3"
        >
          <div className="relative">
            <input
              type="text"
              value={pass}
              onChange={(e) => setPass(e.target.value)}
              {...NO_PW_MGR_PROPS}
              placeholder="Backup passphrase (min 8 chars)"
              className={`w-full rounded-xl border border-white/15 bg-[#070B14] py-3 pl-4 pr-11 font-mono text-sm text-white placeholder-[#9EB0CE]/50 focus:border-[#24DDA2] focus:outline-none ${
                showPass ? "" : "secret-masked"
              }`}
            />
            <button
              type="button"
              onClick={() => setShowPass((v) => !v)}
              aria-label={showPass ? "Hide passphrase" : "Show passphrase"}
              className="absolute right-2.5 top-2.5 rounded-lg p-1.5 text-[#9EB0CE] hover:text-white"
            >
              {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>

          <input
            type="text"
            value={confirmPass}
            onChange={(e) => setConfirmPass(e.target.value)}
            {...NO_PW_MGR_PROPS}
            placeholder="Confirm passphrase"
            className={`w-full rounded-xl border bg-[#070B14] px-4 py-3 font-mono text-sm text-white placeholder-[#9EB0CE]/50 focus:outline-none ${
              mismatch
                ? "border-red-400/60 focus:border-red-400"
                : "border-white/15 focus:border-[#24DDA2]"
            } ${showPass ? "" : "secret-masked"}`}
          />

          {tooShort && (
            <p className="text-xs text-amber-300">Use at least 8 characters.</p>
          )}
          {mismatch && (
            <p className="text-xs text-red-300">Passphrases do not match.</p>
          )}

          <button
            type="submit"
            disabled={!canSubmit}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#12C87E] px-4 py-3 text-sm font-semibold text-[#070B14] transition hover:bg-[#24DDA2] disabled:opacity-50"
          >
            <Download className="h-4 w-4" />
            {exporting ? "Encrypting…" : "Download Encrypted Backup"}
          </button>
        </form>
      </div>
    </div>
  );
}
