import { askForAdminToken } from "./admin-token"
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:4000"

let adminToken: string | null = null

async function request<T>(path: string, method: string, body?: unknown): Promise<T> {
  const privileged = method !== "GET" || path === "/settings"
  if (!privileged) return readResponse<T>(await fetch(API_BASE + path))
  const payload = body === undefined ? undefined : JSON.stringify(body)
  let token = adminToken
  for (;;) {
    const headers = new Headers()
    if (payload !== undefined) headers.set("content-type", "application/json")
    if (token) headers.set("authorization", "Bearer " + token)
    const response = await fetch(API_BASE + path, {
      method,
      headers,
      body: payload,
      redirect: "error"
    })
    if (response.status !== 401) return readResponse<T>(response)
    if (adminToken === token) adminToken = null
    const url = new URL(API_BASE, window.location.href)
    if (
      !window.isSecureContext ||
      (url.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    ) {
      throw new Error("Use HTTPS for both the web app and the API to enter an administrator token.")
    }
    token = adminToken ?? (await askForAdminToken(Boolean(token)))
    if (!token) throw new Error("Administrator access cancelled")
    adminToken = token
  }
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
