"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import type { Unsubscribe } from "@rpckit/core";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  History,
  KeyRound,
  Lock,
  LogOut,
  Plus,
  PlusCircle,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Unlock,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import { AmbientVaultBackdrop, BrandMark } from "./BrandMark";
import { TokenIcon } from "./TokenIcon";
import { type SignTransactionOptions, useWallet } from "@/contexts/WalletContext";
import {
  BCH_NETWORKS,
  type BchNetworkId,
  explorerAddressUrl,
  explorerTxUrl,
} from "@/lib/network/config";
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
import {
  type BcmrMetadataMap,
  formatTokenDisplay,
  mergeBcmrMaps,
  resolveBcmrForUtxos,
} from "@/lib/bch/bcmr";
import {
  type CachedPublicVault,
  type EncryptedVaultBackupV1,
  type VaultRecord,
  rehydrateCachedPublicVault,
  toCachedPublicVault,
} from "@/lib/vault/public";
import { type VaultCryptoProgress, getVaultWorker } from "@/lib/vault/worker-client";
import { formatSatsToBch, hexToAsciiPreview, truncateMiddle } from "@/lib/format";
import { WalletConnectModal } from "./WalletConnectModal";
import { type UnlockSkewWarning, VaultUnlockPanel } from "./VaultUnlockPanel";
import { DepositTab } from "./DepositTab";
import { WithdrawTab } from "./WithdrawTab";

type VaultWorkspaceTab = "deposit" | "withdraw" | "activity";

const PUBLIC_CACHE_KEY = "sphincs_vault_public_cache_v1";
const ACTIVITY_LOG_KEY = "sphincs_vault_activity_v1";
const BCMR_PREFS_KEY = "sphincsvault_bcmr_prefs_v1";
const DISCOVERY_GAP_LIMIT = 3;
const MAX_DISCOVERY_INDEX = 256;
const MAX_ACTIVITY_EVENTS = 60;

type VaultActivityKind =
  | "vault_created"
  | "vault_unlocked"
  | "vault_derived"
  | "vault_imported"
  | "vault_watched"
  | "backup_exported"
  | "deposit_sent"
  | "withdrawal_sent";

/** Non-secret public activity entry (never stores seeds, passphrases, or private keys). */
interface VaultActivityEvent {
  id: string;
  network: BchNetworkId;
  vaultId: string;
  kind: VaultActivityKind;
  title: string;
  detail: string;
  badge?: string;
  txid?: string;
  timestamp: number;
}

interface BcmrPrefs {
  enabled: boolean;
  customUrls?: Partial<Record<BchNetworkId, string>>;
}

/** Non-secret UI metadata only — masterSecret & seckeys stay strictly inside vault.worker.ts. */
interface ActiveSessionMeta {
  sourceMode: "wallet-passphrase" | "pq-mnemonic";
  quantumSafe: boolean;
  network: BchNetworkId;
}

function loadActivityEvents(network: BchNetworkId): VaultActivityEvent[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(ACTIVITY_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as VaultActivityEvent[];
    return Array.isArray(parsed)
      ? parsed.filter((e) => e && e.network === network && typeof e.title === "string")
      : [];
  } catch {
    return [];
  }
}

function saveActivityEvents(events: VaultActivityEvent[], network: BchNetworkId): void {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem(ACTIVITY_LOG_KEY);
    const existing: VaultActivityEvent[] = raw ? JSON.parse(raw) : [];
    const others = Array.isArray(existing) ? existing.filter((e) => e.network !== network) : [];
    localStorage.setItem(
      ACTIVITY_LOG_KEY,
      JSON.stringify([...others, ...events.slice(0, MAX_ACTIVITY_EVENTS)])
    );
  } catch {
    // ignore quota errors
  }
}

function formatActivityTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 45) return "Just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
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
  const [fulcrumUrl, setFulcrumUrl] = useState(netCfg.fulcrumServers[0].url);
  const [bcmrPrefsNetwork, setBcmrPrefsNetwork] = useState<BchNetworkId | null>(null);
  const [bcmrEnabled, setBcmrEnabled] = useState(true);
  const [bcmrIndexerUrl, setBcmrIndexerUrl] = useState(netCfg.bcmrIndexerUrl);
  const [pendingWatchVault, setPendingWatchVault] = useState<VaultRecord | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [customServerInput, setCustomServerInput] = useState("");
  const [customBcmrInput, setCustomBcmrInput] = useState(netCfg.bcmrIndexerUrl);
  const [wsStatus, setWsStatus] = useState<"connecting" | "connected" | "error">("connecting");
  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [copiedActiveAddr, setCopiedActiveAddr] = useState(false);

  // Encrypted backup modal
  const [backupModalOpen, setBackupModalOpen] = useState(false);
  const [backupPass, setBackupPass] = useState("");
  const [backupConfirmPass, setBackupConfirmPass] = useState("");
  const [exportingBackup, setExportingBackup] = useState(false);

  // Vault state (public metadata only on main thread)
  const [masterSession, setMasterSession] = useState<ActiveSessionMeta | null>(null);
  const [vaults, setVaults] = useState<VaultRecord[]>([]);
  const [activeVaultId, setActiveVaultId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<VaultWorkspaceTab>("deposit");
  const [activitySubTab, setActivitySubTab] = useState<"history" | "coins">("history");
  const [activityEvents, setActivityEvents] = useState<VaultActivityEvent[]>([]);
  const [showUnlockPanel, setShowUnlockPanel] = useState(true);
  const [unlockTargetVault, setUnlockTargetVault] = useState<VaultRecord | null>(null);
  const [skewWarning, setSkewWarning] = useState<UnlockSkewWarning | null>(null);
  const [pendingSkewUnlock, setPendingSkewUnlock] = useState<{
    session: ActiveSessionMeta;
    intent: "create" | "open";
    kept: VaultRecord[];
    utxoMap: Record<string, FulcrumUtxo[]>;
    histMap: Record<string, FulcrumHistoryItem[]>;
    selectVaultId: string;
  } | null>(null);
  const [isDeriving, setIsDeriving] = useState(false);
  const [deriveProgress, setDeriveProgress] = useState<VaultCryptoProgress | null>(null);

  // Chain state
  const [vaultUtxosById, setVaultUtxosById] = useState<Record<string, FulcrumUtxo[]>>({});
  const [vaultHistoryById, setVaultHistoryById] = useState<Record<string, FulcrumHistoryItem[]>>(
    {}
  );
  const [walletUtxos, setWalletUtxos] = useState<FulcrumUtxo[]>([]);
  const [bcmrByCategory, setBcmrByCategory] = useState<BcmrMetadataMap>({});
  const [isSyncingVaults, setIsSyncingVaults] = useState(false);
  const [isLoadingWalletUtxos, setIsLoadingWalletUtxos] = useState(false);

  const vaultsRef = useRef<VaultRecord[]>([]);
  vaultsRef.current = vaults;
  const masterSessionRef = useRef<ActiveSessionMeta | null>(null);
  masterSessionRef.current = masterSession;
  const fulcrumUrlRef = useRef(fulcrumUrl);
  fulcrumUrlRef.current = fulcrumUrl;
  const bcmrRef = useRef<BcmrMetadataMap>({});
  bcmrRef.current = bcmrByCategory;

  const sessionGenRef = useRef(0);
  const skipExternalDisconnectCleanupRef = useRef(false);
  const prevConnectedRef = useRef(connected);
  const lastNetworkRef = useRef<BchNetworkId>(network);
  if (lastNetworkRef.current !== network) {
    lastNetworkRef.current = network;
    sessionGenRef.current += 1;
  }

  /** Full clean sign-out: wipes Web Worker RAM, clears cached vaults/activity, disconnects wallet. */
  const handleSignOut = useCallback(
    async (opts?: { disconnectWallet?: boolean; silent?: boolean }) => {
      const shouldDisconnect = opts?.disconnectWallet ?? true;
      sessionGenRef.current += 1;
      setIsDeriving(false);
      setDeriveProgress(null);
      setMasterSession(null);
      setVaults([]);
      setActiveVaultId(null);
      setVaultUtxosById({});
      setVaultHistoryById({});
      setWalletUtxos([]);
      setActivityEvents([]);
      setSkewWarning(null);
      setPendingSkewUnlock(null);
      setUnlockTargetVault(null);
      setBackupModalOpen(false);
      setBackupPass("");
      setBackupConfirmPass("");
      setActiveTab("deposit");
      setActivitySubTab("history");
      setShowUnlockPanel(true);

      try {
        localStorage.removeItem(PUBLIC_CACHE_KEY);
        localStorage.removeItem(ACTIVITY_LOG_KEY);
      } catch {
        // ignore storage errors
      }

      await getVaultWorker().lockAll();

      if (shouldDisconnect && connected) {
        skipExternalDisconnectCleanupRef.current = true;
        try {
          await disconnect();
        } finally {
          skipExternalDisconnectCleanupRef.current = false;
        }
      }

      if (!opts?.silent) {
        toast.info("Signed out — keys wiped from RAM");
      }
    },
    [connected, disconnect]
  );

  // If the connected wallet disconnects externally (e.g. from Cashonize extension or mobile app),
  // cleanly sign out any wallet-anchored PQ session so stale vaults never linger on screen.
  useEffect(() => {
    const wasConnected = prevConnectedRef.current;
    prevConnectedRef.current = connected;
    if (wasConnected && !connected && !skipExternalDisconnectCleanupRef.current) {
      const hasWalletAnchoredSession =
        masterSessionRef.current?.sourceMode === "wallet-passphrase" ||
        (vaultsRef.current.length > 0 &&
          vaultsRef.current.every((v) => v.sourceMode === "wallet-passphrase"));
      if (hasWalletAnchoredSession) {
        void handleSignOut({ disconnectWallet: false, silent: false });
      } else {
        setWalletUtxos([]);
      }
    }
  }, [connected, handleSignOut]);

  useEffect(() => {
    const prefs = loadBcmrPrefs();
    const savedCustomUrl = prefs.customUrls?.[network];
    const effectiveBcmrUrl =
      typeof savedCustomUrl === "string" && savedCustomUrl.startsWith("https://")
        ? savedCustomUrl
        : BCH_NETWORKS[network].bcmrIndexerUrl;

    setFulcrumUrl(BCH_NETWORKS[network].fulcrumServers[0].url);
    setBcmrEnabled(prefs.enabled);
    setBcmrIndexerUrl(effectiveBcmrUrl);
    setCustomBcmrInput(effectiveBcmrUrl);
    setBcmrPrefsNetwork(network);
    setMasterSession(null);
    setUnlockTargetVault(null);
    setSkewWarning(null);
    setPendingSkewUnlock(null);
    setIsDeriving(false);
    setDeriveProgress(null);
    setBcmrByCategory({});
    setVaultUtxosById({});
    setVaultHistoryById({});
    setWalletUtxos([]);
    setActivityEvents(loadActivityEvents(network));
    void getVaultWorker().lockAll();
  }, [network]);

  useEffect(() => {
    if (bcmrPrefsNetwork !== network || !bcmrEnabled) return;
    const allTokenUtxos: FulcrumUtxo[] = [];
    for (const u of walletUtxos) {
      if (u.token_data) allTokenUtxos.push(u);
    }
    for (const list of Object.values(vaultUtxosById)) {
      for (const u of list) {
        if (u.token_data) allTokenUtxos.push(u);
      }
    }
    if (allTokenUtxos.length === 0) return;

    let cancelled = false;
    void resolveBcmrForUtxos(allTokenUtxos, network, bcmrRef.current, {
      indexerUrl: bcmrIndexerUrl,
    }).then((updates) => {
      if (!cancelled && Object.keys(updates).length > 0) {
        setBcmrByCategory((prev) => mergeBcmrMaps(prev, updates));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [vaultUtxosById, walletUtxos, network, bcmrPrefsNetwork, bcmrEnabled, bcmrIndexerUrl]);

  // Load non-secret public vault cache for active network
  useEffect(() => {
    try {
      const raw = localStorage.getItem(PUBLIC_CACHE_KEY);
      if (!raw) {
        setVaults([]);
        setActiveVaultId(null);
        setShowUnlockPanel(true);
        return;
      }
      const all = JSON.parse(raw) as Array<CachedPublicVault & { version?: string }>;
      const forNet = all
        .filter((v) => v.network === network && v.version === "v2-cashtokens")
        .map((c) => rehydrateCachedPublicVault(c));
      setVaults(forNet);
      setActiveVaultId((prev) =>
        prev && forNet.some((v) => v.id === prev) ? prev : (forNet[0]?.id ?? null)
      );
      setShowUnlockPanel(forNet.length === 0);
    } catch {
      // ignore corrupted cache
    }
  }, [network]);

  const persistPublicVaults = useCallback((nextVaults: VaultRecord[], net: BchNetworkId) => {
    try {
      const raw = localStorage.getItem(PUBLIC_CACHE_KEY);
      const existing: Array<CachedPublicVault & { version?: string }> = raw ? JSON.parse(raw) : [];
      const others = existing.filter((v) => v.network !== net && v.version === "v2-cashtokens");
      localStorage.setItem(
        PUBLIC_CACHE_KEY,
        JSON.stringify([...others, ...nextVaults.map(toCachedPublicVault)])
      );
    } catch {
      // ignore quota errors
    }
  }, []);

  const appendActivityEvent = useCallback(
    (entry: Omit<VaultActivityEvent, "id" | "timestamp" | "network"> & { network?: BchNetworkId }) => {
      const targetNet = entry.network ?? lastNetworkRef.current;
      const ev: VaultActivityEvent = {
        ...entry,
        network: targetNet,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: Date.now(),
      };
      if (targetNet === lastNetworkRef.current) {
        setActivityEvents((prev) => {
          const next = [ev, ...prev].slice(0, MAX_ACTIVITY_EVENTS);
          saveActivityEvents(next, targetNet);
          return next;
        });
      } else {
        const existing = loadActivityEvents(targetNet);
        saveActivityEvents([ev, ...existing].slice(0, MAX_ACTIVITY_EVENTS), targetNet);
      }
    },
    []
  );

  const getTransport = useCallback(() => getFulcrumTransport(fulcrumUrlRef.current), []);

  const syncVaultsChainData = useCallback(async (targetVaults?: VaultRecord[]) => {
    const list = targetVaults ?? vaultsRef.current;
    if (list.length === 0) return;
    const reqNet = lastNetworkRef.current;
    const reqFulcrum = fulcrumUrlRef.current;
    setIsSyncingVaults(true);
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
      if (lastNetworkRef.current !== reqNet || fulcrumUrlRef.current !== reqFulcrum) return;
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
      setVaultUtxosById((prev) => ({ ...prev, ...nextUtxos }));
      setVaultHistoryById((prev) => ({ ...prev, ...nextHist }));
      setWsStatus("connected");
    } catch {
      if (lastNetworkRef.current === reqNet && fulcrumUrlRef.current === reqFulcrum) {
        setWsStatus("error");
      }
    } finally {
      if (lastNetworkRef.current === reqNet && fulcrumUrlRef.current === reqFulcrum) {
        setIsSyncingVaults(false);
      }
    }
  }, []);

  const syncWalletUtxos = useCallback(async () => {
    if (!walletAddress) {
      setWalletUtxos([]);
      return;
    }
    const reqNet = network;
    const reqFulcrum = fulcrumUrlRef.current;
    setIsLoadingWalletUtxos(true);
    try {
      const decoded = decodeAddress(walletAddress, BCH_NETWORKS[reqNet].cashAddrPrefix, true);
      const sh = lockingScriptToElectrumScripthash(decoded.lockingScript);
      const utxos = await fetchScripthashUtxos(sh, getFulcrumTransport(reqFulcrum));
      if (lastNetworkRef.current !== reqNet || fulcrumUrlRef.current !== reqFulcrum) return;
      setWalletUtxos(utxos);
    } catch {
      if (lastNetworkRef.current === reqNet) setWalletUtxos([]);
    } finally {
      if (lastNetworkRef.current === reqNet) setIsLoadingWalletUtxos(false);
    }
  }, [walletAddress, network]);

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

  const mergeVaults = useCallback(
    (incoming: VaultRecord[], selectFirst = false) => {
      const matching = incoming.filter((v) => v.network === network);
      if (matching.length === 0) return;
      setVaults((prev) => {
        const map = new Map<string, VaultRecord>();
        for (const v of prev) {
          if (v.network === network) map.set(v.id, v);
        }
        for (const v of matching) {
          const existing = map.get(v.id);
          map.set(v.id, {
            ...v,
            label: existing?.label && v.index < 0 ? existing.label : v.label,
          });
        }
        const sorted = Array.from(map.values()).sort((a, b) => {
          if (a.index >= 0 && b.index >= 0) return a.index - b.index;
          if (a.index >= 0) return -1;
          if (b.index >= 0) return 1;
          return a.label.localeCompare(b.label);
        });
        persistPublicVaults(sorted, network);
        return sorted;
      });
      if (selectFirst && matching.length > 0) {
        setActiveVaultId(matching[0].id);
      }
    },
    [network, persistPublicVaults]
  );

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
        setDeriveProgress({
          stage: `Scanning vaults #${batch[0].index}–#${batch[batch.length - 1].index}…`,
          fraction: 0.85,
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
            if (sessionGenRef.current === gen) setDeriveProgress(p);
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
      session: ActiveSessionMeta;
      intent: "create" | "open";
      kept: VaultRecord[];
      utxoMap: Record<string, FulcrumUtxo[]>;
      histMap: Record<string, FulcrumHistoryItem[]>;
      selectVaultId?: string;
    }) => {
      const { session, intent, kept, utxoMap, histMap, selectVaultId } = payload;
      setMasterSession(session);
      setVaultUtxosById((prev) => ({ ...prev, ...utxoMap }));
      setVaultHistoryById((prev) => ({ ...prev, ...histMap }));
      mergeVaults(kept, true);
      if (selectVaultId) setActiveVaultId(selectVaultId);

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
      setSkewWarning(null);
      setPendingSkewUnlock(null);
      setUnlockTargetVault(null);
      setShowUnlockPanel(false);
      toast.success(
        intent === "create"
          ? `Created ${primary?.label ?? "PQ Vault"}`
          : `Unlocked ${kept.length} vault(s)`
      );
    },
    [mergeVaults, walletName, appendActivityEvent]
  );

  const evaluateUnlockSkewAndCommit = useCallback(
    async (params: {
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
      const { session, intent, disc } = params;
      const derivedPrimary = disc.kept[0];

      // 1. Targeted unlock (Withdraw tab or Watch-Only Unlock): hard-reject address mismatch
      if (unlockTargetVault) {
        const matchedTarget = disc.kept.find(
          (v) => v.pubkey32Hex === unlockTargetVault.pubkey32Hex
        );
        if (matchedTarget) {
          commitDiscoveredUnlock({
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
        setMasterSession(null);
        const expectedSat = (vaultUtxosById[unlockTargetVault.id] ?? []).reduce(
          (s, u) => s + BigInt(u.value),
          0n
        );
        const markers: string[] = ["Address Skew"];
        if (expectedSat > 0n && disc.totalBalanceSat === 0n) markers.push("Balance Skew");
        if (disc.totalTxCount === 0) markers.push("0 Balance · 0 Txs");

        setPendingSkewUnlock(null);
        setSkewWarning({
          hardReject: true,
          markers,
          title: `Secret does not match ${unlockTargetVault.label}`,
          explanation:
            "That secret derived a different vault address. Keys were not loaded and your vault list was unchanged.",
          derivedLabel: derivedPrimary?.label ?? "PQ Vault #0",
          derivedAddress: derivedPrimary?.tokenCashAddr ?? "",
          derivedBalanceSat: disc.totalBalanceSat.toString(),
          derivedTxCount: disc.totalTxCount,
          expectedVault: {
            label: unlockTargetVault.label,
            address: unlockTargetVault.tokenCashAddr,
            balanceSat: expectedSat.toString(),
          },
        });
        toast.error(`Secret did not match ${unlockTargetVault.label}`);
        return "skew";
      }

      // 2. General "Open Existing": guard against Address Skew & Zero-Balance/History Skew
      if (intent === "open" && derivedPrimary) {
        const cachedOnNet = vaultsRef.current.filter((v) => v.network === session.network);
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
              const s = (vaultUtxosById[c.id] ?? []).reduce((acc, u) => acc + BigInt(u.value), 0n);
              if (!refVault || s > refSat || (s === refSat && c.id === activeVaultId)) {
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

          setPendingSkewUnlock({
            session,
            intent,
            kept: disc.kept,
            utxoMap: disc.utxoMap,
            histMap: disc.histMap,
            selectVaultId: derivedPrimary.id,
          });
          setSkewWarning({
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
          });
          toast.warning("Possible typo detected — check derived address & balance.");
          return "skew";
        }
      }

      commitDiscoveredUnlock({
        session,
        intent,
        kept: disc.kept,
        utxoMap: disc.utxoMap,
        histMap: disc.histMap,
        selectVaultId: derivedPrimary?.id,
      });
      return "committed";
    },
    [unlockTargetVault, vaultUtxosById, activeVaultId, commitDiscoveredUnlock]
  );

  const handleDismissSkewWarning = useCallback(async () => {
    setSkewWarning(null);
    if (pendingSkewUnlock) {
      setPendingSkewUnlock(null);
      await getVaultWorker().lockAll();
      setMasterSession(null);
    }
  }, [pendingSkewUnlock]);

  const handleConfirmSkewUnlock = useCallback(() => {
    if (!pendingSkewUnlock) return;
    commitDiscoveredUnlock(pendingSkewUnlock);
  }, [pendingSkewUnlock, commitDiscoveredUnlock]);

  const handleUnlockWithWallet = async (
    signatureBase64: string,
    passphrase: string,
    intent: "create" | "open"
  ): Promise<"committed" | "skew"> => {
    const gen = sessionGenRef.current;
    const targetNet = network;
    setSkewWarning(null);
    setPendingSkewUnlock(null);
    setIsDeriving(true);
    try {
      const res = await getVaultWorker().unlockFromWallet({
        signatureBase64,
        quantumPassphrase: passphrase,
        network: targetNet,
        version: "v2-cashtokens",
        startIndex: 0,
        count: DISCOVERY_GAP_LIMIT,
        onProgress: (p) => {
          if (sessionGenRef.current === gen) setDeriveProgress(p);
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
      return await evaluateUnlockSkewAndCommit({ session, intent, disc });
    } finally {
      if (sessionGenRef.current === gen) {
        setIsDeriving(false);
        setDeriveProgress(null);
      }
    }
  };

  const handleUnlockWithMnemonic = async (
    mnemonic: string,
    passphrase: string,
    intent: "create" | "open"
  ): Promise<"committed" | "skew"> => {
    const gen = sessionGenRef.current;
    const targetNet = network;
    setSkewWarning(null);
    setPendingSkewUnlock(null);
    setIsDeriving(true);
    try {
      const res = await getVaultWorker().unlockFromMnemonic({
        mnemonic,
        passphrase,
        network: targetNet,
        version: "v2-cashtokens",
        startIndex: 0,
        count: DISCOVERY_GAP_LIMIT,
        onProgress: (p) => {
          if (sessionGenRef.current === gen) setDeriveProgress(p);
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
      return await evaluateUnlockSkewAndCommit({ session, intent, disc });
    } finally {
      if (sessionGenRef.current === gen) {
        setIsDeriving(false);
        setDeriveProgress(null);
      }
    }
  };

  const handleDeriveNextVault = async () => {
    if (!masterSession || masterSession.network !== network) return;
    const gen = sessionGenRef.current;
    setIsDeriving(true);
    try {
      const nextIdx = vaults.reduce((m, v) => (v.index > m ? v.index : m), -1) + 1;
      const derived = await getVaultWorker().deriveBatch({
        network: masterSession.network,
        version: "v2-cashtokens",
        startIndex: nextIdx,
        count: 1,
        onProgress: (p) => {
          if (sessionGenRef.current === gen) setDeriveProgress(p);
        },
      });
      if (sessionGenRef.current !== gen) {
        void getVaultWorker().lockAll();
        return;
      }
      mergeVaults(derived, true);
      if (derived[0]) {
        appendActivityEvent({
          network: masterSession.network,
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
    } finally {
      if (sessionGenRef.current === gen) {
        setIsDeriving(false);
        setDeriveProgress(null);
      }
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
      setPendingWatchVault(rec);
      setUnlockTargetVault(null);
      setNetwork(rec.network);
      return;
    }
    mergeVaults([rec], true);
    setUnlockTargetVault(null);
    setShowUnlockPanel(false);
    void syncVaultsChainData([rec]);
  };

  useEffect(() => {
    if (!pendingWatchVault || pendingWatchVault.network !== network) return;
    if (!BCH_NETWORKS[network].fulcrumServers.some((s) => s.url === fulcrumUrl)) return;
    const target = pendingWatchVault;
    setPendingWatchVault(null);
    mergeVaults([target], true);
    setShowUnlockPanel(false);
    void syncVaultsChainData([target]);
    toast.success(`Loaded ${target.label} on ${BCH_NETWORKS[network].shortName}`);
  }, [pendingWatchVault, network, fulcrumUrl, mergeVaults, syncVaultsChainData]);

  const handleImportSecret = async (params: { seckeyOrSeedHex: string; label?: string }) => {
    const gen = sessionGenRef.current;
    const targetNet = network;
    setIsDeriving(true);
    try {
      const rec = await getVaultWorker().importSecret({
        seckeyOrSeedHex: params.seckeyOrSeedHex,
        network: targetNet,
        version: "v2-cashtokens",
        label: params.label,
        onProgress: (p) => {
          if (sessionGenRef.current === gen) setDeriveProgress(p);
        },
      });
      if (sessionGenRef.current !== gen) {
        void getVaultWorker().lockAll();
        return;
      }
      mergeVaults([rec], true);
      appendActivityEvent({
        network: targetNet,
        vaultId: rec.id,
        kind: "vault_imported",
        title: "Vault Imported",
        detail: `Loaded ${rec.label} signing key into RAM.`,
        badge: "Key Import",
      });
      setUnlockTargetVault(null);
      setShowUnlockPanel(false);
      void syncVaultsChainData([rec]);
    } finally {
      if (sessionGenRef.current === gen) {
        setIsDeriving(false);
        setDeriveProgress(null);
      }
    }
  };

  const handleImportEncryptedBackup = async (params: {
    backup: EncryptedVaultBackupV1;
    backupPassphrase: string;
    labelOverride?: string;
  }) => {
    const gen = sessionGenRef.current;
    const targetNet = network;
    setIsDeriving(true);
    try {
      const rec = await getVaultWorker().importEncryptedBackup({
        backup: params.backup,
        backupPassphrase: params.backupPassphrase,
        expectedNetwork: targetNet,
        labelOverride: params.labelOverride,
        onProgress: (p) => {
          if (sessionGenRef.current === gen) setDeriveProgress(p);
        },
      });
      if (sessionGenRef.current !== gen) {
        void getVaultWorker().lockAll();
        return;
      }
      mergeVaults([rec], true);
      appendActivityEvent({
        network: targetNet,
        vaultId: rec.id,
        kind: "vault_imported",
        title: "Encrypted Backup Restored",
        detail: `Decrypted AES-256-GCM backup for ${rec.label} in RAM.`,
        badge: "Backup",
      });
      setUnlockTargetVault(null);
      setShowUnlockPanel(false);
      void syncVaultsChainData([rec]);
    } finally {
      if (sessionGenRef.current === gen) {
        setIsDeriving(false);
        setDeriveProgress(null);
      }
    }
  };

  const handleExportEncryptedBackup = async () => {
    const active = vaults.find((v) => v.id === activeVaultId) ?? vaults[0];
    if (!active) return;
    if (backupPass.trim().length < 8) {
      toast.error("Backup passphrase must be at least 8 characters");
      return;
    }
    if (backupPass !== backupConfirmPass) {
      toast.error("Passphrases do not match");
      return;
    }
    try {
      setExportingBackup(true);
      const encrypted = await getVaultWorker().exportEncryptedBackup({
        vaultId: active.id,
        backupPassphrase: backupPass,
      });
      const blob = new Blob([JSON.stringify(encrypted, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sphincs-vault-backup-${active.pubkey32Hex.slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setBackupPass("");
      setBackupConfirmPass("");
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
    setTimeout(() => {
      void syncVaultsChainData();
      void syncWalletUtxos();
    }, 1500);
    return txid;
  };

  const handleCoSignFeeSponsor = async (req: SignTransactionOptions): Promise<string> => {
    const res = await signTransaction(req);
    setTimeout(() => {
      void syncVaultsChainData();
      void syncWalletUtxos();
    }, 1500);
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
      setBcmrByCategory({});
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

  const activeVault = useMemo(
    () => vaults.find((v) => v.id === activeVaultId) ?? vaults[0] ?? null,
    [vaults, activeVaultId]
  );

  const activeUtxos = activeVault ? (vaultUtxosById[activeVault.id] ?? []) : [];
  const activeHistory = activeVault ? (vaultHistoryById[activeVault.id] ?? []) : [];
  const activeBchSat = activeUtxos.reduce((s, u) => s + BigInt(u.value), 0n);

  const activeEvents = useMemo(
    () => (activeVault ? activityEvents.filter((e) => e.vaultId === activeVault.id) : []),
    [activityEvents, activeVault]
  );

  const activeHistoryByTxid = useMemo(() => {
    const map = new Map<string, FulcrumHistoryItem>();
    for (const h of activeHistory) map.set(h.tx_hash, h);
    return map;
  }, [activeHistory]);

  const activeUtxosByTxid = useMemo(() => {
    const map = new Map<string, FulcrumUtxo[]>();
    for (const u of activeUtxos) {
      const list = map.get(u.tx_hash) ?? [];
      list.push(u);
      map.set(u.tx_hash, list);
    }
    return map;
  }, [activeUtxos]);

  const unmatchedOnChainHistory = useMemo(() => {
    const knownTxids = new Set(activeEvents.map((e) => e.txid).filter(Boolean));
    return activeHistory.filter((h) => !knownTxids.has(h.tx_hash));
  }, [activeEvents, activeHistory]);

  const activeTokenHoldings = useMemo(() => {
    const map = new Map<
      string,
      { category: string; totalFt: bigint; nftCount: number; firstCommitment?: string }
    >();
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

  const isCustomFulcrum = !netCfg.fulcrumServers.some((s) => s.url === fulcrumUrl);

  return (
    <div className="relative flex min-h-screen flex-col bg-[#070B14] text-[#D3DDF0]">
      <AmbientVaultBackdrop />

      {/* Clean Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#070B14]/88 backdrop-blur-xl">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2.5">
              <BrandMark size={34} variant="full" animated className="shrink-0" />
              <span className="font-display text-lg font-bold tracking-tight text-white">
                SphincsVault
              </span>
            </div>
            <Link
              href="/docs"
              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-medium text-[#9EB0CE] transition hover:bg-white/5 hover:text-white"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Docs
            </Link>
          </div>

          <div className="flex items-center gap-2">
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
                  onClick={() => {
                    setPendingWatchVault(null);
                    setNetwork(net);
                  }}
                  className={`rounded-lg px-2.5 py-1.5 font-medium transition disabled:opacity-50 ${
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
              onClick={() => {
                setCustomServerInput(fulcrumUrl);
                setCustomBcmrInput(bcmrIndexerUrl);
                setSettingsOpen((v) => !v);
              }}
              title="Node settings"
              aria-label="Node settings"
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

            {/* Wallet Connection / Clean Sign Out */}
            {connected && walletAddress ? (
              <div className="flex items-center gap-1.5 rounded-xl border border-[#12C87E]/40 bg-[#12C87E]/10 px-3 py-1.5 text-xs">
                <span className="font-medium text-[#24DDA2]">
                  {walletName || (connectorKind === "injected" ? "Wallet" : "WC2")}
                </span>
                <span className="hidden font-mono text-white sm:inline">
                  {truncateMiddle(walletAddress, 8, 5)}
                </span>
                <button
                  type="button"
                  onClick={() => void handleSignOut({ disconnectWallet: true })}
                  title="Disconnect & sign out"
                  aria-label="Disconnect and sign out"
                  className="rounded p-0.5 text-[#9EB0CE] hover:text-white"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConnectModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#12C87E] px-3.5 py-2 text-xs font-semibold text-[#070B14] transition hover:bg-[#24DDA2]"
              >
                <Wallet className="h-3.5 w-3.5" />
                Connect
              </button>
            )}
          </div>
        </div>

        {/* Settings Drawer */}
        {settingsOpen && (
          <div className="border-t border-white/10 bg-[#0A101D] px-4 py-4 sm:px-6">
            <div className="mx-auto max-w-4xl space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="w-24 shrink-0 text-xs font-medium text-[#9EB0CE]">Fulcrum</span>
                <select
                  value={isCustomFulcrum ? "__custom__" : fulcrumUrl}
                  onChange={(e) => {
                    if (e.target.value !== "__custom__") {
                      setFulcrumUrl(e.target.value);
                      setCustomServerInput(e.target.value);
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
                  onChange={(e) => setCustomServerInput(e.target.value)}
                  placeholder="wss://your-fulcrum:50004"
                  className="min-w-[220px] flex-1 rounded-xl border border-white/15 bg-[#070B14] px-3 py-2 font-mono text-xs text-white focus:border-[#24DDA2] focus:outline-none"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="flex w-24 shrink-0 cursor-pointer items-center gap-2 text-xs font-medium text-[#9EB0CE]">
                  <input
                    type="checkbox"
                    checked={bcmrEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setBcmrEnabled(next);
                      if (!next) setBcmrByCategory({});
                      saveBcmrPrefs({ ...loadBcmrPrefs(), enabled: next });
                    }}
                    className="h-3.5 w-3.5 accent-[#12C87E]"
                  />
                  BCMR
                </label>
                <input
                  type="text"
                  disabled={!bcmrEnabled}
                  value={customBcmrInput}
                  onChange={(e) => setCustomBcmrInput(e.target.value)}
                  placeholder="https://bcmr.paytaca.com/api"
                  className="min-w-[220px] flex-1 rounded-xl border border-white/15 bg-[#070B14] px-3 py-2 font-mono text-xs text-white focus:border-[#24DDA2] focus:outline-none disabled:opacity-45"
                />
                <button
                  type="button"
                  onClick={handleApplyCustomServer}
                  className="rounded-xl bg-[#12C87E] px-3.5 py-2 text-xs font-semibold text-[#070B14] hover:bg-[#24DDA2]"
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="rounded-xl border border-white/15 px-3 py-2 text-xs text-[#9EB0CE] hover:text-white"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Main Single-Column Workspace */}
      <main className="relative z-10 mx-auto w-full max-w-3xl flex-1 space-y-5 px-4 py-7 sm:px-6">
        {connected && walletNetworkMismatch && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-500/45 bg-red-500/10 px-4 py-3 text-sm text-red-100">
            <span>
              Connected wallet is on the wrong network (expected <strong>{netCfg.name}</strong>).
            </span>
            <button
              type="button"
              onClick={async () => {
                skipExternalDisconnectCleanupRef.current = true;
                try {
                  await disconnect();
                } finally {
                  skipExternalDisconnectCleanupRef.current = false;
                }
                setConnectModalOpen(true);
              }}
              className="rounded-lg bg-red-500/25 px-3 py-1 text-xs font-semibold text-red-100 hover:bg-red-500/35"
            >
              Reconnect
            </button>
          </div>
        )}

        {showUnlockPanel || vaults.length === 0 ? (
          <div className="mx-auto max-w-xl py-2">
            <VaultUnlockPanel
              isBusy={isDeriving}
              progress={deriveProgress}
              canClose={vaults.length > 0}
              unlockOnlyTarget={unlockTargetVault}
              skewWarning={skewWarning}
              onDismissSkewWarning={() => void handleDismissSkewWarning()}
              onConfirmSkewUnlock={handleConfirmSkewUnlock}
              onClose={() => {
                void handleDismissSkewWarning();
                setUnlockTargetVault(null);
                setShowUnlockPanel(false);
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
              {/* Clean Vault Hero Card */}
              <div className="glass-card rounded-2xl p-6">
                {/* Row 1: Vault Name / Switcher + Clear Actions */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {vaults.length > 1 ? (
                      <select
                        value={activeVault.id}
                        onChange={(e) => setActiveVaultId(e.target.value)}
                        aria-label="Select vault"
                        className="rounded-xl border border-white/15 bg-[#0A101D] px-3 py-1.5 text-sm font-semibold text-white focus:border-[#24DDA2] focus:outline-none"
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
                      <h1 className="font-display text-lg font-bold text-white">
                        {activeVault.label}
                      </h1>
                    )}

                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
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
                    {masterSession && (
                      <button
                        type="button"
                        disabled={isDeriving}
                        onClick={() => void handleDeriveNextVault()}
                        className="inline-flex items-center gap-1 rounded-xl border border-white/12 bg-[#0A101D] px-2.5 py-1.5 text-xs font-medium text-[#24DDA2] hover:border-[#24DDA2]/50 disabled:opacity-50"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Add Vault
                      </button>
                    )}

                    {activeVault.hasSecret ? (
                      <button
                        type="button"
                        onClick={() => {
                          setBackupPass("");
                          setBackupConfirmPass("");
                          setBackupModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#0A101D] px-2.5 py-1.5 text-xs font-medium text-[#D3DDF0] hover:text-white"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Backup
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setUnlockTargetVault(activeVault);
                          setShowUnlockPanel(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#12C87E]/18 px-3 py-1.5 text-xs font-semibold text-[#24DDA2] hover:bg-[#12C87E]/28"
                      >
                        <Unlock className="h-3.5 w-3.5" />
                        Unlock
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void handleSignOut({ disconnectWallet: true })}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#0A101D] px-2.5 py-1.5 text-xs font-medium text-[#9EB0CE] hover:border-white/25 hover:text-white"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Sign Out
                    </button>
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
                      onClick={() => void syncVaultsChainData()}
                      title="Refresh balance"
                      aria-label="Refresh balance"
                      className="rounded-lg p-1.5 text-[#9EB0CE] hover:bg-white/5 hover:text-white"
                    >
                      <RefreshCw className={`h-4 w-4 ${isSyncingVaults ? "animate-spin" : ""}`} />
                    </button>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#9EB0CE]">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(activeVault.tokenCashAddr);
                        setCopiedActiveAddr(true);
                        toast.success("Vault address copied");
                        setTimeout(() => setCopiedActiveAddr(false), 1500);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A101D] px-2.5 py-1 font-mono text-[#D3DDF0] hover:text-white"
                    >
                      {truncateMiddle(activeVault.tokenCashAddr, 18, 10)}
                      {copiedActiveAddr ? (
                        <Check className="h-3.5 w-3.5 text-[#24DDA2]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5 text-[#9EB0CE]" />
                      )}
                    </button>
                    <a
                      href={explorerAddressUrl(network, activeVault.cashAddr)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 hover:text-[#24DDA2]"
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
                            <span className="tabular-nums font-mono text-[#24DDA2]">
                              {disp.formatted}
                            </span>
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
                        onClick={() => setActiveTab(t.id)}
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

              {/* Active Tab Content */}
              {activeTab === "deposit" && (
                <DepositTab
                  vault={activeVault}
                  walletUtxos={walletUtxos}
                  bcmrByCategory={bcmrByCategory}
                  isLoadingWalletUtxos={isLoadingWalletUtxos}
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
                    setTimeout(() => {
                      void syncVaultsChainData();
                      void syncWalletUtxos();
                    }, 1500);
                  }}
                />
              )}

              {activeTab === "withdraw" && (
                <WithdrawTab
                  vault={activeVault}
                  vaultUtxos={activeUtxos}
                  walletUtxos={walletUtxos}
                  bcmrByCategory={bcmrByCategory}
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
                  onRequestUnlock={() => {
                    setUnlockTargetVault(activeVault);
                    setShowUnlockPanel(true);
                  }}
                />
              )}

              {activeTab === "activity" && (
                <div className="glass-card rounded-2xl p-6">
                  <div className="mb-4 inline-flex rounded-xl border border-white/12 bg-[#0A101D] p-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setActivitySubTab("history")}
                      className={`rounded-lg px-3 py-1.5 font-semibold ${
                        activitySubTab === "history"
                          ? "bg-[#12C87E]/18 text-[#24DDA2]"
                          : "text-[#9EB0CE] hover:text-white"
                      }`}
                    >
                      History ({activeEvents.length + unmatchedOnChainHistory.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivitySubTab("coins")}
                      className={`rounded-lg px-3 py-1.5 font-semibold ${
                        activitySubTab === "coins"
                          ? "bg-[#12C87E]/18 text-[#24DDA2]"
                          : "text-[#9EB0CE] hover:text-white"
                      }`}
                    >
                      Coins ({activeUtxos.length})
                    </button>
                  </div>

                  {activitySubTab === "history" ? (
                    activeEvents.length === 0 && unmatchedOnChainHistory.length === 0 ? (
                      <p className="text-sm text-[#9EB0CE]">
                        No activity yet for {activeVault.label}. Deposits, withdrawals, and vault
                        actions will appear here.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {activeEvents.map((ev) => {
                          const onChain = ev.txid ? activeHistoryByTxid.get(ev.txid) : undefined;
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
                                    <span className="text-sm font-semibold text-white">
                                      {ev.title}
                                    </span>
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
                                <p className="mt-1 text-xs leading-relaxed text-[#9EB0CE]">
                                  {ev.detail}
                                </p>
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
                          const utxosForTx = activeUtxosByTxid.get(h.tx_hash) ?? [];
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
                                  isDeposit
                                    ? "bg-[#12C87E]/15 text-[#24DDA2]"
                                    : "bg-white/8 text-[#9EB0CE]"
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
                                      {h.height > 0
                                        ? `Block #${h.height.toLocaleString()}`
                                        : "Pending"}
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
                  ) : activeUtxos.length === 0 ? (
                    <p className="text-sm text-[#9EB0CE]">No funds in this vault yet.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {activeUtxos.map((u) => {
                        const td = u.token_data;
                        const ascii = td?.nft?.commitment
                          ? hexToAsciiPreview(td.nft.commitment)
                          : null;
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
              )}
            </>
          )
        )}
      </main>

      {/* Clean Footer */}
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

      {/* AES-256-GCM Encrypted Backup Modal */}
      {backupModalOpen && activeVault && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => setBackupModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/15 bg-[#11192B] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-display flex items-center gap-2 text-lg font-semibold text-white">
                <Lock className="h-5 w-5 text-[#24DDA2]" />
                Encrypted Backup
              </h3>
              <button
                type="button"
                onClick={() => setBackupModalOpen(false)}
                className="rounded-lg p-1.5 text-[#9EB0CE] hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mb-4 text-sm text-[#9EB0CE]">
              Choose a passphrase to encrypt <strong className="text-white">{activeVault.label}</strong>{" "}
              before saving it to your device.
            </p>
            <div className="space-y-3">
              <input
                type="text"
                value={backupPass}
                onChange={(e) => setBackupPass(e.target.value)}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-1p-ignore="true"
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                placeholder="Backup passphrase (min 8 chars)"
                className="secret-masked w-full rounded-xl border border-white/15 bg-[#070B14] px-4 py-3 font-mono text-sm text-white focus:border-[#24DDA2] focus:outline-none"
              />
              <input
                type="text"
                value={backupConfirmPass}
                onChange={(e) => setBackupConfirmPass(e.target.value)}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-1p-ignore="true"
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                placeholder="Confirm passphrase"
                className="secret-masked w-full rounded-xl border border-white/15 bg-[#070B14] px-4 py-3 font-mono text-sm text-white focus:border-[#24DDA2] focus:outline-none"
              />
              <button
                type="button"
                disabled={exportingBackup}
                onClick={() => void handleExportEncryptedBackup()}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#12C87E] px-4 py-3 text-sm font-semibold text-[#070B14] hover:bg-[#24DDA2] disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                {exportingBackup ? "Encrypting…" : "Download Encrypted Backup"}
              </button>
            </div>
          </div>
        </div>
      )}

      <WalletConnectModal open={connectModalOpen} onClose={() => setConnectModalOpen(false)} />
    </div>
  );
}
