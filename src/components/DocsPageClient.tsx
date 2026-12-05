"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  ArrowLeft,
  BookOpen,
  Code2,
  Cpu,
  ExternalLink,
  Layers,
  Lock,
  Search,
  ShieldCheck,
} from "lucide-react";
import { AmbientVaultBackdrop, BrandMark } from "./BrandMark";
import { MAINNET_PROOFS, explorerTxUrl } from "@/lib/network/config";
import {
  buildVaultBitauthTemplate,
  encodeBitauthIdeImportUrl,
} from "@/lib/vault/bitauth-template";

type DocsTab = "opcodes" | "overview" | "architecture";

interface OpcodeEntry {
  name: string;
  hex: string;
  count: number;
  purpose: string;
}

interface OpcodeGroup {
  id: string;
  title: string;
  era: string;
  accent: string;
  description: string;
  opcodes: OpcodeEntry[];
}

const OPCODE_GROUPS: OpcodeGroup[] = [
  {
    id: "upgrade12",
    title: "May 2026 Upgrade 12 — Functions, Loops & Bit Shifts",
    era: "BCH_2026_05",
    accent: "text-[#24DDA2] border-[#24DDA2]/30 bg-[#12C87E]/10",
    description:
      "The core May 2026 VM primitives that make pure-script NIST FIPS 205 SLH-DSA-SHA2-128s fit inside standard relay limits without code duplication.",
    opcodes: [
      {
        name: "OP_DEFINE",
        hex: "0x89",
        count: 22,
        purpose:
          "Registers 22 reusable subroutines at script start: IDs 0..15 (WOTS+ hash-chain jump table C_0..C_15) and IDs 16..21 (Merkle climber, WOTS+ PK recovery, LE4, 64-bit CompactSize, CashTokens prefix, CTxOut serializer).",
      },
      {
        name: "OP_INVOKE",
        hex: "0x8a",
        count: 29,
        purpose:
          "Calls registered subroutines statically (e.g. <16> OP_INVOKE for Merkle) and dynamically (digit OP_INVOKE inside WOTS+ to jump straight to remaining chain steps d..14).",
      },
      {
        name: "OP_BEGIN",
        hex: "0x65",
        count: 7,
        purpose:
          "Starts the 7 bounded loops: input sighash accumulation, output sighash accumulation, FORS 14 trees, XMSS 7 hypertree layers, Merkle path climbing, WOTS+ nibble checksum, and WOTS+ 35 chains.",
      },
      {
        name: "OP_UNTIL",
        hex: "0x66",
        count: 7,
        purpose:
          "Closes each OP_BEGIN loop, repeating until the top-of-stack termination condition evaluates true.",
      },
      {
        name: "OP_LSHIFTNUM",
        hex: "0x8d",
        count: 7,
        purpose:
          "Left-shifts BigInt values to mask bitfield remainders (x - ((x >> k) << k)), pack the WOTS+ checksum (csum << 4), and compute global FORS leaf indices ((i << 12) + idx_i).",
      },
      {
        name: "OP_RSHIFTNUM",
        hex: "0x8e",
        count: 5,
        purpose:
          "Right-shifts BigInt values to extract 4-bit WOTS+ nibbles, 12-bit FORS leaf indices, 9-bit XMSS leaf indices, and 1-bit Merkle sibling parity.",
      },
    ],
  },
  {
    id: "introspection",
    title: "Native Introspection & CashTokens",
    era: "BCH_2022_05 / 2023_05",
    accent: "text-[#C4B5FD] border-[#A794FF]/30 bg-[#A794FF]/10",
    description:
      "Reads every field of the spending transaction directly inside Script to reconstruct the exact BIP-143 CashTokens SIGHASH_ALL | SIGHASH_UTXOS | SIGHASH_FORKID (0x61) digest without OP_CHECKSIG.",
    opcodes: [
      {
        name: "OP_INPUTINDEX",
        hex: "0xc0",
        count: 7,
        purpose:
          "Pushes the currently evaluating input index to fetch its outpoint, UTXO value, token fields, and sequence number.",
      },
      {
        name: "OP_ACTIVEBYTECODE",
        hex: "0xc1",
        count: 1,
        purpose:
          "Pushes the exact 1,412-byte redeemScript as BIP-143 scriptCode. Must stay inlined at top level (not inside OP_INVOKE).",
      },
      {
        name: "OP_TXVERSION",
        hex: "0xc2",
        count: 1,
        purpose: "Reads transaction nVersion for the BIP-143 preimage header.",
      },
      {
        name: "OP_TXINPUTCOUNT",
        hex: "0xc3",
        count: 1,
        purpose: "Bounds the input loop computing hashPrevouts, hashUtxos, and hashSequence.",
      },
      {
        name: "OP_TXOUTPUTCOUNT",
        hex: "0xc4",
        count: 1,
        purpose: "Bounds the output loop computing hashOutputs.",
      },
      {
        name: "OP_TXLOCKTIME",
        hex: "0xc5",
        count: 1,
        purpose: "Reads transaction nLockTime for the BIP-143 preimage footer.",
      },
      {
        name: "OP_UTXOVALUE",
        hex: "0xc6",
        count: 2,
        purpose: "Reads spent UTXO satoshi amounts for hashUtxos and the current input preimage.",
      },
      {
        name: "OP_UTXOBYTECODE",
        hex: "0xc7",
        count: 1,
        purpose: "Reads each spent UTXO's locking bytecode for hashUtxos.",
      },
      {
        name: "OP_OUTPOINTTXHASH",
        hex: "0xc8",
        count: 2,
        purpose: "Reads 32-byte previous txids for hashPrevouts and the current input outpoint.",
      },
      {
        name: "OP_OUTPOINTINDEX",
        hex: "0xc9",
        count: 2,
        purpose: "Reads previous vout indices for hashPrevouts and the current input outpoint.",
      },
      {
        name: "OP_INPUTSEQUENCENUMBER",
        hex: "0xcb",
        count: 2,
        purpose: "Reads nSequence values for hashSequence and the current input preimage.",
      },
      {
        name: "OP_OUTPUTVALUE",
        hex: "0xcc",
        count: 1,
        purpose: "Reads each output's satoshi value for hashOutputs.",
      },
      {
        name: "OP_OUTPUTBYTECODE",
        hex: "0xcd",
        count: 1,
        purpose: "Reads each output's locking bytecode for hashOutputs.",
      },
      {
        name: "OP_UTXOTOKENCATEGORY",
        hex: "0xce",
        count: 2,
        purpose:
          "Reads spent UTXO 32-byte token category (+ optional NFT capability byte) for hashUtxos and current input prefix.",
      },
      {
        name: "OP_UTXOTOKENCOMMITMENT",
        hex: "0xcf",
        count: 2,
        purpose: "Reads spent UTXO NFT commitment bytes (0..128 B).",
      },
      {
        name: "OP_UTXOTOKENAMOUNT",
        hex: "0xd0",
        count: 2,
        purpose: "Reads spent UTXO fungible token amount (up to INT64_MAX).",
      },
      {
        name: "OP_OUTPUTTOKENCATEGORY",
        hex: "0xd1",
        count: 1,
        purpose: "Reads each output's token category (+ optional NFT capability byte) for hashOutputs.",
      },
      {
        name: "OP_OUTPUTTOKENCOMMITMENT",
        hex: "0xd2",
        count: 1,
        purpose: "Reads each output's NFT commitment bytes for hashOutputs.",
      },
      {
        name: "OP_OUTPUTTOKENAMOUNT",
        hex: "0xd3",
        count: 1,
        purpose: "Reads each output's fungible token amount for hashOutputs.",
      },
    ],
  },
  {
    id: "crypto_bytes",
    title: "Hashing, Byte Slicing & Endianness",
    era: "Core BCH Script",
    accent: "text-sky-300 border-sky-400/30 bg-sky-400/10",
    description:
      "Cryptographic hashing and byte-level assembly powering FIPS 205 SHA-256 trees, 22-byte compressed ADRS_c prefixes, and BIP-143 serialization.",
    opcodes: [
      {
        name: "OP_SHA256",
        hex: "0xa8",
        count: 51,
        purpose:
          "Core hash primitive for FIPS 205 SLH-DSA-SHA2-128s: H_msg, MGF1, FORS leaves & roots, Merkle parents, WOTS+ chain steps, and WOTS+ PK compression.",
      },
      {
        name: "OP_HASH256",
        hex: "0xaa",
        count: 5,
        purpose:
          "Double-SHA256 for BIP-143 hashPrevouts, hashUtxos, hashSequence, hashOutputs, and the final 32-byte sighash message M.",
      },
      {
        name: "OP_CAT",
        hex: "0x7e",
        count: 162,
        purpose:
          "Concatenates preimages (PK.seed_pad || ADRS_c || input), accumulates FORS/WOTS+ endpoints, and assembles BIP-143 serialization.",
      },
      {
        name: "OP_SPLIT",
        hex: "0x7f",
        count: 67,
        purpose:
          "Truncates SHA-256 outputs to 16 bytes (n=16), slices the 7,856-byte signature hierarchically (16 / 2,912 / 4,928 -> 208 / 704 -> 560 / 144), and trims LE integer widths.",
      },
      {
        name: "OP_NUM2BIN",
        hex: "0x80",
        count: 18,
        purpose:
          "Encodes ScriptNums into exact fixed-width little-endian byte arrays (1, 2, 4, 5, or 8 bytes) for ADRS_c fields, CompactSize, and LE8 values.",
      },
      {
        name: "OP_BIN2NUM",
        hex: "0x81",
        count: 6,
        purpose:
          "Converts big-endian unsigned byte slices into positive BigInts (always paired with OP_REVERSEBYTES <0x00> OP_CAT).",
      },
      {
        name: "OP_SIZE",
        hex: "0x82",
        count: 6,
        purpose:
          "Enforces 32 B pubkey and 7,856 B signature sizes, detects empty token categories/commitments, and measures CompactSize lengths.",
      },
      {
        name: "OP_AND",
        hex: "0x84",
        count: 2,
        purpose:
          "Bit-masks the H_msg digest slices to exact FIPS 205 bit widths: 9-bit idx_leaf (0x01ff) and 54-bit idx_tree (0x3fffffffffffff).",
      },
      {
        name: "OP_REVERSEBYTES",
        hex: "0xbc",
        count: 11,
        purpose:
          "Converts little-endian ScriptNums to big-endian FIPS 205 ADRS_c integers (BE4/BE8) and decodes big-endian digest slices.",
      },
      {
        name: "OP_EQUAL",
        hex: "0x87",
        count: 1,
        purpose:
          "Final cryptographic assertion: verifies that the reconstructed top-layer XMSS root equals the vault's hardcoded 16-byte PK.root.",
      },
    ],
  },
  {
    id: "bigint",
    title: "May 2025 BigInt Arithmetic & Comparisons",
    era: "BCH_2025_05",
    accent: "text-amber-300 border-amber-400/30 bg-amber-400/10",
    description:
      "Arbitrary-precision signed ScriptNum math used to unpack 168-bit FORS digests, 144-bit WOTS+ messages, and 64-bit token amounts without overflow.",
    opcodes: [
      { name: "OP_1ADD", hex: "0x8b", count: 6, purpose: "Increments loop counters (input, output, FORS, XMSS, Merkle height, WOTS+ chain)." },
      { name: "OP_1SUB", hex: "0x8c", count: 1, purpose: "Decrements the 16-byte countdown in WOTS+ checksum calculation." },
      { name: "OP_NOT", hex: "0x91", count: 2, purpose: "Checks countdown == 0 and empty token category (size == 0)." },
      { name: "OP_ADD", hex: "0x93", count: 6, purpose: "Sums WOTS+ nibbles, builds global FORS leaf indices, and ORs CashTokens bitfield flags (0x10/0x20/0x40)." },
      { name: "OP_SUB", hex: "0x94", count: 8, purpose: "Computes csum = 480 - sum, extracts low bits via x - ((x >> k) << k), and decrements bit-shift offsets." },
      { name: "OP_NUMEQUAL", hex: "0x9c", count: 5, purpose: "Tests loop completion (i == inputCount, outputCount, 14, 35, 7)." },
      { name: "OP_NUMEQUALVERIFY", hex: "0x9d", count: 2, purpose: "Aborts immediately if pubkey != 32 B or signature != 7,856 B." },
      { name: "OP_NUMNOTEQUAL", hex: "0x9e", count: 1, purpose: "Detects immutable empty-commitment NFTs (bitfield != 0x10) in Fn 20." },
      { name: "OP_LESSTHAN", hex: "0x9f", count: 3, purpose: "Selects 1-, 2-, 4-, or 8-byte CompactSize width in Fn 19 (< 253, < 65536, < 2^32)." },
      { name: "OP_GREATERTHAN", hex: "0xa0", count: 1, purpose: "Terminates the Merkle path loop once height h exceeds tree_height." },
    ],
  },
  {
    id: "control_stack",
    title: "Control Flow, Altstack & Stack Routing",
    era: "Core BCH Script",
    accent: "text-[#D3DDF0] border-white/20 bg-white/5",
    description:
      "Branching, altstack temporary registers (PK.root, SIG_HT, SIG_FORS, auth remainders), and stack plumbing keeping max stack depth at ~44 items (limit 1,000).",
    opcodes: [
      { name: "OP_IF / OP_ELSE / OP_ENDIF", hex: "0x63 / 0x67 / 0x68", count: 25, purpose: "Conditional branches for Merkle left/right ordering, CompactSize tiers, and CashTokens bitfield flags." },
      { name: "OP_TOALTSTACK / OP_FROMALTSTACK", hex: "0x6b / 0x6c", count: 26, purpose: "Stashes PK.root, SIG_HT, SIG_FORS, FORS_ROOTS/WOTS_PK ADRS prefixes, and remaining auth paths off the main stack." },
      { name: "OP_DUP / OP_2DUP / OP_OVER / OP_TUCK", hex: "0x76 / 0x6e / 0x78 / 0x7d", count: 79, purpose: "Duplicates working values (ADRS prefixes, indices, bit-shift operands) without deep picks." },
      { name: "OP_SWAP / OP_2SWAP / OP_ROT", hex: "0x7c / 0x72 / 0x7b", count: 106, purpose: "Reorders top 2–4 stack items before OP_CAT, OP_SPLIT, and arithmetic." },
      { name: "OP_PICK / OP_ROLL", hex: "0x79 / 0x7a", count: 76, purpose: "Reads or moves loop state variables (accumulators, ADRS prefixes, packed digests) across depth 2..7." },
      { name: "OP_DROP / OP_2DROP / OP_NIP", hex: "0x75 / 0x6d / 0x77", count: 78, purpose: "Discards SHA-256 upper 16 bytes (n=16 truncation) and cleans loop counters so only a single truthy result remains (CLEANSTACK)." },
    ],
  },
];

