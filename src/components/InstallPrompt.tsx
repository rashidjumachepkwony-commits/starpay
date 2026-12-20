import { useEffect, useState } from 'react'
import { Download, X } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

export function InstallPrompt() {
  const { user, role } = useAuth()
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [manualInstall, setManualInstall] = useState(false)
  const [installError, setInstallError] = useState('')

  useEffect(() => {
    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault()
      setPromptEvent(event as InstallPromptEvent)
      setDismissed(false)
      setManualInstall(false)
      setInstallError('')
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
    return () => window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
  }, [])

  async function install() {
    if (!promptEvent) return
    try {
      await promptEvent.prompt()
      const choice = await promptEvent.userChoice
      setPromptEvent(null)
      setManualInstall(choice.outcome === 'dismissed')
      setDismissed(choice.outcome === 'accepted')
    } catch (error) {
      console.error('Unable to install STARPay', error)
      setInstallError('Installation could not start. Try your browser menu to install STARPay.')
    }
  }

  function dismiss() {
    setDismissed(true)
  }

  const standalone = (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches)
    || ('standalone' in window.navigator && Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone))
  const ios = /iPad|iPhone|iPod/.test(window.navigator.userAgent)
  if (!user || role === 'SUPER_ADMIN' || standalone || dismissed || (!ios && !promptEvent && !manualInstall)) return null

  return (
    <aside
      role="dialog"
      aria-label="Install STARPay"
      className="fixed bottom-4 left-4 right-4 z-[70] mx-auto max-w-md rounded-2xl border border-[#dce6df] bg-white p-4 shadow-[0_16px_50px_rgba(16,37,26,.22)] sm:left-auto sm:right-6"
    >
      <button type="button" onClick={dismiss} className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-lg text-[#69786f]" aria-label="Dismiss install prompt">
        <X size={18} />
      </button>
      <div className="pr-8">
        <p className="flex items-center gap-2 text-base font-extrabold text-[#202124]">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#008a45] text-white"><Download size={18} /></span>
          Install STARPay
        </p>
        <p className="mt-2 text-sm leading-6 text-[#526158]">
          {ios
            ? 'On iPhone or iPad: tap Share, then choose Add to Home Screen.'
            : manualInstall
              ? 'Use your browser menu and choose Install STARPay or Add to Home Screen.'
            : 'Add STARPay to your phone or computer for faster, app-like access.'}
        </p>
        {installError && <p role="alert" className="mt-2 text-sm text-red-700">{installError}</p>}
        {!ios && promptEvent && (
          <button type="button" onClick={() => void install()} className="mt-3 min-h-11 w-full rounded-xl bg-[#008a45] px-4 text-sm font-extrabold text-white">
            Install app
          </button>
        )}
      </div>
    </aside>
  )
}
