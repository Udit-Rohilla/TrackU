// Full-screen "set a new password" page, rendered by App.jsx for the ?reset=1 email link.
import PasswordForm from '../components/settings/PasswordForm'

// Shown after opening a "reset password" email link (you're signed in by the link).
// Props: onDone() leaves this screen and shows the normal app.
export default function ResetPasswordPage({ onDone }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950 px-4">
      <div className="glass w-full max-w-sm border border-gray-200 dark:border-gray-800 rounded-2xl p-8 shadow-xl">
        <h1 className="text-xl font-medium text-gray-900 dark:text-white mb-1">Set a new password</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mb-6">Choose a password for signing in with your email.</p>
        <PasswordForm submitLabel="Save and continue" onDone={() => setTimeout(onDone, 900)} />
        <button onClick={onDone} className="mt-3 w-full text-xs text-gray-500 hover:underline">Skip for now</button>
      </div>
    </div>
  )
}