interface ScriptSectionDoc {
  title: string;
  bytes: string;
  summary: string;
  code: string;
}

const SCRIPT_SECTIONS: ScriptSectionDoc[] = [
  {
    title: "1. WOTS+ 5-Step Chunked Jump Table (Fn 0..15)",
    bytes: "474 B",
    summary:
      "Defines functions C_0..C_15 so invoking digit d executes hash steps d..14 in at most 2 hops (C_0..4 -> C_5 -> C_10), cutting WOTS+ op cost by ~20% while keeping high May 2026 density headroom.",
    code: `<0> <15> OP_DEFINE                                  // Fn 15: no-op (0 steps)
<OP_OVER <14> OP_CAT OP_SWAP OP_CAT OP_SHA256 <16> OP_SPLIT OP_DROP> <14> OP_DEFINE
// ... C_13..C_10 unroll directly to step 14
// ... C_9..C_5   unroll to step 9, then tail-call <10> OP_INVOKE
// ... C_4..C_0   unroll to step 4, then tail-call <5> OP_INVOKE`,
  },
  {
    title: "2. Core Subroutines (Fn 16..21)",
    bytes: "389 B",
    summary:
      "Registers 6 reusable functions shared across sighash reconstruction, FORS, WOTS+, and XMSS: Merkle climber (74 B), WOTS+ PK recovery (151 B), LE4 encoder (9 B), 64-bit CompactSize (61 B), CashTokens prefix serializer (78 B), and CTxOut serializer (16 B).",
    code: `<fn_merkle>        <16> OP_DEFINE   // 74 B  — shared FORS (a=12) & XMSS (h'=9) tree climber
<fn_wots_pk>       <17> OP_DEFINE   // 151 B — checksum + 35 chains via dynamic <d> OP_INVOKE
<fn_le4>           <18> OP_DEFINE   // 9 B   — <5> OP_NUM2BIN <4> OP_SPLIT OP_DROP
<fn_varint>        <19> OP_DEFINE   // 61 B  — CompactSize 1/2/4/8B (<8> OP_NUM2BIN for INT64_MAX)
<fn_token_prefix>  <20> OP_DEFINE   // 78 B  — CashTokens 0xef || category || bitfield || comm || amt
<fn_serialize_out> <21> OP_DEFINE   // 16 B  — LE8(value) || varint || token_prefix || bytecode`,
  },
  {
    title: "3. Public Key & Inline BIP-143 CashTokens Sighash (0x61)",
    bytes: "227 B",
    summary:
      "Pushes the vault's 32-byte SLH-DSA public key (PK.seed || PK.root), hashes all inputs (hashPrevouts, hashUtxos, hashSequence) and outputs (hashOutputs) with CashTokens prefixes, injects OP_ACTIVEBYTECODE at top level, and computes M = HASH256(preimage) with sighash type 0x61.",
    code: `<PK.seed (16B) || PK.root (16B)>
// Loop 0..OP_TXINPUTCOUNT-1 -> hashPrevouts, hashUtxos, hashSequence
// Loop 0..OP_TXOUTPUTCOUNT-1 -> hashOutputs
OP_TXVERSION <18> OP_INVOKE
<4> OP_ROLL OP_CAT <3> OP_ROLL OP_CAT <2> OP_ROLL OP_CAT
OP_INPUTINDEX OP_OUTPOINTTXHASH OP_CAT
OP_INPUTINDEX OP_OUTPOINTINDEX <18> OP_INVOKE OP_CAT
OP_INPUTINDEX OP_UTXOTOKENCATEGORY OP_INPUTINDEX OP_UTXOTOKENCOMMITMENT
OP_INPUTINDEX OP_UTXOTOKENAMOUNT <20> OP_INVOKE OP_CAT
OP_ACTIVEBYTECODE OP_SIZE <19> OP_INVOKE OP_SWAP OP_CAT OP_CAT
OP_INPUTINDEX OP_UTXOVALUE <8> OP_NUM2BIN OP_CAT
OP_INPUTINDEX OP_INPUTSEQUENCENUMBER <18> OP_INVOKE OP_CAT
OP_SWAP OP_CAT OP_TXLOCKTIME <18> OP_INVOKE OP_CAT
<0x61000000> OP_CAT OP_HASH256      // 32-byte sighash M`,
  },
  {
    title: "4. Signature Parsing, FIPS 205 H_msg & Digest Slicing",
    bytes: "128 B",
    summary:
      "Verifies len(pk)==32 and len(sig)==7,856, hierarchically splits R (16 B), SIG_FORS (2,912 B), and SIG_HT (4,928 B), computes pure-mode H_msg (ctx='', domain 0x0000, MGF1 counter 0), pads PK.seed to a 64-byte SHA-256 block, and slices the 30-byte digest into md (168 b), idx_tree (54 b), and idx_leaf (9 b).",
    code: `OP_SIZE <32> OP_NUMEQUALVERIFY <16> OP_SPLIT OP_DUP OP_TOALTSTACK
<3> OP_ROLL OP_SIZE <7856> OP_NUMEQUALVERIFY
<16> OP_SPLIT <2912> OP_SPLIT OP_TOALTSTACK OP_TOALTSTACK
// inner  = SHA256(R || PK.seed || PK.root || 0x0000 || M)
// digest = SHA256(R || PK.seed || inner || 0x00000000)[0..30]
<21> OP_SPLIT <7> OP_SPLIT
<0x01ff> OP_AND OP_REVERSEBYTES <0x00> OP_CAT OP_BIN2NUM             // idx_leaf (9b)
OP_SWAP <0x3fffffffffffff> OP_AND OP_REVERSEBYTES <0x00> OP_CAT OP_BIN2NUM // idx_tree (54b)
OP_ROT OP_REVERSEBYTES <0x00> OP_CAT OP_BIN2NUM                      // md (168b)`,
  },
  {
    title: "5. FORS (14 × 12) + XMSS Hypertree (7 × 9) + Root Check",
    bytes: "194 B",
    summary:
      "Extracts 14 twelve-bit FORS leaf indices from md, climbs 14 Merkle trees of height 12 via Fn 16, compresses all 14 roots into fors_pk, then climbs all 7 XMSS hypertree layers (Fn 17 WOTS+ recovery + Fn 16 height-9 Merkle path), and ends with OP_EQUAL against the stashed PK.root.",
    code: `// FORS loop (i = 0..13): slice 208B = 16B leaf || 192B auth -> <12> <16> OP_INVOKE
// Compress 14 roots under FORS_ROOTS (type=4) -> 16-byte fors_pk
// XMSS loop (layer = 0..6): slice 704B = 560B WOTS+ || 144B auth
//   <17> OP_INVOKE (WOTS+ pkFromSig) -> <9> <16> OP_INVOKE (height-9 Merkle)
//   idx_leaf = idx_tree & 0x1ff; idx_tree >>= 9
OP_DROP OP_NIP OP_NIP OP_NIP
OP_FROMALTSTACK OP_DROP   // verify SIG_HT exhausted & clean stack
OP_FROMALTSTACK           // pop hardcoded PK.root
OP_EQUAL                  // true iff reconstructed root === PK.root`,
  },
];

