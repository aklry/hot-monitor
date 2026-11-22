import { useEffect, useRef, useState } from "react"
import { adminTokenEvent, type TokenRequest } from "./api/admin-token"

export function AdminTokenDialog() {
  const [request, setRequest] = useState<TokenRequest | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const open = (event: Event) => setRequest((event as CustomEvent<TokenRequest>).detail)
    window.addEventListener(adminTokenEvent, open)
    return () => window.removeEventListener(adminTokenEvent, open)
  }, [])
  useEffect(() => {
    if (request) dialog.current?.showModal()
  }, [request])
  if (!request) return null

  function finish(token: string | null) {
    dialog.current?.close()
    request?.finish(token)
    setRequest(null)
  }

  return (
    <dialog ref={dialog} aria-labelledby="admin-title" onCancel={() => finish(null)}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          finish(String(new FormData(event.currentTarget).get("token")).trim())
        }}
      >
        <h2 id="admin-title">Administrator access</h2>
        {request.rejected && (
          <p role="alert">The token was rejected. Enter the current server token.</p>
        )}
        <label className="field">
          Administrator token
          <input autoFocus required name="token" type="password" autoComplete="off" />
        </label>
        <div className="row-actions">
          <button type="button" onClick={() => finish(null)}>
            Cancel
          </button>
          <button type="submit">Continue</button>
        </div>
      </form>
    </dialog>
  )
}
