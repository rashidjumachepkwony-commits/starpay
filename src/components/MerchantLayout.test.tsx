import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { MerchantLayout } from './MerchantLayout'

const { signOut, getSession } = vi.hoisted(() => ({
  signOut: vi.fn(),
  getSession: vi.fn(),
}))

vi.mock('../auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'merchant-1' }, role: 'MERCHANT_OWNER' }),
}))

vi.mock('../lib/supabase', () => ({
  supabase: {
    auth: { signOut, getSession },
    from: () => ({
      select: () => ({
        limit: () => ({
          single: () => Promise.resolve({ data: { business_name: 'Test Merchant' }, error: null }),
        }),
      }),
    }),
  },
}))

function CurrentLocation() {
  const location = useLocation()
  return <p>Current route: {location.pathname}</p>
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('merchant logout', () => {
  it('clears the local Supabase session before navigating to login', async () => {
    signOut.mockResolvedValue({ error: null })
    getSession.mockResolvedValue({ data: { session: null }, error: null })

    render(
      <MemoryRouter initialEntries={['/transactions']}>
        <Routes>
          <Route element={<MerchantLayout />}>
            <Route path="/transactions" element={<CurrentLocation />} />
            <Route path="/login" element={<CurrentLocation />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))

    await waitFor(() => expect(screen.getByText('Current route: /login')).toBeInTheDocument())
    expect(signOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(getSession).toHaveBeenCalledOnce()
  })

  it('stays on the current page and reports an error if logout fails', async () => {
    signOut.mockResolvedValue({ error: new Error('network error') })

    render(
      <MemoryRouter initialEntries={['/transactions']}>
        <Routes>
          <Route element={<MerchantLayout />}>
            <Route path="/transactions" element={<CurrentLocation />} />
            <Route path="/login" element={<CurrentLocation />} />
          </Route>
        </Routes>
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not sign out. Please try again.')
    expect(screen.getByText('Current route: /transactions')).toBeInTheDocument()
    expect(getSession).not.toHaveBeenCalled()
  })
})
