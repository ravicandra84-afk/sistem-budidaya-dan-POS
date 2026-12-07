"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PageSkeleton } from "@/components/ui/data-states";
import { useAuth } from "@/features/auth/auth-provider";

export default function NewReceivingPage() {
  const { ready, session } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!session) return;
    // RBAC: Kasir returns to POS; all other roles return to batches.
    router.replace(session.user.role === "Kasir" ? "/pos" : "/batches");
  }, [router, session]);

  if (!ready || !session) return <PageSkeleton />;
  return <PageSkeleton />;
}
