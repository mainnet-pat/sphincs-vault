"use client";

import React, { useEffect } from "react";
import { BCH_NETWORKS, type BchNetworkId } from "@/lib/network/config";

export function NodeSettingsDrawer({
  open,
  network,
  fulcrumUrl,
  customServerInput,
  bcmrEnabled,
  customBcmrInput,
  onSelectPresetFulcrum,
  onChangeCustomServer,
  onToggleBcmr,
  onChangeCustomBcmr,
  onApply,
  onClose,
}: {
  open: boolean;
  network: BchNetworkId;
  fulcrumUrl: string;
  customServerInput: string;
  bcmrEnabled: boolean;
  customBcmrInput: string;
  onSelectPresetFulcrum: (url: string) => void;
  onChangeCustomServer: (val: string) => void;
  onToggleBcmr: (enabled: boolean) => void;
  onChangeCustomBcmr: (val: string) => void;
  onApply: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const netCfg = BCH_NETWORKS[network];
  const isCustomFulcrum = !netCfg.fulcrumServers.some((s) => s.url === fulcrumUrl);

  return (
    <div className="border-t border-white/10 bg-[#0A101D] px-4 py-4 sm:px-6">
      <div className="mx-auto max-w-4xl space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="w-20 shrink-0 text-xs font-medium text-[#9EB0CE]">Fulcrum</span>
          <select
            value={isCustomFulcrum ? "__custom__" : fulcrumUrl}
            onChange={(e) => {
              if (e.target.value !== "__custom__") {
                onSelectPresetFulcrum(e.target.value);
              }
            }}
            aria-label="Fulcrum server"
            className="rounded-xl border border-white/15 bg-[#070B14] px-3 py-2 font-mono text-xs text-white focus:border-[#24DDA2] focus:outline-none"
          >
            {netCfg.fulcrumServers.map((s) => (
              <option key={s.url} value={s.url} className="bg-[#0C1220]">
                {s.label}
              </option>
            ))}
            {isCustomFulcrum && (
              <option value="__custom__" className="bg-[#0C1220]">
                Custom
              </option>
            )}
          </select>
          <input
            type="text"
            value={customServerInput}
            onChange={(e) => onChangeCustomServer(e.target.value)}
            placeholder="wss://your-fulcrum:50004"
            className="min-w-[220px] flex-1 rounded-xl border border-white/15 bg-[#070B14] px-3 py-2 font-mono text-xs text-white focus:border-[#24DDA2] focus:outline-none"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="flex w-20 shrink-0 cursor-pointer items-center gap-2 text-xs font-medium text-[#9EB0CE]">
            <input
              type="checkbox"
              checked={bcmrEnabled}
              onChange={(e) => onToggleBcmr(e.target.checked)}
              className="h-3.5 w-3.5 accent-[#12C87E]"
            />
            BCMR
          </label>
          <input
            type="text"
            disabled={!bcmrEnabled}
            value={customBcmrInput}
            onChange={(e) => onChangeCustomBcmr(e.target.value)}
            placeholder="https://bcmr.paytaca.com/api"
            className="min-w-[220px] flex-1 rounded-xl border border-white/15 bg-[#070B14] px-3 py-2 font-mono text-xs text-white focus:border-[#24DDA2] focus:outline-none disabled:opacity-45"
          />
          <button
            type="button"
            onClick={onApply}
            className="rounded-xl bg-[#12C87E] px-3.5 py-2 text-xs font-semibold text-[#070B14] hover:bg-[#24DDA2]"
          >
            Apply
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/15 px-3 py-2 text-xs text-[#9EB0CE] hover:text-white"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
