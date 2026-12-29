"use client";

import { Avatar } from "@/components/ui/Avatar";
import { useAppSelector } from "@/store/hooks";
import type { User } from "@/types/api";

// Shows which workspace members currently have this project open. Backed by
// Redis presence (per project room): the join ack seeds the snapshot, then
// user:online / user:offline keep it live.
export function PresenceList({
  projectId,
  members,
  currentUserId,
}: {
  projectId: string;
  members: User[];
  currentUserId: string;
}) {
  const onlineUserIds = useAppSelector((s) => s.presence.onlineUserIds);
  const joined = useAppSelector((s) => s.socket.joinedProjectId === projectId);

  // Before the room is confirmed there is nothing truthful to show.
  if (!joined) return null;

  const onlineOthers = members.filter((member) => member._id !== currentUserId && onlineUserIds.includes(member._id));

  return (
    <section className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <h2 className="font-medium">Online now</h2>
      {onlineOthers.length === 0 ? (
        <p className="text-muted">No one else is viewing this project right now.</p>
      ) : (
        <ul className="flex flex-wrap gap-x-3 gap-y-1">
          {onlineOthers.map((member) => (
            <li key={member._id} className="flex items-center gap-1.5">
              <Avatar id={member._id} name={member.name} />
              {member.name}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
