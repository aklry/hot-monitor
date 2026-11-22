const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:4000"

async function request<T>(path: string, method: string, body?: unknown): Promise<T> {
  if (method === "GET") return readResponse<T>(await fetch(API_BASE + path))
  const response = await fetch(API_BASE + path, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
  return readResponse<T>(response)
}

export const apiGet = <T>(path: string) => request<T>(path, "GET")
export const apiPost = <T>(path: string, body?: unknown) => request<T>(path, "POST", body)
export const apiPatch = <T>(path: string, body?: unknown) => request<T>(path, "PATCH", body)
export const apiDelete = <T>(path: string) => request<T>(path, "DELETE")

export function notificationStream() {
  if (typeof EventSource === "undefined") {
    return null
  }

  return new EventSource(`${API_BASE}/notifications/stream`)
}

async function readResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const text = await response.text()
    throw new Error(readErrorMessage(text) || `HTTP ${response.status}`)
  }
  return (await response.json()) as T
}

function readErrorMessage(text: string): string {
  if (!text) {
    return ""
  }

  try {
    const parsed = JSON.parse(text) as { message?: unknown; error?: unknown }
    if (typeof parsed.message === "string") {
      return parsed.message
    }
    if (Array.isArray(parsed.message)) {
      return parsed.message.join("; ")
    }
    if (typeof parsed.error === "string") {
      return parsed.error
    }
  } catch {
    return text
  }

  return text
}
