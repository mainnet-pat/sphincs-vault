"use client";

import React, { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  PlusCircle,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import { useWallet } from "@/contexts/WalletContext";
import {
  type EncryptedVaultBackupV1,
  QUANTUM_SAFE_MIN_BITS,
  type VaultRecord,
  buildWalletAnchorMessage,
  createWatchOnlyVault,
  estimatePassphraseBits,
  inspectBip39Words,
} from "@/lib/vault/public";
import { getVaultWorker } from "@/lib/vault/worker-client";
import { BCH_NETWORKS, MAINNET_PROOFS } from "@/lib/network/config";
import { formatSatsToBch, truncateMiddle } from "@/lib/format";

export interface UnlockSkewWarning {
  /** True when unlocking a specific target vault (e.g. from Withdraw tab) and derived address mismatched. */
  hardReject: boolean;
  /** Distinct human-readable skew markers, e.g. ["Address Skew", "Balance Skew", "0 Balance · 0 Txs"]. */
  markers: string[];
  title: string;
  explanation: string;
  derivedLabel: string;
  derivedAddress: string;
  derivedBalanceSat: string;
  derivedTxCount: number;
  expectedVault?: {
    label: string;
    address: string;
    balanceSat: string;
  };
}

function replaceWordAtPosition(text: string, oneBasedIdx: number, replacement: string): string {
  const words = text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (oneBasedIdx < 1 || oneBasedIdx > words.length) return text;
  words[oneBasedIdx - 1] = replacement;
  return words.join(" ");
}

type PrimaryIntent = "create" | "open" | "import";
type DerivationMethod = "wallet-passphrase" | "pq-mnemonic";

export function VaultUnlockPanel({
  isBusy,
  progress,
  canClose = false,
  unlockOnlyTarget = null,
  skewWarning = null,
  onDismissSkewWarning,
  onConfirmSkewUnlock,
  onClose,
  onOpenConnectModal,
  onUnlockWithWallet,
  onUnlockWithMnemonic,
  onAddWatchVault,
  onImportSecret,
  onImportEncryptedBackup,
}: {
  isBusy: boolean;
  progress: { stage: string; fraction: number } | null;
  canClose?: boolean;
  unlockOnlyTarget?: VaultRecord | null;
  skewWarning?: UnlockSkewWarning | null;
  onDismissSkewWarning?: () => void;
  onConfirmSkewUnlock?: () => void;
  onClose?: () => void;
  onOpenConnectModal: () => void;
  onUnlockWithWallet: (
    signatureBase64: string,
    passphrase: string,
    intent: "create" | "open"
  ) => Promise<"committed" | "skew">;
  onUnlockWithMnemonic: (
    mnemonic: string,
    passphrase: string,
    intent: "create" | "open"
  ) => Promise<"committed" | "skew">;
  onAddWatchVault: (vault: VaultRecord) => void;
  onImportSecret: (params: {
    seckeyOrSeedHex: string;
    label?: string;
  }) => Promise<void>;
  onImportEncryptedBackup: (params: {
    backup: EncryptedVaultBackupV1;
    backupPassphrase: string;
    labelOverride?: string;
  }) => Promise<void>;
}) {
  const { connected, address, walletName, network, signMessage } = useWallet();
  const netCfg = BCH_NETWORKS[network];
  const isUnlockOnly = Boolean(unlockOnlyTarget);
  const [intent, setIntent] = useState<PrimaryIntent>(
    isUnlockOnly || canClose ? "open" : "create"
  );
  const [method, setMethod] = useState<DerivationMethod>(
    unlockOnlyTarget?.sourceMode === "pq-mnemonic" ? "pq-mnemonic" : "wallet-passphrase"
  );

  // Method 1 (Default): Wallet-Anchored + Quantum Passphrase
  const [quantumPass, setQuantumPass] = useState("");
  const [showPass, setShowPass] = useState(true);
  const [allowWeakPass, setAllowWeakPass] = useState(false);
  const [allowCustomNonBip39, setAllowCustomNonBip39] = useState(false);
  const [confirmedSavedPass, setConfirmedSavedPass] = useState(false);

  // Method 2: Standalone Dedicated PQ Seed (zero wallet connection)
  const [mnemonic, setMnemonic] = useState("");
  const [mnemonicPass, setMnemonicPass] = useState("");
  const [showMnemonicPass, setShowMnemonicPass] = useState(false);
  const [copiedMnemonic, setCopiedMnemonic] = useState(false);
  const [isGeneratingMnemonic, setIsGeneratingMnemonic] = useState(false);
  const [confirmedSavedSeed, setConfirmedSavedSeed] = useState(false);

  // Intent 3: Watch / Import
  const [importInput, setImportInput] = useState("");
  const [importLabel, setImportLabel] = useState("");
  const [backupDecryptPass, setBackupDecryptPass] = useState("");
  const [error, setError] = useState<string | null>(null);

  // Warm up the isolated Web Worker + libauth WASM in the background so generation/unlock is instant.
  useEffect(() => {
    void getVaultWorker().warmup().catch(() => undefined);
  }, []);

  // When unlocking a specific vault (e.g. from the Withdraw tab), lock intent to "open"
  // and pre-select the vault's derivation method.
  useEffect(() => {
    if (unlockOnlyTarget) {
      setIntent("open");
      if (unlockOnlyTarget.sourceMode === "pq-mnemonic") {
        setMethod("pq-mnemonic");
      } else if (unlockOnlyTarget.sourceMode === "wallet-passphrase") {
        setMethod("wallet-passphrase");
      }
      setError(null);
    }
  }, [unlockOnlyTarget]);

  const effectiveIntent: PrimaryIntent = isUnlockOnly ? "open" : intent;
  const isCreating = effectiveIntent === "create";
  const hasTypedPass = quantumPass.trim().length > 0;
  const hasTypedMnemonic = mnemonic.trim().length > 0;
  const passStrength = estimatePassphraseBits(quantumPass);
  const isPassBelowPq = passStrength.bits < QUANTUM_SAFE_MIN_BITS;

  const passWordCheck = useMemo(() => inspectBip39Words(quantumPass), [quantumPass]);
  const mnemonicWordCheck = useMemo(() => inspectBip39Words(mnemonic), [mnemonic]);

  // Flag potential typos when a Quantum Passphrase looks like a BIP-39 word list
  // (unknown words, wrong word count like 11/13, or invalid BIP-39 SHA-256 checksum).
  const passHasBip39Typo =
    passWordCheck.looksLikeBip39 &&
    (passWordCheck.invalidWords.length > 0 ||
      !passWordCheck.validWordCount ||
      passWordCheck.checksumValid === false);

  const mnemonicHasTypo =
    hasTypedMnemonic &&
    (mnemonicWordCheck.invalidWords.length > 0 ||
      !mnemonicWordCheck.validWordCount ||
      mnemonicWordCheck.checksumValid === false);

  const isEncryptedBackupJson = (() => {
    const t = importInput.trim();
    if (!t.startsWith("{")) return false;
    try {
      const p = JSON.parse(t) as { format?: string };
      return p.format === "bch-sphincs-vault-encrypted-backup-v1";
    } catch {
      return false;
    }
  })();

  const clearSensitiveInputs = () => {
    setQuantumPass("");
    setMnemonic("");
    setMnemonicPass("");
    setShowMnemonicPass(false);
    setImportInput("");
    setBackupDecryptPass("");
    setShowPass(true);
    setAllowWeakPass(false);
    setAllowCustomNonBip39(false);
    setConfirmedSavedPass(false);
    setConfirmedSavedSeed(false);
  };

  const switchIntent = (next: PrimaryIntent) => {
    setIntent(next);
    setError(null);
    setConfirmedSavedPass(false);
    setConfirmedSavedSeed(false);
  };

  const handleWalletUnlock = async () => {
    setError(null);
    if (!connected) {
      onOpenConnectModal();
      return;
    }
    const trimmedPass = quantumPass.trim();
    if (!trimmedPass) {
      setError(
        isCreating
          ? "Generate a 12-word Quantum Passphrase or enter a strong passphrase for your new vault."
          : "Enter the Quantum Passphrase you saved when creating your vault."
      );
      return;
    }
    if (passHasBip39Typo && !allowCustomNonBip39) {
      if (passWordCheck.invalidWords.length > 0) {
        const first = passWordCheck.invalidWords[0];
        const hint =
          first.suggestions.length > 0 ? ` (did you mean "${first.suggestions[0]}"?)` : "";
        setError(
          `Word #${first.index} "${first.word}" is not in the BIP-39 English word list${hint}. Fix the typo or check the custom passphrase override.`
        );
      } else if (!passWordCheck.validWordCount) {
        setError(
          `${passWordCheck.wordCount} words entered — generated BIP-39 phrases have 12 (or 24) words. Check for a missing/extra word or check the custom passphrase override.`
        );
      } else {
        setError(
          "BIP-39 checksum failed — two words may be swapped or one word mistyped as another valid word. Double-check your phrase or check the custom passphrase override."
        );
      }
      return;
    }
    if (isPassBelowPq && !allowWeakPass) {
      setError(
        `Passphrase is ~${passStrength.bits} bits (below ${QUANTUM_SAFE_MIN_BITS}-bit PQ target). Generate a 12-word passphrase or check the testing override.`
      );
      return;
    }
    if (isCreating && !confirmedSavedPass) {
      setError(
        "Save your Quantum Passphrase locally/offline and check the confirmation box first — the browser stores nothing and recovery is impossible without it."
      );
      return;
    }

    try {
      const msg = buildWalletAnchorMessage(network);
      toast.info("Approve signature 1/2 in your BCH wallet…");
      const sig1 = await signMessage({
        message: msg,
        userPrompt: "Sign private off-chain anchor (1/2) to derive your SphincsVault",
      });
      toast.info("Approve signature 2/2 to verify signature determinism…");
      const sig2 = await signMessage({
        message: msg,
        userPrompt: "Confirm deterministic off-chain anchor (2/2)",
      });
      if (sig1.trim() !== sig2.trim()) {
        throw new Error(
          "Your wallet returned non-deterministic signatures. Please use the Standalone PQ Seed method instead."
        );
      }

      const outcome = await onUnlockWithWallet(sig1, trimmedPass, isCreating ? "create" : "open");
      if (outcome === "committed") {
        clearSensitiveInputs();
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to unlock vaults";
      setError(msg);
      toast.error(msg);
    }
  };

  const handleMnemonicUnlock = async () => {
    setError(null);
    const trimmed = mnemonic.trim();
    if (!trimmed) {
      setError(
        isCreating
          ? "Generate a new 12-word PQ seed first."
          : "Enter your saved 12-word SphincsVault PQ seed."
      );
      return;
    }
    if (mnemonicWordCheck.invalidWords.length > 0) {
      const first = mnemonicWordCheck.invalidWords[0];
      const hint =
        first.suggestions.length > 0 ? ` (did you mean "${first.suggestions[0]}"?)` : "";
      setError(
        `Word #${first.index} "${first.word}" is not in the BIP-39 English word list${hint}.`
      );
      return;
    }
    if (!mnemonicWordCheck.validWordCount) {
      setError(
        `${mnemonicWordCheck.wordCount} words entered — a valid BIP-39 PQ seed must have 12 (or 24) words.`
      );
      return;
    }
    if (mnemonicWordCheck.checksumValid === false) {
      setError(
        "BIP-39 checksum failed — all words are in the English list, but a word is wrong or two words are swapped."
      );
      return;
    }
    if (isCreating && !confirmedSavedSeed) {
      setError(
        "Save your 12-word PQ seed locally/offline and check the confirmation box first — the browser does not store anything and there is no recovery possible without it."
      );
      return;
    }
    try {
      const validation = await getVaultWorker().validateMnemonic(trimmed);
      if (!validation.valid) {
        setError(validation.error || "Enter a valid 12-word (or 24-word) BIP-39 PQ seed.");
        return;
      }
      const outcome = await onUnlockWithMnemonic(trimmed, mnemonicPass, isCreating ? "create" : "open");
      if (outcome === "committed") {
        clearSensitiveInputs();
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to unlock vault";
      setError(msg);
      toast.error(msg);
    }
  };

  const handleImport = async () => {
    setError(null);
    const trimmed = importInput.trim();
    if (!trimmed) {
      setError("Paste a 32-byte public key, 48-byte seed, 64-byte secret key, or backup JSON.");
      return;
    }
    try {
      if (trimmed.startsWith("{")) {
        const parsed = JSON.parse(trimmed) as Partial<EncryptedVaultBackupV1> & {
          slhdsa?: { seckey_hex?: string; seed_hex?: string; pubkey32_hex?: string };
          seckeyHex?: string;
          seed48Hex?: string;
          pubkey32Hex?: string;
          label?: string;
          version?: string;
        };

        if (parsed.version && parsed.version !== "v2-cashtokens") {
          throw new Error("Legacy v1 vaults are no longer supported.");
        }

        if (parsed.format === "bch-sphincs-vault-encrypted-backup-v1") {
          if (!backupDecryptPass) {
            setError("Enter the backup passphrase to decrypt this file.");
            return;
          }
          await onImportEncryptedBackup({
            backup: parsed as EncryptedVaultBackupV1,
            backupPassphrase: backupDecryptPass,
            labelOverride: importLabel.trim() || undefined,
          });
          clearSensitiveInputs();
          toast.success("Decrypted and unlocked vault in Web Worker");
          return;
        }

        const secret =
          parsed.seckeyHex ||
          parsed.seed48Hex ||
          parsed.slhdsa?.seckey_hex ||
          parsed.slhdsa?.seed_hex;
        const pub = parsed.pubkey32Hex || parsed.slhdsa?.pubkey32_hex;
        if (secret) {
          await onImportSecret({
            seckeyOrSeedHex: secret,
            label: importLabel.trim() || parsed.label || "Imported Vault",
          });
          clearSensitiveInputs();
          toast.success("Imported vault into isolated Web Worker");
          return;
        }
        if (pub) {
          const rec = createWatchOnlyVault({
            pubkey32Hex: pub,
            network,
            label: importLabel.trim() || parsed.label || "Watch Vault",
          });
          onAddWatchVault(rec);
          clearSensitiveInputs();
          toast.success(`Added watch-only vault ${rec.label}`);
          return;
        }
        throw new Error(
          "JSON does not contain an encrypted backup, secret key, seed, or public key."
        );
      }

      const hexClean = trimmed.replace(/^0x/i, "");
      if (hexClean.length === 64 || hexClean.length === 66) {
        const rec = createWatchOnlyVault({
          pubkey32Hex: hexClean,
          network,
          label: importLabel.trim() || undefined,
        });
        onAddWatchVault(rec);
        clearSensitiveInputs();
        toast.success(`Watching ${rec.label}`);
      } else if (hexClean.length === 96 || hexClean.length === 128) {
        await onImportSecret({
          seckeyOrSeedHex: hexClean,
          label: importLabel.trim() || undefined,
        });
        clearSensitiveInputs();
        toast.success("Imported vault into isolated Web Worker");
      } else {
        throw new Error(
          "Expected 64 hex (pubkey), 96 hex (seed), 128 hex (seckey), or backup JSON."
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Invalid import input");
    }
  };

  const loadMainnetProof = () => {
    const proof = MAINNET_PROOFS.v2CashTokens;
    const rec = createWatchOnlyVault({
      pubkey32Hex: proof.pubkey32Hex,
      network: "mainnet",
      label: proof.label,
    });
    onAddWatchVault(rec);
    if (network === "mainnet") {
      toast.success("Loaded live BCH Mainnet proof");
    }
  };

  return (
    <div className="glass-card rounded-2xl p-6 sm:p-7">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">
            {unlockOnlyTarget ? `Unlock ${unlockOnlyTarget.label}` : "Quantum-Safe BCH Vaults"}
          </h1>
          <p className="mt-1 text-sm text-[#9EB0CE]">
            {unlockOnlyTarget
              ? "Re-enter your secret to load SLH-DSA-128s signing keys into RAM and continue your withdrawal."
              : "No accounts, no browser storage — vaults are derived deterministically in RAM from your secret."}
          </p>
        </div>
        {canClose && onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close unlock panel"
            className="rounded-lg p-1.5 text-[#9EB0CE] hover:bg-white/5 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Skew Guard Interstitial: Address Skew / Balance Skew / Zero-History Detection */}
      {skewWarning ? (
        <div className="space-y-4">
          <div
            className={`rounded-xl border p-4 ${
              skewWarning.hardReject
                ? "border-red-400/50 bg-red-500/12"
                : "border-amber-400/50 bg-amber-500/12"
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <ShieldAlert
                className={`h-5 w-5 shrink-0 ${
                  skewWarning.hardReject ? "text-red-300" : "text-amber-300"
                }`}
              />
              <h2 className="text-base font-semibold text-white">{skewWarning.title}</h2>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {skewWarning.markers.map((marker) => (
                <span
                  key={marker}
                  className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                    skewWarning.hardReject
                      ? "bg-red-500/25 text-red-100"
                      : "bg-amber-500/25 text-amber-100"
                  }`}
                >
                  {marker}
                </span>
              ))}
            </div>

            <p className="mt-2.5 text-xs leading-relaxed text-[#D3DDF0]">
              {skewWarning.explanation}
            </p>
          </div>

          {/* Expected vs Derived Address & Balance Comparison */}
          <div className="space-y-2.5 rounded-xl border border-white/12 bg-[#0A101D] p-4 text-xs">
            {skewWarning.expectedVault && (
              <div className="rounded-lg border border-[#24DDA2]/30 bg-[#12C87E]/8 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#24DDA2]">
                    Expected Vault ({skewWarning.expectedVault.label})
                  </span>
                  <span className="tabular-nums font-mono font-semibold text-white">
                    {formatSatsToBch(BigInt(skewWarning.expectedVault.balanceSat), netCfg.ticker)}
                  </span>
                </div>
                <div className="mt-1 break-all font-mono text-[11px] text-[#D3DDF0]">
                  {skewWarning.expectedVault.address}
                </div>
              </div>
            )}

            <div className="rounded-lg border border-white/10 bg-[#070B14] p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-amber-200">
                  Derived from Entered Secret ({skewWarning.derivedLabel})
                </span>
                <span className="tabular-nums font-mono font-semibold text-[#9EB0CE]">
                  {formatSatsToBch(BigInt(skewWarning.derivedBalanceSat), netCfg.ticker)} ·{" "}
                  {skewWarning.derivedTxCount} tx{skewWarning.derivedTxCount === 1 ? "" : "s"}
                </span>
              </div>
              <div className="mt-1 break-all font-mono text-[11px] text-[#9EB0CE]">
                {skewWarning.derivedAddress}
              </div>
            </div>
          </div>

          <ul className="space-y-1 pl-4 text-xs text-[#9EB0CE] list-disc">
            <li>Check for a mistyped word, swapped word order, capitalization, or extra spaces.</li>
            <li>
              Confirm you picked the same method used during creation (
              <strong className="text-white">Wallet + Passphrase</strong> vs{" "}
              <strong className="text-white">Standalone PQ Seed</strong>).
            </li>
            <li>
              Confirm the same BCH wallet address and network (
              <strong className="text-white">{netCfg.name}</strong>) are active.
            </li>
          </ul>

          <div className="flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={() => onDismissSkewWarning?.()}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#12C87E] px-4 py-3 text-sm font-semibold text-[#070B14] transition hover:bg-[#24DDA2]"
            >
              <ArrowLeft className="h-4 w-4" />
              Go Back &amp; Fix Secret
            </button>

            {!skewWarning.hardReject && onConfirmSkewUnlock && (
              <button
                type="button"
                onClick={() => {
                  onConfirmSkewUnlock();
                  clearSensitiveInputs();
                }}
                className="rounded-xl border border-white/15 bg-[#0A101D] px-4 py-3 text-sm font-medium text-[#D3DDF0] transition hover:border-white/30 hover:text-white"
              >
                Open Derived Vault Anyway
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Primary Intent: hidden when unlocking a specific vault from Withdraw */}
          {!isUnlockOnly && (
        <div className="mb-5 grid grid-cols-3 gap-1.5 rounded-xl border border-white/10 bg-[#0A101D] p-1">
          <button
            type="button"
            onClick={() => switchIntent("create")}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2.5 text-sm font-semibold transition ${
              effectiveIntent === "create"
                ? "bg-[#12C87E]/18 text-[#24DDA2]"
                : "text-[#9EB0CE] hover:text-white"
            }`}
          >
            <PlusCircle className="h-4 w-4 shrink-0" />
            <span className="truncate">Create New</span>
          </button>

          <button
            type="button"
            onClick={() => switchIntent("open")}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2.5 text-sm font-semibold transition ${
              effectiveIntent === "open"
                ? "bg-[#A794FF]/18 text-[#C4B5FD]"
                : "text-[#9EB0CE] hover:text-white"
            }`}
          >
            <KeyRound className="h-4 w-4 shrink-0" />
            <span className="truncate">Open Existing</span>
          </button>

          <button
            type="button"
            onClick={() => switchIntent("import")}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2.5 text-sm font-semibold transition ${
              effectiveIntent === "import"
                ? "bg-sky-400/18 text-sky-300"
                : "text-[#9EB0CE] hover:text-white"
            }`}
          >
            <Upload className="h-4 w-4 shrink-0" />
            <span className="truncate">Import</span>
          </button>
        </div>
      )}

      {/* Create New / Open Existing Flow */}
      {(effectiveIntent === "create" || effectiveIntent === "open") && (
        <div className="space-y-4">
          {/* Plain-English Orientation */}
          {!isUnlockOnly && (
            <p className="text-xs leading-relaxed text-[#9EB0CE]">
              {isCreating ? (
                <>
                  <strong className="text-white">First time here?</strong> Create a new post-quantum
                  vault and save your secret offline. Nothing is stored in your browser.
                </>
              ) : (
                <>
                  <strong className="text-white">Already have a vault?</strong> Use the exact same
                  method and secret you saved when creating it to restore access.
                </>
              )}
            </p>
          )}

          {/* Derivation Method Switcher: crystal-clear 2-factor vs wallet-free distinction */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-[#070B14] p-1">
            <button
              type="button"
              onClick={() => {
                setMethod("wallet-passphrase");
                setError(null);
              }}
              className={`flex flex-col items-center justify-center rounded-lg px-3 py-2 text-center transition ${
                method === "wallet-passphrase"
                  ? "bg-white/10 text-white"
                  : "text-[#9EB0CE] hover:text-white"
              }`}
            >
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                <Wallet className="h-3.5 w-3.5 shrink-0 text-[#24DDA2]" />
                Wallet + Passphrase
              </span>
              <span className="mt-0.5 text-[11px] text-[#9EB0CE]">
                2-factor · BCH sig + phrase
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMethod("pq-mnemonic");
                setError(null);
              }}
              className={`flex flex-col items-center justify-center rounded-lg px-3 py-2 text-center transition ${
                method === "pq-mnemonic"
                  ? "bg-white/10 text-white"
                  : "text-[#9EB0CE] hover:text-white"
              }`}
            >
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#C4B5FD]" />
                Standalone PQ Seed
              </span>
              <span className="mt-0.5 text-[11px] text-[#9EB0CE]">
                No wallet · 12-word seed only
              </span>
            </button>
          </div>

          {/* Explicit difference callout so users never mix up the two derivation formulas */}
          <div className="rounded-xl border border-white/10 bg-[#070B14]/80 px-3.5 py-2.5 text-xs leading-relaxed text-[#9EB0CE]">
            {method === "wallet-passphrase" ? (
              isCreating ? (
                <>
                  <strong className="text-[#24DDA2]">2-Factor (BCH Wallet + Passphrase):</strong>{" "}
                  Combines an off-chain signature from your BCH wallet <em>plus</em> a custom or
                  generated Quantum Passphrase. You need <strong className="text-white">both</strong>{" "}
                  to reopen later.
                </>
              ) : (
                <>
                  <strong className="text-[#24DDA2]">2-Factor Restore:</strong> Combines your BCH
                  wallet&apos;s off-chain signature <em>plus</em> the Quantum Passphrase you paired
                  with it. Uses a different derivation than Standalone PQ Seed.
                </>
              )
            ) : isCreating ? (
              <>
                <strong className="text-[#C4B5FD]">Wallet-Free (PQ Seed Only):</strong> Uses{" "}
                <strong className="text-white">only</strong> a standalone 12-word SphincsVault PQ
                seed — <strong className="text-white">no BCH wallet connection or signature</strong>{" "}
                is involved.
              </>
            ) : (
              <>
                <strong className="text-[#C4B5FD]">Wallet-Free Restore:</strong> Derives your vault
                from <strong className="text-white">only</strong> your standalone 12-word PQ seed —{" "}
                <strong className="text-white">no BCH wallet signature is used</strong>. Only works
                if you created this vault without a BCH wallet.
              </>
            )}
          </div>

          {/* Method 1: Guided 2-Step BCH Wallet + Quantum Passphrase */}
          {method === "wallet-passphrase" && (
            <div className="space-y-4">
              {/* Step 1: Connect BCH Wallet */}
              <div
                className={`rounded-xl border p-4 transition ${
                  connected
                    ? "border-[#24DDA2]/35 bg-[#12C87E]/8"
                    : "border-white/15 bg-[#0A101D]"
                }`}
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    {connected ? (
                      <CheckCircle2 className="h-5 w-5 shrink-0 text-[#24DDA2]" />
                    ) : (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#12C87E] font-mono text-xs font-bold text-[#070B14]">
                        1
                      </span>
                    )}
                    <span className="text-sm font-semibold text-white">
                      {connected
                        ? "BCH Wallet Connected"
                        : isCreating
                          ? "Connect your BCH wallet"
                          : "Connect the same BCH wallet"}
                    </span>
                  </div>
                  {connected && address && (
                    <span className="font-mono text-xs text-[#24DDA2]">
                      {walletName ? `${walletName} · ` : ""}
                      {truncateMiddle(address, 10, 6)}
                    </span>
                  )}
                </div>

                {!connected && (
                  <div className="mt-3 space-y-3 pl-7">
                    <p className="text-xs leading-relaxed text-[#9EB0CE]">
                      Connect Cashonize or WalletConnect v2. Your wallet signs a private off-chain
                      message to anchor your post-quantum addresses — your BCH wallet seed never
                      leaves your wallet.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenConnectModal}
                      className="inline-flex items-center gap-2 rounded-xl bg-[#12C87E] px-5 py-2.5 text-sm font-semibold text-[#070B14] transition hover:bg-[#24DDA2]"
                    >
                      <Wallet className="h-4 w-4" />
                      Connect BCH Wallet
                    </button>
                  </div>
                )}
              </div>

              {/* Step 2: Quantum Passphrase */}
              <div
                className={`rounded-xl border p-4 transition ${
                  connected
                    ? "border-white/15 bg-[#0A101D]"
                    : "border-white/8 bg-[#0A101D]/50 opacity-60"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-xs font-bold ${
                        connected
                          ? "bg-[#12C87E] text-[#070B14]"
                          : "bg-white/15 text-[#9EB0CE]"
                      }`}
                    >
                      2
                    </span>
                    <label className="text-sm font-semibold text-white">
                      {isCreating
                        ? "Create a Quantum Passphrase"
                        : "Enter your Quantum Passphrase"}
                    </label>
                  </div>
                  {connected && isCreating && (
                    <button
                      type="button"
                      disabled={isGeneratingMnemonic}
                      onClick={async () => {
                        setIsGeneratingMnemonic(true);
                        try {
                          const gen = await getVaultWorker().generateMnemonic(12);
                          setQuantumPass(gen);
                          setShowPass(true);
                          setConfirmedSavedPass(false);
                          toast.warning(
                            "Save these 12 words locally/offline — your browser does not store them and recovery is impossible without them."
                          );
                        } catch (e) {
                          toast.error(
                            e instanceof Error ? e.message : "Failed to generate passphrase"
                          );
                        } finally {
                          setIsGeneratingMnemonic(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#24DDA2]/40 bg-[#12C87E]/12 px-2.5 py-1 text-xs font-semibold text-[#24DDA2] transition hover:bg-[#12C87E]/22 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {isGeneratingMnemonic ? "Generating…" : "Generate 12 words"}
                    </button>
                  )}
                </div>

                {!connected ? (
                  <p className="mt-1.5 pl-7 text-xs text-[#9EB0CE]">
                    Combined with your wallet signature so vaults stay safe even if secp256k1 is
                    broken.
                  </p>
                ) : (
                  <div className="mt-3 space-y-3 pl-7">
                    <p className="text-xs leading-relaxed text-[#9EB0CE]">
                      {isCreating ? (
                        <>
                          Use a{" "}
                          <strong className="text-white">new passphrase just for SphincsVault</strong>{" "}
                          (not your BCH wallet seed). Your browser{" "}
                          <strong className="text-amber-200">does not store it</strong> — save it
                          locally/offline, as recovery is impossible without both this wallet and
                          passphrase.
                        </>
                      ) : (
                        <>
                          Enter the SphincsVault Quantum Passphrase you saved when creating this
                          vault (not your BCH wallet seed).
                        </>
                      )}
                    </p>

                    <div className="relative">
                      <textarea
                        rows={2}
                        value={quantumPass}
                        onChange={(e) => {
                          const clean = e.target.value.replace(/[\r\n]+/g, " ");
                          setQuantumPass(clean);
                          setAllowCustomNonBip39(false);
                          setConfirmedSavedPass(false);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") e.preventDefault();
                        }}
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        data-1p-ignore="true"
                        data-lpignore="true"
                        data-bwignore="true"
                        data-form-type="other"
                        placeholder={
                          isCreating
                            ? "Click “Generate 12 words” or enter a strong Quantum Passphrase…"
                            : "Paste or type your saved Quantum Passphrase…"
                        }
                        className={`w-full resize-none rounded-xl border border-white/15 bg-[#070B14] py-3 pl-4 pr-20 font-mono text-sm leading-relaxed text-white placeholder-[#9EB0CE]/50 focus:border-[#24DDA2] focus:outline-none ${
                          showPass ? "" : "secret-masked"
                        }`}
                      />
                      <div className="absolute right-2.5 top-2.5 flex items-center gap-1">
                        {quantumPass && (
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(quantumPass);
                              toast.success("Passphrase copied");
                            }}
                            className="rounded-lg p-1.5 text-[#9EB0CE] hover:text-white"
                            title="Copy"
                          >
                            <Copy className="h-4 w-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowPass((v) => !v)}
                          className="rounded-lg p-1.5 text-[#9EB0CE] hover:text-white"
                          title={showPass ? "Hide" : "Show"}
                        >
                          {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    {hasTypedPass && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span
                          className={
                            passStrength.tier === "quantum-safe"
                              ? "font-medium text-[#24DDA2]"
                              : passStrength.tier === "strong"
                                ? "text-emerald-300"
                                : passStrength.tier === "moderate"
                                  ? "text-amber-300"
                                  : "text-red-400"
                          }
                        >
                          {passStrength.label}
                        </span>
                        {passWordCheck.looksLikeBip39 &&
                          passWordCheck.invalidWords.length === 0 &&
                          passWordCheck.checksumValid === true &&
                          !passWordCheck.hasFormattingDrift && (
                            <span className="inline-flex items-center gap-1 font-medium text-[#24DDA2]">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              BIP-39 wordlist &amp; checksum valid
                            </span>
                          )}
                      </div>
                    )}

                    {/* Live BIP-39 Wordlist, Checksum & Formatting Guard for Quantum Passphrase */}
                    {hasTypedPass &&
                      passWordCheck.looksLikeBip39 &&
                      passWordCheck.hasFormattingDrift && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-100">
                          <span>
                            Extra spaces or uppercase letters detected — passphrases are
                            case/space-sensitive and will derive a different vault.
                          </span>
                          <button
                            type="button"
                            onClick={() => setQuantumPass(passWordCheck.normalized)}
                            className="shrink-0 rounded-lg bg-amber-400/20 px-2.5 py-1 font-semibold text-amber-200 hover:bg-amber-400/30"
                          >
                            Fix spacing &amp; case
                          </button>
                        </div>
                      )}

                    {hasTypedPass && passHasBip39Typo && (
                      <div className="space-y-2.5 rounded-xl border border-red-400/45 bg-red-500/10 p-3 text-xs text-red-100">
                        {passWordCheck.invalidWords.length > 0 ? (
                          <div className="space-y-1.5">
                            <div className="font-semibold text-red-200">
                              Not in BIP-39 word list ({passWordCheck.invalidWords.length} word
                              {passWordCheck.invalidWords.length === 1 ? "" : "s"}):
                            </div>
                            {passWordCheck.invalidWords.slice(0, 4).map((issue) => (
                              <div
                                key={`${issue.index}:${issue.word}`}
                                className="flex flex-wrap items-center gap-1.5"
                              >
                                <span className="font-mono text-white">
                                  #{issue.index} &ldquo;{issue.word}&rdquo;
                                </span>
                                {issue.suggestions.length > 0 && (
                                  <>
                                    <span className="text-red-200/80">→ try:</span>
                                    {issue.suggestions.map((sug) => (
                                      <button
                                        key={sug}
                                        type="button"
                                        onClick={() => {
                                          setQuantumPass(
                                            replaceWordAtPosition(quantumPass, issue.index, sug)
                                          );
                                          setAllowCustomNonBip39(false);
                                        }}
                                        className="rounded-md border border-red-300/35 bg-red-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white hover:bg-red-500/35"
                                      >
                                        {sug}
                                      </button>
                                    ))}
                                  </>
                                )}
                              </div>
                            ))}
                          </div>
                        ) : !passWordCheck.validWordCount ? (
                          <div>
                            <strong className="text-red-200">
                              {passWordCheck.wordCount} words entered
                            </strong>{" "}
                            — generated BIP-39 phrases have 12 (or 24) words. Check for a dropped
                            or duplicated word.
                          </div>
                        ) : (
                          <div>
                            <strong className="text-red-200">BIP-39 checksum mismatch:</strong> all{" "}
                            {passWordCheck.wordCount} words are valid English BIP-39 words, but two
                            words may be swapped or one word mistyped as another.
                          </div>
                        )}

                        <label className="flex cursor-pointer items-center gap-2 border-t border-red-400/25 pt-2 text-red-100/90">
                          <input
                            type="checkbox"
                            checked={allowCustomNonBip39}
                            onChange={(e) => setAllowCustomNonBip39(e.target.checked)}
                            className="h-3.5 w-3.5 accent-red-400"
                          />
                          <span>This is an intentional custom non-BIP-39 passphrase</span>
                        </label>
                      </div>
                    )}

                    {hasTypedPass && isPassBelowPq && (
                      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs text-amber-100">
                        <input
                          type="checkbox"
                          checked={allowWeakPass}
                          onChange={(e) => setAllowWeakPass(e.target.checked)}
                          className="mt-0.5 h-3.5 w-3.5 accent-amber-500"
                        />
                        <span>
                          ~{passStrength.bits} bits is below the {QUANTUM_SAFE_MIN_BITS}-bit PQ
                          target (allow for testing).
                        </span>
                      </label>
                    )}

                    {isCreating && hasTypedPass && (
                      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-400/45 bg-amber-500/12 p-3 text-xs leading-relaxed text-amber-100">
                        <input
                          type="checkbox"
                          checked={confirmedSavedPass}
                          onChange={(e) => setConfirmedSavedPass(e.target.checked)}
                          className="mt-0.5 h-4 w-4 shrink-0 accent-amber-400"
                        />
                        <span>
                          I have saved this Quantum Passphrase locally/offline. I understand the
                          browser does not store anything and{" "}
                          <strong className="text-amber-200">no recovery is possible</strong> if
                          lost.
                        </span>
                      </label>
                    )}

                    <button
                      type="button"
                      disabled={
                        isBusy ||
                        (passHasBip39Typo && !allowCustomNonBip39) ||
                        (isCreating && (!hasTypedPass || !confirmedSavedPass))
                      }
                      onClick={handleWalletUnlock}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#12C87E] px-5 py-3 text-sm font-semibold text-[#070B14] transition hover:bg-[#24DDA2] disabled:opacity-50"
                    >
                      <Lock className="h-4 w-4" />
                      {isCreating ? "Sign & Create PQ Vault" : "Sign & Open Existing Vaults"}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Method 2: Standalone Dedicated PQ Seed (Zero Wallet Dependency) */}
          {method === "pq-mnemonic" && (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-3 text-xs leading-relaxed text-amber-100">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <span>
                  <strong className="text-amber-200">
                    Do NOT paste your Cashonize / BCH wallet seed here.
                  </strong>{" "}
                  {isCreating ? (
                    <>
                      This creates a separate SphincsVault PQ seed.{" "}
                      <strong className="text-white">
                        Save it locally/offline — the browser stores nothing and no recovery is
                        possible if you lose it.
                      </strong>
                    </>
                  ) : (
                    <>
                      Paste the standalone 12-word SphincsVault PQ seed you saved when creating your
                      vault.
                    </>
                  )}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <label className="text-sm font-medium text-white">
                  {isCreating ? "New 12-Word PQ Seed" : "Saved 12-Word PQ Seed"}
                </label>
                <div className="flex items-center gap-3">
                  {mnemonic && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(mnemonic);
                        setCopiedMnemonic(true);
                        setTimeout(() => setCopiedMnemonic(false), 1500);
                      }}
                      className="inline-flex items-center gap-1.5 text-xs text-[#9EB0CE] hover:text-white"
                    >
                      {copiedMnemonic ? (
                        <Check className="h-3.5 w-3.5 text-[#24DDA2]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      Copy
                    </button>
                  )}
                  {isCreating && (
                    <button
                      type="button"
                      disabled={isGeneratingMnemonic}
                      onClick={async () => {
                        setIsGeneratingMnemonic(true);
                        try {
                          const gen = await getVaultWorker().generateMnemonic(12);
                          setMnemonic(gen);
                          setConfirmedSavedSeed(false);
                          toast.warning(
                            "Save this 12-word PQ seed locally/offline now — the browser does not store it and no recovery is possible if lost."
                          );
                        } catch (e) {
                          toast.error(e instanceof Error ? e.message : "Failed to generate seed");
                        } finally {
                          setIsGeneratingMnemonic(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#A794FF]/45 bg-[#A794FF]/14 px-2.5 py-1 text-xs font-semibold text-[#C4B5FD] transition hover:bg-[#A794FF]/24 disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {isGeneratingMnemonic ? "Generating…" : "Generate new PQ seed"}
                    </button>
                  )}
                </div>
              </div>

              <textarea
                rows={3}
                value={mnemonic}
                onChange={(e) => {
                  setMnemonic(e.target.value);
                  setConfirmedSavedSeed(false);
                }}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                data-1p-ignore="true"
                data-lpignore="true"
                data-bwignore="true"
                data-form-type="other"
                placeholder={
                  isCreating
                    ? "Click “Generate new PQ seed” to create a 12-word SphincsVault seed…"
                    : "Paste your saved 12-word SphincsVault PQ seed…"
                }
                className={`w-full rounded-xl border bg-[#070B14] p-3.5 font-mono text-sm leading-relaxed text-white placeholder-[#9EB0CE]/50 focus:outline-none ${
                  mnemonicHasTypo
                    ? "border-red-400/60 focus:border-red-400"
                    : hasTypedMnemonic && mnemonicWordCheck.checksumValid === true
                      ? "border-[#24DDA2]/50 focus:border-[#24DDA2]"
                      : "border-white/15 focus:border-[#A794FF]"
                }`}
              />

              {/* Live BIP-39 Wordlist & Checksum Validator for Standalone PQ Seed */}
              {hasTypedMnemonic &&
                (mnemonicWordCheck.invalidWords.length > 0 ? (
                  <div className="space-y-1.5 rounded-xl border border-red-400/45 bg-red-500/10 p-3 text-xs text-red-100">
                    <div className="font-semibold text-red-200">
                      Word list check failed ({mnemonicWordCheck.invalidWords.length} unknown word
                      {mnemonicWordCheck.invalidWords.length === 1 ? "" : "s"}):
                    </div>
                    {mnemonicWordCheck.invalidWords.slice(0, 4).map((issue) => (
                      <div
                        key={`${issue.index}:${issue.word}`}
                        className="flex flex-wrap items-center gap-1.5"
                      >
                        <span className="font-mono text-white">
                          #{issue.index} &ldquo;{issue.word}&rdquo;
                        </span>
                        {issue.suggestions.length > 0 && (
                          <>
                            <span className="text-red-200/80">→ try:</span>
                            {issue.suggestions.map((sug) => (
                              <button
                                key={sug}
                                type="button"
                                onClick={() =>
                                  setMnemonic(replaceWordAtPosition(mnemonic, issue.index, sug))
                                }
                                className="rounded-md border border-red-300/35 bg-red-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-white hover:bg-red-500/35"
                              >
                                {sug}
                              </button>
                            ))}
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                ) : !mnemonicWordCheck.validWordCount ? (
                  <div className="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100">
                    <strong className="text-amber-200">
                      {mnemonicWordCheck.wordCount} word
                      {mnemonicWordCheck.wordCount === 1 ? "" : "s"} entered
                    </strong>{" "}
                    — a BIP-39 PQ seed must have 12 (or 24) words.
                  </div>
                ) : mnemonicWordCheck.checksumValid === false ? (
                  <div className="rounded-xl border border-red-400/45 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-100">
                    <strong className="text-red-200">BIP-39 checksum mismatch:</strong> all{" "}
                    {mnemonicWordCheck.wordCount} words are in the English list, but a word is
                    wrong or two words are swapped.
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#24DDA2]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Valid {mnemonicWordCheck.wordCount}-word BIP-39 seed (word list &amp; checksum
                    verified)
                  </div>
                ))}

              {isCreating && hasTypedMnemonic && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-red-400/45 bg-red-500/10 p-3.5 text-xs leading-relaxed text-red-100">
                  <input
                    type="checkbox"
                    checked={confirmedSavedSeed}
                    onChange={(e) => setConfirmedSavedSeed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-red-400"
                  />
                  <span>
                    I have saved this 12-word PQ seed locally/offline. I understand the browser does
                    not store anything and{" "}
                    <strong className="text-white">there is no recovery possible</strong> if I lose
                    it or close this tab.
                  </span>
                </label>
              )}

              {!showMnemonicPass ? (
                <button
                  type="button"
                  onClick={() => setShowMnemonicPass(true)}
                  className="text-xs font-medium text-[#9EB0CE] hover:text-white"
                >
                  + Add optional BIP-39 passphrase
                </button>
              ) : (
                <input
                  type="text"
                  value={mnemonicPass}
                  onChange={(e) => setMnemonicPass(e.target.value)}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-1p-ignore="true"
                  data-lpignore="true"
                  data-bwignore="true"
                  data-form-type="other"
                  placeholder="Optional BIP-39 passphrase"
                  className="secret-masked w-full rounded-xl border border-white/15 bg-[#070B14] px-4 py-3 font-mono text-sm text-white placeholder-[#9EB0CE]/50 focus:border-[#A794FF] focus:outline-none"
                />
              )}

              <button
                type="button"
                disabled={
                  isBusy ||
                  mnemonicHasTypo ||
                  (isCreating && (!hasTypedMnemonic || !confirmedSavedSeed))
                }
                onClick={handleMnemonicUnlock}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#A794FF] px-5 py-3.5 text-base font-semibold text-[#070B14] transition hover:bg-[#b89dfc] disabled:opacity-50"
              >
                <ShieldCheck className="h-5 w-5" />
                {isCreating ? "Create Standalone PQ Vault" : "Open Existing PQ Vault"}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Intent 3: Watch / Import */}
      {effectiveIntent === "import" && (
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-[#9EB0CE]">
            Restore an AES-256-GCM encrypted backup JSON, import a raw 48B/64B SLH-DSA key, or watch
            any 32B public key read-only.
          </p>

          <textarea
            rows={3}
            value={importInput}
            onChange={(e) => setImportInput(e.target.value)}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            data-1p-ignore="true"
            data-lpignore="true"
            data-bwignore="true"
            data-form-type="other"
            placeholder="Paste 32B SLH-DSA public key hex, 48B seed / 64B secret key hex, or encrypted backup JSON…"
            className="w-full rounded-xl border border-white/15 bg-[#070B14] p-3.5 font-mono text-sm leading-relaxed text-white placeholder-[#9EB0CE]/50 focus:border-sky-400 focus:outline-none"
          />

          {isEncryptedBackupJson && (
            <input
              type="text"
              value={backupDecryptPass}
              onChange={(e) => setBackupDecryptPass(e.target.value)}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              data-1p-ignore="true"
              data-lpignore="true"
              data-bwignore="true"
              data-form-type="other"
              placeholder="Backup decryption passphrase"
              className="secret-masked w-full rounded-xl border border-[#24DDA2]/50 bg-[#070B14] px-4 py-3 font-mono text-sm text-white placeholder-[#9EB0CE]/50 focus:border-[#24DDA2] focus:outline-none"
            />
          )}

          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              type="text"
              value={importLabel}
              onChange={(e) => setImportLabel(e.target.value)}
              placeholder="Label (optional)"
              className="flex-1 rounded-xl border border-white/15 bg-[#070B14] px-4 py-3 text-sm text-white placeholder-[#9EB0CE]/50 focus:border-sky-400 focus:outline-none"
            />
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleImport()}
              className="rounded-xl bg-sky-400 px-5 py-3 text-sm font-semibold text-[#070B14] transition hover:bg-sky-300 disabled:opacity-60"
            >
              {isEncryptedBackupJson ? "Decrypt & Open" : "Open Vault"}
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-white/10 pt-3.5 text-sm">
            <span className="text-[#9EB0CE]">Want to inspect a live vault?</span>
            <button
              type="button"
              disabled={isBusy}
              onClick={loadMainnetProof}
              className="font-medium text-[#24DDA2] hover:underline disabled:opacity-50"
            >
              Load Mainnet Proof
            </button>
          </div>
        </div>
      )}
        </>
      )}

      {/* Progress */}
      {isBusy && progress && (
        <div className="mt-5 rounded-xl border border-[#24DDA2]/35 bg-[#12C87E]/10 p-3.5">
          <div className="mb-1.5 flex justify-between text-xs text-white">
            <span>{progress.stage}</span>
            <span className="font-mono text-[#24DDA2]">{Math.round(progress.fraction * 100)}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-[#070B14]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#12C87E] to-[#A794FF] transition-all duration-150"
              style={{ width: `${Math.max(5, Math.round(progress.fraction * 100))}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
