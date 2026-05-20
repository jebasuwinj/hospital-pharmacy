"use client";

import { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  CalendarDays,
  CircleDollarSign,
  FileDown,
  FileSpreadsheet,
  Home,
  Layers3,
  LogOut,
  Menu,
  Package,
  PieChart,
  RefreshCw,
  Settings,
  ShieldPlus,
  ShoppingCart,
  TrendingUp,
  UploadCloud,
  UserRound,
  WalletCards,
  XCircle
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart as RePieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";

const nav = [
  { id: "overview", label: "Overview", icon: Home },
  { id: "inventory", label: "Inventory Analysis", icon: Package },
  { id: "consumption", label: "Consumption Analysis", icon: BarChart3 },
  { id: "purchase", label: "Purchase Analysis", icon: ShoppingCart },
  { id: "financial", label: "Financial Analysis", icon: WalletCards },
  { id: "bounce", label: "Bounce Analysis", icon: PieChart },
  { id: "alerts", label: "Alerts & Notifications", icon: Bell },
  { id: "reports", label: "Reports", icon: FileDown },
  { id: "settings", label: "Settings", icon: Settings }
];

const colors = ["#315bea", "#14b86a", "#ffb020", "#ff4f6e", "#8a5cf6", "#14a7d6", "#637083", "#f97316"];

export default function DashboardApp() {
  const [user, setUser] = useState(null);
  const [loadingUser, setLoadingUser] = useState(true);
  const [showInitialSplash, setShowInitialSplash] = useState(true);
  const [view, setView] = useState("overview");
  const [data, setData] = useState(null);
  const [message, setMessage] = useState("");
  const [uploading, setUploading] = useState(false);
  const [loadingDashboard, setLoadingDashboard] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  async function loadUser() {
    try {
      const res = await fetch("/api/auth/me");
      if (!res.ok) throw new Error("Not logged in");
      const json = await res.json();
      setUser(json.user);
    } catch {
      setUser(null);
    } finally {
      setLoadingUser(false);
    }
  }

  async function loadDashboard() {
    if (!user) return;
    setLoadingDashboard(true);
    try {
      const res = await fetch("/api/dashboard");
      if (res.ok) setData(await res.json());
    } finally {
      setLoadingDashboard(false);
    }
  }

  useEffect(() => {
    loadUser();
    const timer = window.setTimeout(() => setShowInitialSplash(false), 900);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [user]);

  async function handleUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setMessage("");
    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/upload", { method: "POST", body: form });
    const json = await res.json();
    if (res.ok) {
      setMessage(`Imported ${json.success} ${json.fileType} rows from ${file.name}.`);
      await loadDashboard();
    } else {
      setMessage(json.error || "Upload failed.");
    }
    setUploading(false);
    event.target.value = "";
  }

  async function refreshDashboard() {
    setRefreshing(true);
    await loadDashboard();
    setRefreshing(false);
  }

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    setData(null);
  }

  if (loadingUser || showInitialSplash) return <AppLoader />;
  if (!user) return <Login onLogin={setUser} />;

  const activeTitle = nav.find((item) => item.id === view)?.label || "Overview";

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon"><ShieldPlus size={30} /></div>
          <div>
            <strong>Hospital Pharmacy</strong>
            <span>KPI Dashboard</span>
          </div>
        </div>

        <nav className="nav-list">
          {nav.map((item) => {
            const Icon = item.icon;
            return (
              <button key={item.id} className={view === item.id ? "nav-item active" : "nav-item"} onClick={() => setView(item.id)}>
                <Icon size={18} />
                {item.label}
              </button>
            );
          })}
        </nav>
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="title-block">
            <Menu size={24} />
            <div>
              <h1>{activeTitle}</h1>
              <p>Stock, purchase, consumption and bounce analytics</p>
            </div>
          </div>

          <div className="top-actions">
            <span className="date-chip"><CalendarDays size={16} /> Live data</span>
            <button className="ghost-btn" onClick={refreshDashboard} disabled={refreshing || loadingDashboard}>
              {refreshing ? <InlineSpinner /> : <RefreshCw size={16} />}
              Refresh
            </button>
            {user.role === "ops" && (
              <label className={uploading ? "primary-btn disabled" : "primary-btn"}>
                {uploading ? <InlineSpinner light /> : <UploadCloud size={17} />}
                {uploading ? "Importing..." : "Upload Excel/CSV"}
                <input type="file" accept=".xlsx,.xls,.csv" onChange={handleUpload} hidden disabled={uploading} />
              </label>
            )}
            <div className="profile-pill">
              <UserRound size={18} />
              <div>
                <strong>{user.fullName}</strong>
                <span>{user.role === "ops" ? "Ops User" : "Manager"}</span>
              </div>
            </div>
            <button className="icon-btn" onClick={logout} title="Logout"><LogOut size={18} /></button>
          </div>
        </header>

        {message && <div className={message.includes("failed") || message.includes("Missing") ? "notice error" : "notice"}>{message}</div>}

        {loadingDashboard && !data ? (
          <DashboardSkeleton />
        ) : !data ? (
          <EmptyState user={user} />
        ) : (
          <>
            {view === "overview" && <Overview data={data} user={user} />}
            {view !== "overview" && <DetailView view={view} data={data} user={user} onReload={loadDashboard} />}
          </>
        )}
      </main>
    </div>
  );
}

