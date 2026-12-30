import React from "react";
import { redirect } from "next/navigation";
import { AuthGuardError, requireStaff } from "@/lib/auth/guards";
import { getTodaySaoPauloDateString } from "@/types/appointment";
import {
  getDayAvailabilityDetailAction,
  getMonthAvailabilitySummaryAction,
} from "@/app/actions/availability-actions";
import { AvailabilityManager } from "@/components/availability/availability-manager";

export const dynamic = "force-dynamic";

export default async function DisponibilidadePage() {
  try {
    await requireStaff();
  } catch (error) {
    if (error instanceof AuthGuardError && error.status === 401) {
      redirect("/login?redirect=/disponibilidade");
    }
    redirect("/");
  }

  const todayStr = getTodaySaoPauloDateString();
  const [year, month] = todayStr.split("-").map(Number);

  const [monthRes, dayRes] = await Promise.all([
    getMonthAvailabilitySummaryAction(year, month, "staff", false),
    getDayAvailabilityDetailAction(todayStr, true),
  ]);

  return (
    <AvailabilityManager
      initialDate={todayStr}
      initialMonthSummary={monthRes.success && monthRes.data ? monthRes.data : {}}
      initialDayDetail={dayRes.success && dayRes.data ? dayRes.data : null}
    />
  );
}
