"use client";

import React from "react";
import Link from "next/link";
import { BookOpen, LogOut, Server, Wallet } from "lucide-react";
import { BrandMark } from "./BrandMark";
import type { ActiveConnectorKind } from "@/contexts/WalletContext";
import type { BchNetworkId } from "@/lib/network/config";
import { truncateMiddle } from "@/lib/format";

export function TopBar({
  network,
  isDeriving,
  wsStatus,
  settingsOpen,
  connected,
  walletAddress,
  walletName,
  connectorKind,
  hasVaultSession,
  onSelectNetwork,
  onToggleSettings,
  onOpenConnectModal,
  onSignOut,
  onDisconnectWalletOnly,
}: {
  network: BchNetworkId;
  isDeriving: boolean;
  wsStatus: "connecting" | "connected" | "error";
  settingsOpen: boolean;
  connected: boolean;
  walletAddress: string | null;
  walletName: string | null;
  connectorKind: ActiveConnectorKind;
  hasVaultSession: boolean;
  onSelectNetwork: (net: BchNetworkId) => void;
  onToggleSettings: () => void;
  onOpenConnectModal: () => void;
  onSignOut: () => void;
  onDisconnectWalletOnly: () => void;
}) {
  return (
    <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-3 sm:gap-3 sm:px-6">
      <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
        <div className="flex items-center gap-2.5">
          <BrandMark size={32} variant="full" animated className="shrink-0" />
          <span className="font-display text-base font-bold tracking-tight text-white sm:text-lg">
            SphincsVault
          </span>
        </div>
        <Link
          href="/docs"
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#9EB0CE] transition hover:bg-white/5 hover:text-white"
        >
          <BookOpen className="h-3.5 w-3.5 shrink-0" />
          <span className="hidden xs:inline sm:inline">Docs</span>
        </Link>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2">
        {/* Network Toggle */}
        <div
          role="group"
          aria-label="Network switcher"
          className="flex rounded-xl border border-white/12 bg-[#0C1220] p-0.5 text-xs"
        >
          {(["mainnet", "chipnet"] as const).map((net) => (
            <button
              key={net}
              type="button"
              disabled={isDeriving}
              onClick={() => onSelectNetwork(net)}
              className={`rounded-lg px-2 py-1.5 font-medium transition disabled:opacity-50 sm:px-2.5 ${
                network === net
                  ? net === "mainnet"
                    ? "bg-[#12C87E]/20 text-[#24DDA2]"
                    : "bg-amber-400/20 text-amber-300"
                  : "text-[#9EB0CE] hover:text-white"
              }`}
            >
              {net === "mainnet" ? "Mainnet" : "Chipnet"}
            </button>
          ))}
        </div>

        {/* Node Settings */}
        <button
          type="button"
          onClick={onToggleSettings}
          title="Node settings"
          aria-label="Node settings"
          aria-expanded={settingsOpen}
          className={`relative rounded-xl border p-2 transition ${
            settingsOpen
              ? "border-[#24DDA2]/60 bg-[#12C87E]/10 text-white"
              : "border-white/12 bg-[#0C1220] text-[#9EB0CE] hover:text-white"
          }`}
        >
          <Server className="h-4 w-4" />
          <span
            className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${
              wsStatus === "connected"
                ? "bg-[#1BE38E]"
                : wsStatus === "connecting"
                  ? "bg-amber-400"
                  : "bg-red-500"
            }`}
          />
        </button>

        {/* Single Unified Wallet & Sign-Out Control */}
        {connected && walletAddress ? (
          <div className="flex items-center gap-1.5 rounded-xl border border-[#12C87E]/40 bg-[#12C87E]/10 py-1 pl-2.5 pr-1 text-xs">
            <span className="max-w-[76px] truncate font-medium text-[#24DDA2] sm:max-w-none">
              {walletName || (connectorKind === "injected" ? "Wallet" : "WC2")}
            </span>
            <span className="hidden font-mono text-white md:inline">
              {truncateMiddle(walletAddress, 8, 5)}
            </span>
            <button
              type="button"
              onClick={hasVaultSession ? onSignOut : onDisconnectWalletOnly}
              title={hasVaultSession ? "Sign out & disconnect wallet" : "Disconnect wallet"}
              aria-label={hasVaultSession ? "Sign out and disconnect wallet" : "Disconnect wallet"}
              className="inline-flex items-center gap-1 rounded-lg bg-white/8 px-2 py-1 font-medium text-[#D3DDF0] transition hover:bg-white/15 hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              {hasVaultSession && <span className="hidden sm:inline">Sign Out</span>}
            </button>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={onOpenConnectModal}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition ${
                hasVaultSession
                  ? "border border-white/12 bg-[#0C1220] text-[#D3DDF0] hover:border-[#24DDA2]/50 hover:text-white"
                  : "bg-[#12C87E] text-[#070B14] hover:bg-[#24DDA2]"
              }`}
            >
              <Wallet className="h-3.5 w-3.5 shrink-0" />
              <span>Connect</span>
            </button>
            {hasVaultSession && (
              <button
                type="button"
                onClick={onSignOut}
                title="Sign out"
                aria-label="Sign out"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#0C1220] px-2.5 py-2 text-xs font-medium text-[#D3DDF0] transition hover:border-white/25 hover:text-white"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
