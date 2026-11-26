import { type FormEvent, useEffect, useState } from "react"
import { apiDelete, apiGet, apiPatch, apiPost } from "$/api/client"
import type { SourceRecord } from "$/types"
import "./SourcesPage.css"

function SourceEditor({
  source,
  onSave,
  onCancel
}: {
  source: SourceRecord
  onSave: (updated: SourceRecord) => void
  onCancel: () => void
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const fields = new FormData(event.currentTarget)
    const name = String(fields.get("name")).trim()
    const weight = Number(fields.get("weight"))
    const url = String(fields.get("url") ?? "").trim()
    const changes: Partial<Pick<SourceRecord, "name" | "weight" | "url">> = {}
    if (name !== source.name) changes.name = name
    if (weight !== source.weight) changes.weight = weight
    if (source.type === "rss" && url !== source.url) changes.url = url
    if (!Object.keys(changes).length) return onCancel()
    setSaving(true)
    setError("")
    try {
      onSave(await apiPatch<SourceRecord>(`/sources/${source.id}`, changes))
    } catch (cause) {
      setError((cause as Error).message)
      setSaving(false)
    }
  }

  return (
    <form className="source-editor" aria-label={`Edit ${source.name}`} onSubmit={save}>
      <fieldset disabled={saving}>
        <legend>Edit source</legend>
        <label>
          Name
          <input name="name" defaultValue={source.name} autoFocus required />
        </label>
        {source.type === "rss" && (
          <label>
            RSS URL
            <input name="url" type="url" defaultValue={source.url} required />
          </label>
        )}
        <label>
          Weight
          <input
            name="weight"
            type="number"
            min="0"
            max="100"
            defaultValue={source.weight}
            required
          />
        </label>
        {error && <div role="alert">{error}</div>}
        <div className="row-actions">
          <button className="primary">{saving ? "Saving…" : "Save"}</button>
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
        </div>
      </fieldset>
    </form>
  )
}

export function SourcesPage() {
  const [sources, setSources] = useState<SourceRecord[]>([])
  const [name, setName] = useState("")
  const [url, setUrl] = useState("")
  const [message, setMessage] = useState("")
  const [pendingDelete, setPendingDelete] = useState<SourceRecord | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)

  const load = () => apiGet<SourceRecord[]>("/sources").then(setSources)

  useEffect(() => {
    void load().catch((error: Error) => setMessage(error.message))
  }, [])

  async function add(event: FormEvent) {
    event.preventDefault()
    await apiPost("/sources/rss", { name, url, weight: 50 })
    setName("")
    setUrl("")
    await load()
  }

  async function confirmDelete() {
    if (!pendingDelete) return
    const source = pendingDelete
    setPendingDelete(null)

    try {
      await apiDelete(`/sources/${source.id}`)
      setMessage(`${source.name} deleted`)
      await load()
    } catch (error) {
      setMessage(`${source.name}: ${(error as Error).message}`)
    }
  }

  return (
    <section className="sources-page">
      <form
        className="panel form-grid"
        onSubmit={(event) => add(event).catch((error: Error) => setMessage(error.message))}
      >
        <label>
          RSS name
          <input value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label>
          RSS URL
          <input value={url} onChange={(event) => setUrl(event.target.value)} required />
        </label>
        <button className="primary">Add RSS</button>
      </form>
      {message && <div className="notice">{message}</div>}
      <div className="list-panel">
        {sources.map((source) => (
          <article key={source.id} className="record-row">
            {source.id === editingId ? (
              <SourceEditor
                source={source}
                onCancel={() => setEditingId(null)}
                onSave={(updated) => {
                  setSources((current) =>
                    current.map((item) => (item.id === updated.id ? updated : item))
                  )
                  setMessage(`${updated.name} saved`)
                  setEditingId(null)
                }}
              />
            ) : (
              <>
                <div>
                  <strong>{source.name}</strong>
                  <p>{source.url ?? source.type}</p>
                  <small>weight {source.weight}</small>
                </div>
                <div className="row-actions">
                  <button
                    disabled={editingId !== null}
                    onClick={() => {
                      setMessage("")
                      setEditingId(source.id)
                    }}
                  >
                    Edit
                  </button>
                  <button
                    onClick={async () => {
                      try {
                        const result = await apiPost<{ count: number }>(
                          `/sources/${source.id}/test`,
                          {
                            query: "ai"
                          }
                        )
                        setMessage(`${source.name}: ${result.count} sample items`)
                      } catch (error) {
                        setMessage(`${source.name}: ${(error as Error).message}`)
                      }
                    }}
                  >
                    Test
                  </button>
                  <button
                    onClick={() =>
                      apiPatch(`/sources/${source.id}`, { enabled: !source.enabled })
                        .then(load)
                        .catch((error: Error) => setMessage(error.message))
                    }
                  >
                    {source.enabled ? "Disable" : "Enable"}
                  </button>
                  <button className="danger" onClick={() => setPendingDelete(source)}>
                    Delete
                  </button>
                </div>
              </>
            )}
          </article>
        ))}
      </div>

      {pendingDelete && (
        <div className="modal-overlay" onClick={() => setPendingDelete(null)}>
          <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
            <h3>Delete source</h3>
            <p>
              Are you sure you want to delete <strong>{pendingDelete.name}</strong>? This also
              removes all collected items from it.
            </p>
            <div className="modal-actions">
              <button onClick={() => setPendingDelete(null)}>Cancel</button>
              <button className="danger" onClick={() => void confirmDelete()}>
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
