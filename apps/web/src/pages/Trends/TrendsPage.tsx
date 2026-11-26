import { type FormEvent, useEffect, useMemo, useRef, useState } from "react"
import type { TrendScanStatus } from "@hots-monitor/shared"
import { Link } from "react-router"
import { Layers, TrendingUp, Activity, Radar } from "lucide-react"
import { apiGet, apiPost } from "$/api/client"
import type { TrendTopic } from "$/types"
import "./TrendsPage.css"

type FilterKey = "all" | "high" | "recent"

type StoredTrendState = {
  scope: string
  filter: FilterKey
  trends: TrendTopic[]
}

const FILTERS: Array<{ key: FilterKey; label: string }> = [
  { key: "all", label: "全部" },
  { key: "high", label: "高热度" },
  { key: "recent", label: "最近更新" }
]

const DEFAULT_SCOPE = "ai programming"
const STORAGE_KEY = "trends-page-state"

function readStoredState(): StoredTrendState | null {
  if (typeof window === "undefined") {
    return null
  }

  const raw = window.sessionStorage.getItem(STORAGE_KEY)
  if (!raw) {
    return null
  }

  try {
    const parsed = JSON.parse(raw) as Partial<StoredTrendState>
    if (
      typeof parsed.scope === "string" &&
      (parsed.filter === "all" || parsed.filter === "high" || parsed.filter === "recent") &&
      Array.isArray(parsed.trends)
    ) {
      return {
        scope: parsed.scope,
        filter: parsed.filter,
        trends: parsed.trends as TrendTopic[]
      }
    }
  } catch {
    window.sessionStorage.removeItem(STORAGE_KEY)
  }

  return null
}

function formatRelativeTime(dateStr?: string): string {
  if (!dateStr) return ""
  const diff = Date.now() - new Date(dateStr).getTime()
  const mins = Math.floor(diff / 60_000)
  if (mins < 1) return "刚刚"
  if (mins < 60) return `${mins} 分钟前`
  const hrs = Math.floor(mins / 60)
  if (hrs < 24) return `${hrs} 小时前`
  const days = Math.floor(hrs / 24)
  return `${days} 天前`
}

function statusLabel(status?: TrendTopic["status"]) {
  const labels = {
    new: "新出现",
    surging: "快速上升",
    watching: "观察中",
    cooling: "降温中"
  }
  return labels[status ?? "watching"]
}

function formatDuration(firstSeenAt?: string, lastSeenAt?: string) {
  if (!firstSeenAt || !lastSeenAt) {
    return ""
  }

  const diff = new Date(lastSeenAt).getTime() - new Date(firstSeenAt).getTime()
  if (!Number.isFinite(diff) || diff < 0) {
    return ""
  }

  const days = Math.max(1, Math.ceil(diff / 86_400_000))
  return `持续 ${days} 天`
}

