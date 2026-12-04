import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import App from './App'

describe('StarPay public application', () => {
  it('renders the StarPay landing page', () => {
    render(<App />)
    expect(
      screen.getByRole('heading', { name: /collect m-pesa payments/i }),
    ).toBeInTheDocument()
  })

  it('shows the merchant registration action', () => {
    render(<App />)
    expect(screen.getAllByRole('link', { name: /register your (business|shop)/i }).length).toBeGreaterThan(0)
  })

  it('requires authentication before showing payment settings', async () => {
    window.history.replaceState({}, '', '/settings/payment')
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument()
    window.history.replaceState({}, '', '/')
  })

  it('renders the password recovery page', () => {
    window.history.replaceState({}, '', '/forgot-password')
    render(<App />)
    expect(screen.getByRole('heading', { name: 'Reset your password' })).toBeInTheDocument()
    window.history.replaceState({}, '', '/')
  })
})
