import { useCallback, useEffect, useState } from "react";

type NotificationItem = {
  id: string;
  session_id: string | null;
  notification_type: string;
  message: string;
  created_at: string;
  read_at: string | null;
};

type Props = { token: string };

async function responseError(response: Response): Promise<string> {
  try {
    const data = await response.json();
    return typeof data.detail === "string" ? data.detail : "The request could not be completed.";
  } catch {
    return "The request could not be completed.";
  }
}

export default function NotificationCenter({ token }: Props) {
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [listResponse, countResponse] = await Promise.all([
        fetch("/api/notifications?limit=30", { headers }),
        fetch("/api/notifications/unread-count", { headers }),
      ]);
      if (!listResponse.ok) throw new Error(await responseError(listResponse));
      if (!countResponse.ok) throw new Error(await responseError(countResponse));
      const [list, count] = await Promise.all([listResponse.json(), countResponse.json()]);
      setItems(list as NotificationItem[]);
      setUnreadCount((count as { unread_count: number }).unread_count);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load notifications.");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { void refresh(); }, [refresh]);

  async function markRead(notification: NotificationItem) {
    if (notification.read_at) return;
    try {
      const response = await fetch(`/api/notifications/${notification.id}/read`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) throw new Error(await responseError(response));
      const updated = (await response.json()) as NotificationItem;
      setItems((current) => current.map((item) => item.id === updated.id ? updated : item));
      setUnreadCount((current) => Math.max(0, current - 1));
    } catch (readError) {
      setError(readError instanceof Error ? readError.message : "Could not mark notification as read.");
    }
  }

  return (
    <div className="notification-center">
      <button
        className="notification-trigger"
        type="button"
        aria-expanded={open}
        onClick={() => {
          const nextOpen = !open;
          setOpen(nextOpen);
          if (nextOpen) void refresh();
        }}
      >
        Notifications
        {unreadCount > 0 && <span className="notification-badge">{unreadCount > 99 ? "99+" : unreadCount}</span>}
      </button>
      {open && (
        <section className="notification-popover" aria-label="Notifications">
          <header className="notification-popover-header">
            <h2>Updates</h2>
            <button className="text-button" type="button" onClick={() => void refresh()}>Refresh</button>
          </header>
          {error && <p className="form-error" role="alert">{error}</p>}
          {loading ? <p className="empty-state">Loading notifications…</p> : items.length === 0 ? (
            <p className="empty-state">You’re all caught up.</p>
          ) : (
            <div className="notification-list">
              {items.map((item) => (
                <article className={`notification-item${item.read_at ? " notification-read" : ""}`} key={item.id}>
                  <div>
                    <p>{item.message}</p>
                    <time dateTime={item.created_at}>{new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(item.created_at))}</time>
                  </div>
                  {!item.read_at && <button className="text-button" type="button" onClick={() => void markRead(item)}>Mark read</button>}
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
