"use client";

import React, { useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Lock,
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
} from "@/lib/vault/public";
import { getVaultWorker } from "@/lib/vault/worker-client";
import { MAINNET_PROOFS } from "@/lib/network/config";
import { truncateMiddle } from "@/lib/format";

type UnlockTab = "wallet-passphrase" | "pq-mnemonic" | "import";

export function VaultUnlockPanel({
  isBusy,
  progress,
  canClose = false,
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
  onClose?: () => void;
  onOpenConnectModal: () => void;
  onUnlockWithWallet: (signatureBase64: string, passphrase: string) => Promise<void>;
  onUnlockWithMnemonic: (mnemonic: string, passphrase: string) => Promise<void>;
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
  const [tab, setTab] = useState<UnlockTab>("wallet-passphrase");

  // Mode 1 (Default): Wallet-Anchored + Quantum Passphrase
  const [quantumPass, setQuantumPass] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [skipConfirm, setSkipConfirm] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [allowWeakPass, setAllowWeakPass] = useState(false);
  const [passWasGenerated, setPassWasGenerated] = useState(false);
  const [confirmedSavedPass, setConfirmedSavedPass] = useState(false);

  // Mode 2: Standalone Dedicated PQ Seed (zero wallet connection)
  const [mnemonic, setMnemonic] = useState("");
  const [mnemonicPass, setMnemonicPass] = useState("");
  const [showMnemonicPass, setShowMnemonicPass] = useState(false);
  const [copiedMnemonic, setCopiedMnemonic] = useState(false);
  const [isGeneratingMnemonic, setIsGeneratingMnemonic] = useState(false);
  const [seedWasGenerated, setSeedWasGenerated] = useState(false);
  const [confirmedSavedSeed, setConfirmedSavedSeed] = useState(false);

  // Mode 3: Watch / Import
  const [importInput, setImportInput] = useState("");
  const [importLabel, setImportLabel] = useState("");
  const [backupDecryptPass, setBackupDecryptPass] = useState("");
  const [error, setError] = useState<string | null>(null);

  const hasTypedPass = quantumPass.trim().length > 0;
  const passStrength = estimatePassphraseBits(quantumPass);
  const isPassBelowPq = passStrength.bits < QUANTUM_SAFE_MIN_BITS;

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
    setConfirmPass("");
    setMnemonic("");
    setMnemonicPass("");
    setShowMnemonicPass(false);
    setImportInput("");
    setBackupDecryptPass("");
    setShowPass(false);
    setAllowWeakPass(false);
    setPassWasGenerated(false);
    setConfirmedSavedPass(false);
    setSeedWasGenerated(false);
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
      setError("Enter or generate a Quantum Passphrase for your vaults.");
      return;
    }
    if (isPassBelowPq && !allowWeakPass) {
      setError(
        `Passphrase is ~${passStrength.bits} bits (below ${QUANTUM_SAFE_MIN_BITS}-bit PQ target). Generate a 12-word passphrase or check the testing override.`
      );
      return;
    }
    if (!skipConfirm && trimmedPass !== confirmPass.trim()) {
      setError("Passphrases do not match.");
      return;
    }
    if (passWasGenerated && !confirmedSavedPass) {
      setError(
        "Save your generated Quantum Passphrase locally/offline and check the confirmation box first — the browser does not store it and recovery is impossible without it."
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
          "Your wallet returned non-deterministic signatures. Please use the Standalone PQ Seed tab instead."
        );
      }

      await onUnlockWithWallet(sig1, trimmedPass);
      clearSensitiveInputs();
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
      setError("Generate a new 12-word PQ seed or enter your existing SphincsVault PQ seed.");
      return;
    }
    if (seedWasGenerated && !confirmedSavedSeed) {
      setError(
        "Save your generated 12-word PQ seed locally/offline and check the confirmation box first — the browser does not store it and there is no recovery possible without it."
      );
      return;
    }
    try {
      const validation = await getVaultWorker().validateMnemonic(trimmed);
      if (!validation.valid) {
        setError(validation.error || "Enter a valid 12-word (or 24-word) BIP-39 PQ seed.");
        return;
      }
      await onUnlockWithMnemonic(trimmed, mnemonicPass);
      clearSensitiveInputs();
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
        throw new Error("JSON does not contain an encrypted backup, secret key, seed, or public key.");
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
        throw new Error("Expected 64 hex (pubkey), 96 hex (seed), 128 hex (seckey), or backup JSON.");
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
      <div className="mb-6 flex items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-white">
            Quantum-Safe BCH Vaults
          </h1>
          <p className="mt-1 text-sm text-[#9EB0CE]">
            Derive SLH-DSA-128s post-quantum vaults for BCH &amp; CashTokens. Secrets stay in RAM
            only.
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

      {/* Mode Switcher: Wallet-First Default */}
      <div className="mb-6 grid grid-cols-3 gap-1.5 rounded-xl border border-white/10 bg-[#0A101D] p-1">
        <button
          type="button"
          onClick={() => {
            setTab("wallet-passphrase");
            setError(null);
          }}
          className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold transition ${
            tab === "wallet-passphrase"
              ? "bg-[#12C87E]/18 text-[#24DDA2]"
              : "text-[#9EB0CE] hover:text-white"
          }`}
        >
          <Wallet className="h-4 w-4 shrink-0" />
          <span className="truncate">From Wallet</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setTab("pq-mnemonic");
            setError(null);
          }}
          className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold transition ${
            tab === "pq-mnemonic"
              ? "bg-[#A794FF]/18 text-[#C4B5FD]"
              : "text-[#9EB0CE] hover:text-white"
          }`}
        >
          <ShieldCheck className="h-4 w-4 shrink-0" />
          <span className="truncate">PQ Seed</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setTab("import");
            setError(null);
          }}
          className={`flex items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-semibold transition ${
            tab === "import"
              ? "bg-sky-400/18 text-sky-300"
              : "text-[#9EB0CE] hover:text-white"
          }`}
        >
          <Upload className="h-4 w-4 shrink-0" />
          <span className="truncate">Import</span>
        </button>
      </div>

      {/* Tab 1 (Default): Guided 2-Step Wallet-Anchored Flow */}
      {tab === "wallet-passphrase" && (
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
                  {connected ? "BCH Wallet Connected" : "Connect your BCH wallet"}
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
                  message to derive your post-quantum addresses — your BCH wallet seed never leaves
                  your wallet.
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
                  Enter a Quantum Passphrase
                </label>
              </div>
              {connected && (
                <button
                  type="button"
                  disabled={isGeneratingMnemonic}
                  onClick={async () => {
                    setIsGeneratingMnemonic(true);
                    try {
                      const gen = await getVaultWorker().generateMnemonic(12);
                      setQuantumPass(gen);
                      setConfirmPass(gen);
                      setSkipConfirm(false);
                      setShowPass(true);
                      setPassWasGenerated(true);
                      setConfirmedSavedPass(false);
                      toast.warning(
                        "Save this passphrase locally/offline — your browser does not store it and recovery is impossible without it."
                      );
                    } catch (e) {
                      toast.error(e instanceof Error ? e.message : "Failed to generate passphrase");
                    } finally {
                      setIsGeneratingMnemonic(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#24DDA2] hover:underline disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Generate 12 words
                </button>
              )}
            </div>

            {!connected ? (
              <p className="mt-1.5 pl-7 text-xs text-[#9EB0CE]">
                Combined with your wallet signature so vaults stay safe even if secp256k1 is broken.
              </p>
            ) : (
              <div className="mt-3 space-y-3 pl-7">
                <p className="text-xs leading-relaxed text-[#9EB0CE]">
                  Use a <strong className="text-white">new passphrase just for SphincsVault</strong>{" "}
                  (not your BCH wallet seed). Your browser{" "}
                  <strong className="text-amber-200">does not store it</strong> — save it locally or
                  offline, as recovery is impossible without both this wallet and passphrase.
                </p>

                <div className="relative">
                  <input
                    type={showPass ? "text" : "password"}
                    value={quantumPass}
                    onChange={(e) => {
                      setQuantumPass(e.target.value);
                      setPassWasGenerated(false);
                      setConfirmedSavedPass(false);
                    }}
                    autoComplete="off"
                    placeholder="Enter or generate a 12-word Quantum Passphrase…"
                    className="w-full rounded-xl border border-white/15 bg-[#070B14] py-3 pl-4 pr-20 font-mono text-sm text-white placeholder-[#9EB0CE]/50 focus:border-[#24DDA2] focus:outline-none"
                  />
                  <div className="absolute right-2.5 top-1/2 flex -translate-y-1/2 items-center gap-1">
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

                {hasTypedPass && !skipConfirm && (
                  <input
                    type={showPass ? "text" : "password"}
                    value={confirmPass}
                    onChange={(e) => setConfirmPass(e.target.value)}
                    autoComplete="off"
                    placeholder="Confirm Quantum Passphrase"
                    className={`w-full rounded-xl border bg-[#070B14] px-4 py-3 font-mono text-sm text-white placeholder-[#9EB0CE]/50 focus:outline-none ${
                      confirmPass && confirmPass.trim() !== quantumPass.trim()
                        ? "border-red-500/70"
                        : "border-white/15 focus:border-[#24DDA2]"
                    }`}
                  />
                )}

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
                    <label className="flex cursor-pointer items-center gap-1.5 text-[#9EB0CE]">
                      <input
                        type="checkbox"
                        checked={skipConfirm}
                        onChange={(e) => setSkipConfirm(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#12C87E]"
                      />
                      Returning user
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
                      ~{passStrength.bits} bits is below the {QUANTUM_SAFE_MIN_BITS}-bit PQ target
                      (allow for testing).
                    </span>
                  </label>
                )}

                {passWasGenerated && (
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-400/45 bg-amber-500/12 p-3 text-xs leading-relaxed text-amber-100">
                    <input
                      type="checkbox"
                      checked={confirmedSavedPass}
                      onChange={(e) => setConfirmedSavedPass(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 accent-amber-400"
                    />
                    <span>
                      I have saved this Quantum Passphrase locally/offline. I understand the browser
                      does not store anything and{" "}
                      <strong className="text-amber-200">no recovery is possible</strong> if lost.
                    </span>
                  </label>
                )}

                <button
                  type="button"
                  disabled={isBusy || (passWasGenerated && !confirmedSavedPass)}
                  onClick={handleWalletUnlock}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#12C87E] px-5 py-3 text-sm font-semibold text-[#070B14] transition hover:bg-[#24DDA2] disabled:opacity-50"
                >
                  <Lock className="h-4 w-4" />
                  Sign &amp; Unlock PQ Vaults
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: Standalone Dedicated PQ Seed (Zero Wallet Dependency) */}
      {tab === "pq-mnemonic" && (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-3 text-xs leading-relaxed text-amber-100">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <span>
              <strong className="text-amber-200">Do NOT paste your Cashonize / BCH wallet seed here.</strong>{" "}
              This uses a separate SphincsVault PQ seed.{" "}
              <strong className="text-white">
                Save your PQ seed locally/offline — the browser stores nothing and no recovery is
                possible if you lose it.
              </strong>
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <label className="text-sm font-medium text-white">SphincsVault 12-Word PQ Seed</label>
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
              <button
                type="button"
                disabled={isGeneratingMnemonic}
                onClick={async () => {
                  setIsGeneratingMnemonic(true);
                  try {
                    const gen = await getVaultWorker().generateMnemonic(12);
                    setMnemonic(gen);
                    setSeedWasGenerated(true);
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
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#C4B5FD] hover:underline disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Generate new PQ seed
              </button>
            </div>
          </div>

          <textarea
            rows={3}
            value={mnemonic}
            onChange={(e) => {
              setMnemonic(e.target.value);
              setSeedWasGenerated(false);
              setConfirmedSavedSeed(false);
            }}
            autoComplete="off"
            placeholder="Generate a new 12-word PQ seed or paste an existing SphincsVault seed…"
            className="w-full rounded-xl border border-white/15 bg-[#070B14] p-3.5 font-mono text-sm leading-relaxed text-white placeholder-[#9EB0CE]/50 focus:border-[#A794FF] focus:outline-none"
          />

          {seedWasGenerated && (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-red-400/45 bg-red-500/10 p-3.5 text-xs leading-relaxed text-red-100">
              <input
                type="checkbox"
                checked={confirmedSavedSeed}
                onChange={(e) => setConfirmedSavedSeed(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-red-400"
              />
              <span>
                I have saved this 12-word PQ seed locally/offline. I understand the browser does not
                store anything and{" "}
                <strong className="text-white">there is no recovery possible</strong> if I lose it
                or close this tab.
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
              type="password"
              value={mnemonicPass}
              onChange={(e) => setMnemonicPass(e.target.value)}
              autoComplete="off"
              placeholder="Optional BIP-39 passphrase"
              className="w-full rounded-xl border border-white/15 bg-[#070B14] px-4 py-3 font-mono text-sm text-white placeholder-[#9EB0CE]/50 focus:border-[#A794FF] focus:outline-none"
            />
          )}

          <button
            type="button"
            disabled={isBusy || (seedWasGenerated && !confirmedSavedSeed)}
            onClick={handleMnemonicUnlock}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#A794FF] px-5 py-3.5 text-base font-semibold text-[#070B14] transition hover:bg-[#b89dfc] disabled:opacity-50"
          >
            <ShieldCheck className="h-5 w-5" />
            Open Standalone PQ Vault
          </button>
        </div>
      )}

      {/* Tab 3: Watch / Import */}
      {tab === "import" && (
        <div className="space-y-4">
          <textarea
            rows={3}
            value={importInput}
            onChange={(e) => setImportInput(e.target.value)}
            placeholder="Paste 32B SLH-DSA public key hex, 48B seed / 64B secret key hex, or encrypted backup JSON…"
            className="w-full rounded-xl border border-white/15 bg-[#070B14] p-3.5 font-mono text-sm leading-relaxed text-white placeholder-[#9EB0CE]/50 focus:border-sky-400 focus:outline-none"
          />

          {isEncryptedBackupJson && (
            <input
              type="password"
              value={backupDecryptPass}
              onChange={(e) => setBackupDecryptPass(e.target.value)}
              autoComplete="off"
              placeholder="Backup decryption passphrase"
              className="w-full rounded-xl border border-[#24DDA2]/50 bg-[#070B14] px-4 py-3 font-mono text-sm text-white placeholder-[#9EB0CE]/50 focus:border-[#24DDA2] focus:outline-none"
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
