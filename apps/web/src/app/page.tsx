"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PageSkeleton } from "@/components/ui/data-states";
import { useAuth } from "@/features/auth/auth-provider";

export default function HomePage() {
  const { ready, session } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!ready) return;
    if (!session) {
      // Redirect unauthenticated users after auth initialization.
      router.replace("/login");
      return;
    }
    // RBAC: Kasir starts in POS; other roles start in batches.
    router.replace(session.user.role === "Kasir" ? "/pos" : "/batches");
  }, [ready, router, session]);

  if (!ready || !session) return <PageSkeleton />;
  return <PageSkeleton />;
}
