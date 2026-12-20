import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InstallPrompt } from './InstallPrompt'

vi.mock('../auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'merchant-1' }, role: 'MERCHANT_OWNER' }),
}))

afterEach(cleanup)

describe('merchant PWA install prompt', () => {
  it('offers installation when the browser signals it is available', async () => {
    const prompt = vi.fn().mockResolvedValue(undefined)
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt,
      userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
    })

    render(<InstallPrompt />)
    expect(screen.queryByRole('dialog', { name: 'Install STARPay' })).not.toBeInTheDocument()

    window.dispatchEvent(event)

    fireEvent.click(await screen.findByRole('button', { name: 'Install app' }))
    await waitFor(() => expect(prompt).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Install STARPay' })).not.toBeInTheDocument())
  })

  it('keeps installation guidance visible if the browser install dialog is dismissed', async () => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: Promise.resolve({ outcome: 'dismissed' as const, platform: 'web' }),
    })

    render(<InstallPrompt />)
    window.dispatchEvent(event)

    fireEvent.click(await screen.findByRole('button', { name: 'Install app' }))
    expect(await screen.findByText(/use your browser menu and choose install starpay/i)).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Install STARPay' })).toBeInTheDocument()
  })
})
