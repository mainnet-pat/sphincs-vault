import type { Metadata } from "next";
import { DocsPageClient } from "@/components/DocsPageClient";

export const metadata: Metadata = {
  title: "Docs & Script Reference — SphincsVault",
  description:
    "Complete opcode reference, annotated BCH Script walkthrough, high-level overview, and low-level cryptographic architecture for SphincsVault (FIPS 205 SLH-DSA-SHA2-128s on Bitcoin Cash).",
};

export default function DocsPage() {
  return <DocsPageClient />;
}