export function DocsPageClient() {
  const [activeTab, setActiveTab] = useState<DocsTab>("opcodes");
  const [opcodeQuery, setOpcodeQuery] = useState("");

  const filteredGroups = useMemo(() => {
    const q = opcodeQuery.trim().toLowerCase();
    if (!q) return OPCODE_GROUPS;
    return OPCODE_GROUPS.map((g) => ({
      ...g,
      opcodes: g.opcodes.filter(
        (o) =>
          o.name.toLowerCase().includes(q) ||
          o.hex.toLowerCase().includes(q) ||
          o.purpose.toLowerCase().includes(q)
      ),
    })).filter((g) => g.opcodes.length > 0);
  }, [opcodeQuery]);

  const handleOpenMainnetBitauthIde = async () => {
    try {
      const tpl = buildVaultBitauthTemplate({
        pubkey32Hex: MAINNET_PROOFS.v2CashTokens.pubkey32Hex,
        label: MAINNET_PROOFS.v2CashTokens.label,
      });
      const url = await encodeBitauthIdeImportUrl(tpl);
      const win = window.open(url, "_blank", "noopener,noreferrer");
      if (!win) {
        await navigator.clipboard.writeText(url);
        toast.info("Popup blocked — copied Bitauth IDE URL");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to open Bitauth IDE");
    }
  };

  return (
    <div className="relative flex min-h-screen flex-col bg-[#070B14] text-[#D3DDF0]">
      <AmbientVaultBackdrop />

      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#070B14]/88 backdrop-blur-xl">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5 hover:opacity-90">
            <BrandMark size={36} variant="full" animated className="shrink-0" />
            <span className="font-display text-lg font-bold tracking-tight text-white">
              SphincsVault
            </span>
          </Link>

          <Link
            href="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#0C1220] px-3.5 py-2 text-xs font-semibold text-white transition hover:border-[#24DDA2]/60 hover:text-[#24DDA2]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Open Vault App
          </Link>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-4xl flex-1 space-y-6 px-4 py-8 sm:px-6">
        {/* Page Header + 3-Tab Switcher */}
        <div className="glass-card rounded-2xl p-6 sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-white sm:text-3xl">
                How SphincsVault Works
              </h1>
              <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#9EB0CE]">
                Pure Bitcoin Cash Script NIST FIPS 205 <code className="text-white">SLH-DSA-SHA2-128s</code>{" "}
                vaults with CashTokens &amp; <code className="text-white">SIGHASH_UTXOS</code> — zero{" "}
                <code className="text-[#24DDA2]">secp256k1</code>, zero fork.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleOpenMainnetBitauthIde()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#24DDA2]/40 bg-[#12C87E]/12 px-3.5 py-2 text-xs font-semibold text-[#24DDA2] transition hover:bg-[#12C87E]/20"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open in Bitauth IDE
            </button>
          </div>

          <div
            role="tablist"
            aria-label="Documentation sections"
            className="mt-6 grid grid-cols-1 gap-1.5 rounded-xl border border-white/10 bg-[#0A101D] p-1 sm:grid-cols-3"
          >
            {(
              [
                { id: "opcodes", label: "1. Script Opcodes", icon: Code2 },
                { id: "overview", label: "2. High-Level Overview", icon: BookOpen },
                { id: "architecture", label: "3. Low-Level Architecture", icon: Cpu },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const selected = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setActiveTab(t.id)}
                  className={`inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2.5 text-sm font-semibold transition ${
                    selected
                      ? "bg-[#12C87E]/18 text-[#24DDA2]"
                      : "text-[#9EB0CE] hover:text-white"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* ═══════════════════════════════════════════════════════════════════ */}
        {/* TAB 1: SCRIPT OPCODES + ANNOTATED CODE EXPLANATIONS                 */}
        {/* ═══════════════════════════════════════════════════════════════════ */}
        {activeTab === "opcodes" && (
          <div className="space-y-6">
            {/* Summary Strip */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="glass-card rounded-2xl p-4">
                <div className="text-xs text-[#9EB0CE]">RedeemScript</div>
                <div className="tabular-nums mt-1 font-mono text-xl font-bold text-white">
                  1,412 B
                </div>
              </div>
              <div className="glass-card rounded-2xl p-4">
                <div className="text-xs text-[#9EB0CE]">Distinct Opcodes</div>
                <div className="tabular-nums mt-1 font-mono text-xl font-bold text-[#24DDA2]">
                  62
                </div>
              </div>
              <div className="glass-card rounded-2xl p-4">
                <div className="text-xs text-[#9EB0CE]">Defined Functions</div>
                <div className="tabular-nums mt-1 font-mono text-xl font-bold text-[#C4B5FD]">
                  22 (0..21)
                </div>
              </div>
              <div className="glass-card rounded-2xl p-4">
                <div className="text-xs text-[#9EB0CE]">OP_CHECKSIG / SigChecks</div>
                <div className="tabular-nums mt-1 font-mono text-xl font-bold text-[#24DDA2]">
                  0
                </div>
              </div>
            </div>

            {/* Search Filter */}
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#9EB0CE]" />
              <input
                type="text"
                value={opcodeQuery}
                onChange={(e) => setOpcodeQuery(e.target.value)}
                placeholder="Filter opcodes (e.g. OP_DEFINE, OP_SHA256, 0x8d, CashTokens)…"
                className="w-full rounded-xl border border-white/15 bg-[#0C1220] py-3 pl-10 pr-4 text-sm text-white placeholder-[#9EB0CE]/60 focus:border-[#24DDA2] focus:outline-none"
              />
            </div>

            {/* Opcode Reference Groups */}
            {filteredGroups.map((group) => (
              <section key={group.id} className="glass-card rounded-2xl p-6">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-semibold text-white">{group.title}</h2>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-xs font-medium ${group.accent}`}
                  >
                    {group.era}
                  </span>
                </div>
                <p className="mb-4 text-sm leading-relaxed text-[#9EB0CE]">{group.description}</p>

                <div className="divide-y divide-white/8 overflow-hidden rounded-xl border border-white/10 bg-[#0A101D]">
                  {group.opcodes.map((op) => (
                    <div
                      key={op.name}
                      className="grid grid-cols-1 gap-2 px-4 py-3 text-sm sm:grid-cols-12 sm:items-baseline sm:gap-4"
                    >
                      <div className="flex items-center gap-2 sm:col-span-4">
                        <code className="font-mono font-semibold text-white">{op.name}</code>
                        <span className="font-mono text-xs text-[#9EB0CE]">{op.hex}</span>
                        <span className="ml-auto rounded bg-white/8 px-1.5 py-0.5 font-mono text-xs text-[#24DDA2] sm:ml-0">
                          {op.count}×
                        </span>
                      </div>
                      <p className="text-sm leading-relaxed text-[#D3DDF0] sm:col-span-8">
                        {op.purpose}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            ))}

            {/* Note on Pushes & Absent Opcodes */}
            <div className="glass-card rounded-2xl border-[#24DDA2]/30 p-5 text-sm leading-relaxed text-[#D3DDF0]">
              <strong className="text-white">Push constants &amp; omitted opcodes:</strong> Beyond
              these 62 non-push opcodes, the script uses small integer pushes (
              <code className="text-white">OP_0</code>, <code className="text-white">OP_1</code>–
              <code className="text-white">OP_16</code>) and minimal data pushes (
              <code className="text-white">0x01..0x4b</code>,{" "}
              <code className="text-white">OP_PUSHDATA1</code>) for function bodies, bit masks, and
              the 32-byte public key. Elliptic-curve opcodes (
              <code className="text-amber-300">OP_CHECKSIG</code>,{" "}
              <code className="text-amber-300">OP_CHECKMULTISIG</code>,{" "}
              <code className="text-amber-300">OP_CHECKDATASIG</code>) never appear anywhere.
            </div>

            {/* Annotated Section-by-Section CashAssembly Code Walkthrough */}
            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold text-white">
                Annotated Script Structure (1,412 B Total)
              </h2>
              {SCRIPT_SECTIONS.map((sec) => (
                <section key={sec.title} className="glass-card rounded-2xl p-6">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-base font-semibold text-white">{sec.title}</h3>
                    <span className="rounded-full bg-[#A794FF]/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-[#C4B5FD]">
                      {sec.bytes}
                    </span>
                  </div>
                  <p className="mb-4 text-sm leading-relaxed text-[#9EB0CE]">{sec.summary}</p>
                  <pre className="overflow-x-auto rounded-xl border border-white/10 bg-[#070B14] p-4 font-mono text-xs leading-relaxed text-[#D3DDF0]">
                    {sec.code}
                  </pre>
                </section>
              ))}
            </div>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════════ */}
        {/* TAB 2: HIGH-LEVEL EXPLANATION OF THE VAULT                          */}
        {/* ═══════════════════════════════════════════════════════════════════ */}
        {activeTab === "overview" && (
          <div className="space-y-5">
            <section className="glass-card space-y-3 rounded-2xl p-6">
              <h2 className="font-display flex items-center gap-2 text-lg font-semibold text-white">
                <ShieldCheck className="h-5 w-5 text-[#24DDA2]" />
                What SphincsVault Does
              </h2>
              <p className="text-sm leading-relaxed text-[#D3DDF0]">
                Standard Bitcoin Cash addresses rely on elliptic-curve signatures (
                <code className="text-white">secp256k1</code>), which a sufficiently large quantum
                computer running Shor&apos;s algorithm could break once a public key is exposed.
                SphincsVault locks your BCH and CashTokens inside a standard{" "}
                <strong className="text-white">P2SH32</strong> smart contract whose unlocking logic
                verifies a <strong className="text-white">NIST FIPS 205 SLH-DSA-SHA2-128s</strong>{" "}
                (SPHINCS+) signature directly in pure Bitcoin Cash Script — using only SHA-256
                hashing, with zero <code className="text-white">secp256k1</code> and zero network
                fork required.
              </p>
            </section>

            <section className="glass-card space-y-4 rounded-2xl p-6">
              <h2 className="font-display flex items-center gap-2 text-lg font-semibold text-white">
                <Layers className="h-5 w-5 text-[#C4B5FD]" />
                Two Layers of Post-Quantum Protection
              </h2>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-white/10 bg-[#0A101D] p-4">
                  <div className="text-sm font-semibold text-[#24DDA2]">
                    1. At Rest — P2SH32 Commitment
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#9EB0CE]">
                    Before you spend, funds sit behind a 32-byte double-SHA256 hash of the vault
                    contract (<code className="text-white">OP_HASH256 &lt;32B&gt; OP_EQUAL</code>).
                    Not even your SLH-DSA public key is visible on-chain until you withdraw.
                  </p>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#0A101D] p-4">
                  <div className="text-sm font-semibold text-[#C4B5FD]">
                    2. At Spend Time — Hash-Based Signatures
                  </div>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#9EB0CE]">
                    When spending, your browser produces a 7,856-byte stateless SLH-DSA-128s
                    signature. Every BCH full node validates it using native{" "}
                    <code className="text-white">OP_SHA256</code> and{" "}
                    <code className="text-white">OP_HASH256</code> — immune to Shor&apos;s algorithm
                    even while sitting unconfirmed in the mempool.
                  </p>
                </div>
              </div>
            </section>

            <section className="glass-card space-y-3 rounded-2xl p-6">
              <h2 className="font-display text-lg font-semibold text-white">
                Full BCH &amp; CashTokens Support
              </h2>
              <ul className="space-y-2.5 text-sm leading-relaxed text-[#D3DDF0]">
                <li>
                  <strong className="text-white">Plain BCH:</strong> Deposit and withdraw any BCH
                  amount down to the standard dust limit (546 sat P2PKH / 576 sat P2SH32). Because
                  each SLH-DSA spend is ~9.5 KB, a single-input withdrawal costs ~11,500 satoshis
                  (~$0.05) in miner fees at 1.15 sat/byte.
                </li>
                <li>
                  <strong className="text-white">Fungible Tokens &amp; NFTs:</strong> One unified
                  contract secures FTs (up to the full 64-bit CashTokens cap) and Immutable,
                  Mutable, or Minting NFTs (up to 128-byte May 2026 commitments), with automatic
                  BCMR icon, symbol, and decimal resolution.
                </li>
                <li>
                  <strong className="text-white">Minimal-Satoshi Token UTXOs:</strong> If a vault
                  holds a CashToken UTXO with only dust satoshis (800–1,092 sat), you can spend it
                  either by pairing it with a plain BCH UTXO in the same vault or by letting your
                  connected BCH wallet co-sign just the miner fee input.
                </li>
              </ul>
            </section>

            <section className="glass-card space-y-3 rounded-2xl p-6">
              <h2 className="font-display flex items-center gap-2 text-lg font-semibold text-white">
                <Lock className="h-5 w-5 text-[#24DDA2]" />
                Non-Custodial, RAM-Only Key Custody
              </h2>
              <ul className="space-y-2.5 text-sm leading-relaxed text-[#D3DDF0]">
                <li>
                  <strong className="text-white">Wallet-Anchored + Passphrase (Default):</strong>{" "}
                  Connect Cashonize or WalletConnect v2 so your wallet signs an off-chain challenge
                  (your BCH wallet seed never leaves your wallet), then stretch it with your
                  SphincsVault Quantum Passphrase via <code className="text-white">scrypt(N=32768)</code>.
                </li>
                <li>
                  <strong className="text-white">Standalone Dedicated PQ Seed:</strong> Optionally
                  generate a separate 12-word BIP-39 seed via Bitcoin Cash-native{" "}
                  <code className="text-white">@bitauth/libauth</code> — 100% independent of any{" "}
                  <code className="text-white">secp256k1</code> wallet (never enter your main BCH
                  wallet seed).
                </li>
                <li>
                  <strong className="text-white">Zero Browser Secret Persistence:</strong> Secrets
                  live strictly inside an isolated Web Worker in volatile RAM and are wiped with{" "}
                  <code className="text-white">.fill(0)</code> on Lock, network switch, or tab
                  close. Only non-secret public addresses are cached locally so watch-only balances
                  and deposits work instantly.
                </li>
              </ul>
            </section>

            <section className="glass-card flex flex-wrap items-center justify-between gap-4 rounded-2xl border-[#24DDA2]/30 p-6">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wider text-[#24DDA2]">
                  Live BCH Mainnet Proof
                </div>
                <p className="mt-1 text-sm text-[#D3DDF0]">
                  Confirmed pure-script SLH-DSA-128s CashTokens spend (Mutable NFT mutation + 64-bit
                  FT transfer, 0 SigChecks).
                </p>
                <div className="mt-1.5 font-mono text-xs text-[#9EB0CE]">
                  {MAINNET_PROOFS.v2CashTokens.spendTxid}
                </div>
              </div>
              <a
                href={explorerTxUrl("mainnet", MAINNET_PROOFS.v2CashTokens.spendTxid)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#12C87E] px-4 py-2.5 text-sm font-semibold text-[#070B14] hover:bg-[#24DDA2]"
              >
                View on Explorer <ExternalLink className="h-4 w-4" />
              </a>
            </section>
          </div>
        )}

        {/* ═══════════════════════════════════════════════════════════════════ */}
        {/* TAB 3: LOW-LEVEL CRYPTOGRAPHIC & VM ARCHITECTURE                    */}
        {/* ═══════════════════════════════════════════════════════════════════ */}
        {activeTab === "architecture" && (
          <div className="space-y-5">
            {/* FIPS 205 Parameters */}
            <section className="glass-card space-y-4 rounded-2xl p-6">
              <h2 className="font-display text-lg font-semibold text-white">
                1. NIST FIPS 205 §11.2 SLH-DSA-SHA2-128s Parameters
              </h2>
              <div className="grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4">
                {[
                  ["Security", "128-bit PQ (Cat 1)"],
                  ["Hash / n", "SHA-256 / 16 B"],
                  ["Hypertree", "h=63, d=7, h'=9"],
                  ["FORS", "k=14 trees, a=12"],
                  ["WOTS+", "w=16 (len=35)"],
                  ["Digest m", "30 B (168+54+9 b)"],
                  ["Public Key", "32 B (seed||root)"],
                  ["Signature", "7,856 B"],
                ].map(([k, v]) => (
                  <div key={k} className="rounded-xl border border-white/10 bg-[#0A101D] p-3">
                    <div className="text-[#9EB0CE]">{k}</div>
                    <div className="mt-1 font-semibold text-white">{v}</div>
                  </div>
                ))}
              </div>
              <p className="text-sm leading-relaxed text-[#D3DDF0]">
                Per FIPS 205 Section 11.2, every tweakable SHA-256 call hashes{" "}
                <code className="text-white">PK.seed (16 B) || 0x00*48 || ADRS_c (22 B) || X</code>,
                where the first 64 bytes fill exactly one SHA-256 compression block (allowing cached
                midstate signing in TypeScript) and the standardized 22-byte compressed address is{" "}
                <code className="text-white">
                  layer (1 B) || tree (8 B BE) || type (1 B) || keypair (4 B BE) || chain/height (4
                  B BE) || hash/index (4 B BE)
                </code>
                . All fields stay positive inside BCH ScriptNums (<code className="text-white">tree &lt; 2^54</code>).
                Pure mode (<code className="text-white">ctx = &quot;&quot;</code>) prepends{" "}
                <code className="text-white">0x00 0x00</code> to the 32-byte sighash{" "}
                <code className="text-white">M</code>; since <code className="text-white">m = 30 &le; 32</code>,
                MGF1 completes in a single SHA-256 call (<code className="text-white">counter = 0</code>).
              </p>
            </section>

            {/* May 2026 VM Limits & Engineering */}
            <section className="glass-card space-y-4 rounded-2xl p-6">
              <h2 className="font-display text-lg font-semibold text-white">
                2. May 2026 VM Density Limits &amp; Script Optimizations
              </h2>
              <p className="text-sm leading-relaxed text-[#D3DDF0]">
                Under BCH May 2026 (<code className="text-white">BCH_2026_05</code>) standard relay
                rules, every input&apos;s execution budget scales linearly with{" "}
                <code className="text-white">densityControlLength = 41 + scriptSig.length</code>:
              </p>
              <pre className="overflow-x-auto rounded-xl border border-white/10 bg-[#070B14] p-4 font-mono text-xs leading-relaxed text-[#24DDA2]">
{`scriptSig          = <7856 B sig> <1412 B redeemScript> = 9,274 B  (max 10,000 B)
stdMaxHashIters    = floor((41 + 9274) / 2)             = 4,657    (consensus: 32,602)
stdMaxOpCost       = (41 + 9274) * 800                  = 7,452,000
Mainnet Proof #2   = 4,179 hashes (+478 headroom) | 6.80M op cost (+654K headroom) | 44 stack`}
              </pre>
              <ul className="space-y-2 text-sm leading-relaxed text-[#D3DDF0]">
                <li>
                  <strong className="text-white">5-Step Chunked WOTS+ Jump Table (474 B):</strong> A
                  naive <code className="text-white">OP_BEGIN/OP_UNTIL</code> WOTS+ inner loop hits
                  ~8.70M op cost (over standard limit). Replacing it with{" "}
                  <code className="text-white">C_0..C_15</code> cuts cost to ~6.8–7.1M while keeping
                  474 B of script weight that preserves ~96.7% first-try standard relay pass rate
                  (shrinking the table to a 45 B loop drops <code className="text-white">scriptSig</code>{" "}
                  budget by 214 hashes / 343K op cost and cuts first-try pass rate to 63.3%).
                </li>
                <li>
                  <strong className="text-white">Hierarchical OP_SPLIT:</strong> Slicing{" "}
                  <code className="text-white">7856 → 16 + 2912 + 4928 → 208 / 704 → 560 + 144</code>{" "}
                  prevents quadratic stack-push cost from repeatedly peeling 16 bytes off a 7.8 KB
                  blob.
                </li>
                <li>
                  <strong className="text-white">Automated Standard-VM addrnd Retry:</strong> ~3–4%
                  of random signatures have low WOTS+ nibbles that exceed 4,657 standard hash
                  iterations (consensus allows 32,602). Before broadcast, the worker evaluates every
                  input in <code className="text-white">@bitauth/libauth</code>{" "}
                  <code className="text-white">createVirtualMachineBch2026(true)</code> and retries
                  with fresh CSPRNG 16-byte <code className="text-white">addrnd</code> until
                  standard-valid (mean ~1.04 attempts).
                </li>
              </ul>
            </section>

            {/* Inline BIP-143 CashTokens Sighash */}
            <section className="glass-card space-y-4 rounded-2xl p-6">
              <h2 className="font-display text-lg font-semibold text-white">
                3. Inline BIP-143 CashTokens Sighash (0x61) &amp; Edge Cases
              </h2>
              <pre className="overflow-x-auto rounded-xl border border-white/10 bg-[#070B14] p-4 font-mono text-xs leading-relaxed text-[#D3DDF0]">
{`M = HASH256(
  LE4(nVersion) || hashPrevouts || hashUtxos || hashSequence ||
  outpoint (txid || LE4(vout)) ||
  inputTokenPrefix || CompactSize(len(activeBytecode)) || activeBytecode ||
  LE8(utxoValue) || LE4(nSequence) || hashOutputs || LE4(nLockTime) || 0x61000000
)`}
              </pre>
              <ul className="space-y-2 text-sm leading-relaxed text-[#D3DDF0]">
                <li>
                  <strong className="text-white">Top-level OP_ACTIVEBYTECODE:</strong> Calling{" "}
                  <code className="text-white">OP_ACTIVEBYTECODE</code> inside an{" "}
                  <code className="text-white">OP_INVOKE</code> subroutine returns the subroutine
                  bytecode rather than the outer redeemScript, so BIP-143 preimage assembly stays
                  inlined at top level.
                </li>
                <li>
                  <strong className="text-white">64-bit CompactSize &amp; INT64_MAX:</strong>{" "}
                  <code className="text-white">FN_CSIZE64</code> handles all 4 widths up to{" "}
                  <code className="text-white">2^63 - 1</code>. Its 64-bit branch uses{" "}
                  <code className="text-white">&lt;8&gt; OP_NUM2BIN</code> safely because CHIP-2022-02
                  CashTokens consensus caps fungible token amounts at signed{" "}
                  <code className="text-white">INT64_MAX = 9,223,372,036,854,775,807</code> (bit 63
                  is always 0).
                </li>
                <li>
                  <strong className="text-white">0x30 vs 0x10 Introspection Anti-Malleability:</strong>{" "}
                  BCH native introspection returns identical values for pure FT (
                  <code className="text-white">0x10</code>) and FT + empty-commitment immutable NFT
                  (<code className="text-white">0x30</code>). To eliminate third-party NFT burn/move
                  malleability, the spend builder never emits an ambiguous{" "}
                  <code className="text-white">0x30</code> output — it automatically splits such
                  transfers/change into two unambiguous outputs (pure FT{" "}
                  <code className="text-white">0x10</code> + standalone immutable NFT{" "}
                  <code className="text-white">0x20</code>) while retaining input-only recovery for
                  externally deposited <code className="text-white">0x30</code> UTXOs.
                </li>
              </ul>
            </section>

            {/* Key Derivation & Browser Security */}
            <section className="glass-card space-y-4 rounded-2xl p-6">
              <h2 className="font-display text-lg font-semibold text-white">
                4. Deterministic Key Derivation &amp; Isolation Model
              </h2>
              <pre className="overflow-x-auto rounded-xl border border-white/10 bg-[#070B14] p-4 font-mono text-xs leading-relaxed text-[#D3DDF0]">
{`// Mode A — Standalone 12-Word BIP-39 Seed (@bitauth/libauth)
bip39Seed64    = PBKDF2-HMAC-SHA512(NFKD(mnemonic), "mnemonic" || NFKD(pass), 2048)
masterSecret64 = HMAC-SHA512("BCH-SPHINCS-VAULT-MNEMONIC-v1", bip39Seed64)

// Mode B — Wallet-Anchored + Quantum Passphrase (double-sign determinism check)
walletAnchor32 = SHA256("BCH-SPHINCS-VAULT-ANCHOR-v1" || sigBytes)
masterSecret64 = scrypt(NFKD(passphrase), "BCH-SPHINCS-VAULT-ANCHOR-v1" || walletAnchor32, N=32768, r=8, p=1)

// Per-Vault FIPS 205 Seed (gap-limit discovery up to index 256)
seed48(i)      = HMAC-SHA512(masterSecret64, "BCH-SPHINCS-VAULT-DERIVE-v1|" || network || "|v2-cashtokens|" || BE4(i))[0..48]`}
              </pre>
              <p className="text-sm leading-relaxed text-[#D3DDF0]">
                All secret derivation, SLH-DSA signing, AES-256-GCM backup encryption (with AAD
                bound to <code className="text-white">network|version|pubkey</code>), and{" "}
                <code className="text-white">@bitauth/libauth</code> VM verification run inside an
                isolated Web Worker. Responses are served with per-request cryptographic nonce CSP (
                <code className="text-white">
                  script-src &apos;self&apos; &apos;nonce-...&apos; &apos;strict-dynamic&apos;
                  &apos;wasm-unsafe-eval&apos;
                </code>
                ), <code className="text-white">X-Frame-Options: DENY</code>, and self-hosted fonts.
              </p>
            </section>
          </div>
        )}
      </main>

      <footer className="relative z-10 mt-8 border-t border-white/10 bg-[#070B14]/80">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-2 px-4 py-4 text-xs text-[#9EB0CE] sm:px-6">
          <span>SphincsVault · FIPS 205 SLH-DSA-128s · Zero secp256k1</span>
          <Link href="/" className="font-mono hover:text-[#24DDA2]">
            sphincsvault.cash
          </Link>
        </div>
      </footer>
    </div>
  );
}
