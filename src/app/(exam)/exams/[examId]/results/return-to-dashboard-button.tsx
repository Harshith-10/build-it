"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

interface ReturnToDashboardButtonProps {
  href?: string;
  label?: string;
}

export function ReturnToDashboardButton({
  href = "/exams",
  label = "Return to Dashboard",
}: ReturnToDashboardButtonProps) {
  const router = useRouter();

  const handleReturn = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch((err) => {
        console.error(
          `Error attempting to exit full-screen mode: ${err.message} (${err.name})`,
        );
      });
    }
    router.push(href);
  };

  return <Button onClick={handleReturn}>{label}</Button>;
}