function Login({ onLogin }) {
  const [email, setEmail] = useState("ops@hospital.test");
  const [password, setPassword] = useState("ops123");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password })
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || "Login failed");
        return;
      }
      onLogin(json.user);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={submit}>
        <div className="login-mark"><ShieldPlus size={40} /></div>
        <h1>Hospital Pharmacy KPI Dashboard</h1>
        <p>Sign in to upload and analyze purchase, consumption and bounce data.</p>
        <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} disabled={submitting} /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} disabled={submitting} /></label>
        {error && <div className="notice error">{error}</div>}
        <button className="primary-btn wide" disabled={submitting}>
          {submitting ? <InlineSpinner light /> : <ShieldPlus size={17} />}
          {submitting ? "Checking access..." : "Login"}
        </button>
        {submitting && (
          <div className="login-skeleton" aria-hidden="true">
            <span />
            <span />
          </div>
        )}
        <div className="demo-users">
          <span>Ops: ops@hospital.test / ops123</span>
          <span>Manager: manager@hospital.test / manager123</span>
        </div>
      </form>
    </div>
  );
}

function EmptyState({ user }) {
  return (
    <section className="empty-state">
      <FileSpreadsheet size={54} />
      <h2>No dashboard data yet</h2>
      <p>{user.role === "ops" ? "Upload the Purchase, Consumption and Bounce Excel files to populate analytics." : "Ask an Ops user to upload the Excel files first."}</p>
    </section>
  );
}

function AppLoader() {
  return (
    <div className="app-loader">
      <div className="loader-card">
        <div className="pulse-shield">
          <ShieldPlus size={44} />
          <span />
        </div>
        <strong>Preparing pharmacy intelligence</strong>
        <p>Loading stock, purchase, consumption and bounce analytics</p>
        <div className="loader-bars">
          <i />
          <i />
          <i />
        </div>
      </div>
    </div>
  );
}

function InlineSpinner({ light = false }) {
  return <span className={light ? "inline-spinner light" : "inline-spinner"} aria-hidden="true" />;
}

function DashboardSkeleton() {
  return (
    <div className="dashboard-grid skeleton-dashboard">
      <section className="kpi-row">
        {Array.from({ length: 5 }).map((_, index) => (
          <div className="kpi-card skeleton-card" key={index}>
            <div className="skeleton-line short" />
            <div className="skeleton-line value" />
            <div className="skeleton-line" />
          </div>
        ))}
      </section>
      <div className="panel trend-panel skeleton-panel">
        <div className="skeleton-line title" />
        <div className="skeleton-chart" />
      </div>
      <div className="panel category-panel skeleton-panel">
        <div className="skeleton-line title" />
        <div className="skeleton-donut" />
        <div className="skeleton-line" />
        <div className="skeleton-line" />
      </div>
      <div className="panel alerts-panel skeleton-panel">
        <div className="skeleton-line title" />
        {Array.from({ length: 4 }).map((_, index) => <div className="skeleton-line" key={index} />)}
      </div>
      <div className="panel fast-panel skeleton-panel">
        <div className="skeleton-line title" />
        <TableSkeleton columns={3} rows={5} compact />
      </div>
      <div className="panel bounce-panel skeleton-panel">
        <div className="skeleton-line title" />
        <div className="skeleton-bars" />
      </div>
    </div>
  );
}

