import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import App from './App'

describe('StarPay application routing', () => {
  it('opens the merchant login when a guest visits the application', async () => {
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Welcome to STARPay' })).toBeInTheDocument()
  })

  it('shows the admin login link on the merchant login page', async () => {
    window.history.replaceState({}, '', '/login')
    render(<App />)
    expect((await screen.findAllByRole('link', { name: 'Admin Login' })).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('link', { name: 'Admin Login' }).some((link) => link.getAttribute('href') === '/admin-login')).toBe(true)
    window.history.replaceState({}, '', '/')
  })

  it('preserves the public landing page at its welcome route', () => {
    window.history.replaceState({}, '', '/welcome')
    render(<App />)
    expect(screen.getByRole('heading', { name: /collect m-pesa payments/i })).toBeInTheDocument()
    window.history.replaceState({}, '', '/')
  })

  it('shows the merchant registration action', () => {
    render(<App />)
    expect(screen.getAllByRole('link', { name: /register your (business|shop)/i }).length).toBeGreaterThan(0)
  })

  it('requires authentication before showing payment settings', async () => {
    window.history.replaceState({}, '', '/settings/payment')
    render(<App />)
    expect(await screen.findAllByRole('heading', { name: 'Welcome to STARPay' })).not.toHaveLength(0)
    window.history.replaceState({}, '', '/')
  })

  it('renders the password recovery page', () => {
    window.history.replaceState({}, '', '/forgot-password')
    render(<App />)
    expect(screen.getByRole('heading', { name: 'Reset your password' })).toBeInTheDocument()
    window.history.replaceState({}, '', '/')
  })
})
