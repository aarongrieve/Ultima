import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api } from './api'
import type { AccountRole } from './types'

export interface Me {
  id: string
  email: string
  full_name: string | null
  account_role: AccountRole | null
  isStaff: boolean
  canDispatch: boolean
  isOperator: boolean
  company_admin: boolean
}

interface AuthState {
  me: Me | null
  loading: boolean
  isStaff: boolean
  canDispatch: boolean
  isOperator: boolean
  refresh: () => Promise<void>
  signOut: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      const { user } = await api.get<{ user: Me | null }>('/me')
      setMe(user)
    } catch {
      setMe(null)
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  const value: AuthState = {
    me,
    loading,
    isStaff: Boolean(me?.isStaff),
    canDispatch: Boolean(me?.canDispatch),
    isOperator: Boolean(me?.isOperator),
    refresh,
    signOut: async () => {
      await api.post('/auth/logout')
      setMe(null)
    },
  }
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
