export interface ScanSourceResult {
  name: string
  status: "ok" | "timeout" | "failed"
  durationMs: number
}

export interface TrendScanStatus {
  id: string
  stage: "collecting" | "analyzing" | "saving" | "completed" | "failed"
  totalSources: number
  sources: ScanSourceResult[]
  result?: { candidates: number; evidence: number }
  error?: string
}
