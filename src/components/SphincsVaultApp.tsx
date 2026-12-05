"use client";

import React, { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import type { Unsubscribe } from "@rpckit/core";
import { AmbientVaultBackdrop } from "./BrandMark";
import { TopBar } from "./TopBar";
import { NodeSettingsDrawer } from "./NodeSettingsDrawer";
import { type TokenHoldingSummary, VaultHeaderCard } from "./VaultHeaderCard";
import { ActivityTab } from "./ActivityTab";
import { BackupModal } from "./BackupModal";
import { WalletConnectModal } from "./WalletConnectModal";
import { VaultUnlockPanel } from "./VaultUnlockPanel";
import { DepositTab } from "./DepositTab";
import { WithdrawTab } from "./WithdrawTab";
import { type SignTransactionOptions, useWallet } from "@/contexts/WalletContext";
import { BCH_NETWORKS, type BchNetworkId } from "@/lib/network/config";
import {
  type FulcrumHistoryItem,
  type FulcrumUtxo,
  broadcastRawTransaction,
  fetchBlockTip,
  fetchScripthashHistory,
  fetchScripthashUtxos,
  getFulcrumTransport,
  subscribeBlockHeaders,
} from "@/lib/network/fulcrum";
import { decodeAddress, lockingScriptToElectrumScripthash } from "@/lib/bch/cashaddr";
import { resolveBcmrForUtxos } from "@/lib/bch/bcmr";
import {
  type CachedPublicVault,
  type EncryptedVaultBackupV1,
  type VaultRecord,
  rehydrateCachedPublicVault,
  toCachedPublicVault,
} from "@/lib/vault/public";
import {
  type VaultActivityEvent,
  clearAllActivityEvents,
  loadActivityEvents,
  saveActivityEvents,
} from "@/lib/vault/activity";
import {
  type ActiveSessionMeta,
  createInitialVaultSessionState,
  hasWalletAnchoredSession,
  mergeVaultLists,
  resolveEffectiveView,
  vaultSessionReducer,
} from "@/lib/vault/session-state";
import { getVaultWorker } from "@/lib/vault/worker-client";
import { formatSatsToBch, truncateMiddle } from "@/lib/format";

const PUBLIC_CACHE_KEY = "sphincs_vault_public_cache_v1";
const BCMR_PREFS_KEY = "sphincsvault_bcmr_prefs_v1";
const DISCOVERY_GAP_LIMIT = 3;
const MAX_DISCOVERY_INDEX = 256;

interface BcmrPrefs {
  enabled: boolean;
  customUrls?: Partial<Record<BchNetworkId, string>>;
}

function loadBcmrPrefs(): BcmrPrefs {
  if (typeof window === "undefined") return { enabled: true };
  try {
    const raw = localStorage.getItem(BCMR_PREFS_KEY);
    if (!raw) return { enabled: true };
    const parsed = JSON.parse(raw) as Partial<BcmrPrefs>;
    return {
      enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : true,
      customUrls:
        parsed.customUrls && typeof parsed.customUrls === "object"
          ? parsed.customUrls
          : undefined,
    };
  } catch {
    return { enabled: true };
  }
}

function saveBcmrPrefs(prefs: BcmrPrefs): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(BCMR_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
}

function loadCachedPublicVaults(network: BchNetworkId): VaultRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(PUBLIC_CACHE_KEY);
    if (!raw) return [];
    const all = JSON.parse(raw) as Array<CachedPublicVault & { version?: string }>;
    if (!Array.isArray(all)) return [];
    return all
      .filter((v) => v && v.network === network && v.version === "v2-cashtokens")
      .map((c) => rehydrateCachedPublicVault(c));
  } catch {
    return [];
  }
}

function saveCachedPublicVaults(nextVaults: VaultRecord[], network: BchNetworkId): void {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem(PUBLIC_CACHE_KEY);
    const existing: Array<CachedPublicVault & { version?: string }> = raw ? JSON.parse(raw) : [];
    const others = Array.isArray(existing)
      ? existing.filter((v) => v && v.network !== network && v.version === "v2-cashtokens")
      : [];
    localStorage.setItem(
      PUBLIC_CACHE_KEY,
      JSON.stringify([...others, ...nextVaults.map(toCachedPublicVault)])
    );
  } catch {
    // ignore quota errors
  }
}

