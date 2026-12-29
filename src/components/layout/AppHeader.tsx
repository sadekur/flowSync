import Link from "next/link";
import { Avatar } from "@/components/ui/Avatar";
import { LogoutButton } from "./LogoutButton";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { EmailVerificationBanner } from "./EmailVerificationBanner";
import type { User } from "@/types/api";

export function AppHeader({ user }: { user: User }) {
  return (
    <>
      <header className="flex items-center justify-between gap-4 border-b border-line bg-surface px-6 py-3">
        <Link href="/dashboard" className="text-lg font-semibold tracking-tight">
          FlowSync
        </Link>
        <div className="flex items-center gap-4 text-sm">
          <NotificationBell />
          <span className="flex min-w-0 items-center gap-2">
            <Avatar id={user._id} name={user.name} size="md" />
            <span className="hidden max-w-40 truncate sm:inline">{user.name}</span>
          </span>
          <LogoutButton />
        </div>
      </header>
      {!user.emailVerifiedAt && <EmailVerificationBanner email={user.email} />}
    </>
  );
}
