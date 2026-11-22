export const adminTokenEvent = "hots-monitor:admin-token"
export type TokenRequest = { rejected: boolean; finish: (token: string | null) => void }
let pending: Promise<string | null> | undefined

export function askForAdminToken(rejected: boolean) {
  if (!pending) {
    pending = new Promise<string | null>((finish) => {
      window.dispatchEvent(
        new CustomEvent<TokenRequest>(adminTokenEvent, { detail: { rejected, finish } })
      )
    }).finally(() => {
      pending = undefined
    })
  }
  return pending
}