function TableSkeleton({ columns = 4, rows = 6, compact = false }) {
  return (
    <div className={compact ? "table-skeleton compact" : "table-skeleton"}>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div className="skeleton-row" key={rowIndex}>
          {Array.from({ length: columns }).map((_, colIndex) => (
            <span key={colIndex} className={colIndex === 0 ? "wide" : ""} />
          ))}
        </div>
      ))}
    </div>
  );
}

function Overview({ data, user }) {
  return (
    <div className="dashboard-grid">
      <section className="kpi-row">
        {data.kpis.map((kpi) => <KpiCard key={kpi.key} kpi={kpi} />)}
      </section>

      <section className="panel trend-panel">
        <div className="panel-head">
          <h2>KPI Trend Overview</h2>
          <span>Last 6 months</span>
        </div>
        <ResponsiveContainer width="100%" height={156}>
          <LineChart data={data.trend} margin={{ top: 6, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e8edf6" />
            <XAxis dataKey="month" tick={{ fontSize: 11 }} tickMargin={4} />
            <YAxis tick={{ fontSize: 11 }} width={44} />
            <Tooltip />
            <Line type="monotone" dataKey="inventoryDays" stroke="#315bea" strokeWidth={3} name="Inventory Days" />
            <Line type="monotone" dataKey="turnover" stroke="#14b86a" strokeWidth={3} name="Turnover" />
            <Line type="monotone" dataKey="holdingCost" stroke="#ff9f1a" strokeWidth={3} name="Holding Cost (L)" />
            <Line type="monotone" dataKey="bounceCount" stroke="#ff4f6e" strokeWidth={3} name="Bounce Count" />
          </LineChart>
        </ResponsiveContainer>
      </section>

      <section className="panel category-panel">
        <div className="panel-head">
          <h2>Inventory Value by Category</h2>
          <span>Top categories</span>
        </div>
        <ResponsiveContainer width="100%" height={112}>
          <RePieChart>
            <Pie data={data.category} dataKey="value" nameKey="name" innerRadius={42} outerRadius={66} paddingAngle={2}>
              {data.category.map((_, index) => <Cell key={index} fill={colors[index % colors.length]} />)}
            </Pie>
            <Tooltip formatter={(value) => `Rs. ${value} L`} />
          </RePieChart>
        </ResponsiveContainer>
        <div className="category-list">
          {data.category.slice(0, 5).map((item, index) => (
            <span key={item.name}><i style={{ background: colors[index % colors.length] }} />{item.name}<b>Rs. {item.value} L</b></span>
          ))}
        </div>
      </section>

      <section className="panel alerts-panel">
        <div className="panel-head"><h2>Alerts Summary</h2></div>
        <div className="alert-list">
          {data.alerts.map((alert) => (
            <div className="alert-row" key={alert.type}>
              <AlertTriangle size={20} />
              <div><strong>{alert.type}</strong><span>{alert.detail}</span></div>
              <b>{alert.count}</b>
            </div>
          ))}
        </div>
      </section>

      <section className="panel fast-panel">
        <div className="panel-head"><h2>Top 5 Fast Moving Items</h2></div>
        <DataTable rows={data.fastMoving} columns={["itemName", "consumption", "turnover"]} compact />
      </section>

      <section className="panel bounce-panel">
        <div className="panel-head"><h2>Bounce Trend</h2></div>
        <ResponsiveContainer width="100%" height={132}>
          <BarChart data={data.bounceTrend} margin={{ top: 4, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e8edf6" />
            <XAxis dataKey="month" tick={{ fontSize: 11 }} tickMargin={4} />
            <YAxis tick={{ fontSize: 11 }} width={42} />
            <Tooltip />
            <Bar dataKey="count" fill="#ff4f6e" radius={[8, 8, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </section>
    </div>
  );
}

function KpiCard({ kpi }) {
  const Icon = getKpiIcon(kpi.key);
  return (
    <article className={`kpi-card ${kpi.status}`}>
      <div className="kpi-top">
        <div className="kpi-label">
          <span><Icon size={17} /></span>
          <b>{kpi.label}</b>
        </div>
        <i>{kpi.status}</i>
      </div>
      <strong>{formatKpiValue(kpi)}</strong>
      <small>{kpi.hint}</small>
    </article>
  );
}

function getKpiIcon(key) {
  const icons = {
    inventory_days: CalendarDays,
    inventory_turnover: TrendingUp,
    holding_cost: CircleDollarSign,
    bounce_rate: XCircle,
    stock_value: Layers3
  };
  return icons[key] || Activity;
}

function formatKpiValue(kpi) {
  if (kpi.key === "holding_cost" || kpi.key === "stock_value") return `Rs. ${kpi.value} ${kpi.suffix}`;
  return `${kpi.value} ${kpi.suffix}`;
}

function DetailView({ view, data, user, onReload }) {
  const [reports, setReports] = useState(null);
  const [loadingReports, setLoadingReports] = useState(false);

  useEffect(() => {
    setLoadingReports(true);
    fetch("/api/reports")
      .then((res) => res.json())
      .then(setReports)
      .finally(() => setLoadingReports(false));
  }, []);

  if (view === "settings") return <SettingsView data={data} user={user} onReload={onReload} />;

  const map = {
    inventory: { title: "Inventory Analysis", rows: reports?.inventory || [], columns: ["item_code", "item_name", "category", "consumed_qty", "avg_qoh", "stock_value"] },
    consumption: { title: "Consumption Analysis", rows: reports?.inventory || [], columns: ["item_name", "category", "consumed_qty", "avg_qoh", "mrp"] },
    purchase: { title: "Purchase Analysis", rows: reports?.purchases || [], columns: ["vendor_name", "item_name", "qty", "amount"] },
    financial: { title: "Financial Analysis", rows: reports?.inventory || [], columns: ["item_name", "category", "avg_qoh", "mrp", "stock_value"] },
    bounce: { title: "Bounce Analysis", rows: reports?.bounce || [], columns: ["order_desc", "remarks", "count", "qty"] },
    alerts: { title: "Alerts & Notifications", rows: data.alerts, columns: ["type", "detail", "count", "severity"] },
    reports: { title: "Reports", rows: data.uploads, columns: ["file_name", "file_type", "success_rows", "failed_rows", "uploaded_at"] }
  };

  const cfg = map[view] || map.inventory;
  return (
    <section className="panel full-panel">
      <div className="panel-head">
        <h2>{cfg.title}</h2>
        <span>{loadingReports ? "Loading records..." : `${cfg.rows.length} records`}</span>
      </div>
      {loadingReports ? <TableSkeleton columns={cfg.columns.length} rows={8} /> : <DataTable rows={cfg.rows} columns={cfg.columns} />}
    </section>
  );
}

function DataTable({ rows, columns, compact = false }) {
  if (!rows?.length) return <p className="muted">No records available yet.</p>;
  return (
    <div className={compact ? "table-wrap compact-table" : "table-wrap"}>
      <table>
        <thead>
          <tr>{columns.map((col) => <th key={col}>{labelize(col)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map((col) => <td key={col}>{formatCell(row[col])}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SettingsView({ data, user, onReload }) {
  const [thresholds, setThresholds] = useState(data.thresholds);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const readOnly = user.role !== "ops";

  function change(index, key, value) {
    setThresholds((rows) => rows.map((row, idx) => idx === index ? { ...row, [key]: value } : row));
  }

  async function save() {
    setSaving(true);
    try {
      const res = await fetch("/api/settings/thresholds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ thresholds })
      });
      setStatus(res.ok ? "Thresholds updated." : "Only Ops users can update thresholds.");
      await onReload();
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel full-panel">
      <div className="panel-head">
        <h2>KPI Threshold Settings</h2>
        <span>{readOnly ? "Manager read-only" : "Ops editable"}</span>
      </div>
      <div className="settings-grid">
        {thresholds.map((row, index) => (
          <div className="threshold-card" key={row.kpi_name}>
            <strong>{labelize(row.kpi_name)}</strong>
            <label>Green<input disabled={readOnly} value={row.green_limit} onChange={(e) => change(index, "green_limit", e.target.value)} /></label>
            <label>Yellow<input disabled={readOnly} value={row.yellow_limit} onChange={(e) => change(index, "yellow_limit", e.target.value)} /></label>
            <label>Red<input disabled={readOnly} value={row.red_limit} onChange={(e) => change(index, "red_limit", e.target.value)} /></label>
          </div>
        ))}
      </div>
      {!readOnly && (
        <button className="primary-btn" onClick={save} disabled={saving}>
          {saving ? <InlineSpinner light /> : <Settings size={16} />}
          {saving ? "Saving..." : "Save Thresholds"}
        </button>
      )}
      {status && <div className="notice">{status}</div>}
    </section>
  );
}

function labelize(value) {
  return String(value || "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function formatCell(value) {
  if (typeof value === "number") return Number(value.toFixed(2)).toLocaleString("en-IN");
  return value || "-";
}
