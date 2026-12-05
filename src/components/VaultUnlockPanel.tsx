"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FileUp,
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
import type { UnlockSkewWarning } from "@/lib/vault/session-state";
import { getVaultWorker } from "@/lib/vault/worker-client";
import { BCH_NETWORKS, MAINNET_PROOFS } from "@/lib/network/config";
import { formatSatsToBch, truncateMiddle } from "@/lib/format";

export type { UnlockSkewWarning };

function replaceWordAtPosition(text: string, oneBasedIdx: number, replacement: string): string {
  const words = text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (oneBasedIdx < 1 || oneBasedIdx > words.length) return text;
  words[oneBasedIdx - 1] = replacement;
  return words.join(" ");
}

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

type PrimaryIntent = "create" | "open" | "import";
type DerivationMethod = "wallet-passphrase" | "pq-mnemonic";
type SigningStep = null | "sig1" | "sig2" | "validating";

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
  onImportSecret: (params: { seckeyOrSeedHex: string; label?: string }) => Promise<void>;
  onImportEncryptedBackup: (params: {
    backup: EncryptedVaultBackupV1;
    backupPassphrase: string;
    labelOverride?: string;
  }) => Promise<void>;
}) {
  const { connected, address, walletName, network, signMessage } = useWallet();
  const netCfg = BCH_NETWORKS[network];
  const isUnlockOnly = Boolean(unlockOnlyTarget);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [intent, setIntent] = useState<PrimaryIntent>(
    isUnlockOnly || canClose ? "open" : "create"
  );
  const [method, setMethod] = useState<DerivationMethod>(
    unlockOnlyTarget?.sourceMode === "pq-mnemonic" ? "pq-mnemonic" : "wallet-passphrase"
  );

  // Wallet + Passphrase
  const [quantumPass, setQuantumPass] = useState("");
  const [showPass, setShowPass] = useState(true);
  const [allowWeakPass, setAllowWeakPass] = useState(false);
  const [allowCustomNonBip39, setAllowCustomNonBip39] = useState(false);
  const [confirmedSavedPass, setConfirmedSavedPass] = useState(false);

  // PQ Seed Only
  const [mnemonic, setMnemonic] = useState("");
  const [mnemonicPass, setMnemonicPass] = useState("");
  const [showMnemonicPass, setShowMnemonicPass] = useState(false);
  const [copiedMnemonic, setCopiedMnemonic] = useState(false);
  const [isGeneratingMnemonic, setIsGeneratingMnemonic] = useState(false);
  const [confirmedSavedSeed, setConfirmedSavedSeed] = useState(false);

  // Import / Watch
  const [importInput, setImportInput] = useState("");
  const [importLabel, setImportLabel] = useState("");
  const [backupDecryptPass, setBackupDecryptPass] = useState("");
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);

  // Local async signing feedback & error
  const [signingStep, setSigningStep] = useState<SigningStep>(null);
  const [error, setError] = useState<string | null>(null);

  const busy = isBusy || signingStep !== null;

  useEffect(() => {
    void getVaultWorker().warmup().catch(() => undefined);
  }, []);

  useEffect(() => {
    if (unlockOnlyTarget) {
      setIntent("open");
      if (unlockOnlyTarget.sourceMode === "pq-mnemonic") setMethod("pq-mnemonic");
      else if (unlockOnlyTarget.sourceMode === "wallet-passphrase") setMethod("wallet-passphrase");
      setError(null);
    }
  }, [unlockOnlyTarget]);

  // Allow Escape to close when unlock panel is an overlay on top of an active workspace
  useEffect(() => {
    if (!canClose || !onClose || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [canClose, onClose, busy]);

  const effectiveIntent: PrimaryIntent = isUnlockOnly ? "open" : intent;
  const isCreating = effectiveIntent === "create";
  const hasTypedPass = quantumPass.trim().length > 0;
  const hasTypedMnemonic = mnemonic.trim().length > 0;
  const passStrength = estimatePassphraseBits(quantumPass);
  const isPassBelowPq = passStrength.bits < QUANTUM_SAFE_MIN_BITS;

  const passWordCheck = useMemo(() => inspectBip39Words(quantumPass), [quantumPass]);
  const mnemonicWordCheck = useMemo(() => inspectBip39Words(mnemonic), [mnemonic]);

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

  const isEncryptedBackupJson = useMemo(() => {
    const t = importInput.trim();
    if (!t.startsWith("{")) return false;
    try {
      return (
        (JSON.parse(t) as { format?: string }).format === "bch-sphincs-vault-encrypted-backup-v1"
      );
    } catch {
      return false;
    }
  }, [importInput]);

  const clearSensitiveInputs = () => {
    setQuantumPass("");
    setMnemonic("");
    setMnemonicPass("");
    setShowMnemonicPass(false);
    setImportInput("");
    setImportLabel("");
    setBackupDecryptPass("");
    setLoadedFileName(null);
    setShowPass(true);
    setAllowWeakPass(false);
    setAllowCustomNonBip39(false);
    setConfirmedSavedPass(false);
    setConfirmedSavedSeed(false);
    setError(null);
  };

  const switchIntent = (next: PrimaryIntent) => {
    if (next === intent || busy) return;
    setIntent(next);
    // Prevent freshly generated Create New words from accidentally leaking into Open Existing
    if ((intent === "create" && next === "open") || (intent === "open" && next === "create")) {
      setQuantumPass("");
      setMnemonic("");
      setMnemonicPass("");
      setAllowWeakPass(false);
      setAllowCustomNonBip39(false);
    }
    setConfirmedSavedPass(false);
    setConfirmedSavedSeed(false);
    setError(null);
  };

  const handleWalletUnlock = async () => {
    if (busy) return;
    setError(null);
    if (!connected) {
      onOpenConnectModal();
      return;
    }
    const trimmedPass = quantumPass.trim();
    if (!trimmedPass) {
      setError(
        isCreating ? "Generate or enter a Quantum Passphrase." : "Enter your saved Quantum Passphrase."
      );
      return;
    }
    if (passHasBip39Typo && !allowCustomNonBip39) {
      setError("Fix the highlighted word or checksum issue (or confirm a custom passphrase).");
      return;
    }
    if (isPassBelowPq && !allowWeakPass) {
      setError(`Passphrase is ~${passStrength.bits} bits (below ${QUANTUM_SAFE_MIN_BITS}-bit PQ target).`);
      return;
    }
    if (isCreating && !confirmedSavedPass) {
      setError("Confirm you saved this passphrase offline before creating your vault.");
      return;
    }

    try {
      const msg = buildWalletAnchorMessage(network);
      setSigningStep("sig1");
      const sig1 = await signMessage({
        message: msg,
        userPrompt: "Sign private off-chain anchor (1/2) for SphincsVault",
      });
      setSigningStep("sig2");
      const sig2 = await signMessage({
        message: msg,
        userPrompt: "Confirm off-chain anchor (2/2) for SphincsVault",
      });
      if (sig1.trim() !== sig2.trim()) {
        throw new Error(
          "Your wallet returned non-deterministic signatures. Switch to PQ Seed Only instead."
        );
      }
      setSigningStep(null);

      const outcome = await onUnlockWithWallet(sig1, trimmedPass, isCreating ? "create" : "open");
      if (outcome === "committed") clearSensitiveInputs();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to unlock vault";
      setError(msg);
      toast.error(msg);
    } finally {
      setSigningStep(null);
    }
  };

  const handleMnemonicUnlock = async () => {
    if (busy) return;
    setError(null);
    const trimmed = mnemonic.trim().replace(/\s+/g, " ").toLowerCase();
    if (!trimmed) {
      setError(isCreating ? "Generate a 12-word PQ seed first." : "Enter your saved 12-word PQ seed.");
      return;
    }
    if (mnemonicHasTypo) {
      setError("Fix the highlighted seed word or checksum issue before continuing.");
      return;
    }
    if (isCreating && !confirmedSavedSeed) {
      setError("Confirm you saved this 12-word PQ seed offline before creating your vault.");
      return;
    }
    try {
      setSigningStep("validating");
      const validation = await getVaultWorker().validateMnemonic(trimmed);
      setSigningStep(null);
      if (!validation.valid) {
        setError(validation.error || "Enter a valid 12-word (or 24-word) BIP-39 PQ seed.");
        return;
      }
      const outcome = await onUnlockWithMnemonic(
        trimmed,
        mnemonicPass,
        isCreating ? "create" : "open"
      );
      if (outcome === "committed") clearSensitiveInputs();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to unlock vault";
      setError(msg);
      toast.error(msg);
    } finally {
      setSigningStep(null);
    }
  };

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      setImportInput(text.trim());
      setLoadedFileName(file.name);
      setError(null);
    } catch {
      setError("Could not read selected file.");
    }
  };

  const handleImport = async () => {
    if (busy) return;
    setError(null);
    const trimmed = importInput.trim();
    if (!trimmed) {
      setError("Upload a backup file or paste a backup JSON, secret key, or 32-byte public key.");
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
          toast.success("Decrypted and opened vault");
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
          toast.success("Imported vault into RAM");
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
          toast.success(`Watching ${rec.label}`);
          return;
        }
        throw new Error("JSON does not contain a valid backup, key, or public key.");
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
        toast.success("Imported vault into RAM");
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
    onAddWatchVault(
      createWatchOnlyVault({
        pubkey32Hex: proof.pubkey32Hex,
        network: "mainnet",
        label: proof.label,
      })
    );
    if (network === "mainnet") toast.success("Loaded live BCH Mainnet proof");
  };

  const renderWordIssues = (
    check: ReturnType<typeof inspectBip39Words>,
    onPickSuggestion: (idx: number, sug: string) => void,
    footer?: React.ReactNode
  ) => (
    <div className="space-y-2 rounded-xl border border-red-400/45 bg-red-500/10 p-3 text-xs text-red-100">
      {check.invalidWords.length > 0 ? (
        <div className="space-y-1.5">
          <div className="font-semibold text-red-200">
            Not in BIP-39 word list ({check.invalidWords.length}):
          </div>
          {check.invalidWords.slice(0, 4).map((issue) => (
            <div
              key={`${issue.index}:${issue.word}`}
              className="flex flex-wrap items-center gap-1.5"
            >
              <span className="font-mono text-white">
                #{issue.index} &ldquo;{issue.word}&rdquo;
              </span>
              {issue.suggestions.length > 0 && (
                <>
                  <span className="text-red-200/80">→</span>
                  {issue.suggestions.map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      onClick={() => onPickSuggestion(issue.index, sug)}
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
      ) : !check.validWordCount ? (
        <div>
          <strong className="text-red-200">{check.wordCount} words entered</strong> — expected 12 (or
          24) words.
        </div>
      ) : (
        <div>
          <strong className="text-red-200">Checksum mismatch:</strong> words are valid English
          BIP-39 words, but at least one word is wrong or swapped.
        </div>
      )}
      {footer}
    </div>
  );

  const walletCtaLabel =
    signingStep === "sig1"
      ? "Approve signature 1 of 2 in wallet…"
      : signingStep === "sig2"
        ? "Confirm signature 2 of 2 in wallet…"
        : isBusy
          ? "Deriving vault…"
          : isCreating
            ? "Create Vault"
            : "Open Vault";

  const mnemonicCtaLabel =
    signingStep === "validating"
      ? "Validating seed…"
      : isBusy
        ? "Deriving vault…"
        : isCreating
          ? "Create Vault"
          : "Open Vault";

  return (
    <div className="glass-card rounded-2xl p-6 sm:p-7">
      {/* Header */}
      <div className="mb-5 flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">
            {unlockOnlyTarget ? `Unlock ${unlockOnlyTarget.label}` : "Quantum-Safe BCH Vaults"}
          </h1>
          <p className="mt-1 text-sm text-[#9EB0CE]">
            {unlockOnlyTarget
              ? "Re-enter your secret to load signing keys into RAM."
              : "Pure Bitcoin Cash Script SLH-DSA vaults. Secrets stay in RAM only."}
          </p>
        </div>
        {canClose && onClose && (
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[#9EB0CE] transition hover:bg-white/5 hover:text-white disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {/* Skew Guard Interstitial */}
      {skewWarning ? (
        <div className="space-y-4">
          <div
            className={`rounded-xl border p-4 ${
              skewWarning.hardReject
                ? "border-red-400/50 bg-red-500/12"
                : "border-amber-400/50 bg-amber-500/12"
            }`}
          >
            <div className="flex items-center gap-2">
              <ShieldAlert
                className={`h-5 w-5 shrink-0 ${
                  skewWarning.hardReject ? "text-red-300" : "text-amber-300"
                }`}
              />
              <h2 className="text-base font-semibold text-white">{skewWarning.title}</h2>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {skewWarning.markers.map((m) => (
                <span
                  key={m}
                  className={`rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                    skewWarning.hardReject
                      ? "bg-red-500/25 text-red-100"
                      : "bg-amber-500/25 text-amber-100"
                  }`}
                >
                  {m}
                </span>
              ))}
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#D3DDF0]">
              {skewWarning.explanation}
            </p>
          </div>

          <div className="space-y-2 rounded-xl border border-white/12 bg-[#0A101D] p-3.5 text-xs">
            {skewWarning.expectedVault && (
              <div className="rounded-lg border border-[#24DDA2]/30 bg-[#12C87E]/8 p-2.5">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold text-[#24DDA2]">
                    Expected ({skewWarning.expectedVault.label})
                  </span>
                  <span className="tabular-nums font-mono text-white">
                    {formatSatsToBch(BigInt(skewWarning.expectedVault.balanceSat), netCfg.ticker)}
                  </span>
                </div>
                <div className="mt-1 break-all font-mono text-[11px] text-[#D3DDF0]">
                  {skewWarning.expectedVault.address}
                </div>
              </div>
            )}
            <div className="rounded-lg border border-white/10 bg-[#070B14] p-2.5">
              <div className="flex justify-between gap-2">
                <span className="font-semibold text-amber-200">Derived from entered secret</span>
                <span className="tabular-nums font-mono text-[#9EB0CE]">
                  {formatSatsToBch(BigInt(skewWarning.derivedBalanceSat), netCfg.ticker)} ·{" "}
                  {skewWarning.derivedTxCount} tx{skewWarning.derivedTxCount === 1 ? "" : "s"}
                </span>
              </div>
              <div className="mt-1 break-all font-mono text-[11px] text-[#9EB0CE]">
                {skewWarning.derivedAddress}
              </div>
            </div>
          </div>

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
                Open Anyway
              </button>
            )}
          </div>
        </div>
      ) : (
        <>
          {/* Primary Intent Switcher (hidden when unlocking a specific vault) */}
          {!isUnlockOnly && (
            <div className="mb-5 grid grid-cols-3 gap-1.5 rounded-xl border border-white/10 bg-[#0A101D] p-1">
              {(
                [
                  {
                    id: "create",
                    label: "Create New",
                    icon: PlusCircle,
                    active: "bg-[#12C87E]/18 text-[#24DDA2]",
                  },
                  {
                    id: "open",
                    label: "Open Existing",
                    icon: KeyRound,
                    active: "bg-[#A794FF]/18 text-[#C4B5FD]",
                  },
                  {
                    id: "import",
                    label: "Import",
                    icon: Upload,
                    active: "bg-sky-400/18 text-sky-300",
                  },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    disabled={busy}
                    onClick={() => switchIntent(t.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2.5 text-sm font-semibold transition disabled:opacity-50 ${
                      effectiveIntent === t.id ? t.active : "text-[#9EB0CE] hover:text-white"
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{t.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Create New / Open Existing */}
          {(effectiveIntent === "create" || effectiveIntent === "open") && (
            <div className="space-y-4">
              {/* Method Switcher */}
              <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-white/10 bg-[#070B14] p-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setMethod("wallet-passphrase");
                    setError(null);
                  }}
                  className={`flex flex-col items-center rounded-lg px-3 py-2 text-center transition disabled:opacity-50 ${
                    method === "wallet-passphrase"
                      ? "bg-white/10 text-white"
                      : "text-[#9EB0CE] hover:text-white"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <Wallet className="h-3.5 w-3.5 text-[#24DDA2]" />
                    Wallet + Passphrase
                  </span>
                  <span className="mt-0.5 text-[11px] text-[#9EB0CE]">2-factor · BCH sig + phrase</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setMethod("pq-mnemonic");
                    setError(null);
                  }}
                  className={`flex flex-col items-center rounded-lg px-3 py-2 text-center transition disabled:opacity-50 ${
                    method === "pq-mnemonic"
                      ? "bg-white/10 text-white"
                      : "text-[#9EB0CE] hover:text-white"
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <ShieldCheck className="h-3.5 w-3.5 text-[#C4B5FD]" />
                    PQ Seed Only
                  </span>
                  <span className="mt-0.5 text-[11px] text-[#9EB0CE]">Wallet-free · 12 words</span>
                </button>
              </div>

              {/* Method 1: BCH Wallet + Quantum Passphrase */}
              {method === "wallet-passphrase" && (
                <div className="space-y-3.5">
                  {/* Step 1: BCH Wallet */}
                  {connected && address ? (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-[#24DDA2]/30 bg-[#12C87E]/8 px-3.5 py-2.5 text-xs">
                      <span className="inline-flex items-center gap-2 font-medium text-[#24DDA2]">
                        <CheckCircle2 className="h-4 w-4 shrink-0" />
                        {walletName || "BCH Wallet"} connected
                      </span>
                      <span className="font-mono text-[#D3DDF0]">
                        {truncateMiddle(address, 9, 5)}
                      </span>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-white/15 bg-[#0A101D] p-4">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#12C87E] font-mono text-xs font-bold text-[#070B14]">
                          1
                        </span>
                        <span className="text-sm font-semibold text-white">
                          {isCreating ? "Connect your BCH wallet" : "Connect the same BCH wallet"}
                        </span>
                      </div>
                      <p className="mt-2 pl-7 text-xs text-[#9EB0CE]">
                        Signs an off-chain anchor message — your BCH seed never leaves your wallet.
                      </p>
                      <div className="mt-3 pl-7">
                        <button
                          type="button"
                          onClick={onOpenConnectModal}
                          className="inline-flex items-center gap-2 rounded-xl bg-[#12C87E] px-4 py-2 text-sm font-semibold text-[#070B14] transition hover:bg-[#24DDA2]"
                        >
                          <Wallet className="h-4 w-4" />
                          Connect BCH Wallet
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Step 2: Quantum Passphrase */}
                  <div
                    className={`rounded-xl border p-4 ${
                      connected
                        ? "border-white/15 bg-[#0A101D]"
                        : "border-white/8 bg-[#0A101D]/50 opacity-55"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-sm font-semibold text-white">Quantum Passphrase</label>
                      {connected && isCreating && (
                        <button
                          type="button"
                          disabled={busy || isGeneratingMnemonic}
                          onClick={async () => {
                            setIsGeneratingMnemonic(true);
                            try {
                              const gen = await getVaultWorker().generateMnemonic(12);
                              setQuantumPass(gen);
                              setShowPass(true);
                              setAllowCustomNonBip39(false);
                              setConfirmedSavedPass(false);
                              setError(null);
                            } catch (e) {
                              toast.error(e instanceof Error ? e.message : "Generation failed");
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

                    {connected && (
                      <div className="mt-2.5 space-y-3">
                        <p className="text-xs text-[#9EB0CE]">
                          {isCreating
                            ? "Paired with your connected wallet — not your BCH wallet seed."
                            : "Enter the passphrase paired with this BCH wallet."}
                        </p>

                        <div className="relative">
                          <textarea
                            rows={2}
                            disabled={busy}
                            value={quantumPass}
                            onChange={(e) => {
                              setQuantumPass(e.target.value.replace(/[\r\n]+/g, " "));
                              setAllowCustomNonBip39(false);
                              setConfirmedSavedPass(false);
                              setError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") e.preventDefault();
                            }}
                            {...NO_PW_MGR_PROPS}
                            placeholder={
                              isCreating
                                ? "Click “Generate 12 words” or type a strong passphrase…"
                                : "Enter your saved Quantum Passphrase…"
                            }
                            className={`w-full resize-none rounded-xl border border-white/15 bg-[#070B14] py-3 pl-3.5 pr-20 font-mono text-sm leading-relaxed text-white placeholder-[#9EB0CE]/50 focus:border-[#24DDA2] focus:outline-none disabled:opacity-60 ${
                              showPass ? "" : "secret-masked"
                            }`}
                          />
                          <div className="absolute right-2 top-2 flex items-center gap-1">
                            {quantumPass && (
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard.writeText(quantumPass);
                                  toast.success("Copied");
                                }}
                                className="rounded-lg p-1.5 text-[#9EB0CE] hover:text-white"
                                title="Copy"
                                aria-label="Copy passphrase"
                              >
                                <Copy className="h-4 w-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setShowPass((v) => !v)}
                              className="rounded-lg p-1.5 text-[#9EB0CE] hover:text-white"
                              title={showPass ? "Hide" : "Show"}
                              aria-label={showPass ? "Hide passphrase" : "Show passphrase"}
                            >
                              {showPass ? (
                                <EyeOff className="h-4 w-4" />
                              ) : (
                                <Eye className="h-4 w-4" />
                              )}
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
                                  Wordlist &amp; checksum valid
                                </span>
                              )}
                          </div>
                        )}

                        {hasTypedPass &&
                          passWordCheck.looksLikeBip39 &&
                          passWordCheck.hasFormattingDrift && (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                              <span>Extra spaces or capitals change the derived vault.</span>
                              <button
                                type="button"
                                onClick={() => setQuantumPass(passWordCheck.normalized)}
                                className="rounded-lg bg-amber-400/20 px-2.5 py-1 font-semibold text-amber-200 hover:bg-amber-400/30"
                              >
                                Fix spacing &amp; case
                              </button>
                            </div>
                          )}

                        {hasTypedPass &&
                          passHasBip39Typo &&
                          renderWordIssues(
                            passWordCheck,
                            (idx, sug) => {
                              setQuantumPass(replaceWordAtPosition(quantumPass, idx, sug));
                              setAllowCustomNonBip39(false);
                            },
                            <label className="flex cursor-pointer items-center gap-2 border-t border-red-400/25 pt-2 text-red-100/90">
                              <input
                                type="checkbox"
                                checked={allowCustomNonBip39}
                                onChange={(e) => setAllowCustomNonBip39(e.target.checked)}
                                className="h-3.5 w-3.5 accent-red-400"
                              />
                              <span>Use as custom non-BIP-39 passphrase</span>
                            </label>
                          )}

                        {hasTypedPass && isPassBelowPq && (
                          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-100">
                            <input
                              type="checkbox"
                              checked={allowWeakPass}
                              onChange={(e) => setAllowWeakPass(e.target.checked)}
                              className="h-3.5 w-3.5 accent-amber-500"
                            />
                            <span>
                              Below {QUANTUM_SAFE_MIN_BITS}-bit PQ target (allow for testing)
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
                              I saved this passphrase offline — the browser stores nothing and{" "}
                              <strong className="text-white">no recovery is possible</strong> if
                              lost.
                            </span>
                          </label>
                        )}

                        <button
                          type="button"
                          disabled={
                            busy ||
                            !hasTypedPass ||
                            (passHasBip39Typo && !allowCustomNonBip39) ||
                            (isPassBelowPq && !allowWeakPass) ||
                            (isCreating && !confirmedSavedPass)
                          }
                          onClick={handleWalletUnlock}
                          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#12C87E] px-5 py-3 text-sm font-semibold text-[#070B14] transition hover:bg-[#24DDA2] disabled:opacity-50"
                        >
                          <Lock className="h-4 w-4" />
                          {walletCtaLabel}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Method 2: Standalone PQ Seed Only */}
              {method === "pq-mnemonic" && (
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-sm font-semibold text-white">12-Word PQ Seed</label>
                    <div className="flex items-center gap-3">
                      {mnemonic && (
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(mnemonic);
                            setCopiedMnemonic(true);
                            setTimeout(() => setCopiedMnemonic(false), 1500);
                          }}
                          className="inline-flex items-center gap-1 text-xs text-[#9EB0CE] hover:text-white"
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
                          disabled={busy || isGeneratingMnemonic}
                          onClick={async () => {
                            setIsGeneratingMnemonic(true);
                            try {
                              const gen = await getVaultWorker().generateMnemonic(12);
                              setMnemonic(gen);
                              setConfirmedSavedSeed(false);
                              setError(null);
                            } catch (e) {
                              toast.error(e instanceof Error ? e.message : "Generation failed");
                            } finally {
                              setIsGeneratingMnemonic(false);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#A794FF]/45 bg-[#A794FF]/14 px-2.5 py-1 text-xs font-semibold text-[#C4B5FD] transition hover:bg-[#A794FF]/24 disabled:opacity-50"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          {isGeneratingMnemonic ? "Generating…" : "Generate 12 words"}
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="text-xs text-[#9EB0CE]">
                    {isCreating
                      ? "Standalone SphincsVault seed (no BCH wallet used — do not paste your BCH wallet seed)."
                      : "Enter your standalone 12-word SphincsVault seed (no BCH wallet signature used)."}
                  </p>

                  <textarea
                    rows={3}
                    disabled={busy}
                    value={mnemonic}
                    onChange={(e) => {
                      setMnemonic(e.target.value.replace(/[\r\n]+/g, " "));
                      setConfirmedSavedSeed(false);
                      setError(null);
                    }}
                    {...NO_PW_MGR_PROPS}
                    placeholder={
                      isCreating
                        ? "Click “Generate 12 words” to create your PQ seed…"
                        : "Paste your saved 12-word PQ seed…"
                    }
                    className={`w-full rounded-xl border bg-[#070B14] p-3.5 font-mono text-sm leading-relaxed text-white placeholder-[#9EB0CE]/50 focus:outline-none disabled:opacity-60 ${
                      mnemonicHasTypo
                        ? "border-red-400/60 focus:border-red-400"
                        : hasTypedMnemonic && mnemonicWordCheck.checksumValid === true
                          ? "border-[#24DDA2]/50 focus:border-[#24DDA2]"
                          : "border-white/15 focus:border-[#A794FF]"
                    }`}
                  />

                  {hasTypedMnemonic && mnemonicWordCheck.hasFormattingDrift && !mnemonicHasTypo && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
                      <span>Extra spaces or uppercase letters detected.</span>
                      <button
                        type="button"
                        onClick={() => setMnemonic(mnemonicWordCheck.normalized)}
                        className="rounded-lg bg-amber-400/20 px-2.5 py-1 font-semibold text-amber-200 hover:bg-amber-400/30"
                      >
                        Fix spacing &amp; case
                      </button>
                    </div>
                  )}

                  {hasTypedMnemonic &&
                    (mnemonicHasTypo ? (
                      renderWordIssues(mnemonicWordCheck, (idx, sug) =>
                        setMnemonic(replaceWordAtPosition(mnemonic, idx, sug))
                      )
                    ) : (
                      <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#24DDA2]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        Valid {mnemonicWordCheck.wordCount}-word BIP-39 seed
                      </div>
                    ))}

                  {isCreating && hasTypedMnemonic && (
                    <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-red-400/45 bg-red-500/10 p-3 text-xs leading-relaxed text-red-100">
                      <input
                        type="checkbox"
                        checked={confirmedSavedSeed}
                        onChange={(e) => setConfirmedSavedSeed(e.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-red-400"
                      />
                      <span>
                        I saved this 12-word PQ seed offline — the browser stores nothing and{" "}
                        <strong className="text-white">no recovery is possible</strong> if lost.
                      </span>
                    </label>
                  )}

                  {!showMnemonicPass ? (
                    <button
                      type="button"
                      onClick={() => setShowMnemonicPass(true)}
                      className="text-xs font-medium text-[#9EB0CE] hover:text-white"
                    >
                      + Optional BIP-39 passphrase
                    </button>
                  ) : (
                    <input
                      type="text"
                      disabled={busy}
                      value={mnemonicPass}
                      onChange={(e) => setMnemonicPass(e.target.value)}
                      {...NO_PW_MGR_PROPS}
                      placeholder="Optional BIP-39 passphrase"
                      className="secret-masked w-full rounded-xl border border-white/15 bg-[#070B14] px-4 py-3 font-mono text-sm text-white placeholder-[#9EB0CE]/50 focus:border-[#A794FF] focus:outline-none disabled:opacity-60"
                    />
                  )}

                  <button
                    type="button"
                    disabled={
                      busy ||
                      !hasTypedMnemonic ||
                      mnemonicHasTypo ||
                      (isCreating && !confirmedSavedSeed)
                    }
                    onClick={handleMnemonicUnlock}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#A794FF] px-5 py-3 text-sm font-semibold text-[#070B14] transition hover:bg-[#b89dfc] disabled:opacity-50"
                  >
                    <ShieldCheck className="h-4 w-4" />
                    {mnemonicCtaLabel}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Import / Watch */}
          {effectiveIntent === "import" && (
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[#9EB0CE]">
                  Upload an encrypted backup file or paste a key below.
                </span>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => void handleBackupFileSelected(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-400/12 px-2.5 py-1 text-xs font-semibold text-sky-300 transition hover:bg-sky-400/20 disabled:opacity-50"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  {loadedFileName ? loadedFileName : "Choose .json backup"}
                </button>
              </div>

              <textarea
                rows={3}
                disabled={busy}
                value={importInput}
                onChange={(e) => {
                  setImportInput(e.target.value);
                  setLoadedFileName(null);
                  setError(null);
                }}
                {...NO_PW_MGR_PROPS}
                placeholder="Paste encrypted backup JSON, 48B/64B secret key hex, or 32B public key hex…"
                className="w-full rounded-xl border border-white/15 bg-[#070B14] p-3.5 font-mono text-sm leading-relaxed text-white placeholder-[#9EB0CE]/50 focus:border-sky-400 focus:outline-none disabled:opacity-60"
              />

              {isEncryptedBackupJson && (
                <input
                  type="text"
                  disabled={busy}
                  value={backupDecryptPass}
                  onChange={(e) => setBackupDecryptPass(e.target.value)}
                  {...NO_PW_MGR_PROPS}
                  placeholder="Backup decryption passphrase"
                  className="secret-masked w-full rounded-xl border border-[#24DDA2]/50 bg-[#070B14] px-4 py-3 font-mono text-sm text-white placeholder-[#9EB0CE]/50 focus:border-[#24DDA2] focus:outline-none disabled:opacity-60"
                />
              )}

              <div className="flex flex-col gap-2.5 sm:flex-row">
                <input
                  type="text"
                  disabled={busy}
                  value={importLabel}
                  onChange={(e) => setImportLabel(e.target.value)}
                  placeholder="Label (optional)"
                  className="flex-1 rounded-xl border border-white/15 bg-[#070B14] px-4 py-2.5 text-sm text-white placeholder-[#9EB0CE]/50 focus:border-sky-400 focus:outline-none disabled:opacity-60"
                />
                <button
                  type="button"
                  disabled={busy || !importInput.trim()}
                  onClick={() => void handleImport()}
                  className="rounded-xl bg-sky-400 px-5 py-2.5 text-sm font-semibold text-[#070B14] transition hover:bg-sky-300 disabled:opacity-50"
                >
                  {isEncryptedBackupJson ? "Decrypt & Open" : "Open"}
                </button>
              </div>

              <div className="flex items-center justify-between border-t border-white/10 pt-3 text-xs">
                <span className="text-[#9EB0CE]">Just exploring?</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={loadMainnetProof}
                  className="font-medium text-[#24DDA2] hover:underline disabled:opacity-50"
                >
                  View Live Mainnet Proof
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
            <span className="font-mono text-[#24DDA2]">
              {Math.round(progress.fraction * 100)}%
            </span>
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