export function TrendsPage() {
  const [storedState] = useState(readStoredState)
  const [scope, setScope] = useState(storedState?.scope ?? DEFAULT_SCOPE)
  const [trends, setTrends] = useState<TrendTopic[]>(storedState?.trends ?? [])
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const [scanning, setScanning] = useState(false)
  const [loaded, setLoaded] = useState(Boolean(storedState))
  const [loading, setLoading] = useState(!storedState)
  const [filter, setFilter] = useState<FilterKey>(storedState?.filter ?? "all")

  async function load(nextScope: string) {
    try {
      const result = await apiGet<TrendTopic[]>(`/trends?scope=${encodeURIComponent(nextScope)}`)
      setTrends(result)
      setLoaded(true)
      return true
    } catch (cause) {
      setError("加载趋势列表失败：" + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!storedState) {
      void load(DEFAULT_SCOPE)
    }
  }, [storedState])

  useEffect(() => {
    if (!loaded || typeof window === "undefined") {
      return
    }

    const state: StoredTrendState = { scope, filter, trends }
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  }, [loaded, filter, scope, trends])

  async function run(event: FormEvent) {
    event.preventDefault()
    if (scanning) return
    setScanning(true)
    setMessage("")
    setError("")
    try {
      const started = performance.now()
      let job = await apiPost<TrendScanStatus>("/trends/scans", { scope })
      while (mounted.current && job.stage !== "completed" && job.stage !== "failed") {
        setMessage(
          job.stage === "collecting"
            ? `采集数据源：已完成 ${job.sources.length}/${job.totalSources}`
            : job.stage === "analyzing"
              ? "正在分析趋势…"
              : "正在保存趋势…"
        )
        await new Promise((resolve) => setTimeout(resolve, 750))
        if (!mounted.current) return
        job = await apiGet<TrendScanStatus>(`/trends/scans/${job.id}`)
      }
      if (!mounted.current) return
      const missing = job.sources
        .filter((source) => source.status !== "ok")
        .map((source) => source.name + (source.status === "timeout" ? "（超时）" : "（失败）"))
      const details = missing.length ? `；缺席来源：${missing.join("、")}` : ""
      if (!job.result || job.stage === "failed")
        throw new Error((job.error ?? "扫描失败") + details)
      if (await load(scope)) {
        const seconds = ((performance.now() - started) / 1000).toFixed(1)
        setMessage(
          `扫描完成：${job.result.candidates} 个候选，${job.result.evidence} 条证据，用时 ${seconds} 秒${details}`
        )
      } else {
        setMessage("")
      }
    } catch (cause) {
      setMessage("")
      setError("趋势扫描失败：" + (cause instanceof Error ? cause.message : String(cause)))
    } finally {
      setScanning(false)
    }
  }

  const filtered = useMemo(() => {
    if (filter === "high") {
      return trends.filter((trend) => trend.hotScore >= 70)
    }
    if (filter === "recent") {
      const cutoff = Date.now() - 24 * 60 * 60 * 1000
      return trends.filter((trend) => new Date(trend.lastSeenAt).getTime() >= cutoff)
    }
    return trends
  }, [filter, trends])

  const highCount = useMemo(() => trends.filter((trend) => trend.hotScore >= 70).length, [trends])

  const recentCount = useMemo(() => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000
    return trends.filter((trend) => new Date(trend.lastSeenAt).getTime() >= cutoff).length
  }, [trends])

  if (loading) {
    return <div className="notice">正在加载趋势数据…</div>
  }

  return (
    <div className="trends-page">
      <form className="trends-filters" onSubmit={run}>
        <label className="trends-scope-label">
          <span>监控范围</span>
          <input
            disabled={scanning}
            value={scope}
            onChange={(event) => setScope(event.target.value)}
            placeholder="输入关键词…"
          />
        </label>
        <button className="primary trends-scan-btn" type="submit" disabled={scanning}>
          {scanning ? "处理中…" : "扫描趋势"}
        </button>
      </form>

      {message && (
        <div role="status" className="notice">
          {message}
        </div>
      )}
      {error && (
        <div role="alert" className="notice">
          {error}
        </div>
      )}

      <div className="trends-filters">
        {FILTERS.map((item) => (
          <button
            key={item.key}
            type="button"
            className={`filter-pill${filter === item.key ? " active" : ""}`}
            onClick={() => setFilter(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="trends-stats">
        <div className="trends-stat">
          <div className="trends-stat-icon">
            <Layers size={18} />
          </div>
          <div>
            <div className="trends-stat-value">{trends.length}</div>
            <div className="trends-stat-label">趋势总数</div>
          </div>
        </div>
        <div className="trends-stat">
          <div className="trends-stat-icon">
            <TrendingUp size={18} />
          </div>
          <div>
            <div className="trends-stat-value">{highCount}</div>
            <div className="trends-stat-label">高热度</div>
          </div>
        </div>
        <div className="trends-stat">
          <div className="trends-stat-icon">
            <Activity size={18} />
          </div>
          <div>
            <div className="trends-stat-value">{recentCount}</div>
            <div className="trends-stat-label">近 24 小时</div>
          </div>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="trends-empty">
          <div className="trends-empty-icon">
            <Radar size={26} />
          </div>
          <p className="trends-empty-title">暂无趋势数据</p>
          <p className="trends-empty-text">请先点击「扫描趋势」来发现当前热点，或调整监控范围。</p>
        </div>
      ) : (
        <div className="trends-grid">
          {filtered.map((trend) => (
            <Link key={trend.id} to={`/trends/${trend.id}`} className="trend-card-modern">
              <div className="trend-card-header">
                <p className="trend-card-title">{trend.title}</p>
                <div className="trend-card-score">{Math.round(trend.hotScore)}</div>
              </div>

              {trend.summary && <p className="trend-card-summary">{trend.summary}</p>}

              <div className="trend-card-meta">
                <span className={`trend-status-badge status-${trend.status ?? "watching"}`}>
                  {statusLabel(trend.status)}
                </span>
                <span className="detail-meta-chip">
                  <TrendingUp size={12} /> 增长 {Math.round(trend.growthScore)}
                </span>
                <span className="source-badge">{trend.evidenceCount} 条证据</span>
                {trend.snapshots && trend.snapshots.length > 0 && (
                  <span className="source-badge">{trend.snapshots.length} 次快照</span>
                )}
                {formatDuration(trend.firstSeenAt, trend.lastSeenAt) && (
                  <span className="time-label">
                    {formatDuration(trend.firstSeenAt, trend.lastSeenAt)}
                  </span>
                )}
                <span className="time-label">{formatRelativeTime(trend.lastSeenAt)}</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
