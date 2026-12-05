import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import type { ReactNode } from 'react'
import { AuthProvider, useAuth } from './lib/auth'
import { supabaseConfigured } from './lib/supabase'
import Layout from './components/Layout'
import Login from './pages/Login'
import SetPassword from './pages/SetPassword'
import Dashboard from './pages/admin/Dashboard'
import Operators from './pages/admin/Operators'
import OperatorDetail from './pages/admin/OperatorDetail'
import Filters from './pages/admin/Filters'
import Users from './pages/admin/Users'
import DocumentReview from './pages/admin/DocumentReview'
import Dispatch from './pages/Dispatch'
import Callouts from './pages/Callouts'
import MyCompany from './pages/portal/MyCompany'
import MyDocuments from './pages/portal/MyDocuments'

function Home() {
  const { isStaff, canDispatch, isOperator } = useAuth()
  if (isStaff) return <Navigate to="/admin" replace />
  if (canDispatch) return <Navigate to="/dispatch" replace />
  if (isOperator) return <Navigate to="/portal" replace />
  return (
    <div className="mx-auto max-w-md py-20 text-center">
      <h1 className="text-xl font-semibold">Your account is set up</h1>
      <p className="mt-2 text-sm text-slate-500">An Ultima administrator still needs to give you access. Please get in touch with the Ultima team.</p>
    </div>
  )
}

function Guard({ allow, children }: { allow: boolean; children: ReactNode }) {
  return allow ? <>{children}</> : <Navigate to="/" replace />
}

function AppRoutes() {
  const { session, loading, isStaff, canDispatch, isOperator } = useAuth()
  if (loading) return <div className="p-10 text-sm text-slate-500">Loading…</div>
  if (!session)
    return (
      <Routes>
        <Route path="/set-password" element={<SetPassword />} />
        <Route path="*" element={<Login />} />
      </Routes>
    )
  return (
    <Routes>
      <Route path="/set-password" element={<SetPassword />} />
      <Route element={<Layout />}>
        <Route index element={<Home />} />
        <Route path="admin" element={<Guard allow={isStaff}><Dashboard /></Guard>} />
        <Route path="operators" element={<Guard allow={isStaff}><Operators /></Guard>} />
        <Route path="operators/:id" element={<Guard allow={isStaff}><OperatorDetail /></Guard>} />
        <Route path="documents" element={<Guard allow={isStaff}><DocumentReview /></Guard>} />
        <Route path="filters" element={<Guard allow={isStaff}><Filters /></Guard>} />
        <Route path="users" element={<Guard allow={isStaff}><Users /></Guard>} />
        <Route path="dispatch" element={<Guard allow={canDispatch}><Dispatch /></Guard>} />
        <Route path="callouts" element={<Guard allow={canDispatch}><Callouts /></Guard>} />
        <Route path="portal" element={<Guard allow={isOperator}><MyCompany /></Guard>} />
        <Route path="portal/documents" element={<Guard allow={isOperator}><MyDocuments /></Guard>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  )
}

export default function App() {
  if (!supabaseConfigured)
    return (
      <div className="mx-auto max-w-lg p-10 text-sm">
        <h1 className="text-xl font-semibold">Ultima isn't connected to a database yet</h1>
        <p className="mt-2 text-slate-600">Copy <code>.env.example</code> to <code>.env</code> and fill in your Supabase URL and anon key, then restart.</p>
      </div>
    )
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  )
}
