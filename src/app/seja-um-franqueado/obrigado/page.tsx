import type { Metadata } from "next";
import { buildPrivatePageMetadata } from "@/lib/seo/metadata";
import ThankYouFranchise from "./ThankYouFranchise";

export const metadata: Metadata = buildPrivatePageMetadata({
  title: "Solicitação Recebida | Franquia Europcar Brasil",
  description:
    "Recebemos o seu interesse em abrir uma franquia Europcar. Nossa equipe de expansão entrará em contato.",
});

export default function ObrigadoFranquiaPage() {
  return <ThankYouFranchise />;
}
