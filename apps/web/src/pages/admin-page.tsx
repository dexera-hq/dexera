import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  AnimatedToastStack,
  useAnimatedToastStack,
} from "@/components/motion/animated-toast-stack";
import type { ButtonState } from "@/components/motion/button";
import { useAccess } from "@/lib/access-context";
import { apiFetch } from "@/lib/api";
import { authClient } from "@/lib/auth-client";
import { humanizeError } from "@/lib/errors";
import { isValidEmail } from "@/lib/forms";
import { getLocale, m } from "@/lib/i18n";

import { AdminFilters, AdminHeader, AdminSummary, AdminToolbar } from "./admin-controls";
import type {
  AdminAction,
  Role,
  Status,
  StatusFilter,
  WaitlistResponse,
  WaitlistRow,
} from "./admin-types";
import { AdminWaitlistTable } from "./admin-waitlist-table";

export function AdminPage() {
  const navigate = useNavigate();
  const { refresh } = useAccess();
  const toast = useAnimatedToastStack({ limit: 4 });
  const { showToast } = toast;
  const [rows, setRows] = useState<WaitlistRow[]>([]);
  const [counts, setCounts] = useState<Partial<Record<Status, number>>>({});
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<Role>("member");
  const [inviteState, setInviteState] = useState<ButtonState>("idle");
  const [inviteError, setInviteError] = useState("");
  const requestController = useRef<AbortController | null>(null);
  const loadingMore = useRef(false);

  const load = useCallback(
    async (cursor?: string, append = false) => {
      if (append && loadingMore.current) return;
      requestController.current?.abort();
      const controller = new AbortController();
      requestController.current = controller;
      loadingMore.current = append;
      setLoading(true);
      const parameters = new URLSearchParams({ limit: "25" });
      if (status !== "all") parameters.set("status", status);
      if (search.trim()) parameters.set("search", search.trim());
      if (cursor) parameters.set("cursor", cursor);
      try {
        const result = await apiFetch<WaitlistResponse>(`/admin/waitlist?${parameters}`, {
          signal: controller.signal,
        });
        setRows((current) => (append ? [...current, ...result.items] : result.items));
        setCounts(result.counts);
        setNextCursor(result.nextCursor);
      } catch (error) {
        if (!(error instanceof Error && error.name === "AbortError")) {
          showToast({
            title: m.admin_load_failed(),
            description: humanizeError(error),
            status: "error",
          });
        }
      } finally {
        if (requestController.current === controller) {
          requestController.current = null;
          setLoading(false);
        }
        if (append) loadingMore.current = false;
      }
    },
    [search, showToast, status],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 220);
    return () => {
      window.clearTimeout(timer);
      requestController.current?.abort();
    };
  }, [load]);

  const action = useCallback<AdminAction>(
    async (id, path, body, method = "POST") => {
      setBusyId(id);
      try {
        await apiFetch(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
        showToast({ title: m.admin_access_updated(), status: "success" });
        await load();
      } catch (error) {
        showToast({
          title: m.admin_action_failed(),
          description: humanizeError(error),
          status: "error",
        });
      } finally {
        setBusyId(null);
      }
    },
    [load, showToast],
  );

  async function sendDirectInvite(event: FormEvent) {
    event.preventDefault();
    if (!isValidEmail(inviteEmail)) {
      setInviteError(m.error_invalid_email());
      setInviteState("error");
      return;
    }
    setInviteState("loading");
    setInviteError("");
    try {
      await apiFetch("/admin/invitations", {
        method: "POST",
        body: JSON.stringify({ email: inviteEmail, role: inviteRole, locale: getLocale() }),
      });
      setInviteState("success");
      setInviteEmail("");
      showToast({ title: m.admin_invitation_sent(), status: "success" });
    } catch (error) {
      setInviteState("error");
      setInviteError(humanizeError(error));
      showToast({
        title: m.admin_invitation_failed(),
        description: humanizeError(error),
        status: "error",
      });
    }
  }

  async function signOut() {
    await authClient.signOut();
    await refresh();
    navigate("/", { replace: true });
  }

  return (
    <main className="min-h-dvh bg-[#f5f5f2] p-5 text-[#050505] sm:p-8 lg:p-10">
      <AdminHeader signOut={signOut} />
      <AdminSummary counts={counts} setStatus={setStatus} />
      <AdminToolbar
        invite={{
          email: inviteEmail,
          error: inviteError,
          role: inviteRole,
          state: inviteState,
        }}
        setEmail={(email) => {
          setInviteEmail(email);
          setInviteError("");
          if (inviteState === "error") setInviteState("idle");
        }}
        setRole={setInviteRole}
        sendInvite={sendDirectInvite}
        search={search}
        setSearch={setSearch}
      />
      <AdminFilters status={status} setStatus={setStatus} />
      <AdminWaitlistTable
        rows={rows}
        loading={loading}
        busyId={busyId}
        nextCursor={nextCursor}
        loadMore={(cursor) => load(cursor, true)}
        action={action}
      />
      <AnimatedToastStack
        toasts={toast.toasts}
        onDismiss={toast.dismissToast}
        position="bottom-right"
        fixed
        classNames={{ surface: "rounded-none border-[#d8d8d2] bg-white" }}
      />
    </main>
  );
}
