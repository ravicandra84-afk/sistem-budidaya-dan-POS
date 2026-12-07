"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PageSkeleton } from "@/components/ui/data-states";
import { useAuth } from "@/features/auth/auth-provider";
import { V46CatalogManager } from "@/features/pos/v46-catalog-manager";

export default function PosPricesPage() {
  const { ready, session } = useAuth();
  const router = useRouter();
  // RBAC: price catalog access is limited to Owner and Admin Operasional.
  const isAllowed =
    session?.user.role === "Owner" ||
    session?.user.role === "Admin Operasional";

  useEffect(() => {
    if (!session) return;
    if (!isAllowed) {
      router.replace(session.user.role === "Kasir" ? "/pos" : "/batches");
    }
  }, [isAllowed, router, session]);

  if (!ready || !session || !isAllowed) return <PageSkeleton />;
  return <V46CatalogManager />;
}
