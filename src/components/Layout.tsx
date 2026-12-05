import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../lib/auth'

const linkClass = ({ isActive }: { isActive: boolean }) =>
  `block rounded-lg px-3 py-2 text-sm font-medium ${isActive ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5 hover:text-white'}`

export default function Layout() {
  const { me, isStaff, canDispatch, isOperator, signOut } = useAuth()

  return (
    <div className="min-h-screen lg:flex">
      <aside className="bg-ink text-white lg:fixed lg:inset-y-0 lg:w-60 lg:overflow-y-auto">
        <div className="flex items-center justify-between px-5 py-5 lg:block">
          <div className="text-lg font-semibold tracking-tight">Ultima</div>
          <div className="text-xs text-slate-400 lg:mt-1">Operator network</div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:block lg:space-y-1 lg:overflow-visible">
          {isStaff && <NavLink to="/admin" end className={linkClass}>Dashboard</NavLink>}
          {canDispatch && <NavLink to="/dispatch" className={linkClass}>Find operators</NavLink>}
          {canDispatch && <NavLink to="/callouts" className={linkClass}>Callouts</NavLink>}
          {isStaff && <NavLink to="/operators" className={linkClass}>Operators</NavLink>}
          {isStaff && <NavLink to="/documents" className={linkClass}>Document review</NavLink>}
          {isStaff && <NavLink to="/filters" className={linkClass}>Filters & job types</NavLink>}
          {isStaff && <NavLink to="/users" className={linkClass}>Users</NavLink>}
          {me?.account_role === 'super_admin' && <NavLink to="/import" className={linkClass}>Import from Bubble</NavLink>}
          {isOperator && <NavLink to="/portal" end className={linkClass}>My company</NavLink>}
          {isOperator && <NavLink to="/portal/documents" className={linkClass}>My documents</NavLink>}
        </nav>
        <div className="hidden border-t border-white/10 px-5 py-4 text-xs text-slate-400 lg:block">
          <div className="truncate">{me?.email}</div>
          <button onClick={signOut} className="mt-2 text-slate-300 hover:text-white">Sign out</button>
        </div>
      </aside>
      <main className="flex-1 lg:pl-60">
        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-8">
          <Outlet />
        </div>
        <div className="px-4 pb-6 text-xs text-slate-400 lg:hidden">
          {me?.email} · <button onClick={signOut} className="underline">Sign out</button>
        </div>
      </main>
    </div>
  )
}
