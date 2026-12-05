"use client";

import React, { useMemo } from "react";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Download,
  ExternalLink,
  Eye,
  History,
  KeyRound,
  PlusCircle,
  Sparkles,
  Upload,
} from "lucide-react";
import { TokenIcon } from "./TokenIcon";
import { BCH_NETWORKS, type BchNetworkId, explorerTxUrl } from "@/lib/network/config";
import type { FulcrumHistoryItem, FulcrumUtxo } from "@/lib/network/fulcrum";
import type { BcmrMetadataMap } from "@/lib/bch/bcmr";
import { formatTokenDisplay } from "@/lib/bch/bcmr";
import type { VaultRecord } from "@/lib/vault/public";
import {
  type VaultActivityEvent,
  type VaultActivityKind,
  formatActivityTime,
} from "@/lib/vault/activity";
import { formatSatsToBch, hexToAsciiPreview, truncateMiddle } from "@/lib/format";

function activityIcon(kind: VaultActivityKind) {
  switch (kind) {
    case "vault_created":
      return { Icon: PlusCircle, cls: "bg-[#12C87E]/15 text-[#24DDA2]" };
    case "vault_unlocked":
      return { Icon: KeyRound, cls: "bg-[#A794FF]/15 text-[#C4B5FD]" };
    case "vault_derived":
      return { Icon: Sparkles, cls: "bg-[#12C87E]/15 text-[#24DDA2]" };
    case "vault_imported":
      return { Icon: Upload, cls: "bg-sky-400/15 text-sky-300" };
    case "vault_watched":
      return { Icon: Eye, cls: "bg-sky-400/15 text-sky-300" };
    case "backup_exported":
      return { Icon: Download, cls: "bg-sky-400/15 text-sky-300" };
    case "deposit_sent":
      return { Icon: ArrowDownToLine, cls: "bg-[#12C87E]/15 text-[#24DDA2]" };
    case "withdrawal_sent":
      return { Icon: ArrowUpFromLine, cls: "bg-[#A794FF]/15 text-[#C4B5FD]" };
  }
}

