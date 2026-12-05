"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  Copy,
  Download,
  ExternalLink,
  History,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Unlock,
} from "lucide-react";
import { TokenIcon } from "./TokenIcon";
import { BCH_NETWORKS, type BchNetworkId, explorerAddressUrl } from "@/lib/network/config";
import type { FulcrumUtxo } from "@/lib/network/fulcrum";
import type { BcmrMetadataMap } from "@/lib/bch/bcmr";
import { formatTokenDisplay } from "@/lib/bch/bcmr";
import type { VaultRecord } from "@/lib/vault/public";
import type { VaultWorkspaceTab } from "@/lib/vault/session-state";
import { formatSatsToBch, truncateMiddle } from "@/lib/format";

export interface TokenHoldingSummary {
  category: string;
  totalFt: bigint;
  nftCount: number;
  firstCommitment?: string;
}

export function VaultHeaderCard({
  network,
  vaults,
  activeVault,
  activeBchSat,
  vaultUtxosById,
  activeTokenHoldings,
  bcmrByCategory,
  activeTab,
  canDeriveMore,
  isDeriving,
  isSyncingVaults,
  onSelectVault,
  onSelectTab,
  onDeriveNextVault,
  onOpenBackupModal,
  onRequestUnlock,
  onRefresh,
}: {
  network: BchNetworkId;
  vaults: VaultRecord[];
  activeVault: VaultRecord;
  activeBchSat: bigint;
  vaultUtxosById: Record<string, FulcrumUtxo[]>;
  activeTokenHoldings: TokenHoldingSummary[];
  bcmrByCategory: BcmrMetadataMap;
  activeTab: VaultWorkspaceTab;
  canDeriveMore: boolean;
  isDeriving: boolean;
  isSyncingVaults: boolean;
  onSelectVault: (id: string) => void;
  onSelectTab: (tab: VaultWorkspaceTab) => void;
  onDeriveNextVault: () => void;
  onOpenBackupModal: () => void;
  onRequestUnlock: () => void;
  onRefresh: () => void;
}) {
  const netCfg = BCH_NETWORKS[network];
  const [copiedAddr, setCopiedAddr] = useState(false);

  const handleCopyAddress = () => {
    void navigator.clipboard.writeText(activeVault.tokenCashAddr);
    setCopiedAddr(true);
    toast.success("Vault address copied");
    setTimeout(() => setCopiedAddr(false), 1500);
  };

  return (
    <div className="glass-card rounded-2xl p-5 sm:p-6">
      {/* Row 1: Vault Switcher / Name + Status + Vault Actions (No duplicate Sign Out) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {vaults.length > 1 ? (
            <select
              value={activeVault.id}
              onChange={(e) => onSelectVault(e.target.value)}
              aria-label="Select vault"
              className="max-w-full rounded-xl border border-white/15 bg-[#0A101D] px-3 py-1.5 text-sm font-semibold text-white focus:border-[#24DDA2] focus:outline-none"
            >
              {vaults.map((v) => {
                const sats = (vaultUtxosById[v.id] ?? []).reduce(
                  (acc, u) => acc + BigInt(u.value),
                  0n
                );
                return (
                  <option key={v.id} value={v.id} className="bg-[#0C1220] text-white">
                    {v.label} · {formatSatsToBch(sats, netCfg.ticker)}
                  </option>
                );
              })}
            </select>
          ) : (
            <h1 className="font-display truncate text-lg font-bold text-white">
              {activeVault.label}
            </h1>
          )}

          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
              activeVault.hasSecret
                ? "bg-[#12C87E]/15 text-[#24DDA2]"
                : "bg-white/8 text-[#9EB0CE]"
            }`}
          >
            {activeVault.hasSecret ? (
              <ShieldCheck className="h-3.5 w-3.5" />
            ) : (
              <Lock className="h-3.5 w-3.5" />
            )}
            {activeVault.hasSecret ? "Unlocked" : "Watch-Only"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canDeriveMore && (
            <button
              type="button"
              disabled={isDeriving}
              onClick={onDeriveNextVault}
              className="inline-flex items-center gap-1 rounded-xl border border-white/12 bg-[#0A101D] px-2.5 py-1.5 text-xs font-medium text-[#24DDA2] transition hover:border-[#24DDA2]/50 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {isDeriving ? "Adding…" : "Add Vault"}
            </button>
          )}

          {activeVault.hasSecret ? (
            <button
              type="button"
              onClick={onOpenBackupModal}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#0A101D] px-2.5 py-1.5 text-xs font-medium text-[#D3DDF0] transition hover:border-white/25 hover:text-white"
            >
              <Download className="h-3.5 w-3.5" />
              Backup
            </button>
          ) : (
            <button
              type="button"
              onClick={onRequestUnlock}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#12C87E]/18 px-3 py-1.5 text-xs font-semibold text-[#24DDA2] transition hover:bg-[#12C87E]/28"
            >
              <Unlock className="h-3.5 w-3.5" />
              Unlock
            </button>
          )}
        </div>
      </div>

      {/* Row 2: Balance & Copyable Address */}
      <div className="mt-5">
        <div className="flex items-center gap-2.5">
          <div className="tabular-nums font-mono text-3xl font-bold tracking-tight text-white sm:text-4xl">
            {formatSatsToBch(activeBchSat, netCfg.ticker)}
          </div>
          <button
            type="button"
            onClick={onRefresh}
            title="Refresh balance"
            aria-label="Refresh balance"
            className="rounded-lg p-1.5 text-[#9EB0CE] transition hover:bg-white/5 hover:text-white"
          >
            <RefreshCw className={`h-4 w-4 ${isSyncingVaults ? "animate-spin" : ""}`} />
          </button>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#9EB0CE]">
          <button
            type="button"
            onClick={handleCopyAddress}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A101D] px-2.5 py-1 font-mono text-[#D3DDF0] transition hover:text-white"
          >
            {truncateMiddle(activeVault.tokenCashAddr, 18, 10)}
            {copiedAddr ? (
              <Check className="h-3.5 w-3.5 text-[#24DDA2]" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-[#9EB0CE]" />
            )}
          </button>
          <a
            href={explorerAddressUrl(network, activeVault.cashAddr)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 transition hover:text-[#24DDA2]"
          >
            Explorer <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* CashToken Holdings */}
      {activeTokenHoldings.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {activeTokenHoldings.map((h) => {
            const meta = bcmrByCategory[h.category];
            const disp = formatTokenDisplay(h.totalFt, meta);
            return (
              <div
                key={h.category}
                className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#0A101D] px-3 py-1.5 text-xs"
              >
                <TokenIcon
                  meta={meta}
                  category={h.category}
                  nftCommitment={h.firstCommitment}
                  size={20}
                />
                <span className="font-semibold text-white">
                  {meta?.symbol || meta?.name || truncateMiddle(h.category, 6, 4)}
                </span>
                {h.totalFt > 0n && (
                  <span className="tabular-nums font-mono text-[#24DDA2]">{disp.formatted}</span>
                )}
                {h.nftCount > 0 && (
                  <span className="font-mono text-[#C4B5FD]">
                    {h.nftCount} NFT{h.nftCount === 1 ? "" : "s"}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Row 3: 3 Primary Tabs */}
      <div className="mt-6 grid grid-cols-3 gap-1.5 rounded-xl border border-white/10 bg-[#0A101D] p-1">
        {(
          [
            { id: "deposit", label: "Deposit", icon: ArrowDownToLine },
            { id: "withdraw", label: "Withdraw", icon: ArrowUpFromLine },
            { id: "activity", label: "Activity", icon: History },
          ] as const
        ).map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelectTab(t.id)}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2.5 text-sm font-semibold transition ${
                activeTab === t.id
                  ? "bg-[#12C87E]/18 text-[#24DDA2]"
                  : "text-[#9EB0CE] hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate">{t.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
