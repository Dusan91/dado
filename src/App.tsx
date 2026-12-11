import { useEffect, useState, type ReactNode } from 'react'
import { sr } from './copy/sr-Latn'
import { AdminAuth, type AdminAuthView } from './auth/AdminAuth'
import { DeviceSession } from './auth/DeviceSession'
import { dailyLinkDate, resetPath } from './routes'
import { AppUpdate } from './pwa/AppUpdate'
import { DailyOverview } from './daily/DailyOverview'
import { AppHeader } from './AppHeader'
import { WeeklyOverview } from './weekly/WeeklyOverview'
import type { WeeklyData } from './weekly/data'
import { Mascot } from './rewards/Mascot'

const routes = [
  { path: '/', section: 'user', copy: sr.weeklyOverview },
  { path: '/daily', section: 'user', copy: sr.dailyOverview },
  { path: '/admin', section: 'admin', copy: sr.adminOverview },
  { path: '/admin/login', section: 'admin', copy: sr.adminSignIn },
  { path: resetPath, section: 'admin', copy: sr.adminReset },
] as const

const userViews = [
  { path: '/', label: sr.weeklyOverview.title },
  { path: '/daily', label: sr.dailyOverview.title },
] as const

function DemoSession({ children }: { children: (data: WeeklyData) => ReactNode }) {
  const [data, setData] = useState<WeeklyData | null>()
  useEffect(() => {
    let active = true
    void import('./weekly/demoData').then(
      ({ demoWeeklyData }) => { if (active) setData(demoWeeklyData) },
      () => { if (active) setData(null) },
    )
    return () => { active = false }
  }, [])
  if (data) return children(data)
  return (
    <section className="page-card">
      <output>{data === null ? sr.demo.unavailable : sr.demo.loading}</output>
      <Mascot mood={data === null ? 'empty' : 'loading'} />
    </section>
  )
}

function AppView({ pathname, authorized, busy, signOut, panel }: AdminAuthView) {
  const isDemo = pathname === '/demo' || pathname === '/demo/daily'
  const routePath = isDemo ? pathname.slice('/demo'.length) || '/' : pathname
  const route = routes.find(({ path }) => path === routePath)
  const page = route?.copy ?? sr.notFound
  const dailyDate = pathname === '/daily' ? dailyLinkDate(window.location.search) : null

  function renderPage(data?: WeeklyData) {
    return (
      <>
        <section className={`page-card${route?.section === 'user' ? ' user-intro' : ''}`} aria-labelledby="page-title">
          <div className="page-content">
            <h1 id="page-title">{page.title}</h1>
            <p>{dailyDate ? sr.dailyOverview.datedDescription : page.description}</p>
            {route?.section === 'admin' && panel}
            {!route && (
              <a href="/" className="page-action">
                {sr.backToOverview}
              </a>
            )}
          </div>
          {data && (
            <nav aria-label={sr.userViews} className="user-views">
              {userViews.map(({ path, label }) => (
                <a key={path} href={isDemo ? `/demo${path}` : path} aria-current={path === routePath ? 'page' : undefined} data-active={path === routePath} className="nav-link">
                  {label}
                </a>
              ))}
            </nav>
          )}
        </section>
        {data && route?.path === '/' && <WeeklyOverview data={data} label={isDemo ? sr.weekly.demo : undefined} />}
        {data && route?.path === '/daily' && (
          <DailyOverview
            data={data}
            label={isDemo ? sr.weekly.demo : undefined}
            date={dailyDate}
          />
        )}
      </>
    )
  }

  return (
    <div className="app-shell">
      <AppHeader authorized={authorized} busy={busy} signOut={signOut} />
      <main className="app-main">
        {route?.section !== 'admin' && panel}
        {isDemo ? <DemoSession>{renderPage}</DemoSession>
          : route?.section === 'user' ? <DeviceSession>{renderPage}</DeviceSession> : renderPage()}
      </main>
      <AppUpdate />
    </div>
  )
}

export function App() {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/'
  const adminRoute = routes.some(({ path, section }) => path === pathname && section === 'admin')
  return <AdminAuth pathname={pathname} adminRoute={adminRoute} View={AppView} />
}