function clearAllCachedPublicVaults(): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(PUBLIC_CACHE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function SphincsVaultApp() {
  const {
    network,
    setNetwork,
    connected,
    address: walletAddress,
    walletNetworkMismatch,
    walletName,
    connectorKind,
    disconnect,
    signTransaction,
  } = useWallet();

  const netCfg = BCH_NETWORKS[network];
  const [state, dispatch] = useReducer(vaultSessionReducer, network, createInitialVaultSessionState);

  // Node & Modal UI state
  const [fulcrumUrl, setFulcrumUrl] = useState(netCfg.fulcrumServers[0].url);
  const [bcmrPrefsNetwork, setBcmrPrefsNetwork] = useState<BchNetworkId | null>(null);
  const [bcmrEnabled, setBcmrEnabled] = useState(true);
  const [bcmrIndexerUrl, setBcmrIndexerUrl] = useState(netCfg.bcmrIndexerUrl);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [customServerInput, setCustomServerInput] = useState(netCfg.fulcrumServers[0].url);
  const [customBcmrInput, setCustomBcmrInput] = useState(netCfg.bcmrIndexerUrl);
  const [wsStatus, setWsStatus] = useState<"connecting" | "connected" | "error">("connecting");
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [exportingBackup, setExportingBackup] = useState(false);

  // Refs synced synchronously for async handlers & stale-response guards
  const stateRef = useRef(state);
  stateRef.current = state;
  const sessionGenRef = useRef(state.sessionGen);
  sessionGenRef.current = state.sessionGen;
  const fulcrumUrlRef = useRef(fulcrumUrl);
  fulcrumUrlRef.current = fulcrumUrl;
  const networkRef = useRef<BchNetworkId>(network);
  networkRef.current = network;

  const prevConnectedRef = useRef(connected);
  const prevWalletAddressRef = useRef<string | null>(walletAddress);
  const ignoreNextExternalDisconnectRef = useRef(false);
  const refreshTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const hydratedNetworkRef = useRef<BchNetworkId | null>(null);

  const clearRefreshTimers = useCallback(() => {
    for (const t of refreshTimersRef.current) clearTimeout(t);
    refreshTimersRef.current = [];
  }, []);

  useEffect(() => () => clearRefreshTimers(), [clearRefreshTimers]);

  // ─── Full Clean Sign Out (instant, deterministic, never leaves stale vaults or storage) ───
  const handleSignOut = useCallback(
    (opts?: { disconnectWallet?: boolean; reason?: string; silent?: boolean }) => {
      const shouldDisconnect = opts?.disconnectWallet ?? true;
      clearRefreshTimers();
      sessionGenRef.current += 1;

      setSettingsOpen(false);
      setConnectModalOpen(false);
      setBackupModalOpen(false);
      setExportingBackup(false);

      clearAllCachedPublicVaults();
      clearAllActivityEvents();
      dispatch({ type: "SIGN_OUT" });

      void getVaultWorker().lockAll();

      if (shouldDisconnect && connected) {
        ignoreNextExternalDisconnectRef.current = true;
        void disconnect();
      }

      if (!opts?.silent) {
        toast.info(opts?.reason ?? "Signed out — keys wiped from RAM");
      }
    },
    [clearRefreshTimers, connected, disconnect]
  );

  // Top-navbar exit when on onboarding screen: still wipes any pending skew/worker state unconditionally
  const handleDisconnectWalletOnly = useCallback(() => {
    handleSignOut({
      disconnectWallet: true,
      reason: "Wallet disconnected",
    });
  }, [handleSignOut]);

  // React to external wallet disconnect (from Cashonize extension or WalletConnect mobile)
  // AND wallet account switches without any ref timing race.
  useEffect(() => {
    const wasConnected = prevConnectedRef.current;
    const prevAddr = prevWalletAddressRef.current;
    prevConnectedRef.current = connected;
    prevWalletAddressRef.current = walletAddress;

    if (wasConnected && !connected) {
      if (ignoreNextExternalDisconnectRef.current) {
        ignoreNextExternalDisconnectRef.current = false;
        return;
      }
      if (hasWalletAnchoredSession(stateRef.current)) {
        handleSignOut({
          disconnectWallet: false,
          reason: "Wallet disconnected — signed out",
        });
      } else {
        dispatch({ type: "CLEAR_WALLET_UTXOS" });
      }
      return;
    }

    if (connected && prevAddr && walletAddress && prevAddr !== walletAddress) {
      if (hasWalletAnchoredSession(stateRef.current)) {
        handleSignOut({
          disconnectWallet: false,
          reason: "Wallet account changed — signed out of previous vault",
        });
      }
    }
  }, [connected, walletAddress, handleSignOut]);

  // Hydrate cache on initial mount, and reset cleanly whenever network switches
  useEffect(() => {
    const prefs = loadBcmrPrefs();
    const savedCustomUrl = prefs.customUrls?.[network];
    const effectiveBcmrUrl =
      typeof savedCustomUrl === "string" && savedCustomUrl.startsWith("https://")
        ? savedCustomUrl
        : BCH_NETWORKS[network].bcmrIndexerUrl;

    setFulcrumUrl(BCH_NETWORKS[network].fulcrumServers[0].url);
    setCustomServerInput(BCH_NETWORKS[network].fulcrumServers[0].url);
    setBcmrEnabled(prefs.enabled);
    setBcmrIndexerUrl(effectiveBcmrUrl);
    setCustomBcmrInput(effectiveBcmrUrl);
    setBcmrPrefsNetwork(network);

    const cachedVaults = loadCachedPublicVaults(network);
    const cachedActivity = loadActivityEvents(network);

    if (hydratedNetworkRef.current === null || hydratedNetworkRef.current === network) {
      hydratedNetworkRef.current = network;
      dispatch({
        type: "HYDRATE_NETWORK_CACHE",
        network,
        cachedVaults,
        cachedActivity,
      });
      return;
    }

    hydratedNetworkRef.current = network;
    clearRefreshTimers();
    sessionGenRef.current += 1;
    void getVaultWorker().lockAll();
    dispatch({
      type: "SWITCH_NETWORK",
      network,
      cachedVaults,
      cachedActivity,
      preservePendingWatch: Boolean(stateRef.current.pendingWatchVault?.network === network),
    });
  }, [network, clearRefreshTimers]);

  // Resolve CashTokens BCMR metadata for all active token UTXOs
  useEffect(() => {
    if (bcmrPrefsNetwork !== network || !bcmrEnabled) return;
    const allTokenUtxos: FulcrumUtxo[] = [];
    for (const u of state.walletUtxos) {
      if (u.token_data) allTokenUtxos.push(u);
    }
    for (const list of Object.values(state.vaultUtxosById)) {
      for (const u of list) {
        if (u.token_data) allTokenUtxos.push(u);
      }
    }
    if (allTokenUtxos.length === 0) return;

    const reqGen = sessionGenRef.current;
    let cancelled = false;
    void resolveBcmrForUtxos(allTokenUtxos, network, stateRef.current.bcmrByCategory, {
      indexerUrl: bcmrIndexerUrl,
    }).then((updates) => {
      if (!cancelled && sessionGenRef.current === reqGen && Object.keys(updates).length > 0) {
        dispatch({ type: "MERGE_BCMR", sessionGen: reqGen, updates });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    state.vaultUtxosById,
    state.walletUtxos,
    network,
    bcmrPrefsNetwork,
    bcmrEnabled,
    bcmrIndexerUrl,
  ]);

  const appendActivityEvent = useCallback(
    (entry: Omit<VaultActivityEvent, "id" | "timestamp" | "network"> & { network?: BchNetworkId }) => {
      const targetNet = entry.network ?? networkRef.current;
      const ev: VaultActivityEvent = {
        ...entry,
        network: targetNet,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: Date.now(),
      };
      if (targetNet === networkRef.current) {
        const next = [ev, ...stateRef.current.activityEvents];
        saveActivityEvents(next, targetNet);
        dispatch({ type: "APPEND_ACTIVITY", event: ev });
      } else {
        const existing = loadActivityEvents(targetNet);
        saveActivityEvents([ev, ...existing], targetNet);
      }
    },
    []
  );

  const getTransport = useCallback(() => getFulcrumTransport(fulcrumUrlRef.current), []);

  const syncVaultsChainData = useCallback(async (targetVaults?: VaultRecord[]) => {
    const list = targetVaults ?? stateRef.current.vaults;
    if (list.length === 0) return;
    const reqGen = sessionGenRef.current;
    const reqNet = networkRef.current;
    const reqFulcrum = fulcrumUrlRef.current;
    dispatch({ type: "SET_SYNCING_VAULTS", sessionGen: reqGen, syncing: true });
    try {
      const transport = getFulcrumTransport(reqFulcrum);
      const results = await Promise.all(
        list.map(async (v) => {
          const [utxos, hist] = await Promise.all([
            fetchScripthashUtxos(v.electrumScripthash, transport),
            fetchScripthashHistory(v.electrumScripthash, transport),
          ]);
          return { id: v.id, utxos, hist };
        })
      );
      if (
        sessionGenRef.current !== reqGen ||
        networkRef.current !== reqNet ||
        fulcrumUrlRef.current !== reqFulcrum
      ) {
        return;
      }
      const nextUtxos: Record<string, FulcrumUtxo[]> = {};
      const nextHist: Record<string, FulcrumHistoryItem[]> = {};
      for (const r of results) {
        nextUtxos[r.id] = r.utxos;
        nextHist[r.id] = r.hist.sort((a, b) => {
          if (a.height <= 0 && b.height > 0) return -1;
          if (b.height <= 0 && a.height > 0) return 1;
          return b.height - a.height;
        });
      }
      dispatch({
        type: "APPLY_VAULT_CHAIN_DATA",
        sessionGen: reqGen,
        utxos: nextUtxos,
        history: nextHist,
      });
      setWsStatus("connected");
    } catch {
      if (
        sessionGenRef.current === reqGen &&
        networkRef.current === reqNet &&
        fulcrumUrlRef.current === reqFulcrum
      ) {
        setWsStatus("error");
      }
    } finally {
      if (
        sessionGenRef.current === reqGen &&
        networkRef.current === reqNet &&
        fulcrumUrlRef.current === reqFulcrum
      ) {
        dispatch({ type: "SET_SYNCING_VAULTS", sessionGen: reqGen, syncing: false });
      }
    }
  }, []);

  const syncWalletUtxos = useCallback(async () => {
    if (!walletAddress) {
      dispatch({ type: "CLEAR_WALLET_UTXOS" });
      return;
    }
    const reqGen = sessionGenRef.current;
    const reqNet = network;
    const reqFulcrum = fulcrumUrlRef.current;
    dispatch({ type: "SET_LOADING_WALLET_UTXOS", sessionGen: reqGen, loading: true });
    try {
      const decoded = decodeAddress(walletAddress, BCH_NETWORKS[reqNet].cashAddrPrefix, true);
      const sh = lockingScriptToElectrumScripthash(decoded.lockingScript);
      const utxos = await fetchScripthashUtxos(sh, getFulcrumTransport(reqFulcrum));
      if (
        sessionGenRef.current !== reqGen ||
        networkRef.current !== reqNet ||
        fulcrumUrlRef.current !== reqFulcrum
      ) {
        return;
      }
      dispatch({ type: "SET_WALLET_UTXOS", sessionGen: reqGen, utxos });
    } catch {
      if (sessionGenRef.current === reqGen && networkRef.current === reqNet) {
        dispatch({ type: "SET_WALLET_UTXOS", sessionGen: reqGen, utxos: [] });
      }
    } finally {
      if (sessionGenRef.current === reqGen && networkRef.current === reqNet) {
        dispatch({ type: "SET_LOADING_WALLET_UTXOS", sessionGen: reqGen, loading: false });
      }
    }
  }, [walletAddress, network]);

  const schedulePostTxRefresh = useCallback(() => {
    clearRefreshTimers();
    const run = () => {
      void syncVaultsChainData();
      void syncWalletUtxos();
    };
    refreshTimersRef.current = [setTimeout(run, 1200), setTimeout(run, 4000)];
  }, [clearRefreshTimers, syncVaultsChainData, syncWalletUtxos]);

  // Subscribe to Fulcrum block headers for live balance updates
  useEffect(() => {
    let active = true;
    let unsub: Unsubscribe | null = null;
    setWsStatus("connecting");

    void (async () => {
      try {
        const transport = getFulcrumTransport(fulcrumUrl);
        await fetchBlockTip(transport);
        if (!active) return;
        setWsStatus("connected");
        void syncVaultsChainData();
        void syncWalletUtxos();
        unsub = await subscribeBlockHeaders(() => {
          void syncVaultsChainData();
          void syncWalletUtxos();
        }, transport);
      } catch {
        if (active) setWsStatus("error");
      }
    })();

    return () => {
      active = false;
      void unsub?.();
    };
  }, [fulcrumUrl, syncVaultsChainData, syncWalletUtxos]);

  // Complete a cross-network Watch-Only load (e.g. clicking "View Live Mainnet Proof" from Chipnet)
  useEffect(() => {
    const target = state.pendingWatchVault;
    if (!target || target.network !== network) return;
    if (!BCH_NETWORKS[network].fulcrumServers.some((s) => s.url === fulcrumUrl)) return;

    const gen = sessionGenRef.current;
    dispatch({ type: "SET_PENDING_WATCH_VAULT", vault: null });
    const merged = mergeVaultLists(stateRef.current.vaults, [target], network);
    saveCachedPublicVaults(merged, network);
    dispatch({
      type: "MERGE_VAULTS",
      sessionGen: gen,
      incoming: [target],
      selectFirst: true,
      openWorkspace: true,
    });
    void syncVaultsChainData([target]);
    toast.success(`Loaded ${target.label} on ${BCH_NETWORKS[network].shortName}`);
  }, [state.pendingWatchVault, network, fulcrumUrl, syncVaultsChainData]);

  // ─── Deterministic Gap-Limit Discovery & Skew Guard ───
  const runGapLimitDiscovery = useCallback(
    async (session: ActiveSessionMeta, initialBatch: VaultRecord[], gen: number) => {
      const transport = getTransport();
      const discovered: VaultRecord[] = [];
      let batch = initialBatch;
      let nextStart = initialBatch.length;
      let consecutiveUnused = 0;
      const utxoMap: Record<string, FulcrumUtxo[]> = {};
      const histMap: Record<string, FulcrumHistoryItem[]> = {};

      while (true) {
        if (sessionGenRef.current !== gen) {
          void getVaultWorker().lockAll();
          return null;
        }
        dispatch({
          type: "SET_DERIVE_PROGRESS",
          sessionGen: gen,
          progress: {
            stage: `Scanning vaults #${batch[0].index}–#${batch[batch.length - 1].index}…`,
            fraction: 0.85,
          },
        });

        const checks = await Promise.all(
          batch.map(async (v) => {
            try {
              const [utxos, hist] = await Promise.all([
                fetchScripthashUtxos(v.electrumScripthash, transport),
                fetchScripthashHistory(v.electrumScripthash, transport),
              ]);
              return { v, utxos, hist };
            } catch {
              return { v, utxos: [] as FulcrumUtxo[], hist: [] as FulcrumHistoryItem[] };
            }
          })
        );

        if (sessionGenRef.current !== gen) {
          void getVaultWorker().lockAll();
          return null;
        }

        for (const { v, utxos, hist } of checks) {
          utxoMap[v.id] = utxos;
          histMap[v.id] = hist;
          discovered.push(v);
          if (utxos.length > 0 || hist.length > 0) consecutiveUnused = 0;
          else consecutiveUnused++;
        }

        if (consecutiveUnused >= DISCOVERY_GAP_LIMIT || nextStart >= MAX_DISCOVERY_INDEX) break;

        batch = await getVaultWorker().deriveBatch({
          network: session.network,
          version: "v2-cashtokens",
          startIndex: nextStart,
          count: DISCOVERY_GAP_LIMIT,
          onProgress: (p) => {
            dispatch({ type: "SET_DERIVE_PROGRESS", sessionGen: gen, progress: p });
          },
        });
        if (sessionGenRef.current !== gen) {
          void getVaultWorker().lockAll();
          return null;
        }
        nextStart += batch.length;
      }

      let lastUsedIdx = -1;
      for (let i = 0; i < discovered.length; i++) {
        const v = discovered[i];
        if ((utxoMap[v.id]?.length ?? 0) > 0 || (histMap[v.id]?.length ?? 0) > 0) {
          lastUsedIdx = i;
        }
      }
      const kept = discovered.slice(0, Math.max(1, lastUsedIdx + 2));

      if (sessionGenRef.current !== gen) {
        void getVaultWorker().lockAll();
        return null;
      }

      const totalBalanceSat = kept.reduce(
        (sum, v) => sum + (utxoMap[v.id] ?? []).reduce((s, u) => s + BigInt(u.value), 0n),
        0n
      );
      const totalTxCount = kept.reduce((sum, v) => sum + (histMap[v.id]?.length ?? 0), 0);

      return { kept, usedCount: lastUsedIdx + 1, utxoMap, histMap, totalBalanceSat, totalTxCount };
    },
    [getTransport]
  );

  const commitDiscoveredUnlock = useCallback(
    (payload: {
      gen: number;
      session: ActiveSessionMeta;
      intent: "create" | "open";
      kept: VaultRecord[];
      utxoMap: Record<string, FulcrumUtxo[]>;
      histMap: Record<string, FulcrumHistoryItem[]>;
      selectVaultId?: string;
    }) => {
      const { gen, session, intent, kept, utxoMap, histMap, selectVaultId } = payload;
      if (sessionGenRef.current !== gen) return;

      const merged = mergeVaultLists(stateRef.current.vaults, kept, session.network);
      saveCachedPublicVaults(merged, session.network);

      dispatch({
        type: "COMMIT_UNLOCK",
        sessionGen: gen,
        session,
        kept,
        utxoMap,
        histMap,
        selectVaultId,
      });

      const primary = kept.find((v) => v.id === selectVaultId) ?? kept[0];
      if (primary) {
        const netName = BCH_NETWORKS[session.network].name;
        const isWalletMode = session.sourceMode === "wallet-passphrase";
        const wLabel = walletName ? `${walletName} wallet` : "connected BCH wallet";
        appendActivityEvent({
          network: session.network,
          vaultId: primary.id,
          kind: intent === "create" ? "vault_created" : "vault_unlocked",
          title: intent === "create" ? "Vault Created" : "Vault Unlocked",
          detail: isWalletMode
            ? intent === "create"
              ? `Created ${primary.label} with ${wLabel} + Quantum Passphrase on ${netName}.`
              : `Unlocked ${kept.length} vault(s) in RAM with ${wLabel} + Quantum Passphrase.`
            : intent === "create"
              ? `Created ${primary.label} from standalone 12-word PQ seed on ${netName}.`
              : `Unlocked ${kept.length} vault(s) in RAM from standalone PQ seed.`,
          badge: isWalletMode ? "Wallet + Passphrase" : "PQ Seed Only",
        });
      }

      toast.success(
        intent === "create"
          ? `Created ${primary?.label ?? "PQ Vault"}`
          : `Unlocked ${kept.length} vault(s)`
      );
    },
    [walletName, appendActivityEvent]
  );

  const evaluateUnlockSkewAndCommit = useCallback(
    async (params: {
      gen: number;
      session: ActiveSessionMeta;
      intent: "create" | "open";
      disc: {
        kept: VaultRecord[];
        usedCount: number;
        utxoMap: Record<string, FulcrumUtxo[]>;
        histMap: Record<string, FulcrumHistoryItem[]>;
        totalBalanceSat: bigint;
        totalTxCount: number;
      };
    }): Promise<"committed" | "skew"> => {
      const { gen, session, intent, disc } = params;
      const derivedPrimary = disc.kept[0];
      const targetVault = stateRef.current.unlockTargetVault;

      // 1. Targeted unlock (from Withdraw tab or Watch-Only Unlock): hard-reject address mismatch
      if (targetVault) {
        const matchedTarget = disc.kept.find((v) => v.pubkey32Hex === targetVault.pubkey32Hex);
        if (matchedTarget) {
          commitDiscoveredUnlock({
            gen,
            session,
            intent: "open",
            kept: disc.kept,
            utxoMap: disc.utxoMap,
            histMap: disc.histMap,
            selectVaultId: matchedTarget.id,
          });
          return "committed";
        }

        await getVaultWorker().lockAll();
        const expectedSat = (stateRef.current.vaultUtxosById[targetVault.id] ?? []).reduce(
          (s, u) => s + BigInt(u.value),
          0n
        );
        const markers: string[] = ["Address Skew"];
        if (expectedSat > 0n && disc.totalBalanceSat === 0n) markers.push("Balance Skew");
        if (disc.totalTxCount === 0) markers.push("0 Balance · 0 Txs");

        dispatch({
          type: "SHOW_SKEW_WARNING",
          sessionGen: gen,
          clearMasterSession: true,
          pendingUnlock: null,
          warning: {
            hardReject: true,
            markers,
            title: `Secret does not match ${targetVault.label}`,
            explanation:
              "That secret derived a different vault address. Keys were not loaded and your vault list was unchanged.",
            derivedLabel: derivedPrimary?.label ?? "PQ Vault #0",
            derivedAddress: derivedPrimary?.tokenCashAddr ?? "",
            derivedBalanceSat: disc.totalBalanceSat.toString(),
            derivedTxCount: disc.totalTxCount,
            expectedVault: {
              label: targetVault.label,
              address: targetVault.tokenCashAddr,
              balanceSat: expectedSat.toString(),
            },
          },
        });
        toast.error(`Secret did not match ${targetVault.label}`);
        return "skew";
      }

      // 2. General "Open Existing": guard against Address Skew & Zero-Balance/History Skew
      if (intent === "open" && derivedPrimary) {
        const cachedOnNet = stateRef.current.vaults.filter((v) => v.network === session.network);
        const cachedMatch = cachedOnNet.some((c) =>
          disc.kept.some((d) => d.pubkey32Hex === c.pubkey32Hex)
        );
        const hasAddressSkew = cachedOnNet.length > 0 && !cachedMatch;
        const hasZeroHistory = disc.totalBalanceSat === 0n && disc.totalTxCount === 0;

        if (hasAddressSkew || hasZeroHistory) {
          let refVault: VaultRecord | undefined;
          let refSat = 0n;
          if (hasAddressSkew) {
            for (const c of cachedOnNet) {
              const s = (stateRef.current.vaultUtxosById[c.id] ?? []).reduce(
                (acc, u) => acc + BigInt(u.value),
                0n
              );
              if (
                !refVault ||
                s > refSat ||
                (s === refSat && c.id === stateRef.current.activeVaultId)
              ) {
                refVault = c;
                refSat = s;
              }
            }
          }

          const markers: string[] = [];
          if (hasAddressSkew) markers.push("Address Skew");
          if (hasAddressSkew && refSat > 0n && disc.totalBalanceSat === 0n) {
            markers.push("Balance Skew");
          }
          if (hasZeroHistory) markers.push("0 Balance · 0 Txs");

          dispatch({
            type: "SHOW_SKEW_WARNING",
            sessionGen: gen,
            pendingUnlock: {
              session,
              intent,
              kept: disc.kept,
              utxoMap: disc.utxoMap,
              histMap: disc.histMap,
              selectVaultId: derivedPrimary.id,
            },
            warning: {
              hardReject: false,
              markers,
              title: hasAddressSkew
                ? "Derived address does not match your known vault"
                : "No balance or history found for this vault",
              explanation: hasAddressSkew
                ? "A typo, wrong method, or different BCH wallet derives a brand-new address. Check before opening."
                : "This vault has 0 balance and 0 transactions. A single typo derives an empty vault — double-check your secret.",
              derivedLabel: derivedPrimary.label,
              derivedAddress: derivedPrimary.tokenCashAddr,
              derivedBalanceSat: disc.totalBalanceSat.toString(),
              derivedTxCount: disc.totalTxCount,
              ...(refVault
                ? {
                    expectedVault: {
                      label: refVault.label,
                      address: refVault.tokenCashAddr,
                      balanceSat: refSat.toString(),
                    },
                  }
                : {}),
            },
          });
          toast.warning("Possible typo detected — check derived address & balance.");
          return "skew";
        }
      }

      commitDiscoveredUnlock({
        gen,
        session,
        intent,
        kept: disc.kept,
        utxoMap: disc.utxoMap,
        histMap: disc.histMap,
        selectVaultId: derivedPrimary?.id,
      });
      return "committed";
    },
    [commitDiscoveredUnlock]
  );

  const handleDismissSkewWarning = useCallback(async () => {
    const hadPending = Boolean(stateRef.current.pendingSkewUnlock);
    dispatch({ type: "DISMISS_SKEW_WARNING" });
    if (hadPending) {
      await getVaultWorker().lockAll();
    }
  }, []);

  const handleConfirmSkewUnlock = useCallback(() => {
    const pending = stateRef.current.pendingSkewUnlock;
    if (!pending) return;
    commitDiscoveredUnlock({ gen: sessionGenRef.current, ...pending });
  }, [commitDiscoveredUnlock]);

  const handleUnlockWithWallet = async (
    signatureBase64: string,
    passphrase: string,
    intent: "create" | "open"
  ): Promise<"committed" | "skew"> => {
    const gen = sessionGenRef.current;
    const targetNet = network;
    dispatch({ type: "START_DERIVING" });
    try {
      const res = await getVaultWorker().unlockFromWallet({
        signatureBase64,
        quantumPassphrase: passphrase,
        network: targetNet,
        version: "v2-cashtokens",
        startIndex: 0,
        count: DISCOVERY_GAP_LIMIT,
        onProgress: (p) => {
          dispatch({ type: "SET_DERIVE_PROGRESS", sessionGen: gen, progress: p });
        },
      });
      if (sessionGenRef.current !== gen) {
        void getVaultWorker().lockAll();
        return "skew";
      }
      const session: ActiveSessionMeta = {
        sourceMode: "wallet-passphrase",
        quantumSafe: res.quantumSafe,
        network: targetNet,
      };
      const disc = await runGapLimitDiscovery(session, res.vaults, gen);
      if (!disc || sessionGenRef.current !== gen) {
        void getVaultWorker().lockAll();
        return "skew";
      }
      return await evaluateUnlockSkewAndCommit({ gen, session, intent, disc });
    } finally {
      dispatch({ type: "FINISH_DERIVING", sessionGen: gen });
    }
  };

  const handleUnlockWithMnemonic = async (
    mnemonic: string,
    passphrase: string,
    intent: "create" | "open"
  ): Promise<"committed" | "skew"> => {
    const gen = sessionGenRef.current;
    const targetNet = network;
    dispatch({ type: "START_DERIVING" });
    try {
      const res = await getVaultWorker().unlockFromMnemonic({
        mnemonic,
        passphrase,
        network: targetNet,
        version: "v2-cashtokens",
        startIndex: 0,
        count: DISCOVERY_GAP_LIMIT,
        onProgress: (p) => {
          dispatch({ type: "SET_DERIVE_PROGRESS", sessionGen: gen, progress: p });
        },
      });
      if (sessionGenRef.current !== gen) {
        void getVaultWorker().lockAll();
        return "skew";
      }
      const session: ActiveSessionMeta = {
        sourceMode: "pq-mnemonic",
        quantumSafe: true,
        network: targetNet,
      };
      const disc = await runGapLimitDiscovery(session, res.vaults, gen);
      if (!disc || sessionGenRef.current !== gen) {
        void getVaultWorker().lockAll();
        return "skew";
      }
      return await evaluateUnlockSkewAndCommit({ gen, session, intent, disc });
    } finally {
      dispatch({ type: "FINISH_DERIVING", sessionGen: gen });
    }
  };

  const handleDeriveNextVault = async () => {
    const ms = stateRef.current.masterSession;
    if (!ms || ms.network !== network) return;
    const gen = sessionGenRef.current;
    dispatch({ type: "START_DERIVING" });
    try {
      const nextIdx =
        stateRef.current.vaults.reduce((m, v) => (v.index > m ? v.index : m), -1) + 1;
      const derived = await getVaultWorker().deriveBatch({
        network: ms.network,
        version: "v2-cashtokens",
        startIndex: nextIdx,
        count: 1,
        onProgress: (p) => {
          dispatch({ type: "SET_DERIVE_PROGRESS", sessionGen: gen, progress: p });
        },
      });
      if (sessionGenRef.current !== gen) {
        void getVaultWorker().lockAll();
        return;
      }
      const merged = mergeVaultLists(stateRef.current.vaults, derived, ms.network);
      saveCachedPublicVaults(merged, ms.network);
      dispatch({
        type: "MERGE_VAULTS",
        sessionGen: gen,
        incoming: derived,
        selectFirst: true,
        openWorkspace: true,
      });
      if (derived[0]) {
        appendActivityEvent({
          network: ms.network,
          vaultId: derived[0].id,
          kind: "vault_derived",
          title: "New Vault Address Derived",
          detail: `Derived ${derived[0].label} (index #${nextIdx}) from your active session.`,
          badge: `Index #${nextIdx}`,
        });
      }
      await syncVaultsChainData(derived);
      if (sessionGenRef.current !== gen) return;
      toast.success(`Added PQ Vault #${nextIdx}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to derive next vault");
    } finally {
      dispatch({ type: "FINISH_DERIVING", sessionGen: gen });
    }
  };

  const handleAddWatchVault = (rec: VaultRecord) => {
    appendActivityEvent({
      network: rec.network,
      vaultId: rec.id,
      kind: "vault_watched",
      title: "Watch-Only Vault Added",
      detail: `Tracking ${rec.label} from its public key (read-only).`,
      badge: "Watch-Only",
    });
    if (rec.network !== network) {
      dispatch({ type: "SET_PENDING_WATCH_VAULT", vault: rec });
      setNetwork(rec.network);
      return;
    }
    const gen = sessionGenRef.current;
    const merged = mergeVaultLists(stateRef.current.vaults, [rec], network);
    saveCachedPublicVaults(merged, network);
    dispatch({
      type: "MERGE_VAULTS",
      sessionGen: gen,
      incoming: [rec],
      selectFirst: true,
      openWorkspace: true,
    });
    void syncVaultsChainData([rec]);
  };

  const handleImportSecret = async (params: { seckeyOrSeedHex: string; label?: string }) => {
    const gen = sessionGenRef.current;
    const targetNet = network;
    dispatch({ type: "START_DERIVING" });
    try {
      const rec = await getVaultWorker().importSecret({
        seckeyOrSeedHex: params.seckeyOrSeedHex,
        network: targetNet,
        version: "v2-cashtokens",
        label: params.label,
        onProgress: (p) => {
          dispatch({ type: "SET_DERIVE_PROGRESS", sessionGen: gen, progress: p });
        },
      });
      if (sessionGenRef.current !== gen) {
        void getVaultWorker().lockAll();
        return;
      }
      const merged = mergeVaultLists(stateRef.current.vaults, [rec], targetNet);
      saveCachedPublicVaults(merged, targetNet);
      dispatch({
        type: "MERGE_VAULTS",
        sessionGen: gen,
        incoming: [rec],
        selectFirst: true,
        openWorkspace: true,
      });
      appendActivityEvent({
        network: targetNet,
        vaultId: rec.id,
        kind: "vault_imported",
        title: "Vault Imported",
        detail: `Loaded ${rec.label} signing key into RAM.`,
        badge: "Key Import",
      });
      void syncVaultsChainData([rec]);
    } finally {
      dispatch({ type: "FINISH_DERIVING", sessionGen: gen });
    }
  };

  const handleImportEncryptedBackup = async (params: {
    backup: EncryptedVaultBackupV1;
    backupPassphrase: string;
    labelOverride?: string;
  }) => {
    const gen = sessionGenRef.current;
    const targetNet = network;
    dispatch({ type: "START_DERIVING" });
    try {
      const rec = await getVaultWorker().importEncryptedBackup({
        backup: params.backup,
        backupPassphrase: params.backupPassphrase,
        expectedNetwork: targetNet,
        labelOverride: params.labelOverride,
        onProgress: (p) => {
          dispatch({ type: "SET_DERIVE_PROGRESS", sessionGen: gen, progress: p });
        },
      });
      if (sessionGenRef.current !== gen) {
        void getVaultWorker().lockAll();
        return;
      }
      const merged = mergeVaultLists(stateRef.current.vaults, [rec], targetNet);
      saveCachedPublicVaults(merged, targetNet);
      dispatch({
        type: "MERGE_VAULTS",
        sessionGen: gen,
        incoming: [rec],
        selectFirst: true,
        openWorkspace: true,
      });
      appendActivityEvent({
        network: targetNet,
        vaultId: rec.id,
        kind: "vault_imported",
        title: "Encrypted Backup Restored",
        detail: `Decrypted AES-256-GCM backup for ${rec.label} in RAM.`,
        badge: "Backup",
      });
      void syncVaultsChainData([rec]);
    } finally {
      dispatch({ type: "FINISH_DERIVING", sessionGen: gen });
    }
  };

  const handleExportEncryptedBackup = async (backupPassphrase: string) => {
    const active =
      stateRef.current.vaults.find((v) => v.id === stateRef.current.activeVaultId) ??
      stateRef.current.vaults[0];
    if (!active) return;
    try {
      setExportingBackup(true);
      const encrypted = await getVaultWorker().exportEncryptedBackup({
        vaultId: active.id,
        backupPassphrase,
      });
      const blob = new Blob([JSON.stringify(encrypted, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sphincs-vault-backup-${active.pubkey32Hex.slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupModalOpen(false);
      appendActivityEvent({
        vaultId: active.id,
        kind: "backup_exported",
        title: "Encrypted Backup Saved",
        detail: `Downloaded AES-256-GCM encrypted backup for ${active.label}.`,
        badge: "Backup",
      });
      toast.success("Downloaded encrypted backup");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to encrypt backup");
    } finally {
      setExportingBackup(false);
    }
  };

  const handleBroadcastVaultSpend = async (rawHex: string): Promise<string> => {
    const txid = await broadcastRawTransaction(rawHex, getTransport());
    schedulePostTxRefresh();
    return txid;
  };

  const handleCoSignFeeSponsor = async (req: SignTransactionOptions): Promise<string> => {
    const res = await signTransaction(req);
    schedulePostTxRefresh();
    return res.signedTransactionHash;
  };

  const handleApplyCustomServer = () => {
    const trimmed = customServerInput.trim();
    if (!trimmed.startsWith("wss://") && !trimmed.startsWith("ws://")) {
      toast.error("Enter a valid ws:// or wss:// Fulcrum URL");
      return;
    }
    const trimmedBcmr = customBcmrInput.trim();
    if (bcmrEnabled && trimmedBcmr && !trimmedBcmr.startsWith("https://")) {
      toast.error("BCMR URL must use https://");
      return;
    }
    setFulcrumUrl(trimmed);
    const nextBcmrUrl = trimmedBcmr || netCfg.bcmrIndexerUrl;
    if (nextBcmrUrl !== bcmrIndexerUrl) {
      setBcmrIndexerUrl(nextBcmrUrl);
      dispatch({ type: "CLEAR_BCMR" });
    }
    const existingPrefs = loadBcmrPrefs();
    const nextCustomUrls = { ...(existingPrefs.customUrls ?? {}) };
    if (nextBcmrUrl === netCfg.bcmrIndexerUrl) delete nextCustomUrls[network];
    else nextCustomUrls[network] = nextBcmrUrl;
    saveBcmrPrefs({
      enabled: bcmrEnabled,
      customUrls: Object.keys(nextCustomUrls).length > 0 ? nextCustomUrls : undefined,
    });
    setSettingsOpen(false);
    toast.success("Updated node settings");
  };

  // ─── Derived Active Vault Selectors ───
  const effectiveView = resolveEffectiveView(state);
  const activeVault = useMemo(
    () => state.vaults.find((v) => v.id === state.activeVaultId) ?? state.vaults[0] ?? null,
    [state.vaults, state.activeVaultId]
  );
  const activeUtxos = activeVault ? (state.vaultUtxosById[activeVault.id] ?? []) : [];
  const activeHistory = activeVault ? (state.vaultHistoryById[activeVault.id] ?? []) : [];
  const activeBchSat = activeUtxos.reduce((s, u) => s + BigInt(u.value), 0n);

  const activeEvents = useMemo(
    () => (activeVault ? state.activityEvents.filter((e) => e.vaultId === activeVault.id) : []),
    [state.activityEvents, activeVault]
  );

  const activeTokenHoldings = useMemo<TokenHoldingSummary[]>(() => {
    const map = new Map<string, TokenHoldingSummary>();
    for (const u of activeUtxos) {
      const td = u.token_data;
      if (!td) continue;
      const cat = td.category.toLowerCase();
      const cur = map.get(cat) ?? { category: cat, totalFt: 0n, nftCount: 0 };
      cur.totalFt += BigInt(td.amount || "0");
      if (td.nft) {
        cur.nftCount += 1;
        if (cur.firstCommitment === undefined) {
          cur.firstCommitment = (td.nft.commitment || "").toLowerCase();
        }
      }
      map.set(cat, cur);
    }
    return Array.from(map.values());
  }, [activeUtxos]);

  return (
    <div className="relative flex min-h-screen flex-col bg-[#070B14] text-[#D3DDF0]">
      <AmbientVaultBackdrop />

      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#070B14]/88 backdrop-blur-xl">
        <TopBar
          network={network}
          isDeriving={state.isDeriving}
          wsStatus={wsStatus}
          settingsOpen={settingsOpen}
          connected={connected}
          walletAddress={walletAddress}
          walletName={walletName}
          connectorKind={connectorKind}
          hasVaultSession={state.vaults.length > 0}
          onSelectNetwork={(net) => {
            dispatch({ type: "SET_PENDING_WATCH_VAULT", vault: null });
            setNetwork(net);
          }}
          onToggleSettings={() => {
            setCustomServerInput(fulcrumUrl);
            setCustomBcmrInput(bcmrIndexerUrl);
            setSettingsOpen((v) => !v);
          }}
          onOpenConnectModal={() => setConnectModalOpen(true)}
          onSignOut={() => handleSignOut({ disconnectWallet: true })}
          onDisconnectWalletOnly={handleDisconnectWalletOnly}
        />

        <NodeSettingsDrawer
          open={settingsOpen}
          network={network}
          fulcrumUrl={fulcrumUrl}
          customServerInput={customServerInput}
          bcmrEnabled={bcmrEnabled}
          customBcmrInput={customBcmrInput}
          onSelectPresetFulcrum={(url) => {
            setFulcrumUrl(url);
            setCustomServerInput(url);
          }}
          onChangeCustomServer={setCustomServerInput}
          onToggleBcmr={(next) => {
            setBcmrEnabled(next);
            if (!next) dispatch({ type: "CLEAR_BCMR" });
            saveBcmrPrefs({ ...loadBcmrPrefs(), enabled: next });
          }}
          onChangeCustomBcmr={setCustomBcmrInput}
          onApply={handleApplyCustomServer}
          onClose={() => setSettingsOpen(false)}
        />
      </header>

      <main className="relative z-10 mx-auto w-full max-w-3xl flex-1 space-y-5 px-4 py-7 sm:px-6">
        {connected && walletNetworkMismatch && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/45 bg-red-500/10 px-4 py-3 text-sm text-red-100">
            <span>
              Connected wallet is on the wrong network (expected <strong>{netCfg.name}</strong>).
            </span>
            <button
              type="button"
              onClick={() => {
                ignoreNextExternalDisconnectRef.current = true;
                void disconnect();
                setConnectModalOpen(true);
              }}
              className="rounded-lg bg-red-500/25 px-3 py-1 text-xs font-semibold text-red-100 hover:bg-red-500/35"
            >
              Reconnect
            </button>
          </div>
        )}

        {effectiveView !== "workspace" ? (
          <div className="mx-auto max-w-xl py-2">
            <VaultUnlockPanel
              key={state.sessionGen}
              isBusy={state.isDeriving}
              progress={state.deriveProgress}
              canClose={effectiveView === "unlock-target" && state.vaults.length > 0}
              unlockOnlyTarget={
                effectiveView === "unlock-target" ? state.unlockTargetVault : null
              }
              skewWarning={state.skewWarning}
              onDismissSkewWarning={() => void handleDismissSkewWarning()}
              onConfirmSkewUnlock={handleConfirmSkewUnlock}
              onClose={() => {
                void handleDismissSkewWarning();
                dispatch({ type: "CLOSE_UNLOCK_VIEW" });
              }}
              onOpenConnectModal={() => setConnectModalOpen(true)}
              onUnlockWithWallet={handleUnlockWithWallet}
              onUnlockWithMnemonic={handleUnlockWithMnemonic}
              onAddWatchVault={handleAddWatchVault}
              onImportSecret={handleImportSecret}
              onImportEncryptedBackup={handleImportEncryptedBackup}
            />
          </div>
        ) : (
          activeVault && (
            <>
              <VaultHeaderCard
                network={network}
                vaults={state.vaults}
                activeVault={activeVault}
                activeBchSat={activeBchSat}
                vaultUtxosById={state.vaultUtxosById}
                activeTokenHoldings={activeTokenHoldings}
                bcmrByCategory={state.bcmrByCategory}
                activeTab={state.activeTab}
                canDeriveMore={Boolean(state.masterSession && state.masterSession.network === network)}
                isDeriving={state.isDeriving}
                isSyncingVaults={state.isSyncingVaults}
                onSelectVault={(vaultId) => dispatch({ type: "SET_ACTIVE_VAULT", vaultId })}
                onSelectTab={(tab) => dispatch({ type: "SET_ACTIVE_TAB", tab })}
                onDeriveNextVault={() => void handleDeriveNextVault()}
                onOpenBackupModal={() => setBackupModalOpen(true)}
                onRequestUnlock={() =>
                  dispatch({ type: "REQUEST_UNLOCK_TARGET", vault: activeVault })
                }
                onRefresh={() => void syncVaultsChainData()}
              />

              {state.activeTab === "deposit" && (
                <DepositTab
                  vault={activeVault}
                  walletUtxos={state.walletUtxos}
                  bcmrByCategory={state.bcmrByCategory}
                  isLoadingWalletUtxos={state.isLoadingWalletUtxos}
                  getTransport={getTransport}
                  onRefreshWallet={() => void syncWalletUtxos()}
                  onOpenConnectModal={() => setConnectModalOpen(true)}
                  onDepositSuccess={({ txid, totalDepositedBchSat, tokenCount }) => {
                    appendActivityEvent({
                      vaultId: activeVault.id,
                      kind: "deposit_sent",
                      title: "Deposit Sent",
                      detail: `Deposited ${formatSatsToBch(totalDepositedBchSat, netCfg.ticker)}${
                        tokenCount > 0 ? ` + ${tokenCount} CashToken UTXO(s)` : ""
                      } from ${walletName || "connected wallet"}.`,
                      badge: "Deposit",
                      txid,
                    });
                    schedulePostTxRefresh();
                  }}
                />
              )}

              {state.activeTab === "withdraw" && (
                <WithdrawTab
                  vault={activeVault}
                  vaultUtxos={activeUtxos}
                  walletUtxos={state.walletUtxos}
                  bcmrByCategory={state.bcmrByCategory}
                  onBroadcast={handleBroadcastVaultSpend}
                  onCoSignFeeSponsor={handleCoSignFeeSponsor}
                  onWithdrawalBroadcast={({
                    txid,
                    recipientAddress,
                    recipientSat,
                    feeSat,
                    feeSponsored,
                  }) => {
                    appendActivityEvent({
                      vaultId: activeVault.id,
                      kind: "withdrawal_sent",
                      title: "Withdrawal Sent",
                      detail: `Sent ${formatSatsToBch(BigInt(recipientSat), netCfg.ticker)} to ${truncateMiddle(
                        recipientAddress,
                        14,
                        8
                      )} (fee ${Number(feeSat).toLocaleString()} sat).`,
                      badge: feeSponsored ? "Fee-Sponsored" : "Self-Funded",
                      txid,
                    });
                  }}
                  onOpenConnectModal={() => setConnectModalOpen(true)}
                  onRequestUnlock={() =>
                    dispatch({ type: "REQUEST_UNLOCK_TARGET", vault: activeVault })
                  }
                />
              )}

              {state.activeTab === "activity" && (
                <ActivityTab
                  network={network}
                  vault={activeVault}
                  subTab={state.activitySubTab}
                  events={activeEvents}
                  history={activeHistory}
                  utxos={activeUtxos}
                  bcmrByCategory={state.bcmrByCategory}
                  onChangeSubTab={(subTab) =>
                    dispatch({ type: "SET_ACTIVITY_SUB_TAB", subTab })
                  }
                />
              )}
            </>
          )
        )}
      </main>

      <footer className="relative z-10 mt-8 border-t border-white/10 bg-[#070B14]/80">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-4 text-xs text-[#9EB0CE] sm:px-6">
          <span>SphincsVault · Post-Quantum Bitcoin Cash</span>
          <div className="flex items-center gap-3">
            <Link href="/docs" className="hover:text-[#24DDA2]">
              Docs and VM Script
            </Link>
            <span className="text-white/20">·</span>
            <span className="font-mono">sphincsvault.cash</span>
          </div>
        </div>
      </footer>

      <BackupModal
        open={backupModalOpen}
        vault={activeVault}
        exporting={exportingBackup}
        onExport={handleExportEncryptedBackup}
        onClose={() => setBackupModalOpen(false)}
      />

      <WalletConnectModal open={connectModalOpen} onClose={() => setConnectModalOpen(false)} />
    </div>
  );
}
