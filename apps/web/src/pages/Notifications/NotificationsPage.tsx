import { useEffect, useState } from "react"
import { apiGet, apiPatch, apiPost } from "$/api/client"
import type { NotificationRecord } from "$/types"
import "./NotificationsPage.css"

function isBatchAggregate(item: NotificationRecord) {
  return item.batchId && item.message.includes("\n")
}

export function NotificationsPage() {
  const [items, setItems] = useState<NotificationRecord[]>([])
  const load = () => apiGet<NotificationRecord[]>("/notifications").then(setItems)

  useEffect(() => {
    void load()
  }, [])

  return (
    <section className="notifications-page">
      <div className="list-panel">
        {items.map((item) => (
          <article key={item.id} className="record-row">
            <div>
              <strong>{item.title}</strong>
              {isBatchAggregate(item) ? (
                <ul className="batch-summary">
                  {item.message.split("\n").map((line) => (
                    <li key={line}>{line.replace(/^\d+\.\s*/, "")}</li>
                  ))}
                </ul>
              ) : (
                <p>{item.message}</p>
              )}
              {item.relatedItem && (
                <a
                  className="article-link"
                  href={item.relatedItem.url}
                  target="_blank"
                  rel="noreferrer"
                >
                  {item.relatedItem.title}
                </a>
              )}
              {item.relatedItem?.summary && (
                <p className="article-summary">{item.relatedItem.summary}</p>
              )}
              <small>
                {item.channel} / {item.status}
                {item.readAt ? " / read" : ""}
                {item.error ? ` / ${item.error}` : ""}
              </small>
            </div>
            <div className="row-actions">
              <button
                disabled={Boolean(item.readAt)}
                onClick={async () => {
                  await apiPatch(`/notifications/${item.id}/read`)
                  await load()
                }}
              >
                Read
              </button>
              {item.channel === "email" && ["pending", "failed"].includes(item.status) && (
                <button
                  onClick={async () => {
                    await apiPost(`/notifications/${item.id}/retry`)
                    await load()
                  }}
                >
                  Retry
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}
