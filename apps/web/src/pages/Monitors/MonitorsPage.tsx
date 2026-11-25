import { type FormEvent, useEffect, useState } from "react"
import { apiDelete, apiGet, apiPatch, apiPost } from "$/api/client"
import type { MonitorKeyword } from "$/types"
import "./MonitorsPage.css"

export function MonitorsPage() {
  const [monitors, setMonitors] = useState<MonitorKeyword[]>([])
  const [keyword, setKeyword] = useState("")
  const [scope, setScope] = useState("ai programming")
  const [message, setMessage] = useState("")

  const load = () => apiGet<MonitorKeyword[]>("/monitors").then(setMonitors)

  useEffect(() => {
    void load().catch((error: Error) => setMessage(error.message))
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    await apiPost("/monitors", { keyword, scope, checkIntervalMinutes: 10, enabled: true })
    setKeyword("")
    await load()
  }

  async function run(id: string) {
    setMessage("Running monitor...")
    const result = await apiPost<{ candidates: number; analyzed: number; notifications: number }>(
      `/monitors/${id}/run-now`
    )
    setMessage(
      `Candidates ${result.candidates}, analyzed ${result.analyzed}, notifications ${result.notifications}`
    )
  }

  return (
    <section className="monitors-page">
      <form
        className="panel form-grid"
        onSubmit={(event) => submit(event).catch((error: Error) => setMessage(error.message))}
      >
        <label>
          Keyword
          <input value={keyword} onChange={(event) => setKeyword(event.target.value)} required />
        </label>
        <label>
          Scope
          <input value={scope} onChange={(event) => setScope(event.target.value)} required />
        </label>
        <button className="primary">Add monitor</button>
      </form>

      {message && <div className="notice">{message}</div>}

      <div className="list-panel">
        {monitors.map((monitor) => (
          <article key={monitor.id} className="record-row">
            <div>
              <strong>{monitor.keyword}</strong>
              <p>{monitor.scope}</p>
              <small>Every {monitor.checkIntervalMinutes} minutes</small>
            </div>
            <div className="row-actions">
              <button
                onClick={() => run(monitor.id).catch((error: Error) => setMessage(error.message))}
              >
                Run
              </button>
              <button
                onClick={() =>
                  apiPatch(`/monitors/${monitor.id}`, { enabled: !monitor.enabled })
                    .then(load)
                    .catch((error: Error) => setMessage(error.message))
                }
              >
                {monitor.enabled ? "Pause" : "Enable"}
              </button>
              <button
                onClick={() =>
                  apiDelete(`/monitors/${monitor.id}`)
                    .then(load)
                    .catch((error: Error) => setMessage(error.message))
                }
              >
                Delete
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}