export function ActivityTab({
  network,
  vault,
  subTab,
  events,
  history,
  utxos,
  bcmrByCategory,
  onChangeSubTab,
}: {
  network: BchNetworkId;
  vault: VaultRecord;
  subTab: "history" | "coins";
  events: VaultActivityEvent[];
  history: FulcrumHistoryItem[];
  utxos: FulcrumUtxo[];
  bcmrByCategory: BcmrMetadataMap;
  onChangeSubTab: (sub: "history" | "coins") => void;
}) {
  const netCfg = BCH_NETWORKS[network];

  const historyByTxid = useMemo(() => {
    const map = new Map<string, FulcrumHistoryItem>();
    for (const h of history) map.set(h.tx_hash, h);
    return map;
  }, [history]);

  const utxosByTxid = useMemo(() => {
    const map = new Map<string, FulcrumUtxo[]>();
    for (const u of utxos) {
      const list = map.get(u.tx_hash) ?? [];
      list.push(u);
      map.set(u.tx_hash, list);
    }
    return map;
  }, [utxos]);

  const unmatchedOnChainHistory = useMemo(() => {
    const knownTxids = new Set(events.map((e) => e.txid).filter(Boolean));
    return history.filter((h) => !knownTxids.has(h.tx_hash));
  }, [events, history]);

  const totalHistoryCount = events.length + unmatchedOnChainHistory.length;

  return (
    <div className="glass-card rounded-2xl p-5 sm:p-6">
      <div className="mb-4 inline-flex rounded-xl border border-white/12 bg-[#0A101D] p-1 text-xs">
        <button
          type="button"
          onClick={() => onChangeSubTab("history")}
          className={`rounded-lg px-3 py-1.5 font-semibold transition ${
            subTab === "history"
              ? "bg-[#12C87E]/18 text-[#24DDA2]"
              : "text-[#9EB0CE] hover:text-white"
          }`}
        >
          History ({totalHistoryCount})
        </button>
        <button
          type="button"
          onClick={() => onChangeSubTab("coins")}
          className={`rounded-lg px-3 py-1.5 font-semibold transition ${
            subTab === "coins"
              ? "bg-[#12C87E]/18 text-[#24DDA2]"
              : "text-[#9EB0CE] hover:text-white"
          }`}
        >
          Coins ({utxos.length})
        </button>
      </div>

      {subTab === "history" ? (
        totalHistoryCount === 0 ? (
          <p className="text-sm text-[#9EB0CE]">
            No activity yet for {vault.label}. Deposits, withdrawals, and vault actions will appear
            here.
          </p>
        ) : (
          <div className="space-y-2.5">
            {events.map((ev) => {
              const onChain = ev.txid ? historyByTxid.get(ev.txid) : undefined;
              const { Icon: EvIcon, cls } = activityIcon(ev.kind);
              return (
                <div
                  key={ev.id}
                  className="flex items-start gap-3 rounded-xl border border-white/10 bg-[#0A101D] p-4"
                >
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${cls}`}
                  >
                    <EvIcon className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-white">{ev.title}</span>
                        {ev.badge && (
                          <span className="rounded-md bg-white/8 px-2 py-0.5 text-[11px] font-medium text-[#D3DDF0]">
                            {ev.badge}
                          </span>
                        )}
                        {onChain && (
                          <span
                            className={`rounded-md px-2 py-0.5 font-mono text-[11px] ${
                              onChain.height > 0
                                ? "bg-[#12C87E]/15 text-[#24DDA2]"
                                : "bg-amber-400/15 text-amber-300"
                            }`}
                          >
                            {onChain.height > 0
                              ? `Confirmed #${onChain.height.toLocaleString()}`
                              : "Pending"}
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-[#9EB0CE]">
                        {formatActivityTime(ev.timestamp)}
                      </span>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[#9EB0CE]">{ev.detail}</p>
                    {ev.txid && (
                      <a
                        href={explorerTxUrl(network, ev.txid)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-1.5 inline-flex items-center gap-1 font-mono text-xs text-[#24DDA2] hover:underline"
                      >
                        {truncateMiddle(ev.txid, 14, 10)}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}

            {unmatchedOnChainHistory.map((h) => {
              const utxosForTx = utxosByTxid.get(h.tx_hash) ?? [];
              const totalSat = utxosForTx.reduce((s, u) => s + BigInt(u.value), 0n);
              const hasTokens = utxosForTx.some((u) => Boolean(u.token_data));
              const isDeposit = utxosForTx.length > 0;
              return (
                <div
                  key={`${h.tx_hash}:${h.height}`}
                  className="flex items-start gap-3 rounded-xl border border-white/10 bg-[#0A101D] p-4"
                >
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                      isDeposit ? "bg-[#12C87E]/15 text-[#24DDA2]" : "bg-white/8 text-[#9EB0CE]"
                    }`}
                  >
                    {isDeposit ? (
                      <ArrowDownToLine className="h-4 w-4" />
                    ) : (
                      <History className="h-4 w-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-white">
                          {isDeposit ? "Deposit Received" : "On-Chain Transaction"}
                        </span>
                        <span
                          className={`rounded-md px-2 py-0.5 font-mono text-[11px] ${
                            h.height > 0
                              ? "bg-[#12C87E]/15 text-[#24DDA2]"
                              : "bg-amber-400/15 text-amber-300"
                          }`}
                        >
                          {h.height > 0 ? `Block #${h.height.toLocaleString()}` : "Pending"}
                        </span>
                      </div>
                      {isDeposit && (
                        <span className="tabular-nums font-mono text-xs font-semibold text-[#24DDA2]">
                          +{formatSatsToBch(totalSat, netCfg.ticker)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#9EB0CE]">
                      {isDeposit
                        ? `${totalSat.toLocaleString()} sat available${hasTokens ? " · includes CashTokens" : ""}.`
                        : h.height > 0
                          ? `Confirmed on ${netCfg.name}.`
                          : `Waiting for confirmation on ${netCfg.name}.`}
                    </p>
                    <a
                      href={explorerTxUrl(network, h.tx_hash)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1.5 inline-flex items-center gap-1 font-mono text-xs text-[#D3DDF0] hover:text-[#24DDA2]"
                    >
                      {truncateMiddle(h.tx_hash, 14, 10)}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : utxos.length === 0 ? (
        <p className="text-sm text-[#9EB0CE]">No funds in this vault yet.</p>
      ) : (
        <div className="space-y-2.5">
          {utxos.map((u) => {
            const td = u.token_data;
            const ascii = td?.nft?.commitment ? hexToAsciiPreview(td.nft.commitment) : null;
            const cat = td?.category.toLowerCase();
            const meta = cat ? bcmrByCategory[cat] : undefined;
            const disp = td ? formatTokenDisplay(td.amount || "0", meta) : null;
            const comm = (td?.nft?.commitment || "").toLowerCase();
            return (
              <div
                key={`${u.tx_hash}:${u.tx_pos}`}
                className="rounded-xl border border-white/10 bg-[#0A101D] p-4 text-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <a
                    href={explorerTxUrl(network, u.tx_hash)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-mono text-xs text-[#D3DDF0] hover:text-[#24DDA2]"
                  >
                    {truncateMiddle(u.tx_hash, 12, 8)}:{u.tx_pos}
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                  <div className="text-right">
                    <div className="tabular-nums font-mono font-semibold text-[#24DDA2]">
                      {formatSatsToBch(BigInt(u.value), netCfg.ticker)}
                    </div>
                    <div className="tabular-nums font-mono text-xs text-[#9EB0CE]">
                      {u.value.toLocaleString()} sat
                    </div>
                  </div>
                </div>
                {td && cat && disp && (
                  <div className="mt-2.5 flex items-center gap-2.5 border-t border-white/10 pt-2.5 text-xs">
                    <TokenIcon
                      meta={meta}
                      category={cat}
                      nftCommitment={td.nft ? comm : undefined}
                      size={22}
                    />
                    <span className="font-semibold text-white">
                      {meta?.name || truncateMiddle(td.category, 8, 6)}
                    </span>
                    {BigInt(td.amount || "0") > 0n && (
                      <span className="tabular-nums font-mono text-[#24DDA2]">
                        {disp.formatted} {disp.symbol}
                      </span>
                    )}
                    {td.nft && (
                      <span className="font-mono text-[#C4B5FD]">
                        {td.nft.capability} NFT{ascii ? ` "${ascii}"` : ""}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
